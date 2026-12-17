/**
 * Host half of dsh-browser: one Chromium per Session, a screencast relay, the
 * Agent's browser tools, and the handover lease between the two.
 *
 * Transport choice: exact Fetch routes plus one websocket upgrade, not Typert
 * Remotes. Generated Remotes only exist for packages inside the DSH monorepo,
 * and a screencast is binary both ways, which the Remote stream format does not
 * carry. The websocket reuses Connection's browser-session authentication.
 * @module dsh-browser/host
 */
import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import type { Volatile } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-attachment'
import { WebSocketServer, type RawData, type WebSocket } from 'ws'
import { ROUTE_PROFILE, ROUTE_STATUS, ROUTE_VIEWS, WS_CLOSE_REASSIGNED, WS_PATH, encodeScreencastFrame, normalizeAddress, type BrowserEventFrame, type ClientFrame, type ServerFrame, type StatusPayload } from '../shared/protocol.ts'
import { discoverExecutable, LaunchError } from './launcher.ts'
import { existsSync } from 'node:fs'
import { LegalBridge } from './legal-bridge.ts'
import { collectPage, type CollectRequest } from './legal-collect.ts'
import { extensionZip } from './legal-extension.ts'
import { extensionInstallGuidePdf } from './legal-install-guide-pdf.ts'
import { renderStatic } from './legal-render.ts'
import { registerTools } from './tools.ts'
import { SharedBrowserRuntime } from './runtime.ts'
import { BrowserSession } from './session.ts'
import { createProfiles } from './profiles.ts'
import { adoptOrphans } from './orphans.ts'
import type { Frame } from './view.ts'

/** Plugin configuration. */
export interface Config {
  /** Chromium executable; omission discovers Playwright's cache or a system browser. */
  executablePath?: string
  /** Run Chromium with a visible window; false uses the new headless mode. Editable from the plugin page. */
  headed: Volatile<boolean>
  /** Keep cookies and logins in `$DSH_HOME/browser-profiles`; false uses a temporary profile. Editable from the plugin page. */
  persistentProfile: Volatile<boolean>
  /** Viewport when a pane has no measurement yet. */
  width: number
  height: number
  /** JPEG quality of the mirror. Editable from the plugin page. */
  quality: Volatile<number>
  /** Concurrent browser processes allowed on this Host. */
  maxSessions: number
  /** Concurrent session tab groups allowed to share one browser process. */
  maxTabsPerBrowser: number
  /** Idle time before a human takeover lapses; 0 never lapses. Editable from the plugin page. */
  humanIdleMs: Volatile<number>
  /** Close a browser nobody is watching after this long; 0 never closes it. Editable from the plugin page. */
  idleTimeoutMs: Volatile<number>
  /** What a new session opens first. */
  startUrl: string
  /** Extra Chromium switches. */
  chromiumArgs?: string[]
}

/** Validated plugin configuration. */
export const Config = Schema.object({
  executablePath: Schema.string().description('Chromium executable'),
  headed: Schema.boolean().default(true).volatile()
    .description('Show a Chromium window on the Host display; turn off to run headless'),
  persistentProfile: Schema.boolean().default(true).volatile()
    .description('Keep cookies and logins across restarts'),
  width: Schema.number().min(360).max(1920).default(1280).description('Browser viewport width'),
  height: Schema.number().min(300).max(1200).default(800).description('Browser viewport height'),
  quality: Schema.number().min(20).max(95).default(62).volatile()
    .description('Mirror JPEG quality: lower is faster, higher is sharper'),
  maxSessions: Schema.number().min(1).max(8).default(2).description('Concurrent browsers'),
  maxTabsPerBrowser: Schema.number().min(1).max(32).default(8).description('Concurrent session tab groups sharing one browser'),
  humanIdleMs: Schema.number().min(0).default(600000).volatile()
    .description('Milliseconds before a forgotten human takeover lapses; 0 never lapses'),
  idleTimeoutMs: Schema.number().min(0).default(300000).volatile()
    .description('Close a browser with no viewer and no activity after this long; 0 keeps it open'),
  startUrl: Schema.string().default('about:blank').description('Address a new browser opens'),
  chromiumArgs: Schema.array(Schema.string()).description('Extra Chromium switches'),
})

/** Per-Agent state this plugin owns. */
interface Entry {
  readonly session: BrowserSession
  readonly runtimeKey: string
  readonly profileRoot: string
}

