/**
 * 门户对外提供的页面素材：登录页的背景视频等品牌资源。
 *
 * 与页面同源下发（政务内网没有外网 CDN）；只下发 FILES 中登记的文件，目录里的其他内容
 * （如 profile 模板）不可访问。素材地址带内容版本，文件随镜像更新后地址自动变化，可以长期缓存。
 */
import { createHash } from 'node:crypto'
import { createReadStream, promises as fsp } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ASSETS_DIR = fileURLToPath(new URL('../assets/', import.meta.url))
const PREFIX = '/assets/'

/** 登记可下发的素材及其 Content-Type。 */
const FILES = {
  'login_bg.mp4': 'video/mp4',
  'police-badge.png': 'image/png',
}

const versions = new Map()

/** 文件内容 SHA-256 的前 12 位；文件缺失或不可读时返回空串。 */
async function versionOf(name) {
  const cached = versions.get(name)
  if (cached !== undefined) return cached
  const digest = createHash('sha256')
  try {
    for await (const chunk of createReadStream(path.join(ASSETS_DIR, name))) digest.update(chunk)
  } catch {
    // 文件缺失或不可读：返回空版本，页面据此退回静态背景
    return ''
  }
  const version = digest.digest('hex').slice(0, 12)
  versions.set(name, version)
  return version
}

/**
 * 解析单区间 Range 头。
 * @returns `null` 表示按整文件响应；`{ error: 416 }` 表示无法满足；否则为起止字节（含）。
 */
function parseRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(header ?? '').trim())
  if (!match) return null
  let start
  let end = size - 1
  if (match[1] === '') {
    const suffix = Number(match[2])
    if (suffix === 0) return { error: 416 }
    start = Math.max(size - suffix, 0)
  } else {
    start = Number(match[1])
    if (match[2] !== '') end = Math.min(Number(match[2]), end)
    if (start >= size || start > end) return { error: 416 }
  }
  return start === 0 && end === size - 1 ? null : { start, end }
}

/** 带内容版本的素材地址；素材未登记或不可用时返回空串。 */
export async function assetUrl(name) {
  if (!Object.hasOwn(FILES, name)) return ''
  const version = await versionOf(name)
  return version ? `${PREFIX}${name}?v=${version}` : ''
}

/**
 * 处理 `/assets/<name>` 请求；地址带当前内容版本时允许长期缓存。
 * @param url - 已解析的请求 URL。
 * @param baseHeaders - 门户统一响应头的生成函数（安全响应头 + 默认不缓存）。
 * @returns 是否已写出响应；素材未登记或文件不存在时返回 false，由调用方给出 404 页面。
 */
export async function handleAsset(req, res, url, baseHeaders) {
  const name = url.pathname.slice(PREFIX.length)
  const type = Object.hasOwn(FILES, name) ? FILES[name] : ''
  if (!type) return false

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, baseHeaders({ Allow: 'GET, HEAD' }))
    res.end()
    return true
  }

  const file = path.join(ASSETS_DIR, name)
  const stat = await fsp.stat(file).catch(() => null)
  if (!stat?.isFile()) return false

  const version = await versionOf(name)
  const headers = { 'Accept-Ranges': 'bytes', 'Content-Type': type }
  if (url.searchParams.get('v') === version) headers['Cache-Control'] = 'public, max-age=31536000, immutable'

  const range = parseRange(req.headers.range, stat.size)
  if (range?.error) {
    res.writeHead(range.error, baseHeaders({ ...headers, 'Content-Range': `bytes */${stat.size}` }))
    res.end()
    return true
  }

  const start = range?.start ?? 0
  const end = range?.end ?? stat.size - 1
  if (range) headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`
  headers['Content-Length'] = String(end - start + 1)
  res.writeHead(range ? 206 : 200, baseHeaders(headers))
  if (req.method === 'HEAD') {
    res.end()
    return true
  }

  const stream = createReadStream(file, { start, end })
  // 客户端中途断开时关闭文件句柄，否则暂停的读流会让句柄一直挂着
  res.once('close', () => stream.destroy())
  stream.on('error', () => res.destroy())
  stream.pipe(res)
  return true
}
