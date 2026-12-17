/** Shared Chromium runtime: multi-session tab isolation, lifecycle, and real Chromium concurrency. */
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type RequestListener } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { selectRuntimeEvictionCandidate } from '../src/host/index.ts'
import { discoverExecutable } from '../src/host/launcher.ts'
import { SharedBrowserRuntime } from '../src/host/runtime.ts'
import { BrowserSession, type SessionOptions } from '../src/host/session.ts'

async function localSite(handler: RequestListener) {
  const server = createServer(handler)
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No test port')
  return { server, url: `http://127.0.0.1:${address.port}` }
}

function makeLog() {
  return { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}

function makeSession(runtime: SharedBrowserRuntime, executablePath: string, profileRoot: string): BrowserSession {
  const options: SessionOptions = {
    log: makeLog(),
    sink: {
      onFrame: vi.fn(),
      onViews: vi.fn(),
      onRequest: vi.fn(),
      onRequestDone: vi.fn(),
      onLease: vi.fn(),
      onError: vi.fn(),
    },
    executablePath,
    profileRoot,
    profileKind: 'ephemeral',
    headed: false,
    viewport: { width: 1024, height: 768 },
    quality: 60,
    startTimeoutMs: 20_000,
    humanIdleMs: 600_000,
    idleTimeoutMs: 0,
    initialUrl: 'about:blank',
    runtime,
  }
  return new BrowserSession(options)
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('selectRuntimeEvictionCandidate', () => {
  it('refuses to evict a runtime if any attached session is busy or human-controlled', () => {
    const result = selectRuntimeEvictionCandidate([
      {
        runtimeKey: 'busy-runtime',
        sessions: [
          { agentId: 'a', isBusy: false, allowsAgent: true, watchers: 0, lastActivity: 10 },
          { agentId: 'b', isBusy: true, allowsAgent: true, watchers: 0, lastActivity: 20 },
        ],
      },
      {
        runtimeKey: 'human-runtime',
        sessions: [
          { agentId: 'c', isBusy: false, allowsAgent: false, watchers: 1, lastActivity: 5 },
        ],
      },
    ], 'requester')
    expect(result).toBeUndefined()
  })

  it('prefers unwatched runtimes, then least recently active', () => {
    const result = selectRuntimeEvictionCandidate([
      {
        runtimeKey: 'watched-old',
        sessions: [{ agentId: 'a', isBusy: false, allowsAgent: true, watchers: 1, lastActivity: 10 }],
      },
      {
        runtimeKey: 'unwatched-newer',
        sessions: [
          { agentId: 'b', isBusy: false, allowsAgent: true, watchers: 0, lastActivity: 50 },
          { agentId: 'c', isBusy: false, allowsAgent: true, watchers: 0, lastActivity: 300 },
        ],
      },
      {
        runtimeKey: 'unwatched-older',
        sessions: [{ agentId: 'd', isBusy: false, allowsAgent: true, watchers: 0, lastActivity: 150 }],
      },
    ], 'requester')
    expect(result).toBe('unwatched-older')
  })
})

describe('SharedBrowserRuntime lifecycle', () => {
  it('stays alive until the last attached session detaches', async () => {
    const onClosed = vi.fn()
    const runtime = new SharedBrowserRuntime({
      log: makeLog(),
      executablePath: '/unused/chromium',
      profileRoot: '/unused/profile',
      profileKind: 'ephemeral',
      headed: false,
      viewport: { width: 800, height: 600 },
      startTimeoutMs: 1000,
      onClosed,
    })
    const a = makeSession(runtime, '/unused/chromium', '/unused/profile')
    const b = makeSession(runtime, '/unused/chromium', '/unused/profile')
    expect(runtime.ownerCount).toBe(2)

    await a.dispose('session a done')
    expect(runtime.ownerCount).toBe(1)
    expect(onClosed).not.toHaveBeenCalled()

    await b.dispose('session b done')
    expect(runtime.ownerCount).toBe(0)
    expect(onClosed).toHaveBeenCalledOnce()
  })
})

const chrome = discoverExecutable()
const chromiumArgs = process.getuid?.() === 0 ? ['--no-sandbox'] : []

describe('SharedBrowserRuntime real Chromium concurrency', () => {
  it.skipIf(!chrome)('runs two sessions concurrently in separate tabs of one Chromium process', async () => {
    const { server, url } = await localSite((req, res) => {
      res.setHeader('Content-Type', 'text/html; charset=utf-8')
      const label = req.url === '/b' ? 'Session-B' : 'Session-A'
      res.end(`<!doctype html><html><head><title>${label}</title></head><body>
        <h1>${label}</h1>
        <button id="btn" onclick="document.getElementById('out').textContent='${label}-clicked'">Go ${label}</button>
        <div id="out">initial-${label}</div>
      </body></html>`)
    })
    const profileRoot = await mkdtemp(join(tmpdir(), 'dsh-shared-browser-'))
    const onClosed = vi.fn()
    const runtime = new SharedBrowserRuntime({
      log: makeLog(),
      executablePath: chrome!,
      profileRoot,
      profileKind: 'ephemeral',
      headed: false,
      viewport: { width: 1024, height: 768 },
      startTimeoutMs: 20_000,
      chromiumArgs,
      onClosed,
    })
    const sessionA = makeSession(runtime, chrome!, profileRoot)
    const sessionB = makeSession(runtime, chrome!, profileRoot)
    try {
      // Both sessions concurrently claim & navigate in one Chromium process.
      await Promise.all([
        sessionA.withBusy(async () => {
          await sessionA.claimAgent()
          await sessionA.activeView!.navigate(`${url}/a`)
          await sessionA.activeView!.waitFor({ text: 'initial-Session-A' })
        }),
        sessionB.withBusy(async () => {
          await sessionB.claimAgent()
          await sessionB.activeView!.navigate(`${url}/b`)
          await sessionB.activeView!.waitFor({ text: 'initial-Session-B' })
        }),
      ])

      const pid = runtime.pid
      expect(pid).toBeTypeOf('number')
      expect(runtime.ownerCount).toBe(2)
      expect(sessionA.activeView!.targetId).not.toBe(sessionB.activeView!.targetId)

      // Independent human takeover on A does not block B.
      await sessionA.claimHuman()
      expect(sessionA.allowsAgent).toBe(false)
      expect(sessionB.allowsAgent).toBe(true)

      // Snapshot, find, click, readText, and PNG screenshot on both tabs concurrently.
      const [snapA, snapB, foundA, foundB] = await Promise.all([
        sessionA.activeView!.snapshot(),
        sessionB.activeView!.snapshot(),
        sessionA.activeView!.find({ role: 'button', name: 'Go Session-A' }),
        sessionB.activeView!.find({ role: 'button', name: 'Go Session-B' }),
      ])
      expect(snapA.title).toBe('Session-A')
      expect(snapB.title).toBe('Session-B')
      expect(foundA.matches).toHaveLength(1)
      expect(foundB.matches).toHaveLength(1)

      const refA = foundA.matches[0]!.ref
      const refB = foundB.matches[0]!.ref
      await Promise.all([
        sessionA.activeView!.clickRef(refA),
        sessionB.activeView!.clickRef(refB),
      ])

      const [textA, textB, pngA, pngB] = await Promise.all([
        sessionA.activeView!.readText(1000),
        sessionB.activeView!.readText(1000),
        sessionA.activeView!.screenshot(),
        sessionB.activeView!.screenshot(),
      ])
      expect(textA.text).toContain('Session-A-clicked')
      expect(textA.text).not.toContain('Session-B')
      expect(textB.text).toContain('Session-B-clicked')
      expect(textB.text).not.toContain('Session-A')
      expect(pngA.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
      expect(pngB.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')

      // A page-opened popup from B is mirrored only in B, never leaking into A.
      await sessionB.activeView!.evaluateForTest(`void window.open(${JSON.stringify(`${url}/b`)}, '_blank')`)
      await vi.waitFor(() => { expect(sessionB.snapshot().views).toHaveLength(2) }, { timeout: 5000 })
      expect(sessionA.snapshot().views).toHaveLength(1)

      // Disposing A closes only A's tab; B stays alive on the same Chromium PID.
      await sessionA.dispose('session A closed')
      expect(runtime.ownerCount).toBe(1)
      expect(runtime.connected).toBe(true)
      expect(runtime.pid).toBe(pid)
      expect(onClosed).not.toHaveBeenCalled()

      const textBAfter = await sessionB.activeView!.readText(1000)
      expect(textBAfter.text).toContain('Session-B')

      // Disposing B (last session) shuts down Chromium cleanly.
      await sessionB.dispose('session B closed')
      expect(runtime.ownerCount).toBe(0)
      expect(runtime.connected).toBe(false)
      expect(onClosed).toHaveBeenCalledOnce()
    } finally {
      await sessionA.dispose('cleanup').catch(() => {})
      await sessionB.dispose('cleanup').catch(() => {})
      await runtime.dispose('cleanup').catch(() => {})
      server.close()
      await rm(profileRoot, { recursive: true, force: true })
    }
  }, 45_000)
})
