import { t as legalReportT } from './locales/index.ts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle2 } from 'lucide-react'
import type {
  ActiveRunState,
  AppView,
  BrowserTakeoverDecision,
  DailyReportTask,
  HitlDecision,
  KeyAuthDecision,
  ReportTemplate,
  ScheduleConfig,
  SystemSkillConfig,
} from './types/report.ts'
import {
  buildContentBlocksForDate,
  createInitialReports,
  INITIAL_SCHEDULE_CONFIG,
  INITIAL_SYSTEM_SKILLS,
  REPORT_TEMPLATES,
} from './data/mockData.ts'
import { WorkspaceView } from './components/WorkspaceView.tsx'
import { ReportListView } from './components/ReportListView.tsx'
import { ReportConfigView } from './components/ReportConfigView.tsx'
import { ReportDetailView } from './components/ReportDetailView.tsx'
import { exportCleanReportDocx } from './utils/exportDocx.ts'
import { agUiOrchestrator } from './utils/agUiEngine.ts'
import type { AgUiEvent } from './utils/agUiEngine.ts'
import './styles/base.css'
import './styles/common.css'
import './styles/pages.css'
import './styles/workbench.css'

const DEFAULT_REPORT_TEMPLATE = REPORT_TEMPLATES[0]

function withoutRun(
  runs: Record<string, ActiveRunState>,
  reportId: string,
): Record<string, ActiveRunState> {
  return Object.fromEntries(Object.entries(runs).filter(([id]) => id !== reportId))
}

const STORAGE_KEYS = {
  reports: 'szys_platform_v1_reports',
  skills: 'szys_platform_v1_skills',
  schedule: 'szys_platform_v1_schedule',
  templates: 'szys_platform_v1_templates',
}

function loadFromStorage<T>(key: string, fallback: () => T): T {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback()
    return JSON.parse(raw) as T
  } catch (error) {
    void error
    return fallback()
  }
}

function loadMigratedSkills(): SystemSkillConfig[] {
  const stored = loadFromStorage<SystemSkillConfig[]>(
    STORAGE_KEYS.skills,
    () => INITIAL_SYSTEM_SKILLS,
  )
  if (!Array.isArray(stored) || stored.length === 0) {
    return INITIAL_SYSTEM_SKILLS
  }
  const defaultById = new Map(
    INITIAL_SYSTEM_SKILLS.map(s => [s.skill_id, s]),
  )
  const validTypes = new Set(['NORMAL', 'API_KEY', 'CAPTCHA_LOGIN'])
  return stored.map((sk) => {
    const def = defaultById.get(sk.skill_id)
    if (!def) return sk
    const resolvedType = validTypes.has(sk.system_type)
      ? sk.system_type
      : def.system_type
    return {
      ...def,
      ...sk,
      system_type: resolvedType,
      api_key: sk.api_key !== undefined ? sk.api_key : def.api_key,
    }
  })
}

function loadMigratedTemplates(): ReportTemplate[] {
  const stored = loadFromStorage<ReportTemplate[]>(
    STORAGE_KEYS.templates,
    () => REPORT_TEMPLATES,
  )
  if (!Array.isArray(stored) || stored.length === 0) {
    return REPORT_TEMPLATES
  }
  const builtInIds = new Set(REPORT_TEMPLATES.map(t => t.id))
  const customOnly = stored
    .filter(t => t.id && !builtInIds.has(t.id))
    .map(t => ({
      id: t.id,
      name: t.name,
      updatedAt: t.updatedAt,
      sections: Array.isArray(t.sections) ? t.sections : [],
      rules: Array.isArray(t.rules) ? t.rules : [],
      isBuiltIn: false,
    }))
  return [...REPORT_TEMPLATES, ...customOnly]
}

