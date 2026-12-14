// Run inside the Helm portal container in a dedicated test namespace with free slots.
import http from 'node:http'
import { readFile } from 'node:fs/promises'
import { randomBytes, randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { config } from '../src/config.mjs'
import { KubernetesDriver } from '../src/drivers/kubernetes.mjs'
import { extractToken } from '../src/scheduler.mjs'

if (config.driver !== 'kubernetes') throw new Error('DSH_INSTANCE_DRIVER must be kubernetes')
const count = Number(process.env.COUNT ?? 50)
const rounds = Number(process.env.ROUNDS ?? 60)
if (!Number.isInteger(count) || count < 1 || count > config.slotMax || !Number.isInteger(rounds) || rounds < 1) throw new Error('Invalid COUNT or ROUNDS')
const driver = new KubernetesDriver(config)
const adminToken = (await readFile(config.gatewayDir + '/admin.token', 'utf8')).trim()
const prefix = 'load-' + randomBytes(4).toString('hex') + '-'
const users = []

async function admin(path, body) {
  const r = await fetch('http://127.0.0.1:' + config.adminPort + '/_admin/users' + path, {
    method: 'POST', headers: { Authorization: 'Bearer ' + adminToken, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!r.ok) throw new Error('Admin ' + path + ' HTTP ' + r.status + ': ' + (await r.text()).slice(0, 350))
  return r.json()
}

function request(user, path, body) {
  const headers = { Host: config.publicHost, 'X-Forwarded-Proto': 'https', Origin: config.publicOrigin }
  if (user.cookie) headers.Cookie = user.cookie
  if (body) headers['Content-Type'] = 'application/json'
  return new Promise((resolve, reject) => {
    const req = http.request({ ...driver.endpoint('dsh-u-' + user.slot), headers, path, method: body ? 'POST' : 'GET', timeout: 15000 }, res => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', chunk => { text += chunk })
      res.on('error', reject)
      res.on('end', () => resolve({ status: res.statusCode, cookies: res.headers['set-cookie'], text }))
    })
    req.on('error', reject)
    req.on('timeout', () => req.destroy(new Error('HTTP timeout')))
    req.end(body)
  })
}

function report(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const at = p => Math.round(sorted[Math.ceil(sorted.length * p) - 1])
  return { n: sorted.length, p50Ms: at(0.5), p95Ms: at(0.95), maxMs: at(1) }
}

async function together(jobs) {
  const result = await Promise.allSettled(jobs)
  const failures = result.filter(x => x.status === 'rejected')
  if (failures.length) throw new Error(failures.length + '/' + jobs.length + ' failed: ' + failures[0].reason.message)
  return result.map(x => x.value)
}

try {
  for (let i = 0; i < count; i++) {
    const { user } = await admin('', { name: prefix + (i + 1), mustChangePassword: false })
    users.push(user)
  }
  console.log(JSON.stringify({ stage: 'created', users: users.length, prefix }))
  const coldStart = performance.now()
  const starts = await together(users.map(async user => {
    const { instance } = await admin('/' + user.name + '/instance', { action: 'start' })
    if (instance.status !== 'ready') throw new Error(user.name + ' did not start')
    return performance.now() - coldStart
  }))
  console.log(JSON.stringify({ stage: 'ready', ...report(starts) }))
  await together(users.map(async user => {
    const token = extractToken(await driver.logs('dsh-u-' + user.slot))
    if (!token) throw new Error('Missing launch URL')
    const auth = await request(user, '/?token=' + encodeURIComponent(token))
    user.cookie = auth.cookies?.find(x => x.startsWith('dsh-auth-'))?.split(';')[0]
    if (auth.status !== 303 || !user.cookie) throw new Error('Cookie exchange failed')
    const home = await request(user, '/')
    if (home.status !== 200 || !home.text.includes('id="root"')) throw new Error('Invalid application page')
  }))
  const times = []
  const start = performance.now()
  for (let i = 0; i < rounds; i++) {
    const ms = await together(users.map(async user => {
      const rpcId = randomUUID()
      const t = performance.now()
      const res = await request(user, '/api/session/list', JSON.stringify({
        type: 'client-request', rpcId, method: 'session/list', payload: { args: { _request: {} } },
      }))
      const reply = JSON.parse(res.text)
      if (res.status !== 200 || reply.rpcId !== rpcId || !reply.result?.ok || !Array.isArray(reply.result.value.items)) throw new Error('Invalid session/list response')
      return performance.now() - t
    }))
    times.push(...ms)
    if (i + 1 < rounds) await sleep(1000)
  }
  console.log(JSON.stringify({ stage: 'rpc', parallel: count, rounds, elapsedMs: Math.round(performance.now() - start), ...report(times) }))
} finally {
  for (let i = 0; i < users.length; i += 8) {
    await together(users.slice(i, i + 8).map(user => admin('/' + user.name + '/delete', { archive: false })))
  }
  console.log(JSON.stringify({ stage: 'removed', users: users.length }))
}
