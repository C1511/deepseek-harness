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
  /**
   * Discovery source of the winning provider. `project-dsh`, `project-agents`,
   * `user-dsh`, `user-agents` and `runtime` mean the account authored the skill;
   * `custom` is a deployment-provided directory and `bundled` the shipped set.
   */
  readonly source?: string
  /** Instruction-file modification time in epoch milliseconds. */
  readonly updatedAt?: number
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
  /** Display overrides for this account and the platform; undefined when the read failed. */
  readonly loadPresentation: () => Promise<PresentationLayers | undefined>
  /** Persist one display override; `message` carries the reason on failure. */
  readonly savePresentation: (input: PresentationSaveInput) => Promise<{ readonly ok: boolean; readonly message?: string }>
  /** Submit this account's definition for platform review. */
  readonly requestPublish: (input: ObjectPublishInput) => Promise<PortalActionResult>
}

/** One object's display-only override; the original name stays the identity everywhere else. */
export interface PresentationEntry {
  /** Name shown in platform pages; absent shows the original name. */
  readonly displayName?: string
  /** Description shown in platform pages; absent shows the original description. */
  readonly description?: string
}

/** Display overrides grouped by object kind and original key. */
export interface PresentationOverrides {
  readonly skill: Readonly<Record<string, PresentationEntry>>
  readonly mcp: Readonly<Record<string, PresentationEntry>>
  readonly agent: Readonly<Record<string, PresentationEntry>>
}

/** Both override layers: the account's own on top of the platform-wide one. */
export interface PresentationLayers {
  readonly platform: PresentationOverrides
  readonly user: PresentationOverrides
}

/** One display edit submitted from a platform page. */
export interface PresentationSaveInput {
  /** Object kind the override belongs to. */
  readonly kind: 'skill' | 'mcp' | 'agent'
  /** Original name or id; the override key. */
  readonly key: string
  readonly displayName: string
  readonly description: string
}

/** One uploaded skill file; `data` is base64. */
export interface SkillUploadFile {
  readonly path: string
  readonly data: string
}

/** Result of a portal write triggered from a platform page. */
export interface PortalActionResult {
  readonly ok: boolean
  readonly message?: string
}

/** Injected face of the Skills center page. */
export interface SkillsCenterInjected {
  /** One Session's human-invocable skills, or the account-wide catalog when `sessionId` is omitted; undefined when the read failed. */
  readonly loadSkills: (sessionId?: SessionId) => Promise<readonly SkillCard[] | undefined>
  /** Display overrides for this account and the platform; undefined when the read failed. */
  readonly loadPresentation: () => Promise<PresentationLayers | undefined>
  /** Persist one skill's display override; `message` carries the reason on failure. */
  readonly savePresentation: (input: PresentationSaveInput) => Promise<{ readonly ok: boolean; readonly message?: string }>
  /** Write an uploaded skill folder into this account's workspace skills. */
  readonly uploadSkill: (input: { readonly name: string; readonly files: readonly SkillUploadFile[] }) => Promise<PortalActionResult>
  /** Read one skill's instruction file for the in-page preview; undefined when the read failed. */
  readonly loadSkillText: (name: string) => Promise<{ readonly path: string; readonly text: string; readonly truncated: boolean } | undefined>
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
  /** Display overrides for this account and the platform; undefined when the read failed. */
  readonly loadPresentation: () => Promise<PresentationLayers | undefined>
  /** Persist one display override; `message` carries the reason on failure. */
  readonly savePresentation: (input: PresentationSaveInput) => Promise<{ readonly ok: boolean; readonly message?: string }>
  /** Submit this account's definition for platform review. */
  readonly requestPublish: (input: ObjectPublishInput) => Promise<PortalActionResult>
}

/** One MCP or agent release request: the definition plus the name shown on the platform. */
export interface ObjectPublishInput {
  readonly payload: Record<string, unknown>
  readonly displayName: string
  readonly description: string
}

/** Injected face of the knowledge-base page. */
export interface KnowledgeBaseInjected {
  /** Start a new Session whose draft already carries the retrieval prompt. */
  readonly startKnowledgeSession: (prompt: string) => void
  /** The account's WeKnora configuration snapshot bound to `useWeKnora`. */
  readonly hooks: { readonly weKnora: HostObservable<WeKnoraSettingsState> }
  /** Read the configuration again after the page reported it unavailable. */
  readonly reload: () => void
}

/** One account's WeKnora configuration as the portal reports it; the key itself never travels. */
export interface WeKnoraConfigView {
  /** Whether the account has saved a configuration. */
  readonly configured: boolean
  /** Saved service address. */
  readonly baseUrl: string
  /** Saved tenant id. */
  readonly tenantId: string
  /** Saved agent id. */
  readonly agentId: string
  /** Saved knowledge-base ids. */
  readonly knowledgeBaseIds: readonly string[]
  /** Whether an API key is stored for this account. */
  readonly keyConfigured: boolean
}

/** One save request; an empty `baseUrl` clears the account's configuration. */
export interface WeKnoraSaveInput {
  readonly baseUrl: string
  /** A key typed now; empty keeps the stored key. */
  readonly apiKey: string
  /** Delete the stored key instead of keeping it. */
  readonly clearKey: boolean
  readonly tenantId: string
  readonly agentId: string
  readonly knowledgeBaseIds: readonly string[]
}

/** The WeKnora settings page as it renders. */
export interface WeKnoraSettingsState {
  readonly status: 'loading' | 'ready' | 'error'
  readonly baseUrl: string
  readonly tenantId: string
  readonly agentId: string
  readonly knowledgeBaseIds: readonly string[]
  readonly keyConfigured: boolean
  readonly saving: boolean
  /** Outcome of the last successful save. */
  readonly notice: 'saved' | 'cleared' | undefined
  readonly error: string | undefined
}

/** Injected face of the WeKnora settings page. */
export interface WeKnoraSettingsInjected {
  /** The account's configuration snapshot bound to `useWeKnora`. */
  readonly hooks: { readonly weKnora: HostObservable<WeKnoraSettingsState> }
  /** Read the configuration again. */
  readonly reload: () => void
  /** Persist one edit; the portal applies it to this account's profile. */
  readonly save: (input: WeKnoraSaveInput) => void
}

/** One browser session of the signed-in account, as the portal reports it. */
export interface AccountDevice {
  /** Opaque short digest; the real session id never leaves the server. */
  readonly id: string
  /** Login time in epoch milliseconds. */
  readonly createdAt: number
  /** Last authenticated request in epoch milliseconds. */
  readonly lastSeenAt: number
  /** Client address recorded at login. */
  readonly ip: string
  /** Browser user agent recorded at login. */
  readonly ua: string
  /** Whether this entry is the browser showing the page. */
  readonly current: boolean
}

/** The sign-in devices page as it renders. */
export interface AccountDevicesState {
  readonly status: 'loading' | 'ready' | 'error'
  readonly devices: readonly AccountDevice[]
  /** A revoke request is in flight. */
  readonly saving: boolean
  /** One completed revoke, until the next action. */
  readonly notice: 'revoked' | undefined
  /** Last failure message. */
  readonly error: string | undefined
}

/** Injected face of the sign-in devices page. */
export interface AccountDevicesInjected {
  /** The account's session list bound to `useAccountDevices`. */
  readonly hooks: { readonly accountDevices: HostObservable<AccountDevicesState> }
  /** Read the list again. */
  readonly reload: () => void
  /** End one device, or every device but this one. */
  readonly revoke: (input: { readonly id?: string; readonly all?: boolean }) => void
}
