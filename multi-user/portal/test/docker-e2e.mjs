/**
 * 真实 Docker 端到端测试：用 dsh-zhongyou 镜像跑 2 个真实实例。
 *
 * 覆盖：Docker 驱动建容器 → 启动 → 日志取 token → 服务端换 Cookie →
 *       访问实例 → profile 渲染 → 跨用户拒绝 → 删除容器与数据。
 *
 * 用法（Windows 需 Docker Desktop 已启动）：
 *   node test/docker-e2e.mjs
 * 可用环境变量：
 *   DSH_IMAGE（默认 dsh-zhongyou:20261204）
 *   DOCKER_SOCKET（默认 Windows 管道 / Linux socket）
 *   DSH_PORT_BASE（默认 31100）
 */
import { spawn, execFile } from 'node:child_process'
import { promises as fsp } from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { migrateProfileText } from '../src/profile.mjs'

const run = promisify(execFile)
const here = path.dirname(fileURLToPath(import.meta.url))
const portalDir = path.resolve(here, '..')
const PORT = Number(process.env.E2E_PORT ?? 32900)
const ADMIN_PORT = Number(process.env.E2E_ADMIN_PORT ?? 32901)
const PORT_BASE = Number(process.env.DSH_PORT_BASE ?? 31100)
const ORIGIN = `http://127.0.0.1:${PORT}`
const ADMIN = `http://127.0.0.1:${ADMIN_PORT}`
const NETWORK = process.env.E2E_NETWORK ?? 'dsh-e2e-net'
const IMAGE = process.env.DSH_IMAGE ?? 'dsh-zhongyou:20261204'
const SOCKET = process.env.DOCKER_SOCKET
  ?? (process.platform === 'win32' ? '//./pipe/dockerDesktopLinuxEngine' : '/var/run/docker.sock')
const PASSWORD = 'Gov@2026pass'
const NAMES = ['real01', 'real02']

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

