/**
 * 实例调度：固定槽位、容器生命周期、日志取 token、服务端换取 DSH Cookie。
 * 状态以驱动（Docker）为准，内存状态只做加速与展示。
 */
import http from 'node:http'
import { promises as fsp } from 'node:fs'
import { join as joinPath } from 'node:path'
import log from './log.mjs'
import { migrateProfileFile } from './profile.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const TOKEN_LINE = /dsh web:\s+(https?:\/\/\S+)/

class StorageError extends Error {}

export function extractToken(logText) {
  let token = null
  for (const line of String(logText ?? '').split('\n')) {
    const match = TOKEN_LINE.exec(line)
    if (!match) continue
    try {
      const url = new URL(match[1])
      const value = url.searchParams.get('token')
      if (value) token = value
    } catch {
      /* 忽略无法解析的行 */
    }
  }
  return token
}

export class Scheduler {
  constructor({ config, store, driver, platform }) {
    this.config = config
    this.store = store
    this.driver = driver
    this.platform = platform
    this.states = new Map()
    this.timer = null
    this.closed = false
    this.image = config.dshImage
  }

  setImage(image) {
    if (image) this.image = image
  }

  getImage() {
    return this.image
  }

  async imageAvailable(image) {
    if (typeof this.driver.imageExists !== 'function') return true
    return this.driver.imageExists(image)
  }

