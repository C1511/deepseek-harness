#!/usr/bin/env node
/**
 * 根据 users.json 生成 nginx 用户路由文件。
 *
 * 用法：
 *   node scripts/routes.mjs [--data-root /local_data/dsh] [--out nginx/dsh-routes.conf] [--check]
 *
 * --check 只比较、不写文件；有差异时退出码为 1，便于发布前校验。
 */
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const args = process.argv.slice(2)
function flag(name) {
  const index = args.indexOf(name)
  return index >= 0
}
function option(name, fallback) {
  const index = args.indexOf(name)
  if (index < 0 || index + 1 >= args.length) return fallback
  return args[index + 1]
}

const here = path.dirname(fileURLToPath(import.meta.url))
const dataRoot = option('--data-root', process.env.DSH_DATA_ROOT ?? '/local_data/dsh')
const output = option('--out', path.resolve(here, '..', 'nginx', 'dsh-routes.conf'))
const checkOnly = flag('--check')

const usersFile = path.join(dataRoot, 'gateway', 'users.json')
const portBase = Number.parseInt(process.env.DSH_PORT_BASE ?? '31100', 10)

function locationFor(user) {
  const port = portBase + user.slot
  const prefix = `/u/${user.name}`
  return `# ${user.display || user.name}
location = ${prefix} { return 301 ${prefix}/$is_args$args; }

location = ${prefix}/ {
    auth_request /_dsh/auth;
    proxy_pass http://127.0.0.1:${port}/;
    include /etc/nginx/snippets/dsh-proxy.conf;
    include /etc/nginx/snippets/dsh-security-headers.conf;
    proxy_intercept_errors on;
    add_header Cache-Control "no-store" always;
    error_page 401 = @dsh_relaunch;
    error_page 403 = @dsh_forbidden;
    error_page 502 503 504 = @dsh_starting;
}

location = ${prefix}/index.html {
    auth_request /_dsh/auth;
    proxy_pass http://127.0.0.1:${port}/index.html;
    include /etc/nginx/snippets/dsh-proxy.conf;
    include /etc/nginx/snippets/dsh-security-headers.conf;
    proxy_intercept_errors on;
    add_header Cache-Control "no-store" always;
    error_page 401 = @dsh_relaunch;
    error_page 403 = @dsh_forbidden;
    error_page 502 503 504 = @dsh_starting;
}

location ${prefix}/ {
    auth_request /_dsh/auth;
    proxy_pass http://127.0.0.1:${port}/;
    include /etc/nginx/snippets/dsh-proxy.conf;
    include /etc/nginx/snippets/dsh-security-headers.conf;
    proxy_intercept_errors on;
    error_page 401 = @dsh_relaunch;
    error_page 403 = @dsh_forbidden;
    error_page 502 503 504 = @dsh_starting;
}

# API / WebSocket：错误原样返回，不重定向成 HTML
location ~ ^${prefix}/(api/.*)$ {
    auth_request /_dsh/auth;
    rewrite ^${prefix}/(.*)$ /$1 break;
    proxy_pass http://127.0.0.1:${port};
    include /etc/nginx/snippets/dsh-proxy.conf;
}
`
}

async function main() {
  let users = []
  let generatedAt = new Date().toISOString()
  try {
    const doc = JSON.parse((await fsp.readFile(usersFile, 'utf8')).replace(/^\uFEFF/, ''))
    users = Object.values(doc.users ?? {})
      .filter((user) => user.status === 'active' && Number.isInteger(user.slot))
      .sort((a, b) => a.slot - b.slot)
    generatedAt = (await fsp.stat(usersFile)).mtime.toISOString()
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
    console.warn(`未找到 ${usersFile}，将生成空路由文件`)
  }

  const header = `# 由 scripts/routes.mjs 生成，请勿手工修改。
# 数据更新时间：${generatedAt}
# 用户数：${users.length}
# 将本文件 include 到平台 server 块中。
`
  const body = users.map(locationFor).join('\n')
  const content = `${header}\n${body}`

  if (checkOnly) {
    let current = ''
    try {
      current = await fsp.readFile(output, 'utf8')
    } catch {
      /* 文件不存在视为有差异 */
    }
    if (current !== content) {
      console.error(`路由文件与用户数据不一致：${output}`)
      process.exit(1)
    }
    console.log(`路由文件已是最新：${output}`)
    return
  }

  await fsp.mkdir(path.dirname(output), { recursive: true })
  await fsp.writeFile(output, content, 'utf8')
  console.log(`已生成 ${output}（${users.length} 个用户）`)
}

main().catch((err) => {
  console.error(`生成路由失败：${err.message}`)
  process.exit(1)
})
