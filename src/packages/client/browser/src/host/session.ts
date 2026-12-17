/**
 * One Session's browser: process, connection, views, and the control lease.
 *
 * The Session (an Agent) is the ownership key, exactly like the shipped
 * browser-use runtime: a resumed Session with the same durable id starts fresh
 * instead of inheriting another run's browser.
 * @module dsh-browser/host/session
 */
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { ControlMachine, type Lease, type Transition } from '../shared/control.ts'
import { connectCdp, type CdpConnection, type CdpEvent } from './cdp.ts'
import { launchBrowser, type Launch } from './launcher.ts'
import type { Log } from './log.ts'
import type { RuntimeOwner, SharedBrowserRuntime } from './runtime.ts'
import { BrowserView, type Frame, type ViewSink } from './view.ts'

/** Everything a viewer needs to render the session. */
export interface SessionSnapshot {
  readonly state: 'starting' | 'ready' | 'closed' | 'failed'
  readonly lease: Lease
  readonly views: readonly { viewId: string; url: string; title: string; loading: boolean }[]
  readonly activeViewId: string | undefined
  readonly viewport: { width: number; height: number }
  readonly error: string | undefined
}

/** Callbacks a session reports to the plugin. */
export interface SessionSink {
  onFrame(session: BrowserSession, view: BrowserView, frame: Frame): void
  onViews(session: BrowserSession): void
  onRequest(session: BrowserSession, request: { reason: string; startedAt: number }): void
  onRequestDone(session: BrowserSession, outcome: 'released' | 'timeout' | 'cancelled'): void
  onLease(session: BrowserSession, transition: Transition): void
  onError(session: BrowserSession, error: Error): void
}

/** Settings for one session, resolved from plugin config. */
export interface SessionOptions {
  readonly log: Log
  readonly sink: SessionSink
  /** Absolute path of a Chromium executable. */
  readonly executablePath: string
  /** Profile root; each session gets a subdirectory. */
  readonly profileRoot: string
  readonly profileKind: 'persistent' | 'ephemeral'
  readonly headed: boolean
  readonly viewport: { width: number; height: number }
  readonly quality: number
  readonly startTimeoutMs: number
  readonly humanIdleMs: number
  /** Close the browser after this long with no viewer and no activity; 0 disables it. */
  readonly idleTimeoutMs: number
  readonly initialUrl: string
  /** Additional Chromium command-line switches from the validated plugin config. */
  readonly chromiumArgs?: readonly string[]
  /** Optional shared Chromium runtime; when set, this session owns only its own tabs. */
  readonly runtime?: SharedBrowserRuntime
}

/**
 * A session is lazily started: constructing it does no I/O, so an Agent that
 * never opens the browser pays nothing.
 */
export class BrowserSession implements RuntimeOwner {
  private readonly options: SessionOptions
  private readonly control: ControlMachine
  private readonly views = new Map<string, BrowserView>()
  private launch: Launch | undefined
  private connection: CdpConnection | undefined
  private disposeTargetListener: (() => void) | undefined
  private starting: Promise<void> | undefined
  private state: SessionSnapshot['state'] = 'starting'
  private failure: string | undefined
  private activeViewId: string | undefined
  private viewport: { width: number; height: number }
  private viewers = 0
  private disposed = false
  /** Last time either party did something; drives idle reclamation. */
  private lastActivityAt = Date.now()
  private idleTimer: ReturnType<typeof setInterval> | undefined
  /** Work in flight that must not be interrupted by reclamation. */
  private busy = 0
  private readonly onDispose: (() => void) | undefined
  private request: { reason: string; startedAt: number } | undefined
  private requestResolve: ((outcome: 'released' | 'cancelled') => void) | undefined
  /** Page targets that existed before this session opened a tab; they stay out of the tab list. */
  private readonly preexisting = new Set<string>()
  /** Tab openings in flight, keyed by CDP target id. */
  private readonly opening = new Map<string, Promise<BrowserView>>()

  constructor(options: SessionOptions, onDispose?: () => void) {
    this.options = options
    this.onDispose = onDispose
    this.viewport = options.viewport
    this.control = new ControlMachine({ humanIdleMs: options.humanIdleMs })
    this.options.runtime?.attach(this)
  }