  async init() {
    await this.driver.ensureNetwork?.(this.config.dshNetwork)
    if (this.driver.reconcile) {
      for (const user of this.store.listUsers()) {
        if (!Number.isInteger(user.slot)) continue
        try {
          await this.driver.reconcile(this.containerName(user), async () => this.#containerSpec(user, await this.#ensureDirs(user)))
        } catch (err) {
          if (!(err instanceof StorageError)) throw err
          Object.assign(this.state(user.name), { status: 'failed', error: err.message, reconcilePending: true })
          log.error('账号存储检查失败', { user: user.name, error: err.message })
        }
      }
    }
    this.timer = setInterval(() => {
      this.#healthCheck().catch((err) => log.warn('健康检查失败', { error: err.message }))
    }, this.config.healthIntervalMs)
    this.timer.unref?.()
  }

  containerName(user) {
    return `dsh-u-${user.slot}`
  }

  hostPort(user) {
    return this.config.portBase + user.slot
  }

  endpoint(user) {
    return this.driver.endpoint?.(this.containerName(user)) ?? { host: '127.0.0.1', port: this.hostPort(user) }
  }

  state(name) {
    let state = this.states.get(name)
    if (!state) {
      state = {
        status: 'stopped',
        token: null,
        cookies: null,
        containerId: null,
        error: null,
        busy: false,
        promise: null,
        restartBase: 0,
        startedAt: null,
      }
      this.states.set(name, state)
    }
    return state
  }

  peek(name) {
    return this.states.get(name) ?? null
  }

  /** 供管理端展示的实例摘要。 */
  summary(user) {
    const state = this.peek(user.name)
    return {
      slot: user.slot,
      port: Number.isInteger(user.slot) ? this.endpoint(user).port : null,
      status: state?.status ?? 'stopped',
      error: state?.error ?? null,
      startedAt: state?.startedAt ?? null,
    }
  }

  async ensureReady(user) {
    if (!Number.isInteger(user.slot)) {
      const slot = this.store.nextFreeSlot()
      if (slot === null) throw new Error('没有可用槽位')
      await this.store.updateUser(user.name, { slot })
      user.slot = slot
    }
    const state = this.state(user.name)
    if (state.status === 'ready') return state
    if (state.promise) return state.promise
    state.promise = this.#bringUp(user, state)
      .catch((err) => {
        state.status = 'failed'
        state.error = err.message
        state.cookies = null
        log.error('实例启动失败', { user: user.name, error: err.message })
        throw err
      })
      .finally(() => {
        state.promise = null
        state.busy = false
      })
    state.busy = true
    return state.promise
  }

  /** 确保实例就绪并返回可直接下发给浏览器的 DSH Set-Cookie 列表。 */
  async launch(user) {
    const state = await this.ensureReady(user)
    // 每次 launch 都重新换取，避免 DSH Cookie 过期或实例重启后继续下发旧凭据
    const cookies = await this.#exchange(user, state.token)
    if (!cookies) {
      state.status = 'failed'
      state.error = '实例访问凭据交接失败，请重试'
      state.cookies = null
      throw new Error(state.error)
    }
    state.cookies = cookies
    return cookies
  }

  async stop(user) {
    const state = this.state(user.name)
    if (state.promise) {
      await state.promise.catch(() => {})
    }
    await this.driver.stop(this.containerName(user), 30)
    state.status = 'stopped'
    state.token = null
    state.cookies = null
    state.error = null
    state.startedAt = null
  }

  async restart(user) {
    await this.stop(user)
    return this.ensureReady(user)
  }

  async prepareWorkspace(user) {
    return (await this.#ensureDirs(user)).workspace
  }

  /** 停止并删除容器，用于账号删除；不影响数据目录。 */
  async remove(user) {
    const state = this.states.get(user.name)
    if (state?.promise) {
      await state.promise.catch(() => {})
    }
    const name = this.containerName(user)
    await this.driver.stop(name, 30)
    await this.driver.remove(name)
    this.states.delete(user.name)
    log.info('已删除实例容器', { user: user.name, container: name })
  }

  /**
   * 用当前镜像重建用户容器。数据目录是 bind mount，删除容器不丢数据。
   * 旧 DSH Cookie 随进程失效，用户下次访问会走 launch 重新交接。
   */
  async upgrade(user) {
    const state = this.state(user.name)
    if (state.promise) {
      await state.promise.catch(() => {})
    }
    const name = this.containerName(user)
    await this.driver.remove(name)
    state.status = 'stopped'
    state.token = null
    state.cookies = null
    state.error = null
    state.containerId = null
    state.restartBase = 0
    state.startedAt = null
    log.info('已删除旧实例容器，准备用新镜像重建', { user: user.name, image: this.image })
    return this.ensureReady(user)
  }

  /** 主动刷新一次状态，用于管理端查询。 */
  async refresh(user) {
    const state = this.peek(user.name)
    if (!state || state.status === 'stopped') return this.summary(user)
    try {
      const info = await this.driver.inspect(this.containerName(user))
      if (!info || !info.State?.Running) {
        state.status = 'stopped'
        state.token = null
        state.cookies = null
        state.error = null
      }
    } catch (err) {
      state.error = err.message
    }
    return this.summary(user)
  }

  async shutdown() {
    this.closed = true
    if (this.timer) clearInterval(this.timer)
    if (this.driver.shutdown) await this.driver.shutdown()
  }

  // ---------------- 内部 ----------------

  async #bringUp(user, state) {
    state.status = 'creating'
    state.error = null
    state.cookies = null
    const name = this.containerName(user)
    const dirs = await this.#ensureDirs(user)
    if (state.reconcilePending) {
      await this.driver.reconcile(name, () => this.#containerSpec(user, dirs))
      state.reconcilePending = false
    }

    let info = await this.driver.inspect(name)
    if (!info) {
      await this.driver.create({ name, spec: await this.#containerSpec(user, dirs) })
      info = await this.driver.inspect(name)
    }
    if (!info) throw new Error('容器创建后无法读取状态')
    if (!info.State?.Running) {
      log.info('启动实例容器', { user: user.name, container: name })
      await this.driver.start(name)
    }
    state.containerId = info.Id
    state.restartBase = info.RestartCount ?? 0
    state.status = 'starting'
    state.startedAt = new Date().toISOString()

    const token = await this.#waitForToken(user, state, name)
    state.token = token
    if (!state.cookies) throw new Error('未能换取实例访问凭据')
    state.status = 'ready'
    log.info('实例已就绪', { user: user.name, port: this.endpoint(user).port })
  }

  async #waitForToken(user, state, name) {
    const deadline = Date.now() + this.config.startupTimeoutMs
    let lastError = ''
    while (Date.now() < deadline && !this.closed) {
      const info = await this.driver.inspect(name)
      if (!info) throw new Error('实例容器已不存在')
      if (info.State?.Pending) {
        lastError = info.State.Reason || '等待 Kubernetes Pod 就绪'
        await sleep(1000)
        continue
      }
      if (!info.State?.Running) {
        lastError = `实例已退出（exit code ${info.State?.ExitCode ?? '未知'}）`
        if ((info.RestartCount ?? 0) > state.restartBase) {
          state.restartBase = info.RestartCount
          await sleep(1_000)
          continue
        }
        throw new Error(lastError)
      }
      const text = await this.driver.logs(name, { tail: 500 })
      const token = extractToken(text)
      if (token) {
        const cookies = await this.#exchange(user, token)
        if (cookies) {
          state.containerId = info.Id
          state.restartBase = info.RestartCount ?? 0
          state.cookies = cookies
          return token
        }
      }
      await sleep(1_000)
    }
    throw new Error(lastError || '启动超时：未能获取实例访问凭据')
  }

  async #exchange(user, token) {
    if (!token) return null
    const result = await this.#get(user, `/?token=${encodeURIComponent(token)}`)
    if (!result) return null
    const cookies = (result.setCookie ?? []).filter((value) => value.startsWith('dsh-auth-'))
    if (result.status !== 303 || cookies.length === 0) return null
    return cookies
  }

  #get(user, requestPath) {
    return new Promise((resolve) => {
      const req = http.request({
        ...this.endpoint(user),
        method: 'GET',
        path: requestPath,
        headers: {
          Host: this.config.publicHost,
          'X-Forwarded-Proto': this.config.publicProtocol.replace(':', ''),
          'User-Agent': 'dsh-portal',
        },
        timeout: 5_000,
      }, (res) => {
        res.resume()
        resolve({ status: res.statusCode, setCookie: res.headers['set-cookie'] ?? [] })
      })
      req.on('timeout', () => { req.destroy(new Error('timeout')) })
      req.on('error', () => resolve(null))
      req.end()
    })
  }

  async #ensureDirs(user) {
    const base = joinPath(this.config.usersDir, user.uuid)
    const home = joinPath(base, 'home')
    const userHome = joinPath(base, 'user-home')
    const workspace = joinPath(this.config.workspaceRoot || this.config.usersDir, user.uuid, 'workspace')
    const profile = joinPath(home, 'profiles', 'web', 'cordis.patch.yml')
    // An existing profile and a missing external workspace usually indicate a
    // partial restore or a different node. Never mask that with an empty mount.
    if (this.config.workspaceRoot) {
      const exists = file => fsp.lstat(file).catch(error => {
        if (error.code !== 'ENOENT') throw error
      })
      if (await exists(profile) && !(await exists(workspace))) {
        throw new StorageError(`缺少已有账号的工作区，请检查节点磁盘或恢复备份：${workspace}`)
      }
    }
    for (const dir of new Set([base, joinPath(workspace, '..'), home, userHome, workspace])) {
      try {
        await fsp.mkdir(dir, { recursive: true, mode: 0o700 })
        if (!(await fsp.lstat(dir)).isDirectory()) throw new StorageError(`用户挂载路径不是独立目录：${dir}`)
      } catch (err) {
        if (err.code !== 'EEXIST') throw err
        throw new StorageError(`用户挂载路径不是独立目录：${dir}`)
      }
    }

    // 旧 profile 迁移：补齐平台统一模型密钥的引用，并关闭首启 API Key 引导
    try {
      if (await migrateProfileFile(profile)) {
        log.info('已迁移用户 profile', { user: user.name })
      }
      // 平台共享资源区块：技能 provider、平台 MCP、智能体预设，以及该账号自己的警用知识库
      if (await this.platform.applyToUser(user)) {
        log.info('已写入平台资源区块', { user: user.name })
      }
      await fsp.chown(profile, this.config.dshUid, this.config.dshGid)
    } catch (err) {
      if (err.code !== 'ENOENT') log.warn('迁移 profile 失败', { user: user.name, error: err.message })
    }

    // 平台统一模型密钥：容器以 uid 1000 运行，必须确保可读
    try {
      await fsp.chown(this.config.vllmKeyFile, this.config.dshUid, this.config.dshGid)
      await fsp.chmod(this.config.vllmKeyFile, 0o400)
    } catch {
      /* 文件不存在或平台不支持 chown，忽略 */
    }

    for (const dir of [base, home, userHome, workspace]) {
      try {
        await fsp.chown(dir, this.config.dshUid, this.config.dshGid)
      } catch {
        /* 非 root 或 Windows 下忽略 */
      }
    }
    return { base, home, userHome, workspace }
  }

