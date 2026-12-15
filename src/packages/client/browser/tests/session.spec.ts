/** Human-request notification and cancellation semantics, without starting Chromium. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BrowserSession, type SessionOptions, type SessionSink } from '../src/host/session.ts'

function fixture() {
  const sink: SessionSink = {
    onFrame: vi.fn(),
    onViews: vi.fn(),
    onRequest: vi.fn(),
    onRequestDone: vi.fn(),
    onLease: vi.fn(),
    onError: vi.fn(),
  }
  const disposed = vi.fn()
  const options: SessionOptions = {
    log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    sink,
    executablePath: '/unused/chromium',
    profileRoot: '/unused/profile',
    profileKind: 'ephemeral',
    headed: false,
    viewport: { width: 1280, height: 800 },
    quality: 62,
    startTimeoutMs: 20_000,
    humanIdleMs: 600_000,
    idleTimeoutMs: 0,
    initialUrl: 'about:blank',
  }
  return { session: new BrowserSession(options, disposed), sink, disposed }
}

async function waitForRequest(session: BrowserSession): Promise<void> {
  await vi.waitFor(() => { expect(session.pendingRequest?.reason).toBe('Sign in to continue') })
}

describe('BrowserSession human requests', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('publishes the request and resolves it when the human hands back', async () => {
    vi.spyOn(BrowserSession.prototype, 'ensureStarted').mockResolvedValue()
    const { session, sink, disposed } = fixture()
    const pending = session.requestHuman('Sign in to continue', 600, new AbortController().signal)
    await waitForRequest(session)

    expect(sink.onRequest).toHaveBeenCalledWith(session, expect.objectContaining({ reason: 'Sign in to continue' }))
    expect(session.finishHumanRequest('released')).toBe(true)
    await expect(pending).resolves.toBe('released')
    expect(sink.onRequestDone).toHaveBeenCalledWith(session, 'released')
    expect(session.lease.state).toBe('agent')

    await session.dispose('test complete')
    expect(disposed).toHaveBeenCalledOnce()
  })

  it('keeps the human lease when the Agent request is cancelled', async () => {
    vi.spyOn(BrowserSession.prototype, 'ensureStarted').mockResolvedValue()
    const { session, sink } = fixture()
    const abort = new AbortController()
    const pending = session.requestHuman('Sign in to continue', 600, abort.signal)
    await waitForRequest(session)

    abort.abort()
    await expect(pending).resolves.toBe('cancelled')
    expect(session.lease.state).toBe('human')
    expect(session.allowsHuman).toBe(true)
    expect(sink.onRequestDone).toHaveBeenCalledWith(session, 'cancelled')
    await session.dispose('test complete')
  })

  it('returns a timed-out request to the Agent', async () => {
    vi.spyOn(BrowserSession.prototype, 'ensureStarted').mockResolvedValue()
    const { session, sink } = fixture()
    const outcome = await session.requestHuman('Sign in to continue', 0, new AbortController().signal)

    expect(outcome).toBe('timeout')
    expect(session.lease.state).toBe('agent')
    expect(sink.onRequestDone).toHaveBeenCalledWith(session, 'timeout')
    await session.dispose('test complete')
  })

  it('does not let an Agent claim displace a newer human takeover', async () => {
    vi.spyOn(BrowserSession.prototype, 'ensureStarted').mockResolvedValue()
    const { session } = fixture()
    await session.claimHuman()

    await expect(session.claimAgent()).rejects.toThrow('a human is controlling the browser')
    expect(session.lease.state).toBe('human')
    expect(session.allowsHuman).toBe(true)
    await session.dispose('test complete')
  })
})

describe('browser styles', () => {
  it('uses semantic theme tokens instead of the upstream hard-coded theme', () => {
    const source = readFileSync(fileURLToPath(new URL('../src/client/body.css', import.meta.url)), 'utf8')
    expect(source).toContain('var(--dsw-alias-bg-base)')
    expect(source).toContain('var(--dsw-alias-label-primary)')
    expect(source).not.toContain('--dsh-surface')
  })
})
