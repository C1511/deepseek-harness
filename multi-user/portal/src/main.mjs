/**
 * 门户 HTTP 服务：
 *  - 浏览器侧：登录、会话、验证码、启动页、launch、错误页，以及 /assets/ 下的页面素材
 *  - nginx 侧：/_dsh/auth 鉴权子请求、/_dsh/health
 *  - 管理侧：127.0.0.1:3101 上的 /_admin/*（Bearer 令牌，供 userctl 调用）
 */
import http from 'node:http'
import { createHash } from 'node:crypto'
import { promises as fsp } from 'node:fs'
import { join as joinPath } from 'node:path'
import { pathToFileURL } from 'node:url'
import { config } from './config.mjs'
import log from './log.mjs'
import { Store } from './store.mjs'
import * as auth from './auth.mjs'
import { renderCaptcha } from './captcha.mjs'
import { renderLogin, renderStarting, renderError, renderPassword, renderLogout, renderAdmin, renderPublish } from './pages.mjs'
import { Scheduler } from './scheduler.mjs'
import { createDriver } from './drivers/index.mjs'
import { handleAsset, assetUrl } from './assets.mjs'
import { PlatformResources } from './platform.mjs'

const HTML = 'text/html; charset=utf-8'
const USER_NAME = /^[a-z0-9][a-z0-9_-]{2,31}$/
const IMAGE_NAME = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,254}$/

function parseCookies(req) {
  const out = {}
  const raw = req.headers.cookie
  if (!raw) return out
  for (const part of raw.split(';')) {
    const index = part.indexOf('=')
    if (index <= 0) continue
    const name = part.slice(0, index).trim()
    if (!name || Object.hasOwn(out, name)) continue
    out[name] = part.slice(index + 1).trim()
  }
  return out
}

function serializeCookie(name, value, { maxAge, httpOnly = true, sameSite = 'Lax', path = '/' } = {}) {
  let cookie = `${name}=${value}; Path=${path}; SameSite=${sameSite}`
  if (httpOnly) cookie += '; HttpOnly'
  if (config.cookieSecure) cookie += '; Secure'
  if (maxAge !== undefined) cookie += `; Max-Age=${Math.max(0, Math.floor(maxAge / 1000))}`
  return cookie
}

function baseHeaders(extra = {}) {
  return {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    ...extra,
  }
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, baseHeaders(headers))
  res.end(body)
}

function sendJson(res, status, value) {
  send(res, status, `${JSON.stringify(value)}\n`, { 'Content-Type': 'application/json; charset=utf-8' })
}

function sendHtml(res, status, html, headers = {}) {
  send(res, status, html, { 'Content-Type': HTML, ...headers })
}

function redirect(res, location, setCookies = []) {
  const headers = { Location: location }
  if (setCookies.length === 1) headers['Set-Cookie'] = setCookies[0]
  else if (setCookies.length > 1) headers['Set-Cookie'] = setCookies
  send(res, 302, '', headers)
}

