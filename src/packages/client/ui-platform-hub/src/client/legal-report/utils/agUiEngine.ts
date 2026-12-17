import type {
  UKeyBridgeDecision,
  UKeyBridgePrompt,
  BrowserTakeoverDecision,
  BrowserTakeoverPrompt,
  ContentBlock,
  EvidenceItem,
  HitlDecision,
  HitlPrompt,
  KeyAuthDecision,
  KeyAuthPrompt,
  KeyCheckItem,
  ReportStatus,
  SkillExecution,
  SystemSkillConfig,
} from '../types/report.ts'
import { collectSkill, evidenceText, isDemo } from './collectSkill.ts'
import { t as legalReportT } from '../locales/index.ts'

/**
 * Standard AG-UI (Agent-User Interaction Protocol) event union
 * implemented as an in-browser event bus so the UI consumes real AG-UI semantics
 * and can seamlessly switch to a backend SSE stream in production.
 */
export type AgUiEvent =
  | { type: 'CUSTOM'; runId: string; reportId: string; timestamp: string; name: 'UKEY_BRIDGE_REQUIRED'; value: UKeyBridgePrompt }
  | { type: 'CUSTOM'; runId: string; reportId: string; timestamp: string; name: 'UKEY_BRIDGE_RESOLVED'; value: { skillId: string } }
  | {
    type: 'RUN_STARTED'
    runId: string
    reportId: string
    mode: 'generate' | 'retry'
    timestamp: string
  }
  | {
    type: 'RUN_FINISHED'
    runId: string
    reportId: string
    finalStatus: ReportStatus
    timestamp: string
  }
  | {
    type: 'RUN_ERROR'
    runId: string
    reportId: string
    message: string
    timestamp: string
  }
  | {
    type: 'STEP_STARTED'
    runId: string
    reportId: string
    stepName: 'step1' | 'step2' | 'step3' | 'step4'
    timestamp: string
  }
  | {
    type: 'STEP_FINISHED'
    runId: string
    reportId: string
    stepName: 'step1' | 'step2' | 'step3' | 'step4'
    timestamp: string
  }
  | {
    type: 'TOOL_CALL_START'
    runId: string
    reportId: string
    toolCallId: string
    skillId: string
    systemName: string
    interceptApi: string
    timestamp: string
  }
  | {
    type: 'TOOL_CALL_RESULT'
    runId: string
    reportId: string
    toolCallId: string
    skillId: string
    status: 'SUCCESS' | 'FAILED'
    durationMs: number
    evidences: EvidenceItem[]
    errorMsg?: string
    timestamp: string
  }
  | {
    type: 'TEXT_MESSAGE_START'
    runId: string
    reportId: string
    blockId: string
    blockType: ContentBlock['type']
    timestamp: string
  }
  | {
    type: 'TEXT_MESSAGE_CONTENT'
    runId: string
    reportId: string
    blockId: string
    delta: string
    timestamp: string
  }
  | {
    type: 'TEXT_MESSAGE_END'
    runId: string
    reportId: string
    block: ContentBlock
    timestamp: string
  }
  | {
    type: 'STATE_DELTA'
    runId: string
    reportId: string
    patch: {
      status?: ReportStatus
      auth_channel_verified_at?: string
      updated_at?: string
      recoveredSkillIds?: string[]
      skillExecutions?: SkillExecution[]
    }
    timestamp: string
  }
  | {
    type: 'CUSTOM'
    runId: string
    reportId: string
    name: 'PRECHECK_SUMMARY'
    value: {
      systemTypeCounts: {
        normal: number
        apiKey: number
        captchaLogin: number
        ieUkey: number
      }
      keyChecks: KeyCheckItem[]
    }
    timestamp: string
  }
  | {
    type: 'CUSTOM'
    runId: string
    reportId: string
    name: 'KEY_CHECK_UPDATE'
    value: KeyCheckItem
    timestamp: string
  }
  | {
    type: 'CUSTOM'
    runId: string
    reportId: string
    name: 'KEY_AUTH_REQUIRED'
    value: KeyAuthPrompt
    timestamp: string
  }
  | {
    type: 'CUSTOM'
    runId: string
    reportId: string
    name: 'KEY_AUTH_RESOLVED'
    value: { skillId: string; action: KeyAuthDecision['action']; newKey?: string }
    timestamp: string
  }
  | {
    type: 'CUSTOM'
    runId: string
    reportId: string
    name: 'SKILL_WAITING_LOGIN'
    value: { skillId: string }
    timestamp: string
  }
  | {
    type: 'CUSTOM'
    runId: string
    reportId: string
    name: 'BROWSER_TAKEOVER_REQUIRED'
    value: BrowserTakeoverPrompt
    timestamp: string
  }
  | {
    type: 'CUSTOM'
    runId: string
    reportId: string
    name: 'BROWSER_TAKEOVER_RESOLVED'
    value: { skillId: string; action: BrowserTakeoverDecision['action'] }
    timestamp: string
  }
  | {
    type: 'CUSTOM'
    runId: string
    reportId: string
    name: 'HITL_INTERRUPT'
    value: HitlPrompt
    timestamp: string
  }
  | {
    type: 'CUSTOM'
    runId: string
    reportId: string
    name: 'HITL_RESOLVED'
    value: { skillId: string; action: HitlDecision['action'] }
    timestamp: string
  }
  | {
    type: 'CUSTOM'
    runId: string
    reportId: string
    name: 'TRACE_FOCUS'
    value: { evidenceId: string; metricKey: string; skillId: string }
    timestamp: string
  }