async function waitFor(fn, { timeoutMs = 20_000, intervalMs = 500, label = '条件' } = {}) {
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

/** 访问实例时必须保留公网 Host，DSH 的 Cookie 名按 authority 计算。 */
function getWithHost(port, host, cookie) {
  return new Promise((resolve, reject) => {
    const request = http.request({
      host: '127.0.0.1',
      port,
      method: 'GET',
      path: '/',
      headers: { Host: host, Cookie: cookie, 'User-Agent': 'dsh-e2e' },
      timeout: 10_000,
    }, (response) => {
      const chunks = []
      response.on('data', (chunk) => chunks.push(chunk))
      response.on('end', () => resolve({
        status: response.statusCode,
        body: Buffer.concat(chunks).toString('utf8'),
      }))
    })
    request.on('timeout', () => request.destroy(new Error('timeout')))
    request.on('error', reject)
    request.end()
  })
}

async function main() {
  // 旧 profile 迁移：补齐平台统一密钥引用、补充关闭首启引导，且保持幂等
  const keylessProfile = [
    '- id: llm-pi-ai',
    '  config:',
    '    providers:',
    '      hz-vibecoding:',
    '        api: openai-completions',
    '        baseURL: http://example.invalid/v1',
    '',
  ].join('\n')
  const migrated = migrateProfileText(keylessProfile)
  assert(migrated.text.includes('\n        apiKeyEnv: HZ_VIBECODING_API_KEY\n'), '迁移后缺少统一密钥引用')
  assert(migrated.text.includes('credentialOnboarding: false'), '迁移后缺少关闭首启引导的配置')
  assert(migrateProfileText(migrated.text).changed === false, 'profile 迁移不是幂等的')
  const rewritten = migrateProfileText(migrated.text)
  assert(rewritten.text === migrated.text, '已包含 apiKeyEnv 的 profile 被改写')

  const dataRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'dsh-docker-e2e-'))
  await fsp.mkdir(path.join(dataRoot, 'secrets'), { recursive: true })
  await fsp.writeFile(path.join(dataRoot, 'secrets', 'vllm.key'), 'internal', { mode: 0o400 })

  const env = {
    ...process.env,
    DSH_DATA_ROOT: dataRoot,
    DSH_BACKUP_DIR: path.join(dataRoot, 'backups'),
    DSH_INSTANCE_DRIVER: 'docker',
    DOCKER_SOCKET: SOCKET,
    DSH_IMAGE: IMAGE,
    DSH_NETWORK: NETWORK,
    DSH_PORT_BASE: String(PORT_BASE),
    DSH_SLOT_MAX: '50',
    PORTAL_CAPTCHA_BYPASS: '1',
    PUBLIC_ORIGIN: ORIGIN,
    PORT: String(PORT),
    ADMIN_PORT: String(ADMIN_PORT),
    HOST: '127.0.0.1',
    ADMIN_HOST: '127.0.0.1',
    HZ_VIBECODING_BASE_URL: 'http://127.0.0.1:9/v1',
    HZ_VIBECODING_MODELS: 'test-model',
    HZ_VIBECODING_DEFAULT_MODEL: 'test-model',
    LOG_LEVEL: 'info',
    NODE_ENV: 'test',
  }

  const child = spawn(process.execPath, [path.join(portalDir, 'src', 'main.mjs')], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout.on('data', (chunk) => { output += chunk.toString('utf8') })
  child.stderr.on('data', (chunk) => { output += chunk.toString('utf8') })

  const created = []
  try {
    await run('docker', ['network', 'rm', NETWORK]).catch(() => {})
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

    // 1. 创建并启动两个真实实例
    for (const [index, name] of NAMES.entries()) {
      const data = await adminJson('POST', '/_admin/users', {
        name,
        display: `真实测试${index + 1}`,
        password: PASSWORD,
        mustChangePassword: false,
      })
      created.push({ name, slot: data.user.slot })
    }
    console.log(`创建账号：${created.map((item) => `${item.name}(slot=${item.slot})`).join(', ')}`)

    const startAt = Date.now()
    await Promise.all(created.map(async (user) => {
      await adminJson('POST', `/_admin/users/${user.name}/instance`, { action: 'start' })
    }))
    console.log(`真实实例启动完成，用时 ${Date.now() - startAt} ms`)

    // 2. 实例日志与 profile
    for (const user of created) {
      const container = `dsh-u-${user.slot}`
      const { stdout: binds } = await run('docker', ['inspect', container, '--format', '{{json .HostConfig.Binds}}'])
      console.log(`${container} binds=${binds.trim()}`)
      const { stdout: mountedTemplate } = await run('docker', ['exec', container, 'cat', '/opt/dsh/profile-base.yml'])
      const templateHasKeyRef = /(^|\n)\s*apiKeyEnv:/.test(mountedTemplate)
      console.log(`${container} template-has-apiKeyEnv=${templateHasKeyRef}`)
      assert(templateHasKeyRef, `${container} 挂载的模板缺少统一密钥引用`)

      const { stdout: logs, stderr: logErr } = await run('docker', ['logs', container])
      const text = `${logs}${logErr}`
      assert(text.includes('[entrypoint] 启动构建版'), `${container} 未使用构建版启动`)
      assert(/dsh web: https?:\/\//.test(text), `${container} 未打印启动 URL`)

      const { stdout: profile } = await run('docker', ['exec', container, 'cat', '/var/lib/dsh/profiles/web/cordis.patch.yml'])
      assert(profile.includes('baseURL: http://127.0.0.1:9/v1'), `${container} profile 的 baseURL 未渲染`)
      assert(profile.includes('documentsDirectory: /workspace'), `${container} profile 缺少 /workspace`)
      assert(profile.includes('- id: test-model'), `${container} profile 模型列表未渲染`)
      assert(profile.includes('apiKeyEnv: HZ_VIBECODING_API_KEY'), `${container} profile 缺少统一密钥引用`)
      assert(profile.includes('credentialOnboarding: false'), `${container} profile 未关闭 API Key 引导`)
    }
    console.log('容器日志与 profile 渲染校验通过')

    // 3. 登录、launch、访问实例
    const jar = cookieJar()
    const loginPage = await fetch(`${ORIGIN}/login`)
    jar.absorb(loginPage)
    const csrf = /name="csrf_token" value="([^"]+)"/.exec(await loginPage.text())?.[1]
    assert(csrf, '登录页缺少 CSRF')
    const login = await fetch(`${ORIGIN}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: jar.header() },
      body: new URLSearchParams({
        csrf_token: csrf,
        username: NAMES[0],
        password: PASSWORD,
        captcha: 'ABCD',
      }),
      redirect: 'manual',
    })
    assert(login.status === 302, `登录返回 ${login.status}`)
    jar.absorb(login)

    const launch = await fetch(`${ORIGIN}/_dsh/launch?next=${encodeURIComponent(`/u/${NAMES[0]}/`)}`, {
      headers: { Cookie: jar.header() },
      redirect: 'manual',
    })
    assert(launch.status === 302, `launch 返回 ${launch.status}`)
    const dshCookie = (launch.headers.getSetCookie?.() ?? []).find((value) => value.startsWith('dsh-auth-'))
    assert(dshCookie, 'launch 未下发 DSH Cookie')

    const slot = created[0].slot
    const instance = await getWithHost(PORT_BASE + slot, `127.0.0.1:${PORT}`, dshCookie.split(';')[0])
    assert(instance.status === 200, `实例首页返回 ${instance.status}`)
    assert(/<html|<base|dsh/i.test(instance.body), '实例首页内容异常')
    console.log(`实例访问通过：HTTP ${instance.status}，页面 ${instance.body.length} 字节`)

    // 4. 跨用户拒绝
    const cross = await fetch(`${ORIGIN}/_dsh/auth`, {
      headers: {
        Cookie: jar.header(),
        'X-Original-URI': `/u/${NAMES[1]}/`,
      },
    })
    assert(cross.status === 403, `跨用户鉴权应 403，实际 ${cross.status}`)
    console.log('跨用户隔离通过')

    // 5. 删除两个账号，容器与数据目录应清理
    for (const user of created) {
      await adminJson('POST', `/_admin/users/${user.name}/delete`, { archive: false })
    }
    const { stdout: remaining } = await run('docker', ['ps', '-a', '--filter', 'name=dsh-u-', '--format', '{{.Names}}'])
    assert(remaining.trim() === '', `删除后仍有容器：${remaining.trim()}`)
    const leftover = await fsp.readdir(path.join(dataRoot, 'users'))
    assert(leftover.length === 0, `删除后仍有数据目录：${leftover.length}`)

    console.log('真实 Docker 端到端测试通过：2 实例创建 / 启动 / 登录 / 访问 / 隔离 / 删除')
  } catch (err) {
    console.error(`真实 Docker 端到端测试失败：${err.message}`)
    if (output) console.error(`--- portal 输出 ---\n${output}`)
    for (const user of created) {
      await run('docker', ['logs', '--tail', '80', `dsh-u-${user.slot}`]).then(({ stdout, stderr }) => {
        console.error(`--- dsh-u-${user.slot} 日志 ---\n${stdout}${stderr}`)
      }).catch(() => {})
    }
    process.exitCode = 1
  } finally {
    child.kill('SIGTERM')
    await Promise.race([
      new Promise((resolve) => child.once('exit', resolve)),
      new Promise((resolve) => setTimeout(resolve, 5_000)),
    ])
    if (child.exitCode === null) child.kill('SIGKILL')
    for (const user of created) {
      await run('docker', ['rm', '-f', `dsh-u-${user.slot}`]).catch(() => {})
    }
    await run('docker', ['network', 'rm', NETWORK]).catch(() => {})
    await fsp.rm(dataRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {})
  }
}

main()
