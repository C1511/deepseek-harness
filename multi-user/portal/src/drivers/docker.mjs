/** Docker Engine API 客户端（unix socket），只覆盖门户需要的最小接口。 */
import http from 'node:http'

const DEFAULT_TIMEOUT_MS = 30_000

export class DockerDriver {
  constructor({ socketPath }) {
    this.kind = 'docker'
    this.socketPath = socketPath
  }

  #request(method, path, { body, timeoutMs = DEFAULT_TIMEOUT_MS } = {}, binary = false) {
    return new Promise((resolve, reject) => {
      const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body), 'utf8')
      const headers = payload
        ? { 'Content-Type': 'application/json', 'Content-Length': String(payload.length) }
        : {}
      const req = http.request({ socketPath: this.socketPath, path, method, headers, timeout: timeoutMs }, (res) => {
        const chunks = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('end', () => {
          const buffer = Buffer.concat(chunks)
          if (binary) {
            resolve({ status: res.statusCode, headers: res.headers, buffer })
            return
          }
          const text = buffer.toString('utf8')
          let data = null
          if (text) {
            try {
              data = JSON.parse(text)
            } catch {
              data = text
            }
          }
          resolve({ status: res.statusCode, headers: res.headers, body: data })
        })
      })
      req.on('timeout', () => req.destroy(new Error(`Docker API 超时：${method} ${path}`)))
      req.on('error', reject)
      if (payload) req.write(payload)
      req.end()
    })
  }

  async ping() {
    await this.#request('GET', '/_ping', { timeoutMs: 5_000 })
    return true
  }

  async ensureNetwork(name) {
    const res = await this.#request('POST', '/networks/create', { body: { Name: name, Driver: 'bridge' } })
    if (res.status === 201) return
    // 已存在时 Docker 返回 409
    if (res.status === 409) return
    const text = typeof res.body === 'string' ? res.body : JSON.stringify(res.body)
    if (/already exists/i.test(text)) return
    throw new Error(`创建 Docker 网络失败：${res.status} ${text}`)
  }

  async inspect(name) {
    const res = await this.#request('GET', `/containers/${encodeURIComponent(name)}/json`)
    if (res.status === 404) return null
    if (res.status >= 300) {
      throw new Error(`读取容器状态失败：${res.status} ${typeof res.body === 'string' ? res.body : ''}`)
    }
    return res.body
  }

  /** 镜像名已由管理端校验为安全字符集，这里直接拼路径。 */
  async imageExists(image) {
    const res = await this.#request('GET', `/images/${image}/json`)
    if (res.status === 200) return true
    if (res.status === 404) return false
    const text = typeof res.body === 'string' ? res.body : JSON.stringify(res.body)
    throw new Error(`查询镜像失败：${res.status} ${text}`)
  }

  async create({ name, spec }) {
    // 大镜像首次创建容器时可能超过普通 Docker 查询的 30 秒超时。
    const res = await this.#request('POST', `/containers/create?name=${encodeURIComponent(name)}`, {
      body: spec,
      timeoutMs: 120_000,
    })
    if (res.status !== 201) {
      const text = typeof res.body === 'string' ? res.body : JSON.stringify(res.body)
      throw new Error(`创建容器失败：${res.status} ${text}`)
    }
    return res.body
  }

  async start(name) {
    const res = await this.#request('POST', `/containers/${encodeURIComponent(name)}/start`)
    if (res.status !== 204 && res.status !== 304) {
      throw new Error(`启动容器失败：${res.status} ${typeof res.body === 'string' ? res.body : ''}`)
    }
  }

  async stop(name, timeoutSeconds = 30) {
    const res = await this.#request('POST', `/containers/${encodeURIComponent(name)}/stop?t=${timeoutSeconds}`, {
      timeoutMs: (timeoutSeconds + 15) * 1_000,
    })
    if (res.status !== 204 && res.status !== 304 && res.status !== 404) {
      throw new Error(`停止容器失败：${res.status}`)
    }
  }

  async remove(name) {
    const res = await this.#request('DELETE', `/containers/${encodeURIComponent(name)}?force=1&v=0`)
    if (res.status !== 204 && res.status !== 404) {
      throw new Error(`删除容器失败：${res.status}`)
    }
  }

  async logs(name, { tail = 200 } = {}) {
    const path = `/containers/${encodeURIComponent(name)}/logs?stdout=1&stderr=1&follow=0&tail=${tail}`
    const res = await this.#request('GET', path, { timeoutMs: 20_000 }, true)
    if (res.status === 404) return ''
    if (res.status >= 300) throw new Error(`读取容器日志失败：${res.status}`)
    return demultiplex(res.buffer)
  }
}

/** Docker 日志流默认 8 字节帧头（stream, 0, 0, 0, size）；TTY 容器则没有帧头。 */
function demultiplex(buffer) {
  if (buffer.length === 0) return ''
  if (buffer[0] > 2) return buffer.toString('utf8')
  const parts = []
  let offset = 0
  while (offset + 8 <= buffer.length) {
    const size = buffer.readUInt32BE(offset + 4)
    const start = offset + 8
    const end = start + size
    if (end > buffer.length) break
    parts.push(buffer.subarray(start, end).toString('utf8'))
    offset = end
  }
  return parts.length > 0 ? parts.join('') : buffer.toString('utf8')
}

export default DockerDriver