type AgUiListener = (event: AgUiEvent) => void

interface ActiveRunControl {
  abort: AbortController
  ukeyResolver?: ((decision: UKeyBridgeDecision) => void) | undefined
  cancelled: boolean
  timers: Set<ReturnType<typeof setTimeout>>
  keyAuthResolver?: ((decision: KeyAuthDecision) => void) | undefined
  browserTakeoverResolver?: ((decision: BrowserTakeoverDecision) => void) | undefined
  hitlResolver?: ((decision: HitlDecision) => void) | undefined
}

function nowTimestamp(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/**
 * Splits a ContentBlock's text into atomic streaming chunks so inline tokens
 * like {{ev_sys_01_a:alarm_total}} are always delivered whole and never
 * flicker raw curly braces during streaming.
 */
function tokenizeForStreaming(text: string, charsPerChunk = 14): string[] {
  const chunks: string[] = []
  const tokenRegex = /(\{\{[^}]+\}\})/g
  const parts = text.split(tokenRegex)

  for (const part of parts) {
    if (!part) continue
    if (part.startsWith('{{') && part.endsWith('}}')) {
      chunks.push(part)
    } else {
      for (let i = 0; i < part.length; i += charsPerChunk) {
        chunks.push(part.slice(i, i + charsPerChunk))
      }
    }
  }
  return chunks
}

class AgUiOrchestrator {
  private listeners = new Set<AgUiListener>()
  private runs = new Map<string, ActiveRunControl>()