  async #containerSpec(user, dirs) {
    const port = this.hostPort(user)
    const binds = [
      `${dirs.home}:/var/lib/dsh`,
      `${dirs.userHome}:/home/node`,
      `${dirs.workspace}:/workspace`,
      // 平台共享技能目录：只读挂载，普通用户无法写入
      `${this.platform.sharedSkillsHostPath}:/opt/dsh/shared/skills:ro`,
    ]
    if (this.store.db) {
      const dir = joinPath(this.config.gatewayDir, 'pg-users')
      await fsp.mkdir(dir, { recursive: true, mode: 0o700 })
      const file = joinPath(dir, user.uuid)
      const connection = await this.store.db.userConnection(user.uuid)
      const previous = await fsp.readFile(file, 'utf8').catch(error => {
        if (error.code !== 'ENOENT') throw error
      })
      if (previous !== connection) {
        const temp = file + '.new'
        await fsp.writeFile(temp, connection, { mode: 0o400 })
        await fsp.chown(temp, this.config.dshUid, this.config.dshGid)
        await fsp.rename(temp, file)
      }
      binds.push(`${file}:/run/secrets/dsh-postgres:ro`)
    }
    const template = joinPath(this.config.dataRoot, 'platform', 'profile-base.yml')
    try {
      await fsp.access(template)
      binds.push(`${template}:/opt/dsh/profile-base.yml:ro`)
    } catch {
      log.warn('平台 profile 模板不存在，将使用镜像内置模板', { file: template })
    }
    try {
      await fsp.access(this.config.vllmKeyFile)
      binds.push(`${this.config.vllmKeyFile}:/run/secrets/vllm.key:ro`)
    } catch {
      log.warn('未找到模型密钥文件，容器将不会挂载 /run/secrets/vllm.key', { file: this.config.vllmKeyFile })
    }

