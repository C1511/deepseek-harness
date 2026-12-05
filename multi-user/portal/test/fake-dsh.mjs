/**
 * 联调用的假 DSH 实例：打印与真实 DSH 相同格式的启动行，并提供 token 换 Cookie 的最小行为。
 * 仅用于本地测试 portal，不进入生产镜像。
 */
import http from 'node:http'
import { randomBytes } from 'node:crypto'

const port = Number(process.env.FAKE_DSH_PORT ?? 31101)
const host = '127.0.0.1'
const token = randomBytes(24).toString('base64url')
const delayMs = Number(process.env.FAKE_DSH_DELAY_MS ?? 300)
const cookieName = 'dsh-auth-test'

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://fake.invalid')
  const cookieHeader = String(req.headers.cookie ?? '')

  if (req.method === 'GET' && url.pathname === '/' && url.searchParams.get('token') === token) {
    res.writeHead(303, {
      Location: './',
      'Cache-Control': 'no-store',
      'Set-Cookie': `${cookieName}=${randomBytes(16).toString('hex')}; Max-Age=3600; Path=/; HttpOnly; SameSite=Strict`,
    })
    res.end()
    return
  }

  if (cookieHeader.split(';').some((part) => part.trim().startsWith(`${cookieName}=`))) {
    if (url.pathname === '/' || url.pathname === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end('<!doctype html><title>fake dsh</title><h1>fake dsh</h1>')
      return
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end('{"ok":true}')
    return
  }

  res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' })
  res.end('unauthorized')
})

server.listen(port, host, () => {
  setTimeout(() => {
    process.stdout.write(`dsh web: http://${host}:${port}/?token=${token}\n`)
  }, delayMs)
})

// 父进程退出时 stdin 管道关闭，自动退出，避免 Windows 下留下孤儿进程占用端口。
process.stdin.resume()
process.stdin.on('end', () => process.exit(0))
process.stdin.on('close', () => process.exit(0))

process.on('SIGTERM', () => server.close(() => process.exit(0)))
process.on('SIGINT', () => server.close(() => process.exit(0)))