  subscribe(listener: AgUiListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emit(event: AgUiEvent) {
    this.listeners.forEach((fn) =>{  fn(event) })
  }

  private sleep(reportId: string, ms: number): Promise<boolean> {
    const ctrl = this.runs.get(reportId)
    if (!ctrl || ctrl.cancelled) return Promise.resolve(false)
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        ctrl.timers.delete(timer)
        resolve(!ctrl.cancelled)
      }, ms)
      ctrl.timers.add(timer)
    })
  }

  private waitForKeyAuth(reportId: string): Promise<KeyAuthDecision | null> {
    const ctrl = this.runs.get(reportId)
    if (!ctrl || ctrl.cancelled) return Promise.resolve(null)
    return new Promise((resolve) => {
      ctrl.keyAuthResolver = (decision: KeyAuthDecision) => {
        ctrl.keyAuthResolver = undefined
        resolve(ctrl.cancelled ? null : decision)
      }
    })
  }

  private waitForBrowserTakeover(
    reportId: string,
  ): Promise<BrowserTakeoverDecision | null> {
    const ctrl = this.runs.get(reportId)
    if (!ctrl || ctrl.cancelled) return Promise.resolve(null)
    return new Promise((resolve) => {
      ctrl.browserTakeoverResolver = (decision: BrowserTakeoverDecision) => {
        ctrl.browserTakeoverResolver = undefined
        resolve(ctrl.cancelled ? null : decision)
      }
    })
  }

  private waitForHitl(reportId: string): Promise<HitlDecision | null> {
    const ctrl = this.runs.get(reportId)
    if (!ctrl || ctrl.cancelled) return Promise.resolve(null)
    return new Promise((resolve) => {
      ctrl.hitlResolver = (decision: HitlDecision) => {
        ctrl.hitlResolver = undefined
        resolve(ctrl.cancelled ? null : decision)
      }
    })
  }

  resolveKeyAuth(reportId: string, decision: KeyAuthDecision) {
    const ctrl = this.runs.get(reportId)
    if (ctrl?.keyAuthResolver) {
      ctrl.keyAuthResolver(decision)
    }
  }

  resolveBrowserTakeover(reportId: string, decision: BrowserTakeoverDecision) {
    const ctrl = this.runs.get(reportId)
    if (ctrl?.browserTakeoverResolver) {
      ctrl.browserTakeoverResolver(decision)
    }
  }

  resolveHitl(reportId: string, decision: HitlDecision) {
    const ctrl = this.runs.get(reportId)
    if (ctrl?.hitlResolver) {
      ctrl.hitlResolver(decision)
    }
  }

  cancelRun(reportId: string) {
    const ctrl = this.runs.get(reportId)
    if (!ctrl) return
    ctrl.cancelled = true
    ctrl.abort.abort()
    ctrl.ukeyResolver?.({ action: 'skip' })
    ctrl.timers.forEach((t) =>{  clearTimeout(t) })
    ctrl.timers.clear()
    if (ctrl.keyAuthResolver) {
      ctrl.keyAuthResolver({ action: 'skip' })
      ctrl.keyAuthResolver = undefined
    }
    if (ctrl.browserTakeoverResolver) {
      ctrl.browserTakeoverResolver({ action: 'skip' })
      ctrl.browserTakeoverResolver = undefined
    }
    if (ctrl.hitlResolver) {
      ctrl.hitlResolver({ action: 'skip' })
      ctrl.hitlResolver = undefined
    }
    this.runs.delete(reportId)
  }

  cancelAll() {
    Array.from(this.runs.keys()).forEach((id) =>{  this.cancelRun(id) })
  }

  resolveUKeyBridge(reportId: string, decision: UKeyBridgeDecision) {
    this.runs.get(reportId)?.ukeyResolver?.(decision)
  }

  private async runSkill(
    ctrl: ActiveRunControl, reportId: string, runId: string, statDate: string, skill: SystemSkillConfig, simulateTimeout = false,
  ) {
    const skillId = skill.skill_id
    const call = { reportId, runId, skillId, toolCallId: `${runId}_${skillId}` }
    const started = Date.now()
    this.emit({ ...call, type: 'TOOL_CALL_START', timestamp: nowTimestamp(), systemName: skill.system_name,
      interceptApi: skill.system_type === 'IE_UKEY' ? skill.client_request_url || skill.target_url : skill.intercept_api })
    let evidences: EvidenceItem[] = []
    let errorMsg = legalReportT('bridge.skipped')
    const event = { type: 'CUSTOM' as const, runId, reportId }
    try {
      if (simulateTimeout) throw new Error(legalReportT('bridge.timeout'))
      evidences = await collectSkill(skill, {
        reportId, statDate, signal: ctrl.abort.signal,
        takeover: async (prompt) => {
          const pending = this.waitForBrowserTakeover(reportId)
          this.emit({ ...event, name: 'SKILL_WAITING_LOGIN', value: { skillId }, timestamp: nowTimestamp() })
          this.emit({ ...event, name: 'BROWSER_TAKEOVER_REQUIRED', value: prompt, timestamp: nowTimestamp() })
          const decision = await pending
          if (!decision || ctrl.cancelled) return { action: 'skip' }
          this.emit({ ...event, name: 'BROWSER_TAKEOVER_RESOLVED', value: { skillId, action: decision.action }, timestamp: nowTimestamp() })
          return decision
        },
        ukey: async (prompt) => {
          const pending = new Promise<UKeyBridgeDecision>((resolve) => { ctrl.ukeyResolver = resolve })
          this.emit({ ...event, name: 'UKEY_BRIDGE_REQUIRED', value: prompt, timestamp: nowTimestamp() })
          const decision = await pending
          ctrl.ukeyResolver = undefined
          if (!ctrl.cancelled) this.emit({ ...event, name: 'UKEY_BRIDGE_RESOLVED', value: { skillId }, timestamp: nowTimestamp() })
          return decision
        },
      })
    } catch (error) {
      errorMsg = error instanceof Error ? error.message : legalReportT('bridge.failed')
    }
    const missing = evidences.flatMap(page => page.missing_metrics ?? [])
    if (missing.length) errorMsg = legalReportT('bridge.partial', { labels: missing.join('、') })
    const complete = evidences.length > 0 && missing.length === 0
    if (!ctrl.cancelled) this.emit({ ...call, type: 'TOOL_CALL_RESULT', timestamp: nowTimestamp(),
      durationMs: Date.now() - started, evidences, status: complete ? 'SUCCESS' : 'FAILED',
      ...(!complete && { errorMsg }) })
    return evidences
  }

  async startReportGenerationRun(params: {
    reportId: string
    statDate: string
    enabledSkills: SystemSkillConfig[]
    simulateSys3KeyInvalid?: boolean
    simulateSys3Timeout?: boolean
  }) {
    const {
      reportId,
      statDate,
      enabledSkills,
      simulateSys3KeyInvalid = false,
      simulateSys3Timeout = false,
    } = params
    this.cancelRun(reportId)

    const ctrl: ActiveRunControl = { abort: new AbortController(), cancelled: false, timers: new Set() }
    this.runs.set(reportId, ctrl)
    const runId = `run_${Date.now().toString(36)}`

    this.emit({
      type: 'RUN_STARTED',
      runId,
      reportId,
      mode: 'generate',
      timestamp: nowTimestamp(),
    })

    // STEP 1: 任务前置核验 (System classification + API_KEY pre-check with modal renewal)
    this.emit({
      type: 'STEP_STARTED',
      runId,
      reportId,
      stepName: 'step1',
      timestamp: nowTimestamp(),
    })

    const normalSkills = enabledSkills.filter(s => s.system_type === 'NORMAL')
    const apiKeySkills = enabledSkills.filter(s => s.system_type === 'API_KEY')
    const captchaSkills = enabledSkills.filter(
      s => s.system_type === 'CAPTCHA_LOGIN',
    )

    const initialKeyChecks: KeyCheckItem[] = apiKeySkills.map(s => ({
      skillId: s.skill_id,
      systemName: s.system_name,
      targetUrl: s.target_url,
      status: 'PENDING',
    }))

    this.emit({
      type: 'CUSTOM',
      runId,
      reportId,
      name: 'PRECHECK_SUMMARY',
      value: {
        systemTypeCounts: {
          normal: normalSkills.length,
          apiKey: apiKeySkills.length,
          captchaLogin: captchaSkills.length,
          ieUkey: enabledSkills.filter(s => s.system_type === 'IE_UKEY').length,
        },
        keyChecks: initialKeyChecks,
      },
      timestamp: nowTimestamp(),
    })

    if (!(await this.sleep(reportId, 340))) return

    const skippedSkillIds = new Set<string>()

    for (const sk of apiKeySkills) {
      if (this.runs.get(reportId)?.cancelled) return

      this.emit({
        type: 'CUSTOM',
        runId,
        reportId,
        name: 'KEY_CHECK_UPDATE',
        value: {
          skillId: sk.skill_id,
          systemName: sk.system_name,
          targetUrl: sk.target_url,
          status: 'CHECKING',
        },
        timestamp: nowTimestamp(),
      })

      if (!(await this.sleep(reportId, 420))) return

      const missingKey = !sk.api_key?.trim()
      const forcedInvalid =
        simulateSys3KeyInvalid && sk.skill_id === 'skill_sys_03'

      if (missingKey || forcedInvalid) {
        const errMsg = missingKey
          ? '尚未配置接入密钥，请补充后继续'
          : '接入密钥已过期或权限校验未通过（401）'

        this.emit({
          type: 'CUSTOM',
          runId,
          reportId,
          name: 'KEY_CHECK_UPDATE',
          value: {
            skillId: sk.skill_id,
            systemName: sk.system_name,
            targetUrl: sk.target_url,
            status: 'FAILED',
            errorMsg: errMsg,
          },
          timestamp: nowTimestamp(),
        })

        this.emit({
          type: 'CUSTOM',
          runId,
          reportId,
          name: 'KEY_AUTH_REQUIRED',
          value: {
            reportId,
            skillId: sk.skill_id,
            systemName: sk.system_name,
            targetUrl: sk.target_url,
            currentKey: sk.api_key,
            errorMsg: errMsg,
          },
          timestamp: nowTimestamp(),
        })

        const decision = await this.waitForKeyAuth(reportId)
        if (!decision || this.runs.get(reportId)?.cancelled) return

        if (decision.action === 'update_key') {
          this.emit({
            type: 'CUSTOM',
            runId,
            reportId,
            name: 'KEY_AUTH_RESOLVED',
            value: {
              skillId: sk.skill_id,
              action: 'update_key',
              newKey: decision.newKey,
            },
            timestamp: nowTimestamp(),
          })

          this.emit({
            type: 'CUSTOM',
            runId,
            reportId,
            name: 'KEY_CHECK_UPDATE',
            value: {
              skillId: sk.skill_id,
              systemName: sk.system_name,
              targetUrl: sk.target_url,
              status: 'CHECKING',
            },
            timestamp: nowTimestamp(),
          })

          if (!(await this.sleep(reportId, 460))) return

          this.emit({
            type: 'CUSTOM',
            runId,
            reportId,
            name: 'KEY_CHECK_UPDATE',
            value: {
              skillId: sk.skill_id,
              systemName: sk.system_name,
              targetUrl: sk.target_url,
              status: 'PASSED',
            },
            timestamp: nowTimestamp(),
          })
        } else {
          this.emit({
            type: 'CUSTOM',
            runId,
            reportId,
            name: 'KEY_AUTH_RESOLVED',
            value: {
              skillId: sk.skill_id,
              action: 'skip',
            },
            timestamp: nowTimestamp(),
          })

          this.emit({
            type: 'CUSTOM',
            runId,
            reportId,
            name: 'KEY_CHECK_UPDATE',
            value: {
              skillId: sk.skill_id,
              systemName: sk.system_name,
              targetUrl: sk.target_url,
              status: 'SKIPPED',
              errorMsg: '已跳过密钥核验',
            },
            timestamp: nowTimestamp(),
          })

          skippedSkillIds.add(sk.skill_id)
          this.emit({
            type: 'TOOL_CALL_RESULT',
            runId,
            reportId,
            toolCallId: `${runId}_${sk.skill_id}_keyskip`,
            skillId: sk.skill_id,
            status: 'FAILED',
            durationMs: 0,
            evidences: [],
            errorMsg: '密钥校验未通过，已跳过该系统采集',
            timestamp: nowTimestamp(),
          })
        }
      } else {
        this.emit({
          type: 'CUSTOM',
          runId,
          reportId,
          name: 'KEY_CHECK_UPDATE',
          value: {
            skillId: sk.skill_id,
            systemName: sk.system_name,
            targetUrl: sk.target_url,
            status: 'PASSED',
          },
          timestamp: nowTimestamp(),
        })
      }
    }

    this.emit({
      type: 'STATE_DELTA',
      runId,
      reportId,
      patch: { auth_channel_verified_at: nowTimestamp() },
      timestamp: nowTimestamp(),
    })
    this.emit({
      type: 'STEP_FINISHED',
      runId,
      reportId,
      stepName: 'step1',
      timestamp: nowTimestamp(),
    })

    // One live Chromium session and one interactive prompt at a time.
    this.emit({
      type: 'STEP_STARTED',
      runId,
      reportId,
      stepName: 'step2',
      timestamp: nowTimestamp(),
    })

    const evidenceBySkill = new Map<string, EvidenceItem[]>()
    let manualSys3Text: string | undefined
    for (const skill of enabledSkills) {
      const skillId = skill.skill_id
      if (skippedSkillIds.has(skillId)) continue
      const timeout = simulateSys3Timeout && skillId === 'skill_sys_03' && isDemo(skill)
      let pages = await this.runSkill(ctrl, reportId, runId, statDate, skill, timeout)
      if (ctrl.cancelled) return
      if (timeout) {
        const decisionPromise = this.waitForHitl(reportId)
        this.emit({ type: 'CUSTOM', reportId, runId, name: 'HITL_INTERRUPT', timestamp: nowTimestamp(),
          value: { reportId, skillId, systemName: skill.system_name, metricLabel: skill.metrics.join('/'), errorMsg: legalReportT('bridge.timeout') } })
        const decision = await decisionPromise
        if (!decision || ctrl.abort.signal.aborted) return
        this.emit({ type: 'CUSTOM', reportId, runId, name: 'HITL_RESOLVED', timestamp: nowTimestamp(), value: { skillId, action: decision.action } })
        if (decision.action === 'retry') pages = await this.runSkill(ctrl, reportId, runId, statDate, skill)
        if (decision.action === 'manual') manualSys3Text = decision.manualText
        if (this.runs.get(reportId) !== ctrl) return
      }
      if (pages.length) evidenceBySkill.set(skillId, pages)
    }

    this.emit({
      type: 'STEP_FINISHED',
      runId,
      reportId,
      stepName: 'step2',
      timestamp: nowTimestamp(),
    })

    // STEP 3: 中间数据核查与口径校验
    this.emit({
      type: 'STATE_DELTA',
      runId,
      reportId,
      patch: { status: 'GENERATING', updated_at: nowTimestamp() },
      timestamp: nowTimestamp(),
    })
    this.emit({
      type: 'STEP_STARTED',
      runId,
      reportId,
      stepName: 'step3',
      timestamp: nowTimestamp(),
    })
    if (!(await this.sleep(reportId, 460))) return
    this.emit({
      type: 'STEP_FINISHED',
      runId,
      reportId,
      stepName: 'step3',
      timestamp: nowTimestamp(),
    })

    // STEP 4: 可视化截图溯源与流式成稿
    this.emit({
      type: 'STEP_STARTED',
      runId,
      reportId,
      stepName: 'step4',
      timestamp: nowTimestamp(),
    })

    const targetBlocks: ContentBlock[] = [{ type: 'h1', id: 'title', text: legalReportT('legalReport.LegalReportPage.2', { p0: statDate }) }]
    const evidenceLookup = new Map<string, EvidenceItem>()
    for (const skill of enabledSkills) {
      const id = skill.skill_id
      const pages = evidenceBySkill.get(id)
      if (pages) {
        for (const page of pages) {
          evidenceLookup.set(page.evidence_id, page)
          targetBlocks.push({ id: page.evidence_id, type: 'paragraph', text: evidenceText(page),
            failed_skill_id: page.missing_metrics?.length ? id : undefined })
        }
      } else {
        const note = id === 'skill_sys_03' && manualSys3Text ? `${legalReportT('bridge.manual')}（${manualSys3Text}）` : ''
        targetBlocks.push({ type: 'paragraph', id, failed_skill_id: id,
          text: `{{failed:${id}:${skill.system_name}:${skill.metrics.join('/') || legalReportT('bridge.failedBlock')}}}${note}` })
      }
    }

    for (const block of targetBlocks) {
      if (this.runs.get(reportId)?.cancelled) return

      this.emit({
        type: 'TEXT_MESSAGE_START',
        runId,
        reportId,
        blockId: block.id,
        blockType: block.type,
        timestamp: nowTimestamp(),
      })

      const chunks = tokenizeForStreaming(
        block.text,
        block.type === 'paragraph' ? 16 : 24,
      )
      let focusedThisBlock = false

      for (const chunk of chunks) {
        if (this.runs.get(reportId)?.cancelled) return
        this.emit({
          type: 'TEXT_MESSAGE_CONTENT',
          runId,
          reportId,
          blockId: block.id,
          delta: chunk,
          timestamp: nowTimestamp(),
        })

        if (
          !focusedThisBlock &&
          chunk.startsWith('{{') &&
          !chunk.startsWith('{{failed:')
        ) {
          const inner = chunk.slice(2, -2)
          const [evId, metricKey] = inner.split(':')
          const ev = evId === undefined ? undefined : evidenceLookup.get(evId)
          if (ev && metricKey) {
            focusedThisBlock = true
            this.emit({
              type: 'CUSTOM',
              runId,
              reportId,
              name: 'TRACE_FOCUS',
              value: {
                evidenceId: ev.evidence_id,
                metricKey,
                skillId: ev.skill_id,
              },
              timestamp: nowTimestamp(),
            })
          }
        }

        const delayMs = block.type === 'paragraph' ? 58 : 42
        if (!(await this.sleep(reportId, delayMs))) return
      }

      this.emit({
        type: 'TEXT_MESSAGE_END',
        runId,
        reportId,
        block,
        timestamp: nowTimestamp(),
      })
    }

    const hasMissingInDraft = targetBlocks.some(block => block.failed_skill_id)
    const finalStatus: ReportStatus = hasMissingInDraft
      ? 'PARTIAL_SUCCESS'
      : 'COMPLETED'

    this.emit({
      type: 'STEP_FINISHED',
      runId,
      reportId,
      stepName: 'step4',
      timestamp: nowTimestamp(),
    })
    this.emit({
      type: 'RUN_FINISHED',
      runId,
      reportId,
      finalStatus,
      timestamp: nowTimestamp(),
    })

    this.runs.delete(reportId)
  }

  async startPartialRetryRun(params: {
    reportId: string
    statDate: string
    targetSkills: SystemSkillConfig[]
  }) {
    const { reportId, statDate, targetSkills } = params
    if (targetSkills.length === 0) return

    this.cancelRun(reportId)
    const ctrl: ActiveRunControl = { abort: new AbortController(), cancelled: false, timers: new Set() }
    this.runs.set(reportId, ctrl)
    const runId = `retry_${Date.now().toString(36)}`

    this.emit({
      type: 'RUN_STARTED',
      runId,
      reportId,
      mode: 'retry',
      timestamp: nowTimestamp(),
    })
    this.emit({
      type: 'STEP_STARTED',
      runId,
      reportId,
      stepName: 'step2',
      timestamp: nowTimestamp(),
    })

    const recoveredSkillIds: string[] = []
    let firstRecoveredEv: EvidenceItem | undefined
    for (const skill of targetSkills) {
      const pages = await this.runSkill(ctrl, reportId, runId, statDate, skill)
      if (ctrl.cancelled) return
      if (pages.length && !pages.some(page => page.missing_metrics?.length)) recoveredSkillIds.push(skill.skill_id)
      firstRecoveredEv ??= pages[0]
    }
    const ts = nowTimestamp()

    this.emit({
      type: 'STEP_FINISHED',
      runId,
      reportId,
      stepName: 'step2',
      timestamp: ts,
    })

    this.emit({
      type: 'STATE_DELTA',
      runId,
      reportId,
      patch: {
        updated_at: ts,
        auth_channel_verified_at: ts,
        recoveredSkillIds,
      },
      timestamp: ts,
    })

    if (firstRecoveredEv?.metrics[0]) {
      this.emit({
        type: 'CUSTOM',
        runId,
        reportId,
        name: 'TRACE_FOCUS',
        value: {
          evidenceId: firstRecoveredEv.evidence_id,
          metricKey: firstRecoveredEv.metrics[0].metric_key,
          skillId: firstRecoveredEv.skill_id,
        },
        timestamp: ts,
      })
    }

    this.emit({
      type: 'RUN_FINISHED',
      runId,
      reportId,
      finalStatus: recoveredSkillIds.length === targetSkills.length ? 'COMPLETED' : 'PARTIAL_SUCCESS',
      timestamp: ts,
    })

    this.runs.delete(reportId)
  }
}

/** Shared report event bus and interactive task controller. */
export const agUiOrchestrator = new AgUiOrchestrator()