  /** Current lease. */
  get lease(): Lease { return this.control.current }
  /** The live view a viewer should show. */
  get activeView(): BrowserView | undefined {
    return this.activeViewId === undefined ? undefined : this.views.get(this.activeViewId)
  }
  /** Whether the browser process is up. */
  get ready(): boolean { return this.state === 'ready' }
  /** Why the session failed, when it did. */
  get error(): string | undefined { return this.failure }

  /** How many windows are mirroring this browser right now. */
  get watchers(): number { return this.viewers }

  /** Whether an Agent tool call, startup, or pending human request is in flight. */
  get isBusy(): boolean { return this.busy > 0 || this.request !== undefined }

  /** Last observed activity timestamp in epoch milliseconds. */
  get lastActivity(): number { return this.lastActivityAt }

  /** The Agent's outstanding request for human help, if any. */
  get pendingRequest(): { reason: string; startedAt: number } | undefined { return this.request }

  /**
   * Mark work as in flight so idle reclamation and cross-session eviction wait for it to settle.
   * @param run - Async operation using this browser session.
   * @returns The operation's result.
   */
  async withBusy<T>(run: () => Promise<T>): Promise<T> {
    this.busy++
    this.touch()
    try {
      return await run()
    } finally {
      this.busy--
      this.touch()
    }
  }

  /**
   * Hand the browser to the human and wait for them to hand it back.
   *
   * The Agent's tool call stays blocked for the whole takeover, which is what
   * makes the handover observable: a silent release would let the Agent race a
   * person who is still typing a password.
   * @param reason - what the human needs to do.
   * @param timeoutSeconds - give up after this long.
   * @param signal - cancels the wait without taking the browser back.
   * @returns how the wait ended.
   */
  async requestHuman(reason: string, timeoutSeconds: number, signal: AbortSignal): Promise<'released' | 'timeout' | 'cancelled'> {
    if (this.request !== undefined) throw new Error('a human request is already pending for this browser')
    await this.claimHuman(signal)
    this.busy++
    try {
      this.request = { reason, startedAt: Date.now() }
      this.options.sink.onRequest(this, this.request)
      const outcome = await new Promise<'released' | 'timeout' | 'cancelled'>((resolve) => {
        const settle = (value: 'released' | 'timeout' | 'cancelled'): void => {
          clearTimeout(timer)
          signal.removeEventListener('abort', abort)
          this.requestResolve = undefined
          resolve(value)
        }
        const abort = (): void => { settle('cancelled') }
        const timer = setTimeout(() => { settle('timeout') }, timeoutSeconds * 1000)
        this.requestResolve = (value) => { settle(value) }
        if (signal.aborted) abort()
        else signal.addEventListener('abort', abort, { once: true })
      })
      this.request = undefined
      this.requestResolve = undefined
      if (outcome !== 'cancelled') this.releaseToAgent()
      this.options.sink.onRequestDone(this, outcome)
      return outcome
    } finally {
      this.busy--
      this.touch()
    }
  }

  /**
   * Resolve a pending human request, from the UI's "I'm done" action.
   * @param outcome - Whether the user released control or cancelled.
   * @returns Whether a pending request was resolved.
   */
  finishHumanRequest(outcome: 'released' | 'cancelled'): boolean {
    const resolve = this.requestResolve
    if (resolve === undefined) return false
    resolve(outcome)
    return true
  }

  /**
   * Snapshot for status responses.
   * @returns Current browser, tab and control state.
   */
  snapshot(): SessionSnapshot {
    return {
      state: this.state,
      lease: this.control.current,
      views: [...this.views.values()].map((view) => ({
        viewId: view.sessionId,
        url: view.currentUrl,
        title: view.currentTitle,
        loading: view.isLoading,
      })),
      activeViewId: this.activeViewId,
      viewport: this.viewport,
      error: this.failure,
    }
  }

  /**
   * Start the browser if it is not up; concurrent callers share one launch.
   * @param signal - cancels the wait, not the launch.
   */
  async ensureStarted(signal?: AbortSignal): Promise<void> {
    if (this.disposed) throw new Error('the browser session has been disposed')
    if (this.state === 'ready') {
      // A connection that died since the last check is not usable; fall through
      // so a fresh browser is launched instead of trusting stale state.
      if (this.connection !== undefined && this.connection.open) return
      this.handleConnectionLost(new Error('the browser connection is no longer open'))
    }
    // A failed attempt is retryable: the next call starts a new browser, which is
    // what a crashed or externally closed Chromium needs.
    if (this.state === 'failed') {
      this.state = 'starting'
      this.failure = undefined
    }
    if (this.starting === undefined) this.starting = this.start()
    return await withSignal(this.starting, signal)
  }

