/**
 * Sign-in devices data face: lists and revokes the portal sessions of the
 * signed-in account over the same-origin `/_dsh/sessions` endpoint.
 *
 * The portal owns those sessions, so this face needs one HTTP read and one HTTP
 * write; nothing travels through a Host Remote namespace.
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type { AccountDevice, AccountDevicesState } from './contract.ts'
import { portalCsrfToken, portalFailure } from './portal-endpoint.ts'

/** Portal endpoint serving this account's sessions. */
const ENDPOINT = '/_dsh/sessions'

/** Response of either method: the list after the operation. */
interface DevicesView {
  readonly sessions?: readonly AccountDevice[]
}

/** Devices source plus the operations the page offers. */
export interface AccountDevices {
  /** Snapshot source bound to the page's `useAccountDevices` hook. */
  readonly source: HostObservable<AccountDevicesState>
  /** Read the session list again. */
  reload(): void
  /** End one device, or every device but this one. */
  revoke(input: { readonly id?: string; readonly all?: boolean }): Promise<void>
  /** Stop publishing late answers. */
  dispose(): void
}

/**
 * Build the devices data face over the portal endpoint.
 * @param report - diagnostic sink for failed reads and writes.
 * @returns the handle owned by the plugin's effect.
 */
export function createAccountDevices(report: (error: unknown) => void): AccountDevices {
  const listeners = new Set<() => void>()
  let snapshot: AccountDevicesState = { status: 'loading', devices: [], saving: false, notice: undefined, error: undefined }
  let disposed = false
  let readSequence = 0
  const publish = (next: AccountDevicesState): void => {
    snapshot = next
    for (const listener of [...listeners]) listener()
  }
  const source: HostObservable<AccountDevicesState> = {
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
      const view = await response.json() as DevicesView
      if (disposed || sequence !== readSequence) return
      publish({ status: 'ready', devices: view.sessions ?? [], saving: false, notice: undefined, error: undefined })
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
  const revoke = async (input: { readonly id?: string; readonly all?: boolean }): Promise<void> => {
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
      const view = await response.json() as DevicesView
      if (disposed) return
      publish({ status: 'ready', devices: view.sessions ?? [], saving: false, notice: 'revoked', error: undefined })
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
    revoke,
    dispose: () => {
      disposed = true
      listeners.clear()
    },
  }
}
