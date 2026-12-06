/**
 * MCP server catalog: one reconnecting Remote stream flattened into the
 * page's snapshot, plus the probe and restart operations the page exposes.
 * The stream is opened once for the plugin's lifetime; the page subscribes
 * through the injected source.
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type { ClientRemote, McpManagedServerStatus, McpManagedServerView } from '@deepseek-ai/dsh-api-remotes/client'
import type { McpCatalogSnapshot, McpProbeOutcome, McpServerCard, McpServerState } from './contract.ts'

/** Flatten a Host status into the page's display state. */
function stateOf(status: McpManagedServerStatus): McpServerState {
  switch (status.state) {
    case 'connected': return 'connected'
    case 'connecting': return 'connecting'
    case 'reconnecting': return 'reconnecting'
    case 'waiting-credentials': return 'waiting'
    case 'closed': return 'closed'
    case 'disabled': return 'disabled'
    case 'failed': return 'failed'
  }
}

/** Diagnostic text the Host attached to one status, when any. */
function detailOf(status: McpManagedServerStatus): string | undefined {
  if ('lastError' in status && typeof status.lastError === 'string') return status.lastError
  if (status.state === 'failed' && 'result' in status) return status.result.cleanupError ?? status.reason
  if (status.state === 'failed') return status.reason
  return undefined
}

/** Map one Host server view onto the page's row. */
function toCard(view: McpManagedServerView): McpServerCard {
  const status = view.status
  const detail = detailOf(status)
  return {
    name: view.name,
    configured: view.configured,
    state: stateOf(status),
    ...status.state === 'connected' ? { toolCount: status.toolCount } : {},
    ...status.state === 'connecting' || status.state === 'reconnecting' ? { attempt: status.attempt } : {},
    ...status.state === 'reconnecting' ? { maxAttempts: status.maxAttempts } : {},
    ...detail === undefined ? {} : { detail },
  }
}

/** Catalog source plus the operations the MCP page offers. */
export interface McpCatalog {
  /** Snapshot source bound to the page's `useCatalog` hook. */
  readonly source: HostObservable<McpCatalogSnapshot>
  /** Probe one server for a management surface. */
  probe(name: string, signal: AbortSignal): Promise<McpProbeOutcome>
  /** Restart one server; false reports a failed request. */
  restart(name: string): Promise<boolean>
  /** Ask the stream to open a fresh generation. */
  refresh(): void
  /** Stop the stream and drop every subscriber. */
  dispose(): Promise<void>
}

/**
 * Build the MCP catalog over the current transport.
 * @param remote - generated Remote namespaces this catalog reads.
 * @param report - diagnostic sink for stream and request failures.
 * @returns the catalog handle owned by the plugin's effect.
 */
export function createMcpCatalog(
  remote: Pick<ClientRemote, '$stream' | 'mcpManager'>,
  report: (error: unknown) => void,
): McpCatalog {
  const listeners = new Set<() => void>()
  let snapshot: McpCatalogSnapshot = { status: 'loading', servers: [] }
  const publish = (next: McpCatalogSnapshot): void => {
    snapshot = next
    for (const listener of [...listeners]) listener()
  }
  const source: HostObservable<McpCatalogSnapshot> = {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
  const stream = remote.$stream<McpManagedServerView[]>({
    name: 'platform hub MCP catalog',
    open: signal => remote.mcpManager.watch(signal),
    ended: () => new Error('platform hub MCP catalog stream ended'),
    carrierFailed: (error) => {
      publish({ status: 'error', servers: snapshot.servers, message: String(error) })
    },
  })
  let stopped = false
  void (async () => {
    try {
      for await (const frame of stream) {
        if (stopped) return
        frame.accept()
        publish({ status: 'ready', servers: frame.value.map(toCard) })
      }
    } catch (error: unknown) {
      if (stopped) return
      publish({ status: 'error', servers: snapshot.servers, message: String(error) })
      report(error)
    }
  })()
  return {
    source,
    async probe(name, signal) {
      try {
        const result = await remote.mcpManager.probe(name, signal)
        if (!result.ok) return { ok: false, stage: 'connect', message: `${result.error.code}: ${result.error.message}` }
        const value = result.value
        if (!value.ok) return { ok: false, stage: value.stage, message: value.message }
        return { ok: true, tools: value.toolNames, truncated: value.truncated, durationMs: value.durationMs }
      } catch (error: unknown) {
        report(error)
        return { ok: false, stage: 'connect', message: String(error) }
      }
    },
    async restart(name) {
      try {
        const result = await remote.mcpManager.restart(name)
        return result.ok
      } catch (error: unknown) {
        report(error)
        return false
      }
    },
    refresh() {
      stream.restart()
    },
    async dispose() {
      stopped = true
      listeners.clear()
      await stream.dispose()
    },
  }
}
