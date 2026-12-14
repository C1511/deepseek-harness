#!/usr/bin/env node
/**
 * 账号与实例管理 CLI。不直接改 JSON 文件，统一走门户的管理 API，避免文件竞态。
 *
 * 用法：
 *   userctl add <name> [--display 张三] [--password xxx] [--role admin]
 *   userctl list
 *   userctl show <name>
 *   userctl passwd <name> [--password xxx]
 *   userctl disable <name> | enable <name>
 *   userctl instance <name|--all> <start|stop|restart|status>
 *   userctl upgrade <name|--all> --image dsh-zhongyou:<tag>
 *   userctl delete <name> --yes [--no-archive]
 *   userctl revoke <name>
 *   userctl audit [--limit 50]
 */
import { promises as fsp } from 'node:fs'
import path from 'node:path'

const args = process.argv.slice(2)
const flags = new Map()
const positional = []
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i]
  if (arg.startsWith('--')) {
    const key = arg.slice(2)
    const next = args[i + 1]
    if (next !== undefined && !next.startsWith('--')) {
      flags.set(key, next)
      i += 1
    } else {
      flags.set(key, true)
    }
  } else {
    positional.push(arg)
  }
}

const DATA_ROOT = process.env.DSH_DATA_ROOT ?? '/local_data/dsh'
const ADMIN_URL = process.env.DSH_ADMIN_URL ?? 'http://127.0.0.1:3101'
const asJson = flags.has('json')

async function readToken() {
  if (process.env.DSH_ADMIN_TOKEN) return process.env.DSH_ADMIN_TOKEN.trim()
  if (flags.get('token')) return String(flags.get('token'))
  const file = process.env.DSH_ADMIN_TOKEN_FILE ?? path.join(DATA_ROOT, 'gateway', 'admin.token')
  try {
    return (await fsp.readFile(file, 'utf8')).trim()
  } catch {
    fail(`无法读取管理令牌：${file}（可用 DSH_ADMIN_TOKEN 指定）`)
  }
}

function fail(message) {
  console.error(message)
  process.exit(1)
}

function remindRoutes() {
  if (process.env.DSH_INSTANCE_DRIVER === 'kubernetes') return
  if (!process.stderr.isTTY) return
  console.error('提示：账号变更后请在宿主机执行 bash multi-user/scripts/apply-routes.sh，更新 nginx 路由。')
}

