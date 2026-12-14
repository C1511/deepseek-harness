import https from 'node:https'
import { createHash } from 'node:crypto'
import { readFileSync, promises as fs } from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const credentials = '/var/run/secrets/kubernetes.io/serviceaccount'

export class KubernetesDriver {
  constructor(config) {
    this.kind = 'kubernetes'
    this.config = config
    this.namespace = readFileSync(path.join(credentials, 'namespace'), 'utf8').trim()
    this.release = process.env.DSH_RELEASE
    this.ca = readFileSync(path.join(credentials, 'ca.crt'))
    this.core = '/api/v1/namespaces/' + this.namespace
    this.apps = '/apis/apps/v1/namespaces/' + this.namespace + '/deployments'
  }

  async request(method, url, { body, missing } = {}) {
    const token = await fs.readFile(path.join(credentials, 'token'), 'utf8')
    const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body))
    return new Promise((resolve, reject) => {
      const req = https.request({
        hostname: process.env.KUBERNETES_SERVICE_HOST, port: process.env.KUBERNETES_SERVICE_PORT_HTTPS,
        ca: this.ca, path: url, method, timeout: 15000,
        headers: { Authorization: 'Bearer ' + token.trim(), ...(payload && { 'Content-Length': payload.length }),
          'Content-Type': method === 'PATCH' ? 'application/merge-patch+json' : 'application/json' },
      }, res => {
        let text = ''
        res.setEncoding('utf8')
        res.on('error', reject)
        res.on('data', chunk => { text += chunk })
        res.on('end', () => {
          if (missing && res.statusCode === 404) return resolve(null)
          if (res.statusCode >= 300) return reject(new Error('Kubernetes ' + method + ' ' + url + ' HTTP ' + res.statusCode + ': ' + text.slice(0, 600)))
          try { resolve(JSON.parse(text)) } catch (error) { reject(error) }
        })
      })
      req.on('timeout', () => req.destroy(new Error('Kubernetes API timeout')))
      req.on('error', reject)
      req.end(payload)
    })
  }

  workload(name) { return this.release + '-' + name }
  handoff(name) { return path.join(this.config.gatewayDir, 'launch', name) }
  endpoint(name) {
    return { host: this.workload(name) + '.' + this.namespace + '.svc.' + process.env.DSH_CLUSTER_DOMAIN, port: this.config.dshPort }
  }

  async pod(name) {
    const selector = 'dsh-instance=' + this.workload(name)
    const result = await this.request('GET', this.core + '/pods?labelSelector=' + encodeURIComponent(selector))
    return result.items.find(p => !p.metadata.deletionTimestamp)
  }

  async inspect(name) {
    const dep = await this.request('GET', this.apps + '/' + this.workload(name), { missing: true })
    if (!dep) return null
    const pod = await this.pod(name)
    const container = pod?.status?.containerStatuses?.[0]
    return { Id: pod?.metadata.uid ?? dep.metadata.uid, State: {
      Running: dep.spec.replicas > 0, Pending: !container?.state?.running,
      Reason: container?.state?.waiting?.reason ?? pod?.status?.conditions?.find(c => c.reason === 'Unschedulable')?.message,
    }, RestartCount: container?.restartCount ?? 0 }
  }

  async deployment(name, spec) {
    const workload = this.workload(name)
    const service = await this.request('GET', this.core + '/services/' + workload)
    // Mount one file per slot. Its parent stays accessible only to the portal.
    const handoff = this.handoff(name)
    await fs.mkdir(path.dirname(handoff), { recursive: true, mode: 0o700 })
    await fs.writeFile(handoff, '', { flag: 'a', mode: 0o600 })
    await fs.chown(handoff, this.config.dshUid, this.config.dshGid)
    const labels = { 'dsh-instance': workload, 'app.kubernetes.io/instance': this.release, 'dsh-role': 'user' }
    const mounts = spec.HostConfig.Binds.map(bind => {
      const [source, mountPath, mode] = bind.split(':')
      if (this.config.workspaceRoot && mountPath === '/workspace') {
        const subPath = path.relative(this.config.workspaceRoot, source)
        if (!subPath || subPath.startsWith('..') || path.isAbsolute(subPath)) throw new Error('Invalid workspace subPath')
        return { name: 'workspaces', subPath, mountPath }
      }
      const subPath = path.relative(this.config.dataRoot, source)
      if (!subPath || subPath.startsWith('..') || path.isAbsolute(subPath)) throw new Error('Invalid data subPath')
      return { name: 'data', subPath, mountPath, readOnly: mode === 'ro' }
    })
    const env = spec.Env.map(entry => {
      const sep = entry.indexOf('=')
      return { name: entry.slice(0, sep), value: entry.slice(sep + 1) }
    })
    const container = {
      name: 'dsh', image: spec.Image, imagePullPolicy: process.env.DSH_PULL_POLICY,
      command: ['/bin/bash', '-c'],
      args: [`set -e
: > /run/dsh-launch
exec /usr/local/bin/dsh-entrypoint.sh > >(while IFS= read -r line; do
  case "$line" in
    *"dsh web: http"*) printf '%s\\n' "$line" > /run/dsh-launch ;;
    *) printf '%s\\n' "$line" ;;
  esac
done)`],
      workingDir: spec.WorkingDir, env, ports: [{ name: 'web', containerPort: this.config.dshPort }],
      resources: JSON.parse(process.env.DSH_USER_RESOURCES),
      securityContext: { runAsUser: this.config.dshUid, runAsGroup: this.config.dshGid, runAsNonRoot: true,
        allowPrivilegeEscalation: false, capabilities: { drop: ['ALL'] } },
      readinessProbe: { tcpSocket: { port: 'web' }, periodSeconds: 3, timeoutSeconds: 2 },
      volumeMounts: [...mounts, { name: 'data', subPath: path.relative(this.config.dataRoot, handoff), mountPath: '/run/dsh-launch' },
        { name: 'tmp', mountPath: '/tmp' }],
    }
    const body = {
      apiVersion: 'apps/v1', kind: 'Deployment',
      metadata: { name: workload, labels, ownerReferences: [{ apiVersion: 'v1', kind: 'Service', name: workload, uid: service.metadata.uid }] },
      spec: { replicas: 1, strategy: { type: 'Recreate' }, selector: { matchLabels: { 'dsh-instance': workload } },
        template: { metadata: { labels }, spec: {
          automountServiceAccountToken: false, enableServiceLinks: false, nodeSelector: JSON.parse(process.env.DSH_NODE_SELECTOR),
          securityContext: { seccompProfile: { type: 'RuntimeDefault' } },
          containers: [container], volumes: [
            { name: 'data', persistentVolumeClaim: { claimName: process.env.DSH_CLAIM } },
            ...(this.config.workspaceRoot ? [{ name: 'workspaces', hostPath: { path: process.env.DSH_WORKSPACE_HOST_PATH, type: 'Directory' } }] : []),
            { name: 'tmp', emptyDir: { medium: 'Memory', sizeLimit: '512Mi' } },
          ],
        } } },
    }
    body.metadata.annotations = {
      'dsh.io/helm-image': this.config.dshImage,
      'dsh.io/template-hash': createHash('sha256').update(JSON.stringify(body.spec.template)).digest('hex'),
    }
    return body
  }

  async create({ name, spec }) {
    await this.request('POST', this.apps, { body: await this.deployment(name, spec) })
  }

  async reconcile(name, getSpec) {
    const url = this.apps + '/' + this.workload(name)
    const previous = await this.request('GET', url, { missing: true })
    if (!previous) return
    const spec = await getSpec()
    if (previous.metadata.annotations?.['dsh.io/helm-image'] === this.config.dshImage) {
      spec.Image = previous.spec.template.spec.containers[0].image
    } else {
      spec.Image = this.config.dshImage
    }
    const desired = await this.deployment(name, spec)
    if (previous.metadata.annotations?.['dsh.io/template-hash'] === desired.metadata.annotations['dsh.io/template-hash']
        && previous.metadata.annotations?.['dsh.io/helm-image'] === this.config.dshImage) return
    desired.metadata.resourceVersion = previous.metadata.resourceVersion
    desired.spec.replicas = previous.spec.replicas
    await this.request('PUT', url, { body: desired })
  }

  async start(name) {
    await this.request('PATCH', this.apps + '/' + this.workload(name), { body: { spec: { replicas: 1 } } })
  }

  async stop(name) {
    await this.request('PATCH', this.apps + '/' + this.workload(name), { missing: true, body: { spec: { replicas: 0 } } })
    await this.waitForRemoval(name, false)
  }

  async remove(name) {
    await this.request('DELETE', this.apps + '/' + this.workload(name), { missing: true, body: { propagationPolicy: 'Foreground' } })
    await this.waitForRemoval(name, true)
    await fs.rm(this.handoff(name), { force: true })
  }

  async waitForRemoval(name, deleting) {
    const url = this.apps + '/' + this.workload(name)
    for (let i = 0; i < 120; i++) {
      const dep = await this.request('GET', url, { missing: true })
      if (!dep || (!deleting && dep.status.observedGeneration >= dep.metadata.generation && !dep.status.replicas)) return
      await sleep(500)
    }
    throw new Error('Timed out stopping ' + name)
  }

  async logs(name) {
    const file = await fs.open(this.handoff(name), 'r')
    try {
      const buffer = Buffer.alloc(4096)
      const { bytesRead } = await file.read(buffer)
      return buffer.toString('utf8', 0, bytesRead)
    } finally {
      await file.close()
    }
  }
}
