export type ReportStatus =
  | 'COLLECTING'
  | 'GENERATING'
  | 'PARTIAL_SUCCESS'
  | 'COMPLETED'
  | 'FAILED'

export type TriggerType = 'SCHEDULED' | 'MANUAL'

export type SkillHealthStatus = 'READY' | 'ERROR'

export type SkillRunStatus =
  | 'PENDING'
  | 'WAITING_LOGIN'
  | 'RUNNING'
  | 'SUCCESS'
  | 'FAILED'

export type SystemAuthType = 'NORMAL' | 'API_KEY' | 'CAPTCHA_LOGIN'

export interface MetricBBox {
  x: number
  y: number
  w: number
  h: number
}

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

export interface SnapshotTableRow {
  unit: string
  col1: string
  col2: string
  col3: string
  rate: string
  status: '正常' | '预警' | '待复核'
}

export interface EvidenceItem {
  evidence_id: string
  skill_id: string
  system_name: string
  menu_path: string
  page_label: string
  target_url: string
  captured_at: string
  screenshot_size: { width: number; height: number }
  raw_api_data: Record<string, string | number>
  metrics: EvidenceMetric[]
  /** Table preview data rendered inside the simulated intranet system snapshot */
  table_columns: [string, string, string, string]
  table_rows: SnapshotTableRow[]
  table_total_row: SnapshotTableRow
}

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

export type ContentBlockType = 'h1' | 'h2' | 'h3' | 'paragraph'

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

export interface ReportTemplate {
  id: string
  name: string
  updatedAt: string
  sections: string[]
  rules: string[]
  isBuiltIn?: boolean | undefined
}

export interface SystemSkillConfig {
  skill_id: string
  system_name: string
  /** Backend-registered authentication mode (read-only on frontend) */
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

export interface ScheduleConfig {
  template_id: string
  fault_tolerance: 'GENERATE_DRAFT_WITH_RED_MARK' | 'ABORT_ON_ANY_FAILURE'
  max_concurrency: number
}

export interface AuthChannelState {
  connected: boolean
  last_sync_at: string
  channel_name: string
  token_valid_until: string
}

export interface ActiveTraceSelection {
  evidenceId: string
  metricKey: string
}

export type AppView =
  | { type: 'workspace' }
  | { type: 'report-list' }
  | { type: 'report-config' }
  | { type: 'report-detail'; reportId: string }

export type AgUiRunPhase =
  | 'idle'
  | 'step1'
  | 'key_auth'
  | 'step2'
  | 'browser_takeover'
  | 'hitl'
  | 'step3'
  | 'step4'
  | 'completed'
  | 'error'

export type KeyCheckStatus =
  | 'PENDING'
  | 'CHECKING'
  | 'PASSED'
  | 'FAILED'
  | 'SKIPPED'

export interface KeyCheckItem {
  skillId: string
  systemName: string
  targetUrl: string
  status: KeyCheckStatus
  errorMsg?: string | undefined
}

export interface KeyAuthPrompt {
  reportId: string
  skillId: string
  systemName: string
  targetUrl: string
  currentKey?: string | undefined
  errorMsg: string
}

export interface BrowserTakeoverPrompt {
  reportId: string
  skillId: string
  systemName: string
  targetUrl: string
  menuPath: string
}

export interface HitlPrompt {
  reportId: string
  skillId: string
  systemName: string
  metricLabel: string
  errorMsg: string
}

export type KeyAuthDecision =
  | { action: 'update_key'; newKey: string }
  | { action: 'skip' }

export type BrowserTakeoverDecision =
  | { action: 'complete_login'; username: string }
  | { action: 'skip' }

export type HitlDecision =
  | { action: 'retry' }
  | { action: 'manual'; manualText: string }
  | { action: 'skip' }

export interface ActiveRunState {
  runId: string
  reportId: string
  mode: 'generate' | 'retry'
  phase: AgUiRunPhase
  systemTypeCounts?: {
    normal: number
    apiKey: number
    captchaLogin: number
  } | undefined
  keyChecks?: KeyCheckItem[] | undefined
  keyAuthPrompt?: KeyAuthPrompt | undefined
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