/** Minimal session metadata inspected when choosing an eviction victim. */
export interface EvictionCandidate {
  readonly agentId: string
  readonly isBusy: boolean
  readonly allowsAgent: boolean
  readonly watchers: number
  readonly lastActivity: number
}

/** Shared Chromium runtime metadata inspected when choosing a browser process to evict. */
export interface RuntimeEvictionCandidate {
  readonly runtimeKey: string
  readonly sessions: readonly EvictionCandidate[]
}

/**
 * Choose an idle, non-human-controlled browser session to reclaim when at capacity.
 * Prefers sessions with no active viewer, then least recently active.
 * @param candidates - Currently tracked sessions.
 * @param excludeAgentId - Requesting Agent id that must not be evicted.
 * @returns The agentId to evict, or `undefined` when every running session is busy or human-controlled.
 */
export function selectEvictionCandidate(
  candidates: Iterable<EvictionCandidate>,
  excludeAgentId: string,
): string | undefined {
  let best: EvictionCandidate | undefined
  for (const candidate of candidates) {
    if (candidate.agentId === excludeAgentId) continue
    if (candidate.isBusy || !candidate.allowsAgent) continue
    if (best === undefined) {
      best = candidate
      continue
    }
    const candidateWatched = candidate.watchers > 0 ? 1 : 0
    const bestWatched = best.watchers > 0 ? 1 : 0
    if (candidateWatched < bestWatched
      || (candidateWatched === bestWatched && candidate.lastActivity < best.lastActivity)) {
      best = candidate
    }
  }
  return best?.agentId
}

/**
 * Choose an idle, non-human-controlled shared browser runtime to reclaim when at process capacity.
 * A runtime is evictable only when every session attached to it is idle and not human-controlled.
 * @param candidates - Currently tracked runtimes and their attached sessions.
 * @param excludeRuntimeKey - Requesting runtime key that must not be evicted.
 * @returns The runtimeKey to evict, or `undefined` when every runtime has active work.
 */
export function selectRuntimeEvictionCandidate(
  candidates: Iterable<RuntimeEvictionCandidate>,
  excludeRuntimeKey: string,
): string | undefined {
  let bestKey: string | undefined
  let bestWatched = Number.POSITIVE_INFINITY
  let bestActivity = Number.POSITIVE_INFINITY
  for (const candidate of candidates) {
    if (candidate.runtimeKey === excludeRuntimeKey) continue
    if (candidate.sessions.some((s) => s.isBusy || !s.allowsAgent)) continue
    const watched = candidate.sessions.some((s) => s.watchers > 0) ? 1 : 0
    const activity = candidate.sessions.reduce((latest, s) => Math.max(latest, s.lastActivity), 0)
    if (bestKey === undefined
      || watched < bestWatched
      || (watched === bestWatched && activity < bestActivity)) {
      bestKey = candidate.runtimeKey
      bestWatched = watched
      bestActivity = activity
    }
  }
  return bestKey
}

/** Version reported by the status route. */
const VERSION = process.env.DSH_CLIENT_VERSION ?? 'development'

