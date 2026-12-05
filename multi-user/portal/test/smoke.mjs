/**
 * 端到端冒烟测试：不依赖 Docker，使用 spawn 驱动 + 假 DSH。
 * 覆盖：创建账号 → 登录 → 启动页 → launch 换 Cookie → auth_request 跨用户拒绝 → 登出。
 */
import { spawn } from 'node:child_process'
import { promises as fsp } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as auth from '../src/auth.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const portalDir = path.resolve(here, '..')
const PORT = 32100
const ADMIN_PORT = 32101
const ORIGIN = `http://127.0.0.1:${PORT}`

function assert(condition, message) {
  if (!condition) throw new Error(`断言失败：${message}`)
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
    clear() {
      jar.clear()
    },
  }
}

async function main() {
  // 口令与验证码单元校验（不经过 HTTP）
  const record = await auth.hashPassword('Gov@2026pass')
  assert(await auth.verifyPassword('Gov@2026pass', record), '正确口令应校验通过')
  assert(!await auth.verifyPassword('Wrong@2026pass', record), '错误口令不应通过')
  assert(auth.passwordProblems('short', { username: 'alice' }).length > 0, '弱口令应被拒绝')
  assert(auth.passwordProblems('Gov@2026pass', { username: 'alice' }).length === 0, '合规口令应通过')
  const secret = Buffer.from('00'.repeat(32), 'hex')
  const code = auth.newCaptcha()
  const signed = auth.signCaptcha(code, secret)
  assert(auth.verifyCaptcha(signed, code.toLowerCase(), secret, 300_000), '验证码应大小写不敏感通过')
  assert(!auth.verifyCaptcha(signed, 'ZZZZ', secret, 300_000), '错误验证码不应通过')
  assert(!auth.verifyCaptcha('bad-value', code, secret, 300_000), '被篡改的验证码 Cookie 不应通过')

  const dataRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'dsh-portal-test-'))
  const env = {
    ...process.env,
    DSH_DATA_ROOT: dataRoot,
    DSH_INSTANCE_DRIVER: 'spawn',
    PORTAL_CAPTCHA_BYPASS: '1',
    PUBLIC_ORIGIN: ORIGIN,
    DSH_BACKUP_DIR: path.join(dataRoot, 'backups'),
    PORT: String(PORT),
    ADMIN_PORT: String(ADMIN_PORT),
    HOST: '127.0.0.1',
    ADMIN_HOST: '127.0.0.1',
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

  const jar = cookieJar()
  try {
    await waitFor(async () => {
      const response = await fetch(`${ORIGIN}/_dsh/health`)
      return response.ok
    }, { label: '门户启动' })

    const adminToken = (await fsp.readFile(path.join(dataRoot, 'gateway', 'admin.token'), 'utf8')).trim()
    const adminHeaders = { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }

    // 1. 创建账号
    const created = await fetch(`http://127.0.0.1:${ADMIN_PORT}/_admin/users`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'alice', display: '张三', password: 'Gov@2026pass', mustChangePassword: false }),
    })
    assert(created.status === 201, `创建账号返回 ${created.status}`)
    const createdBody = await created.json()
    assert(createdBody.user.slot === 1, `首个账号槽位应为 1，实际 ${createdBody.user.slot}`)

    const listed = await fetch(`http://127.0.0.1:${ADMIN_PORT}/_admin/users`, { headers: adminHeaders })
    assert(listed.status === 200, `管理 API 列表返回 ${listed.status}`)
    const listedBody = await listed.json()
    assert(listedBody.users.length === 1 && listedBody.users[0].name === 'alice', '管理 API 未返回刚创建的账号')

    // 2. 登录页与 CSRF
    const loginPage = await fetch(`${ORIGIN}/login`)
    jar.absorb(loginPage)
    const html = await loginPage.text()
    const csrf = /name="csrf_token" value="([^"]+)"/.exec(html)?.[1]
    assert(csrf, '登录页缺少 CSRF 字段')
    assert(jar.get('dsh_csrf') === csrf, 'CSRF Cookie 与表单不一致')

    // 3. 登录
    const login = await fetch(`${ORIGIN}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: jar.header() },
      body: new URLSearchParams({
        csrf_token: csrf,
        username: 'alice',
        password: 'Gov@2026pass',
        captcha: 'ABCD',
      }),
      redirect: 'manual',
    })
    assert(login.status === 302, `登录应 302，实际 ${login.status}`)
    assert(String(login.headers.get('location')).startsWith('/_dsh/launch'), '登录后未跳转 launch')
    jar.absorb(login)
    assert(jar.get('dsh_portal_session'), '登录后缺少门户会话 Cookie')

    // 4. 首次 launch：渲染启动页
    const launchUrl = `${ORIGIN}/_dsh/launch?next=${encodeURIComponent('/u/alice/')}`
    const firstLaunch = await fetch(launchUrl, { headers: { Cookie: jar.header() }, redirect: 'manual' })
    const firstBody = await firstLaunch.text()
    assert(firstLaunch.status === 200 && firstBody.includes('正在为您准备工作环境'), '首次 launch 应渲染启动页')

    // 5. 轮询状态直到就绪
    const ready = await waitFor(async () => {
      const response = await fetch(`${ORIGIN}/_dsh/status?next=${encodeURIComponent('/u/alice/')}`, {
        headers: { Cookie: jar.header() },
      })
      const data = await response.json()
      if (data.state === 'failed') throw new Error(`实例启动失败：${data.message}`)
      return data.state === 'ready'
    }, { label: '实例就绪', timeoutMs: 30_000 })

    assert(ready, '实例未就绪')

    // 6. 再次 launch：应 302 并下发 DSH Cookie
    const secondLaunch = await fetch(launchUrl, { headers: { Cookie: jar.header() }, redirect: 'manual' })
    assert(secondLaunch.status === 302, `就绪后 launch 应 302，实际 ${secondLaunch.status}`)
    assert(secondLaunch.headers.get('location') === '/u/alice/', 'launch 目标地址不正确')
    const dshCookie = (secondLaunch.headers.getSetCookie?.() ?? []).find((value) => value.startsWith('dsh-auth-'))
    assert(dshCookie, 'launch 未下发 DSH Cookie')
    assert(!/name=.*token/i.test(String(secondLaunch.headers.get('location'))), 'DSH token 不应出现在跳转地址')

    // 7. auth_request：本人 204，跨用户 403
    const ownAuth = await fetch(`${ORIGIN}/_dsh/auth`, {
      headers: { Cookie: jar.header(), 'X-Original-URI': '/u/alice/' },
    })
    assert(ownAuth.status === 204, `本人鉴权应 204，实际 ${ownAuth.status}`)

    const crossAuth = await fetch(`${ORIGIN}/_dsh/auth`, {
      headers: { Cookie: jar.header(), 'X-Original-URI': '/u/bob/' },
    })
    assert(crossAuth.status === 403, `跨用户鉴权应 403，实际 ${crossAuth.status}`)

    const anonymousAuth = await fetch(`${ORIGIN}/_dsh/auth`, { headers: { 'X-Original-URI': '/u/alice/' } })
    assert(anonymousAuth.status === 401, `未登录鉴权应 401，实际 ${anonymousAuth.status}`)

    // 8. 跨用户 launch 被拒
    const crossLaunch = await fetch(`${ORIGIN}/_dsh/launch?next=${encodeURIComponent('/u/bob/')}`, {
      headers: { Cookie: jar.header() },
      redirect: 'manual',
    })
    assert(crossLaunch.status === 403, `跨用户 launch 应 403，实际 ${crossLaunch.status}`)

    // 9. 滚动升级：删除旧容器并用新镜像重建
    const upgrade = await fetch(`http://127.0.0.1:${ADMIN_PORT}/_admin/users/alice/upgrade`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ image: 'dsh-zhongyou:test' }),
    })
    assert(upgrade.status === 200, `升级返回 ${upgrade.status}`)
    const upgradeBody = await upgrade.json()
    assert(upgradeBody.image === 'dsh-zhongyou:test', '升级后镜像不正确')
    assert(upgradeBody.instance.status === 'ready', `升级后实例状态为 ${upgradeBody.instance.status}`)
    const settingsDoc = JSON.parse(await fsp.readFile(path.join(dataRoot, 'gateway', 'settings.json'), 'utf8'))
    assert(settingsDoc.settings.dshImage === 'dsh-zhongyou:test', '镜像选择未持久化')

    const relaunchAfterUpgrade = await fetch(launchUrl, { headers: { Cookie: jar.header() }, redirect: 'manual' })
    assert(relaunchAfterUpgrade.status === 302, `升级后 launch 返回 ${relaunchAfterUpgrade.status}`)
    const newDshCookie = (relaunchAfterUpgrade.headers.getSetCookie?.() ?? []).find((value) => value.startsWith('dsh-auth-'))
    assert(newDshCookie && newDshCookie !== dshCookie, '升级后应下发新的 DSH Cookie')

    // 10. 首次登录强制改密
    const createdBob = await fetch(`http://127.0.0.1:${ADMIN_PORT}/_admin/users`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'bob', display: '李四', password: 'Init@2026pass', mustChangePassword: true }),
    })
    assert(createdBob.status === 201, `创建 bob 返回 ${createdBob.status}`)

    const bobJar = cookieJar()
    const bobLoginPage = await fetch(`${ORIGIN}/login`)
    bobJar.absorb(bobLoginPage)
    const bobCsrf = /name="csrf_token" value="([^"]+)"/.exec(await bobLoginPage.text())?.[1]
    const bobLogin = await fetch(`${ORIGIN}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: bobJar.header() },
      body: new URLSearchParams({ csrf_token: bobCsrf, username: 'bob', password: 'Init@2026pass', captcha: 'ABCD' }),
      redirect: 'manual',
    })
    assert(bobLogin.status === 302, `bob 登录返回 ${bobLogin.status}`)
    assert(bobLogin.headers.get('location') === '/_dsh/password', '首次登录应强制改密')
    bobJar.absorb(bobLogin)

    const passwordPage = await fetch(`${ORIGIN}/_dsh/password`, { headers: { Cookie: bobJar.header() } })
    assert(passwordPage.status === 200, `改密页返回 ${passwordPage.status}`)
    const pwdCsrf = /name="csrf_token" value="([^"]+)"/.exec(await passwordPage.text())?.[1]
    const changed = await fetch(`${ORIGIN}/_dsh/password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: bobJar.header() },
      body: new URLSearchParams({
        csrf_token: pwdCsrf,
        current_password: 'Init@2026pass',
        new_password: 'Lee@2026pass',
        confirm_password: 'Lee@2026pass',
      }),
      redirect: 'manual',
    })
    assert(changed.status === 302, `改密返回 ${changed.status}`)
    assert(String(changed.headers.get('location')).startsWith('/_dsh/launch'), '改密后应进入 launch')

    const bobLaunch = await fetch(`${ORIGIN}/_dsh/launch?next=${encodeURIComponent('/u/bob/')}`, {
      headers: { Cookie: bobJar.header() },
      redirect: 'manual',
    })
    assert(bobLaunch.status === 200, `改密后 launch 返回 ${bobLaunch.status}`)

    // 11. 删除账号：归档、清理数据目录、释放槽位
    const createdTemp = await fetch(`http://127.0.0.1:${ADMIN_PORT}/_admin/users`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'tempuser', display: '临时', password: 'Zx@2026pass', mustChangePassword: false }),
    })
    assert(createdTemp.status === 201, `创建临时账号返回 ${createdTemp.status}`)
    const tempBody = await createdTemp.json()
    const tempSlot = tempBody.user.slot
    const usersDoc = JSON.parse(await fsp.readFile(path.join(dataRoot, 'gateway', 'users.json'), 'utf8'))
    const tempDir = path.join(dataRoot, 'users', usersDoc.users.tempuser.uuid)

    const tempStart = await fetch(`http://127.0.0.1:${ADMIN_PORT}/_admin/users/tempuser/instance`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ action: 'start' }),
    })
    assert(tempStart.status === 200, `临时账号启动实例返回 ${tempStart.status}`)
    const tempDirExists = await fsp.stat(tempDir).then(() => true).catch(() => false)
    assert(tempDirExists, '临时账号数据目录未创建')

    const removed = await fetch(`http://127.0.0.1:${ADMIN_PORT}/_admin/users/tempuser/delete`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ archive: true }),
    })
    assert(removed.status === 200, `删除账号返回 ${removed.status}`)
    const removedBody = await removed.json()
    assert(removedBody.archivePath, '删除时未归档')
    const archived = await fsp.stat(path.join(removedBody.archivePath, 'data', 'workspace')).then(() => true).catch(() => false)
    assert(archived, '归档目录缺少 workspace')
    const tempGone = await fsp.stat(tempDir).then(() => false).catch(() => true)
    assert(tempGone, '删除后数据目录仍存在')

    const createdTemp2 = await fetch(`http://127.0.0.1:${ADMIN_PORT}/_admin/users`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'temp2', display: '临时2', password: 'Zx@2026pass', mustChangePassword: false }),
    })
    assert(createdTemp2.status === 201, `创建第二个临时账号返回 ${createdTemp2.status}`)
    const temp2Body = await createdTemp2.json()
    assert(temp2Body.user.slot === tempSlot, `槽位未释放：期望 ${tempSlot}，实际 ${temp2Body.user.slot}`)

    const purged = await fetch(`http://127.0.0.1:${ADMIN_PORT}/_admin/users/temp2/delete`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ archive: false }),
    })
    assert(purged.status === 200, `无归档删除返回 ${purged.status}`)
    const purgedBody = await purged.json()
    assert(purgedBody.archivePath === null, '--no-archive 仍产生归档路径')

    // 12. 审计记录
    const auditResponse = await fetch(`http://127.0.0.1:${ADMIN_PORT}/_admin/audit?limit=100`, { headers: adminHeaders })
    const auditBody = await auditResponse.json()
    assert(auditBody.entries.some((entry) => entry.action === 'login' && entry.result === 'ok' && entry.user === 'alice'), '审计缺少登录成功记录')
    assert(auditBody.entries.some((entry) => entry.action === 'cross-user' && entry.result === 'deny'), '审计缺少跨用户拒绝记录')
    assert(auditBody.entries.some((entry) => entry.action === 'password-change' && entry.result === 'ok'), '审计缺少改密记录')
    assert(auditBody.entries.some((entry) => entry.action === 'user-delete' && entry.result === 'ok'), '审计缺少删除账号记录')

    // 13. 登出
    const logoutPage = await fetch(`${ORIGIN}/logout`, { headers: { Cookie: jar.header() } })
    assert(logoutPage.status === 200 && (await logoutPage.text()).includes('确认退出'), '登出确认页渲染失败')
    const sessionCookie = jar.get('dsh_portal_session')
    const csrfCookie = jar.get('dsh_csrf')
    const logout = await fetch(`${ORIGIN}/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: jar.header() },
      body: new URLSearchParams({ csrf_token: csrfCookie }),
      redirect: 'manual',
    })
    assert(logout.status === 302 && logout.headers.get('location') === '/login', '登出应跳转登录页')

    const afterLogout = await fetch(`${ORIGIN}/_dsh/auth`, {
      headers: { Cookie: `dsh_portal_session=${sessionCookie}`, 'X-Original-URI': '/u/alice/' },
    })
    assert(afterLogout.status === 401, `登出后会话应失效，实际 ${afterLogout.status}`)

    console.log('冒烟测试通过：登录 / 启动页 / 换 Cookie / 跨用户拒绝 / 滚动升级 / 强制改密 / 删除账号 / 审计 / 登出')
  } catch (err) {
    console.error(`冒烟测试失败：${err.message}`)
    if (output) console.error(`--- portal 输出 ---\n${output}`)
    process.exitCode = 1
  } finally {
    child.kill('SIGTERM')
    await new Promise((resolve) => child.once('exit', resolve))
    await fsp.rm(dataRoot, { recursive: true, force: true }).catch(() => {})
  }
}

main()
