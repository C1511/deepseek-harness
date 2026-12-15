import test from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { config as defaults } from '../src/config.mjs'
import { Scheduler } from '../src/scheduler.mjs'
import { KubernetesDriver } from '../src/drivers/kubernetes.mjs'
import { PlatformResources } from '../src/platform.mjs'
import { migrateProfileText } from '../src/profile.mjs'

const legacy = `- id: "workspace-controller"
  config:
    documentsDirectory: /workspace/custom
- id: system-prompt
  config:
    personaSuffix: |-
      keep this line
`

async function write(file, content) {
  await fs.mkdir(dirname(file), { recursive: true })
  await fs.writeFile(file, content)
}

async function fixture(t) {
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'dsh-volumes-')))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const users = ['one', 'two'].map((name, i) => ({ name, uuid: randomUUID(), slot: i + 1 }))
  const dataRoot = join(root, 'site')
  const config = { ...defaults, dataRoot, usersDir: join(dataRoot, 'users'), gatewayDir: join(dataRoot, 'gateway'),
    vllmKeyFile: join(dataRoot, 'key'), workspaceRoot: join(root, 'workspaces'),
    dshUid: process.getuid?.() ?? 1000, dshGid: process.getgid?.() ?? 1000 }
  await write(config.vllmKeyFile, 'test')
  const store = { listUsers: () => users, db: { userConnection: async id => id } }
  const platform = await new PlatformResources({ config, listUsers: store.listUsers }).init()
  const specs = {}
  const driver = { reconcile: async (name, getSpec) => { specs[name] = await getSpec() } }
  async function start() {
    const scheduler = new Scheduler({ config, store, driver, platform })
    t.after(() => scheduler.shutdown())
    await scheduler.init()
    return scheduler
  }
  const [user] = users
  const base = join(config.usersDir, user.uuid)
  return { config, platform, specs, start, users, user, base,
    workspace: join(config.workspaceRoot, user.uuid, 'workspace'),
    profile: join(base, 'home/profiles/web/cordis.patch.yml') }
}

test('old profiles gain file support once and retain overrides', () => {
  const { text } = migrateProfileText(legacy)
  assert.deepEqual(migrateProfileText(text), { text, changed: false })
  assert.equal(text.match(/workspace-controller/g).length, 1)
  for (const value of ['/workspace/custom', 'keep this line', '/tmp', 'id: workspace-files', 'id: skill-office', 'id: dsh-browser', '--no-sandbox']) {
    assert.ok(text.includes(value), value)
  }
})

const linux = { skip: process.platform !== 'linux' }
test('rebuild preserves separate homes and external workspaces with stable Kubernetes mounts', linux, async t => {
  const { config, specs, start, users, base, workspace, profile } = await fixture(t)
  await write(profile, legacy)
  await write(join(workspace, 'project/output'), 'delivered')
  await start()
  await write(join(base, 'user-home/report'), 'home')
  await start()
  assert.equal(await fs.readFile(join(base, 'user-home/report'), 'utf8'), 'home')
  assert.equal(await fs.readFile(join(workspace, 'project/output'), 'utf8'), 'delivered')
  const text = await fs.readFile(profile, 'utf8')
  for (const path of ['/workspace/.dsh/skills', '/workspace/.agents/skills', '/home/node/.dsh/skills']) {
    assert.ok(text.includes(path), path)
  }
  Object.assign(process.env, { DSH_CLAIM: 'test', DSH_USER_RESOURCES: '{}', DSH_NODE_SELECTOR: '{}',
    DSH_WORKSPACE_HOST_PATH: '/srv/workspaces' })
  const driver = Object.assign(Object.create(KubernetesDriver.prototype), {
    config, release: 'test', request: async () => ({ metadata: { uid: 'service' } }),
  })
  for (const { slot, uuid } of users) {
    const name = 'dsh-u-' + slot
    assert.ok(specs[name].Env.includes('HOME=/home/node'))
    const { spec } = (await driver.deployment(name, specs[name])).spec.template
    const mounts = Object.fromEntries(spec.containers[0].volumeMounts.map(m => [m.mountPath, m]))
    assert.equal(mounts['/home/node'].name, 'data')
    assert.equal(mounts['/home/node'].subPath, 'users/' + uuid + '/user-home')
    assert.equal(mounts['/var/lib/dsh'].subPath, 'users/' + uuid + '/home')
    assert.equal(mounts['/workspace'].subPath, uuid + '/workspace')
    assert.equal(mounts['/workspace'].name, 'workspaces')
    assert.equal(mounts['/opt/dsh/shared/skills'].readOnly, true)
    assert.equal(spec.volumes.find(v => v.name === 'data').persistentVolumeClaim.claimName, 'test')
    assert.equal(spec.volumes.find(v => v.name === 'workspaces').hostPath.path, '/srv/workspaces')
    assert.ok(spec.volumes.find(v => v.name === mounts['/tmp'].name).emptyDir)
  }
})

test('a missing disk blocks only the affected account, including skill uploads', linux, async t => {
  const { start, user, specs, profile, workspace } = await fixture(t)
  await write(profile, legacy)
  const scheduler = await start()
  assert.equal(scheduler.summary(user).status, 'failed')
  assert.deepEqual(Object.keys(specs), ['dsh-u-2'])
  await assert.rejects(scheduler.prepareWorkspace(user), /缺少已有账号的工作区/)
  await assert.rejects(fs.stat(workspace), { code: 'ENOENT' })
})

test('uploaded, project and home skills survive a restart without following links', linux, async t => {
  const { start, user, base, workspace, platform } = await fixture(t)
  await start()
  const files = [{ rel: 'SKILL.md', buffer: Buffer.from('test') }, { rel: 'data/sample', buffer: Buffer.from('ok') }]
  await platform.uploadSkill(workspace, 'upload', files)
  await assert.rejects(platform.uploadSkill(workspace, 'upload', files), { code: 'EEXIST' })
  await write(join(workspace, 'platform/default-workspace/.dsh/skills/project/SKILL.md'), 'skill')
  await write(join(base, 'user-home/.agents/skills/agents/SKILL.md'), 'skill')
  await write(join(base, 'home/skills/personal/SKILL.md'), 'skill')
  await fs.symlink(join(base, 'home'), join(workspace, '.agents'))
  await fs.symlink(join(base, 'home/skills/personal'), join(workspace, '.dsh/skills/link'))
  await start()
  assert.deepEqual((await platform.listPersonalSkills(user)).map(s => s.name), ['agents','personal','project','upload'])
  await assert.rejects(platform.requestSkill({ user, name: 'link', source: 'workspace' }), /不存在/)
  const item = await platform.requestSkill({ user, name: 'upload', source: 'workspace' })
  assert.equal(await fs.readFile(join(platform.pendingDir, item.id, 'data/sample'), 'utf8'), 'ok')
})

test('rollback keeps the mounted directory and checks the snapshot before changing live files', async t => {
  const { platform } = await fixture(t)
  const inode = (await fs.stat(platform.skillsDir)).ino
  await platform.upsertSkill({ name: 'shared', files: [{ path: 'SKILL.md', content: 'ok' }] })
  const [{ id }] = await platform.listHistory()
  await platform.deleteSkill('shared')
  await platform.rollback(id)
  assert.equal((await fs.stat(platform.skillsDir)).ino, inode)
  await fs.rename(join(platform.historyDir, id, 'skills'), join(platform.historyDir, id, 'missing'))
  await assert.rejects(platform.rollback(id))
  assert.equal(await fs.readFile(join(platform.skillsDir, 'shared/SKILL.md'), 'utf8'), 'ok')
})
