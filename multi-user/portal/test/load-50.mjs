/**
 * 50 账号 / 50 实例压测（本地，不需要 Docker）。
 *
 * 覆盖：批量建号 → 批量启动实例 → 每个账号登录/launch/访问实例 → 跨用户拒绝
 *       → 批量删除（一半归档、一半直接删）→ 槽位释放 → 会话失效。
 *
 * 用法：
 *   cd multi-user/portal && node test/load-50.mjs
 *   LOAD_TOTAL=100 LOAD_CONCURRENCY=10 node test/load-50.mjs
 *
 * 说明：使用 spawn 驱动启动 test/fake-dsh.mjs 模拟实例，占用宿主 31101 起的端口；
 * 运行前请确认这些端口空闲，或设置 DSH_PORT_BASE 换一段。
 */
import { spawn } from 'node:child_process'
import { promises as fsp } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const portalDir = path.resolve(here, '..')
const TOTAL = Number(process.env.LOAD_TOTAL ?? 50)
const CONCURRENCY = Number(process.env.LOAD_CONCURRENCY ?? 8)
const PORT = Number(process.env.LOAD_PORT ?? 32700)
const ADMIN_PORT = Number(process.env.LOAD_ADMIN_PORT ?? 32701)
const PORT_BASE = Number(process.env.DSH_PORT_BASE ?? 31100)
const ORIGIN = `http://127.0.0.1:${PORT}`
const ADMIN = `http://127.0.0.1:${ADMIN_PORT}`
const PASSWORD = 'Gov@2026pass'

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

function cookieJar() {
  const jar = new Map()
  return {
    absorb(response) {
      for (const cookie of response.headers.getSetCookie?.() ?? []) {
        const [pair] = cookie.split(';')
        const index = pair.indexOf('=')
        const name = pair.slice(0, index).trim()
        const value = pair.slice(index + 1).trim()
        if (value === '') jar.delete(name)
        else jar.set(name, value)
      }
    },
    header() {
      return [...jar.entries()].map(([name, value]) => `${name}=${value}`).join('; ')
    },
    get(name) {
      return jar.get(name)
    },
  }
}

