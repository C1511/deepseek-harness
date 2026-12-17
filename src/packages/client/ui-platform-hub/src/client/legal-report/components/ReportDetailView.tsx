import { t as legalReportT } from '../locales/index.ts'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  Archive,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Code2,
  Download,
  Edit3,
  ExternalLink,
  KeyRound,
  Maximize2,
  Monitor,
  Pencil,
  RefreshCw,
  RotateCcw,
  Save,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import type {
  ActiveRunState,
  ActiveTraceSelection,
  BrowserTakeoverDecision,
  UKeyBridgeDecision,
  ContentBlock,
  DailyReportTask,
  EvidenceItem,
  HitlDecision,
  KeyAuthDecision,
} from '../types/report.ts'
import { KPI_BBOXES } from '../utils/staticHtmlScreenshot.ts'
import { SystemSnapshotCanvas } from './SystemSnapshotCanvas.tsx'
import {
  KeyRenewalModal,
  RemoteBrowserTakeoverModal,
  UKeyClientBridgeModal,
} from './ExecutionAuthModals.tsx'

interface ReportDetailViewProps {
  report: DailyReportTask
  activeRun?: ActiveRunState | undefined
  isRetrying: boolean
  onBack: () => void
  onSaveReport: (updated: DailyReportTask) => void
  onRetryFailedSkills: (reportId: string, skillId?: string) => void
  onResolveKeyAuth?: (decision: KeyAuthDecision) => void
  onResolveBrowserTakeover?: (decision: BrowserTakeoverDecision) => void
  onResolveUKeyBridge?: (decision: UKeyBridgeDecision) => void
  onResolveHitl?: (decision: HitlDecision) => void
  onToggleArchive: (reportId: string) => void
  onExportWord: (report: DailyReportTask) => void
  onNotify: (msg: string) => void
}

interface ParsedSegment {
  kind: 'text' | 'metric' | 'failed'
  raw: string
  evidenceId?: string | undefined
  metricKey?: string | undefined
  failedSkillId?: string | undefined
  failedSystemName?: string | undefined
  failedMetricLabel?: string | undefined
}

function parseBlockSegments(text: string): ParsedSegment[] {
  const regex = /\{\{([^}]+)\}\}/g
  const segments: ParsedSegment[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({
        kind: 'text',
        raw: text.slice(lastIndex, match.index),
      })
    }
    const inner = match[1]
    if (inner === undefined) continue
    if (inner.startsWith('failed:')) {
      const parts = inner.split(':')
      segments.push({
        kind: 'failed',
        raw: match[0],
        failedSkillId: parts[1] ?? 'skill_sys_03',
        failedSystemName: parts[2] ?? '系统3',
        failedMetricLabel: parts[3] ?? legalReportT('legalReport.components.ReportDetailView.1'),
      })
    } else {
      const [evId, mKey] = inner.split(':')
      segments.push({
        kind: 'metric',
        raw: match[0],
        evidenceId: evId,
        metricKey: mKey,
      })
    }
    lastIndex = match.index + match[0].length
  }

  if (lastIndex < text.length) {
    segments.push({
      kind: 'text',
      raw: text.slice(lastIndex),
    })
  }
  return segments
}

