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
const WEKNORA_VERSION = 1
const PRESENTATION_VERSION = 1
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
    /** 每个账号自己的警用知识库配置，键为账号名。 */
    this.weknora = {}
    /** 展示名/描述覆盖：users 按账号、platform 为管理员全局覆盖，均按 kind + 原名分组。 */
    this.presentation = { users: {}, platform: {} }
    this.secret = null
    this.adminToken = null

    this.usersFile = path.join(config.gatewayDir, 'users.json')
    this.sessionsFile = path.join(config.gatewayDir, 'sessions.json')
    this.settingsFile = path.join(config.gatewayDir, 'settings.json')
    this.weknoraFile = path.join(config.gatewayDir, 'weknora.json')
    this.presentationFile = path.join(config.gatewayDir, 'presentation.json')
    this.auditFile = path.join(config.gatewayDir, 'audit.jsonl')
    this.secretFile = path.join(config.gatewayDir, 'secret')
    this.adminTokenFile = path.join(config.gatewayDir, 'admin.token')

    this.usersWrite = Promise.resolve()
    this.sessionsWrite = Promise.resolve()
    this.settingsWrite = Promise.resolve()
    this.weknoraWrite = Promise.resolve()
    this.presentationWrite = Promise.resolve()
    this.auditWrite = Promise.resolve()
    this.sessionsFlushTimer = null
  }

  async init() {
    await fsp.mkdir(this.config.gatewayDir, { recursive: true, mode: 0o700 })
    await fsp.mkdir(this.config.usersDir, { recursive: true, mode: 0o700 })
    await fsp.mkdir(this.config.secretsDir, { recursive: true, mode: 0o700 })

    this.secret = await this.#ensureSecret(this.secretFile, 32)
    this.adminToken = (await this.#ensureSecret(this.adminTokenFile, 32)).toString('hex')

    if (process.env.DSH_POSTGRES_URL) {
      const { PostgresDocuments } = await import('./postgres.mjs')
      this.db = new PostgresDocuments(process.env.DSH_POSTGRES_URL)
      await this.db.open()
    }
    const readDocument = this.db ? (file) => this.db.read(file) : readJSON
    const usersDoc = await readDocument(this.usersFile, { version: USERS_VERSION, users: {} })
    for (const [name, record] of Object.entries(usersDoc.users ?? {})) {
      this.users.set(name, normalizeUser(name, record))
    }

    const sessionsDoc = await readDocument(this.sessionsFile, { version: SESSIONS_VERSION, sessions: {} })
    const now = Date.now()
    for (const [sid, session] of Object.entries(sessionsDoc.sessions ?? {})) {
      if (Number.isSafeInteger(session?.absoluteExpiresAt) && session.absoluteExpiresAt > now) {
        this.sessions.set(sid, session)
      }
    }

    const settingsDoc = await readDocument(this.settingsFile, { version: 1, settings: {} })
    this.settings = settingsDoc.settings ?? {}

    const weknoraDoc = await readDocument(this.weknoraFile, { version: WEKNORA_VERSION, users: {} })
    this.weknora = normalizeWeKnoraUsers(weknoraDoc.users)

    const presentationDoc = await readDocument(this.presentationFile, { version: PRESENTATION_VERSION, users: {}, platform: {} })
    this.presentation = normalizePresentationDocument(presentationDoc)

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

  async deleteUser(name, archive = true) {
    const user = this.getUser(name)
    if (!user) return null
    this.users.delete(user.name)
    if (this.db) {
      this.usersWrite = this.usersWrite.catch(() => {}).then(() => this.db.removeAccount(user.uuid, archive))
      try { await this.usersWrite } catch (error) { this.users.set(user.name, user); throw error }
    } else await this.saveUsers()
    if (Object.hasOwn(this.weknora, user.name)) {
      delete this.weknora[user.name]
      await this.#flushWeKnora()
    }
    if (Object.hasOwn(this.presentation.users, user.name)) {
      delete this.presentation.users[user.name]
      await this.#flushPresentation()
    }
    return user
  }

  writeDocument(file, doc) {
    return this.db ? this.db.write(file, doc) : writeJSONAtomic(file, doc)
  }

  async saveUsers() {
    const doc = {
      version: USERS_VERSION,
      updatedAt: new Date().toISOString(),
      users: Object.fromEntries(this.users),
    }
    // 先吞掉上一次的失败，避免一次磁盘错误永久阻塞后续写入
    this.usersWrite = this.usersWrite.catch(() => {}).then(() => this.writeDocument(this.usersFile, doc))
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

  /** 该账号当前所有会话，最近活跃的排在前面。 */
  listUserSessions(name) {
    const out = []
    for (const session of this.sessions.values()) {
      if (session.user === name) out.push(session)
    }
    return out.sort((left, right) => right.lastSeenAt - left.lastSeenAt)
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
      .then(() => this.writeDocument(this.sessionsFile, doc))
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
    await this.weknoraWrite
    await this.presentationWrite
    await this.#flushSessions()
    await this.auditWrite
  }

  // ---------------- 警用知识库（按账号） ----------------

  /**
   * 读取某个账号的警用知识库配置。
   * @param name - 账号名。
   * @returns 配置对象；未配置时返回 null。
   */
  getWeKnora(name) {
    return this.weknora[String(name ?? '').toLowerCase()] ?? null
  }

  /**
   * 保存某个账号的警用知识库配置。
   * @param name - 账号名。
   * @param value - 配置对象；传 null 表示清除。
   * @returns 保存后的配置。
   */
  async setWeKnora(name, value) {
    const key = String(name ?? '').toLowerCase()
    if (value === null || value === undefined) delete this.weknora[key]
    else this.weknora[key] = value
    await this.#flushWeKnora()
    return this.getWeKnora(key)
  }

  #flushWeKnora() {
    const doc = { version: WEKNORA_VERSION, updatedAt: new Date().toISOString(), users: this.weknora }
    this.weknoraWrite = this.weknoraWrite
      .catch(() => {})
      .then(() => this.writeDocument(this.weknoraFile, doc))
    return this.weknoraWrite
  }

  // ---------------- 展示名/描述覆盖 ----------------

  /**
   * 读取某范围的展示覆盖。
   * @param {'platform'|string} scope - `platform` 为全局，其它值为账号名。
   * @returns {{skill: object, mcp: object, agent: object}} 按 kind 分组的覆盖表。
   */
  getPresentation(scope) {
    const name = String(scope).toLowerCase()
    const group = scope === 'platform' ? this.presentation.platform : this.presentation.users[name] ?? {}
    return { skill: group.skill ?? {}, mcp: group.mcp ?? {}, agent: group.agent ?? {} }
  }

  /**
   * 读取一条展示覆盖，账号覆盖优先于全局。
   * @param {'skill'|'mcp'|'agent'} kind - 对象类型。
   * @param {string} key - 对象原名。
   * @param {string} [user] - 账号名；省略时只读全局。
   * @returns {{displayName?: string, description?: string}|null} 合并后的覆盖。
   */
  presentationOf(kind, key, user) {
    const own = user === undefined ? null : this.getPresentation(user)[kind]?.[key] ?? null
    const platform = this.getPresentation('platform')[kind]?.[key] ?? null
    const merged = { ...(platform ?? {}), ...(own ?? {}) }
    return Object.keys(merged).length === 0 ? null : merged
  }

  /**
   * 保存或清除一条展示覆盖；两个字段都为空表示删除。
   * @param {{scope: 'platform'|string, kind: 'skill'|'mcp'|'agent', key: string, displayName?: string, description?: string}} input - 覆盖内容。
   * @returns {Promise<object|null>} 保存后的条目。
   */
  async setPresentation(input) {
    const name = String(input.scope ?? '').toLowerCase()
    const scope = name === 'platform' ? 'platform' : name
    const group = scope === 'platform' ? this.presentation.platform : (this.presentation.users[scope] ??= {})
    const bucket = (group[input.kind] ??= {})
    const entry = {}
    if (typeof input.displayName === 'string' && input.displayName !== '') entry.displayName = input.displayName
    if (typeof input.description === 'string' && input.description !== '') entry.description = input.description
    if (Object.keys(entry).length === 0) delete bucket[input.key]
    else bucket[input.key] = entry
    if (scope !== 'platform') {
      const kinds = ['skill', 'mcp', 'agent'].map(kind => Object.keys(group[kind] ?? {}).length)
      if (kinds.every(count => count === 0)) delete this.presentation.users[scope]
    }
    await this.#flushPresentation()
    return this.presentationOf(input.kind, input.key, scope === 'platform' ? undefined : scope)
  }

  #flushPresentation() {
    const doc = {
      version: PRESENTATION_VERSION,
      updatedAt: new Date().toISOString(),
      users: this.presentation.users,
      platform: this.presentation.platform,
    }
    this.presentationWrite = this.presentationWrite
      .catch(() => {})
      .then(() => this.writeDocument(this.presentationFile, doc))
    return this.presentationWrite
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
      .then(() => this.writeDocument(this.settingsFile, doc))
    return this.settingsWrite
  }

  // ---------------- 审计 ----------------

  audit(entry) {
    const line = JSON.stringify({ ts: new Date().toISOString(), ...entry })
    this.auditWrite = this.auditWrite
      .catch(() => {})
      .then(() => this.db ? this.db.audit(JSON.parse(line)) : fsp.appendFile(this.auditFile, `${line}\n`, { mode: 0o600 }))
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

/** 只保留结构完整的账号配置，坏条目跳过，避免一个坏行拖垮整个文件。 */
function normalizeWeKnoraUsers(raw) {
  const out = {}
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [name, entry] of Object.entries(raw)) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue
    if (typeof entry.baseUrl !== 'string' || entry.baseUrl.trim() === '') continue
    const config = { baseUrl: entry.baseUrl }
    if (typeof entry.apiKey === 'string' && entry.apiKey !== '') config.apiKey = entry.apiKey
    if (typeof entry.tenantId === 'string' && entry.tenantId !== '') config.tenantId = entry.tenantId
    if (typeof entry.agentId === 'string' && entry.agentId !== '') config.agentId = entry.agentId
    if (Array.isArray(entry.knowledgeBaseIds)) {
      const ids = entry.knowledgeBaseIds.filter((id) => typeof id === 'string' && id.trim() !== '').map((id) => id.trim())
      if (ids.length > 0) config.knowledgeBaseIds = ids
    }
    out[String(name).toLowerCase()] = config
  }
  return out
}

/** 只保留结构完整的展示覆盖，坏条目跳过，避免一个坏行拖垮整个文件。 */
function normalizePresentationDocument(raw) {
  const out = { users: {}, platform: {} }
  const groupOf = (value) => {
    const result = {}
    for (const kind of ['skill', 'mcp', 'agent']) {
      const bucket = {}
      const entries = value?.[kind]
      if (entries !== null && typeof entries === 'object' && !Array.isArray(entries)) {
        for (const [key, entry] of Object.entries(entries)) {
          if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue
          const clean = {}
          if (typeof entry.displayName === 'string' && entry.displayName !== '') clean.displayName = entry.displayName
          if (typeof entry.description === 'string' && entry.description !== '') clean.description = entry.description
          if (Object.keys(clean).length > 0) bucket[key] = clean
        }
      }
      result[kind] = bucket
    }
    return result
  }
  out.platform = groupOf(raw?.platform)
  if (raw?.users !== null && typeof raw?.users === 'object' && !Array.isArray(raw.users)) {
    for (const [name, value] of Object.entries(raw.users)) out.users[String(name).toLowerCase()] = groupOf(value)
  }
  return out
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
