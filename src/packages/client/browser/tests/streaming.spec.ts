/** Screencast ACK recovery and active-view streaming lifecycle. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CdpConnection, type CdpTransport } from '../src/host/cdp.ts'
import { BrowserView, SCREENCAST_ACK_TIMEOUT_MS, type ViewSink } from '../src/host/view.ts'
import { BrowserSession, type SessionOptions } from '../src/host/session.ts'

interface Call {
  readonly method: string
  readonly params: Record<string, unknown>
  readonly sessionId: string | undefined
}

class FakeConnection extends CdpConnection {
  readonly calls: Call[] = []
  private target = 0

  constructor(private readonly handlers: { message?: (data: Buffer | string) => void }) {
    const transport: CdpTransport = {
      send: () => {},
      close: () => {},
      on: (event, handler) => {
        if (event === 'error') return
        if (event === 'close') return
        handlers.message = handler as (data: Buffer | string) => void
      },
    }
    super(transport)
  }

  override async send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> {
    this.calls.push({ method, params, sessionId })
    if (method === 'Target.createTarget') {
      this.target++
      return { targetId: `target-${this.target}` } as T
    }
    if (method === 'Target.attachToTarget') return { sessionId: `view-${this.target}` } as T
    return {} as T
  }

  emit(method: string, sessionId: string, params: Record<string, unknown>): void {
    this.handlers.message?.(JSON.stringify({ method, sessionId, params }))
  }
}

function viewFixture() {
  const connection = new FakeConnection({})
  const sink: ViewSink = {
    onFrame: vi.fn(),
    onNavigation: vi.fn(),
    onCursor: vi.fn(),
    onClosed: vi.fn(),
    onError: vi.fn(),
  }
  const view = new BrowserView({
    connection,
    targetId: 'target-1',
    sessionId: 'view-1',
    sink,
    log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    quality: 60,
    viewport: { width: 800, height: 600 },
  })
  return { connection, sink, view }
}

function sessionFixture() {
  const connection = new FakeConnection({})
  const options: SessionOptions = {
    log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    sink: {
      onFrame: vi.fn(), onViews: vi.fn(), onRequest: vi.fn(), onRequestDone: vi.fn(), onLease: vi.fn(), onError: vi.fn(),
    },
    executablePath: '/unused/chromium',
    profileRoot: '/unused/profile',
    profileKind: 'ephemeral',
    headed: false,
    viewport: { width: 800, height: 600 },
    quality: 60,
    startTimeoutMs: 1000,
    humanIdleMs: 0,
    idleTimeoutMs: 0,
    initialUrl: 'about:blank',
  }
  const session = new BrowserSession(options)
  Object.assign(session, { connection })
  return { connection, session }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('BrowserView screencast recovery', () => {
  it('acknowledges a stale pending frame when a viewer reattaches', async () => {
    const { connection, sink, view } = viewFixture()
    await view.start('about:blank')
    await view.startStreaming()
    connection.emit('Page.screencastFrame', 'view-1', {
      data: Buffer.from('first').toString('base64'), sessionId: 7, metadata: { deviceWidth: 800, deviceHeight: 600 },
    })
    expect(sink.onFrame).toHaveBeenCalledOnce()

    await view.startStreaming()
    expect(connection.calls).toContainEqual({ method: 'Page.screencastFrameAck', params: { sessionId: 7 }, sessionId: 'view-1' })
    expect(view.stats().acked).toBe(1)
    await view.close()
  })

  it('clears pending frame state when streaming stops', async () => {
    const { connection, view } = viewFixture()
    await view.start('about:blank')
    await view.startStreaming()
    connection.emit('Page.screencastFrame', 'view-1', { data: Buffer.from('first').toString('base64'), sessionId: 8 })
    await view.stopStreaming()

    expect(view.ackFrame(8)).toBe(false)
    await view.startStreaming()
    connection.emit('Page.screencastFrame', 'view-1', { data: Buffer.from('second').toString('base64'), sessionId: 9 })
    expect(view.ackFrame(9)).toBe(true)
    await view.close()
  })

  it('acks an abandoned frame after the watchdog deadline', async () => {
    vi.useFakeTimers()
    const { connection, view } = viewFixture()
    await view.start('about:blank')
    await view.startStreaming()
    connection.emit('Page.screencastFrame', 'view-1', { data: Buffer.from('stalled').toString('base64'), sessionId: 11 })

    await vi.advanceTimersByTimeAsync(SCREENCAST_ACK_TIMEOUT_MS)
    expect(connection.calls).toContainEqual({ method: 'Page.screencastFrameAck', params: { sessionId: 11 }, sessionId: 'view-1' })
    expect(view.stats().acked).toBe(1)
    await view.close()
  })

  it('restarts the screencast after a top-level document navigation', async () => {
    const { connection, view } = viewFixture()
    await view.start('about:blank')
    await view.startStreaming()

    connection.emit('Page.frameNavigated', 'view-1', { frame: { url: 'https://www.baidu.com/' } })
    await vi.waitFor(() => {
      expect(connection.calls.filter(call => call.method === 'Page.stopScreencast')).toHaveLength(1)
      expect(connection.calls.filter(call => call.method === 'Page.startScreencast')).toHaveLength(2)
    })
    expect(view.streaming).toBe(true)
    await view.close()
  })

  it('does not resurrect a stream stopped before a queued navigation restart', async () => {
    const { connection, view } = viewFixture()
    await view.start('about:blank')
    await view.startStreaming()
    connection.emit('Page.frameNavigated', 'view-1', { frame: { url: 'https://www.bing.com/' } })
    await view.stopStreaming()

    await new Promise(resolve => setTimeout(resolve, 20))
    expect(connection.calls.filter(call => call.method === 'Page.startScreencast')).toHaveLength(1)
    expect(view.streaming).toBe(false)
    await view.close()
  })
})

describe('BrowserSession active-view streaming', () => {
  it('moves the screencast to created, selected, and fallback views', async () => {
    vi.spyOn(BrowserSession.prototype, 'ensureStarted').mockResolvedValue()
    const { session } = sessionFixture()
    await session.attachViewer()
    const first = session.activeView
    expect(first?.streaming).toBe(true)

    const second = await session.createView('about:blank')
    expect(first?.streaming).toBe(false)
    expect(second.streaming).toBe(true)
    expect(session.activeView).toBe(second)

    await session.selectView(first!.sessionId)
    expect(second.streaming).toBe(false)
    expect(first?.streaming).toBe(true)

    expect(session.watchers).toBe(1)
    const restart = vi.spyOn(second, 'startStreaming')
    await session.closeView(first!.sessionId)
    expect(session.activeView).toBe(second)
    expect(session.snapshot().views).toHaveLength(1)
    expect(session.watchers).toBe(1)
    expect(restart).toHaveBeenCalledOnce()
    expect(second.streaming).toBe(true)

    await session.closeView(second.sessionId)
    expect(session.activeView).toBeUndefined()
    const third = await session.createView('about:blank')
    expect(third.streaming).toBe(true)
    await session.dispose('test complete')
  })

  it('rolls back the viewer count after an attach failure', async () => {
    vi.spyOn(BrowserSession.prototype, 'ensureStarted').mockResolvedValue()
    const start = vi.spyOn(BrowserView.prototype, 'startStreaming').mockRejectedValueOnce(new Error('start failed'))
    const { session } = sessionFixture()

    await expect(session.attachViewer()).rejects.toThrow('start failed')
    expect(session.watchers).toBe(0)

    start.mockResolvedValue()
    await session.attachViewer()
    expect(session.watchers).toBe(1)
    await session.dispose('test complete')
  })
})
