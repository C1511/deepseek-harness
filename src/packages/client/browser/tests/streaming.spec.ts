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

interface FakeOptions {
  /** Report a tab before answering the command that created it, as Chromium does. */
  readonly announce?: boolean
  /** Targets that already exist when discovery begins. */
  readonly present?: readonly { targetId: string; type: string }[]
  /** Commands the fake answers with a failure. */
  readonly fail?: (method: string, sessionId: string | undefined) => boolean
  /** Value the page returns to `Runtime.evaluate`. */
  readonly evaluate?: unknown
}

class FakeConnection extends CdpConnection {
  readonly calls: Call[] = []
  private target = 0
  private readonly sessions = new Map<string, string>()

  constructor(
    private readonly handlers: { message?: (data: Buffer | string) => void },
    private readonly options: FakeOptions = {},
  ) {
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
    if (this.options.fail?.(method, sessionId) === true) throw new Error(`${method} failed`)
    if (method === 'Target.createTarget') {
      this.target++
      const targetId = `target-${this.target}`
      this.sessions.set(targetId, `view-${this.target}`)
      if (this.options.announce) this.emit('Target.targetCreated', undefined, { targetInfo: { targetId, type: 'page', url: '' } })
      return { targetId } as T
    }
    if (method === 'Target.attachToTarget') {
      const targetId = String(params.targetId)
      return { sessionId: this.sessions.get(targetId) ?? `view-${targetId}` } as T
    }
    if (method === 'Target.getTargets') return { targetInfos: this.options.present ?? [] } as T
    if (method === 'Runtime.evaluate') return { result: { value: this.options.evaluate } } as T
    return {} as T
  }

  /** Deliver one event; an absent session id makes it a browser-level event. */
  emit(method: string, sessionId: string | undefined, params: Record<string, unknown>): void {
    this.handlers.message?.(JSON.stringify({ method, sessionId, params }))
  }
}

function viewFixture(options: FakeOptions = {}) {
  const connection = new FakeConnection({}, options)
  const sink: ViewSink = {
    onFrame: vi.fn(),
    onNavigation: vi.fn(),
    onCursor: vi.fn(),
    onClosed: vi.fn(),
    onError: vi.fn(),
  }
  const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
  const view = new BrowserView({
    connection,
    targetId: 'target-1',
    sessionId: 'view-1',
    sink,
    log,
    quality: 60,
    viewport: { width: 800, height: 600 },
  })
  return { connection, sink, view, log }
}

