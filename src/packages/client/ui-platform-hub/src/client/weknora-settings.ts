/**
 * WeKnora settings data face: reads and writes the per-account configuration the
 * portal keeps for this browser session.
 *
 * The portal is same-origin with the DSH web app and is the only writer of the
 * profile block that inserts the WeKnora plugin, so this face needs one HTTP
 * read and one HTTP write instead of a Host Remote namespace. A successful save
 * rewrites this account's profile and the plugin row reloads through profile
 * HMR, which is why the page never asks for a container restart.
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type { WeKnoraConfigView, WeKnoraSaveInput, WeKnoraSettingsState } from './contract.ts'
import { portalCsrfToken, portalFailure } from './portal-endpoint.ts'

/** Portal endpoint serving this account's configuration. */
const ENDPOINT = '/_dsh/weknora'

/** WeKnora settings source plus the operations the page offers. */
export interface WeKnoraSettings {
  /** Snapshot source bound to the page's `useWeKnora` hook. */
  readonly source: HostObservable<WeKnoraSettingsState>
  /** Read the configuration again. */
  reload(): void
  /** Persist one edit and refresh the snapshot. */
  save(input: WeKnoraSaveInput): Promise<void>
  /** Stop publishing late answers. */
  dispose(): void
}

/**
 * Build the settings data face over the portal endpoint.
 * @param report - diagnostic sink for failed reads and writes.
 * @returns the handle owned by the plugin's effect.
 */
export function createWeKnoraSettings(report: (error: unknown) => void): WeKnoraSettings {
  const listeners = new Set<() => void>()
  let snapshot: WeKnoraSettingsState = {
    status: 'loading',
    baseUrl: '',
    tenantId: '',
    agentId: '',
    knowledgeBaseIds: [],
    keyConfigured: false,
    saving: false,
    notice: undefined,
    error: undefined,
  }
  let disposed = false
  let readSequence = 0
  const publish = (next: WeKnoraSettingsState): void => {
    snapshot = next
    for (const listener of [...listeners]) listener()
  }
  const source: HostObservable<WeKnoraSettingsState> = {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
  const read = async (): Promise<void> => {
    const sequence = ++readSequence
    try {
      const response = await fetch(ENDPOINT, { credentials: 'include', headers: { Accept: 'application/json' } })
      if (disposed || sequence !== readSequence) return
      if (!response.ok) throw new Error(await portalFailure(response))
      const view = await response.json() as WeKnoraConfigView
      if (disposed || sequence !== readSequence) return
      publish({
        status: 'ready',
        baseUrl: view.baseUrl,
        tenantId: view.tenantId,
        agentId: view.agentId,
        knowledgeBaseIds: view.knowledgeBaseIds,
        keyConfigured: view.keyConfigured,
        saving: false,
        notice: undefined,
        error: undefined,
      })
    } catch (error: unknown) {
      if (disposed || sequence !== readSequence) return
      report(error)
      publish({
        ...snapshot,
        status: 'error',
        saving: false,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
  const save = async (input: WeKnoraSaveInput): Promise<void> => {
    if (snapshot.saving) return
    publish({ ...snapshot, saving: true, notice: undefined, error: undefined })
    try {
      const response = await fetch(ENDPOINT, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': portalCsrfToken() },
        body: JSON.stringify(input),
      })
      if (disposed) return
      if (!response.ok) throw new Error(await portalFailure(response))
      await read()
      if (disposed) return
      // `read` publishes the stored values; this adds the outcome the page announces.
      publish({ ...snapshot, saving: false, notice: input.baseUrl.trim() === '' ? 'cleared' : 'saved' })
    } catch (error: unknown) {
      if (disposed) return
      report(error)
      publish({
        ...snapshot,
        saving: false,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
  void read()
  return {
    source,
    reload: () => { void read() },
    save,
    dispose: () => {
      disposed = true
      listeners.clear()
    },
  }
}
