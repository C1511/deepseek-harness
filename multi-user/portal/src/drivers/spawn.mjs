/**
 * 本地开发驱动：直接拉起 test/fake-dsh.mjs 模拟 DSH 实例。
 * 生产环境使用 docker 驱动；此驱动不参与公网部署。
 */
import { spawn } from 'node:child_process'

const FAKE_SCRIPT = new URL('../../test/fake-dsh.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')

export class SpawnDriver {
  constructor() {
    this.kind = 'spawn'
    this.containers = new Map()
  }

  async ensureNetwork() {}

  async imageExists() {
    return true
  }

  async inspect(name) {
    const record = this.containers.get(name)
    if (!record) return null
    return {
      Id: record.id,
      Name: `/${name}`,
      RestartCount: record.restarts,
      State: {
        Running: record.running,
        Status: record.running ? 'running' : 'exited',
        ExitCode: record.exitCode,
        StartedAt: record.startedAt,
        Restarting: false,
      },
    }
  }

  async create({ name, spec }) {
    if (this.containers.has(name)) throw new Error(`容器已存在：${name}`)
    this.containers.set(name, {
      id: `spawn-${name}`,
      spec,
      process: null,
      running: false,
      exitCode: null,
      startedAt: null,
      restarts: 0,
      output: '',
    })
    return { Id: `spawn-${name}` }
  }

  async start(name) {
    const record = this.containers.get(name)
    if (!record) throw new Error(`容器不存在：${name}`)
    if (record.running) return
    const env = { ...process.env }
    for (const entry of record.spec.Env ?? []) {
      const index = entry.indexOf('=')
      if (index > 0) env[entry.slice(0, index)] = entry.slice(index + 1)
    }
    env.FAKE_DSH_PORT = String(record.spec.Labels?.['dsh.port'] ?? 31101)
    const child = spawn(process.execPath, [FAKE_SCRIPT], { env, stdio: ['pipe', 'pipe', 'pipe'] })
    record.process = child
    record.running = true
    record.exitCode = null
    record.startedAt = new Date().toISOString()
    record.output = ''
    child.stdout.on('data', (chunk) => { record.output += chunk.toString('utf8') })
    child.stderr.on('data', (chunk) => { record.output += chunk.toString('utf8') })
    child.on('exit', (code) => {
      record.running = false
      record.exitCode = code
      record.process = null
    })
  }

  async stop(name, timeoutSeconds = 5) {
    const record = this.containers.get(name)
    if (!record?.process) return
    const child = record.process
    child.kill('SIGTERM')
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        try { child.kill('SIGKILL') } catch { /* 忽略 */ }
        resolve()
      }, timeoutSeconds * 1_000)
      child.once('exit', () => { clearTimeout(timer); resolve() })
    })
  }

  async remove(name) {
    await this.stop(name)
    this.containers.delete(name)
  }

  async logs(name, { tail = 200 } = {}) {
    const record = this.containers.get(name)
    if (!record) return ''
    const lines = record.output.split('\n')
    return lines.slice(Math.max(0, lines.length - tail)).join('\n')
  }

  async shutdown() {
    for (const name of [...this.containers.keys()]) await this.remove(name)
  }
}

export default SpawnDriver
