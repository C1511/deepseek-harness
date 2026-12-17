/** Generation outcome shown in the daily report list. */
export type ReportStatus =
  | 'COLLECTING'
  | 'GENERATING'
  | 'PARTIAL_SUCCESS'
  | 'COMPLETED'
  | 'FAILED'

/** How collection started. */
export type TriggerType = 'SCHEDULED' | 'MANUAL'

/** Most recent health check for a configured system. */
export type SkillHealthStatus = 'READY' | 'ERROR'

/** Collection state for one rule in one report. */
export type SkillRunStatus =
  | 'PENDING'
  | 'WAITING_LOGIN'
  | 'RUNNING'
  | 'SUCCESS'
  | 'FAILED'

/** Authentication channel used for a report system. */
export type SystemAuthType = 'NORMAL' | 'API_KEY' | 'CAPTCHA_LOGIN' | 'IE_UKEY'

/** AUTO uses fixtures only for the built-in placeholder hosts. */
export type SkillExecutionMode = 'AUTO' | 'REAL' | 'MOCK'

/** Local HTTP request or signed-in tab execution. */
export type ClientRequestMethod = 'GET' | 'POST' | 'TAB_MAIN_WORLD'

/** Origin of the pixels under metric annotations. */
export type EvidenceScreenshotSource = 'REMOTE_BROWSER' | 'STATIC_HTML' | 'SIMULATED_CANVAS'

/** CSS pixel rectangle measured from the top left of the evidence image. */
export interface MetricBBox {
  x: number
  y: number
  w: number
  h: number
}

/** Captured value and location, with separate auditor corrections. */
export interface EvidenceMetric {
  metric_key: string
  label: string
  unit: string
  extracted_value: string
  current_value: string
  yesterday_value: string
  mom_change: string
  is_manually_edited: boolean
  edited_at?: string | undefined
  bbox: MetricBBox
  /** Layout slot inside the 1440x900 system canvas: 0..3 for KPI cards, or table summary */
  kpiIndex?: number | undefined
}

/** Unit row in the structured evidence preview. */
export interface SnapshotTableRow {
  unit: string
  col1: string
  col2: string
  col3: string
  rate: string
  status: '正常' | '预警' | '待复核'
}

/** One captured page and the metrics traceable to its pixels. */
export interface EvidenceItem {
  evidence_id: string
  skill_id: string
  system_name: string
  menu_path: string
  page_label: string
  target_url: string
  captured_at: string
  screenshot_data_url?: string | undefined
  screenshot_source?: EvidenceScreenshotSource | undefined
  populated_static_html?: string | undefined
  collection_mode?: 'DEMO' | 'MANUAL' | 'LIVE' | undefined
  screenshot_size: { width: number; height: number }
  raw_api_data: Record<string, string | number>
  metrics: EvidenceMetric[]
  /** Configured labels absent from the captured page. */
  missing_metrics?: string[]
  /** Table preview data rendered inside the simulated intranet system snapshot */
  table_columns: [string, string, string, string]
  table_rows: SnapshotTableRow[]
  table_total_row: SnapshotTableRow
}

/** Timing, result and diagnostics for one report system. */
export interface SkillExecution {
  skill_id: string
  system_name: string
  system_type?: SystemAuthType | undefined
  status: SkillRunStatus
  duration_ms: number
  executed_at: string
  intercept_api: string
  extracted_count: number
  error_msg?: string | undefined
  raw_summary?: Record<string, string | number> | undefined
}

/** Supported report paragraph and heading levels. */
export type ContentBlockType = 'h1' | 'h2' | 'h3' | 'paragraph'

/** Report text with inline references to captured metrics or missing values. */
export interface ContentBlock {
  id: string
  type: ContentBlockType
  /**
   * Text may contain inline tokens:
   * - {{evidence_id:metric_key}} for extracted/edited metrics
   * - {{failed:skill_id:system_name:metric_label}} for failed placeholders
   */
  text: string
  /** Optional replacement text used when a failed skill recovers via partial retry */
  recovered_text?: string | undefined
  failed_skill_id?: string | undefined
}

/** Saved daily report with its evidence and execution history. */
export interface DailyReportTask {
  report_id: string
  title: string
  stat_date: string
  status: ReportStatus
  trigger_type: TriggerType
  created_at: string
  updated_at: string
  is_viewed: boolean
  is_archived?: boolean | undefined
  archived_at?: string | undefined
  template_name: string
  auth_channel_verified_at: string
  skill_executions: SkillExecution[]
  evidences: EvidenceItem[]
  content_blocks: ContentBlock[]
}

/** Formatting and content rules selectable for report generation. */
export interface ReportTemplate {
  id: string
  name: string
  updatedAt: string
  sections: string[]
  rules: string[]
  isBuiltIn?: boolean | undefined
}