    const env = [
      'HOME=/home/node',
      'DSH_HOME=/var/lib/dsh',
      'DSH_PATCH_ENABLED=0',
      'DSH_STORE_SEED=0',
      'DSH_TELEMETRY_DISABLED=1',
      'DSH_PRODUCT_TELEMETRY_DISABLED=true',
      'DSH_BROWSER_TABS_DISABLED=true',
      'DSH_PLUGIN_MARKET_DISABLED=true',
      `DSH_PORT=${this.config.dshPort}`,
      `DSH_PUBLIC_URL=${this.config.publicOrigin}/u/${user.name}/`,
      `DSH_TRUSTED_HOST=${this.config.publicHost}`,
      'NODE_OPTIONS=--max-old-space-size=1024',
    ]
    if (this.config.vllmBaseUrl) env.push(`HZ_VIBECODING_BASE_URL=${this.config.vllmBaseUrl}`)
    if (this.store.db) env.push('DSH_POSTGRES_SESSION=1')
    if (this.config.vllmModels) env.push(`HZ_VIBECODING_MODELS=${this.config.vllmModels}`)
    if (this.config.vllmContextWindow > 0) env.push(`HZ_VIBECODING_CONTEXT_WINDOW=${this.config.vllmContextWindow}`)
    if (this.config.vllmMaxTokens > 0) env.push(`HZ_VIBECODING_MAX_TOKENS=${this.config.vllmMaxTokens}`)
    if (this.config.vllmDefaultModel) env.push(`HZ_VIBECODING_DEFAULT_MODEL=${this.config.vllmDefaultModel}`)

    return {
      Image: this.image,
      Env: env,
      Labels: {
        'dsh.managed': 'true',
        'dsh.user': user.name,
        'dsh.slot': String(user.slot),
        'dsh.port': String(port),
      },
      WorkingDir: '/workspace',
      ExposedPorts: { [`${this.config.dshPort}/tcp`]: {} },
      HostConfig: {
        Binds: binds,
        PortBindings: {
          [`${this.config.dshPort}/tcp`]: [{ HostIp: '127.0.0.1', HostPort: String(port) }],
        },
        Memory: this.config.dshMemoryMb * 1024 * 1024,
        NanoCpus: this.config.dshNanoCpus,
        PidsLimit: this.config.dshPidsLimit,
        SecurityOpt: ['no-new-privileges:true'],
        CapDrop: ['ALL'],
        // DSH 的原生加载器会解压 .node 到 /tmp，tmpfs 必须显式允许执行
        Tmpfs: { '/tmp': 'rw,exec,size=512m' },
        RestartPolicy: { Name: 'unless-stopped' },
        NetworkMode: this.config.dshNetwork,
        LogConfig: { Type: 'local', Config: { 'max-size': '20m', 'max-file': '3' } },
        StopTimeout: 30,
      },
    }
  }

  async #healthCheck() {
    for (const [name, state] of this.states) {
      if (state.busy || state.status === 'stopped' || state.status === 'failed') continue
      const user = this.store.getUser(name)
      if (!user) continue
      try {
        const info = await this.driver.inspect(this.containerName(user))
        if (!info || !info.State?.Running) {
          state.status = 'stopped'
          state.token = null
          state.cookies = null
          state.error = null
          continue
        }
        if (info.Id !== state.containerId || (info.RestartCount ?? 0) > state.restartBase) {
          state.status = 'stopped'
          state.token = null
          state.cookies = null
          state.restartBase = info.RestartCount ?? 0
          log.info('实例已重启，等待下次访问重新交接', { user: name })
        }
      } catch (err) {
        log.warn('实例健康检查异常', { user: name, error: err.message })
      }
    }
  }
}

export default Scheduler
