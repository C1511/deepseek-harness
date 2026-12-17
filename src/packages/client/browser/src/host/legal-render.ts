/** Disposable, offline Chromium renderer for untrusted static evidence templates. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connectCdp } from './cdp.ts'
import { launchBrowser } from './launcher.ts'
import type { MetricBoxes } from '../shared/legal-bridge.ts'

/** Only inline resources and the blank document may load.
 * @param url - Paused CDP request URL.
 * @returns Whether the request may continue.
 */
export function allowStaticResource(url: string): boolean {
  return url === 'about:blank' || /^data:/i.test(url)
}

const policy = '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; font-src data:; base-uri \'none\'; form-action \'none\'"><style>*{animation:none!important;transition:none!important}</style>'

type RenderResult =
  | { ok: false; renderer: 'unavailable'; reason: 'no_chromium' }
  | { ok: true; renderer: 'chromium'; width: number; height: number; dataUrl: string; bboxes: MetricBoxes }

/** Render a single document without profile state, active scripts or external resources.
 * @param executablePath - Discovered Host Chromium.
 * @param args - Deployment Chromium switches.
 * @param input - Static HTML and optional viewport in CSS pixels.
 * @param signal - Request lifetime.
 * @returns PNG and DOM coordinates or an explicit unavailable result.
 */
export async function renderStatic(executablePath: string | undefined, args: string[] | undefined,
  input: { html: string; width?: number; height?: number }, signal: AbortSignal): Promise<RenderResult> {
  if (!executablePath) return { ok: false, renderer: 'unavailable', reason: 'no_chromium' } as const
  const { html, width = 1440, height = 900 } = input
  if (typeof html !== 'string' || html.length > 4_000_000 ||
    ![width, height].every(n => Number.isInteger(n) && n >= 1 && n <= 4096)) throw new Error('Invalid static document or viewport')
  signal.throwIfAborted()
  const profileDir = await mkdtemp(join(tmpdir(), 'dsh-static-'))
  try {
    const browser = await launchBrowser({
      executablePath, profileDir, headed: false, viewport: { width, height }, startTimeoutMs: 20_000,
      args: [...(args ?? []), '--disable-background-networking', '--disable-extensions', '--no-proxy-server',
        '--host-resolver-rules=MAP * ~NOTFOUND', '--disable-dev-shm-usage'],
    })
    try {
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(20_000)])
      deadline.throwIfAborted()
      const { connection } = await connectCdp(browser.webSocketDebuggerUrl, deadline)
      const close = () => { connection.close() }
      deadline.addEventListener('abort', close, { once: true })
      try {
        const { targetId } = await connection.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' })
        const { sessionId } = await connection.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true })
        const send = <T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}) =>
          connection.send<T>(method, params, sessionId)
        connection.onEvent((event) => {
          if (event.sessionId !== sessionId || event.method !== 'Fetch.requestPaused') return
          const requestId = event.params?.requestId
          const request = event.params?.request as { url?: string } | undefined
          const operation = allowStaticResource(request?.url ?? '')
            ? send('Fetch.continueRequest', { requestId })
            : send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' })
          void operation.catch(close)
        })
        await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
        await send('Network.enable')
        await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 })
        await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
        const { frameId } = await send<{ frameId: string }>('Page.navigate', { url: 'about:blank' })
        // Parse inertly first. In particular meta refresh and link hints must never initiate navigation.
        const safe = await send<{ result: { value: string } }>('Runtime.evaluate', {
          expression: `(() => {
            const t = document.createElement("template")
            t.innerHTML = ${JSON.stringify(html)}
            t.content.querySelectorAll("meta,link,base,iframe,frame,object,embed,script,portal").forEach(el => el.remove())
            return t.innerHTML
          })()`, returnByValue: true,
        })
        if (typeof safe.result.value !== 'string') throw new Error('Invalid document')
        await send('Page.setDocumentContent', { frameId, html: policy + safe.result.value })
        const boxes = await send<{ result: { value?: MetricBoxes } }>('Runtime.evaluate', {
          expression: `(async () => {
            await document.fonts.ready
            await Promise.all(Array.from(document.images, image => image.decode().catch(() => {})))
            return Object.fromEntries(Array.from(document.querySelectorAll('[data-metric-key]'), el => {
              const {x,y,width,height} = el.getBoundingClientRect()
              return [el.dataset.metricKey, {x:Math.round(x), y:Math.round(y), w:Math.round(width), h:Math.round(height)}]
            }))
          })()`, awaitPromise: true, returnByValue: true,
        })
        if (!boxes.result.value) throw new Error('Unable to measure document')
        const { data } = await send<{ data: string }>('Page.captureScreenshot', { format: 'png' })
        return { ok: true, renderer: 'chromium', width, height, dataUrl: `data:image/png;base64,${data}`, bboxes: boxes.result.value } as const
      } finally {
        deadline.removeEventListener('abort', close)
        close()
      }
    } finally { await browser.close() }
  } finally { await rm(profileDir, { recursive: true, force: true, maxRetries: 5 }) }
}
