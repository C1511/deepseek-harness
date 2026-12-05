/**
 * 口令、会话 Cookie、CSRF、验证码与登录限流。
 * 全部使用 node:crypto，无第三方依赖。
 */
import { createHmac, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const scrypt = promisify(scryptCallback)

const SCRYPT_PARAMS = { N: 32_768, r: 8, p: 1, maxmem: 96 * 1024 * 1024 }
const SCRYPT_KEYLEN = 64
const CAPTCHA_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
const WEAK_PASSWORDS = new Set([
  '1234567890', '123456789', 'password', 'passw0rd', 'qwertyuiop', '1qaz2wsx3edc',
  'admin12345', 'administrator', 'abc123456', 'a123456789', '1111111111', '0000000000',
])

export function randomToken(bytes = 24) {
  return randomBytes(bytes).toString('base64url')
}

export function randomId(bytes = 32) {
  return randomBytes(bytes).toString('hex')
}

export function randomPassword(length = 12) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'
  let out = ''
  for (let i = 0; i < length; i += 1) out += chars[randomBytes(1)[0] % chars.length]
  return out
}

export function safeEqual(a, b) {
  const left = Buffer.from(String(a ?? ''), 'utf8')
  const right = Buffer.from(String(b ?? ''), 'utf8')
  return left.length === right.length && timingSafeEqual(left, right)
}

// ---------------- 口令 ----------------

export async function hashPassword(password) {
  const salt = randomBytes(16)
  const hash = await scrypt(password, salt, SCRYPT_KEYLEN, SCRYPT_PARAMS)
  return {
    algo: 'scrypt',
    ...SCRYPT_PARAMS,
    keylen: SCRYPT_KEYLEN,
    salt: salt.toString('hex'),
    hash: hash.toString('hex'),
    updatedAt: new Date().toISOString(),
  }
}

export async function verifyPassword(password, record) {
  if (!record || record.algo !== 'scrypt' || typeof record.salt !== 'string' || typeof record.hash !== 'string') {
    return false
  }
  const salt = Buffer.from(record.salt, 'hex')
  const expected = Buffer.from(record.hash, 'hex')
  const actual = await scrypt(password, salt, expected.length || SCRYPT_KEYLEN, {
    N: record.N ?? SCRYPT_PARAMS.N,
    r: record.r ?? SCRYPT_PARAMS.r,
    p: record.p ?? SCRYPT_PARAMS.p,
    maxmem: SCRYPT_PARAMS.maxmem,
  })
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

/** 返回口令不符合项；空数组表示通过。 */
export function passwordProblems(password, { username } = {}) {
  const problems = []
  const value = String(password ?? '')
  if (value.length < 10) problems.push('长度至少 10 位')
  if (value.length > 128) problems.push('长度不能超过 128 位')
  const classes = [
    /[a-z]/.test(value),
    /[A-Z]/.test(value),
    /[0-9]/.test(value),
    /[^A-Za-z0-9]/.test(value),
  ].filter(Boolean).length
  if (classes < 3) problems.push('需包含大写字母、小写字母、数字、符号中的至少三类')
  if (/^(.)\1+$/.test(value)) problems.push('不能是单一重复字符')
  if (WEAK_PASSWORDS.has(value.toLowerCase())) problems.push('不能使用常见弱口令')
  if (username && value.toLowerCase().includes(String(username).toLowerCase())) {
    problems.push('不能包含用户名')
  }
  return problems
}

// ---------------- 会话与 CSRF ----------------

function hmac(secret, body) {
  return createHmac('sha256', secret).update(body).digest('hex')
}

export function signSession(sid, secret) {
  return `${sid}.${hmac(secret, `session:${sid}`)}`
}

/** 校验会话 Cookie，返回 sid；无效返回 null。 */
export function verifySessionCookie(value, secret) {
  if (typeof value !== 'string') return null
  const index = value.lastIndexOf('.')
  if (index <= 0) return null
  const sid = value.slice(0, index)
  const signature = value.slice(index + 1)
  if (!/^[0-9a-f]{64}$/.test(sid)) return null
  return safeEqual(signature, hmac(secret, `session:${sid}`)) ? sid : null
}

// ---------------- 验证码 ----------------

export function newCaptcha() {
  let code = ''
  for (let i = 0; i < 4; i += 1) code += CAPTCHA_ALPHABET[randomBytes(1)[0] % CAPTCHA_ALPHABET.length]
  return code
}

export function signCaptcha(code, secret) {
  const issuedAt = Date.now()
  return `${issuedAt}.${hmac(secret, `captcha:${issuedAt}:${code}`)}`
}

export function verifyCaptcha(cookieValue, input, secret, ttlMs) {
  if (typeof cookieValue !== 'string' || typeof input !== 'string') return false
  const value = input.trim().toUpperCase()
  if (!/^[A-Z0-9]{4}$/.test(value)) return false
  const index = cookieValue.indexOf('.')
  if (index <= 0) return false
  const issuedAt = Number.parseInt(cookieValue.slice(0, index), 10)
  const signature = cookieValue.slice(index + 1)
  if (!Number.isFinite(issuedAt) || Date.now() - issuedAt > ttlMs || Date.now() < issuedAt - 60_000) {
    return false
  }
  return safeEqual(signature, hmac(secret, `captcha:${issuedAt}:${value}`))
}

// ---------------- 登录限流 ----------------

/** 滑动窗口计数器；账号与 IP 各一个实例。 */
export class RateLimiter {
  constructor({ windowMs, max }) {
    this.windowMs = windowMs
    this.max = max
    this.failures = new Map()
  }

  #recent(key, now) {
    const list = this.failures.get(key) ?? []
    const cutoff = now - this.windowMs
    const kept = list.filter((ts) => ts > cutoff)
    if (kept.length === 0) this.failures.delete(key)
    else this.failures.set(key, kept)
    return kept
  }

  /** 是否已锁定；返回剩余锁定毫秒数，0 表示未锁定。 */
  retryAfterMs(key) {
    const now = Date.now()
    const list = this.#recent(key, now)
    if (list.length < this.max) return 0
    return Math.max(0, list[list.length - 1] + this.windowMs - now)
  }

  failureCount(key) {
    return this.#recent(key, Date.now()).length
  }

  recordFailure(key) {
    const now = Date.now()
    const list = this.#recent(key, now)
    list.push(now)
    this.failures.set(key, list)
    return list.length
  }

  clear(key) {
    this.failures.delete(key)
  }

  prune() {
    const now = Date.now()
    for (const key of [...this.failures.keys()]) this.#recent(key, now)
  }
}

export default {
  randomToken,
  randomId,
  randomPassword,
  safeEqual,
  hashPassword,
  verifyPassword,
  passwordProblems,
  signSession,
  verifySessionCookie,
  newCaptcha,
  signCaptcha,
  verifyCaptcha,
  RateLimiter,
}