async function waitFor(fn, { timeoutMs = 20_000, intervalMs = 300, label = '条件' } = {}) {
  const deadline = Date.now() + timeoutMs
  let lastError = null
  while (Date.now() < deadline) {
    try {
      const value = await fn()
      if (value) return value
    } catch (err) {
      lastError = err
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
  throw new Error(`${label}等待超时${lastError ? `：${lastError.message}` : ''}`)
}

/** 固定并发度执行。 */
async function pool(items, limit, fn) {
  let cursor = 0
  const width = Math.max(1, Math.min(limit, items.length))
  const workers = Array.from({ length: width }, async () => {
    for (;;) {
      const index = cursor
      cursor += 1
      if (index >= items.length) return
      await fn(items[index], index)
    }
  })
  await Promise.all(workers)
}

async function main() {
  const dataRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'dsh-load50-'))
  const env = {
    ...process.env,
    DSH_DATA_ROOT: dataRoot,
    DSH_BACKUP_DIR: path.join(dataRoot, 'backups'),
    DSH_INSTANCE_DRIVER: 'spawn',
    PORTAL_CAPTCHA_BYPASS: '1',
    PUBLIC_ORIGIN: ORIGIN,
    PORT: String(PORT),
    ADMIN_PORT: String(ADMIN_PORT),
    HOST: '127.0.0.1',
    ADMIN_HOST: '127.0.0.1',
    DSH_SLOT_MAX: String(Math.max(50, TOTAL)),
    DSH_PORT_BASE: String(PORT_BASE),
    LOG_LEVEL: 'warn',
    NODE_ENV: 'test',
  }

  const child = spawn(process.execPath, [path.join(portalDir, 'src', 'main.mjs')], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout.on('data', (chunk) => { output += chunk.toString('utf8') })
  child.stderr.on('data', (chunk) => { output += chunk.toString('utf8') })

  const startedAt = Date.now()
  const timings = {}

  try {
    await waitFor(async () => (await fetch(`${ORIGIN}/_dsh/health`)).ok, { label: '门户启动' })
    const adminToken = (await fsp.readFile(path.join(dataRoot, 'gateway', 'admin.token'), 'utf8')).trim()

    async function adminJson(method, endpoint, body) {
      const response = await fetch(`${ADMIN}${endpoint}`, {
        method,
        headers: {
          Authorization: `Bearer ${adminToken}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const text = await response.text()
      let data = text
      try {
        data = text ? JSON.parse(text) : null
      } catch {
        /* 保留文本 */
      }
      if (!response.ok) {
        throw new Error(`${method} ${endpoint} -> ${response.status} ${typeof data === 'string' ? data : JSON.stringify(data)}`)
      }
      return data
    }

    async function login(name) {
      const jar = cookieJar()
      const page = await fetch(`${ORIGIN}/login`)
      jar.absorb(page)
      const csrf = /name="csrf_token" value="([^"]+)"/.exec(await page.text())?.[1]
      if (!csrf) throw new Error(`${name}：登录页缺少 CSRF`)
      const response = await fetch(`${ORIGIN}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: jar.header() },
        body: new URLSearchParams({
          csrf_token: csrf,
          username: name,
          password: PASSWORD,
          captcha: 'ABCD',
        }),
        redirect: 'manual',
      })
      if (response.status !== 302) throw new Error(`${name}：登录返回 ${response.status}`)
      jar.absorb(response)
      if (!jar.get('dsh_portal_session')) throw new Error(`${name}：登录后无门户会话`)
      return jar
    }

    async function launch(name, jar) {
      const next = `/u/${name}/`
      const url = `${ORIGIN}/_dsh/launch?next=${encodeURIComponent(next)}`
      let response = await fetch(url, { headers: { Cookie: jar.header() }, redirect: 'manual' })
      if (response.status === 200) {
        await waitFor(async () => {
          const status = await fetch(`${ORIGIN}/_dsh/status?next=${encodeURIComponent(next)}`, {
            headers: { Cookie: jar.header() },
          })
          const data = await status.json()
          if (data.state === 'failed') throw new Error(`${name}：实例启动失败 ${data.message}`)
          return data.state === 'ready'
        }, { timeoutMs: 90_000, label: `${name} 实例就绪` })
        response = await fetch(url, { headers: { Cookie: jar.header() }, redirect: 'manual' })
      }
      if (response.status !== 302) throw new Error(`${name}：launch 返回 ${response.status}`)
      const dshCookie = (response.headers.getSetCookie?.() ?? []).find((value) => value.startsWith('dsh-auth-'))
      if (!dshCookie) throw new Error(`${name}：launch 未下发 DSH Cookie`)
      return dshCookie.split(';')[0]
    }

    // 1. 批量建号
    const created = []
    await pool(Array.from({ length: TOTAL }, (_, index) => index + 1), CONCURRENCY, async (number) => {
      const name = `u${String(number).padStart(2, '0')}`
      const data = await adminJson('POST', '/_admin/users', {
        name,
        display: `测试用户${String(number).padStart(2, '0')}`,
        password: PASSWORD,
        mustChangePassword: false,
      })
      created.push({ name, number, slot: data.user.slot })
    })
    const slots = new Set(created.map((user) => user.slot))
    assert(slots.size === TOTAL, `槽位重复：期望 ${TOTAL} 个不同槽位，实际 ${slots.size}`)
    timings.create = Date.now() - startedAt
    console.log(`[1/5] 创建账号 ${TOTAL} 个，用时 ${timings.create} ms`)

    // 2. 批量启动实例
    const startAt = Date.now()
    await pool(created, CONCURRENCY, async (user) => {
      const data = await adminJson('POST', `/_admin/users/${encodeURIComponent(user.name)}/instance`, { action: 'start' })
      if (data.instance.status !== 'ready') throw new Error(`${user.name}：实例状态 ${data.instance.status}`)
    })
    timings.start = Date.now() - startAt
    console.log(`[2/5] 启动实例 ${TOTAL} 个，用时 ${timings.start} ms`)

    // 3. 每个账号登录、launch、访问实例
    const useAt = Date.now()
    const jars = new Map()
    let used = 0
    await pool(created, Math.min(5, CONCURRENCY), async (user) => {
      const jar = await login(user.name)
      jars.set(user.name, jar)
      const dshCookie = await launch(user.name, jar)
      const response = await fetch(`http://127.0.0.1:${PORT_BASE + user.slot}/`, {
        headers: { Cookie: dshCookie },
      })
      const body = await response.text()
      if (response.status !== 200 || !body.includes('fake dsh')) {
        throw new Error(`${user.name}：实例访问失败 status=${response.status}`)
      }
      used += 1
    })
    assert(used === TOTAL, `成功使用 ${used}/${TOTAL}`)
    timings.use = Date.now() - useAt
    console.log(`[3/5] 登录并访问实例 ${used} 个，用时 ${timings.use} ms`)

    // 4. 跨用户隔离抽查
    const sample = created[0]
    const other = created[1]
    const cross = await fetch(`${ORIGIN}/_dsh/auth`, {
      headers: { Cookie: jars.get(sample.name).header(), 'X-Original-URI': `/u/${other.name}/` },
    })
    assert(cross.status === 403, `跨用户鉴权应 403，实际 ${cross.status}`)
    console.log(`[4/5] 跨用户隔离通过：${sample.name} 访问 ${other.name} 被拒绝`)

    // 5. 批量删除：偶数归档，奇数直接删
    const deleteAt = Date.now()
    let archived = 0
    await pool(created, Math.min(5, CONCURRENCY), async (user) => {
      const archive = user.number % 2 === 0
      const data = await adminJson('POST', `/_admin/users/${encodeURIComponent(user.name)}/delete`, { archive })
      if (archive) {
        if (!data.archivePath) throw new Error(`${user.name}：未返回归档路径`)
        const exists = await fsp.stat(path.join(data.archivePath, 'data')).then(() => true).catch(() => false)
        if (!exists) throw new Error(`${user.name}：归档目录不存在`)
        archived += 1
      } else if (data.archivePath !== null) {
        throw new Error(`${user.name}：--no-archive 仍返回归档路径`)
      }
    })
    timings.delete = Date.now() - deleteAt
    assert(archived === Math.floor(TOTAL / 2), `归档数量错误：期望 ${Math.floor(TOTAL / 2)}，实际 ${archived}`)

    const remaining = await adminJson('GET', '/_admin/users')
    assert(remaining.users.length === 0, `删除后仍有 ${remaining.users.length} 个账号`)
    const leftover = await fsp.readdir(path.join(dataRoot, 'users'))
    assert(leftover.length === 0, `删除后仍有 ${leftover.length} 个数据目录`)

    // 槽位释放：新建账号应拿到最小空闲槽位
    const reused = await adminJson('POST', '/_admin/users', {
      name: 'finaluser',
      display: '槽位校验',
      password: PASSWORD,
      mustChangePassword: false,
    })
    assert(reused.user.slot === 1, `槽位未释放：期望 1，实际 ${reused.user.slot}`)
    await adminJson('POST', '/_admin/users/finaluser/delete', { archive: false })

    // 删除后原会话应失效
    const revoked = await fetch(`${ORIGIN}/_dsh/auth`, {
      headers: { Cookie: jars.get(sample.name).header(), 'X-Original-URI': `/u/${sample.name}/` },
    })
    assert(revoked.status === 401, `删除账号后会话仍有效：${revoked.status}`)

    console.log(`[5/5] 删除 ${TOTAL} 个账号（归档 ${archived} 个），用时 ${timings.delete} ms`)
    console.log('')
    console.log(`压测通过：${TOTAL} 账号 / ${TOTAL} 实例，总耗时 ${Date.now() - startedAt} ms`)
    console.log(`  建号 ${timings.create} ms | 启动 ${timings.start} ms | 使用 ${timings.use} ms | 删除 ${timings.delete} ms`)
  } catch (err) {
    console.error(`50 账号压测失败：${err.message}`)
    if (output) console.error(`--- portal 输出 ---\n${output}`)
    process.exitCode = 1
  } finally {
    child.kill('SIGTERM')
    await Promise.race([
      new Promise((resolve) => child.once('exit', resolve)),
      new Promise((resolve) => setTimeout(resolve, 5_000)),
    ])
    if (child.exitCode === null) child.kill('SIGKILL')
    await fsp.rm(dataRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {})
  }
}

main()
