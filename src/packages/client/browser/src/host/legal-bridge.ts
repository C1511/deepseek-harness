/** Per-Host SSE workers and single-delivery requests. */
import { randomUUID } from 'node:crypto'
import type { ClientFetchReply, ClientFetchTask } from '../shared/legal-bridge.ts'
import { isAllowedAddress } from '../shared/protocol.ts'

function failure(errorCode: string, errorMessage: string): ClientFetchReply {
  return { ok: false, errorCode, errorMessage }
}

function parseTask(input: unknown): ClientFetchTask | undefined {
  if (!input || typeof input !== 'object') return
  const task = input as Record<string, unknown>
  const { url, method = 'GET', headers = {}, body, executionMode = 'EXTENSION_FETCH', tabUrlPattern } = task
  if (typeof url !== 'string' || !isAllowedAddress(url) ||
    (method !== 'GET' && method !== 'POST') ||
    (executionMode !== 'EXTENSION_FETCH' && executionMode !== 'TAB_MAIN_WORLD') ||
    (tabUrlPattern !== undefined && typeof tabUrlPattern !== 'string') ||
    (body !== undefined && typeof body !== 'string') ||
    !headers || typeof headers !== 'object' || Array.isArray(headers) ||
    Object.values(headers).some(value => typeof value !== 'string')) return
  const timeoutMs = typeof task.timeoutMs === 'number' ? Math.min(120_000, Math.max(1, task.timeoutMs)) : 30_000
  return {
    id: randomUUID(), url, method, headers: headers as Record<string, string>, executionMode, timeoutMs,
    ...(body === undefined ? {} : { body }), ...(tabUrlPattern ? { tabUrlPattern } : {}),
  }
}

interface Worker {
  send: (data: string) => void
  close: () => void
}

/** Owns authenticated streams, pending replies and their cancellation. */
export class LegalBridge {
  private workers = new Set<Worker>()
  private pending = new Map<string, { worker: Worker; finish: (result: ClientFetchReply) => void }>()
  private version: string | null = null
  private lastSeenAt: number | null = null

  /** Close streams and settle pending tasks on plugin disposal. */
  dispose(): void {
    for (const worker of this.workers) worker.close()
  }

  /** Dispatch once to avoid duplicate POSTs across tabs.
   * @param input - Untrusted HTTP or tool arguments.
   * @param signal - Calling operation lifetime.
   * @returns Worker reply or structured failure.
   */
  async dispatch(input: unknown, signal: AbortSignal): Promise<ClientFetchReply> {
    const task = parseTask(input)
    if (!task) return failure('INVALID_TASK', 'Expected an HTTP(S) GET or POST and string headers.')
    const worker = this.workers.values().next().value
    if (!worker) return failure('EXTENSION_NOT_CONNECTED', 'Install the Legal Report extension from report settings and open the workbench.')
    if (this.pending.size >= 32) return failure('BRIDGE_BUSY', 'Too many pending requests.')
    return new Promise((resolve) => {
      const finish = (result: ClientFetchReply) => {
        clearTimeout(timer)
        signal.removeEventListener('abort', abort)
        this.pending.delete(task.id)
        resolve(result)
      }
      const abort = () => { finish(failure('CANCELLED', 'Request cancelled.')) }
      const timer = setTimeout(() => { finish(failure('TIMEOUT', 'Browser request timed out.')) }, task.timeoutMs)
      if (signal.aborted) {
        abort()
        return
      }
      signal.addEventListener('abort', abort, { once: true })
      this.pending.set(task.id, { worker, finish })
      worker.send(`data: ${JSON.stringify(task)}\n\n`)
    })
  }

  private connect(signal: AbortSignal) {
    const encoder = new TextEncoder()
    let cancel: () => void
    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => {
        const worker: Worker = {
          send: (text) => { controller.enqueue(encoder.encode(text)) },
          close: () => { cancel(); controller.close() },
        }
        const timer = setInterval(() => { worker.send(': ping\n\n') }, 15_000)
        cancel = () => {
          clearInterval(timer)
          signal.removeEventListener('abort', worker.close)
          this.workers.delete(worker)
          for (const item of this.pending.values()) {
            if (item.worker === worker) item.finish(failure('DISCONNECTED', 'Browser disconnected during request.'))
          }
        }
        if (signal.aborted) {
          worker.close()
          return
        }
        this.workers.add(worker)
        signal.addEventListener('abort', worker.close, { once: true })
        this.lastSeenAt = Date.now()
        worker.send(': connected\n\n')
      },
      cancel: () => { cancel() },
    })
    return new Response(stream, { headers: {
      'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no',
    } })
  }

  /** Serve the bridge route.
   * @param request - Authenticated Connection request.
   * @param chromiumAvailable - Whether the Host found Chromium.
   * @returns Status, stream or task result.
   */
  async fetch(request: Request, chromiumAvailable: boolean): Promise<Response> {
    if (request.method === 'GET') {
      if (new URL(request.url).searchParams.get('mode') !== 'status') return this.connect(request.signal)
      return Response.json({
        connected: this.workers.size > 0, clientCount: this.workers.size, extensionVersion: this.version,
        lastSeenAt: this.lastSeenAt, chromiumAvailable,
      }, { headers: { 'Cache-Control': 'no-store' } })
    }
    const data = await request.json().catch(() => null) as Record<string, unknown> | null
    if (data?.action === 'dispatch') return Response.json(await this.dispatch(data.task, request.signal))
    if (data?.action === 'heartbeat' && typeof data.extensionVersion === 'string') {
      this.version = data.extensionVersion.slice(0, 64)
    } else if (data?.action === 'reply' && typeof data.id === 'string' && typeof data.ok === 'boolean') {
      const item = this.pending.get(data.id)
      if (!item) return Response.json({ ok: false }, { status: 404 })
      const reply: ClientFetchReply = { ok: data.ok }
      for (const key of ['bodyText', 'contentType', 'statusText', 'errorCode', 'errorMessage'] as const) {
        if (typeof data[key] === 'string') reply[key] = data[key]
      }
      if (typeof data.status === 'number') reply.status = data.status
      if (Array.isArray(data.extractedRows) && data.extractedRows.every(row => Array.isArray(row) && row.every(cell => typeof cell === 'string'))) {
        reply.extractedRows = data.extractedRows
      }
      item.finish(reply)
    } else return Response.json({ ok: false }, { status: 400 })
    this.lastSeenAt = Date.now()
    return Response.json({ ok: true })
  }
}