/** Host plugin. */
export function apply(ctx: Context, config: Config): void {
  const log = {
    debug: (message: string, error?: unknown) => { ctx.logger.debug(message, error) },
    info: (message: string) => { ctx.logger.info(message) },
    warn: (message: string, error?: unknown) => { ctx.logger.warn(message, error) },
    error: (message: string, error?: unknown) => { ctx.logger.error(message, error) },
  }
  /**
   * Read the editable settings.
   *
   * A `.volatile()` field is a live reference, not a plain value: it must be read
   * through `get()` each time, and it is `undefined` until someone sets it.
   */
  const setting = {
    headed: () => config.headed.get() ?? true,
    persistentProfile: () => config.persistentProfile.get() ?? true,
    quality: () => config.quality.get() ?? 62,
    humanIdleMs: () => config.humanIdleMs.get() ?? 600_000,
    idleTimeoutMs: () => config.idleTimeoutMs.get() ?? 300_000,
  }

  log.info(`dsh-browser ${VERSION} starting`)
  const candidate = config.executablePath ?? discoverExecutable()
  const executablePath = candidate && existsSync(candidate) ? candidate : undefined
  if (executablePath === undefined) {
    log.warn('no Chromium executable found; dsh-browser stays inert until one is configured')
  }
  const profiles = createProfiles({ persistent: setting.persistentProfile() })
  // Browsers outlive a killed Host. Adopt them before serving anything, so a
  // restart reclaims its windows instead of stacking new ones beside them.
  void adoptOrphans(profiles.root).then((sweep) => {
    if (sweep.killed.length > 0) log.warn(`closed ${sweep.killed.length} browser(s) left by a previous Host`)
  }).catch((error: unknown) => { log.warn('could not adopt browsers left by a previous Host', error) })
  const entries = new Map<string, Entry>()
  const runtimes = new Map<string, SharedBrowserRuntime>()
  const viewers = new Map<string, Set<WebSocket>>()
  const viewerProtocols = new WeakMap<WebSocket, number>()
  const eventSubscribers = new Set<WebSocket>()
  let slotQueue: Promise<void> = Promise.resolve()

  const withSlotLock = async <T>(run: () => Promise<T>): Promise<T> => {
    const previous = slotQueue
    let release!: () => void
    slotQueue = new Promise<void>((resolve) => { release = resolve })
    await previous
    try {
      return await run()
    } finally {
      release()
    }
  }

  const broadcastEvent = (frame: BrowserEventFrame): void => {
    if (eventSubscribers.size === 0) return
    const text = JSON.stringify(frame)
    for (const socket of eventSubscribers) if (socket.readyState === 1) socket.send(text)
  }

  const notifySessionOpen = (agentId: string, reason: 'agent' | 'request'): void => {
    if (agentId === 'legal-report') return
    broadcastEvent({ t: 'session-open', agentId, reason })
  }

  const statusFor = (agentId: string): StatusPayload | undefined => {
    const entry = entries.get(agentId)
    if (entry === undefined) return undefined
    const snapshot = entry.session.snapshot()
    return {
      protocol: 1,
      version: VERSION,
      state: snapshot.lease.state,
      holder: snapshot.lease.holder,
      leaseExpiresAt: snapshot.lease.expiresAt,
      views: snapshot.views,
      activeViewId: snapshot.activeViewId,
      viewport: snapshot.viewport,
      request: entry.session.pendingRequest,
      profile: setting.persistentProfile() ? 'persistent' : 'ephemeral',
      watching: viewers.get(agentId)?.size ?? 0,
      runs: { active: runtimes.size, max: config.maxSessions },
    }
  }

  const broadcast = (agentId: string, frame: ServerFrame): void => {
    const sockets = viewers.get(agentId)
    if (sockets === undefined) return
    const text = JSON.stringify(frame)
    for (const socket of sockets) if (socket.readyState === 1) socket.send(text)
  }

  const evictSession = async (victimId: string, reason: string): Promise<void> => {
    const victim = entries.get(victimId)
    if (victim === undefined) return
    entries.delete(victimId)
    const victimSockets = viewers.get(victimId)
    viewers.delete(victimId)
    const notice = JSON.stringify({
      t: 'error',
      code: 'browser/reassigned',
      message: 'this browser was reassigned to another session',
    } satisfies ServerFrame)
    for (const socket of victimSockets ?? []) {
      if (socket.readyState === 1) socket.send(notice)
      socket.close(WS_CLOSE_REASSIGNED, 'browser reassigned')
    }
    await victim.session.dispose(reason)
  }

  const sessionFor = async (agent: { id: string; workspace?: { cwd?: string } }, agentId: string): Promise<BrowserSession> => {
    const immediate = entries.get(agentId)
    if (immediate !== undefined) return immediate.session
    return await withSlotLock(async () => {
      const existing = entries.get(agentId)
      if (existing !== undefined) return existing.session
      if (executablePath === undefined) {
        throw new Error('no Chromium executable is available: set dsh-browser executablePath, or set DSH_BROWSER_EXECUTABLE, or run "npx playwright install chromium"')
      }
      const profileRoot = profiles.directoryFor(agentId === 'legal-report'
        ? { id: agentId, workspace: { cwd: 'legal-report' } } : agent)
      const headed = agentId === 'legal-report' ? false : setting.headed()
      const runtimeKey = `${profileRoot}\u0000${headed ? 'h' : 'n'}`
      const maxTabsPerBrowser = config.maxTabsPerBrowser ?? 8

      let runtime = runtimes.get(runtimeKey)
      if (runtime !== undefined) {
        // Reuse the existing Chromium process via an isolated tab group; only
        // evict an idle session's tabs if this shared process is at tab capacity.
        while (true) {
          const sameRuntime = [...entries].filter(([, entry]) => entry.runtimeKey === runtimeKey)
          if (sameRuntime.length < maxTabsPerBrowser) break
          const victimId = selectEvictionCandidate(
            sameRuntime.map(([id, entry]) => ({
              agentId: id,
              isBusy: entry.session.isBusy,
              allowsAgent: entry.session.allowsAgent,
              watchers: entry.session.watchers,
              lastActivity: entry.session.lastActivity,
            })),
            agentId,
          )
          if (victimId === undefined) {
            throw new Error(`dsh-browser already runs ${sameRuntime.length} active session tabs; close one before opening another (limit: ${maxTabsPerBrowser})`)
          }
          log.info(`reclaiming idle browser tab from session ${victimId} for session ${agentId}`)
          await evictSession(victimId, 'reclaimed for another session')
          // Re-check in case evicting the last tab also closed the runtime.
          runtime = runtimes.get(runtimeKey)
          if (runtime === undefined) break
        }
      }

      if (runtime === undefined) {
        while (runtimes.size >= config.maxSessions) {
          const victimRuntimeKey = selectRuntimeEvictionCandidate(
            [...runtimes.keys()].map((key) => ({
              runtimeKey: key,
              sessions: [...entries]
                .filter(([, entry]) => entry.runtimeKey === key)
                .map(([id, entry]) => ({
                  agentId: id,
                  isBusy: entry.session.isBusy,
                  allowsAgent: entry.session.allowsAgent,
                  watchers: entry.session.watchers,
                  lastActivity: entry.session.lastActivity,
                })),
            })),
            runtimeKey,
          )
          if (victimRuntimeKey === undefined) {
            throw new Error(`dsh-browser already runs ${runtimes.size} browsers; close one before opening another (limit: ${config.maxSessions})`)
          }
          const victimSessions = [...entries]
            .filter(([, entry]) => entry.runtimeKey === victimRuntimeKey)
            .map(([id]) => id)
          const victimRuntime = runtimes.get(victimRuntimeKey)
          runtimes.delete(victimRuntimeKey)
          log.info(`reclaiming idle browser process for session ${agentId}`)
          for (const victimId of victimSessions) {
            await evictSession(victimId, 'reclaimed for another session')
          }
          await victimRuntime?.dispose('reclaimed for another session')
        }
        const created = new SharedBrowserRuntime({
          log,
          executablePath,
          profileRoot,
          profileKind: setting.persistentProfile() ? 'persistent' : 'ephemeral',
          headed,
          viewport: { width: config.width, height: config.height },
          startTimeoutMs: 20_000,
          ...(config.chromiumArgs === undefined ? {} : { chromiumArgs: config.chromiumArgs }),
          onClosed: () => {
            if (runtimes.get(runtimeKey) === created) runtimes.delete(runtimeKey)
          },
        })
        runtimes.set(runtimeKey, created)
        runtime = created
      }

      const session: BrowserSession = new BrowserSession({
        log,
        executablePath,
        profileRoot,
        profileKind: setting.persistentProfile() ? 'persistent' : 'ephemeral',
        headed,
        viewport: { width: config.width, height: config.height },
        quality: setting.quality(),
        startTimeoutMs: 20_000,
        humanIdleMs: setting.humanIdleMs(),
        idleTimeoutMs: setting.idleTimeoutMs(),
        initialUrl: normalizeAddress(config.startUrl) ?? 'about:blank',
        ...(config.chromiumArgs === undefined ? {} : { chromiumArgs: config.chromiumArgs }),
        runtime,
        sink: {
          onFrame(_session, view, frame: Frame) {
            const sockets = viewers.get(agentId)
            if (sockets === undefined || sockets.size === 0) {
              // Chromium waits for this acknowledgement before producing more
              // frames. A frame with no consumer is safe to drop, but never to
              // leave unacknowledged: that would permanently stall the mirror.
              view.ackFrame(frame.frameId)
              return
            }
            const current = encodeScreencastFrame(frame.frameId, frame.jpeg, frame.viewId)
            const legacy = encodeScreencastFrame(frame.frameId, frame.jpeg)
            let delivered = false
            for (const socket of sockets) {
              if (socket.readyState !== 1 || socket.bufferedAmount > 4 * 1024 * 1024) continue
              const payload = (viewerProtocols.get(socket) ?? 1) >= 2 ? current : legacy
              socket.send(payload, { binary: true })
              delivered = true
            }
            // A slow or frozen viewer must not stall every future frame or grow
            // an unbounded Host-side send queue. It receives a later fresh frame.
            if (!delivered) view.ackFrame(frame.frameId)
          },
          onViews(owner) {
            const snapshot = owner.snapshot()
            broadcast(agentId, { t: 'views', views: snapshot.views, activeViewId: snapshot.activeViewId })
            const active = snapshot.views.find(view => view.viewId === snapshot.activeViewId)
            if (active !== undefined) {
              broadcast(agentId, { t: 'nav', viewId: active.viewId, url: active.url, title: active.title, loading: active.loading })
            }
          },
          onRequest(_owner, request) {
            broadcast(agentId, { t: 'request', reason: request.reason, startedAt: request.startedAt })
            notifySessionOpen(agentId, 'request')
          },
          onRequestDone(_owner, outcome) {
            broadcast(agentId, { t: 'request-done', outcome })
          },
          onLease(_owner, transition) {
            broadcast(agentId, {
              t: 'state',
              state: transition.after.state,
              holder: transition.after.holder,
              leaseExpiresAt: transition.after.expiresAt,
            })
          },
          onError(_owner, error) {
            broadcast(agentId, { t: 'error', code: 'browser/error', message: error.message })
          },
        },
      }, () => {
        if (entries.get(agentId)?.session !== session) return
        entries.delete(agentId)
        const sockets = viewers.get(agentId)
        viewers.delete(agentId)
        for (const socket of sockets ?? []) socket.close(1012, 'browser closed')
      })
      entries.set(agentId, { session, runtimeKey, profileRoot })
      return session
    })
  }

  /** Look up the calling Agent's session, or fail with an actionable message. */
  const requireSession = (agentId: string): BrowserSession => {
    const entry = entries.get(agentId)
    if (entry === undefined) throw new Error('no browser is open for this Session; open one from the sidebar, or call browser_open')
    return entry.session
  }

  const bridge = new LegalBridge()
  ctx.effect(() => () => { bridge.dispose() }, 'legal-report: close bridge')
  const render = (input: Parameters<typeof renderStatic>[2], signal: AbortSignal) =>
    renderStatic(executablePath, config.chromiumArgs, input, signal)

  // ---- Agent tools ----
  ctx.inject(['tools'], (toolCtx) => registerTools(toolCtx, {
    log,
    config,
    bridge, render,
    getSession: (agent) => sessionFor(agent, agent.id),
    requireSession: (agentId) => requireSession(agentId),
    executableAvailable: () => executablePath !== undefined,
    onAgentOpen: (agentId) => { notifySessionOpen(agentId, 'agent') },
  }))

  // ---- A human takeover denies browser tools monotonically ----
  ctx.inject(['tools'], (toolsCtx) => {
    toolsCtx.effect(() => toolsCtx.tools.guard((exec) => {
      if (!exec.name.startsWith('browser_')) return undefined
      const agent = exec.agent
      if (agent === undefined) return undefined
      const entry = entries.get(agent.id)
      if (entry === undefined) return undefined
      if (entry.session.allowsAgent) return undefined
      return 'a human is controlling the side-panel browser; wait for them to hand it back'
    }), 'dsh-browser: control guard')
  })

  // ---- Host shutdown must not orphan browsers ----
  // A Chromium left running after the Host exits shows up as a stray window the
  // user has to close by hand, and holds the profile lock for the next launch.
  ctx.effect(() => async () => {
    await Promise.all([...entries.values()].map(entry => entry.session.dispose('the Host shut down')))
    await Promise.all([...runtimes.values()].map(runtime => runtime.dispose('the Host shut down')))
  }, 'dsh-browser: shutdown cleanup')

  // ---- Agent disposal tears its browser down ----
  ctx.on('agent/disposed', ({ agent }) => {
    const entry = entries.get(agent.id)
    if (entry === undefined) return
    entries.delete(agent.id)
    const sockets = viewers.get(agent.id)
    viewers.delete(agent.id)
    for (const socket of sockets ?? []) socket.close(1012, 'Session disposed')
    void entry.session.dispose('the Session was disposed')
  })

  // ---- HTTP status and views ----
  ctx.inject(['connection'], (connectionCtx) => {
    const connection = connectionCtx.connection
    let collecting = false
    connectionCtx.effect(() => connection.fetch.register({
      path: '/api/legal-report/client-bridge', methods: ['GET', 'POST'], requestBody: 'buffered',
      fetch: request => bridge.fetch(request, executablePath !== undefined),
    }), 'legal-report: client bridge')
    connectionCtx.effect(() => connection.fetch.register({
      path: '/api/legal-report/extension.zip', methods: ['GET'], requestBody: 'buffered',
      fetch(request) {
        const legacy = new URL(request.url).searchParams.get('manifest') === 'v2'
        return Promise.resolve(new Response(new Uint8Array(extensionZip(legacy)), { headers: {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="dsh-legal-bridge-${legacy ? 'v2' : 'v3'}.zip"`,
        } }))
      },
    }), 'legal-report: extension')
    connectionCtx.effect(() => connection.fetch.register({
      path: '/api/legal-report/extension-install-guide.pdf', methods: ['GET'], requestBody: 'buffered',
      fetch() {
        const filename = encodeURIComponent('DSH浏览器扩展手动安装教程.pdf')
        return Promise.resolve(new Response(new Uint8Array(extensionInstallGuidePdf()), { headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="DSH-extension-install-guide.pdf"; filename*=UTF-8''${filename}`,
          'Cache-Control': 'public, max-age=3600',
        } }))
      },
    }), 'legal-report: extension install guide')
    connectionCtx.effect(() => connection.fetch.register({
      path: '/api/legal-report/render-static-screenshot', methods: ['POST'], requestBody: 'buffered',
      async fetch(request) {
        try {
          return Response.json(await render(await request.json() as Parameters<typeof render>[0], request.signal))
        } catch (error) {
          log.warn('Static screenshot unavailable', error)
          return Response.json({ ok: false, reason: 'render_failed' }, { status: 422 })
        }
      },
    }), 'legal-report: static screenshot')
    connectionCtx.effect(() => connection.fetch.register({
      path: '/api/legal-report/browser-collect', methods: ['POST'], requestBody: 'buffered',
      async fetch(request) {
        if (collecting) return Response.json({ ok: false, errorCode: 'BROWSER_BUSY' }, { status: 409 })
        collecting = true
        try {
          const input = await request.json() as CollectRequest
          const session = await sessionFor({ id: 'legal-report' }, 'legal-report')
          const result = await session.withBusy(() => collectPage(session, input, request.signal))
          return Response.json(result, { headers: { 'Cache-Control': 'no-store' } })
        } catch (error) {
          log.warn('Legal report collection failed', error)
          return Response.json({ ok: false, errorCode: executablePath ? 'COLLECTION_FAILED' : 'NO_CHROMIUM' }, { status: 422 })
        } finally { collecting = false }
      },
    }), 'legal-report: page collection')
    connectionCtx.effect(() => connection.fetch.register({
      path: ROUTE_STATUS,
      methods: ['GET'],
      requestBody: 'buffered',
      async fetch(request) {
        const agentId = new URL(request.url).searchParams.get('agentId') ?? ''
        const status = statusFor(agentId)
        if (status === undefined) return Response.json({ protocol: 1, version: VERSION, state: 'idle', views: [], watching: 0, runs: { active: runtimes.size, max: config.maxSessions } })
        return Response.json(status)
      },
    }), 'dsh-browser: status route')
    connectionCtx.effect(() => connection.fetch.register({
      path: ROUTE_VIEWS,
      methods: ['GET'],
      requestBody: 'buffered',
      async fetch(request) {
        const agentId = new URL(request.url).searchParams.get('agentId') ?? ''
        const status = statusFor(agentId)
        return Response.json({ views: status?.views ?? [], activeViewId: status?.activeViewId })
      },
    }), 'dsh-browser: views route')
    connectionCtx.effect(() => connection.fetch.register({
      path: ROUTE_PROFILE,
      methods: ['POST'],
      requestBody: 'buffered',
      async fetch(request) {
        const body = await request.json().catch(() => ({})) as { agentId?: string; action?: string }
        if (body.agentId === undefined || body.action !== 'clear') return new Response('bad request', { status: 400 })
        const targetRoot = entries.get(body.agentId)?.profileRoot
        const toClose = targetRoot === undefined
          ? (entries.has(body.agentId) ? [body.agentId] : [])
          : [...entries].filter(([, entry]) => entry.profileRoot === targetRoot).map(([id]) => id)
        for (const id of toClose) {
          const entry = entries.get(id)
          if (entry === undefined) continue
          entries.delete(id)
          const sockets = viewers.get(id)
          viewers.delete(id)
          for (const socket of sockets ?? []) socket.close(1012, 'profile cleared')
          await entry.session.dispose('profile cleared')
        }
        if (targetRoot !== undefined) {
          for (const [key, runtime] of [...runtimes]) {
            if (runtime.profileRoot !== targetRoot) continue
            runtimes.delete(key)
            await runtime.dispose('profile cleared')
          }
        }
        await profiles.clear(body.agentId)
        return Response.json({ cleared: true })
      },
    }), 'dsh-browser: profile route')
  })

  // ---- The screencast and input websocket ----
  ctx.inject(['webServer', 'connection', 'agents'], (webCtx) => {
    const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 })
    webCtx.effect(() => () => {
      eventSubscribers.clear()
      for (const socket of wss.clients) socket.terminate()
      wss.close()
    }, 'dsh-browser: socket cleanup')
    webCtx.effect(() => webCtx.webServer.registerUpgrade({
      path: WS_PATH,
      handler: (req, socket, head) => {
        const rejection = webCtx.connection.requestRejection(req)
        if (rejection !== undefined) {
          socket.end(`HTTP/1.1 ${rejection} ${rejection === 401 ? 'Unauthorized' : 'Forbidden'}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
          return
        }
        wss.handleUpgrade(req, socket, head, (ws) => {
          const url = new URL(req.url ?? '/', 'http://dsh.invalid')
          if (url.searchParams.get('mode') === 'events') {
            handleEventSubscriber(ws)
            return
          }
          const agentId = url.searchParams.get('agentId') ?? ''
          void handleViewer(ws, agentId)
        })
      },
    }), 'dsh-browser: screencast upgrade')

    const handleEventSubscriber = (ws: WebSocket): void => {
      eventSubscribers.add(ws)
      ws.on('close', () => { eventSubscribers.delete(ws) })
      ws.on('error', (error) => {
        eventSubscribers.delete(ws)
        log.debug('event subscriber socket error', error)
      })
      for (const [id, entry] of entries) {
        if (id === 'legal-report' || entry.session.pendingRequest === undefined) continue
        if (ws.readyState === 1) {
          ws.send(JSON.stringify({ t: 'session-open', agentId: id, reason: 'request' } satisfies BrowserEventFrame))
        }
      }
    }

    const handleViewer = async (ws: WebSocket, agentId: string): Promise<void> => {
      if (agentId === '') { ws.close(4400, 'agentId is required'); return }
      const agent = agentId === 'legal-report' && entries.has(agentId)
        ? { id: agentId } : webCtx.agents.get(agentId as never)
      if (agent === undefined) { ws.close(4404, 'unknown Session'); return }
      // Frames can arrive while Chromium starts, which takes seconds. Attaching the
      // listener only after that wait dropped every early resize — the viewer kept
      // a padded canvas and clicks landed away from the pointer.
      const early: string[] = []
      let live = false
      const onEarly = (raw: RawData): void => { if (!live) early.push(raw.toString()) }
      ws.on('message', onEarly)

      let session: BrowserSession
      let sockets: Set<WebSocket> | undefined
      try {
        session = await sessionFor(agent, agentId)
        // Register before starting the screencast. The first frame can arrive
        // synchronously with startScreencast; dropping it would leave Chromium
        // waiting forever for an ACK that the viewer never had a chance to send.
        sockets = viewers.get(agentId) ?? new Set<WebSocket>()
        viewers.set(agentId, sockets)
        sockets.add(ws)
        viewerProtocols.set(ws, 1)
        await session.attachViewer()
        if (ws.readyState !== 1) {
          sockets.delete(ws)
          if (sockets.size === 0) viewers.delete(agentId)
          session.detachViewer()
          return
        }
      } catch (error) {
        if (sockets !== undefined) {
          sockets.delete(ws)
          if (sockets.size === 0) viewers.delete(agentId)
        }
        if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'error', code: 'browser/start', message: describe(error) } satisfies ServerFrame))
        ws.close()
        return
      }
      const snapshot = session.snapshot()
      ws.send(JSON.stringify({
        t: 'ready',
        proto: 2,
        state: snapshot.lease.state,
        views: snapshot.views,
        activeViewId: snapshot.activeViewId,
        viewport: snapshot.viewport,
        request: snapshot.lease.state === 'human' ? session.pendingRequest : undefined,
      } satisfies ServerFrame))

      ws.on('close', () => {
        sockets.delete(ws)
        if (sockets.size === 0) {
          viewers.delete(agentId)
          session.detachViewer()
        }
      })
      ws.on('error', (error) => { log.debug('viewer socket error', error) })
      ws.off('message', onEarly)
      live = true
      ws.on('message', async (raw) => {
        let frame: ClientFrame
        try {
          frame = JSON.parse(raw.toString()) as ClientFrame
        } catch {
          return
        }
        try {
          await handleClientFrame(session, ws, frame)
        } catch (error) {
          ws.send(JSON.stringify({ t: 'error', code: 'browser/failed', message: describe(error) } satisfies ServerFrame))
        }
      })
      // Replay what arrived during startup, in order, once the handler is ready.
      for (const raw of early) {
        try {
          await handleClientFrame(session, ws, JSON.parse(raw) as ClientFrame)
        } catch { /* a frame that cannot apply is dropped, as it would be live */ }
      }
    }

    const handleClientFrame = async (session: BrowserSession, ws: WebSocket, frame: ClientFrame): Promise<void> => {
      const view = session.activeView
      if (['navigate', 'back', 'forward', 'reload', 'view', 'mouse', 'wheel', 'key', 'text'].includes(frame.t) && !session.allowsHuman) {
        ws.send(JSON.stringify({ t: 'error', code: 'control/denied', message: 'the Agent holds the browser; take control first' } satisfies ServerFrame))
        return
      }
      switch (frame.t) {
        case 'hello':
          if (frame.proto !== 1 && frame.proto !== 2) ws.close(4400, 'protocol mismatch')
          else viewerProtocols.set(ws, frame.proto)
          break
        case 'ack':
          view?.ackFrame(frame.frameId)
          break
        case 'resize': {
          await session.resize({ width: frame.cssWidth, height: frame.cssHeight }, frame.devicePixelRatio ?? 1)
          const viewport = session.snapshot().viewport
          ws.send(JSON.stringify({ t: 'viewport', width: viewport.width, height: viewport.height } satisfies ServerFrame))
          break
        }
        case 'navigate': {
          const url = normalizeAddress(frame.url)
          if (url === undefined) {
            ws.send(JSON.stringify({ t: 'error', code: 'address/rejected', message: 'only http and https addresses are supported' } satisfies ServerFrame))
            return
          }
          await view?.navigate(url)
          break
        }
        case 'back': await view?.back(); break
        case 'forward': await view?.forward(); break
        case 'reload': await view?.reload(); break
        case 'control':
          if (frame.action === 'take') await session.claimHuman()
          else session.releaseToAgent()
          break
        case 'human-done':
          // "Done" always hands control back, whether or not the Agent had asked
          // for help; finishing only the request would leave the human holding
          // the lease forever.
          session.finishHumanRequest('released')
          session.releaseToAgent()
          break
        case 'view':
          if (frame.action === 'create') await session.createView('about:blank')
          else if (frame.action === 'close' && frame.viewId !== undefined) await session.closeView(frame.viewId)
          else if (frame.action === 'select' && frame.viewId !== undefined) await session.selectView(frame.viewId)
          break
        case 'mouse':
        case 'wheel':
        case 'key':
        case 'text': {
          session.touchHuman()
          if (frame.t === 'mouse') await view?.mouse(frame)
          else if (frame.t === 'wheel') await view?.wheel(frame)
          else if (frame.t === 'key') await view?.key(frame)
          else await view?.insertText(frame.text)
          break
        }
        default:
          break
      }
    }
  })
}

/** Turn a thrown value into a message a user can act on. */
function describe(error: unknown): string {
  if (error instanceof LaunchError) return `${error.message} — ${error.hint}`
  if (error instanceof Error) return error.message
  return String(error)
}
