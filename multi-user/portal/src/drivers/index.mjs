import DockerDriver from './docker.mjs'
import SpawnDriver from './spawn.mjs'
import { KubernetesDriver } from './kubernetes.mjs'
import log from '../log.mjs'

export function createDriver(config) {
  if (config.driver === 'kubernetes') return new KubernetesDriver(config)
  if (config.driver === 'spawn') {
    log.warn('已启用本地模拟实例驱动，仅用于联调')
    return new SpawnDriver()
  }
  if (config.driver !== 'docker') {
    throw new Error(`未知的实例驱动：${config.driver}`)
  }
  return new DockerDriver({ socketPath: config.dockerSocket })
}

export default createDriver
