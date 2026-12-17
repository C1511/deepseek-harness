/**
 * Session-level browser notifications: auto-open or reveal the right-Sidebar
 * browser tab when the Agent launches a browser or asks for human takeover.
 * @module dsh-browser/client/events
 */
import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionWebSocket } from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { WS_PATH, type BrowserEventFrame } from '../shared/protocol.ts'
import { TAB_KIND } from './definition.ts'

/** Minimal sidebar surface needed to open or reveal a session's browser tab. */
export type BrowserSidebar = Pick<
  Context['sidebarRight'],
  'tabsIn' | 'openTabIn' | 'mounted' | 'isExpanded' | 'toggleExpanded' | 'active' | 'focus'
>

/** Options for {@link watchBrowserEvents}. */
export interface WatchBrowserEventsOptions {
  readonly openSocket: (path: string) => ConnectionWebSocket
  readonly onSessionOpen: (frame: Extract<BrowserEventFrame, { t: 'session-open' }>) => void
  readonly retryDelayMs?: (attempt: number) => number
}

/**
 * Open or reveal the browser tab for `agentId` without duplicating tabs.
 * @param sidebarRight - Right-Sidebar controller.
 * @param agentId - Target Session id.
 */
export function revealBrowserTab(sidebarRight: BrowserSidebar, agentId: string): void {
  const sessionId = agentId as SessionId
  const existing = sidebarRight.tabsIn(sessionId).find((tab) => tab.kind === TAB_KIND)
  if (existing === undefined) {
    sidebarRight.openTabIn(sessionId, TAB_KIND)
    return
  }
  if (sidebarRight.mounted.getSnapshot() !== sessionId) return
  if (!sidebarRight.isExpanded()) sidebarRight.toggleExpanded()
  if (sidebarRight.active()?.id !== existing.id) sidebarRight.focus(existing.id)
}

/**
 * Subscribe to Host browser lifecycle events over `${WS_PATH}?mode=events`.
 * Never launches Chromium; reconnects with bounded backoff when closed.
 * @param options - Socket factory and event callback.
 * @returns Disposer closing the socket and cancelling reconnects.
 */
export function watchBrowserEvents(options: WatchBrowserEventsOptions): () => void {
  const retryDelay = options.retryDelayMs ?? ((attempt) => Math.min(10_000, 1000 * attempt))
  let disposed = false
  let retry = 0
  let socket: ConnectionWebSocket | null = null
  let timer: ReturnType<typeof setTimeout> | undefined

  const scheduleReconnect = (): void => {
    if (disposed || timer !== undefined) return
    retry++
    timer = setTimeout(() => {
      timer = undefined
      connect()
    }, retryDelay(retry))
  }

  const connect = (): void => {
    if (disposed) return
    let next: ConnectionWebSocket
    try {
      next = options.openSocket(`${WS_PATH}?mode=events`)
    } catch {
      scheduleReconnect()
      return
    }
    socket = next
    next.addEventListener('open', () => {
      if (disposed || socket !== next) return
      retry = 0
    })
    next.addEventListener('message', (event) => {
      if (disposed || socket !== next || typeof event.data !== 'string') return
      let frame: BrowserEventFrame
      try {
        frame = JSON.parse(event.data) as BrowserEventFrame
      } catch {
        return
      }
      if (frame.t === 'session-open' && typeof frame.agentId === 'string' && frame.agentId !== '') {
        options.onSessionOpen(frame)
      }
    })
    next.addEventListener('close', () => {
      if (disposed || socket !== next) return
      socket = null
      scheduleReconnect()
    })
    next.addEventListener('error', () => {
      if (socket === next) next.close()
    })
  }

  connect()
  return () => {
    disposed = true
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
    socket?.close()
    socket = null
  }
}