async function api(method, endpoint, body) {
  const token = await readToken()
  const response = await fetch(`${ADMIN_URL}${endpoint}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  let data = text
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    /* 保留原始文本 */
  }
  if (!response.ok) {
    const detail = typeof data === 'string' ? data : JSON.stringify(data)
    const error = new Error(`请求失败 ${response.status}：${detail}`)
    error.status = response.status
    error.detail = data
    throw error
  }
  return data
}

function printUser(user) {
  const instance = user.instance ?? {}
  console.log([
    user.name,
    user.display,
    `槽位=${user.slot ?? '-'}`,
    `状态=${user.status}`,
    `实例=${instance.status ?? '-'}${instance.port ? `:${instance.port}` : ''}`,
    `最近登录=${user.lastLoginAt ?? '-'}`,
  ].join('\t'))
}

const [command, ...rest] = positional

async function main() {
  if (!command || command === 'help' || flags.has('help')) {
    console.log(`用法：
  userctl add <name> [--display 张三] [--password xxx] [--role admin]
  userctl list
  userctl show <name>
  userctl passwd <name> [--password xxx]
  userctl disable <name>
  userctl enable <name>
  userctl instance <name|--all> <start|stop|restart|status>
  userctl upgrade <name|--all> --image dsh-zhongyou:<tag>
  userctl delete <name> --yes [--no-archive]
  userctl revoke <name>
  userctl audit [--limit 50]

环境变量：
  DSH_DATA_ROOT       数据根目录（默认 /local_data/dsh）
  DSH_ADMIN_URL       管理 API 地址（默认 http://127.0.0.1:3101）
  DSH_ADMIN_TOKEN     管理令牌（默认读取 <DATA_ROOT>/gateway/admin.token）`)
    return
  }

  if (command === 'add') {
    const name = rest[0]
    if (!name) fail('缺少用户名')
    const body = {
      name,
      display: flags.get('display') ? String(flags.get('display')) : undefined,
      password: flags.get('password') ? String(flags.get('password')) : undefined,
      role: flags.get('role') === 'admin' ? 'admin' : 'user',
    }
    const data = await api('POST', '/_admin/users', body)
    if (asJson) console.log(JSON.stringify(data, null, 2))
    else {
      console.log(`已创建账号 ${data.user.name}（${data.user.display}），槽位 ${data.user.slot}`)
      console.log(`初始口令：${data.password}`)
      console.log('首次登录将要求修改口令，请通过安全渠道转交。')
    }
    remindRoutes()
    return
  }

  if (command === 'list') {
    const data = await api('GET', '/_admin/users')
    if (asJson) return console.log(JSON.stringify(data, null, 2))
    console.log('用户名\t姓名\t槽位\t状态\t实例\t最近登录')
    for (const user of data.users) printUser(user)
    return
  }

  if (command === 'show') {
    const name = rest[0]
    if (!name) fail('缺少用户名')
    const data = await api('GET', `/_admin/users/${encodeURIComponent(name)}`)
    console.log(JSON.stringify(data, null, 2))
    return
  }

  if (command === 'passwd') {
    const name = rest[0]
    if (!name) fail('缺少用户名')
    const data = await api('POST', `/_admin/users/${encodeURIComponent(name)}/password`, {
      password: flags.get('password') ? String(flags.get('password')) : undefined,
    })
    if (asJson) console.log(JSON.stringify(data, null, 2))
    else {
      console.log(`已重置 ${data.user.name} 的口令，旧会话已全部失效。`)
      console.log(`新口令：${data.password}`)
    }
    return
  }

  if (command === 'disable' || command === 'enable') {
    const name = rest[0]
    if (!name) fail('缺少用户名')
    const data = await api('POST', `/_admin/users/${encodeURIComponent(name)}/status`, {
      status: command === 'disable' ? 'disabled' : 'active',
    })
    console.log(asJson ? JSON.stringify(data, null, 2) : `已${command === 'disable' ? '停用' : '启用'} ${data.user.name}`)
    remindRoutes()
    return
  }

  if (command === 'instance') {
    const all = flags.has('all')
    const target = all ? '--all' : rest[0]
    const action = all ? (rest[0] ?? 'status') : (rest[1] ?? 'status')
    if (!target) fail('缺少用户名或 --all')
    if (!['start', 'stop', 'restart', 'status'].includes(action)) fail(`未知动作：${action}`)
    if (all) {
      const data = await api('GET', '/_admin/users')
      for (const user of data.users) {
        if (user.status !== 'active') continue
        const result = await api('POST', `/_admin/users/${encodeURIComponent(user.name)}/instance`, { action })
        console.log(`${user.name}\t${result.instance.status}\t${result.instance.port ?? '-'}`)
      }
      return
    }
    const data = await api('POST', `/_admin/users/${encodeURIComponent(target)}/instance`, { action })
    if (asJson) console.log(JSON.stringify(data, null, 2))
    else console.log(`${target}\t${data.instance.status}\t${data.instance.port ?? '-'}`)
    return
  }

  if (command === 'upgrade') {
    const image = flags.get('image') ? String(flags.get('image')) : ''
    if (!image) fail('缺少 --image，例如：userctl upgrade --all --image dsh-zhongyou:20261204')
    const all = flags.has('all')
    const single = rest[0]
    if (!all && !single) fail('缺少用户名或 --all')

    const targets = []
    if (all) {
      const data = await api('GET', '/_admin/users')
      for (const user of data.users) {
        if (user.status === 'active') targets.push(user.name)
      }
    } else {
      targets.push(single)
    }

    let failed = 0
    for (const target of targets) {
      try {
        const data = await api('POST', `/_admin/users/${encodeURIComponent(target)}/upgrade`, { image })
        console.log(`${target}\tok\t${data.instance.status}:${data.instance.port ?? '-'}`)
      } catch (err) {
        failed += 1
        console.error(`${target}\tfail\t${err.message}`)
      }
    }
    if (failed > 0) {
      console.error(`完成，失败 ${failed}/${targets.length}`)
      process.exitCode = 1
    } else {
      console.log(`完成，${targets.length} 个账号已切换到 ${image}`)
    }
    return
  }

  if (command === 'delete') {
    const name = rest[0]
    if (!name) fail('缺少用户名')
    if (!flags.has('yes')) {
      fail(`将删除账号 ${name}、它的容器和数据目录（默认先归档到备份盘）。\n确认后执行：userctl delete ${name} --yes`)
    }
    const data = await api('POST', `/_admin/users/${encodeURIComponent(name)}/delete`, {
      archive: !flags.has('no-archive'),
    })
    if (asJson) {
      console.log(JSON.stringify(data, null, 2))
      return
    }
    console.log(`已删除 ${data.name}，槽位 ${data.slot} 已释放`)
    console.log(data.archivePath ? `数据已归档：${data.archivePath}` : '数据未归档（--no-archive）')
    remindRoutes()
    return
  }

  if (command === 'revoke') {
    const name = rest[0]
    if (!name) fail('缺少用户名')
    const data = await api('POST', `/_admin/users/${encodeURIComponent(name)}/revoke-sessions`)
    console.log(asJson ? JSON.stringify(data, null, 2) : `已吊销 ${name} 的全部会话`)
    return
  }

  if (command === 'audit') {
    const limit = Number.parseInt(String(flags.get('limit') ?? '50'), 10)
    const data = await api('GET', `/_admin/audit?limit=${Number.isFinite(limit) ? limit : 50}`)
    if (asJson) return console.log(JSON.stringify(data, null, 2))
    for (const entry of data.entries) {
      console.log(`${entry.ts}\t${entry.action}\t${entry.result}\t${entry.user ?? '-'}\t${entry.code ?? ''}`)
    }
    return
  }

  fail(`未知命令：${command}`)
}

main().catch((err) => {
  console.error(`执行失败：${err.message}`)
  process.exit(1)
})
