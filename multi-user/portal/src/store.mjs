/**
 * JSON 存储：users.json / sessions.json / audit.jsonl。
 * 50 人规模不需要数据库；所有写入串行化并原子替换，避免半截文件。
 */
import { randomBytes, randomUUID } from 'node:crypto'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import log from './log.mjs'

const USERS_VERSION = 1
const SESSIONS_VERSION = 1
const SESSIONS_FLUSH_MS = 1_000

async function readJSON(file, fallback) {
  try {
    const text = await fsp.readFile(file, 'utf8')
    return JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch (err) {
    if (err.code === 'ENOENT') return fallback
    throw new Error(`读取 ${file} 失败：${err.message}`)
  }
}

function writeJSONAtomic(file, value) {
  return writeTextAtomic(file, `${JSON.stringify(value, null, 2)}\n`)
}

async function writeTextAtomic(file, text) {
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`
  const handle = await fsp.open(tmp, 'w', 0o600)
  try {
    await handle.writeFile(text, 'utf8')
    await handle.sync()
  } finally {
    await handle.close()
  }
  await fsp.rename(tmp, file)
  // 目录 fsync 让 rename 落盘；部分文件系统不支持，失败不影响主流程
  try {
    const dir = await fsp.open(path.dirname(file), 'r')
    try {
      await dir.sync()
    } finally {
      await dir.close()
    }
  } catch {
    /* 忽略 */
  }
}

export class Store {
  constructor(config) {
    this.config = config
    this.users = new Map()
    this.sessions = new Map()
    this.settings = {}
    this.secret = null
    this.adminToken = null

    this.usersFile = path.join(config.gatewayDir, 'users.json')
    this.sessionsFile = path.join(config.gatewayDir, 'sessions.json')
    this.settingsFile = path.join(config.gatewayDir, 'settings.json')
    this.auditFile = path.join(config.gatewayDir, 'audit.jsonl')
    this.secretFile = path.join(config.gatewayDir, 'secret')
    this.adminTokenFile = path.join(config.gatewayDir, 'admin.token')

    this.usersWrite = Promise.resolve()
    this.sessionsWrite = Promise.resolve()
    this.settingsWrite = Promise.resolve()
    this.auditWrite = Promise.resolve()
    this.sessionsFlushTimer = null
  }

  async init() {
    await fsp.mkdir(this.config.gatewayDir, { recursive: true, mode: 0o700 })
    await fsp.mkdir(this.config.usersDir, { recursive: true, mode: 0o700 })
    await fsp.mkdir(this.config.secretsDir, { recursive: true, mode: 0o700 })

    this.secret = await this.#ensureSecret(this.secretFile, 32)
    this.adminToken = (await this.#ensureSecret(this.adminTokenFile, 32)).toString('hex')

    const usersDoc = await readJSON(this.usersFile, { version: USERS_VERSION, users: {} })
    for (const [name, record] of Object.entries(usersDoc.users ?? {})) {
      this.users.set(name, normalizeUser(name, record))
    }

    const sessionsDoc = await readJSON(this.sessionsFile, { version: SESSIONS_VERSION, sessions: {} })
    const now = Date.now()
    for (const [sid, session] of Object.entries(sessionsDoc.sessions ?? {})) {
      if (Number.isSafeInteger(session?.absoluteExpiresAt) && session.absoluteExpiresAt > now) {
        this.sessions.set(sid, session)
      }
    }

    const settingsDoc = await readJSON(this.settingsFile, { version: 1, settings: {} })
    this.settings = settingsDoc.settings ?? {}

    const repaired = this.#repairSlots()
    if (repaired) await this.saveUsers()
    log.info('存储已加载', { users: this.users.size, sessions: this.sessions.size })
  }

  /** 会话签名密钥（Buffer）。 */
  get secretBuffer() {
    return Buffer.from(this.secret, 'hex')
  }

  getUser(name) {
    return this.users.get(String(name ?? '').toLowerCase())
  }

  listUsers() {
    return [...this.users.values()].sort((a, b) => a.name.localeCompare(b.name))
  }

  slotOwner(slot) {
    for (const user of this.users.values()) {
      if (user.slot === slot) return user
    }
    return null
  }

  nextFreeSlot() {
    const used = new Set([...this.users.values()].map((user) => user.slot).filter(Number.isInteger))
    for (let slot = this.config.slotMin; slot <= this.config.slotMax; slot += 1) {
      if (!used.has(slot)) return slot
    }
    return null
  }

  async createUser({ name, display, role = 'user', password, mustChangePassword = true }) {
    const key = String(name ?? '').toLowerCase()
    if (this.users.has(key)) throw new Error(`用户已存在：${key}`)
    const slot = this.nextFreeSlot()
    if (slot === null) throw new Error(`槽位已用完（${this.config.slotMin}-${this.config.slotMax}），请先清理停用账号`)
    const now = new Date().toISOString()
    const record = {
      name: key,
      display: display || key,
      role: role === 'admin' ? 'admin' : 'user',
      uuid: randomUUID(),
      slot,
      password,
      passwordVersion: 1,
      status: 'active',
      mustChangePassword,
      createdAt: now,
      updatedAt: now,
      disabledAt: null,
      lastLoginAt: null,
      lastLoginIp: null,
    }
    this.users.set(key, record)
    await this.saveUsers()
    return record
  }

  async updateUser(name, patch) {
    const user = this.getUser(name)
    if (!user) throw new Error(`用户不存在：${name}`)
    Object.assign(user, patch, { updatedAt: new Date().toISOString() })
    await this.saveUsers()
    return user
  }

  async deleteUser(name) {
    const user = this.getUser(name)
    if (!user) return null
    this.users.delete(user.name)
    await this.saveUsers()
    return user
  }

  async saveUsers() {
    const doc = {
      version: USERS_VERSION,
      updatedAt: new Date().toISOString(),
      users: Object.fromEntries(this.users),
    }
    // 先吞掉上一次的失败，避免一次磁盘错误永久阻塞后续写入
    this.usersWrite = this.usersWrite.catch(() => {}).then(() => writeJSONAtomic(this.usersFile, doc))
    return this.usersWrite
  }

  // ---------------- 会话 ----------------

  createSession(session) {
    this.sessions.set(session.sid, session)
    this.scheduleSessionsSave(0)
  }

  getSession(sid) {
    return this.sessions.get(sid)
  }

  touchSession(sid, now) {
    const session = this.sessions.get(sid)
    if (!session) return
    session.lastSeenAt = now
    this.scheduleSessionsSave()
  }

  updateSession(sid, patch) {
    const session = this.sessions.get(sid)
    if (!session) return
    Object.assign(session, patch)
    this.scheduleSessionsSave(0)
  }

  deleteSession(sid) {
    if (this.sessions.delete(sid)) this.scheduleSessionsSave(0)
  }

  revokeUserSessions(name, exceptSid) {
    let changed = false
    for (const [sid, session] of this.sessions) {
      if (session.user === name && sid !== exceptSid) {
        this.sessions.delete(sid)
        changed = true
      }
    }
    if (changed) this.scheduleSessionsSave(0)
    return changed
  }

  pruneSessions(now = Date.now()) {
    let removed = 0
    for (const [sid, session] of this.sessions) {
      if (now > session.absoluteExpiresAt || now - session.lastSeenAt > this.config.sessionIdleMs) {
        this.sessions.delete(sid)
        removed += 1
      }
    }
    if (removed > 0) this.scheduleSessionsSave(0)
    return removed
  }

  scheduleSessionsSave(delayMs = SESSIONS_FLUSH_MS) {
    if (this.sessionsFlushTimer) return
    this.sessionsFlushTimer = setTimeout(() => {
      this.sessionsFlushTimer = null
      this.#flushSessions()
    }, delayMs)
    this.sessionsFlushTimer.unref?.()
  }

  #flushSessions() {
    const doc = {
      version: SESSIONS_VERSION,
      updatedAt: new Date().toISOString(),
      sessions: Object.fromEntries(this.sessions),
    }
    this.sessionsWrite = this.sessionsWrite
      .catch(() => {})
      .then(() => writeJSONAtomic(this.sessionsFile, doc))
      .catch((err) => log.error('写入 sessions.json 失败', { error: err.message }))
    return this.sessionsWrite
  }

  async flush() {
    if (this.sessionsFlushTimer) {
      clearTimeout(this.sessionsFlushTimer)
      this.sessionsFlushTimer = null
    }
    await this.usersWrite
    await this.sessionsWrite
    await this.settingsWrite
    await this.#flushSessions()
    await this.auditWrite
  }

  // ---------------- 设置 ----------------

  getSetting(key) {
    return this.settings[key]
  }

  async setSetting(key, value) {
    this.settings[key] = value
    const doc = {
      version: 1,
      updatedAt: new Date().toISOString(),
      settings: this.settings,
    }
    this.settingsWrite = this.settingsWrite
      .catch(() => {})
      .then(() => writeJSONAtomic(this.settingsFile, doc))
    return this.settingsWrite
  }

  // ---------------- 审计 ----------------

  audit(entry) {
    const line = JSON.stringify({ ts: new Date().toISOString(), ...entry })
    this.auditWrite = this.auditWrite
      .catch(() => {})
      .then(() => fsp.appendFile(this.auditFile, `${line}\n`, { mode: 0o600 }))
      .catch((err) => log.error('写入审计日志失败', { error: err.message }))
    return this.auditWrite
  }

  // ---------------- 内部 ----------------

  async #ensureSecret(file, bytes) {
    try {
      const text = (await fsp.readFile(file, 'utf8')).trim()
      if (/^[0-9a-f]+$/i.test(text) && text.length === bytes * 2) {
        return Buffer.from(text, 'hex')
      }
      throw new Error('内容格式无效')
    } catch (err) {
      if (err.code !== 'ENOENT') {
        log.warn('密钥文件无效，将重新生成', { file, error: err.message })
      }
      const value = randomBytes(bytes)
      await writeTextAtomic(file, `${value.toString('hex')}\n`)
      return value
    }
  }

  /** 修复重复或越界的槽位，返回是否发生变更。 */
  #repairSlots() {
    const seen = new Set()
    let changed = false
    for (const user of this.listUsers()) {
      if (!user.uuid) {
        user.uuid = randomUUID()
        changed = true
      }
      const slot = user.slot
      const valid = Number.isInteger(slot) && slot >= this.config.slotMin && slot <= this.config.slotMax
      if (!valid || seen.has(slot)) {
        user.slot = null
        changed = true
      } else {
        seen.add(slot)
      }
    }
    for (const user of this.listUsers()) {
      if (user.slot === null && user.status === 'active') {
        const slot = this.nextFreeSlot()
        if (slot === null) break
        user.slot = slot
        seen.add(slot)
        changed = true
      }
    }
    if (changed) log.warn('已修复用户槽位分配')
    return changed
  }
}

function normalizeUser(name, record) {
  return {
    name,
    display: record.display || name,
    role: record.role === 'admin' ? 'admin' : 'user',
    uuid: record.uuid,
    slot: Number.isInteger(record.slot) ? record.slot : null,
    password: record.password ?? null,
    passwordVersion: Number.isInteger(record.passwordVersion) ? record.passwordVersion : 1,
    status: record.status === 'disabled' ? 'disabled' : 'active',
    mustChangePassword: record.mustChangePassword !== false,
    createdAt: record.createdAt ?? new Date().toISOString(),
    updatedAt: record.updatedAt ?? new Date().toISOString(),
    disabledAt: record.disabledAt ?? null,
    lastLoginAt: record.lastLoginAt ?? null,
    lastLoginIp: record.lastLoginIp ?? null,
  }
}

export default Store
