/**
 * Browser-facing contracts of the platform hub: the JSON-compatible data the
 * pages render, and the inject faces the plugin's `apply` supplies. Host
 * Remote payloads are mapped into these shapes at the plugin boundary so the
 * pages never depend on a Host package's types.
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { SessionId } from '@deepseek-ai/dsh-api-remotes/client'

/** Connection state of one managed MCP server, flattened for display. */
export type McpServerState =
  | 'connected'
  | 'connecting'
  | 'reconnecting'
  | 'failed'
  | 'disabled'
  | 'waiting'
  | 'closed'

/** One MCP server row. */
export interface McpServerCard {
  /** Server key: the configured entry name or the plugin registration name. */
  readonly name: string
  /** Whether a configured or registered entry still exists. */
  readonly configured: boolean
  /** Flattened connection state. */
  readonly state: McpServerState
  /** Tools registered by the live generation, when connected. */
  readonly toolCount?: number
  /** Current attempt number, when connecting or reconnecting. */
  readonly attempt?: number
  /** Attempt budget of the current outage, when reconnecting. */
  readonly maxAttempts?: number
  /** Diagnostic text the Host published with the state, when any. */
  readonly detail?: string
}

/** The MCP catalog as the page renders it. */
export interface McpCatalogSnapshot {
  /** Arrival lifecycle of the server list. */
  readonly status: 'loading' | 'ready' | 'error'
  /** Current server rows, retained across a reconnect failure. */
  readonly servers: readonly McpServerCard[]
  /** Diagnostic text of a failed read, when any. */
  readonly message?: string
}

/** One successful probe. */
export interface McpProbeSuccess {
  readonly ok: true
  /** Raw tool names the server advertised. */
  readonly tools: readonly string[]
  /** Whether the Host capped the tool list. */
  readonly truncated: boolean
  /** Whole-probe duration in milliseconds, excluding cleanup. */
  readonly durationMs: number
}

/** One failed probe, attributed to the stage that raised it. */
export interface McpProbeFailure {
  readonly ok: false
  /** Stage that failed. */
  readonly stage: 'connect' | 'list'
  /** Diagnostic text of the failure. */
  readonly message: string
}

/** Outcome of one MCP probe. */
export type McpProbeOutcome = McpProbeSuccess | McpProbeFailure

/** One agent preset row. */
export interface AgentCard {
  /** Stable preset identifier; also the label fallback. */
  readonly id: string
  /** Display name the preset published, when any. */
  readonly name?: string
  /** One sentence on what the preset is for, when any. */
  readonly description?: string
  /** Whether a session naming no preset composes this one. */
  readonly isDefault: boolean
  /** Why the preset cannot compose a session, when it cannot. */
  readonly broken?: string
}

/** The agent roster as the page renders it. */
export interface AgentRosterSnapshot {
  /** Arrival lifecycle of the roster. */
  readonly status: 'loading' | 'ready' | 'error'
  /** Current presets. */
  readonly presets: readonly AgentCard[]
  /** Diagnostic text of a failed read, when any. */
  readonly message?: string
}

/** One human-invocable skill row. */
export interface SkillCard {
  /** Kebab-case identifier referenced as `/name`. */
  readonly name: string
  /** Short routing description. */
  readonly description: string
  /** Registry provider, for skills that declare one. */
  readonly provider?: string
  /** Extra routing guidance, when the author supplied it. */
  readonly whenToUse?: string
  /** Absolute path of the skill's instruction file, when the provider supplied one. */
  readonly path?: string
  /** Whether the same skill is also advertised to the model. */
  readonly modelInvocable: boolean
}

/** Injected face of the Workbench page. */
export interface WorkbenchInjected {
  /** Start a new Session with no prepared draft. */
  readonly startSession: () => void
  /** Select an existing Session and show its Conversation. */
  readonly openSession: (sessionId: SessionId) => void
  /** Select a global panel by its id. */
  readonly openPanel: (id: MainPanelId) => void
}

/** Injected face of the MCP center page. */
export interface McpCenterInjected {
  /** Server catalog source bound to `useCatalog`. */
  readonly hooks: { readonly catalog: HostObservable<McpCatalogSnapshot> }
  /** Ask the Host to publish the server list again. */
  readonly refresh: () => void
  /** Probe one server without touching its live instance. */
  readonly probe: (name: string) => Promise<McpProbeOutcome>
  /** Restart one server from its current entry. */
  readonly restart: (name: string) => Promise<boolean>
}

/** Injected face of the Skills center page. */
export interface SkillsCenterInjected {
  /** The selected Session's human-invocable skills, or undefined when the read failed. */
  readonly loadSkills: (sessionId: SessionId) => Promise<readonly SkillCard[] | undefined>
  /** Open one skill's instruction file in the right Sidebar preview. */
  readonly openSkillFile: (sessionId: SessionId, path: string) => void
  /** Start a new Session from the empty state. */
  readonly startSession: () => void
}

/** Injected face of the Agent center page. */
export interface AgentCenterInjected {
  /** Roster source bound to `useRoster`. */
  readonly hooks: { readonly roster: HostObservable<AgentRosterSnapshot> }
  /** Ask the Host to publish the roster again. */
  readonly refresh: () => void
}

/** Injected face of the knowledge-base page. */
export interface KnowledgeBaseInjected {
  /** Start a new Session whose draft already carries the retrieval prompt. */
  readonly startKnowledgeSession: (prompt: string) => void
}