function sessionFixture(connection = new FakeConnection({})) {
  const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
  const options: SessionOptions = {
    log,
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
  return { connection, session, log }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('BrowserView screencast recovery', () => {
  it('acknowledges a stale pending frame when a viewer reattaches', async () => {
    const { connection, sink, view } = viewFixture()
    await view.attach()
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

  it('releases the frame in flight when streaming stops', async () => {
    const { connection, view } = viewFixture()
    await view.attach()
    await view.startStreaming()
    connection.emit('Page.screencastFrame', 'view-1', { data: Buffer.from('first').toString('base64'), sessionId: 8 })
    await view.stopStreaming()

    // Chromium sends no further frame until this one is acknowledged.
    expect(connection.calls).toContainEqual({ method: 'Page.screencastFrameAck', params: { sessionId: 8 }, sessionId: 'view-1' })
    expect(view.ackFrame(8)).toBe(false)
    await view.startStreaming()
    connection.emit('Page.screencastFrame', 'view-1', { data: Buffer.from('second').toString('base64'), sessionId: 9 })
    expect(view.ackFrame(9)).toBe(true)
    await view.close()
  })

  it('acknowledges a frame that arrives while the stream is stopped', async () => {
    const { connection, sink, view } = viewFixture()
    await view.attach()
    await view.startStreaming()
    await view.stopStreaming()

    connection.emit('Page.screencastFrame', 'view-1', { data: Buffer.from('late').toString('base64'), sessionId: 12 })
    connection.emit('Page.screencastFrame', 'view-1', { data: Buffer.from('unnumbered').toString('base64') })

    expect(sink.onFrame).not.toHaveBeenCalled()
    expect(connection.calls.filter((call) => call.method === 'Page.screencastFrameAck'))
      .toEqual([{ method: 'Page.screencastFrameAck', params: { sessionId: 12 }, sessionId: 'view-1' }])
    await view.close()
  })

  it('acks an abandoned frame after the watchdog deadline', async () => {
    vi.useFakeTimers()
    const { connection, view } = viewFixture()
    await view.attach()
    await view.startStreaming()
    connection.emit('Page.screencastFrame', 'view-1', { data: Buffer.from('stalled').toString('base64'), sessionId: 11 })

    await vi.advanceTimersByTimeAsync(SCREENCAST_ACK_TIMEOUT_MS)
    expect(connection.calls).toContainEqual({ method: 'Page.screencastFrameAck', params: { sessionId: 11 }, sessionId: 'view-1' })
    expect(view.stats().acked).toBe(1)
    await view.close()
  })

  it('restarts the screencast after a top-level document navigation', async () => {
    const { connection, view } = viewFixture()
    await view.attach()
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
    await view.attach()
    await view.startStreaming()
    connection.emit('Page.frameNavigated', 'view-1', { frame: { url: 'https://www.bing.com/' } })
    await view.stopStreaming()

    await new Promise(resolve => setTimeout(resolve, 20))
    expect(connection.calls.filter(call => call.method === 'Page.startScreencast')).toHaveLength(1)
    expect(view.streaming).toBe(false)
    await view.close()
  })

  it('reads the address, title, and loading state of the document already on the tab', async () => {
    const { view } = viewFixture({ evaluate: { title: 'Bing', url: 'https://www.bing.com/', text: 'unused', loading: true } })
    await view.attach()
    expect(view.currentTitle).toBe('Bing')
    expect(view.currentUrl).toBe('https://www.bing.com/')
    expect(view.isLoading).toBe(true)
    await view.close()
  })

  it('attaches without the page state when the page cannot be read', async () => {
    const { view, log } = viewFixture({ fail: (method) => method === 'Runtime.evaluate' })
    await view.attach()
    expect(log.debug).toHaveBeenCalledWith('page state read failed', expect.any(Error))
    expect(view.currentUrl).toBe('about:blank')
    await view.close()
  })

  it('brings its tab to the front, and stays quiet once closed', async () => {
    const { connection, view } = viewFixture()
    await view.attach()
    await view.activate()
    expect(connection.calls).toContainEqual({ method: 'Target.activateTarget', params: { targetId: 'target-1' }, sessionId: undefined })

    await view.close()
    const before = connection.calls.length
    await view.activate()
    expect(connection.calls.slice(before)).toHaveLength(0)
  })

  it('keeps going when Chromium will not bring its tab to the front', async () => {
    const { view, log } = viewFixture({ fail: (method) => method === 'Target.activateTarget' })
    await view.attach()
    await view.activate()
    expect(log.warn).toHaveBeenCalledWith('activateTarget failed', expect.any(Error))
    await view.close()
  })
})

describe('BrowserSession active-view streaming', () => {
  it('moves the screencast to created, selected, and fallback views', async () => {
    vi.spyOn(BrowserSession.prototype, 'ensureStarted').mockResolvedValue()
    const { connection, session } = sessionFixture()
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
    // A tab only paints once it is the one in front.
    expect(connection.calls).toContainEqual({ method: 'Target.activateTarget', params: { targetId: 'target-1' }, sessionId: undefined })

    expect(session.watchers).toBe(1)
    const restart = vi.spyOn(second, 'startStreaming')
    await session.closeView(first!.sessionId)
    expect(session.activeView).toBe(second)
    expect(session.snapshot().views).toHaveLength(1)
    expect(session.watchers).toBe(1)
    expect(restart).toHaveBeenCalledOnce()
    expect(second.streaming).toBe(true)
    expect(connection.calls).toContainEqual({ method: 'Target.activateTarget', params: { targetId: 'target-2' }, sessionId: undefined })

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

describe('BrowserSession tabs the page opened', () => {
  /** Turn discovery on the way `start` does, without launching Chromium. */
  const followed = async (options: FakeOptions = {}) => {
    vi.spyOn(BrowserSession.prototype, 'ensureStarted').mockResolvedValue()
    const fixture = sessionFixture(new FakeConnection({}, options))
    await fixture.session['followTargets']()
    return fixture
  }

  it('mirrors a tab the page opened and moves the mirror to it', async () => {
    const { connection, session } = await followed()
    await session.attachViewer()
    const first = session.activeView

    connection.emit('Target.targetCreated', undefined, { targetInfo: { targetId: 'page-2', type: 'page', url: 'https://www.example.com/' } })
    await vi.waitFor(() => { expect(session.activeView?.sessionId).toBe('view-page-2') })

    expect(first?.streaming).toBe(false)
    expect(session.activeView?.streaming).toBe(true)
    expect(connection.calls).toContainEqual({ method: 'Target.setDiscoverTargets', params: { discover: true }, sessionId: undefined })
    expect(connection.calls).toContainEqual({ method: 'Target.activateTarget', params: { targetId: 'page-2' }, sessionId: undefined })
    expect(session.snapshot().views.map((view) => view.viewId)).toEqual(['view-1', 'view-page-2'])
    await session.dispose('test complete')
  })

  it('opens a tab created here once when discovery reports it first', async () => {
    const { connection, session } = await followed({ announce: true })
    await session.attachViewer()
    const first = session.activeView
    const attaches = () => connection.calls.filter((call) => call.method === 'Target.attachToTarget')

    expect(attaches()).toHaveLength(1)
    connection.emit('Target.targetCreated', undefined, { targetInfo: { targetId: 'target-1', type: 'page' } })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(attaches()).toHaveLength(1)

    const second = await session.createView('https://www.example.com/')
    expect(attaches()).toHaveLength(2)
    expect(connection.calls).toContainEqual({ method: 'Page.navigate', params: { url: 'https://www.example.com/' }, sessionId: second.sessionId })
    expect(session.snapshot().views).toHaveLength(2)
    expect(session.activeView).toBe(second)
    expect(first?.streaming).toBe(false)
    await session.dispose('test complete')
  })

  it('drops a tab the page closed and brings the fallback tab forward', async () => {
    const { connection, session } = await followed()
    await session.attachViewer()
    const first = session.activeView
    connection.emit('Target.targetCreated', undefined, { targetInfo: { targetId: 'page-2', type: 'page' } })
    await vi.waitFor(() => { expect(session.activeView?.sessionId).toBe('view-page-2') })

    connection.emit('Target.targetDestroyed', undefined, { targetId: 'page-2' })
    await vi.waitFor(() => { expect(session.snapshot().views).toHaveLength(1) })
    expect(session.activeView).toBe(first)
    expect(first?.streaming).toBe(true)
    expect(connection.calls).toContainEqual({ method: 'Target.activateTarget', params: { targetId: 'target-1' }, sessionId: undefined })
    await session.dispose('test complete')
  })

  it('leaves the targets that predate discovery alone', async () => {
    const { connection, session } = await followed({ present: [{ targetId: 'startup', type: 'page' }, { targetId: 'worker', type: 'service_worker' }] })
    await session.attachViewer()
    const before = connection.calls.length

    connection.emit('Target.targetCreated', undefined, { targetInfo: { targetId: 'startup', type: 'page', url: 'about:blank' } })
    connection.emit('Target.targetCreated', undefined, { targetInfo: { targetId: 'frame', type: 'iframe' } })
    connection.emit('Target.targetCreated', undefined, {})
    connection.emit('Target.targetInfoChanged', undefined, { targetInfo: { targetId: 'target-1', type: 'page' } })
    connection.emit('Target.targetDestroyed', undefined, { targetId: 'startup' })
    connection.emit('Target.targetDestroyed', undefined, {})
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(connection.calls.slice(before).filter((call) => call.method === 'Target.attachToTarget')).toHaveLength(0)
    expect(session.snapshot().views).toHaveLength(1)
    await session.dispose('test complete')
  })

  it('keeps the earlier tab when a page-opened tab cannot be streamed', async () => {
    vi.useFakeTimers()
    const { connection, session, log } = await followed({ fail: (method, sessionId) => method === 'Page.startScreencast' && sessionId === 'view-page-2' })
    await session.attachViewer()
    const first = session.activeView

    connection.emit('Target.targetCreated', undefined, { targetInfo: { targetId: 'page-2', type: 'page' } })
    await vi.advanceTimersByTimeAsync(2500)
    await vi.waitFor(() => { expect(log.warn).toHaveBeenCalledOnce() })

    expect(log.warn).toHaveBeenCalledWith('could not mirror tab page-2', expect.any(Error))
    expect(session.activeView).toBe(first)
    expect(first?.streaming).toBe(true)
    expect(session.snapshot().views).toHaveLength(1)
    expect(connection.calls).toContainEqual({ method: 'Target.closeTarget', params: { targetId: 'page-2' }, sessionId: undefined })
    await session.dispose('test complete')
  })

  it('closes a tab whose address cannot be loaded', async () => {
    const { connection, session } = await followed({ fail: (method, sessionId) => method === 'Page.navigate' && sessionId === 'view-2' })
    await session.attachViewer()
    const first = session.activeView

    await expect(session.createView('https://www.example.com/')).rejects.toThrow('Page.navigate failed')
    expect(session.activeView).toBe(first)
    expect(first?.streaming).toBe(true)
    expect(connection.calls).toContainEqual({ method: 'Target.closeTarget', params: { targetId: 'target-2' }, sessionId: undefined })
    await session.dispose('test complete')
  })
})
