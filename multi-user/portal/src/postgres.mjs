import postgres from 'postgres'
import { createHmac } from 'node:crypto'
import { basename } from 'node:path'

// Each release has one portal. A second writer must not serve stale account caches.
export class PostgresDocuments {
  constructor(url) {
    this.sql = postgres(url, { max: 4, onnotice() {} })
    this.lease = postgres(url, { max: 1, max_lifetime: null, idle_timeout: 0, onnotice() {},
      onclose: () => { if (this.locked) process.exit(75) },
    })
    this.provisioned = new Set()
  }

  async open() {
    const [row] = await this.lease`select pg_try_advisory_lock(15437946) as acquired`
    if (!row.acquired) throw new Error('Another portal owns this PostgreSQL database')
    this.locked = true
  }

  async read(file) {
    const sql = this.sql
    switch (basename(file)) {
      case 'users.json': {
        const rows = await sql`select name, record from dsh.accounts`
        return { users: Object.fromEntries(rows.map(r => [r.name, r.record])) }
      }
      case 'sessions.json': {
        const rows = await sql`select sid, record from dsh.login_sessions`
        return { sessions: Object.fromEntries(rows.map(r => [r.sid, r.record])) }
      }
      case 'settings.json': {
        const rows = await sql`select key, value from dsh.settings`
        return { settings: Object.fromEntries(rows.map(r => [r.key, r.value])) }
      }
      case 'weknora.json':
      case 'presentation.json': {
        const rows = await sql`select scope,value from dsh.preferences where kind=${basename(file)}`
        const users = Object.fromEntries(rows.filter(r => r.scope.startsWith('user/')).map(r => [r.scope.slice(5), r.value]))
        return { users, platform: rows.find(r => r.scope === 'platform')?.value ?? {} }
      }
      default: throw new Error('Unknown portal document')
    }
  }

  async write(file, doc) {
    const kind = basename(file)
    await this.sql.begin(async sql => {
      if (kind === 'users.json') {
        const users = Object.values(doc.users)
        for (const u of users) {
          await sql`insert into dsh.accounts(owner_id,name,slot,record) values (${u.uuid},${u.name},${u.slot},${sql.json(u)})
            on conflict(owner_id) do update set name=excluded.name, slot=excluded.slot, record=excluded.record where dsh.accounts.record is distinct from excluded.record`
        }
      } else if (kind === 'sessions.json') {
        await sql`delete from dsh.login_sessions where not (sid=any(${sql.array(Object.keys(doc.sessions))}::text[]))`
        for (const [sid, session] of Object.entries(doc.sessions)) {
          await sql`insert into dsh.login_sessions(sid,owner_id,record)
            select ${sid},owner_id,${sql.json(session)} from dsh.accounts where name=${session.user}
            on conflict(sid) do update set record=excluded.record where dsh.login_sessions.record is distinct from excluded.record`
        }
      } else if (kind === 'settings.json') {
        await sql`delete from dsh.settings`
        for (const [key,value] of Object.entries(doc.settings)) await sql`insert into dsh.settings values(${key},${sql.json(value)})`
      } else if (kind === 'presentation.json' || kind === 'weknora.json') {
        await sql`delete from dsh.preferences where kind=${kind}`
        for (const [user,value] of Object.entries(doc.users)) {
          await sql`insert into dsh.preferences values(${kind},${'user/' + user},${sql.json(value)})`
        }
        if (doc.platform) await sql`insert into dsh.preferences values(${kind},'platform',${sql.json(doc.platform)})`
      } else throw new Error('Unknown portal document')
    })
  }

  async audit(record) {
    const sql = this.sql
    await sql`insert into dsh.audit(owner_id,logged_at,action,record) values
      (coalesce(${record.ownerId ?? null}::uuid,(select owner_id from dsh.accounts where name=${record.user ?? record.actor ?? ''})),${record.ts},${record.action},${sql.json(record)})`
  }

  async auditTail(limit) {
    const rows = await this.sql`select record from (select id,record from dsh.audit order by id desc limit ${limit}) recent order by id`
    return rows.map(row => row.record)
  }

  async userConnection(id) {
    const url = new URL(process.env.DSH_POSTGRES_URL)
    const password = createHmac('sha256', decodeURIComponent(url.password)).update('dsh-user:' + id).digest('hex')
    if (!this.provisioned.has(id)) {
      await this.sql`select dsh.provision(${id},${password})`
      this.provisioned.add(id)
    }
    url.username = 'dshu_' + id.replaceAll('-', '')
    url.password = password
    return url.toString()
  }

  async removeAccount(id, archive) {
    await this.sql`select dsh.remove_account(${id},${archive})`
    this.provisioned.delete(id)
  }

  async close() {
    await this.sql.end()
    this.locked = false
    await this.lease.end()
  }
}