function nowTimestamp(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export function LegalReportPage() {
  const [view, setView] = useState<AppView>({ type: 'workspace' })
  const [reports, setReports] = useState<DailyReportTask[]>(() =>
    loadFromStorage(STORAGE_KEYS.reports, createInitialReports),
  )
  const [skills, setSkills] = useState<SystemSkillConfig[]>(loadMigratedSkills)
  const [templates, setTemplates] = useState<ReportTemplate[]>(
    loadMigratedTemplates,
  )
  const [schedule, setSchedule] = useState<ScheduleConfig>(() => {
    const loaded = loadFromStorage<Partial<ScheduleConfig>>(
      STORAGE_KEYS.schedule,
      () => INITIAL_SCHEDULE_CONFIG,
    )
    return {
      template_id: loaded.template_id ?? INITIAL_SCHEDULE_CONFIG.template_id,
      fault_tolerance:
        loaded.fault_tolerance ?? INITIAL_SCHEDULE_CONFIG.fault_tolerance,
      max_concurrency:
        loaded.max_concurrency ?? INITIAL_SCHEDULE_CONFIG.max_concurrency,
    }
  })

  const [activeRuns, setActiveRuns] = useState<Record<string, ActiveRunState>>({})
  const [toastMsg, setToastMsg] = useState<string | null>(null)
  const traceSeqRef = useRef(0)
  const reportsRef = useRef(reports)
  reportsRef.current = reports

  // Persist to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.reports, JSON.stringify(reports))
    } catch (error) {
      void error
      // ignore storage quota errors
    }
  }, [reports])

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.skills, JSON.stringify(skills))
    } catch (error) {
      void error
      // ignore
    }
  }, [skills])

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.schedule, JSON.stringify(schedule))
    } catch (error) {
      void error
      // ignore
    }
  }, [schedule])

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.templates, JSON.stringify(templates))
    } catch (error) {
      void error
      // ignore
    }
  }, [templates])

  const showToast = (msg: string) => {
    setToastMsg(msg)
  }

  useEffect(() => {
    if (!toastMsg) return
    const t = setTimeout(() =>{  setToastMsg(null) }, 3200)
    return () =>{  clearTimeout(t) }
  }, [toastMsg])

  // Subscribe once to AG-UI Event Bus and reduce protocol events into application & active run state
  useEffect(() => {
    const unsubscribe = agUiOrchestrator.subscribe((event: AgUiEvent) => {
      switch (event.type) {
        case 'RUN_STARTED': {
          setActiveRuns(prev => ({
            ...prev,
            [event.reportId]: {
              runId: event.runId,
              reportId: event.reportId,
              mode: event.mode,
              phase: event.mode === 'retry' ? 'step2' : 'step1',
            },
          }))
          break
        }

        case 'STEP_STARTED': {
          setActiveRuns((prev) => {
            const cur = prev[event.reportId]
            if (!cur || cur.runId !== event.runId) return prev
            return {
              ...prev,
              [event.reportId]: {
                ...cur,
                phase: event.stepName,
              },
            }
          })
          break
        }

        case 'TOOL_CALL_START': {
          setReports(prev =>
            prev.map((r) => {
              if (r.report_id !== event.reportId) return r
              return {
                ...r,
                skill_executions: r.skill_executions.map(ex =>
                  ex.skill_id === event.skillId
                    ? { ...ex, status: 'RUNNING', error_msg: undefined }
                    : ex,
                ),
              }
            }),
          )
          break
        }

        case 'TOOL_CALL_RESULT': {
          setReports(prev =>
            prev.map((r) => {
              if (r.report_id !== event.reportId) return r

              const mergedEvidences = [...r.evidences]
              for (const ev of event.evidences) {
                const existingIdx = mergedEvidences.findIndex(
                  e => e.evidence_id === ev.evidence_id,
                )
                if (existingIdx >= 0) {
                  mergedEvidences[existingIdx] = ev
                } else {
                  mergedEvidences.push(ev)
                }
              }
              mergedEvidences.sort((a, b) => a.skill_id.localeCompare(b.skill_id))

              const totalMetrics = event.evidences.reduce(
                (acc, e) => acc + e.metrics.length,
                0,
              )

              return {
                ...r,
                evidences: mergedEvidences,
                skill_executions: r.skill_executions.map(ex =>
                  ex.skill_id === event.skillId
                    ? {
                      ...ex,
                      status: event.status,
                      duration_ms: event.durationMs,
                      executed_at: event.timestamp,
                      extracted_count:
                          event.status === 'SUCCESS' ? totalMetrics || 2 : 0,
                      error_msg: event.errorMsg,
                      raw_summary: event.evidences[0]?.raw_api_data,
                    }
                    : ex,
                ),
              }
            }),
          )

          if (event.status === 'SUCCESS') {
            setSkills(prev =>
              prev.map(sk =>
                sk.skill_id === event.skillId && sk.health === 'ERROR'
                  ? {
                    ...sk,
                    health: 'READY',
                    last_run_text: legalReportT('legalReport.LegalReportPage.1'),
                    last_duration_s: Number((event.durationMs / 1000).toFixed(1)),
                  }
                  : sk,
              ),
            )
          }
          break
        }

        case 'STATE_DELTA': {
          const { patch } = event
          setReports(prev =>
            prev.map((r) => {
              if (r.report_id !== event.reportId) return r

              let nextBlocks = r.content_blocks
              if (patch.recoveredSkillIds && patch.recoveredSkillIds.length > 0) {
                const recoveredSet = new Set(patch.recoveredSkillIds)
                if (r.content_blocks.length === 0) {
                  nextBlocks = buildContentBlocksForDate(r.stat_date, {
                    omitSys3: false,
                  })
                } else {
                  nextBlocks = r.content_blocks.map((blk) => {
                    if (
                      blk.failed_skill_id &&
                      recoveredSet.has(blk.failed_skill_id) &&
                      blk.recovered_text
                    ) {
                      return {
                        ...blk,
                        text: blk.recovered_text,
                        failed_skill_id: undefined,
                      }
                    }
                    return blk
                  })
                }
              }

              return {
                ...r,
                ...(patch.status ? { status: patch.status } : {}),
                ...(patch.auth_channel_verified_at
                  ? { auth_channel_verified_at: patch.auth_channel_verified_at }
                  : {}),
                ...(patch.updated_at ? { updated_at: patch.updated_at } : {}),
                content_blocks: nextBlocks,
              }
            }),
          )
          break
        }

        case 'TEXT_MESSAGE_START': {
          setActiveRuns((prev) => {
            const cur = prev[event.reportId]
            if (!cur || cur.runId !== event.runId) return prev
            return {
              ...prev,
              [event.reportId]: {
                ...cur,
                streamingBlock: {
                  id: event.blockId,
                  type: event.blockType,
                  text: '',
                },
              },
            }
          })
          break
        }

        case 'TEXT_MESSAGE_CONTENT': {
          setActiveRuns((prev) => {
            const cur = prev[event.reportId]
            if (
              !cur ||
              cur.runId !== event.runId ||
              !cur.streamingBlock ||
              cur.streamingBlock.id !== event.blockId
            ) {
              return prev
            }
            return {
              ...prev,
              [event.reportId]: {
                ...cur,
                streamingBlock: {
                  ...cur.streamingBlock,
                  text: cur.streamingBlock.text + event.delta,
                },
              },
            }
          })
          break
        }

        case 'TEXT_MESSAGE_END': {
          setReports(prev =>
            prev.map((r) => {
              if (r.report_id !== event.reportId) return r
              const exists = r.content_blocks.some(b => b.id === event.block.id)
              return {
                ...r,
                content_blocks: exists
                  ? r.content_blocks.map(b =>
                    b.id === event.block.id ? event.block : b,
                  )
                  : [...r.content_blocks, event.block],
              }
            }),
          )
          setActiveRuns((prev) => {
            const cur = prev[event.reportId]
            if (!cur || cur.runId !== event.runId) return prev
            return {
              ...prev,
              [event.reportId]: {
                ...cur,
                streamingBlock: undefined,
              },
            }
          })
          break
        }

        case 'CUSTOM': {
          if (event.name === 'PRECHECK_SUMMARY') {
            setActiveRuns((prev) => {
              const cur = prev[event.reportId]
              if (!cur || cur.runId !== event.runId) return prev
              return {
                ...prev,
                [event.reportId]: {
                  ...cur,
                  systemTypeCounts: event.value.systemTypeCounts,
                  keyChecks: event.value.keyChecks,
                },
              }
            })
          } else if (event.name === 'KEY_CHECK_UPDATE') {
            setActiveRuns((prev) => {
              const cur = prev[event.reportId]
              if (!cur || cur.runId !== event.runId) return prev
              const list = cur.keyChecks ?? []
              const exists = list.some(
                item => item.skillId === event.value.skillId,
              )
              return {
                ...prev,
                [event.reportId]: {
                  ...cur,
                  keyChecks: exists
                    ? list.map(item =>
                      item.skillId === event.value.skillId
                        ? event.value
                        : item,
                    )
                    : [...list, event.value],
                },
              }
            })
          } else if (event.name === 'KEY_AUTH_REQUIRED') {
            setActiveRuns((prev) => {
              const cur = prev[event.reportId]
              if (!cur || cur.runId !== event.runId) return prev
              return {
                ...prev,
                [event.reportId]: {
                  ...cur,
                  phase: 'key_auth',
                  keyAuthPrompt: event.value,
                },
              }
            })
          } else if (event.name === 'KEY_AUTH_RESOLVED') {
            setActiveRuns((prev) => {
              const cur = prev[event.reportId]
              if (!cur || cur.runId !== event.runId) return prev
              return {
                ...prev,
                [event.reportId]: {
                  ...cur,
                  phase: 'step1',
                  keyAuthPrompt: undefined,
                },
              }
            })
            // Automatically sync renewed API key back into corresponding system configuration!
            if (event.value.action === 'update_key' && event.value.newKey) {
              const nextKey = event.value.newKey
              const targetId = event.value.skillId
              setSkills(prev =>
                prev.map(sk =>
                  sk.skill_id === targetId
                    ? { ...sk, api_key: nextKey, health: 'READY' }
                    : sk,
                ),
              )
              showToast('新密钥已自动更新至对应系统规则配置')
            }
          } else if (event.name === 'SKILL_WAITING_LOGIN') {
            setReports(prev =>
              prev.map((r) => {
                if (r.report_id !== event.reportId) return r
                return {
                  ...r,
                  skill_executions: r.skill_executions.map(ex =>
                    ex.skill_id === event.value.skillId
                      ? { ...ex, status: 'WAITING_LOGIN', error_msg: undefined }
                      : ex,
                  ),
                }
              }),
            )
          } else if (event.name === 'BROWSER_TAKEOVER_REQUIRED') {
            setActiveRuns((prev) => {
              const cur = prev[event.reportId]
              if (!cur || cur.runId !== event.runId) return prev
              return {
                ...prev,
                [event.reportId]: {
                  ...cur,
                  phase: 'browser_takeover',
                  browserTakeoverPrompt: event.value,
                },
              }
            })
          } else if (event.name === 'BROWSER_TAKEOVER_RESOLVED') {
            setActiveRuns((prev) => {
              const cur = prev[event.reportId]
              if (!cur || cur.runId !== event.runId) return prev
              return {
                ...prev,
                [event.reportId]: {
                  ...cur,
                  phase: 'step2',
                  browserTakeoverPrompt: undefined,
                },
              }
            })
          } else if (event.name === 'HITL_INTERRUPT') {
            setActiveRuns((prev) => {
              const cur = prev[event.reportId]
              if (!cur || cur.runId !== event.runId) return prev
              return {
                ...prev,
                [event.reportId]: {
                  ...cur,
                  phase: 'hitl',
                  hitlPrompt: event.value,
                },
              }
            })
          } else if (event.name === 'HITL_RESOLVED') {
            setActiveRuns((prev) => {
              const cur = prev[event.reportId]
              if (!cur || cur.runId !== event.runId) return prev
              return {
                ...prev,
                [event.reportId]: {
                  ...cur,
                  phase: 'step2',
                  hitlPrompt: undefined,
                },
              }
            })
          } else {
            traceSeqRef.current += 1
            const seq = traceSeqRef.current
            setActiveRuns((prev) => {
              const cur = prev[event.reportId]
              if (!cur || cur.runId !== event.runId) return prev
              return {
                ...prev,
                [event.reportId]: {
                  ...cur,
                  latestTraceFocus: {
                    ...event.value,
                    seq,
                  },
                },
              }
            })
          }
          break
        }

        case 'RUN_FINISHED': {
          setReports(prev =>
            prev.map((r) => {
              if (r.report_id !== event.reportId) return r
              const hasFailed = r.skill_executions.some(e => e.status === 'FAILED')
              const resolvedStatus =
                event.finalStatus === 'PARTIAL_SUCCESS' || hasFailed
                  ? 'PARTIAL_SUCCESS'
                  : 'COMPLETED'
              return {
                ...r,
                status: resolvedStatus,
                updated_at: event.timestamp,
              }
            }),
          )

          setActiveRuns((prev) => {
            const cur = prev[event.reportId]
            if (!cur || cur.runId !== event.runId) return prev
            return withoutRun(prev, event.reportId)
          })

          showToast(
            event.finalStatus === 'PARTIAL_SUCCESS'
              ? '日报已生成（含缺失项，可随时局部重试）'
              : '日报生成完成',
          )
          break
        }

        case 'RUN_ERROR': {
          setActiveRuns((prev) => {
            return withoutRun(prev, event.reportId)
          })
          showToast(event.message)
          break
        }

        case 'STEP_FINISHED':
        default:
          break
      }
    })

    return () => {
      unsubscribe()
      agUiOrchestrator.cancelAll()
    }
  }, [])

  // Build retryingIds map from activeRuns for list view compatibility
  const retryingIds = useMemo(() => {
    const map: Record<string, boolean> = {}
    for (const [id, run] of Object.entries(activeRuns)) {
      if (run.mode === 'retry') {
        map[id] = true
      }
    }
    return map
  }, [activeRuns])

  const activeRunIds = useMemo(() => {
    const map: Record<string, boolean> = {}
    for (const id of Object.keys(activeRuns)) {
      map[id] = true
    }
    return map
  }, [activeRuns])

  const handleOpenDetail = (reportId: string) => {
    setReports(prev =>
      prev.map(r =>
        r.report_id === reportId ? { ...r, is_viewed: true } : r,
      ),
    )
    setView({ type: 'report-detail', reportId })
  }

  const handleSaveReport = (updated: DailyReportTask) => {
    setReports(prev =>
      prev.map(r => (r.report_id === updated.report_id ? updated : r)),
    )
  }

  const handleExportWord = async (report: DailyReportTask) => {
    try {
      showToast(`正在导出：${report.title}.docx`)
      await exportCleanReportDocx(report)
      showToast(`已导出纯净版 Word：${report.title}_纯净版.docx`)
    } catch (error) {
      void error
      showToast('导出 Word 失败，请重试')
    }
  }

  // Partial or full retry for failed Skills driven by AG-UI Event Bus
  const handleRetryReport = (reportId: string, specificSkillId?: string) => {
    if (activeRuns[reportId]) return
    const targetReport = reportsRef.current.find(r => r.report_id === reportId)
    if (!targetReport) return

    const targetSkills = targetReport.skill_executions
      .filter(exec =>
        specificSkillId
          ? exec.skill_id === specificSkillId
          : exec.status === 'FAILED',
      )
      .map(exec => ({
        skill_id: exec.skill_id,
        system_name: exec.system_name,
        intercept_api: exec.intercept_api,
      }))

    if (targetSkills.length === 0) return

    showToast(
      specificSkillId
        ? '已启动单点局部重试'
        : `正在局部重试 ${targetSkills.length} 个异常系统`,
    )

    void agUiOrchestrator.startPartialRetryRun({
      reportId,
      statDate: targetReport.stat_date,
      targetSkills,
    })
  }

  // Generate a new report immediately via AG-UI Event Bus and open Detail Workbench live!
  const handleGenerateReport = (
    statDate: string,
    options?: {
      simulateSys3KeyInvalid?: boolean
      simulateSys3Timeout?: boolean
    },
  ) => {
    const enabledSkills = skills.filter(s => s.enabled)
    if (enabledSkills.length === 0) return

    const tpl =
      templates.find(t => t.id === schedule.template_id) ?? DEFAULT_REPORT_TEMPLATE
    const ts = nowTimestamp()
    const newId = `rpt_${statDate.replace(/-/g, '')}_${Date.now().toString().slice(-4)}`

    const initialExecs = enabledSkills.map(sk => ({
      skill_id: sk.skill_id,
      system_name: sk.system_name,
      system_type: sk.system_type,
      status: 'PENDING' as const,
      duration_ms: 0,
      executed_at: '-',
      intercept_api: sk.intercept_api,
      extracted_count: 0,
    }))

    const newTask: DailyReportTask = {
      report_id: newId,
      title: legalReportT('legalReport.LegalReportPage.2', { p0: statDate }),
      stat_date: statDate,
      status: 'COLLECTING',
      trigger_type: 'MANUAL',
      created_at: ts,
      updated_at: ts,
      is_viewed: true,
      template_name: tpl.name,
      auth_channel_verified_at: ts,
      skill_executions: initialExecs,
      evidences: [],
      content_blocks: [],
    }

    setReports(prev => [newTask, ...prev])
    // Open the dual-pane workbench immediately so the user watches live streaming generation
    setView({ type: 'report-detail', reportId: newId })

    void agUiOrchestrator.startReportGenerationRun({
      reportId: newId,
      statDate,
      enabledSkills,
      simulateSys3KeyInvalid: Boolean(options?.simulateSys3KeyInvalid),
      simulateSys3Timeout: Boolean(options?.simulateSys3Timeout),
    })
  }

  const handleResolveKeyAuth = (reportId: string, decision: KeyAuthDecision) => {
    agUiOrchestrator.resolveKeyAuth(reportId, decision)
  }

  const handleResolveBrowserTakeover = (
    reportId: string,
    decision: BrowserTakeoverDecision,
  ) => {
    agUiOrchestrator.resolveBrowserTakeover(reportId, decision)
  }

  const handleResolveHitl = (reportId: string, decision: HitlDecision) => {
    agUiOrchestrator.resolveHitl(reportId, decision)
  }

  const handleAddTemplate = (tpl: ReportTemplate) => {
    setTemplates(prev => [...prev, tpl])
    setSchedule(prev => ({ ...prev, template_id: tpl.id }))
    showToast(`已上传并启用新模板：${tpl.name}`)
  }

  const handleDeleteTemplate = (templateId: string) => {
    setTemplates(prev => prev.filter(t => t.id !== templateId || t.isBuiltIn))
    setSchedule(prev =>
      prev.template_id === templateId
        ? { ...prev, template_id: DEFAULT_REPORT_TEMPLATE.id }
        : prev,
    )
    showToast('已删除自定义日报规范模板')
  }

  const handleToggleSkill = (skillId: string) => {
    setSkills(prev =>
      prev.map(s =>
        s.skill_id === skillId ? { ...s, enabled: !s.enabled } : s,
      ),
    )
  }

  const handleToggleAllSkills = (enableAll: boolean) => {
    setSkills(prev => prev.map(s => ({ ...s, enabled: enableAll })))
  }

  const handleUpdateSkill = (updated: SystemSkillConfig) => {
    setSkills(prev =>
      prev.map(s => (s.skill_id === updated.skill_id ? updated : s)),
    )
  }

  const handleToggleArchiveReport = (reportId: string) => {
    const ts = nowTimestamp()
    const report = reportsRef.current.find(item => item.report_id === reportId)
    if (report === undefined) return
    const nextArchived = !report.is_archived
    setReports(prev =>
      prev.map((r) => {
        if (r.report_id !== reportId) return r
        return {
          ...r,
          is_archived: nextArchived,
          archived_at: nextArchived ? ts : undefined,
          is_viewed: true,
        }
      }),
    )
    showToast(nextArchived ? '日报已确认归档' : '已取消归档')
  }

  const handleDeleteReport = (reportId: string) => {
    agUiOrchestrator.cancelRun(reportId)
    setActiveRuns((prev) => {
      if (!prev[reportId]) return prev
      return withoutRun(prev, reportId)
    })
    setReports(prev => prev.filter(r => r.report_id !== reportId))
    showToast('已删除日报')
  }

  const handleResetDemo = () => {
    agUiOrchestrator.cancelAll()
    setActiveRuns({})
    localStorage.removeItem(STORAGE_KEYS.reports)
    localStorage.removeItem(STORAGE_KEYS.skills)
    localStorage.removeItem(STORAGE_KEYS.schedule)
    localStorage.removeItem(STORAGE_KEYS.templates)
    setReports(createInitialReports())
    setSkills(INITIAL_SYSTEM_SKILLS)
    setTemplates(REPORT_TEMPLATES)
    setSchedule(INITIAL_SCHEDULE_CONFIG)
    setView({ type: 'workspace' })
    showToast('已恢复初始演示数据')
  }

  // Report detail replaces only the host's main panel; its sidebar stays visible.
  if (view.type === 'report-detail') {
    const activeReport = reports.find(r => r.report_id === view.reportId)
    if (!activeReport) {
      return (
        <div className="sz-legal-report sz-error-page">
          <div className="sz-text-secondary">{legalReportT('legalReport.LegalReportPage.3')}</div>
          <button
            type="button"
            onClick={() =>{  setView({ type: 'report-list' }) }}
            className="sz-btn sz-btn-primary"
          >
            {legalReportT('legalReport.LegalReportPage.4')}</button>
        </div>
      )
    }

    const activeRun = activeRuns[activeReport.report_id]

    return (
      <div className="sz-legal-report">
        <ReportDetailView
          report={activeReport}
          activeRun={activeRun}
          isRetrying={Boolean(retryingIds[activeReport.report_id])}
          onBack={() =>{  setView({ type: 'report-list' }) }}
          onSaveReport={handleSaveReport}
          onRetryFailedSkills={handleRetryReport}
          onResolveKeyAuth={(decision) =>{
            handleResolveKeyAuth(activeReport.report_id, decision) }
          }
          onResolveBrowserTakeover={(decision) =>{
            handleResolveBrowserTakeover(activeReport.report_id, decision) }
          }
          onResolveHitl={(decision) =>{
            handleResolveHitl(activeReport.report_id, decision) }
          }
          onToggleArchive={handleToggleArchiveReport}
          onExportWord={(report) => { void handleExportWord(report) }}
          onNotify={showToast}
        />
        {toastMsg && (
          <div className="sz-toast">
            <CheckCircle2 className="sz-icon-16 sz-text-success" />
            <span>{toastMsg}</span>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="sz-legal-report">
      {view.type === 'workspace' && (
        <WorkspaceView
          reports={reports}
          onOpenDetail={handleOpenDetail}
          onGoToReports={() =>{  setView({ type: 'report-list' }) }}
          onResetDemo={handleResetDemo}
        />
      )}

      {view.type === 'report-list' && (
        <ReportListView
          reports={reports}
          skills={skills}
          retryingIds={retryingIds}
          activeRunIds={activeRunIds}
          onOpenConfig={() =>{  setView({ type: 'report-config' }) }}
          onOpenDetail={handleOpenDetail}
          onBack={() =>{  setView({ type: 'workspace' }) }}
          onGenerateReport={handleGenerateReport}
          onRetryReport={(id) =>{  handleRetryReport(id) }}
          onDeleteReport={handleDeleteReport}
        />
      )}

      {view.type === 'report-config' && (
        <ReportConfigView
          schedule={schedule}
          templates={templates}
          skills={skills}
          onBack={() =>{  setView({ type: 'report-list' }) }}
          onUpdateSchedule={setSchedule}
          onAddTemplate={handleAddTemplate}
          onDeleteTemplate={handleDeleteTemplate}
          onToggleSkill={handleToggleSkill}
          onToggleAllSkills={handleToggleAllSkills}
          onUpdateSkill={handleUpdateSkill}
          onNotify={showToast}
        />
      )}

      {/* Global Toast */}
      {toastMsg && (
        <div className="sz-toast">
          <CheckCircle2 className="sz-icon-16 sz-text-success" />
          <span>{toastMsg}</span>
        </div>
      )}
    </div>
  )
}
