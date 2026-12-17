/** Legal report transport, extension and real Chromium regression tests. */
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type RequestListener } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Script } from 'node:vm'
import { crc32 } from 'node:zlib'
import { expect, it, vi } from 'vitest'
import { LegalBridge } from '../src/host/legal-bridge.ts'
import { extensionZip } from '../src/host/legal-extension.ts'
import { extensionInstallGuidePdf } from '../src/host/legal-install-guide-pdf.ts'
import { allowStaticResource, renderStatic } from '../src/host/legal-render.ts'
import { collectPage } from '../src/host/legal-collect.ts'
import { discoverExecutable } from '../src/host/launcher.ts'
import { BrowserSession } from '../src/host/session.ts'

it.each([2, 3])('extracts all four stored files from manifest v%i', (version) => {
  const zip = extensionZip(version === 2)
  const end = zip.length - 22
  expect(zip.readUInt32LE(end)).toBe(0x06054b50)
  expect(zip.readUInt16LE(end + 10)).toBe(4)
  let pos = zip.readUInt32LE(end + 16)
  expect(pos + zip.readUInt32LE(end + 12)).toBe(end)
  const files = new Map<string, string>()
  for (let i = 0; i < 4; ++i) {
    expect(zip.readUInt32LE(pos)).toBe(0x02014b50)
    const offset = zip.readUInt32LE(pos + 42)
    expect(zip.readUInt32LE(offset)).toBe(0x04034b50)
    expect(zip.readUInt16LE(offset + 8)).toBe(0)
    const n = zip.readUInt16LE(pos + 28)
    const name = zip.toString('utf8', pos + 46, pos + 46 + n)
    expect(zip.toString('utf8', offset + 30, offset + 30 + n)).toBe(name)
    const start = offset + 30 + n
    const data = zip.subarray(start, start + zip.readUInt32LE(pos + 24))
    expect(data.length).toBe(zip.readUInt32LE(offset + 18))
    expect(crc32(data)).toBe(zip.readUInt32LE(pos + 16))
    expect(crc32(data)).toBe(zip.readUInt32LE(offset + 14))
    files.set(name, data.toString())
    pos += 46 + n
  }
  expect(pos).toBe(end)
  const manifest = JSON.parse(files.get('manifest.json')!) as { manifest_version: number; host_permissions?: string[]; permissions: string[] }
  expect(manifest.manifest_version).toBe(version)
  expect(manifest.host_permissions ?? manifest.permissions).toContain('http://*/*')
  expect(files.get('README.txt')).toContain('U 盾')
  expect(files.get('content.js')).toContain("new URL('api/legal-report/client-bridge', document.baseURI)")
  for (const name of ['content.js', 'background.js']) expect(() => new Script(files.get(name)!)).not.toThrow()
})

it('serves a valid multi-page PDF installation manual for non-technical users', () => {
  const pdf = extensionInstallGuidePdf()
  expect(pdf.subarray(0, 5).toString('ascii')).toBe('%PDF-')
  expect(pdf.subarray(pdf.length - 16).toString('ascii')).toContain('%%EOF')
  const pageCount = (pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) ?? []).length
  expect(pageCount).toBe(6)
  expect(extensionInstallGuidePdf()).toBe(pdf)
})

it('dispatches over SSE, authenticates replies by task id and cancels outstanding tasks', async () => {
  const bridge = new LegalBridge()
  const endpoint = 'https://host/api/legal-report/client-bridge'
  const poll = async (): Promise<unknown> => (await bridge.fetch(new Request(endpoint + '?mode=status'), true)).json()
  const post = (data: object) => bridge.fetch(new Request(endpoint, { method: 'POST', body: JSON.stringify(data) }), true)
  const task = { url: 'https://local/query', method: 'POST', body: 'date=2026' }
  const request = { action: 'dispatch', task }
  expect(await (await post(request)).json()).toMatchObject({ errorCode: 'EXTENSION_NOT_CONNECTED' })
  const abort = new AbortController()
  const stream = await bridge.fetch(new Request(endpoint, { signal: abort.signal }), true)
  try {
    expect(stream.headers.get('X-Accel-Buffering')).toBe('no')
    const reader = stream.body!.getReader()
    const read = async () => new TextDecoder().decode((await reader.read()).value)
    expect(await read()).toBe(': connected\n\n')
    await post({ action: 'heartbeat', extensionVersion: '1.2' })
    expect(await poll()).toMatchObject({ connected: true, clientCount: 1, extensionVersion: '1.2', chromiumAvailable: true })
    const pending = post(request)
    const message = JSON.parse((await read()).slice(6)) as { id: string }
    expect(message).toMatchObject({ ...task, timeoutMs: 30_000 })
    const reply = { action: 'reply', id: message.id, ok: true, status: 200, bodyText: '{"total":128}' }
    expect((await post(reply)).ok).toBe(true)
    expect(await (await pending).json()).toEqual({ ok: true, status: 200, bodyText: reply.bodyText })
    expect((await post(reply)).status).toBe(404)
    expect(await bridge.dispatch({ ...task, timeoutMs: 1 }, abort.signal)).toMatchObject({ errorCode: 'TIMEOUT' })
    const lifetime = new AbortController()
    const cancelled = bridge.dispatch(task, lifetime.signal)
    lifetime.abort()
    expect(await cancelled).toMatchObject({ errorCode: 'CANCELLED' })
    const disconnected = bridge.dispatch(task, lifetimeSignal())
    abort.abort()
    expect(await disconnected).toMatchObject({ errorCode: 'DISCONNECTED' })
    expect(await poll()).toMatchObject({ connected: false, clientCount: 0 })
  } finally { bridge.dispose() }
})