/** Saved acquisition settings for one system. */
export interface SystemSkillConfig {
  skill_id: string
  system_name: string
  /** Pre-configured 1-based execution order for multi-site crawling. */
  execution_order?: number | undefined
  execution_mode?: SkillExecutionMode | undefined
  client_request_url?: string | undefined
  client_request_method?: ClientRequestMethod | undefined
  client_request_headers?: string | undefined
  client_request_body?: string | undefined
  tab_url_pattern?: string | undefined
  static_html_template?: string | undefined
  system_type: SystemAuthType
  /** Frontend-editable API key (only applicable when system_type === 'API_KEY') */
  api_key?: string | undefined
  enabled: boolean
  health: SkillHealthStatus
  target_url: string
  menu_path: string
  intercept_api: string
  wait_selector: string
  wait_delay_ms: number
  metrics: string[]
  last_run_text: string
  last_duration_s: number
  description: string
}

/** Template, failure policy and concurrency settings. */
export interface ScheduleConfig {
  template_id: string
  fault_tolerance: 'GENERATE_DRAFT_WITH_RED_MARK' | 'ABORT_ON_ANY_FAILURE'
  max_concurrency: number
}

/** Last observed state of the shared sign-in channel. */
export interface AuthChannelState {
  connected: boolean
  last_sync_at: string
  channel_name: string
  token_valid_until: string
}

/** Metric currently highlighted in the evidence viewer. */
export interface ActiveTraceSelection {
  evidenceId: string
  metricKey: string
}

/** Legal report navigation state. */
export type AppView =
  | { type: 'report-list' }
  | { type: 'report-config' }
  | { type: 'report-detail'; reportId: string }

/** Active collection step or outstanding human action. */
export type AgUiRunPhase =
  | 'idle'
  | 'step1'
  | 'key_auth'
  | 'ukey_auth'
  | 'step2'
  | 'browser_takeover'
  | 'hitl'
  | 'step3'
  | 'step4'
  | 'completed'
  | 'error'

/** API key validation progress. */
export type KeyCheckStatus =
  | 'PENDING'
  | 'CHECKING'
  | 'PASSED'
  | 'FAILED'
  | 'SKIPPED'

/** Result of a single system credential check. */
export interface KeyCheckItem {
  skillId: string
  systemName: string
  targetUrl: string
  status: KeyCheckStatus
  errorMsg?: string | undefined
}

/** Request to refresh an expired API key. */
export interface KeyAuthPrompt {
  reportId: string
  skillId: string
  systemName: string
  targetUrl: string
  currentKey?: string | undefined
  errorMsg: string
}

/** A local request needs an authenticated browser or a pasted response. */
export interface UKeyBridgePrompt {
  reportId: string
  skillId: string
  systemName: string
  requestUrl: string
  reason: 'EXTENSION_MISSING' | 'UKEY_AUTH_REQUIRED' | 'REQUEST_FAILED'
  errorMsg: string
  extensionDownloadUrl: string
  legacyExtensionDownloadUrl: string
  installGuidePdfUrl?: string | undefined
}

/** User-selected recovery for a failed local request. */
export type UKeyBridgeDecision =
  | { action: 'retry' }
  | { action: 'manual_json'; rawPayload: string }
  | { action: 'use_demo' }
  | { action: 'skip' }

/** A login handoff to a live or demonstration browser. */
export interface BrowserTakeoverPrompt {
  liveBrowserAgentId?: string | undefined
  reportId: string
  skillId: string
  systemName: string
  targetUrl: string
  menuPath: string
}

/** Collection failure awaiting user intervention. */
export interface HitlPrompt {
  reportId: string
  skillId: string
  systemName: string
  metricLabel: string
  errorMsg: string
}

/** Replacement key or explicit skip. */
export type KeyAuthDecision =
  | { action: 'update_key'; newKey: string }
  | { action: 'skip' }

/** Login handoff result. Live sessions keep credentials in Chromium. */
export type BrowserTakeoverDecision =
  | { action: 'complete_login'; username?: string }
  | { action: 'skip' }

/** Recovery choice for an interrupted skill. */
export type HitlDecision =
  | { action: 'retry' }
  | { action: 'manual'; manualText: string }
  | { action: 'skip' }

/** Transient progress and prompts for a running report. */
export interface ActiveRunState {
  runId: string
  reportId: string
  mode: 'generate' | 'retry'
  phase: AgUiRunPhase
  systemTypeCounts?: {
    normal: number
    apiKey: number
    captchaLogin: number
    ieUkey?: number
  } | undefined
  keyChecks?: KeyCheckItem[] | undefined
  keyAuthPrompt?: KeyAuthPrompt | undefined
  ukeyBridgePrompt?: UKeyBridgePrompt | undefined
  browserTakeoverPrompt?: BrowserTakeoverPrompt | undefined
  streamingBlock?: {
    id: string
    type: ContentBlock['type']
    text: string
  } | undefined
  hitlPrompt?: HitlPrompt | undefined
  latestTraceFocus?: {
    evidenceId: string
    metricKey: string
    skillId: string
    seq: number
  } | undefined
}