  /**
   * Register a viewer; the first one starts the screencast.
   * @param signal - Cancels the wait for browser startup.
   */
  async attachViewer(signal?: AbortSignal): Promise<void> {
    await this.ensureStarted(signal)
    this.viewers++
    try {
      const view = this.activeView ?? await this.createView(this.options.initialUrl, signal)
      await view.startStreaming()
    } catch (error) {
      // Keep the viewer count transactional when target creation or streaming
      // fails; otherwise a retry would look like a second viewer and could skip
      // the last-viewer cleanup forever.
      this.detachViewer()
      throw error
    }
  }

  /** Release a viewer; the last one stops the screencast. */
  detachViewer(): void {
    this.viewers = Math.max(0, this.viewers - 1)
    this.touch()
    if (this.viewers > 0) return
    for (const view of this.views.values()) void view.stopStreaming()
    void this.control.release(Date.now())
  }

  /**
   * Claim the browser for the Agent, creating it when needed.
   * @param signal - Cancels the wait for browser startup.
   * @returns The new agent lease.
   */
  async claimAgent(signal?: AbortSignal): Promise<Lease> {
    await this.ensureStarted(signal)
    this.touch()
    // The registry guard runs before tool execution; this second check closes
    // the race where a person takes control between that guard and this claim.
    if (!this.allowsAgent) throw new Error('a human is controlling the browser; wait for them to hand it back')
    const transition = this.control.claimAgent(Date.now())
    if (transition.changed) this.options.sink.onLease(this, transition)
    return transition.after
  }

  /**
   * Claim the browser for the human.
   * @param signal - Cancels the wait for browser startup.
   * @returns The new human lease.
   */
  async claimHuman(signal?: AbortSignal): Promise<Lease> {
    await this.ensureStarted(signal)
    this.touch()
    const transition = this.control.claimHuman(Date.now())
    if (transition.changed) this.options.sink.onLease(this, transition)
    return transition.after
  }

  /**
   * Give the browser back to the Agent.
   * @returns The resulting control lease.
   */
  releaseToAgent(): Lease {
    const transition = this.control.release(Date.now())
    if (transition.changed) this.options.sink.onLease(this, transition)
    return transition.after
  }

  /** Extend a human lease on observed input. */
  touchHuman(): void {
    this.control.touch(Date.now())
  }

  /** Drop an expired human lease. */
  expireLease(): void {
    const transition = this.control.expire(Date.now())
    if (transition !== undefined) this.options.sink.onLease(this, transition)
  }

  /** Whether browser tools may run right now. */
  get allowsAgent(): boolean { return this.control.allowsAgent(Date.now()) }
  /** Whether human input may be forwarded right now. */
  get allowsHuman(): boolean { return this.control.allowsHuman(Date.now()) }

  /**
   * Resize every view to a new pane size.
   * @param viewport - page pixels.
   * @param devicePixelRatio - Device pixels per CSS pixel.
   */
  async resize(viewport: { width: number; height: number }, devicePixelRatio = 1): Promise<void> {
    this.viewport = viewport
    for (const view of this.views.values()) await view.setViewport(viewport, devicePixelRatio)
    this.options.sink.onViews(this)
  }

  /**
   * Create another tab and make it active.
   * @param url - Initial tab address.
   * @param signal - Cancels the wait for browser startup.
   * @returns The newly active tab.
   */
  async createView(url: string, signal?: AbortSignal): Promise<BrowserView> {
    await this.ensureStarted(signal)
    const connection = this.connection
    if (connection === undefined) throw new Error('the browser connection is not open')
    const createParams: Record<string, unknown> = { url: 'about:blank' }
    // In shared headless Chromium, giving each tab its own headless window keeps
    // every session's active tab frontmost so concurrent clicks, input, and
    // screencasts never starve behind another session's tab.
    if (this.options.runtime !== undefined && !this.options.headed) {
      createParams.newWindow = true
    }
    const { targetId } = await connection.send<{ targetId: string }>('Target.createTarget', createParams)
    const view = await this.openTarget(targetId)
    try {
      await view.navigate(url)
    } catch (error) {
      // The tab exists and is the active one; an address it cannot take leaves it empty.
      await this.closeView(view.sessionId)
      throw error
    }
    return view
  }

