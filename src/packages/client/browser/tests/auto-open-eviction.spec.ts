/** Single-slot eviction ranking, busy tracking, and client auto-open behavior. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ConnectionWebSocket, ConnectionWebSocketEventMap } from '@deepseek-ai/dsh-client-connection/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TabId, TabRecord } from '@deepseek-ai/dsh-client-ui-dockkit'
import { selectEvictionCandidate } from '../src/host/index.ts'
import { BrowserSession, type SessionOptions } from '../src/host/session.ts'
import { revealBrowserTab, watchBrowserEvents, type BrowserSidebar } from '../src/client/events.ts'
import { TAB_KIND, tabDefinition } from '../src/client/definition.ts'
import { en, zh } from '../src/client/locales.ts'
import { WS_PATH } from '../src/shared/protocol.ts'

class FakeSocket implements ConnectionWebSocket {
  readyState = 0
  readonly sent: string[] = []
  closed = false
  private readonly listeners = new Map<string, Set<(event: unknown) => void>>()

  send(data: string): void {
    this.sent.push(data)
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.readyState = 3
    this.emit('close', {})
  }

  addEventListener<Event extends keyof ConnectionWebSocketEventMap>(
    event: Event,
    listener: (event: ConnectionWebSocketEventMap[Event]) => void,
  ): void {
    const set = this.listeners.get(event) ?? new Set()
    set.add(listener as (event: unknown) => void)
    this.listeners.set(event, set)
  }

  removeEventListener<Event extends keyof ConnectionWebSocketEventMap>(
    event: Event,
    listener: (event: ConnectionWebSocketEventMap[Event]) => void,
  ): void {
    this.listeners.get(event)?.delete(listener as (event: unknown) => void)
  }

  emit(event: keyof ConnectionWebSocketEventMap, payload: unknown): void {
    if (event === 'open') this.readyState = 1
    if (event === 'close') this.readyState = 3
    for (const listener of [...(this.listeners.get(event) ?? [])]) listener(payload)
  }
}

function makeSession(): BrowserSession {
  const options: SessionOptions = {
    log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    sink: {
      onFrame: vi.fn(), onViews: vi.fn(), onRequest: vi.fn(), onRequestDone: vi.fn(), onLease: vi.fn(), onError: vi.fn(),
    },
    executablePath: '/unused/chromium',
    profileRoot: '/unused/profile',
    profileKind: 'ephemeral',
    headed: false,
    viewport: { width: 1280, height: 800 },
    quality: 62,
    startTimeoutMs: 5000,
    humanIdleMs: 600_000,
    idleTimeoutMs: 0,
    initialUrl: 'about:blank',
  }
  return new BrowserSession(options)
}

function makeSidebar(opts: {
  mounted?: string
  expanded?: boolean
  activeTabId?: string
  tabs?: Record<string, TabRecord[]>
}): BrowserSidebar {
  const tabs = opts.tabs ?? {}
  return {
    tabsIn: vi.fn((sessionId: SessionId) => tabs[sessionId] ?? []),
    openTabIn: vi.fn(),
    mounted: {
      getSnapshot: () => opts.mounted as SessionId | undefined,
      subscribe: () => () => {},
    },
    isExpanded: vi.fn(() => opts.expanded ?? false),
    toggleExpanded: vi.fn(),
    active: vi.fn(() => (opts.activeTabId === undefined
      ? undefined
      : { id: opts.activeTabId as TabId, kind: TAB_KIND, contentId: 'page', title: 'Browser' })),
    focus: vi.fn(),
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('selectEvictionCandidate', () => {
  it('refuses to evict busy or human-controlled sessions and never evicts the requester', () => {
    const result = selectEvictionCandidate([
      { agentId: 'requester', isBusy: false, allowsAgent: true, watchers: 0, lastActivity: 1 },
      { agentId: 'busy', isBusy: true, allowsAgent: true, watchers: 0, lastActivity: 2 },
      { agentId: 'human', isBusy: false, allowsAgent: false, watchers: 1, lastActivity: 3 },
    ], 'requester')
    expect(result).toBeUndefined()
  })

  it('prefers unwatched sessions over watched ones, then least recently active', () => {
    const result = selectEvictionCandidate([
      { agentId: 'watched-old', isBusy: false, allowsAgent: true, watchers: 1, lastActivity: 10 },
      { agentId: 'unwatched-newer', isBusy: false, allowsAgent: true, watchers: 0, lastActivity: 200 },
      { agentId: 'unwatched-older', isBusy: false, allowsAgent: true, watchers: 0, lastActivity: 100 },
    ], 'requester')
    expect(result).toBe('unwatched-older')
  })

  it('falls back to evicting an idle watched session when no unwatched session exists', () => {
    const result = selectEvictionCandidate([
      { agentId: 'watched-newer', isBusy: false, allowsAgent: true, watchers: 1, lastActivity: 200 },
      { agentId: 'watched-older', isBusy: false, allowsAgent: true, watchers: 2, lastActivity: 50 },
    ], 'requester')
    expect(result).toBe('watched-older')
  })
})

describe('BrowserSession.withBusy', () => {
  it('tracks busy state across both resolved and rejected work', async () => {
    const session = makeSession()
    expect(session.isBusy).toBe(false)
    let inside = false
    await session.withBusy(async () => {
      inside = session.isBusy
    })
    expect(inside).toBe(true)
    expect(session.isBusy).toBe(false)

    await expect(session.withBusy(async () => {
      expect(session.isBusy).toBe(true)
      throw new Error('boom')
    })).rejects.toThrow('boom')
    expect(session.isBusy).toBe(false)
    await session.dispose('test complete')
  })
})

describe('revealBrowserTab', () => {
  it('opens a new browser tab when the session has none', () => {
    const sidebar = makeSidebar({ mounted: 'session-1', expanded: false })
    revealBrowserTab(sidebar, 'session-1')
    expect(sidebar.openTabIn).toHaveBeenCalledWith('session-1', TAB_KIND)
    expect(sidebar.toggleExpanded).not.toHaveBeenCalled()
    expect(sidebar.focus).not.toHaveBeenCalled()
  })

  it('expands and focuses an existing browser tab without opening a duplicate', () => {
    const existing: TabRecord = { id: 'tab-browser' as TabId, kind: TAB_KIND, contentId: 'page', title: 'Browser' }
    const sidebar = makeSidebar({
      mounted: 'session-1',
      expanded: false,
      activeTabId: 'tab-other',
      tabs: { 'session-1': [existing] },
    })
    revealBrowserTab(sidebar, 'session-1')
    expect(sidebar.openTabIn).not.toHaveBeenCalled()
    expect(sidebar.toggleExpanded).toHaveBeenCalledOnce()
    expect(sidebar.focus).toHaveBeenCalledWith('tab-browser')
  })

  it('is a no-op when the browser tab is already expanded and active', () => {
    const existing: TabRecord = { id: 'tab-browser' as TabId, kind: TAB_KIND, contentId: 'page', title: 'Browser' }
    const sidebar = makeSidebar({
      mounted: 'session-1',
      expanded: true,
      activeTabId: 'tab-browser',
      tabs: { 'session-1': [existing] },
    })
    revealBrowserTab(sidebar, 'session-1')
    expect(sidebar.openTabIn).not.toHaveBeenCalled()
    expect(sidebar.toggleExpanded).not.toHaveBeenCalled()
    expect(sidebar.focus).not.toHaveBeenCalled()
  })
})

describe('watchBrowserEvents', () => {
  it('subscribes on ?mode=events, delivers session-open frames, reconnects, and disposes cleanly', async () => {
    vi.useFakeTimers()
    const sockets: FakeSocket[] = []
    const paths: string[] = []
    const received: { agentId: string; reason: 'agent' | 'request' }[] = []

    const dispose = watchBrowserEvents({
      openSocket: (path) => {
        paths.push(path)
        const socket = new FakeSocket()
        sockets.push(socket)
        return socket
      },
      onSessionOpen: (frame) => { received.push({ agentId: frame.agentId, reason: frame.reason }) },
      retryDelayMs: () => 500,
    })

    expect(paths).toEqual([`${WS_PATH}?mode=events`])
    sockets[0]!.emit('open', {})
    sockets[0]!.emit('message', { data: JSON.stringify({ t: 'session-open', agentId: 's-1', reason: 'agent' }) })
    sockets[0]!.emit('message', { data: 'not-json' })
    sockets[0]!.emit('message', { data: JSON.stringify({ t: 'session-open', agentId: '', reason: 'request' }) })
    expect(received).toEqual([{ agentId: 's-1', reason: 'agent' }])

    sockets[0]!.emit('close', {})
    await vi.advanceTimersByTimeAsync(500)
    expect(sockets).toHaveLength(2)

    sockets[1]!.emit('open', {})
    sockets[1]!.emit('message', { data: JSON.stringify({ t: 'session-open', agentId: 's-2', reason: 'request' }) })
    expect(received).toEqual([
      { agentId: 's-1', reason: 'agent' },
      { agentId: 's-2', reason: 'request' },
    ])

    dispose()
    expect(sockets[1]!.closed).toBe(true)
    await vi.advanceTimersByTimeAsync(2000)
    expect(sockets).toHaveLength(2)
  })
})

describe('browser tab definition and copy', () => {
  it('keeps a single browser tab per session and includes reassigned copy', () => {
    const def = tabDefinition(((key: keyof typeof zh) => zh[key]) as never)
    expect(def.multiple).toBe(false)
    expect(zh['state.reassigned']).toBeTruthy()
    expect(en['state.reassigned']).toBeTruthy()
  })
})