function lifetimeSignal() {
  return new AbortController().signal
}

it('allows only inline static resources and degrades explicitly without a browser', async () => {
  for (const url of ['http://127.0.0.1', 'https://host', 'file:///etc/passwd', 'ftp://host', 'javascript:void(0)']) {
    expect(allowStaticResource(url)).toBe(false)
  }
  expect(allowStaticResource('data:image/png;base64,AA')).toBe(true)
  expect(allowStaticResource('about:blank')).toBe(true)
  expect(await renderStatic(undefined, [], { html: '' }, lifetimeSignal())).toEqual({
    ok: false, renderer: 'unavailable', reason: 'no_chromium',
  })
})

async function localSite(handler: RequestListener) {
  const server = createServer(handler)
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No test port')
  return { server, url: `http://127.0.0.1:${address.port}` }
}

const chrome = discoverExecutable()
const args = process.getuid?.() === 0 ? ['--no-sandbox'] : []
const assertPng = (data: string) => {
  const png = Buffer.from(data.split(',')[1]!, 'base64')
  expect(png.toString('hex', 0, 8)).toBe('89504e470d0a1a0a')
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1440, 900])
}

it.skipIf(!chrome)('measures static HTML while blocking scripts, navigation and external images', async () => {
  let requests = 0
  const { server, url } = await localSite((_req, res) => { ++requests; res.end() })
  try {
    const html = `<meta http-equiv="refresh" content="0;url=${url}"><img src="${url}">
      <script>fetch('${url}')</script><iframe src="${url}"></iframe>
      <b style="position:absolute;left:38px;top:47px;width:61px;height:25px" data-metric-key="alarm">128</b>`
    const result = await renderStatic(chrome, args, { html }, lifetimeSignal())
    if (!result.ok) throw new Error(result.reason)
    expect(result.bboxes.alarm).toEqual({ x: 38, y: 47, w: 61, h: 25 })
    assertPng(result.dataUrl)
    expect(requests).toBe(0)
  } finally { server.close() }
}, 45_000)

it.skipIf(!chrome)('yields a real login tab and resumes capture with API response and visible DOM metrics', async () => {
  const { server, url } = await localSite((req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    if (req.url === '/auth') return res.end('<input type=password>')
    if (req.url === '/metrics') return res.end('{"alarm":127}')
    res.end('<span>接报警情</span><b>127</b><script>fetch("/metrics").then(r=>r.text()).then(()=>document.body.id="ready")</script>')
  })
  const profileRoot = await mkdtemp(join(tmpdir(), 'legal-test-'))
  const session = new BrowserSession({
    log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    sink: { onFrame: vi.fn(), onViews: vi.fn(), onRequest: vi.fn(), onRequestDone: vi.fn(), onLease: vi.fn(), onError: vi.fn() },
    executablePath: chrome!, chromiumArgs: args, profileRoot, profileKind: 'ephemeral', headed: false,
    viewport: { width: 1280, height: 800 }, quality: 62, startTimeoutMs: 20_000, humanIdleMs: 600_000,
    idleTimeoutMs: 0, initialUrl: 'about:blank',
  }, vi.fn())
  try {
    const input = { targetUrl: url + '/auth', statDate: '2026-12-01', waitDelayMs: 100 }
    expect(await collectPage(session, input, lifetimeSignal())).toMatchObject({ status: 'WAITING_LOGIN' })
    expect(session.allowsHuman).toBe(true)
    const page = await collectPage(session, { ...input, targetUrl: url + '/{date}', releaseHumanFirst: true,
      interceptApi: '/metrics', waitSelector: '#ready', metricLabels: ['接报警情'] }, lifetimeSignal())
    expect(page).toMatchObject({ status: 'SUCCESS', currentUrl: url + '/' + input.statDate, rawApiData: { alarm: 127 },
      metrics: [{ label: '接报警情', value: '127' }] })
    if (page.status !== 'SUCCESS') throw new Error('Expected a captured page')
    expect(page.metrics[0]?.bbox.w).toBeGreaterThan(0)
    assertPng(page.screenshotDataUrl)
  } finally {
    server.close()
    await session.dispose('finished')
    await rm(profileRoot, { recursive: true, force: true, maxRetries: 4 })
  }
}, 45_000)