/** Review report paragraphs alongside their captured evidence. */
export const ReportDetailView: React.FC<ReportDetailViewProps> = ({
  report,
  activeRun,
  isRetrying,
  onBack,
  onSaveReport,
  onRetryFailedSkills,
  onResolveKeyAuth,
  onResolveBrowserTakeover,
  onResolveHitl,
  onResolveUKeyBridge,
  onToggleArchive,
  onExportWord,
  onNotify,
}) => {
  const isArchived = Boolean(report.is_archived)
  const isLiveGenerating = Boolean(activeRun && activeRun.mode === 'generate')
  const isReadOnly = isArchived || isLiveGenerating
  // Split pane width percentage (default 46% left, 54% right on desktop)
  const [leftWidthPct, setLeftWidthPct] = useState(46)
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  )
  const splitContainerRef = useRef<HTMLDivElement>(null)
  const isDraggingRef = useRef(false)

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(min-width: 1024px)')
    const handleChange = (e: MediaQueryListEvent) =>{  setIsDesktop(e.matches) }
    mq.addEventListener('change', handleChange)
    return () =>{  mq.removeEventListener('change', handleChange) }
  }, [])

  // Active trace selection (metric + evidence)
  const [activeTrace, setActiveTrace] = useState<ActiveTraceSelection | null>(() => {
    const firstEv = report.evidences[0]
    const firstM = firstEv?.metrics[0]
    return firstEv && firstM
      ? { evidenceId: firstEv.evidence_id, metricKey: firstM.metric_key }
      : null
  })

  // Active system tab on right panel (by skill_id)
  const [activeSkillId, setActiveSkillId] = useState<string>(
    () => report.skill_executions[0]?.skill_id ?? 'skill_sys_01',
  )
  // Active evidence index within the active skill (for multi-page systems like 系统1)
  const [activePageIdx, setActivePageIdx] = useState(0)

  // Right-hand Agent Execution Flow accordion state:
  // Steps 1, 2, 3 collapsed by default; Step 4 (Screenshot Trace) expanded by default
  const [expandedSteps, setExpandedSteps] = useState({
    step1: false,
    step2: false,
    step3: false,
    step4: true,
  })

  // Canvas zoom & lightbox fullscreen & JSON modal
  const [preferStructured, setStructured] = useState(false)
  const [htmlOpen, setHtmlOpen] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [fullscreenOpen, setFullscreenOpen] = useState(false)
  const [jsonModalData, setJsonModalData] = useState<{
    title: string
    payload: Record<string, string | number>
  } | null>(null)

  // Paragraph editing state
  const [editingBlockId, setEditingBlockId] = useState<string | null>(null)
  const [editingBlockDraft, setEditingBlockDraft] = useState('')

  // Inline metric manual revision popover state
  const [editingMetricTarget, setEditingMetricTarget] = useState<{
    evidenceId: string
    metricKey: string
    label: string
    extractedValue: string
    draftValue: string
  } | null>(null)

  // Failed placeholder manual entry modal
  const [manualFallbackTarget, setManualFallbackTarget] = useState<{
    blockId: string
    tokenRaw: string
    skillId: string
    systemName: string
    metricLabel: string
    draftText: string
  } | null>(null)

  // Flash animation state for right -> left paragraph jump
  const [flashedBlockId, setFlashedBlockId] = useState<string | null>(null)
  const blockRefs = useRef<Record<string, HTMLDivElement | null>>({})

  // HITL manual entry modal state + auth modal minimize flags
  const [hitlManualOpen, setHitlManualOpen] = useState(false)
  const [hitlManualDraft, setHitlManualDraft] = useState('')
  const [keyModalMinimized, setKeyModalMinimized] = useState(false)
  const [browserModalMinimized, setBrowserModalMinimized] = useState(false)

  // Auto-follow control: respects manual user navigation if they click a tab/zoom during streaming
  const userTookControlRef = useRef(false)
  const prevRunIdRef = useRef<string | undefined>(undefined)
  const wasRunningRef = useRef(false)

  useEffect(() => {
    if (activeRun?.runId !== prevRunIdRef.current) {
      prevRunIdRef.current = activeRun?.runId
      userTookControlRef.current = false
    }
  }, [activeRun?.runId])

  useEffect(() => {
    if (activeRun?.keyAuthPrompt) {
      setKeyModalMinimized(false)
    }
  }, [activeRun?.keyAuthPrompt?.skillId])

  useEffect(() => {
    if (activeRun?.browserTakeoverPrompt) {
      setBrowserModalMinimized(false)
    }
  }, [activeRun?.browserTakeoverPrompt?.skillId])

  // Auto-expand current AG-UI execution phase; collapse Steps 1-3 cleanly when Step 4 or finish arrives
  useEffect(() => {
    if (activeRun) {
      wasRunningRef.current = true
      if (activeRun.phase === 'step1' || activeRun.phase === 'key_auth') {
        setExpandedSteps({ step1: true, step2: false, step3: false, step4: true })
      } else if (
        activeRun.phase === 'step2' ||
        activeRun.phase === 'ukey_auth' ||
        activeRun.phase === 'browser_takeover' ||
        activeRun.phase === 'hitl'
      ) {
        setExpandedSteps({ step1: false, step2: true, step3: false, step4: true })
      } else if (activeRun.phase === 'step3') {
        setExpandedSteps({ step1: false, step2: false, step3: true, step4: true })
      } else if (activeRun.phase === 'step4') {
        setExpandedSteps({ step1: false, step2: false, step3: false, step4: true })
      }
    } else if (wasRunningRef.current) {
      wasRunningRef.current = false
      setExpandedSteps({ step1: false, step2: false, step3: false, step4: true })
      setHitlManualOpen(false)
      setKeyModalMinimized(false)
      setBrowserModalMinimized(false)
    }
  }, [activeRun?.phase, Boolean(activeRun)])

  // Sync right-hand screenshot canvas automatically when AG-UI emits TRACE_FOCUS
  useEffect(() => {
    const focus = activeRun?.latestTraceFocus
    if (!focus || userTookControlRef.current) return
    setActiveSkillId(focus.skillId)
    const skillEvs = report.evidences.filter(e => e.skill_id === focus.skillId)
    const idx = skillEvs.findIndex(e => e.evidence_id === focus.evidenceId)
    setActivePageIdx(idx >= 0 ? idx : 0)
    setActiveTrace({
      evidenceId: focus.evidenceId,
      metricKey: focus.metricKey,
    })
    setZoom(1)
  }, [activeRun?.latestTraceFocus?.seq, report.evidences])

  // Sync active trace if report changes (e.g. first evidence arrives or after partial retry finishes)
  useEffect(() => {
    if (!activeTrace && report.evidences.length > 0) {
      const firstEv = report.evidences[0]
      if (firstEv?.metrics[0]) {
        setActiveTrace({
          evidenceId: firstEv.evidence_id,
          metricKey: firstEv.metrics[0].metric_key,
        })
        setActiveSkillId(firstEv.skill_id)
        setActivePageIdx(0)
      }
    }
  }, [report.evidences, activeTrace])

  // Dragging logic for split pane
  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isDraggingRef.current || !splitContainerRef.current) return
      const rect = splitContainerRef.current.getBoundingClientRect()
      const pct = ((e.clientX - rect.left) / rect.width) * 100
      setLeftWidthPct(Math.min(68, Math.max(32, pct)))
    }
    const handleMouseUp = () => {
      isDraggingRef.current = false
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', handleMouseUp)
    return () => {
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', handleMouseUp)
    }
  }, [])

  const startSplitDrag = () => {
    isDraggingRef.current = true
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
  }

  // Lookup map for evidence & metric
  const evidenceMap = useMemo(() => {
    const map = new Map<string, EvidenceItem>()
    report.evidences.forEach(ev => map.set(ev.evidence_id, ev))
    return map
  }, [report.evidences])

  // Summary counters for top bar & Step 3
  const stats = useMemo(() => {
    let totalExtracted = 0
    let manuallyEdited = 0
    for (const ev of report.evidences) {
      for (const m of ev.metrics) {
        totalExtracted += 1
        if (m.is_manually_edited) manuallyEdited += 1
      }
    }
    let failedPlaceholders = 0
    for (const blk of report.content_blocks) {
      const segs = parseBlockSegments(blk.text)
      failedPlaceholders += segs.filter(s => s.kind === 'failed').length
    }
    const successSkills = report.skill_executions.filter(
      s => s.status === 'SUCCESS',
    ).length
    const failedSkills = report.skill_executions.filter(
      s => s.status === 'FAILED',
    )
    const totalDurationS =
      report.skill_executions.reduce((acc, s) => acc + s.duration_ms, 0) / 1000

    return {
      totalExtracted,
      manuallyEdited,
      failedPlaceholders,
      successSkills,
      totalSkills: report.skill_executions.length,
      failedSkills,
      totalDurationS,
    }
  }, [report])

  // Evidences belonging to currently selected system tab
  const currentSkillEvidences = useMemo(
    () => report.evidences.filter(e => e.skill_id === activeSkillId),
    [report.evidences, activeSkillId],
  )

  const activeEvidence: EvidenceItem | null =
    currentSkillEvidences[activePageIdx] ?? currentSkillEvidences[0] ?? null

  // Never overlay measured page coordinates on a preview missing some KPI cards.
  const fitsPreview = (activeEvidence?.metrics.length ?? 0) <= KPI_BBOXES.length
  const structured = preferStructured && fitsPreview

  const activeSkillExecution = useMemo(
    () => report.skill_executions.find(s => s.skill_id === activeSkillId) ?? null,
    [report.skill_executions, activeSkillId],
  )

  // LEFT -> RIGHT trace click handler
  const handleSelectMetricFromText = (evidenceId: string, metricKey: string) => {
    const ev = evidenceMap.get(evidenceId)
    if (!ev) return

    setActiveTrace({ evidenceId, metricKey })
    setActiveSkillId(ev.skill_id)

    const skillEvs = report.evidences.filter(e => e.skill_id === ev.skill_id)
    const pageIdx = skillEvs.findIndex(e => e.evidence_id === evidenceId)
    setActivePageIdx(pageIdx >= 0 ? pageIdx : 0)

    // Focus Step 4 (Screenshot Trace) and collapse steps 1-3 for clear viewing
    setExpandedSteps({
      step1: false,
      step2: false,
      step3: false,
      step4: true,
    })
  }

  // RIGHT -> LEFT reverse jump handler
  const handleJumpToTextFromMetric = (evidenceId: string, metricKey: string) => {
    setActiveTrace({ evidenceId, metricKey })
    const token = `{{${evidenceId}:${metricKey}}}`
    const targetBlock = report.content_blocks.find(b => b.text.includes(token))
    if (targetBlock) {
      const el = blockRefs.current[targetBlock.id]
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      }
      setFlashedBlockId(null)
      requestAnimationFrame(() => {
        setFlashedBlockId(targetBlock.id)
      })
    }
  }

  // Update a metric value manually
  const handleCommitMetricEdit = (
    evidenceId: string,
    metricKey: string,
    newVal: string,
  ) => {
    const trimmed = newVal.trim()
    if (!trimmed) return
    const nowStr = new Date()
      .toISOString()
      .replace('T', ' ')
      .slice(0, 19)

    const updatedEvidences = report.evidences.map((ev) => {
      if (ev.evidence_id !== evidenceId) return ev
      return {
        ...ev,
        metrics: ev.metrics.map((m) => {
          if (m.metric_key !== metricKey) return m
          const isEdited = trimmed !== m.extracted_value
          return {
            ...m,
            current_value: trimmed,
            is_manually_edited: isEdited,
            edited_at: isEdited ? nowStr : undefined,
          }
        }),
      }
    })

    onSaveReport({
      ...report,
      evidences: updatedEvidences,
      updated_at: nowStr,
    })
    setEditingMetricTarget(null)
    onNotify('指标数值已修订并记录人工留痕')
  }

  // Restore original extracted value
  const handleRestoreMetricOriginal = (evidenceId: string, metricKey: string) => {
    const nowStr = new Date()
      .toISOString()
      .replace('T', ' ')
      .slice(0, 19)
    const updatedEvidences = report.evidences.map((ev) => {
      if (ev.evidence_id !== evidenceId) return ev
      return {
        ...ev,
        metrics: ev.metrics.map(m =>
          m.metric_key === metricKey
            ? {
              ...m,
              current_value: m.extracted_value,
              is_manually_edited: false,
              edited_at: undefined,
            }
            : m,
        ),
      }
    })
    onSaveReport({
      ...report,
      evidences: updatedEvidences,
      updated_at: nowStr,
    })
    onNotify('已恢复系统原始抓取数值')
  }

  // Save edited paragraph text
  const handleSaveParagraph = (blockId: string) => {
    const updatedBlocks = report.content_blocks.map(blk =>
      blk.id === blockId ? { ...blk, text: editingBlockDraft } : blk,
    )
    onSaveReport({
      ...report,
      content_blocks: updatedBlocks,
      updated_at: new Date().toISOString().replace('T', ' ').slice(0, 19),
    })
    setEditingBlockId(null)
    onNotify('段落文本修订已保存')
  }

  // Commit manual fallback text for a failed placeholder
  const handleCommitManualFallback = () => {
    if (!manualFallbackTarget || !manualFallbackTarget.draftText.trim()) return
    const { blockId, tokenRaw, draftText } = manualFallbackTarget
    const updatedBlocks = report.content_blocks.map(blk =>
      blk.id === blockId
        ? { ...blk, text: blk.text.replace(tokenRaw, draftText.trim()) }
        : blk,
    )
    onSaveReport({
      ...report,
      content_blocks: updatedBlocks,
      updated_at: new Date().toISOString().replace('T', ' ').slice(0, 19),
    })
    setManualFallbackTarget(null)
    onNotify('已手工补录缺失项并覆盖占位标记')
  }

  // Trigger partial retry and expand Step 2 so the user visually sees the Skill running in the execution flow
  const handleTriggerRetryWithFlow = (skillId?: string) => {
    setExpandedSteps(prev => ({
      ...prev,
      step2: true,
      step4: true,
    }))
    onRetryFailedSkills(report.report_id, skillId)
  }

  const toggleStep = (key: 'step1' | 'step2' | 'step3' | 'step4') => {
    setExpandedSteps(prev => ({ ...prev, [key]: !prev[key] }))
  }

  const handleSelectSystemTab = (skillId: string) => {
    if (activeRun) {
      userTookControlRef.current = true
    }
    setActiveSkillId(skillId)
    setActivePageIdx(0)
    setZoom(1)
    const firstEv = report.evidences.find(e => e.skill_id === skillId)
    if (firstEv?.metrics[0]) {
      setActiveTrace({
        evidenceId: firstEv.evidence_id,
        metricKey: firstEv.metrics[0].metric_key,
      })
    }
  }

  // All metrics flattened for Step 3 Intermediate Audit Table
  const allAuditRows = useMemo(() => {
    return report.evidences.flatMap(ev =>
      ev.metrics.map(m => ({
        evidenceId: ev.evidence_id,
        skillId: ev.skill_id,
        systemName: ev.system_name,
        metric: m,
      })),
    )
  }, [report.evidences])

  return (
    <div className="sz-wb-root">
      {/* Sticky Top Action Bar */}
      <header className="sz-wb-header">
        {/* Left: Back + Report Title + Status */}
        <div className="sz-wb-header-left">
          <button
            type="button"
            onClick={onBack}
            className="sz-btn-link sz-btn-link--muted"
          >
            <ArrowLeft className="sz-icon-16" />
            <span>{legalReportT('legalReport.components.ReportDetailView.2')}</span>
          </button>
          <span className="sz-divider-v" aria-hidden="true">
            |
          </span>
          <h1 className="sz-wb-title">{report.title}</h1>
          {activeRun?.phase === 'key_auth' ? (
            <button
              type="button"
              onClick={() =>{  setKeyModalMinimized(false) }}
              className="sz-badge sz-badge--md sz-badge--amber sz-badge--btn"
            >
              <KeyRound className="sz-icon-14" />
              {legalReportT('legalReport.components.ReportDetailView.3')}</button>
          ) : activeRun?.phase === 'browser_takeover' ? (
            <button
              type="button"
              onClick={() =>{  setBrowserModalMinimized(false) }}
              className="sz-badge sz-badge--md sz-badge--blue sz-badge--btn"
            >
              <Monitor className="sz-icon-14" />
              {legalReportT('legalReport.components.ReportDetailView.4')}</button>
          ) : activeRun?.phase === 'hitl' ? (
            <span className="sz-badge sz-badge--md sz-badge--amber">
              <AlertCircle className="sz-icon-14" />
              {legalReportT('legalReport.components.ReportDetailView.5')}</span>
          ) : isLiveGenerating ? (
            <span className="sz-badge sz-badge--md sz-badge--blue">
              <RefreshCw className="sz-icon-14 sz-spin" />
              {activeRun?.phase === 'step1'
                ? legalReportT('legalReport.components.ReportDetailView.6')
                : activeRun?.phase === 'step4'
                  ? legalReportT('legalReport.components.ReportDetailView.7')
                  : legalReportT('legalReport.components.ReportDetailView.8')}
            </span>
          ) : isArchived ? (
            <span className="sz-badge sz-badge--md sz-badge--archived">
              <Archive className="sz-icon-14" />
              {legalReportT('legalReport.components.ReportDetailView.9')}</span>
          ) : report.status === 'COMPLETED' ? (
            <span className="sz-badge sz-badge--md sz-badge--green">
              <CheckCircle2 className="sz-icon-14" />
              {legalReportT('legalReport.components.ReportDetailView.10')}</span>
          ) : (
            <span className="sz-badge sz-badge--md sz-badge--amber">
              <AlertCircle className="sz-icon-14" />
              {legalReportT('legalReport.components.ReportDetailView.11')}</span>
          )}
        </div>

        {/* Center: Live Verification Summary */}
        <div className="sz-wb-metrics-bar">
          <span>
            {legalReportT('legalReport.components.ReportDetailView.12')}<strong className="tabular-num sz-text-brand">
              {stats.totalExtracted}
            </strong>
          </span>
          <span className="sz-divider-dot" aria-hidden="true">
            |
          </span>
          <button
            type="button"
            onClick={() =>{
              setExpandedSteps(prev => ({ ...prev, step3: true })) }
            }
          >
            {legalReportT('legalReport.components.ReportDetailView.13')}<strong className="tabular-num sz-text-warning">
              {stats.manuallyEdited}
            </strong>
          </button>
          <span className="sz-divider-dot" aria-hidden="true">
            |
          </span>
          <span>
            {legalReportT('legalReport.components.ReportDetailView.14')}<strong
              className={`tabular-num ${
                stats.failedPlaceholders > 0
                  ? 'sz-text-danger'
                  : 'sz-text-success'
              }`}
            >
              {stats.failedPlaceholders}
            </strong>
          </span>
        </div>

        {/* Right: Action Buttons */}
        <div className="sz-wb-header-right">
          {!isReadOnly &&
            (stats.failedSkills.length > 0 || stats.failedPlaceholders > 0) && (
            <button
              type="button"
              disabled={isRetrying}
              onClick={() =>{  handleTriggerRetryWithFlow() }}
              className="sz-btn sz-btn-soft-amber"
            >
              <RefreshCw
                className={`sz-icon-14 ${isRetrying ? 'sz-spin' : ''}`}
              />
              <span>{isRetrying ? legalReportT('legalReport.components.ReportDetailView.15') : legalReportT('legalReport.components.ReportDetailView.16')}</span>
            </button>
          )}

          {!isReadOnly && (
            <button
              type="button"
              onClick={() => {
                onSaveReport({
                  ...report,
                  updated_at: new Date()
                    .toISOString()
                    .replace('T', ' ')
                    .slice(0, 19),
                })
                onNotify('已保存修改')
              }}
              className="sz-btn sz-btn-outline"
            >
              <Save className="sz-icon-14 sz-text-secondary" />
              <span>{legalReportT('legalReport.components.ReportDetailView.17')}</span>
            </button>
          )}

          {!isLiveGenerating && report.status === 'COMPLETED' && (
            <button
              type="button"
              onClick={() =>{  onToggleArchive(report.report_id) }}
              className={
                isArchived
                  ? 'sz-btn sz-btn-outline'
                  : 'sz-btn sz-btn-soft-green'
              }
            >
              <Archive className="sz-icon-14" />
              <span>{isArchived ? legalReportT('legalReport.components.ReportDetailView.18') : legalReportT('legalReport.components.ReportDetailView.19')}</span>
            </button>
          )}

          <button
            type="button"
            disabled={isLiveGenerating}
            onClick={() =>{  onExportWord(report) }}
            className="sz-btn sz-btn-primary"
          >
            <Download className="sz-icon-14" />
            <span>{legalReportT('legalReport.components.ReportDetailView.20')}</span>
          </button>
        </div>
      </header>

      {/* Main Draggable Dual-Pane Workbench (stacks cleanly below 1024px) */}
      <div ref={splitContainerRef} className="sz-wb-split">
        {/* LEFT PANE: Editable Official Document Paper */}
        <section
          className="sz-wb-left"
          style={isDesktop ? { width: `${leftWidthPct}%` } : undefined}
        >
          <div className="sz-wb-paper">
            {/* Compact Top Action Strip */}
            <div className="sz-wb-paper-meta">
              <span className="tabular-num">
                {activeRun?.phase === 'key_auth'
                  ? legalReportT('legalReport.components.ReportDetailView.21', { p0: activeRun.keyAuthPrompt?.systemName ?? '' })
                  : activeRun?.phase === 'browser_takeover'
                    ? legalReportT('legalReport.components.ReportDetailView.22', { p0: activeRun.browserTakeoverPrompt?.systemName ?? '' })
                    : activeRun?.phase === 'hitl'
                      ? legalReportT('legalReport.components.ReportDetailView.23')
                      : isLiveGenerating
                        ? activeRun?.phase === 'step1'
                          ? legalReportT('legalReport.components.ReportDetailView.24')
                          : activeRun?.phase === 'step4'
                            ? legalReportT('legalReport.components.ReportDetailView.25')
                            : legalReportT('legalReport.components.ReportDetailView.26', { p0: stats.successSkills, p1: stats.totalSkills })
                        : isArchived && report.archived_at
                          ? legalReportT('legalReport.components.ReportDetailView.27', { p0: report.archived_at })
                          : legalReportT('legalReport.components.ReportDetailView.28', { p0: report.updated_at })}
              </span>
            </div>

            {/* Rendered Official Content Blocks + Live Streaming / Skeleton State */}
            <div className="sz-wb-doc-body">
              {isLiveGenerating &&
                report.content_blocks.length === 0 &&
                !activeRun?.streamingBlock && (
                <div className="sz-skeleton-wrap">
                  <div className="sz-skeleton-head">
                    <div className="sz-skeleton-line sz-skeleton-line--title" />
                    <div className="sz-skeleton-line sz-skeleton-line--sub" />
                  </div>
                  {[0, 1, 2].map(i => (
                    <div key={i} className="sz-skeleton-group">
                      <div className="sz-skeleton-line sz-skeleton-line--h2" />
                      <div className="sz-skeleton-line" style={{ width: '100%' }} />
                      <div className="sz-skeleton-line" style={{ width: '92%' }} />
                      <div className="sz-skeleton-line" style={{ width: '80%' }} />
                    </div>
                  ))}
                </div>
              )}

              {report.content_blocks.map((block: ContentBlock) => {
                const isEditingThis = editingBlockId === block.id
                const isFlashed = flashedBlockId === block.id
                const segments = parseBlockSegments(block.text)

                if (block.type === 'h1') {
                  return (
                    <div
                      key={block.id}
                      ref={(el) => {
                        blockRefs.current[block.id] = el
                      }}
                      className="sz-doc-h1-wrap"
                    >
                      <h2 className="sz-doc-h1">{block.text}</h2>
                      <div className="sz-doc-date tabular-num">
                        {legalReportT('legalReport.components.ReportDetailView.29')}{report.stat_date}
                      </div>
                    </div>
                  )
                }

                if (block.type === 'h2') {
                  return (
                    <div
                      key={block.id}
                      ref={(el) => {
                        blockRefs.current[block.id] = el
                      }}
                      className="sz-doc-h2-wrap"
                    >
                      <h3 className="sz-doc-h2">{block.text}</h3>
                    </div>
                  )
                }

                if (block.type === 'h3') {
                  return (
                    <div
                      key={block.id}
                      ref={(el) => {
                        blockRefs.current[block.id] = el
                      }}
                      className="sz-doc-h3-wrap"
                    >
                      <h4 className="sz-doc-h3">{block.text}</h4>
                    </div>
                  )
                }

                // Editable Paragraph with Inline Traceable Metric Chips
                return (
                  <div
                    key={block.id}
                    ref={(el) => {
                      blockRefs.current[block.id] = el
                    }}
                    className={`sz-doc-block ${isFlashed ? 'paragraph-flash' : ''}`}
                  >
                    {isEditingThis ? (
                      <div className="sz-doc-edit-box">
                        <textarea
                          value={editingBlockDraft}
                          onChange={(e) =>{  setEditingBlockDraft(e.target.value) }}
                          rows={4}
                          className="sz-textarea"
                        />
                        <div className="sz-doc-edit-actions">
                          <button
                            type="button"
                            onClick={() =>{  setEditingBlockId(null) }}
                            className="sz-btn sz-btn-xs sz-btn-secondary"
                          >
                            {legalReportT('legalReport.components.ReportDetailView.30')}</button>
                          <button
                            type="button"
                            onClick={() =>{  handleSaveParagraph(block.id) }}
                            className="sz-btn sz-btn-xs sz-btn-primary"
                          >
                            {legalReportT('legalReport.components.ReportDetailView.31')}</button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <p className="sz-doc-p">
                          {segments.map((seg, idx) => {
                            if (seg.kind === 'text') {
                              return (
                                <React.Fragment key={idx}>
                                  {seg.raw}
                                </React.Fragment>
                              )
                            }

                            if (seg.kind === 'failed') {
                              return (
                                <span key={idx} className="sz-failed-wrap">
                                  <button
                                    type="button"
                                    disabled={isReadOnly}
                                    onClick={() => {
                                      if (isReadOnly) return
                                      setManualFallbackTarget({
                                        blockId: block.id,
                                        tokenRaw: seg.raw,
                                        skillId:
                                          seg.failedSkillId ?? 'skill_sys_03',
                                        systemName:
                                          seg.failedSystemName ?? '系统3',
                                        metricLabel:
                                          seg.failedMetricLabel ?? legalReportT('legalReport.components.ReportDetailView.32'),
                                        draftText: '',
                                      })
                                    }}
                                    className="sz-failed-chip"
                                  >
                                    <AlertCircle className="sz-icon-14" />
                                    <span>
                                      {seg.failedSystemName}{legalReportT('legalReport.components.ReportDetailView.33')}</span>
                                  </button>
                                </span>
                              )
                            }

                            // Metric token (auto-extracted or manually edited)
                            const ev = seg.evidenceId
                              ? evidenceMap.get(seg.evidenceId)
                              : undefined
                            const metric = ev?.metrics.find(
                              m => m.metric_key === seg.metricKey,
                            )
                            if (!ev || !metric) {
                              return (
                                <span key={idx} className="sz-text-muted">
                                  —
                                </span>
                              )
                            }

                            const isActive =
                              activeTrace?.evidenceId === ev.evidence_id &&
                              activeTrace.metricKey === metric.metric_key

                            const chipClass = isActive
                              ? 'sz-metric-chip sz-metric-chip--active tabular-num'
                              : metric.is_manually_edited
                                ? 'sz-metric-chip sz-metric-chip--edited tabular-num'
                                : 'sz-metric-chip tabular-num'

                            return (
                              <span key={idx} className="sz-metric-wrap">
                                <button
                                  type="button"
                                  onClick={() =>{
                                    handleSelectMetricFromText(
                                      ev.evidence_id,
                                      metric.metric_key,
                                    ) }
                                  }
                                  onDoubleClick={() => {
                                    if (isReadOnly) return
                                    setEditingMetricTarget({
                                      evidenceId: ev.evidence_id,
                                      metricKey: metric.metric_key,
                                      label: metric.label,
                                      extractedValue: metric.extracted_value,
                                      draftValue: metric.current_value,
                                    })
                                  }}
                                  className={chipClass}
                                >
                                  {metric.current_value}
                                </button>

                                {/* Hover Audit Tooltip with zero-gap hover bridge */}
                                <span className="sz-metric-tooltip">
                                  <span className="sz-metric-tooltip-inner">
                                    {metric.is_manually_edited ? (
                                      <>
                                        <span>
                                          {legalReportT('legalReport.components.ReportDetailView.34')}<strong
                                            className="tabular-num"
                                            style={{ color: '#FFB65C' }}
                                          >
                                            {metric.extracted_value}
                                          </strong>
                                        </span>
                                        {!isReadOnly && (
                                          <>
                                            <button
                                              type="button"
                                              onClick={(e) => {
                                                e.stopPropagation()
                                                setEditingMetricTarget({
                                                  evidenceId: ev.evidence_id,
                                                  metricKey: metric.metric_key,
                                                  label: metric.label,
                                                  extractedValue:
                                                    metric.extracted_value,
                                                  draftValue:
                                                    metric.current_value,
                                                })
                                              }}
                                              className="sz-tooltip-btn-blue"
                                            >
                                              <Pencil className="sz-icon-12" />
                                              {legalReportT('legalReport.components.ReportDetailView.35')}</button>
                                            <button
                                              type="button"
                                              onClick={(e) => {
                                                e.stopPropagation()
                                                handleRestoreMetricOriginal(
                                                  ev.evidence_id,
                                                  metric.metric_key,
                                                )
                                              }}
                                              className="sz-tooltip-btn-amber"
                                            >
                                              {legalReportT('legalReport.components.ReportDetailView.36')}</button>
                                          </>
                                        )}
                                      </>
                                    ) : (
                                      <>
                                        <span>
                                          {ev.system_name} · {metric.label}
                                        </span>
                                        {!isReadOnly && (
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation()
                                              setEditingMetricTarget({
                                                evidenceId: ev.evidence_id,
                                                metricKey: metric.metric_key,
                                                label: metric.label,
                                                extractedValue:
                                                  metric.extracted_value,
                                                draftValue: metric.current_value,
                                              })
                                            }}
                                            className="sz-tooltip-btn-blue"
                                          >
                                            <Pencil className="sz-icon-12" />
                                            {legalReportT('legalReport.components.ReportDetailView.37')}</button>
                                        )}
                                      </>
                                    )}
                                  </span>
                                </span>
                              </span>
                            )
                          })}
                        </p>

                        {/* Hover Edit Paragraph Button */}
                        {!isReadOnly && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingBlockId(block.id)
                              setEditingBlockDraft(block.text)
                            }}
                            title={legalReportT('legalReport.components.ReportDetailView.38')}
                            className="sz-doc-edit-btn"
                          >
                            <Edit3 className="sz-icon-14" />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                )
              })}

              {/* Active Streaming Content Block (live token-safe rendering with caret) */}
              {activeRun?.streamingBlock &&
                (() => {
                  const sBlk = activeRun.streamingBlock
                  const sSegments = parseBlockSegments(sBlk.text)
                  const caret = <span className="sz-caret" />

                  if (sBlk.type === 'h1') {
                    return (
                      <div className="sz-doc-h1-wrap">
                        <h2 className="sz-doc-h1">
                          {sBlk.text}
                          {caret}
                        </h2>
                        <div className="sz-doc-date tabular-num">
                          {legalReportT('legalReport.components.ReportDetailView.39')}{report.stat_date}
                        </div>
                      </div>
                    )
                  }

                  if (sBlk.type === 'h2') {
                    return (
                      <div className="sz-doc-h2-wrap">
                        <h3 className="sz-doc-h2">
                          {sBlk.text}
                          {caret}
                        </h3>
                      </div>
                    )
                  }

                  if (sBlk.type === 'h3') {
                    return (
                      <div className="sz-doc-h3-wrap">
                        <h4 className="sz-doc-h3">
                          {sBlk.text}
                          {caret}
                        </h4>
                      </div>
                    )
                  }

                  return (
                    <div className="sz-doc-block sz-doc-block--streaming">
                      <p className="sz-doc-p">
                        {sSegments.map((seg, idx) => {
                          if (seg.kind === 'text') {
                            return (
                              <React.Fragment key={idx}>
                                {seg.raw}
                              </React.Fragment>
                            )
                          }
                          if (seg.kind === 'failed') {
                            return (
                              <span key={idx} className="sz-failed-wrap">
                                <span className="sz-failed-chip">
                                  <AlertCircle className="sz-icon-14" />
                                  <span>{seg.failedSystemName}{legalReportT('legalReport.components.ReportDetailView.40')}</span>
                                </span>
                              </span>
                            )
                          }
                          const ev = seg.evidenceId
                            ? evidenceMap.get(seg.evidenceId)
                            : undefined
                          const metric = ev?.metrics.find(
                            m => m.metric_key === seg.metricKey,
                          )
                          if (!ev || !metric) {
                            return (
                              <span key={idx} className="sz-text-muted">
                                —
                              </span>
                            )
                          }
                          return (
                            <span key={idx} className="sz-metric-wrap">
                              <span className="sz-metric-chip tabular-num">
                                {metric.current_value}
                              </span>
                            </span>
                          )
                        })}
                        {caret}
                      </p>
                    </div>
                  )
                })()}
            </div>
          </div>
        </section>

        {/* DRAGGABLE RESIZER DIVIDER (Desktop only) */}
        <div
          onMouseDown={startSplitDrag}
          role="separator"
          aria-orientation="vertical"
          aria-label={legalReportT('legalReport.components.ReportDetailView.41')}
          className="sz-wb-resizer"
        >
          <div className="sz-wb-resizer-grip" />
        </div>

        {/* RIGHT PANE: Agent Execution Flow + Visual Screenshot Traceability */}
        <section
          className="sz-wb-right"
          style={isDesktop ? { width: `${100 - leftWidthPct}%` } : undefined}
        >
          {/* Execution Flow Panel Header */}
          <div className="sz-flow-header">
            <span className="sz-flow-title">{legalReportT('legalReport.components.ReportDetailView.42')}</span>
            <button
              type="button"
              onClick={() => {
                const anyPreOpen =
                  expandedSteps.step1 ||
                  expandedSteps.step2 ||
                  expandedSteps.step3
                setExpandedSteps({
                  step1: !anyPreOpen,
                  step2: !anyPreOpen,
                  step3: !anyPreOpen,
                  step4: true,
                })
              }}
              className="sz-btn-link sz-btn-link--sm"
            >
              {expandedSteps.step1 ||
              expandedSteps.step2 ||
              expandedSteps.step3
                ? legalReportT('legalReport.components.ReportDetailView.43')
                : legalReportT('legalReport.components.ReportDetailView.44')}
            </button>
          </div>

          {/* HITL In-Place Decision Banner when a system times out during live run */}
          {activeRun?.hitlPrompt && onResolveHitl && (
            <div className="sz-hitl-banner">
              <div className="sz-hitl-left">
                <AlertCircle className="sz-icon-16 sz-text-warning" />
                <div className="sz-text-primary">
                  <strong>{activeRun.hitlPrompt.systemName} {legalReportT('legalReport.components.ReportDetailView.45')}</strong>
                  <span
                    className="sz-text-secondary"
                    style={{ marginLeft: '6px' }}
                  >
                    {legalReportT('legalReport.components.ReportDetailView.46')}</span>
                </div>
              </div>
              <div className="sz-hitl-actions">
                <button
                  type="button"
                  onClick={() =>{  onResolveHitl({ action: 'retry' }) }}
                  className="sz-btn sz-btn-xs sz-btn-primary"
                >
                  <RefreshCw className="sz-icon-12" />
                  <span>{legalReportT('legalReport.components.ReportDetailView.47')}{activeRun.hitlPrompt.systemName}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setHitlManualDraft('')
                    setHitlManualOpen(true)
                  }}
                  className="sz-btn sz-btn-xs sz-btn-outline"
                >
                  {legalReportT('legalReport.components.ReportDetailView.48')}</button>
                <button
                  type="button"
                  onClick={() =>{  onResolveHitl({ action: 'skip' }) }}
                  className="sz-btn-link sz-btn-link--sm sz-btn-link--muted"
                >
                  {legalReportT('legalReport.components.ReportDetailView.49')}</button>
              </div>
            </div>
          )}

          {/* Collapsible Steps 1–3 Container (scrollable if expanded) */}
          <div className="sz-steps-wrap">
            {/* STEP 1: 任务前置核验 (System classification + Key pre-check) */}
            <div className="sz-step-item">
              <button
                type="button"
                onClick={() =>{  toggleStep('step1') }}
                className="sz-step-trigger"
              >
                <div className="sz-step-trigger-left">
                  <span
                    className={`sz-step-num tabular-num ${
                      activeRun?.phase === 'key_auth'
                        ? 'sz-step-num--amber'
                        : activeRun?.phase === 'step1'
                          ? 'sz-step-num--blue'
                          : 'sz-step-num--green'
                    }`}
                  >
                    1
                  </span>
                  <span className="sz-step-name">{legalReportT('legalReport.components.ReportDetailView.50')}</span>
                  {activeRun?.keyAuthPrompt && (
                    <span
                      className="sz-text-warning sz-truncate"
                      style={{ fontSize: '12px' }}
                    >
                      · {activeRun.keyAuthPrompt.systemName} {legalReportT('legalReport.components.ReportDetailView.51')}</span>
                  )}
                </div>
                <div className="sz-step-trigger-right">
                  {activeRun?.phase === 'key_auth' ? (
                    <KeyRound className="sz-icon-14 sz-text-warning" />
                  ) : activeRun?.phase === 'step1' ? (
                    <RefreshCw className="sz-icon-14 sz-text-brand sz-spin" />
                  ) : (
                    <CheckCircle2 className="sz-icon-14 sz-text-success" />
                  )}
                  <ChevronDown
                    className={`sz-icon-16 sz-chevron ${
                      expandedSteps.step1 ? 'sz-chevron--open' : ''
                    }`}
                  />
                </div>
              </button>

              {expandedSteps.step1 && (
                <div className="sz-step-body">
                  <div className="sz-step-meta-row">
                    <div>
                      <span className="sz-text-muted">{legalReportT('legalReport.components.ReportDetailView.52')}</span>
                      <span className="tabular-num">
                        {report.auth_channel_verified_at}
                      </span>
                    </div>
                    {activeRun?.systemTypeCounts ? (
                      <div className="tabular-num sz-text-secondary">
                        {legalReportT('legalReport.components.ReportDetailView.53')}{activeRun.systemTypeCounts.normal} {legalReportT('legalReport.components.ReportDetailView.54')}{' '}
                        {activeRun.systemTypeCounts.apiKey} {legalReportT('legalReport.components.ReportDetailView.55')}{' '}
                        {activeRun.systemTypeCounts.captchaLogin}
                        {legalReportT('bridge.count', { count: activeRun.systemTypeCounts.ieUkey ?? 0 })}
                      </div>
                    ) : (
                      <div>
                        <span className="sz-text-muted">{legalReportT('legalReport.components.ReportDetailView.56')}</span>
                        <span>{stats.totalSkills} {legalReportT('legalReport.components.ReportDetailView.57')}</span>
                      </div>
                    )}
                  </div>

                  {activeRun?.keyChecks && activeRun.keyChecks.length > 0 && (
                    <div className="sz-step-list">
                      {activeRun.keyChecks.map(kc => (
                        <div key={kc.skillId} className="sz-step-row">
                          <div className="sz-step-row-info">
                            <div className="sz-step-row-title">
                              <strong className="sz-text-primary">
                                {kc.systemName}
                              </strong>
                              <span className="sz-text-muted">{legalReportT('legalReport.components.ReportDetailView.58')}</span>
                            </div>
                            {kc.errorMsg && (
                              <div
                                className="sz-text-danger"
                                style={{ marginTop: '2px' }}
                              >
                                {kc.errorMsg}
                              </div>
                            )}
                          </div>
                          <div className="sz-step-row-right">
                            {kc.status === 'PENDING' && (
                              <span className="sz-text-muted">{legalReportT('legalReport.components.ReportDetailView.59')}</span>
                            )}
                            {kc.status === 'CHECKING' && (
                              <span
                                className="sz-status-inline sz-text-brand"
                                style={{ fontSize: '12px' }}
                              >
                                <RefreshCw className="sz-icon-12 sz-spin" />
                                {legalReportT('legalReport.components.ReportDetailView.60')}</span>
                            )}
                            {kc.status === 'PASSED' && (
                              <span
                                className="sz-text-success"
                                style={{ fontWeight: 500 }}
                              >
                                {legalReportT('legalReport.components.ReportDetailView.61')}</span>
                            )}
                            {kc.status === 'SKIPPED' && (
                              <span className="sz-text-muted">{legalReportT('legalReport.components.ReportDetailView.62')}</span>
                            )}
                            {kc.status === 'FAILED' && (
                              <button
                                type="button"
                                onClick={() =>{  setKeyModalMinimized(false) }}
                                className="sz-btn sz-btn-xs sz-btn-soft-amber"
                              >
                                <KeyRound className="sz-icon-12" />
                                {legalReportT('legalReport.components.ReportDetailView.63')}</button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* STEP 2: 系统取数并发执行 (Concurrent acquisition + Remote browser takeover) */}
            <div className="sz-step-item">
              <button
                type="button"
                onClick={() =>{  toggleStep('step2') }}
                className="sz-step-trigger"
              >
                <div className="sz-step-trigger-left">
                  <span
                    className={`sz-step-num tabular-num ${
                      activeRun?.phase === 'browser_takeover'
                        ? 'sz-step-num--blue'
                        : stats.failedSkills.length > 0
                          ? 'sz-step-num--amber'
                          : 'sz-step-num--green'
                    }`}
                  >
                    2
                  </span>
                  <span className="sz-step-name">{legalReportT('legalReport.components.ReportDetailView.64')}</span>
                  <span className="sz-step-sub tabular-num sz-truncate">
                    {activeRun?.browserTakeoverPrompt ? (
                      <span className="sz-text-brand">
                        {activeRun.browserTakeoverPrompt.systemName} {legalReportT('legalReport.components.ReportDetailView.65')}</span>
                    ) : (
                      <>
                        {stats.successSkills} / {stats.totalSkills} {legalReportT('legalReport.components.ReportDetailView.66')}{stats.failedSkills.length > 0 && (
                          <span
                            className="sz-text-danger"
                            style={{ marginLeft: '4px' }}
                          >
                            （{stats.failedSkills.map(s => s.system_name).join('、')}{legalReportT('legalReport.components.ReportDetailView.67')}</span>
                        )}
                        {stats.failedSkills.length === 0 && (
                          <span>
                            {' '}
                            {legalReportT('legalReport.components.ReportDetailView.68')}{stats.totalDurationS.toFixed(1)}{legalReportT('legalReport.components.ReportDetailView.69')}</span>
                        )}
                      </>
                    )}
                  </span>
                </div>
                <div className="sz-step-trigger-right">
                  {activeRun?.phase === 'browser_takeover' ? (
                    <Monitor className="sz-icon-14 sz-text-brand" />
                  ) : activeRun?.phase === 'step2' ? (
                    <RefreshCw className="sz-icon-14 sz-text-brand sz-spin" />
                  ) : stats.failedSkills.length > 0 ? (
                    <AlertCircle className="sz-icon-14 sz-text-warning" />
                  ) : (
                    <CheckCircle2 className="sz-icon-14 sz-text-success" />
                  )}
                  <ChevronDown
                    className={`sz-icon-16 sz-chevron ${
                      expandedSteps.step2 ? 'sz-chevron--open' : ''
                    }`}
                  />
                </div>
              </button>

              {expandedSteps.step2 && (
                <div className="sz-step-body">
                  <div className="sz-step-list">
                    {report.skill_executions.map(exec => (
                      <div key={exec.skill_id} className="sz-step-row">
                        <div className="sz-step-row-info">
                          <div className="sz-step-row-title">
                            <strong className="sz-text-primary">
                              {exec.system_name}
                            </strong>
                            {exec.system_type === 'API_KEY' && (
                              <span
                                className="sz-text-muted"
                                style={{ fontSize: '11px' }}
                              >
                                {legalReportT('legalReport.components.ReportDetailView.70')}</span>
                            )}
                            {exec.system_type === 'CAPTCHA_LOGIN' && (
                              <span
                                className="sz-text-brand"
                                style={{ fontSize: '11px' }}
                              >
                                {legalReportT('legalReport.components.ReportDetailView.71')}</span>
                            )}
                            <span className="tabular-num sz-text-muted sz-truncate">
                              {exec.intercept_api}
                            </span>
                          </div>
                          {exec.error_msg && (
                            <div
                              className="sz-text-danger"
                              style={{ marginTop: '2px' }}
                            >
                              {exec.error_msg}
                            </div>
                          )}
                        </div>

                        <div className="sz-step-row-right">
                          <span className="tabular-num sz-text-muted">
                            {exec.duration_ms > 0
                              ? legalReportT('legalReport.components.ReportDetailView.72', { p0: (exec.duration_ms / 1000).toFixed(1) })
                              : '—'}
                          </span>

                          {exec.status === 'PENDING' && (
                            <span className="sz-text-muted">{legalReportT('legalReport.components.ReportDetailView.73')}</span>
                          )}

                          {exec.status === 'WAITING_LOGIN' && (
                            <button
                              type="button"
                              onClick={() =>{  setBrowserModalMinimized(false) }}
                              className="sz-btn sz-btn-xs sz-btn-soft-blue-border"
                            >
                              <Monitor className="sz-icon-12" />
                              {legalReportT('legalReport.components.ReportDetailView.74')}</button>
                          )}

                          {exec.status === 'SUCCESS' && (
                            <>
                              <span
                                className="sz-text-success"
                                style={{ fontWeight: 500 }}
                              >
                                {legalReportT('legalReport.components.ReportDetailView.75')}{exec.extracted_count}{legalReportT('legalReport.components.ReportDetailView.76')}</span>
                              <button
                                type="button"
                                onClick={() => {
                                  handleSelectSystemTab(exec.skill_id)
                                  setExpandedSteps({
                                    step1: false,
                                    step2: false,
                                    step3: false,
                                    step4: true,
                                  })
                                }}
                                className="sz-btn-link sz-btn-link--sm"
                              >
                                {legalReportT('legalReport.components.ReportDetailView.77')}</button>
                            </>
                          )}

                          {exec.status === 'RUNNING' && (
                            <span
                              className="sz-status-inline sz-text-brand"
                              style={{ fontSize: '12px' }}
                            >
                              <RefreshCw className="sz-icon-12 sz-spin" />
                              {isLiveGenerating ? legalReportT('legalReport.components.ReportDetailView.78') : legalReportT('legalReport.components.ReportDetailView.79')}
                            </span>
                          )}

                          {exec.status === 'FAILED' &&
                            !isArchived &&
                            (!isLiveGenerating ||
                              activeRun?.hitlPrompt?.skillId ===
                                exec.skill_id) && (
                            <button
                              type="button"
                              disabled={isRetrying}
                              onClick={() => {
                                if (activeRun?.hitlPrompt?.skillId === exec.skill_id && onResolveHitl) {
                                  onResolveHitl({ action: 'retry' })
                                } else {
                                  handleTriggerRetryWithFlow(exec.skill_id)
                                }
                              }}
                              className="sz-btn sz-btn-xs sz-btn-soft-amber"
                            >
                              <RefreshCw
                                className={`sz-icon-12 ${
                                  isRetrying ? 'sz-spin' : ''
                                }`}
                              />
                              {legalReportT('legalReport.components.ReportDetailView.80')}</button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* STEP 3: 中间数据核查与口径校验 (Collapsed by default) */}
            <div className="sz-step-item">
              <button
                type="button"
                onClick={() =>{  toggleStep('step3') }}
                className="sz-step-trigger"
              >
                <div className="sz-step-trigger-left">
                  <span className="sz-step-num sz-step-num--blue tabular-num">
                    3
                  </span>
                  <span className="sz-step-name">{legalReportT('legalReport.components.ReportDetailView.81')}</span>
                  <span className="sz-step-sub tabular-num sz-truncate">
                    {legalReportT('legalReport.components.ReportDetailView.82')}{stats.totalExtracted} {legalReportT('legalReport.components.ReportDetailView.83')}{' '}
                    {stats.manuallyEdited} {legalReportT('legalReport.components.ReportDetailView.84')}{' '}
                    {stats.failedPlaceholders} {legalReportT('legalReport.components.ReportDetailView.85')}</span>
                </div>
                <div className="sz-step-trigger-right">
                  {activeRun?.phase === 'step3' ? (
                    <RefreshCw className="sz-icon-14 sz-text-brand sz-spin" />
                  ) : (
                    stats.manuallyEdited > 0 && (
                      <span
                        className="sz-text-warning"
                        style={{ fontSize: '11px', fontWeight: 500 }}
                      >
                        {legalReportT('legalReport.components.ReportDetailView.86')}</span>
                    )
                  )}
                  <ChevronDown
                    className={`sz-icon-16 sz-chevron ${
                      expandedSteps.step3 ? 'sz-chevron--open' : ''
                    }`}
                  />
                </div>
              </button>

              {expandedSteps.step3 && (
                <div className="sz-step-body">
                  <div className="sz-audit-table-wrap">
                    <table className="sz-audit-table">
                      <thead>
                        <tr>
                          <th>{legalReportT('legalReport.components.ReportDetailView.87')}</th>
                          <th>{legalReportT('legalReport.components.ReportDetailView.88')}</th>
                          <th className="sz-align-right">{legalReportT('legalReport.components.ReportDetailView.89')}</th>
                          <th className="sz-align-right">{legalReportT('legalReport.components.ReportDetailView.90')}</th>
                          <th className="sz-align-right">{legalReportT('legalReport.components.ReportDetailView.91')}</th>
                          <th className="sz-align-right">{legalReportT('legalReport.components.ReportDetailView.92')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {allAuditRows.map(row => (
                          <tr key={`${row.evidenceId}:${row.metric.metric_key}`}>
                            <td
                              className="sz-text-primary"
                              style={{ fontWeight: 500 }}
                            >
                              {row.systemName}
                            </td>
                            <td className="sz-text-secondary">
                              {row.metric.label}
                            </td>
                            <td className="sz-align-right tabular-num sz-text-muted">
                              {row.metric.extracted_value}
                            </td>
                            <td
                              className={`sz-align-right tabular-num ${
                                row.metric.is_manually_edited
                                  ? 'sz-text-warning'
                                  : 'sz-text-brand'
                              }`}
                              style={{ fontWeight: 600 }}
                            >
                              {row.metric.current_value}
                            </td>
                            <td className="sz-align-right tabular-num sz-text-secondary">
                              {row.metric.mom_change}
                            </td>
                            <td className="sz-align-right">
                              <span className="sz-audit-ops">
                                <button
                                  type="button"
                                  onClick={() => {
                                    handleSelectMetricFromText(
                                      row.evidenceId,
                                      row.metric.metric_key,
                                    )
                                    handleJumpToTextFromMetric(
                                      row.evidenceId,
                                      row.metric.metric_key,
                                    )
                                  }}
                                  className="sz-btn-link sz-btn-link--sm"
                                >
                                  {legalReportT('legalReport.components.ReportDetailView.93')}</button>
                                {!isReadOnly && (
                                  <button
                                    type="button"
                                    onClick={() =>{
                                      setEditingMetricTarget({
                                        evidenceId: row.evidenceId,
                                        metricKey: row.metric.metric_key,
                                        label: row.metric.label,
                                        extractedValue:
                                          row.metric.extracted_value,
                                        draftValue: row.metric.current_value,
                                      }) }
                                    }
                                    className="sz-btn-link sz-btn-link--sm sz-btn-link--muted"
                                  >
                                    {legalReportT('legalReport.components.ReportDetailView.94')}</button>
                                )}
                                {!isReadOnly &&
                                  row.metric.is_manually_edited && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      handleRestoreMetricOriginal(
                                        row.evidenceId,
                                        row.metric.metric_key,
                                      )
                                    }}
                                    className="sz-btn-link sz-btn-link--sm sz-btn-link--warning"
                                  >
                                    {legalReportT('legalReport.components.ReportDetailView.95')}</button>
                                )}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* STEP 4: 可视化截图溯源 (Default Expanded, occupies main right viewport) */}
          <div className="sz-step4-wrap">
            {/* Step 4 Header & System Tabs */}
            <div className="sz-step4-head">
              <div className="sz-step4-top">
                <div className="sz-step-trigger-left">
                  <span className="sz-step-num sz-step-num--solid tabular-num">
                    4
                  </span>
                  <span
                    className="sz-step-name"
                    style={{ fontWeight: 600 }}
                  >
                    {legalReportT('legalReport.components.ReportDetailView.96')}</span>
                  {activeEvidence && (
                    <span className="sz-step-sub sz-truncate">
                      · {activeEvidence.page_label}
                    </span>
                  )}
                </div>

                {activeEvidence && currentSkillEvidences.length > 1 && (
                  <div className="sz-step4-pager">
                    <button
                      type="button"
                      disabled={activePageIdx <= 0}
                      onClick={() => {
                        if (activeRun) userTookControlRef.current = true
                        setActivePageIdx(i => Math.max(0, i - 1))
                      }}
                      className="sz-pager-icon"
                      title={legalReportT('legalReport.components.ReportDetailView.97')}
                    >
                      <ChevronLeft className="sz-icon-14" />
                    </button>
                    <span className="tabular-num">
                      {activePageIdx + 1} / {currentSkillEvidences.length}
                    </span>
                    <button
                      type="button"
                      disabled={activePageIdx >= currentSkillEvidences.length - 1}
                      onClick={() => {
                        if (activeRun) userTookControlRef.current = true
                        setActivePageIdx(i =>
                          Math.min(currentSkillEvidences.length - 1, i + 1),
                        )
                      }}
                      className="sz-pager-icon"
                      title={legalReportT('legalReport.components.ReportDetailView.98')}
                    >
                      <ChevronRight className="sz-icon-14" />
                    </button>
                  </div>
                )}
              </div>

              {/* System Tabs Bar */}
              <div className="sz-sys-tabs">
                {report.skill_executions.map((exec) => {
                  const count = report.evidences.filter(
                    e => e.skill_id === exec.skill_id,
                  ).length
                  const isTabActive = exec.skill_id === activeSkillId
                  const isFailed = exec.status === 'FAILED'

                  const tabClass = isTabActive
                    ? isFailed
                      ? 'sz-sys-tab sz-sys-tab--failed'
                      : 'sz-sys-tab sz-sys-tab--active'
                    : 'sz-sys-tab'

                  return (
                    <button
                      key={exec.skill_id}
                      type="button"
                      onClick={() =>{  handleSelectSystemTab(exec.skill_id) }}
                      className={tabClass}
                    >
                      <span>{exec.system_name}</span>
                      {isFailed ? (
                        <span className="sz-text-danger">{legalReportT('legalReport.components.ReportDetailView.99')}</span>
                      ) : (
                        <span
                          className="tabular-num"
                          style={{ opacity: 0.78 }}
                        >
                          ({count})
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Snapshot Canvas Viewport + Floating Toolbar */}
            {activeEvidence && <div className="sz-bridge-actions sz-evidence-actions">
              <strong>{legalReportT(!activeEvidence.screenshot_data_url || structured ? 'bridge.canvas' :
                activeEvidence.screenshot_source === 'REMOTE_BROWSER' ? 'bridge.remote' : 'bridge.static')}</strong>
              {activeEvidence.collection_mode === 'MANUAL' && <span>{legalReportT('bridge.manual')}</span>}
              {activeEvidence.collection_mode === 'DEMO' && <span>{legalReportT('bridge.demo')}</span>}
              {activeEvidence.screenshot_data_url && <>
                {fitsPreview && (
                  <button type="button" className="sz-btn sz-btn-secondary" onClick={() => { setStructured(prev => !prev) }}>
                    {legalReportT(structured ? 'bridge.image' : 'bridge.canvas')}
                  </button>
                )}
                <a href={activeEvidence.screenshot_data_url} download={`${activeEvidence.evidence_id}.${activeEvidence.screenshot_data_url.startsWith('data:image/png') ? 'png' : 'svg'}`}>
                  {legalReportT('bridge.download')}
                </a>
              </>}
              {activeEvidence.populated_static_html && <button type="button" className="sz-btn sz-btn-secondary" onClick={() => { setHtmlOpen(true) }}>
                {legalReportT('bridge.html')}
              </button>}
            </div>}
            <div className="sz-canvas-stage">
              {activeEvidence ? (
                <>
                  <SystemSnapshotCanvas
                    structured={structured} evidence={activeEvidence}
                    activeMetricKey={
                      activeTrace?.evidenceId === activeEvidence.evidence_id
                        ? activeTrace.metricKey
                        : null
                    }
                    zoom={zoom}
                    onSelectMetric={(m) =>{
                      handleJumpToTextFromMetric(
                        activeEvidence.evidence_id,
                        m.metric_key,
                      ) }
                    }
                  />

                  {/* Floating Canvas Toolbar (Top-Right, Win7 safe without backdrop-filter) */}
                  <div className="sz-canvas-toolbar">
                    <button
                      type="button"
                      onClick={() => {
                        if (activeRun) userTookControlRef.current = true
                        setZoom(z => Math.max(0.6, +(z - 0.2).toFixed(2)))
                      }}
                      className="sz-canvas-tool-btn"
                      title={legalReportT('legalReport.components.ReportDetailView.100')}
                    >
                      <ZoomOut className="sz-icon-16" />
                    </button>
                    <span className="sz-canvas-zoom-val tabular-num">
                      {Math.round(zoom * 100)}%
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (activeRun) userTookControlRef.current = true
                        setZoom(z => Math.min(2.2, +(z + 0.2).toFixed(2)))
                      }}
                      className="sz-canvas-tool-btn"
                      title={legalReportT('legalReport.components.ReportDetailView.101')}
                    >
                      <ZoomIn className="sz-icon-16" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (activeRun) userTookControlRef.current = true
                        setZoom(1)
                      }}
                      className="sz-canvas-fit-btn"
                      title={legalReportT('legalReport.components.ReportDetailView.102')}
                    >
                      {legalReportT('legalReport.components.ReportDetailView.103')}</button>
                    <div className="sz-canvas-sep" />
                    <button
                      type="button"
                      onClick={() =>{  setFullscreenOpen(true) }}
                      className="sz-canvas-tool-btn"
                      title={legalReportT('legalReport.components.ReportDetailView.104')}
                    >
                      <Maximize2 className="sz-icon-16" />
                    </button>
                  </div>
                </>
              ) : activeSkillExecution?.status === 'WAITING_LOGIN' ? (
                <div className="sz-canvas-state snapshot-grid-bg">
                  <Monitor className="sz-icon-28 sz-text-brand" />
                  <div
                    className="sz-text-primary"
                    style={{ fontSize: '14px', fontWeight: 500 }}
                  >
                    {legalReportT('legalReport.components.ReportDetailView.105')}{activeSkillExecution.system_name} {legalReportT('legalReport.components.ReportDetailView.106')}</div>
                  {activeRun?.browserTakeoverPrompt && (
                    <button
                      type="button"
                      onClick={() =>{  setBrowserModalMinimized(false) }}
                      className="sz-btn sz-btn-primary"
                    >
                      {legalReportT('legalReport.components.ReportDetailView.107')}</button>
                  )}
                </div>
              ) : activeSkillExecution?.status === 'PENDING' ||
                activeSkillExecution?.status === 'RUNNING' ? (
                  <div className="sz-canvas-state snapshot-grid-bg">
                    <RefreshCw className="sz-icon-24 sz-text-brand sz-spin" />
                    <div
                      className="sz-text-primary"
                      style={{ fontSize: '14px', fontWeight: 500 }}
                    >
                      {legalReportT('legalReport.components.ReportDetailView.108')}{activeSkillExecution.system_name} {legalReportT('legalReport.components.ReportDetailView.109')}</div>
                  </div>
                ) : (
                  <div className="sz-canvas-state snapshot-grid-bg">
                    <div className="sz-canvas-fail-icon">
                      <AlertCircle className="sz-icon-24" />
                    </div>
                    <div
                      className="sz-text-primary"
                      style={{ fontSize: '15px', fontWeight: 600 }}
                    >
                      {activeSkillExecution?.system_name ?? legalReportT('legalReport.components.ReportDetailView.110')} {legalReportT('legalReport.components.ReportDetailView.111')}</div>
                    <p
                      className="sz-text-muted"
                      style={{ fontSize: '13px', maxWidth: '380px' }}
                    >
                      {activeSkillExecution?.error_msg ?? legalReportT('legalReport.components.ReportDetailView.112')}
                    </p>
                    {!isArchived &&
                    (!isLiveGenerating ||
                      activeRun?.hitlPrompt?.skillId ===
                        activeSkillExecution?.skill_id) && (
                      <button
                        type="button"
                        disabled={isRetrying}
                        onClick={() => {
                          if (activeRun?.hitlPrompt?.skillId === activeSkillExecution?.skill_id && onResolveHitl) {
                            onResolveHitl({ action: 'retry' })
                          } else {
                            handleTriggerRetryWithFlow(activeSkillExecution?.skill_id)
                          }
                        }}
                        className="sz-btn sz-btn-primary"
                      >
                        <RefreshCw
                          className={`sz-icon-16 ${isRetrying ? 'sz-spin' : ''}`}
                        />
                        <span>
                          {isRetrying
                            ? legalReportT('legalReport.components.ReportDetailView.113')
                            : legalReportT('legalReport.components.ReportDetailView.114', { p0: activeSkillExecution?.system_name ?? '' })}
                        </span>
                      </button>
                    )}
                  </div>
                )}
            </div>

            {/* Bottom Fixed Audit Metadata Card + Right -> Left Linked Metric Chips */}
            {activeEvidence && (
              <div className="sz-evidence-meta">
                {/* Right -> Left Linked Metrics Row */}
                <div className="sz-linked-metrics">
                  <span
                    className="sz-text-secondary sz-nowrap"
                    style={{ fontSize: '12px', fontWeight: 500 }}
                  >
                    {legalReportT('legalReport.components.ReportDetailView.115')}</span>
                  {activeEvidence.metrics.map((m, idx) => {
                    const isSelected =
                      activeTrace?.evidenceId === activeEvidence.evidence_id &&
                      activeTrace.metricKey === m.metric_key
                    const linkedClass = isSelected
                      ? 'sz-linked-chip sz-linked-chip--active'
                      : m.is_manually_edited
                        ? 'sz-linked-chip sz-linked-chip--edited'
                        : 'sz-linked-chip'
                    return (
                      <button
                        key={m.metric_key}
                        type="button"
                        onClick={() =>{
                          handleJumpToTextFromMetric(
                            activeEvidence.evidence_id,
                            m.metric_key,
                          ) }
                        }
                        className={linkedClass}
                      >
                        <span
                          className="tabular-num"
                          style={{ opacity: 0.75 }}
                        >
                          #{idx + 1}
                        </span>
                        <span>{m.label}</span>
                        <span
                          className="tabular-num"
                          style={{ fontWeight: 600 }}
                        >
                          {m.current_value}
                        </span>
                      </button>
                    )
                  })}
                </div>

                {/* Responsive Audit Evidence Grid */}
                <div className="sz-evidence-grid">
                  <div className="sz-truncate">
                    <span className="sz-text-muted">{legalReportT('legalReport.components.ReportDetailView.116')}</span>
                    <span
                      className="sz-text-primary"
                      style={{ fontWeight: 500 }}
                    >
                      {activeEvidence.menu_path}
                    </span>
                  </div>
                  <div className="sz-truncate">
                    <span className="sz-text-muted">{legalReportT('legalReport.components.ReportDetailView.117')}</span>
                    <span className="tabular-num sz-text-primary">
                      {activeEvidence.captured_at}
                    </span>
                  </div>
                  <div className="sz-evidence-cell">
                    <span className="sz-text-muted sz-nowrap">{legalReportT('legalReport.components.ReportDetailView.118')}</span>
                    <span className="tabular-num sz-text-secondary sz-truncate">
                      {JSON.stringify(activeEvidence.raw_api_data)}
                    </span>
                    <button
                      type="button"
                      onClick={() =>{
                        setJsonModalData({
                          title: legalReportT('legalReport.components.ReportDetailView.119', { p0: activeEvidence.system_name }),
                          payload: activeEvidence.raw_api_data,
                        }) }
                      }
                      className="sz-btn-link sz-btn-link--sm"
                    >
                      <Code2 className="sz-icon-12" />
                      {legalReportT('legalReport.components.ReportDetailView.120')}</button>
                  </div>
                  <div className="sz-evidence-cell">
                    <span className="sz-text-muted sz-nowrap">{legalReportT('legalReport.components.ReportDetailView.121')}</span>
                    <span
                      className="tabular-num sz-text-brand sz-truncate"
                      title={activeEvidence.target_url}
                    >
                      {activeEvidence.target_url}
                    </span>
                    <ExternalLink className="sz-icon-12 sz-text-muted" />
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Inline Metric Manual Revision Modal */}
      {editingMetricTarget && (
        <div
          className="sz-modal-backdrop"
          role="dialog"
          aria-modal="true"
        >
          <div className="sz-modal sz-modal--xs">
            <div className="sz-modal-header">
              <h3 className="sz-modal-title">
                {legalReportT('legalReport.components.ReportDetailView.122')}{editingMetricTarget.label}
              </h3>
              <button
                type="button"
                onClick={() =>{  setEditingMetricTarget(null) }}
                className="sz-btn-icon"
                aria-label={legalReportT('legalReport.components.ReportDetailView.123')}
              >
                <X className="sz-icon-16" />
              </button>
            </div>
            <div className="sz-modal-body">
              <div className="sz-metric-orig-box">
                <span>{legalReportT('legalReport.components.ReportDetailView.124')}</span>
                <strong className="tabular-num sz-text-brand">
                  {editingMetricTarget.extractedValue}
                </strong>
              </div>
              <div>
                <label className="sz-field-label sz-field-label--strong">
                  {legalReportT('legalReport.components.ReportDetailView.125')}</label>
                <input
                  type="text"
                  autoFocus
                  value={editingMetricTarget.draftValue}
                  onChange={(e) =>{
                    setEditingMetricTarget({
                      ...editingMetricTarget,
                      draftValue: e.target.value,
                    }) }
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      handleCommitMetricEdit(
                        editingMetricTarget.evidenceId,
                        editingMetricTarget.metricKey,
                        editingMetricTarget.draftValue,
                      )
                    }
                  }}
                  className="sz-input tabular-num"
                  style={{ fontWeight: 600 }}
                />
              </div>
            </div>
            <div className="sz-modal-footer sz-modal-footer--between">
              <button
                type="button"
                onClick={() => {
                  handleRestoreMetricOriginal(
                    editingMetricTarget.evidenceId,
                    editingMetricTarget.metricKey,
                  )
                  setEditingMetricTarget(null)
                }}
                className="sz-btn-link sz-btn-link--sm sz-btn-link--muted"
              >
                <RotateCcw className="sz-icon-14" />
                {legalReportT('legalReport.components.ReportDetailView.126')}</button>
              <div className="sz-modal-footer-group">
                <button
                  type="button"
                  onClick={() =>{  setEditingMetricTarget(null) }}
                  className="sz-btn sz-btn-secondary"
                >
                  {legalReportT('legalReport.components.ReportDetailView.127')}</button>
                <button
                  type="button"
                  onClick={() =>{
                    handleCommitMetricEdit(
                      editingMetricTarget.evidenceId,
                      editingMetricTarget.metricKey,
                      editingMetricTarget.draftValue,
                    ) }
                  }
                  className="sz-btn sz-btn-primary"
                >
                  <Check className="sz-icon-14" />
                  {legalReportT('legalReport.components.ReportDetailView.128')}</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Failed Placeholder Action Modal (Retry Skill OR Manual Fallback Input) */}
      {manualFallbackTarget && (
        <div
          className="sz-modal-backdrop"
          role="dialog"
          aria-modal="true"
        >
          <div className="sz-modal sz-modal--md">
            <div className="sz-modal-header">
              <h3 className="sz-modal-title">
                {legalReportT('legalReport.components.ReportDetailView.129')}{manualFallbackTarget.systemName}
              </h3>
              <button
                type="button"
                onClick={() =>{  setManualFallbackTarget(null) }}
                className="sz-btn-icon"
                aria-label={legalReportT('legalReport.components.ReportDetailView.130')}
              >
                <X className="sz-icon-16" />
              </button>
            </div>
            <div className="sz-modal-body">
              <div className="sz-alert-danger">
                {manualFallbackTarget.systemName}「
                {manualFallbackTarget.metricLabel}{legalReportT('legalReport.components.ReportDetailView.131')}</div>

              <button
                type="button"
                onClick={() => {
                  const sid = manualFallbackTarget.skillId
                  setManualFallbackTarget(null)
                  handleTriggerRetryWithFlow(sid)
                }}
                className="sz-btn sz-btn-lg sz-btn-primary sz-btn-block"
              >
                <RefreshCw className="sz-icon-16" />
                <span>
                  {legalReportT('legalReport.components.ReportDetailView.132')}{manualFallbackTarget.systemName} {legalReportT('legalReport.components.ReportDetailView.133')}</span>
              </button>

              <div className="sz-or-divider">
                <div className="sz-or-divider-line" />
                <span className="sz-or-divider-text">{legalReportT('legalReport.components.ReportDetailView.134')}</span>
                <div className="sz-or-divider-line" />
              </div>

              <div>
                <label className="sz-field-label sz-field-label--strong">
                  {legalReportT('legalReport.components.ReportDetailView.135')}</label>
                <textarea
                  rows={3}
                  value={manualFallbackTarget.draftText}
                  onChange={(e) =>{
                    setManualFallbackTarget({
                      ...manualFallbackTarget,
                      draftText: e.target.value,
                    }) }
                  }
                  placeholder={legalReportT('legalReport.components.ReportDetailView.136')}
                  className="sz-textarea"
                />
              </div>
            </div>
            <div className="sz-modal-footer">
              <button
                type="button"
                onClick={() =>{  setManualFallbackTarget(null) }}
                className="sz-btn sz-btn-secondary"
              >
                {legalReportT('legalReport.components.ReportDetailView.137')}</button>
              <button
                type="button"
                disabled={!manualFallbackTarget.draftText.trim()}
                onClick={handleCommitManualFallback}
                className="sz-btn sz-btn-outline"
              >
                {legalReportT('legalReport.components.ReportDetailView.138')}</button>
            </div>
          </div>
        </div>
      )}

      {/* Full Raw JSON Viewer Modal */}
      {jsonModalData && (
        <div
          className="sz-modal-backdrop"
          role="dialog"
          aria-modal="true"
        >
          <div className="sz-modal sz-modal--lg">
            <div className="sz-modal-header">
              <h3 className="sz-modal-title">{jsonModalData.title}</h3>
              <button
                type="button"
                onClick={() =>{  setJsonModalData(null) }}
                className="sz-btn-icon"
                aria-label={legalReportT('legalReport.components.ReportDetailView.139')}
              >
                <X className="sz-icon-16" />
              </button>
            </div>
            <div className="sz-modal-body">
              <pre className="sz-json-pre tabular-num">
                {JSON.stringify(jsonModalData.payload, null, 2)}
              </pre>
            </div>
            <div className="sz-modal-footer">
              <button
                type="button"
                onClick={() =>{  setJsonModalData(null) }}
                className="sz-btn sz-btn-primary"
              >
                {legalReportT('legalReport.components.ReportDetailView.140')}</button>
            </div>
          </div>
        </div>
      )}

      {/* 1:1 Original Resolution Fullscreen Lightbox */}
      {fullscreenOpen && activeEvidence && (
        <div className="sz-lightbox" role="dialog" aria-modal="true">
          <div className="sz-lightbox-bar">
            <div className="sz-lightbox-info">
              <strong style={{ fontWeight: 600 }}>
                {activeEvidence.menu_path}{legalReportT('legalReport.components.ReportDetailView.141')}</strong>
              <span
                className="tabular-num"
                style={{ color: 'rgba(255, 255, 255, 0.65)' }}
              >
                {legalReportT('legalReport.components.ReportDetailView.142')}{activeEvidence.captured_at}
              </span>
            </div>
            <button
              type="button"
              onClick={() =>{  setFullscreenOpen(false) }}
              className="sz-lightbox-close"
            >
              <X className="sz-icon-16" />
              {legalReportT('legalReport.components.ReportDetailView.143')}</button>
          </div>
          <div className="sz-lightbox-body">
            <SystemSnapshotCanvas
              structured={structured} evidence={activeEvidence}
              activeMetricKey={
                activeTrace?.evidenceId === activeEvidence.evidence_id
                  ? activeTrace.metricKey
                  : null
              }
              zoom={1}
              fullscreenMode
            />
          </div>
        </div>
      )}

      {/* HITL Manual Input Modal during Live Run */}
      {hitlManualOpen && activeRun?.hitlPrompt && onResolveHitl && (
        <div
          className="sz-modal-backdrop"
          role="dialog"
          aria-modal="true"
        >
          <div className="sz-modal sz-modal--md">
            <div className="sz-modal-header">
              <h3 className="sz-modal-title">
                {legalReportT('legalReport.components.ReportDetailView.144')}{activeRun.hitlPrompt.systemName}
              </h3>
              <button
                type="button"
                onClick={() =>{  setHitlManualOpen(false) }}
                className="sz-btn-icon"
                aria-label={legalReportT('legalReport.components.ReportDetailView.145')}
              >
                <X className="sz-icon-16" />
              </button>
            </div>
            <div className="sz-modal-body">
              <div>
                <label className="sz-field-label sz-field-label--strong">
                  {activeRun.hitlPrompt.metricLabel}{legalReportT('legalReport.components.ReportDetailView.146')}</label>
                <textarea
                  rows={3}
                  autoFocus
                  value={hitlManualDraft}
                  onChange={(e) =>{  setHitlManualDraft(e.target.value) }}
                  placeholder={legalReportT('legalReport.components.ReportDetailView.147')}
                  className="sz-textarea"
                />
              </div>
            </div>
            <div className="sz-modal-footer">
              <button
                type="button"
                onClick={() =>{  setHitlManualOpen(false) }}
                className="sz-btn sz-btn-secondary"
              >
                {legalReportT('legalReport.components.ReportDetailView.148')}</button>
              <button
                type="button"
                disabled={!hitlManualDraft.trim()}
                onClick={() => {
                  const text = hitlManualDraft.trim()
                  setHitlManualOpen(false)
                  onResolveHitl({ action: 'manual', manualText: text })
                }}
                className="sz-btn sz-btn-primary"
              >
                {legalReportT('legalReport.components.ReportDetailView.149')}</button>
            </div>
          </div>
        </div>
      )}

      {/* Step 1 Independent Modal: Key Validation Renewal */}
      {activeRun?.keyAuthPrompt &&
        onResolveKeyAuth &&
        !keyModalMinimized && (
        <KeyRenewalModal
          prompt={activeRun.keyAuthPrompt}
          onResolve={onResolveKeyAuth}
          onMinimize={() =>{  setKeyModalMinimized(true) }}
        />
      )}

      {activeRun?.ukeyBridgePrompt && onResolveUKeyBridge && (
        <UKeyClientBridgeModal prompt={activeRun.ukeyBridgePrompt} onResolve={onResolveUKeyBridge} />
      )}
      {htmlOpen && activeEvidence?.populated_static_html && (
        <div className="sz-modal-backdrop sz-modal-backdrop--high" role="dialog" aria-modal="true">
          <div className="sz-modal sz-modal--wide">
            <div className="sz-modal-header"><h3 className="sz-modal-title">{legalReportT('bridge.html')} · {activeEvidence.system_name}</h3></div>
            <div className="sz-modal-body">
              <pre className="sz-json-pre">{activeEvidence.populated_static_html}</pre>
            </div>
            <div className="sz-modal-footer">
              <a className="sz-btn sz-btn-secondary" download={`${activeEvidence.evidence_id}.html`}
                href={`data:text/html;charset=utf-8,${encodeURIComponent(activeEvidence.populated_static_html)}`}>{legalReportT('bridge.downloadHtml')}</a>
              <button type="button" className="sz-btn sz-btn-primary" onClick={() => { setHtmlOpen(false) }}>{legalReportT('bridge.close')}</button>
            </div>
          </div>
        </div>
      )}
      {/* Step 2 Wide-Screen Independent Modal: Remote Browser Takeover (CAPTCHA / Credentials) */}
      {activeRun?.browserTakeoverPrompt &&
        onResolveBrowserTakeover &&
        !browserModalMinimized && (
        <RemoteBrowserTakeoverModal
          prompt={activeRun.browserTakeoverPrompt}
          onResolve={onResolveBrowserTakeover}
          onMinimize={() =>{  setBrowserModalMinimized(true) }}
        />
      )}
    </div>
  )
}