  /**
   * Make one page target the active view.
   *
   * A tab created here and a tab the page opened itself both arrive here, and
   * discovery can report the first kind before the command that created it
   * answers. Opening is single-flight per target, so a second caller shares the
   * first caller's view instead of attaching to the target twice.
   * @param targetId - the CDP target to mirror from now on.
   * @returns the view now mirroring that target.
   */
  private openTarget(targetId: string): Promise<BrowserView> {
    const opening = this.opening.get(targetId)
    if (opening !== undefined) return opening
    const known = this.viewOf(targetId)
    if (known !== undefined) return Promise.resolve(known)
    const opened = this.attachTarget(targetId).finally(() => { this.opening.delete(targetId) })
    this.opening.set(targetId, opened)
    return opened
  }

  /**
   * Attach to one page target and move the mirror to it.
   *
   * On failure nothing of the new tab is kept and the previous tab streams again.
   * @param targetId - the CDP target to attach to.
   * @returns the new active view.
   */
  private async attachTarget(targetId: string): Promise<BrowserView> {
    const connection = this.connection
    if (connection === undefined) throw new Error('the browser connection is not open')
    const previous = this.activeView
    const previousId = this.activeViewId
    const { sessionId } = await connection.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true })
    const view = new BrowserView({
      connection,
      targetId,
      sessionId,
      sink: this.viewSink(),
      log: this.options.log,
      quality: this.options.quality,
      viewport: this.viewport,
    })
    this.views.set(sessionId, view)
    let previousStopped = false
    try {
      await view.attach()
      // Chromium paints only the tab in front, and a page may have opened this
      // one in the background. It has to be there before it can stream.
      await view.activate()
      if (previous !== undefined) {
        await previous.stopStreaming()
        previousStopped = true
      }
      this.activeViewId = sessionId
      if (this.viewers > 0) await view.startStreaming()
    } catch (error) {
      this.views.delete(sessionId)
      await view.close().catch(() => {})
      this.activeViewId = previousId
      if (previousStopped && this.viewers > 0) await previous?.startStreaming().catch(() => {})
      throw error
    }
    this.options.sink.onViews(this)
    return view
  }

  /** The view mirroring one CDP target, if there is one. */
  private viewOf(targetId: string): BrowserView | undefined {
    return [...this.views.values()].find((view) => view.targetId === targetId)
  }

  /**
   * Make an existing tab the one viewers see.
   * @param viewId - the view's CDP session id.
   */
  async selectView(viewId: string): Promise<void> {
    if (!this.views.has(viewId)) throw new Error(`no browser view "${viewId}"`)
    const previous = this.activeView
    this.activeViewId = viewId
    if (previous !== undefined && previous.sessionId !== viewId) await previous.stopStreaming()
    const view = this.views.get(viewId)
    if (view !== undefined) await view.activate()
    if (view !== undefined && this.viewers > 0) await view.startStreaming()
    this.options.sink.onViews(this)
  }

  /**
   * Close one tab.
   * @param viewId - the view to close.
   */
  async closeView(viewId: string): Promise<void> {
    const view = this.views.get(viewId)
    if (view === undefined || view.isClosed) return
    const wasActive = this.activeViewId === viewId
    await view.close()
    this.views.delete(viewId)
    // view.close() reports onClosed synchronously, which may already have
    // selected a fallback. Decide from the pre-close state, not that callback's
    // side effect, or the fallback view never restarts its screencast.
    if (wasActive) {
      const next = [...this.views.keys()].at(-1)
      this.activeViewId = next
      const fallback = next === undefined ? undefined : this.views.get(next)
      // Chromium picks its own tab to show when one closes; the fallback is
      // brought to the front instead, or it would stream nothing.
      if (fallback !== undefined) await fallback.activate()
      if (fallback !== undefined && this.viewers > 0) await fallback.startStreaming()
    }
    this.options.sink.onViews(this)
  }

  /** Record that a party used the browser, which defers idle reclamation. */
  touch(): void {
    this.lastActivityAt = Date.now()
  }

  /** Invoked by {@link SharedBrowserRuntime} when the shared Chromium connection closes. */
  onRuntimeConnectionLost(error: Error): void {
    this.handleConnectionLost(error)
  }

  /**
   * React to the browser connection ending.
   *
   * Every view is gone with it, and `state` must stop claiming "ready": the
   * next `ensureStarted` relaunches Chromium rather than answering from a dead
   * session. A dispose already in progress is left alone.
   * @param error - why the connection ended.
   */
  private handleConnectionLost(error: Error): void {
    if (this.disposed || this.state === 'closed') return
    this.options.log.warn('the browser connection closed', error)
    this.state = 'failed'
    this.failure = 'the browser connection closed; the next call starts a new browser'
    this.disposeTargetListener?.()
    this.disposeTargetListener = undefined
    this.connection = undefined
    this.views.clear()
    this.activeViewId = undefined
    this.starting = undefined
    this.preexisting.clear()
    this.opening.clear()
    // A failed start is retryable: clearing it lets the next call relaunch.
    this.options.sink.onViews(this)
  }

  /**
   * Reclaim a browser nobody is watching.
   *
   * A viewer that stops existing (a closed tab, a closed browser window, a
   * crash) must not leave a Chromium process running forever: that is how
   * abandoned windows pile up on the user's desktop. The grace is generous
   * because collapsing the sidebar and switching Sessions both drop the viewer
   * while the user still considers the browser theirs.
   */
  private startIdleWatch(): void {
    if (this.options.idleTimeoutMs <= 0) return
    const interval = Math.max(5000, Math.min(30_000, Math.floor(this.options.idleTimeoutMs / 4)))
    this.idleTimer = setInterval(() => {
      if (this.disposed || this.viewers > 0 || this.busy > 0) return
      if (Date.now() - this.lastActivityAt < this.options.idleTimeoutMs) return
      this.options.log.info('closing an idle browser nobody is watching')
      void this.dispose('idle reclamation')
    }, interval)
    this.idleTimer.unref?.()
  }

  /**
   * Close the browser and every view. Idempotent.
   * @param reason - Reason for ending the browser session.
   */
  async dispose(reason: string): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    if (this.idleTimer !== undefined) {
      clearInterval(this.idleTimer)
      this.idleTimer = undefined
    }
    this.state = 'closed'
    this.options.log.info(`closing browser session (${reason})`)
    for (const view of [...this.views.values()]) {
      this.views.delete(view.sessionId)
      await view.close().catch((error: unknown) => { this.options.log.debug('view close failed', error) })
    }
    this.disposeTargetListener?.()
    this.disposeTargetListener = undefined
    if (this.options.runtime !== undefined) {
      this.connection = undefined
      await this.options.runtime.detach(this, reason)
    } else {
      this.connection?.close()
      this.connection = undefined
      const launch = this.launch
      this.launch = undefined
      if (launch !== undefined) {
        await launch.close().catch((error: unknown) => { this.options.log.warn('browser close failed', error) })
        if (this.options.profileKind === 'ephemeral') {
          rmSync(launch.profileDir, { recursive: true, force: true })
        }
      }
    }
    this.onDispose?.()
  }

  private async start(): Promise<void> {
    try {
      let connection: CdpConnection
      if (this.options.runtime !== undefined) {
        connection = await this.options.runtime.acquire(this)
      } else {
        mkdirSync(this.options.profileRoot, { recursive: true, mode: 0o700 })
        const launch = await launchBrowser({
          executablePath: this.options.executablePath,
          profileDir: join(this.options.profileRoot, 'chromium'),
          headed: this.options.headed,
          viewport: this.options.viewport,
          startTimeoutMs: this.options.startTimeoutMs,
          ...(this.options.chromiumArgs === undefined ? {} : { args: this.options.chromiumArgs }),
        })
        this.launch = launch
        this.options.log.info(`browser started: ${launch.version} on port ${launch.port}`)
        const connected = await connectCdp(launch.webSocketDebuggerUrl)
        connection = connected.connection
        // The browser can die while this session believes it is healthy. Reset the
        // state so the next caller launches a fresh browser instead of sending
        // commands into a closed socket.
        connection.onClose((error) => { this.handleConnectionLost(error) })
      }
      this.connection = connection
      this.state = 'ready'
      this.startIdleWatch()
      await this.followTargets()
      // One tab per browser session, created here so a recovered session is usable at
      // once. `attachViewer` reuses it, so this does not open a second one.
      await this.createView(this.options.initialUrl)
    } catch (error) {
      this.state = 'failed'
      this.failure = error instanceof Error ? error.message : String(error)
      if (error instanceof Error && 'hint' in error && typeof error.hint === 'string') {
        this.failure = `${this.failure} — ${error.hint}`
      }
      // Drop the cached attempt: a failed start must be retryable.
      this.starting = undefined
      this.options.log.error('browser session failed to start', error)
      this.options.sink.onError(this, error instanceof Error ? error : new Error(String(error)))
      await this.dispose('startup failed').catch(() => {})
      throw error
    }
  }

  /**
   * Start following the tabs Chromium reports.
   *
   * Page targets that already exist are recorded and left alone: Chromium opens
   * one empty tab at launch, and it is not part of the tab list.
   */
  private async followTargets(): Promise<void> {
    const connection = this.connection
    if (connection === undefined) throw new Error('the browser connection is not open')
    this.disposeTargetListener?.()
    this.disposeTargetListener = connection.onEvent((event: CdpEvent) => { this.handleTargetEvent(event) })
    const { targetInfos } = await connection.send<{ targetInfos?: { targetId: string; type: string }[] }>('Target.getTargets')
    for (const info of targetInfos ?? []) {
      if (info.type === 'page') this.preexisting.add(info.targetId)
    }
    await connection.send('Target.setDiscoverTargets', { discover: true })
  }

  /**
   * Follow one target event.
   *
   * A tab the page opened becomes the active view, and a tab that is gone
   * leaves the tab list. Only targets created after discovery began qualify.
   */
  private handleTargetEvent(event: CdpEvent): void {
    const params = event.params ?? {}
    if (event.method === 'Target.targetDestroyed') {
      const destroyed = params.targetId
      if (typeof destroyed !== 'string') return
      this.preexisting.delete(destroyed)
      const view = this.viewOf(destroyed)
      if (view !== undefined) void this.closeView(view.sessionId)
      return
    }
    // `Target.targetCreated` names its target only inside the target info;
    // unlike `Target.targetDestroyed`, it carries no top-level target id.
    const info = params.targetInfo as { targetId?: unknown; type?: unknown; openerId?: unknown } | undefined
    const targetId = info?.targetId
    if (event.method !== 'Target.targetCreated' || typeof targetId !== 'string' || this.preexisting.has(targetId) || info?.type !== 'page') return
    // In a shared Chromium runtime, Target.targetCreated fires on the shared
    // connection for every session's tabs. Only claim page-opened tabs whose
    // opener belongs to this session; tabs created via createView() are opened
    // directly by the session that created them.
    if (this.options.runtime !== undefined) {
      const openerId = info.openerId
      if (typeof openerId !== 'string' || (this.viewOf(openerId) === undefined && !this.opening.has(openerId))) return
    }
    void this.openTarget(targetId).catch((error: unknown) => {
      this.options.log.warn(`could not mirror tab ${targetId}`, error)
    })
  }

  private viewSink(): ViewSink {
    return {
      onFrame: (view, frame) => { this.options.sink.onFrame(this, view, frame) },
      onNavigation: (view) => { this.options.sink.onViews(this); void view },
      onCursor: () => {},
      onClosed: (view, reason) => {
        this.views.delete(view.sessionId)
        if (this.activeViewId === view.sessionId) this.activeViewId = [...this.views.keys()].at(-1)
        this.options.log.debug(`view closed: ${reason}`)
        this.options.sink.onViews(this)
      },
      onError: (view, error) => {
        this.options.log.warn(`view ${view.sessionId} reported an error`, error)
      },
    }
  }
}

/** Await a promise, rejecting early when the caller cancels. */
async function withSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (signal === undefined) return await promise
  if (signal.aborted) throw new Error('cancelled')
  return await new Promise<T>((resolve, reject) => {
    const abort = (): void => { reject(new Error('cancelled')) }
    signal.addEventListener('abort', abort, { once: true })
    promise.then(
      (value) => { signal.removeEventListener('abort', abort); resolve(value) },
      (error: unknown) => { signal.removeEventListener('abort', abort); reject(error) },
    )
  })
}
