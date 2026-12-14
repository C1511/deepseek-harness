import { readFile } from 'node:fs/promises'
import postgres from 'postgres'

// Reuse the host's validated handles, write batching, flush barriers and event routing.
export async function backend(host) {
  const url = (await readFile('/run/secrets/dsh-postgres', 'utf8')).trim()
  const sql = postgres(url, { max: 2, onnotice() {} })
  let stopping = false
  let acquired = false
  const lease = postgres(url, { max: 1, max_lifetime: null, idle_timeout: 0, onnotice() {},
    onclose() { if (acquired && !stopping) process.exit(75) },
  })
  const [lock] = await lease`select pg_try_advisory_lock(147285,hashtext(session_user)) as acquired, dsh.my_owner() as owner`
  if (!lock.acquired || !lock.owner) {
    await Promise.all([lease.end(), sql.end()])
    throw new Error('PostgreSQL account is unavailable or owned by another user instance')
  }
  acquired = true
  const owner = lock.owner
  class PgPersistence extends host.SessionPersistence {
    constructor(ctx, config, tracker) { super(ctx); this.tracker = tracker }
    async create(header, options = {}) {
      options.signal?.throwIfAborted()
      const h = host.materializeCreateHeader(header)
      host.assertVersion(h)
      host.toHeaderLine(h, options.inheritedEventCount)
      if (await this.stat(h.id)) throw new host.SessionAlreadyExistsError(h.id)
      const inherited = options.inheritedEventCount ?? 0
      this.tracker.registerCreated(h, inherited)
      return this.tracker.adopt(new host.JsonlSessionHandle(this,h.id,h,'write',{ cursor: 0, materialized: false, inheritedEventCount: inherited }))
    }
    async open(id, access, options = {}) {
      options.signal?.throwIfAborted()
      if (access === 'write') this.tracker.claimWrite(id)
      try {
        const pending = this.tracker.pendingOf(id)
        const [row] = pending ? [] : await sql`select header,inherited,event_count from dsh.chat_sessions where owner_id=${owner} and session_id=${id}`
        if (!pending && !row) throw new host.SessionPersistenceNotFoundError(id)
        const header = pending?.header ?? row.header
        host.assertVersion(header)
        const state = { cursor: row?.event_count ?? 0, materialized: !!row, inheritedEventCount: pending?.inheritedEventCount ?? row.inherited }
        if (row && access === 'write') state.primed = await this.readStoredLog(id,id)
        return this.tracker.adopt(new host.JsonlSessionHandle(this,id,header,access,state))
      } catch (error) {
        if (access === 'write') this.tracker.releaseClaim(id)
        throw error
      }
    }
    snapshot(row) {
      return { header: row.header, revision: 'pg:' + owner + ':' + row.session_id + ':' + row.event_count, eventCount: row.event_count }
    }
    async stat(id, options = {}) {
      options.signal?.throwIfAborted()
      const pending = this.tracker.pendingOf(id)
      if (pending) return { header: pending.header, revision: pending.revision, eventCount: 0 }
      const [row] = await sql`select session_id,header,event_count from dsh.chat_sessions where owner_id=${owner} and session_id=${id}`
      return row && this.snapshot(row)
    }
    async list(options = {}) {
      options.signal?.throwIfAborted()
      const rows = await sql`select session_id,header,event_count from dsh.chat_sessions where owner_id=${owner}`
      const records = new Map(rows.map(r => [r.session_id, this.snapshot(r)]))
      for (const [id,p] of this.tracker.pendingEntries()) if (!records.has(id)) records.set(id,{ header:p.header, revision:p.revision, eventCount:0 })
      return [...records.values()]
    }
    async readStoredLog(_, id, signal) {
      signal?.throwIfAborted()
      const rows = await sql`select s.header,e.event from dsh.chat_sessions s left join dsh.chat_events e using(owner_id,session_id)
        where s.owner_id=${owner} and s.session_id=${id} order by e.seq`
      if (!rows.length) throw new host.SessionPersistenceNotFoundError(id)
      const events = rows.flatMap(r => r.event ? [r.event] : [])
      host.assertContiguous(id,events,0)
      return { eventState: 'detached', events: host.validateStoredEvents(rows[0].header,events) }
    }
    resolveCurrentLog(id) { return this.hasPendingSession(id) ? undefined : id }
    hasPendingSession(id) { return this.tracker.hasPending(id) }
    acquireWriteLease() { return { release() {} } } // Held for this account's process lifetime.
    releaseHandle(handle, materialized) { this.tracker.release(handle,materialized) }
    flush() { return this.tracker.flushAll() }
    persistHeader(h, inherited) { return this.persistBatch(h,[],false,inherited) }
    async persistBatch(h, events, materialized, inherited) {
      await sql.begin(async tx => {
        if (!materialized) await tx`insert into dsh.chat_sessions(owner_id,session_id,header,inherited) values(${owner},${h.id},${tx.json(h)},${inherited})`
        if (!events.length) return
        const rows = await tx`update dsh.chat_sessions set event_count=event_count+${events.length}
          where owner_id=${owner} and session_id=${h.id} and event_count=${events[0].seq} returning event_count`
        if (!rows.length) throw new Error('Stored event sequence changed')
        // PostgreSQL json (OID 114) preserves escaped NUL and surrogate code units in message content.
        const batch = events.map(e => ({owner_id:owner,session_id:h.id,seq:e.seq,event_type:e.type,event:tx.typed(e,114)}))
        await tx`insert into dsh.chat_events ${tx(batch)}`
      })
      this.tracker.materialized(h.id)
    }
  }
  return { provider: PgPersistence, close: async () => { stopping = true; await Promise.all([sql.end(),lease.end()]) } }
}
