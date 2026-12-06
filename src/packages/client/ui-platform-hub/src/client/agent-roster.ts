/**
 * Agent preset roster: one Remote read flattened into the page's snapshot.
 * The roster is a small, slow-moving fact, so the page reads it on load and
 * on demand instead of holding a stream open.
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client'
import type { AgentCard, AgentRosterSnapshot } from './contract.ts'

/** Roster source plus its read trigger. */
export interface AgentRoster {
  /** Snapshot source bound to the page's `useRoster` hook. */
  readonly source: HostObservable<AgentRosterSnapshot>
  /** Read the roster again. */
  refresh(): void
}

/**
 * Build the agent roster over the current transport.
 * @param remote - generated Remote namespaces this roster reads.
 * @param report - diagnostic sink for request failures.
 * @returns the roster handle owned by the plugin's effect.
 */
export function createAgentRoster(
  remote: Pick<ClientRemote, 'agentPresets'>,
  report: (error: unknown) => void,
): AgentRoster {
  const listeners = new Set<() => void>()
  let snapshot: AgentRosterSnapshot = { status: 'loading', presets: [] }
  const publish = (next: AgentRosterSnapshot): void => {
    snapshot = next
    for (const listener of [...listeners]) listener()
  }
  let generation = 0
  const load = async (): Promise<void> => {
    const current = ++generation
    publish({ status: 'loading', presets: snapshot.presets })
    try {
      const result = await remote.agentPresets.list()
      if (current !== generation) return
      if (!result.ok) {
        publish({ status: 'error', presets: [], message: `${result.error.code}: ${result.error.message}` })
        return
      }
      const presets: AgentCard[] = result.value.presets.map(row => ({
        id: row.id,
        isDefault: row.isDefault,
        ...row.name === undefined ? {} : { name: row.name },
        ...row.description === undefined ? {} : { description: row.description },
        ...row.broken === undefined ? {} : { broken: row.broken },
      }))
      publish({ status: 'ready', presets })
    } catch (error: unknown) {
      if (current !== generation) return
      publish({ status: 'error', presets: snapshot.presets, message: String(error) })
      report(error)
    }
  }
  void load()
  return {
    source: {
      getSnapshot: () => snapshot,
      subscribe: (listener) => {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
    },
    refresh() { void load() },
  }
}
