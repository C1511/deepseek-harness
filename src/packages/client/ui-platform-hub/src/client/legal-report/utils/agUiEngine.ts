import type {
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
import { buildContentBlocksForDate, buildEvidencesForDate } from '../data/mockData.ts'

/**
 * Standard AG-UI (Agent-User Interaction Protocol) event union
 * implemented as an in-browser event bus so the UI consumes real AG-UI semantics
 * and can seamlessly switch to a backend SSE stream in production.
 */
export type AgUiEvent =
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

    const ctrl: ActiveRunControl = { cancelled: false, timers: new Set() }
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

    // STEP 2: 系统取数并发执行 (Normal & verified Key skills run concurrently; CAPTCHA skills open wide remote browser modal)
    this.emit({
      type: 'STEP_STARTED',
      runId,
      reportId,
      stepName: 'step2',
      timestamp: nowTimestamp(),
    })

    const fullEvidences = buildEvidencesForDate(statDate, {
      omitSys3: false,
      seedShift: 1,
    })
    const evidenceBySkill = new Map<string, EvidenceItem[]>()
    for (const ev of fullEvidences) {
      const list = evidenceBySkill.get(ev.skill_id) ?? []
      list.push(ev)
      evidenceBySkill.set(ev.skill_id, list)
    }

    const willFailSys3Timeout =
      simulateSys3Timeout &&
      !skippedSkillIds.has('skill_sys_03') &&
      enabledSkills.some(s => s.skill_id === 'skill_sys_03')

    const autoSkills = enabledSkills.filter(
      s =>
        s.system_type !== 'CAPTCHA_LOGIN' && !skippedSkillIds.has(s.skill_id),
    )

    const autoPromises = autoSkills.map(async (sk, idx) => {
      const startDelay = 120 + Math.floor(idx / 3) * 300 + (idx % 3) * 80
      if (!(await this.sleep(reportId, startDelay))) return

      const toolCallId = `${runId}_${sk.skill_id}`
      this.emit({
        type: 'TOOL_CALL_START',
        runId,
        reportId,
        toolCallId,
        skillId: sk.skill_id,
        systemName: sk.system_name,
        interceptApi: sk.intercept_api,
        timestamp: nowTimestamp(),
      })

      const execTime = 680 + (idx % 4) * 300
      if (!(await this.sleep(reportId, execTime))) return

      const isSys3Timeout =
        willFailSys3Timeout && sk.skill_id === 'skill_sys_03'
      const ts = nowTimestamp()

      if (isSys3Timeout) {
        this.emit({
          type: 'TOOL_CALL_RESULT',
          runId,
          reportId,
          toolCallId,
          skillId: sk.skill_id,
          status: 'FAILED',
          durationMs: 12400,
          evidences: [],
          errorMsg: '页面加载超时，涉案财物统计台账未返回',
          timestamp: ts,
        })
      } else {
        const matchedEvs = (evidenceBySkill.get(sk.skill_id) ?? []).map(e => ({
          ...e,
          captured_at: ts,
        }))
        this.emit({
          type: 'TOOL_CALL_RESULT',
          runId,
          reportId,
          toolCallId,
          skillId: sk.skill_id,
          status: 'SUCCESS',
          durationMs: 2400 + idx * 280,
          evidences: matchedEvs,
          timestamp: ts,
        })
      }
    })

    // Captcha / Credential systems trigger sequential wide-screen Remote Browser Takeover modal
    const captchaTask = (async () => {
      if (captchaSkills.length === 0) return
      if (!(await this.sleep(reportId, 380))) return

      for (const sk of captchaSkills) {
        if (this.runs.get(reportId)?.cancelled) return

        this.emit({
          type: 'CUSTOM',
          runId,
          reportId,
          name: 'SKILL_WAITING_LOGIN',
          value: { skillId: sk.skill_id },
          timestamp: nowTimestamp(),
        })

        this.emit({
          type: 'CUSTOM',
          runId,
          reportId,
          name: 'BROWSER_TAKEOVER_REQUIRED',
          value: {
            reportId,
            skillId: sk.skill_id,
            systemName: sk.system_name,
            targetUrl: sk.target_url,
            menuPath: sk.menu_path,
          },
          timestamp: nowTimestamp(),
        })

        const decision = await this.waitForBrowserTakeover(reportId)
        if (!decision || this.runs.get(reportId)?.cancelled) return

        this.emit({
          type: 'CUSTOM',
          runId,
          reportId,
          name: 'BROWSER_TAKEOVER_RESOLVED',
          value: { skillId: sk.skill_id, action: decision.action },
          timestamp: nowTimestamp(),
        })

        const toolCallId = `${runId}_${sk.skill_id}`
        if (decision.action === 'complete_login') {
          this.emit({
            type: 'TOOL_CALL_START',
            runId,
            reportId,
            toolCallId,
            skillId: sk.skill_id,
            systemName: sk.system_name,
            interceptApi: sk.intercept_api,
            timestamp: nowTimestamp(),
          })

          if (!(await this.sleep(reportId, 950))) return

          const ts = nowTimestamp()
          const matchedEvs = (evidenceBySkill.get(sk.skill_id) ?? []).map(
            e => ({
              ...e,
              captured_at: ts,
            }),
          )
          this.emit({
            type: 'TOOL_CALL_RESULT',
            runId,
            reportId,
            toolCallId,
            skillId: sk.skill_id,
            status: 'SUCCESS',
            durationMs: 3600,
            evidences: matchedEvs,
            timestamp: ts,
          })
        } else {
          skippedSkillIds.add(sk.skill_id)
          this.emit({
            type: 'TOOL_CALL_RESULT',
            runId,
            reportId,
            toolCallId,
            skillId: sk.skill_id,
            status: 'FAILED',
            durationMs: 0,
            evidences: [],
            errorMsg: '用户暂先跳过远程浏览器登录接管',
            timestamp: nowTimestamp(),
          })
        }
      }
    })()

    await Promise.all([...autoPromises, captchaTask])
    if (this.runs.get(reportId)?.cancelled) return

    // Optional HITL Pause when Sys3 timed out
    let omitSys3InDraft = skippedSkillIds.has('skill_sys_03')
    const omitSys4InDraft = skippedSkillIds.has('skill_sys_04')
    let manualSys3Text: string | null = null

    if (willFailSys3Timeout) {
      this.emit({
        type: 'CUSTOM',
        runId,
        reportId,
        name: 'HITL_INTERRUPT',
        value: {
          reportId,
          skillId: 'skill_sys_03',
          systemName: '系统3',
          metricLabel: '涉案财物入库与处置',
          errorMsg: '页面加载超时，涉案财物统计台账未返回',
        },
        timestamp: nowTimestamp(),
      })

      const decision = await this.waitForHitl(reportId)
      if (!decision || this.runs.get(reportId)?.cancelled) return

      this.emit({
        type: 'CUSTOM',
        runId,
        reportId,
        name: 'HITL_RESOLVED',
        value: { skillId: 'skill_sys_03', action: decision.action },
        timestamp: nowTimestamp(),
      })

      if (decision.action === 'retry') {
        const retryToolId = `${runId}_skill_sys_03_retry`
        this.emit({
          type: 'TOOL_CALL_START',
          runId,
          reportId,
          toolCallId: retryToolId,
          skillId: 'skill_sys_03',
          systemName: '系统3',
          interceptApi: '/api/v1/sys03/property-daily-stat',
          timestamp: nowTimestamp(),
        })
        if (!(await this.sleep(reportId, 1100))) return

        const ts = nowTimestamp()
        const recoveredEvs = (evidenceBySkill.get('skill_sys_03') ?? []).map(
          e => ({
            ...e,
            captured_at: ts,
          }),
        )
        this.emit({
          type: 'TOOL_CALL_RESULT',
          runId,
          reportId,
          toolCallId: retryToolId,
          skillId: 'skill_sys_03',
          status: 'SUCCESS',
          durationMs: 3200,
          evidences: recoveredEvs,
          timestamp: ts,
        })
        omitSys3InDraft = false
      } else if (decision.action === 'manual') {
        manualSys3Text = decision.manualText.trim()
        omitSys3InDraft = true
      } else {
        omitSys3InDraft = true
      }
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

    const rawBlocks = buildContentBlocksForDate(statDate, {
      omitSys3: omitSys3InDraft,
      omitSys4: omitSys4InDraft,
    })
    const targetBlocks: ContentBlock[] = rawBlocks.map((blk) => {
      if (manualSys3Text && blk.failed_skill_id === 'skill_sys_03') {
        return {
          ...blk,
          text: `涉案财物规范管理方面，${manualSys3Text}（人工补录）。`,
          failed_skill_id: undefined,
        }
      }
      return blk
    })

    const evidenceLookup = new Map<string, EvidenceItem>()
    for (const ev of fullEvidences) {
      evidenceLookup.set(ev.evidence_id, ev)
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

    const hasMissingInDraft =
      (omitSys3InDraft && !manualSys3Text) || omitSys4InDraft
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
    targetSkills: { skill_id: string; system_name: string; intercept_api: string }[]
  }) {
    const { reportId, statDate, targetSkills } = params
    if (targetSkills.length === 0) return

    this.cancelRun(reportId)
    const ctrl: ActiveRunControl = { cancelled: false, timers: new Set() }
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

    const fullEvidences = buildEvidencesForDate(statDate, {
      omitSys3: false,
      seedShift: 0,
    })

    for (const sk of targetSkills) {
      this.emit({
        type: 'TOOL_CALL_START',
        runId,
        reportId,
        toolCallId: `${runId}_${sk.skill_id}`,
        skillId: sk.skill_id,
        systemName: sk.system_name,
        interceptApi: sk.intercept_api,
        timestamp: nowTimestamp(),
      })
    }

    if (!(await this.sleep(reportId, 1300))) return

    const ts = nowTimestamp()
    const recoveredSkillIds = targetSkills.map(s => s.skill_id)
    let firstRecoveredEv: EvidenceItem | null = null

    for (const sk of targetSkills) {
      const matched = fullEvidences
        .filter(e => e.skill_id === sk.skill_id)
        .map(e => ({ ...e, captured_at: ts }))
      if (!firstRecoveredEv && matched[0]) {
        firstRecoveredEv = matched[0]
      }
      this.emit({
        type: 'TOOL_CALL_RESULT',
        runId,
        reportId,
        toolCallId: `${runId}_${sk.skill_id}`,
        skillId: sk.skill_id,
        status: 'SUCCESS',
        durationMs: 3400,
        evidences: matched,
        timestamp: ts,
      })
    }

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
      finalStatus: 'COMPLETED',
      timestamp: ts,
    })

    this.runs.delete(reportId)
  }
}

export const agUiOrchestrator = new AgUiOrchestrator()