function readBody(req, limit = 128 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('请求体过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function parseForm(text) {
  return Object.fromEntries(new URLSearchParams(text))
}

function clientIp(req) {
  const real = req.headers['x-real-ip']
  if (typeof real === 'string' && real.trim()) return real.split(',')[0].trim()
  const forwarded = req.headers['x-forwarded-for']
  if (typeof forwarded === 'string' && forwarded.trim()) return forwarded.split(',')[0].trim()
  return req.socket.remoteAddress ?? ''
}

function userAgent(req) {
  return String(req.headers['user-agent'] ?? '').slice(0, 300)
}

function publicUser(user) {
  return {
    name: user.name,
    display: user.display,
    role: user.role,
    slot: user.slot,
    status: user.status,
    mustChangePassword: user.mustChangePassword,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
  }
}

/** 只允许跳回会话用户自己的空间；其他路径一律拒绝。 */
function ownSpacePath(raw, user) {
  const base = `/u/${user.name}/`
  if (!raw) return base
  const path = String(raw).split('?')[0]
  if (path === `/u/${user.name}` || path === base || path.startsWith(base)) return base
  return null
}

/** 给 DSH 下发的 Cookie 补 Secure；其余属性（Max-Age、HttpOnly、SameSite）原样保留。 */
function hardenDshCookie(cookie) {
  let value = cookie.replace(/;\s*Secure\b/gi, '')
  if (config.cookieSecure) value += '; Secure'
  return value
}

/** 4xx 输入错误：写进审计后原样回给设置页。 */
function invalidInput(message) {
  const error = new Error(message)
  error.status = 400
  return error
}

/** 展示覆盖允许的对象类型。 */
const PRESENTATION_KINDS = new Set(['skill', 'mcp', 'agent'])

/**
 * 校验展示名/描述覆盖请求。
 * @param {object} body - 请求体（JSON 或表单）。
 * @param {{allowPlatform: boolean}} options - 是否允许写入全局覆盖。
 * @returns {{kind: string, key: string, scope: string, displayName: string, description: string}} 规范化后的输入。
 */
function parsePresentation(body, { allowPlatform }) {
  const kind = String(body?.kind ?? '')
  if (!PRESENTATION_KINDS.has(kind)) throw invalidInput('对象类型无效。')
  const key = String(body?.key ?? '').trim()
  if (key === '' || key.length > 200) throw invalidInput('对象名无效。')
  const text = (value, label, max) => {
    const out = String(value ?? '').replace(/[\u0000-\u001f\u007f]/gu, ' ').trim()
    if (Array.from(out).length > max) throw invalidInput(`${label}不能超过 ${max} 个字符。`)
    return out
  }
  const wantsPlatform = body?.scope === 'platform'
  if (wantsPlatform && !allowPlatform) throw invalidInput('仅管理员可以修改平台展示。')
  return {
    kind,
    key,
    scope: wantsPlatform ? 'platform' : '',
    displayName: text(body?.displayName, '展示名', 60),
    description: text(body?.description, '描述', 300),
  }
}

/**
 * 校验设置页提交的警用知识库配置。
 * @param body - 请求体。
 * @param current - 当前已保存的配置，用于保留未重新填写的 Key。
 * @returns 规范化后的配置；服务地址为空表示清除该账号的配置。
 */
function parseWeKnoraConfig(body, current) {
  const baseUrl = String(body?.baseUrl ?? '').trim()
  if (baseUrl === '') return null
  let url
  try {
    url = new URL(baseUrl)
  } catch {
    throw invalidInput('服务地址需要是完整 URL，例如 http://10.0.0.8:8080/api/v1')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw invalidInput('服务地址必须以 http:// 或 https:// 开头')
  }
  const field = (value, label) => {
    const text = String(value ?? '').trim()
    if (text.length > 500) throw invalidInput(`${label}过长`)
    return text
  }
  const apiKey = body?.clearKey === true ? '' : field(body?.apiKey, 'API Key') || current?.apiKey || ''
  const tenantId = field(body?.tenantId, '租户 ID')
  const agentId = field(body?.agentId, '智能体 ID')
  const rawIds = Array.isArray(body?.knowledgeBaseIds)
    ? body.knowledgeBaseIds
    : String(body?.knowledgeBaseIds ?? '').split(',')
  const knowledgeBaseIds = rawIds.map((id) => String(id).trim()).filter((id) => id !== '')
  if (knowledgeBaseIds.length > 50) throw invalidInput('知识库 ID 不能超过 50 个')
  if (knowledgeBaseIds.some((id) => id.length > 200)) throw invalidInput('知识库 ID 过长')
  return {
    baseUrl: url.toString().replace(/\/+$/, ''),
    ...(apiKey === '' ? {} : { apiKey }),
    ...(tenantId === '' ? {} : { tenantId }),
    ...(agentId === '' ? {} : { agentId }),
    ...(knowledgeBaseIds.length === 0 ? {} : { knowledgeBaseIds }),
  }
}

/** 读取审计文件末尾若干行，供管理 API 查询。 */
async function readAuditTail(file, limit) {
  try {
    const text = await fsp.readFile(file, 'utf8')
    const lines = text.split('\n').filter((line) => line.trim() !== '')
    return lines.slice(-limit).map((line) => {
      try {
        return JSON.parse(line)
      } catch {
        return { raw: line }
      }
    })
  } catch (err) {
    if (err.code === 'ENOENT') return []
    throw err
  }
}

/**
 * 会话的对外标识：只返回不可逆短摘要，真实 sid 不下发给页面。
 * @param {string} sid - 服务端会话 id。
 * @returns {string} 16 位十六进制摘要。
 */
function sessionFingerprint(sid) {
  return createHash('sha256').update(String(sid)).digest('hex').slice(0, 16)
}

export async function createPortal() {
  const store = new Store(config)
  await store.init()

  const platformDir = joinPath(config.dataRoot, 'platform')
  const platform = new PlatformResources({
    config,
    listUsers: () => store.listUsers(),
    getWeKnora: (user) => store.getWeKnora(user?.name),
  })
  await platform.init()
  // 门户重启时把受管区块同步到存量用户 profile；运行中的容器由 DSH profile HMR 热加载
  const syncedProfiles = await platform.applyToAll()
  if (syncedProfiles > 0) log.info('已同步平台资源区块', { profiles: syncedProfiles })
  const adminClientJs = await fsp.readFile(new URL('./admin-client.js', import.meta.url), 'utf8')
  log.info('平台 profile 模板已就绪', { file: joinPath(platformDir, 'profile-base.yml') })

  const scheduler = new Scheduler({ config, store, driver: createDriver(config), platform })
  // A changed Helm image becomes the new default; retain manual upgrades between releases.
  if (config.driver === 'kubernetes' && store.getSetting('helmImage') !== config.dshImage) {
    await store.setSetting('dshImage', config.dshImage)
    await store.setSetting('helmImage', config.dshImage)
  }
  const savedImage = store.getSetting('dshImage')
  if (savedImage) scheduler.setImage(savedImage)
  await scheduler.init()

  const accountLimiter = new auth.RateLimiter({ windowMs: config.loginWindowMs, max: config.loginMaxFails })
  const ipLimiter = new auth.RateLimiter({ windowMs: config.loginWindowMs, max: config.ipMaxFails })
  const sweeper = setInterval(() => {
    store.pruneSessions()
    accountLimiter.prune()
    ipLimiter.prune()
  }, 60_000)
  sweeper.unref?.()

  function resolveSession(req) {
    const cookies = parseCookies(req)
    const sid = auth.verifySessionCookie(cookies[config.sessionCookie], store.secret)
    if (!sid) return null
    const session = store.getSession(sid)
    if (!session) return null
    const now = Date.now()
    const user = store.getUser(session.user)
    if (!user || user.status !== 'active' || user.passwordVersion !== session.pwdVer) {
      store.deleteSession(sid)
      return null
    }
    if (now > session.absoluteExpiresAt || now - session.lastSeenAt > config.sessionIdleMs) {
      store.deleteSession(sid)
      return null
    }
    store.touchSession(sid, now)
    return { sid, session, user, cookies }
  }

  function csrfMatches(formToken, expected) {
    return typeof formToken === 'string' && formToken.length > 0 && auth.safeEqual(formToken, expected)
  }

  async function failLogin(res, { csrf, username, message, clearCaptcha = false }) {
    const cookies = []
    if (clearCaptcha) cookies.push(serializeCookie(config.captchaCookie, '', { maxAge: 0 }))
    const background = await assetUrl('login_bg.mp4')
    sendHtml(res, 200, renderLogin({ csrf, username, error: message, background }), cookies.length ? { 'Set-Cookie': cookies } : {})
  }

  async function handleLoginPost(req, res) {
    const cookies = parseCookies(req)
    let form
    try {
      form = parseForm(await readBody(req))
    } catch {
      return sendHtml(res, 413, renderError({ code: 'SYS-413', type: 'server', message: '提交内容过大，请重试。' }))
    }
    const csrfCookie = cookies[config.csrfCookie]
    if (!csrfMatches(form.csrf_token, csrfCookie)) {
      store.audit({ action: 'login', result: 'fail', code: 'csrf', ip: clientIp(req), ua: userAgent(req) })
      return sendHtml(res, 403, renderError({ code: 'AUTH-403', type: 'denied', message: '页面已过期，请返回登录页重新提交。' }))
    }

    const username = String(form.username ?? '').trim().toLowerCase()
    const password = String(form.password ?? '')
    const captchaInput = String(form.captcha ?? '')

    if (!config.captchaBypass && !auth.verifyCaptcha(cookies[config.captchaCookie], captchaInput, store.secret, config.captchaTtlMs)) {
      store.audit({ action: 'login', result: 'fail', code: 'captcha', user: username, ip: clientIp(req), ua: userAgent(req) })
      return failLogin(res, { csrf: csrfCookie, username, message: '验证码不正确，请重新输入。', clearCaptcha: true })
    }

    const ip = clientIp(req)
    const lockedMs = Math.max(accountLimiter.retryAfterMs(`user:${username}`), ipLimiter.retryAfterMs(`ip:${ip}`))
    if (lockedMs > 0) {
      store.audit({ action: 'login', result: 'fail', code: 'locked', user: username, ip, ua: userAgent(req) })
      return failLogin(res, {
        csrf: csrfCookie,
        username,
        message: `登录失败次数过多，请 ${Math.ceil(lockedMs / 60_000)} 分钟后重试。`,
        clearCaptcha: true,
      })
    }

    const user = store.getUser(username)
    const ok = user && user.status === 'active' && user.password ? await auth.verifyPassword(password, user.password) : false
    if (!ok) {
      accountLimiter.recordFailure(`user:${username}`)
      ipLimiter.recordFailure(`ip:${ip}`)
      store.audit({ action: 'login', result: 'fail', code: 'credential', user: username, ip, ua: userAgent(req) })
      return failLogin(res, { csrf: csrfCookie, username, message: '用户名或密码错误。', clearCaptcha: true })
    }

    accountLimiter.clear(`user:${username}`)
    ipLimiter.clear(`ip:${ip}`)
    const sid = auth.randomId(32)
    const csrfToken = auth.randomToken()
    const now = Date.now()
    store.createSession({
      sid,
      user: user.name,
      pwdVer: user.passwordVersion,
      csrf: csrfToken,
      createdAt: now,
      lastSeenAt: now,
      absoluteExpiresAt: now + config.sessionAbsoluteMs,
      ip,
      ua: userAgent(req),
    })
    await store.updateUser(user.name, { lastLoginAt: new Date().toISOString(), lastLoginIp: ip })
    store.audit({ action: 'login', result: 'ok', user: user.name, ip, ua: userAgent(req) })
    const outCookies = [
      serializeCookie(config.sessionCookie, auth.signSession(sid, store.secret), { maxAge: config.sessionAbsoluteMs }),
      serializeCookie(config.csrfCookie, csrfToken, { maxAge: config.sessionAbsoluteMs, httpOnly: false }),
    ]
    if (user.mustChangePassword) return redirect(res, '/_dsh/password', outCookies)
    if (user.role === 'admin') return redirect(res, '/_dsh/admin', outCookies)
    return redirect(res, `/_dsh/launch?next=${encodeURIComponent(`/u/${user.name}/`)}`, outCookies)
  }

  async function handlePasswordPost(req, res, session) {
    const form = parseForm(await readBody(req))
    if (!csrfMatches(form.csrf_token, session.session.csrf)) {
      return sendHtml(res, 403, renderError({ code: 'AUTH-403', type: 'denied', message: '页面已过期，请刷新后重试。' }))
    }
    const current = String(form.current_password ?? '')
    const next = String(form.new_password ?? '')
    const confirm = String(form.confirm_password ?? '')
    const error = async (message) => sendHtml(res, 200, renderPassword({
      csrf: session.session.csrf,
      display: session.user.display,
      error: message,
    }))

    if (!await auth.verifyPassword(current, session.user.password)) return error('当前口令不正确。')
    if (next !== confirm) return error('两次输入的新口令不一致。')
    const problems = auth.passwordProblems(next, { username: session.user.name })
    if (problems.length > 0) return error(`新口令不符合要求：${problems.join('；')}。`)

    const record = await auth.hashPassword(next)
    const version = session.user.passwordVersion + 1
    await store.updateUser(session.user.name, {
      password: record,
      passwordVersion: version,
      mustChangePassword: false,
    })
    store.updateSession(session.sid, { pwdVer: version })
    store.revokeUserSessions(session.user.name, session.sid)
    store.audit({ action: 'password-change', result: 'ok', user: session.user.name, ip: clientIp(req), ua: userAgent(req) })
    if (session.user.role === 'admin') return redirect(res, '/_dsh/admin')
    return redirect(res, `/_dsh/launch?next=${encodeURIComponent(`/u/${session.user.name}/`)}`)
  }

  async function handleLaunch(res, session, req) {
    if (!session) return redirect(res, '/_dsh/error?type=expired')
    const user = session.user
    const state = scheduler.peek(user.name)
    if (state?.status === 'ready') {
      try {
        const cookies = await scheduler.launch(user)
        store.audit({ action: 'launch', result: 'ok', user: user.name, ip: clientIp(req), ua: userAgent(req) })
        return redirect(res, `/u/${user.name}/`, cookies.map(hardenDshCookie))
      } catch (err) {
        store.audit({ action: 'launch', result: 'fail', user: user.name, code: 'exchange', ip: clientIp(req), ua: userAgent(req) })
        return sendHtml(res, 503, renderError({ code: 'SVC-503', type: 'server', message: err.message }))
      }
    }
    // 后台启动，页面轮询状态；不阻塞请求
    scheduler.ensureReady(user).catch(() => {})
    store.audit({ action: 'launch', result: 'starting', user: user.name, ip: clientIp(req), ua: userAgent(req) })
    return sendHtml(res, 200, renderStarting({ next: `/u/${user.name}/`, display: user.display }))
  }

  function handleStatus(res, session) {
    if (!session) return sendJson(res, 401, { state: 'expired' })
    // 实例页面靠这个接口判断是否显示“平台管理”入口；只暴露名称、显示名与角色。
    const user = { name: session.user.name, display: session.user.display, role: session.user.role }
    const state = scheduler.peek(session.user.name)
    if (state?.status === 'ready') return sendJson(res, 200, { state: 'ready', user })
    if (state?.status === 'failed') {
      return sendJson(res, 200, { state: 'failed', message: state.error || '实例启动失败', user })
    }
    scheduler.ensureReady(session.user).catch(() => {})
    return sendJson(res, 200, { state: 'starting', retryAfterMs: 1500, user })
  }

  async function handleAuthRequest(req, res) {
    const session = resolveSession(req)
    if (!session) return send(res, 401, '')
    const original = String(req.headers['x-original-uri'] ?? req.headers['x-original-url'] ?? '')
    const match = /^\/u\/([A-Za-z0-9_-]{3,32})(?:\/|$)/.exec(original)
    if (!match) return send(res, 403, '')
    const target = match[1].toLowerCase()
    if (target !== session.user.name) {
      store.audit({
        action: 'cross-user',
        result: 'deny',
        user: session.user.name,
        target,
        ip: clientIp(req),
        ua: userAgent(req),
      })
      return send(res, 403, '')
    }
    if (config.driver === 'kubernetes' && Number.isInteger(session.user.slot)) {
      const { host, port } = scheduler.endpoint(session.user)
      return send(res, 204, '', { 'X-Dsh-Upstream': host + ':' + port })
    }
    return send(res, 204, '')
  }

  async function handleRequest(req, res) {
    const url = new URL(req.url ?? '/', 'http://portal.invalid')
    const path = url.pathname
    const session = resolveSession(req)

    if (path === '/_dsh/health') {
      return sendJson(res, 200, {
        ok: true,
        users: store.users.size,
        sessions: store.sessions.size,
        ready: [...scheduler.states.values()].filter((state) => state.status === 'ready').length,
      })
    }
    if (path === '/_dsh/auth') return handleAuthRequest(req, res)

    if (path === '/captcha.svg' && req.method === 'GET') {
      const { code, svg } = renderCaptcha()
      return send(res, 200, svg, {
        'Content-Type': 'image/svg+xml; charset=utf-8',
        'Set-Cookie': serializeCookie(config.captchaCookie, auth.signCaptcha(code, store.secret), {
          maxAge: config.captchaTtlMs,
        }),
      })
    }

    if (path === '/login') {
      if (req.method === 'GET') {
        if (session) {
          return redirect(
            res,
            session.user.mustChangePassword
              ? '/_dsh/password'
              : `/_dsh/launch?next=${encodeURIComponent(`/u/${session.user.name}/`)}`,
          )
        }
        const csrf = auth.randomToken()
        const background = await assetUrl('login_bg.mp4')
        return sendHtml(res, 200, renderLogin({ csrf, background }), {
          'Set-Cookie': serializeCookie(config.csrfCookie, csrf, { maxAge: config.sessionAbsoluteMs, httpOnly: false }),
        })
      }
      if (req.method === 'POST') return handleLoginPost(req, res)
      return send(res, 405, '')
    }

    if (path === '/logout') {
      if (req.method === 'GET') {
        if (!session) return redirect(res, '/login')
        return sendHtml(res, 200, renderLogout({
          csrf: session.session.csrf,
          name: session.user.name,
          display: session.user.display,
        }))
      }
      if (req.method !== 'POST') return send(res, 405, '')
      if (!session) return redirect(res, '/login')
      let form = {}
      try {
        form = parseForm(await readBody(req))
      } catch {
        /* 忽略 */
      }
      if (!csrfMatches(form.csrf_token, session.session.csrf)) {
        return sendHtml(res, 403, renderError({ code: 'AUTH-403', type: 'denied' }))
      }
      store.deleteSession(session.sid)
      store.audit({ action: 'logout', result: 'ok', user: session.user.name, ip: clientIp(req), ua: userAgent(req) })
      return redirect(res, '/login', [
        serializeCookie(config.sessionCookie, '', { maxAge: 0 }),
        serializeCookie(config.csrfCookie, '', { maxAge: 0, httpOnly: false }),
      ])
    }

    if (path === '/_dsh/password') {
      if (!session) return redirect(res, '/_dsh/error?type=expired')
      if (req.method === 'GET') {
        return sendHtml(res, 200, renderPassword({
          csrf: session.session.csrf,
          display: session.user.display,
        }))
      }
      if (req.method === 'POST') return handlePasswordPost(req, res, session)
      return send(res, 405, '')
    }

    if (path === '/_dsh/launch') {
      if (req.method !== 'GET') return send(res, 405, '')
      if (session) {
        const next = ownSpacePath(url.searchParams.get('next'), session.user)
        if (!next) {
          store.audit({
            action: 'launch',
            result: 'deny',
            user: session.user.name,
            target: url.searchParams.get('next') ?? '',
            ip: clientIp(req),
            ua: userAgent(req),
          })
          return sendHtml(res, 403, renderError({ code: 'AUTH-403', type: 'denied' }))
        }
      }
      return handleLaunch(res, session, req)
    }

    if (path === '/_dsh/status') {
      if (req.method !== 'GET') return send(res, 405, '')
      return handleStatus(res, session)
    }

    if (path === '/_dsh/error') {
      const type = url.searchParams.get('type') ?? 'server'
      const code = type === 'expired' ? 'AUTH-401' : type === 'denied' ? 'AUTH-403' : type === 'notfound' ? 'SYS-404' : 'SVC-503'
      return sendHtml(res, type === 'server' ? 503 : 200, renderError({ code, type }))
    }

    if (path === '/_dsh/admin.js' && req.method === 'GET') {
      return send(res, 200, adminClientJs, { 'Content-Type': 'application/javascript; charset=utf-8' })
    }

    if (path === '/_dsh/admin') {
      if (req.method !== 'GET') return send(res, 405, '')
      if (!session) return redirect(res, '/login')
      if (session.user.role !== 'admin') {
        return sendHtml(res, 403, renderError({ code: 'AUTH-403', type: 'denied', message: '仅管理员可访问平台资源管理。' }))
      }
      return sendHtml(res, 200, renderAdmin({
        csrf: session.session.csrf,
        user: session.user,
        state: {
          ...platform.snapshot(),
          skills: await platform.listSkills(),
          presentation: store.getPresentation('platform'),
          saved: url.searchParams.get('saved') === '1',
          error: url.searchParams.get('error') ?? '',
        },
      }))
    }

    if (path === '/_dsh/admin/state' && req.method === 'GET') {
      if (!session) return sendJson(res, 401, { error: 'unauthorized' })
      if (session.user.role !== 'admin') return sendJson(res, 403, { error: 'forbidden' })
      return sendJson(res, 200, {
        ...platform.snapshot(),
        skills: await platform.listSkills(),
        presentation: store.getPresentation('platform'),
        csrf: session.session.csrf,
      })
    }

    if (path === '/_dsh/admin/history' && req.method === 'GET') {
      if (!session) return sendJson(res, 401, { error: 'unauthorized' })
      if (session.user.role !== 'admin') return sendJson(res, 403, { error: 'forbidden' })
      return sendJson(res, 200, { entries: await platform.listHistory() })
    }

    if (path.startsWith('/_dsh/admin/') && req.method === 'POST') {
      if (!session) return sendJson(res, 401, { error: 'unauthorized' })
      if (session.user.role !== 'admin') return sendJson(res, 403, { error: 'forbidden' })
      let body
      try {
        body = JSON.parse(await readBody(req, 4 * 1024 * 1024))
      } catch {
        return sendJson(res, 400, { error: 'invalid-json', message: '请求内容无效或过大。' })
      }
      if (!csrfMatches(body?.csrf_token, session.session.csrf)) {
        return sendJson(res, 403, { error: 'csrf', message: '页面已过期，请刷新后重试。' })
      }
      try {
        if (path === '/_dsh/admin/skills') {
          const result = await platform.upsertSkill({ name: body.name, files: body.files }, session.user.name)
          store.audit({ action: 'platform-skill-publish', result: 'ok', actor: session.user.name, detail: String(body.name ?? '') })
          return sendJson(res, 200, result)
        }
        if (path === '/_dsh/admin/skills/delete') {
          const result = await platform.deleteSkill(body.name, session.user.name)
          store.audit({ action: 'platform-skill-delete', result: 'ok', actor: session.user.name, detail: String(body.name ?? '') })
          return sendJson(res, 200, result)
        }
        if (path === '/_dsh/admin/mcp') {
          const result = await platform.setMcp(body.servers, session.user.name)
          store.audit({ action: 'platform-mcp-publish', result: 'ok', actor: session.user.name, detail: `${result.mcp}` })
          return sendJson(res, 200, result)
        }
        if (path === '/_dsh/admin/agents') {
          const result = await platform.setAgents(body.agents, session.user.name)
          store.audit({ action: 'platform-agent-publish', result: 'ok', actor: session.user.name, detail: `${result.agents}` })
          return sendJson(res, 200, result)
        }
        if (path === '/_dsh/admin/pending/approve') {
          const pendingItem = platform.pendingSnapshot().find(entry => entry.id === body.id)
          const objectRequest = pendingItem?.kind === 'mcp' || pendingItem?.kind === 'agent'
          const result = objectRequest
            ? await platform.approveObjectRequest(body.id, session.user.name)
            : await platform.approveSkillRequest(body.id, session.user.name)
          store.audit({ action: 'platform-request-approve', result: 'ok', actor: session.user.name, detail: String(body.id ?? '') })
          return sendJson(res, 200, result)
        }
        if (path === '/_dsh/admin/pending/reject') {
          const result = await platform.rejectSkillRequest(body.id, session.user.name, body.note)
          store.audit({ action: 'platform-skill-reject', result: 'ok', actor: session.user.name, detail: String(body.id ?? '') })
          return sendJson(res, 200, result)
        }
        if (path === '/_dsh/admin/rollback') {
          const result = await platform.rollback(body.id, session.user.name)
          store.audit({ action: 'platform-rollback', result: 'ok', actor: session.user.name, detail: String(body.id ?? '') })
          return sendJson(res, 200, result)
        }
        return sendJson(res, 404, { error: 'not-found' })
      } catch (err) {
        const status = Number.isInteger(err?.status) ? err.status : 500
        if (status >= 500) log.error('平台资源写入失败', { path, error: err.message })
        return sendJson(res, status, { error: status === 400 ? 'invalid' : 'internal', message: err.message })
      }
    }

    if (path === '/_dsh/publish') {
      if (req.method !== 'GET') return send(res, 405, '')
      if (!session) return redirect(res, '/login')
      return sendHtml(res, 200, renderPublish({
        csrf: session.session.csrf,
        user: session.user,
        skills: await platform.listPersonalSkills(session.user),
        requests: platform.requestsOf(session.user.name),
        presentation: store.getPresentation(session.user.name),
        platformPresentation: store.getPresentation('platform'),
        ok: url.searchParams.get('ok') === '1',
        saved: url.searchParams.get('saved') === '1',
        error: url.searchParams.get('error') ?? '',
      }))
    }

    if (path === '/_dsh/publish/request' && req.method === 'POST') {
      if (!session) return redirect(res, '/login')
      let form
      try {
        form = parseForm(await readBody(req))
      } catch {
        return sendHtml(res, 413, renderError({ code: 'SYS-413', type: 'server', message: '提交内容过大，请重试。' }))
      }
      if (!csrfMatches(form.csrf_token, session.session.csrf)) {
        return sendHtml(res, 403, renderError({ code: 'AUTH-403', type: 'denied', message: '页面已过期，请返回后重试。' }))
      }
      try {
        await platform.requestSkill({ user: session.user, source: String(form.source ?? ''), name: String(form.name ?? '') })
        store.audit({ action: 'platform-skill-request', result: 'ok', actor: session.user.name, detail: String(form.name ?? '') })
        return redirect(res, '/_dsh/publish?ok=1')
      } catch (err) {
        store.audit({ action: 'platform-skill-request', result: 'fail', actor: session.user.name, detail: String(form.name ?? '') })
        return redirect(res, `/_dsh/publish?error=${encodeURIComponent(err.message || '申请失败')}`)
      }
    }

    // 上传个人技能：写进该账号工作区的 .dsh/skills/<name>/，会话内立即可见。
    if (path === '/_dsh/skills/upload' && req.method === 'POST') {
      if (!session) return sendJson(res, 401, { error: 'unauthorized' })
      let body
      try {
        body = JSON.parse(await readBody(req, 8 * 1024 * 1024))
      } catch {
        return sendJson(res, 400, { error: 'invalid-json', message: '请求内容无效或过大。' })
      }
      const headerToken = req.headers['x-csrf-token']
      if (!csrfMatches(typeof headerToken === 'string' ? headerToken : body?.csrf_token, session.session.csrf)) {
        return sendJson(res, 403, { error: 'csrf', message: '页面已过期，请刷新后重试。' })
      }
      const name = String(body?.name ?? '').trim()
      if (!/^[a-z0-9][a-z0-9-]{1,63}$/u.test(name)) {
        return sendJson(res, 400, { error: 'invalid', message: '技能名只能用小写字母、数字和连字符，2-64 位。' })
      }
      const files = Array.isArray(body?.files) ? body.files : []
      if (files.length === 0) return sendJson(res, 400, { error: 'invalid', message: '没有要上传的文件。' })
      if (files.length > 50) return sendJson(res, 400, { error: 'invalid', message: '文件数量不能超过 50 个。' })
      let total = 0
      const decoded = []
      for (const entry of files) {
        const rel = String(entry?.path ?? '').replaceAll('\\', '/').trim()
        if (rel === '' || rel.startsWith('/') || rel.split('/').some((part) => part === '' || part === '..' || part.startsWith('.'))) {
          return sendJson(res, 400, { error: 'invalid', message: `文件路径不合法：${rel}` })
        }
        const data = String(entry?.data ?? '')
        const size = Math.floor(data.length * 3 / 4)
        if (size > 512 * 1024) return sendJson(res, 400, { error: 'invalid', message: `文件过大：${rel}` })
        total += size
        if (total > 5 * 1024 * 1024) return sendJson(res, 400, { error: 'invalid', message: '技能总大小不能超过 5MB。' })
        decoded.push({ rel, buffer: Buffer.from(data, 'base64') })
      }
      if (!decoded.some((entry) => entry.rel === 'SKILL.md')) {
        return sendJson(res, 400, { error: 'invalid', message: '技能目录必须包含根级 SKILL.md。' })
      }
      try {
        const workspace = await scheduler.prepareWorkspace(session.user)
        await platform.uploadSkill(workspace, name, decoded)
      } catch (err) {
        if (['EEXIST', 'ENOTEMPTY'].includes(err.code)) {
          return sendJson(res, 409, { error: 'exists', message: '同名技能已存在，请改名或先在会话里删除。' })
        }
        if (err.status === 400) return sendJson(res, 400, { error: 'invalid', message: err.message })
        throw err
      }
      store.audit({ action: 'skill-upload', result: 'ok', user: session.user.name, detail: name, ip: clientIp(req), ua: userAgent(req) })
      return sendJson(res, 200, { ok: true, name })
    }

    // MCP / 智能体发布申请：payload 由用户在平台中心填写。
    if (path === '/_dsh/publish/request-object' && req.method === 'POST') {
      if (!session) return sendJson(res, 401, { error: 'unauthorized' })
      let body
      try {
        body = JSON.parse(await readBody(req, 64 * 1024))
      } catch {
        return sendJson(res, 400, { error: 'invalid-json', message: '请求内容无效。' })
      }
      const headerToken = req.headers['x-csrf-token']
      if (!csrfMatches(typeof headerToken === 'string' ? headerToken : body?.csrf_token, session.session.csrf)) {
        return sendJson(res, 403, { error: 'csrf', message: '页面已过期，请刷新后重试。' })
      }
      try {
        const result = await platform.requestObject({
          user: session.user,
          kind: body?.kind,
          payload: body?.payload,
          displayName: body?.displayName,
          description: body?.description,
        })
        store.audit({ action: 'platform-object-request', result: 'ok', actor: session.user.name, detail: `${body?.kind}:${result.id}` })
        return sendJson(res, 200, result)
      } catch (err) {
        const status = Number.isInteger(err?.status) ? err.status : 500
        if (status >= 500) log.error('提交发布申请失败', { user: session.user.name, error: err.message })
        return sendJson(res, status, { error: status === 400 ? 'invalid' : 'internal', message: err.message })
      }
    }

    // 展示名/描述覆盖：普通用户写自己的，管理员可写平台全局。
    if (path === '/_dsh/presentation') {
      if (!session) return sendJson(res, 401, { error: 'unauthorized' })
      if (req.method === 'GET') {
        return sendJson(res, 200, {
          platform: store.getPresentation('platform'),
          user: store.getPresentation(session.user.name),
        })
      }
      if (req.method !== 'POST') return send(res, 405, '')
      let body
      try {
        body = JSON.parse(await readBody(req, 16 * 1024))
      } catch {
        return sendJson(res, 400, { error: 'invalid-json', message: '请求内容无效或过大。' })
      }
      const headerToken = req.headers['x-csrf-token']
      if (!csrfMatches(typeof headerToken === 'string' ? headerToken : body?.csrf_token, session.session.csrf)) {
        return sendJson(res, 403, { error: 'csrf', message: '页面已过期，请刷新后重试。' })
      }
      try {
        const input = parsePresentation(body, { allowPlatform: session.user.role === 'admin' })
        const entry = await store.setPresentation({
          ...input,
          scope: input.scope === 'platform' ? 'platform' : session.user.name,
        })
        store.audit({
          action: input.scope === 'platform' ? 'platform-presentation' : 'presentation',
          result: 'ok',
          actor: session.user.name,
          detail: `${input.kind}:${input.key}`,
        })
        return sendJson(res, 200, { ok: true, entry })
      } catch (err) {
        const status = Number.isInteger(err?.status) ? err.status : 500
        if (status >= 500) log.error('保存展示覆盖失败', { user: session.user.name, error: err.message })
        return sendJson(res, status, { error: status === 400 ? 'invalid' : 'internal', message: err.message })
      }
    }

    // 申请发布页的展示编辑：服务端表单直投，保存后回到原页。
    if (path === '/_dsh/publish/presentation' && req.method === 'POST') {
      if (!session) return redirect(res, '/login')
      let form
      try {
        form = parseForm(await readBody(req))
      } catch {
        return sendHtml(res, 413, renderError({ code: 'SYS-413', type: 'server', message: '提交内容过大，请重试。' }))
      }
      if (!csrfMatches(form.csrf_token, session.session.csrf)) {
        return sendHtml(res, 403, renderError({ code: 'AUTH-403', type: 'denied', message: '页面已过期，请返回后重试。' }))
      }
      try {
        const input = parsePresentation(form, { allowPlatform: false })
        await store.setPresentation({ ...input, scope: session.user.name })
        store.audit({ action: 'presentation', result: 'ok', actor: session.user.name, detail: `${input.kind}:${input.key}` })
        return redirect(res, '/_dsh/publish?saved=1')
      } catch (err) {
        return redirect(res, `/_dsh/publish?error=${encodeURIComponent(err.message || '保存失败')}`)
      }
    }

    // 管理页的全局展示编辑：同样的表单，作用到所有账号。
    if (path === '/_dsh/admin/presentation' && req.method === 'POST') {
      if (!session) return redirect(res, '/login')
      if (session.user.role !== 'admin') {
        return sendHtml(res, 403, renderError({ code: 'AUTH-403', type: 'denied', message: '仅管理员可修改平台展示。' }))
      }
      let form
      try {
        form = parseForm(await readBody(req))
      } catch {
        return sendHtml(res, 413, renderError({ code: 'SYS-413', type: 'server', message: '提交内容过大，请重试。' }))
      }
      if (!csrfMatches(form.csrf_token, session.session.csrf)) {
        return sendHtml(res, 403, renderError({ code: 'AUTH-403', type: 'denied', message: '页面已过期，请返回后重试。' }))
      }
      try {
        const input = parsePresentation({ ...form, scope: 'platform' }, { allowPlatform: true })
        await store.setPresentation({ ...input, scope: 'platform' })
        store.audit({ action: 'platform-presentation', result: 'ok', actor: session.user.name, detail: `${input.kind}:${input.key}` })
        return redirect(res, '/_dsh/admin?saved=1')
      } catch (err) {
        return redirect(res, `/_dsh/admin?error=${encodeURIComponent(err.message || '保存失败')}`)
      }
    }

    if (path === '/_dsh/weknora') {
      if (!session) return sendJson(res, 401, { error: 'unauthorized' })
      if (req.method === 'GET') {
        const saved = store.getWeKnora(session.user.name)
        return sendJson(res, 200, {
          configured: saved !== null,
          baseUrl: saved?.baseUrl ?? '',
          tenantId: saved?.tenantId ?? '',
          agentId: saved?.agentId ?? '',
          knowledgeBaseIds: saved?.knowledgeBaseIds ?? [],
          keyConfigured: typeof saved?.apiKey === 'string' && saved.apiKey !== '',
        })
      }
      if (req.method !== 'POST') return send(res, 405, '')
      let body
      try {
        body = JSON.parse(await readBody(req, 32 * 1024))
      } catch {
        return sendJson(res, 400, { error: 'invalid-json', message: '请求内容无效或过大。' })
      }
      const headerToken = req.headers['x-csrf-token']
      if (!csrfMatches(typeof headerToken === 'string' ? headerToken : body?.csrf_token, session.session.csrf)) {
        return sendJson(res, 403, { error: 'csrf', message: '页面已过期，请刷新后重试。' })
      }
      try {
        const next = parseWeKnoraConfig(body, store.getWeKnora(session.user.name))
        await store.setWeKnora(session.user.name, next)
        // profile 由门户独占写入：保存后立即重写该账号的受管区块，容器内 profile HMR 生效
        const applied = await platform.applyToUser(session.user)
        store.audit({
          action: 'weknora-config',
          result: 'ok',
          user: session.user.name,
          detail: next === null ? 'clear' : next.baseUrl,
          ip: clientIp(req),
          ua: userAgent(req),
        })
        return sendJson(res, 200, { ok: true, configured: next !== null, applied })
      } catch (err) {
        const status = Number.isInteger(err?.status) ? err.status : 500
        if (status >= 500) log.error('保存警用知识库配置失败', { user: session.user.name, error: err.message })
        store.audit({ action: 'weknora-config', result: 'fail', user: session.user.name, detail: err.message })
        return sendJson(res, status, { error: status === 400 ? 'invalid' : 'internal', message: err.message })
      }
    }

    // 登录设备自助管理：列出本账号全部会话，踢掉当前这台以外的设备。
    if (path === '/_dsh/sessions') {
      if (!session) return sendJson(res, 401, { error: 'unauthorized' })
      const devices = () => store.listUserSessions(session.user.name).map((entry) => ({
        id: sessionFingerprint(entry.sid),
        createdAt: entry.createdAt,
        lastSeenAt: entry.lastSeenAt,
        ip: entry.ip ?? '',
        ua: entry.ua ?? '',
        current: entry.sid === session.sid,
      }))
      if (req.method === 'GET') return sendJson(res, 200, { sessions: devices() })
      if (req.method !== 'POST') return send(res, 405, '')
      let body
      try {
        body = JSON.parse(await readBody(req, 16 * 1024))
      } catch {
        return sendJson(res, 400, { error: 'invalid-json', message: '请求内容无效或过大。' })
      }
      const headerToken = req.headers['x-csrf-token']
      if (!csrfMatches(typeof headerToken === 'string' ? headerToken : body?.csrf_token, session.session.csrf)) {
        return sendJson(res, 403, { error: 'csrf', message: '页面已过期，请刷新后重试。' })
      }
      const others = store.listUserSessions(session.user.name).filter((entry) => entry.sid !== session.sid)
      let removed = 0
      if (body?.all === true) {
        for (const entry of others) {
          store.deleteSession(entry.sid)
          removed += 1
        }
      } else {
        const wanted = String(body?.id ?? '')
        const target = others.find((entry) => sessionFingerprint(entry.sid) === wanted)
        if (target === undefined) {
          return sendJson(res, 404, { error: 'not-found', message: '该设备已下线，请刷新后重试。' })
        }
        store.deleteSession(target.sid)
        removed = 1
      }
      store.audit({
        action: 'sessions-self-revoke',
        result: 'ok',
        user: session.user.name,
        detail: body?.all === true ? `all:${removed}` : String(body?.id ?? ''),
        ip: clientIp(req),
        ua: userAgent(req),
      })
      return sendJson(res, 200, { ok: true, removed, sessions: devices() })
    }

    if (path === '/') {
      if (req.method !== 'GET') return send(res, 405, '')
      if (!session) return redirect(res, '/login')
      return redirect(
        res,
        session.user.mustChangePassword
          ? '/_dsh/password'
          : `/_dsh/launch?next=${encodeURIComponent(`/u/${session.user.name}/`)}`,
      )
    }

    // 未登记的素材落到下面的 404 页面
    if (path.startsWith('/assets/') && await handleAsset(req, res, url, baseHeaders)) return

    return sendHtml(res, 404, renderError({ code: 'SYS-404', type: 'notfound' }))
  }

  // ---------------- 管理 API ----------------

  async function handleAdminRequest(req, res) {
    const headerValue = String(req.headers.authorization ?? '')
    const token = headerValue.startsWith('Bearer ') ? headerValue.slice(7) : ''
    if (!token || !auth.safeEqual(token, store.adminToken)) {
      return sendJson(res, 401, { error: 'unauthorized' })
    }
    const url = new URL(req.url ?? '/', 'http://admin.invalid')
    const path = url.pathname
    const parts = path.split('/').filter(Boolean) // ['_admin', 'users', ...]

    const operator = 'admin'

    if (path === '/_admin/health') {
      return sendJson(res, 200, { ok: true })
    }

    if (path === '/_admin/audit' && req.method === 'GET') {
      const requested = Number.parseInt(url.searchParams.get('limit') ?? '100', 10)
      const limit = Math.min(Math.max(Number.isFinite(requested) ? requested : 100, 1), 1000)
      return sendJson(res, 200, { entries: store.db ? await store.db.auditTail(limit) : await readAuditTail(store.auditFile, limit) })
    }

    if (path === '/_admin/users' && req.method === 'GET') {
      return sendJson(res, 200, {
        users: store.listUsers().map((user) => ({ ...publicUser(user), instance: scheduler.summary(user) })),
      })
    }

    if (path === '/_admin/users' && req.method === 'POST') {
      let body
      try {
        body = JSON.parse(await readBody(req))
      } catch {
        return sendJson(res, 400, { error: 'invalid-json' })
      }
      const name = String(body.name ?? '').toLowerCase()
      if (!USER_NAME.test(name)) return sendJson(res, 400, { error: 'invalid-name', hint: '3-32 位小写字母、数字、下划线或短横线' })
      if (store.getUser(name)) return sendJson(res, 409, { error: 'already-exists' })
      const password = body.password ? String(body.password) : auth.randomPassword(12)
      const problems = auth.passwordProblems(password, { username: name })
      if (body.password && problems.length > 0) {
        return sendJson(res, 400, { error: 'weak-password', problems })
      }
      const record = await auth.hashPassword(password)
      const user = await store.createUser({
        name,
        display: body.display ? String(body.display) : name,
        role: body.role === 'admin' ? 'admin' : 'user',
        password: record,
        mustChangePassword: body.mustChangePassword !== false,
      })
      store.audit({ action: 'user-create', result: 'ok', actor: operator, user: name })
      return sendJson(res, 201, { user: publicUser(user), password })
    }

    if (parts[0] !== '_admin' || parts[1] !== 'users' || !parts[2]) {
      return sendJson(res, 404, { error: 'not-found' })
    }
    const name = parts[2].toLowerCase()
    const user = store.getUser(name)
    if (!user) return sendJson(res, 404, { error: 'not-found' })
    const action = parts[3]

    if (!action && req.method === 'GET') {
      return sendJson(res, 200, { user: { ...publicUser(user), instance: scheduler.summary(user) } })
    }

    if (action === 'password' && req.method === 'POST') {
      let body = {}
      try {
        body = JSON.parse(await readBody(req) || '{}')
      } catch {
        return sendJson(res, 400, { error: 'invalid-json' })
      }
      const password = body.password ? String(body.password) : auth.randomPassword(12)
      if (body.password) {
        const problems = auth.passwordProblems(password, { username: name })
        if (problems.length > 0) return sendJson(res, 400, { error: 'weak-password', problems })
      }
      const record = await auth.hashPassword(password)
      await store.updateUser(name, {
        password: record,
        passwordVersion: user.passwordVersion + 1,
        mustChangePassword: body.mustChangePassword !== false,
      })
      store.revokeUserSessions(name)
      store.audit({ action: 'password-reset', result: 'ok', actor: operator, user: name })
      return sendJson(res, 200, { user: publicUser(user), password })
    }

    if (action === 'status' && req.method === 'POST') {
      let body
      try {
        body = JSON.parse(await readBody(req))
      } catch {
        return sendJson(res, 400, { error: 'invalid-json' })
      }
      const status = body.status === 'disabled' ? 'disabled' : body.status === 'active' ? 'active' : null
      if (!status) return sendJson(res, 400, { error: 'invalid-status' })
      if (status === 'disabled') {
        try {
          await scheduler.stop(user)
        } catch (err) {
          log.warn('停用账号时停止实例失败', { user: name, error: err.message })
        }
        store.revokeUserSessions(name)
      }
      await store.updateUser(name, { status, disabledAt: status === 'disabled' ? new Date().toISOString() : null })
      store.audit({ action: status === 'disabled' ? 'user-disable' : 'user-enable', result: 'ok', actor: operator, user: name })
      return sendJson(res, 200, { user: publicUser(user) })
    }

    if (action === 'instance' && req.method === 'POST') {
      let body
      try {
        body = JSON.parse(await readBody(req))
      } catch {
        return sendJson(res, 400, { error: 'invalid-json' })
      }
      const command = String(body.action ?? 'status')
      try {
        if (command === 'start') await scheduler.ensureReady(user)
        else if (command === 'stop') await scheduler.stop(user)
        else if (command === 'restart') await scheduler.restart(user)
        else if (command !== 'status') return sendJson(res, 400, { error: 'invalid-action' })
      } catch (err) {
        return sendJson(res, 500, { error: 'instance-failed', message: err.message, instance: scheduler.summary(user) })
      }
      if (command !== 'status') {
        store.audit({ action: 'instance', result: 'ok', actor: operator, user: name, detail: command })
      }
      return sendJson(res, 200, { instance: await scheduler.refresh(user) })
    }

    if (action === 'upgrade' && req.method === 'POST') {
      let body = {}
      try {
        body = JSON.parse(await readBody(req) || '{}')
      } catch {
        return sendJson(res, 400, { error: 'invalid-json' })
      }
      const image = String(body.image ?? '').trim() || scheduler.getImage()
      if (!IMAGE_NAME.test(image)) {
        return sendJson(res, 400, { error: 'invalid-image', message: `镜像名不合法：${image}` })
      }
      try {
        if (!await scheduler.imageAvailable(image)) {
          return sendJson(res, 400, { error: 'image-missing', message: `镜像不存在：${image}，请先在部署机 docker load` })
        }
        scheduler.setImage(image)
        await store.setSetting('dshImage', image)
        await scheduler.upgrade(user)
      } catch (err) {
        return sendJson(res, 500, { error: 'upgrade-failed', message: err.message, instance: scheduler.summary(user) })
      }
      store.audit({ action: 'instance-upgrade', result: 'ok', actor: operator, user: name, detail: image })
      return sendJson(res, 200, { image, instance: await scheduler.refresh(user) })
    }

    if (action === 'delete' && req.method === 'POST') {
      let body = {}
      try {
        body = JSON.parse(await readBody(req) || '{}')
      } catch {
        return sendJson(res, 400, { error: 'invalid-json' })
      }
      const archive = body.archive !== false
      const source = joinPath(config.usersDir, user.uuid)
      const workspace = config.workspaceRoot && joinPath(config.workspaceRoot, user.uuid)
      let archivePath = null

      try {
        await scheduler.remove(user)
        if (archive) {
          let hasData = false
          try {
            await fsp.access(source)
            hasData = true
          } catch {
            hasData = false
          }
          if (hasData) {
            const stamp = new Date().toISOString().replace(/[:.]/g, '-')
            archivePath = joinPath(config.backupDir, 'deleted', `${user.name}-${stamp}`)
            await fsp.mkdir(archivePath, { recursive: true, mode: 0o700 })
            await fsp.cp(source, joinPath(archivePath, 'data'), { recursive: true, preserveTimestamps: true })
            if (workspace) {
              const target = joinPath(config.workspaceRoot, '.archive', user.uuid + '-' + stamp)
              await fsp.mkdir(joinPath(config.workspaceRoot, '.archive'), { recursive: true, mode: 0o700 })
              await fsp.cp(workspace, target, { recursive: true, preserveTimestamps: true })
            }
          }
        }
      } catch (err) {
        return sendJson(res, 500, { error: 'delete-failed', message: err.message })
      }

      store.revokeUserSessions(user.name)
      await store.deleteUser(user.name, archive)
      await fsp.rm(source, { recursive: true, force: true })
      if (workspace) await fsp.rm(workspace, { recursive: true, force: true })
      if (store.db) await fsp.rm(joinPath(config.gatewayDir, 'pg-users', user.uuid), { force: true })
      store.audit({
        action: 'user-delete',
        ownerId: user.uuid,
        result: 'ok',
        actor: operator,
        user: user.name,
        detail: archivePath ? 'archived' : 'purged',
      })
      return sendJson(res, 200, { ok: true, name: user.name, slot: user.slot, archivePath })
    }

    if (action === 'revoke-sessions' && req.method === 'POST') {
      store.revokeUserSessions(name)
      store.audit({ action: 'sessions-revoke', result: 'ok', actor: operator, user: name })
      return sendJson(res, 200, { ok: true })
    }

    return sendJson(res, 404, { error: 'not-found' })
  }

  function listen(server, port, host) {
    return new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, host, () => {
        server.off('error', reject)
        resolve()
      })
    })
  }

  async function start() {
    const server = http.createServer((req, res) => {
      handleRequest(req, res).catch((err) => {
        log.error('请求处理失败', { path: req.url, error: err.message })
        if (!res.headersSent) sendHtml(res, 500, renderError({ code: 'SYS-500', type: 'server' }))
        else res.end()
      })
    })
    const adminServer = http.createServer((req, res) => {
      handleAdminRequest(req, res).catch((err) => {
        log.error('管理请求处理失败', { path: req.url, error: err.message })
        if (!res.headersSent) sendJson(res, 500, { error: 'internal', message: err.message })
        else res.end()
      })
    })
    await listen(server, config.port, config.host)
    await listen(adminServer, config.adminPort, config.adminHost)
    log.info('门户已启动', {
      browser: `${config.host}:${config.port}`,
      admin: `${config.adminHost}:${config.adminPort}`,
      publicOrigin: config.publicOrigin,
    })
    return { server, adminServer }
  }

  async function close() {
    clearInterval(sweeper)
    await scheduler.shutdown()
    await store.flush()
    await store.db?.close()
  }

  return { store, scheduler, handleRequest, handleAdminRequest, start, close }
}

async function main() {
  const portal = await createPortal()
  const servers = await portal.start()
  let closing = false
  const shutdown = async (signal) => {
    if (closing) return
    closing = true
    log.info('收到退出信号，正在关闭', { signal })
    const timer = setTimeout(() => process.exit(1), 15_000)
    timer.unref?.()
    servers.server.close()
    servers.adminServer.close()
    await portal.close()
    process.exit(0)
  }
  process.on('SIGTERM', () => { shutdown('SIGTERM').catch(() => process.exit(1)) })
  process.on('SIGINT', () => { shutdown('SIGINT').catch(() => process.exit(1)) })
}

const entry = process.argv[1] ? pathToFileURL(process.argv[1]).href : ''
if (entry === import.meta.url) {
  main().catch((err) => {
    log.error('门户启动失败', { error: err.message, stack: err.stack })
    process.exit(1)
  })
}

export default createPortal
