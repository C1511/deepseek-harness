// Run against a private, consistent snapshot with the user image and the database migration role.
import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import postgres from 'postgres'

const root = process.argv[2]
if (!root) throw new Error('Expected legacy snapshot directory')
const base = '/opt/platform-src/packages/session/session-persistence-jsonl'
const require = createRequire(base + '/package.json')
const { Context } = await import(pathToFileURL(require.resolve('@deepseek-ai/cordis')))
const jsonl = await import(base + '/lib/index.js')
const sql = postgres({ host: '/run/pg-migrate', database: 'dsh', username: 'postgres', max: 1, onnotice() {} })
async function document(filename, fallback) {
  try { return JSON.parse(await readFile(path.join(root,'gateway',filename),'utf8')) }
  catch (error) { if (fallback !== undefined && error.code === 'ENOENT') return fallback; throw error }
}
// A project may retain several generations of one session. The original
// reader selects the latest generation and expects one encoding per root.
async function inventory(root) {
  const encodings = new Set()
  const directories = new Set()
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (!/^session(?:\.v[1-9]\d*)?\.jsonl(?:\.zstd)?$/.test(entry.name)) continue
    const relative = path.relative(root, entry.parentPath)
    if (!entry.isFile() || relative.split(path.sep).length !== 2) {
      throw new Error('Unexpected session log: ' + path.join(relative, entry.name))
    }
    encodings.add(entry.name.endsWith('.zstd') ? 'zstd' : 'none')
    directories.add(relative)
  }
  if (encodings.size > 1) throw new Error('Mixed JSONL compression in ' + root)
  return { compression: [...encodings][0] ?? 'zstd', count: directories.size }
}
const counts = { accounts:0, logins:0, audit:0, sessions:0, events:0 }
try {
  await sql.begin(async tx => {
    const [existing] = await tx`select exists(select from dsh.accounts union all select from dsh.audit union all select from dsh.settings) as populated`
    if (existing.populated) throw new Error('Destination already contains portal data')
    const users = (await document('users.json')).users
    const byName = new Map(Object.values(users).map(u => [u.name,u.uuid]))
    for (const u of Object.values(users)) {
      await tx`insert into dsh.accounts(owner_id,name,slot,record) values(${u.uuid},${u.name},${u.slot},${tx.json(u)})`
      counts.accounts++
    }
    for (const [sid,s] of Object.entries((await document('sessions.json',{sessions:{}})).sessions)) {
      await tx`insert into dsh.login_sessions values(${sid},${byName.get(s.user)},${tx.json(s)})`
      counts.logins++
    }
    for (const [key,value] of Object.entries((await document('settings.json',{settings:{}})).settings))
      await tx`insert into dsh.settings values(${key},${tx.json(value)})`
    for (const kind of ['weknora.json','presentation.json']) {
      const doc = await document(kind,{users:{}})
      for (const [name,value] of Object.entries(doc.users)) await tx`insert into dsh.preferences values(${kind},${'user/'+name},${tx.json(value)})`
      if (doc.platform) await tx`insert into dsh.preferences values(${kind},'platform',${tx.json(doc.platform)})`
    }
    const audit = await readFile(path.join(root,'gateway/audit.jsonl'),'utf8').catch(e => {
      if (e.code !== 'ENOENT') throw e
      return ''
    })
    for (const line of audit.split('\n').filter(Boolean)) {
      const a = JSON.parse(line)
      const account = Object.hasOwn(users,a.user ?? a.actor) ? users[a.user ?? a.actor] : undefined
      // An old display name can predate the current account with the same name.
      const owner = account && Date.parse(a.ts) >= Date.parse(account.createdAt) ? account.uuid : null
      await tx`insert into dsh.audit(owner_id,logged_at,action,record) values(${owner},${a.ts},${a.action},${tx.json(a)})`
      counts.audit++
    }
    for (const dir of await readdir(path.join(root,'users'),{withFileTypes:true})) {
      if (!dir.isDirectory() || ![...byName.values()].includes(dir.name)) throw new Error('Unmapped private data directory')
      const sessions = path.join(root,'users',dir.name,'home/sessions')
      const entries = await readdir(sessions).catch(e => { if (e.code !== 'ENOENT') throw e; return [] })
      if (!entries.length) continue
      const ctx = new Context()
      try {
        const { compression, count } = await inventory(sessions)
        await ctx.plugin(jsonl,{root:sessions,compression})
        const listed = await ctx.sessionPersistence.list()
        if (listed.length !== count) throw new Error('Session count mismatch in ' + sessions)
        for (const item of listed) {
          const handle = await ctx.sessionPersistence.open(item.header.id,'read')
          try {
            const {events} = await handle.read()
            const [stored] = await tx`insert into dsh.chat_sessions values(${dir.name},${handle.id},${tx.json(handle.header)},${handle.inheritedEventCount},${events.length}) returning header`
            if (!isDeepStrictEqual(stored.header,handle.header)) throw new Error('Header round trip failed')
            for (let i=0;i<events.length;i+=200) {
              const slice=events.slice(i,i+200)
              const rows=slice.map(e=>({owner_id:dir.name,session_id:handle.id,seq:e.seq,event_type:e.type,event:tx.typed(e,114)}))
              const written=await tx`insert into dsh.chat_events ${tx(rows)} returning seq,event`
              if (!isDeepStrictEqual(written.sort((a,b)=>a.seq-b.seq).map(r=>r.event),slice)) throw new Error('Event round trip failed')
            }
            counts.sessions++; counts.events+=events.length
          } finally { await handle.close() }
        }
      } finally { await ctx.fiber.dispose() }
    }
    if (process.env.DSH_DOCKER_IMPORT_ID) {
      await tx`insert into dsh.docker_imports(id) values(${process.env.DSH_DOCKER_IMPORT_ID})`
    }
  })
  console.log(JSON.stringify(counts))
} finally { await sql.end() }
