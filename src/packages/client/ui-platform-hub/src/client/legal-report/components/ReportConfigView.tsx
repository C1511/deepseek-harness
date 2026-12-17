import { t as legalReportT } from '../locales/index.ts'
import React, { useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Play,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import type {
  BrowserTakeoverDecision, BrowserTakeoverPrompt, UKeyBridgeDecision, UKeyBridgePrompt, EvidenceItem,
  ReportTemplate,
  ScheduleConfig,
  SystemAuthType,
  SystemSkillConfig,
} from '../types/report.ts'
import { collectSkill } from '../utils/collectSkill.ts'
import { probeClientBridge, requestHeaders } from '../utils/clientBridge.ts'
import { legalUrl } from '../utils/legalApi.ts'
import { DEFAULT_LEGACY_STATIC_HTML_TEMPLATE } from '../utils/staticHtmlScreenshot.ts'
import { RemoteBrowserTakeoverModal, UKeyClientBridgeModal } from './ExecutionAuthModals.tsx'
import {
  downloadTemplateSampleDocx,
  parseUploadedTemplateFile,
} from '../utils/templateDocx.ts'
import { SystemSnapshotCanvas } from './SystemSnapshotCanvas.tsx'

interface ReportConfigViewProps {
  schedule: ScheduleConfig
  templates: ReportTemplate[]
  skills: SystemSkillConfig[]
  onBack: () => void
  onUpdateSchedule: (next: ScheduleConfig) => void
  onAddTemplate: (tpl: ReportTemplate) => void
  onDeleteTemplate: (templateId: string) => void
  onToggleSkill: (skillId: string) => void
  onToggleAllSkills: (enableAll: boolean) => void
  onUpdateSkill: (skill: SystemSkillConfig) => void
  onMoveSkill: (skillId: string, direction: 'up' | 'down') => void
  onApplyTestPreset: (host: string) => void
  onRestoreDefaultSkills: () => void
  onNotify: (msg: string) => void
}

const SYSTEM_TYPE_LABELS: Record<SystemAuthType, string> = {
  IE_UKEY: legalReportT('bridge.type'),
  NORMAL: legalReportT('legalReport.components.ReportConfigView.1'),
  API_KEY: legalReportT('legalReport.components.ReportConfigView.2'),
  CAPTCHA_LOGIN: legalReportT('legalReport.components.ReportConfigView.3'),
}

const SYSTEM_TYPE_OPTIONS: { value: SystemAuthType; label: string }[] = [
  { value: 'IE_UKEY', label: SYSTEM_TYPE_LABELS.IE_UKEY },
  { value: 'NORMAL', label: legalReportT('legalReport.components.ReportConfigView.4') },
  { value: 'API_KEY', label: legalReportT('legalReport.components.ReportConfigView.5') },
  { value: 'CAPTCHA_LOGIN', label: legalReportT('legalReport.components.ReportConfigView.6') },
]

function EngineStatus({
  onApplyTestPreset,
  onRestoreDefaultSkills,
}: {
  onApplyTestPreset: (host: string) => void
  onRestoreDefaultSkills: () => void
}) {
  const [status, setStatus] = useState<Awaited<ReturnType<typeof probeClientBridge>>>()
  const [refresh, setRefresh] = useState(0)
  const [presetHost, setPresetHost] = useState(() => {
    if (typeof window !== 'undefined' && window.location.hostname && window.location.hostname !== 'localhost') {
      return window.location.hostname
    }
    return '192.168.10.4'
  })
  React.useEffect(() => {
    let active = true
    setStatus(undefined)
    void probeClientBridge().then((result) => { if (active) setStatus(result) })
    return () => { active = false }
  }, [refresh])
  return <section className="sz-bridge-status">
    <strong>{legalReportT('bridge.status')}</strong>
    <div className="sz-bridge-actions">
      <span>{legalReportT('bridge.ext')} · {legalReportT(!status ? 'bridge.checking' : status.extensionConnected ? 'bridge.connected' : 'bridge.disconnected')} {status?.extensionVersion}</span>
      <span>{legalReportT('bridge.chrome')} · {legalReportT(!status ? 'bridge.checking' : status.chromiumAvailable ? 'bridge.available' : 'bridge.offline')}</span>
      <button type="button" className="sz-btn sz-btn-secondary" onClick={() => { setRefresh(n => n + 1) }}>{legalReportT('bridge.refresh')}</button>
      <a download href={legalUrl('extension.zip?manifest=v3')}>{legalReportT('bridge.zip')}</a>
      <a download href={legalUrl('extension.zip?manifest=v2')}>{legalReportT('bridge.oldZip')}</a>
      <a download="DSH浏览器扩展手动安装教程.pdf" href={legalUrl('extension-install-guide.pdf')}>{legalReportT('bridge.guidePdf')}</a>
    </div>
    <div className="sz-bridge-actions" style={{ marginTop: '10px', paddingTop: '10px', borderTop: '1px solid var(--border-subtle)' }}>
      <span className="sz-text-secondary" style={{ fontSize: '12px', fontWeight: 500 }}>{legalReportT('bridge.presetTitle')}</span>
      <input
        type="text"
        value={presetHost}
        onChange={e => { setPresetHost(e.target.value) }}
        aria-label={legalReportT('bridge.presetHost')}
        placeholder={legalReportT('bridge.presetHost')}
        className="sz-input tabular-num"
        style={{ width: '160px', height: '30px', padding: '0 8px', fontSize: '12px' }}
      />
      <button type="button" className="sz-btn sz-btn-primary" onClick={() => { onApplyTestPreset(presetHost) }}>
        {legalReportT('bridge.presetApply')}
      </button>
      <button type="button" className="sz-btn sz-btn-secondary" onClick={onRestoreDefaultSkills}>
        {legalReportT('bridge.presetRestore')}
      </button>
    </div>
  </section>
}

/** Report schedules, acquisition rules and evidence previews. */
export const ReportConfigView: React.FC<ReportConfigViewProps> = ({
  schedule,
  templates,
  skills,
  onBack,
  onUpdateSchedule,
  onAddTemplate,
  onDeleteTemplate,
  onToggleSkill,
  onToggleAllSkills,
  onUpdateSkill,
  onMoveSkill,
  onApplyTestPreset,
  onRestoreDefaultSkills,
  onNotify,
}) => {
  const [showTemplateModal, setShowTemplateModal] = useState(false)

  // Template upload modal state
  const [showUploadModal, setShowUploadModal] = useState(false)
  const [uploadParsing, setUploadParsing] = useState(false)
  const [uploadDownloadingSample, setUploadDownloadingSample] = useState(false)
  const [uploadFileName, setUploadFileName] = useState('')
  const [parsedTemplateDraft, setParsedTemplateDraft] =
    useState<ReportTemplate | null>(null)
  const [uploadNameInput, setUploadNameInput] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Template double-confirm delete modal state
  const [deleteTemplateTarget, setDeleteTemplateTarget] =
    useState<ReportTemplate | null>(null)
  const [deleteDoubleChecked, setDeleteDoubleChecked] = useState(false)

  // Single-point test modal state
  const [testingSkill, setTestingSkill] = useState<SystemSkillConfig | null>(null)
  const test = useRef<AbortController | null>(null)
  const [ukey, setUKey] = useState<{ prompt: UKeyBridgePrompt; resolve: (decision: UKeyBridgeDecision) => void }>()
  const [login, setLogin] = useState<{ prompt: BrowserTakeoverPrompt; resolve: (decision: BrowserTakeoverDecision) => void }>()
  React.useEffect(() => () => test.current?.abort(), [])
  const [testLoading, setTestLoading] = useState(false)
  const [testEvidence, setTestEvidence] = useState<EvidenceItem | null>(null)

  // Rule configuration modal state
  const [configuringSkill, setConfiguringSkill] =
    useState<SystemSkillConfig | null>(null)
  const [systemTypeDraft, setSystemTypeDraft] =
    useState<SystemAuthType>('NORMAL')
  const [apiKeyDraft, setApiKeyDraft] = useState('')
  const [showApiKeyPlain, setShowApiKeyPlain] = useState(false)

  const enabledCount = useMemo(
    () => skills.filter(s => s.enabled).length,
    [skills],
  )
  const allEnabled = enabledCount === skills.length

  const activeTemplate = useMemo(
    () =>
      templates.find(t => t.id === schedule.template_id) ?? templates[0],
    [templates, schedule.template_id],
  )

  const openRuleConfigModal = (skill: SystemSkillConfig) => {
    setConfiguringSkill(skill)
    setSystemTypeDraft(skill.system_type)
    setApiKeyDraft(skill.api_key ?? '')
    setShowApiKeyPlain(false)
  }

  const handleSaveRuleConfig = () => {
    if (!configuringSkill) return
    const metrics = [...new Set(configuringSkill.metrics.map(m => m.trim()).filter(Boolean))]
    try {
      const validUrl = (url: string) => /^https?:$/.test(new URL(url).protocol)
      if (!metrics.length || !validUrl(configuringSkill.target_url)) throw new Error()
      if (systemTypeDraft === 'IE_UKEY') {
        if (!validUrl(configuringSkill.client_request_url || configuringSkill.target_url)) throw new Error()
        requestHeaders(configuringSkill.client_request_headers)
      }
    } catch {
      onNotify(legalReportT('bridge.ruleError'))
      return
    }
    const trimmedKey = apiKeyDraft.trim()
    onUpdateSkill({
      ...configuringSkill,
      metrics,
      system_type: systemTypeDraft,
      api_key: trimmedKey,
      health:
        systemTypeDraft === 'API_KEY' && !trimmedKey ? 'ERROR' : 'READY',
    })
    onNotify(`已保存 ${configuringSkill.system_name} 规则配置`)
    setConfiguringSkill(null)
  }

  const handleDownloadSampleDocx = async () => {
    try {
      setUploadDownloadingSample(true)
      await downloadTemplateSampleDocx()
      onNotify('已下载 Word 格式模板样例（.docx）')
    } catch (error) {
      void error
      onNotify('模板样例下载失败，请重试')
    } finally {
      setUploadDownloadingSample(false)
    }
  }

  const handleTemplateFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0]
    if (!file) return
    setUploadFileName(file.name)
    setUploadParsing(true)
    try {
      const parsed = await parseUploadedTemplateFile(file)
      setParsedTemplateDraft(parsed)
      setUploadNameInput(parsed.name.replace(/^《|》$/g, ''))
    } catch (error) {
      void error
      onNotify('解析模板文件失败，请确认文件格式')
    } finally {
      setUploadParsing(false)
      e.target.value = ''
    }
  }

  const handleConfirmUploadTemplate = () => {
    if (!parsedTemplateDraft) return
    const rawName = uploadNameInput.trim()
    const formattedName = rawName
      ? rawName.startsWith('《')
        ? rawName
        : `《${rawName}》`
      : parsedTemplateDraft.name
    const finalTemplate: ReportTemplate = {
      ...parsedTemplateDraft,
      name: formattedName,
      isBuiltIn: false,
    }
    onAddTemplate(finalTemplate)
    setShowUploadModal(false)
    setParsedTemplateDraft(null)
    setUploadFileName('')
    setUploadNameInput('')
  }

  const handleRunSingleTest = (skill: SystemSkillConfig) => {
    if (skill.system_type === 'API_KEY' && !skill.api_key?.trim()) {
      onNotify(`${skill.system_name} 尚未配置接入密钥，请先在「规则配置」中填写`)
      openRuleConfigModal(skill)
      return
    }

    setTestingSkill(skill)
    setTestLoading(true)
    setTestEvidence(null)

    test.current?.abort()
    const controller = new AbortController()
    const { signal } = controller
    test.current = controller
    const start = Date.now()
    void collectSkill(skill, {
      statDate: new Date().toLocaleDateString('sv-SE'), reportId: 'preview', signal,
      ukey: prompt => new Promise((resolve) => {
        signal.addEventListener('abort', () => { resolve({ action: 'skip' }) }, { once: true })
        setUKey({ prompt, resolve })
      }),
      takeover: prompt => new Promise((resolve) => {
        signal.addEventListener('abort', () => { resolve({ action: 'skip' }) }, { once: true })
        setLogin({ prompt, resolve })
      }),
    }).then(([page]) => {
      if (signal.aborted || !page) return
      setTestEvidence(page)
      onUpdateSkill({ ...skill, health: page.missing_metrics?.length ? 'ERROR' : 'READY',
        last_run_text: legalReportT('legalReport.components.ReportConfigView.9'),
        last_duration_s: (Date.now() - start) / 1000 })
    }).catch(() => {
      if (!signal.aborted) onNotify(legalReportT('bridge.testError'))
    }).finally(() => {
      if (!signal.aborted) setTestLoading(false)
    })
  }

  const updateRule = (patch: Partial<SystemSkillConfig>) => {
    setConfiguringSkill(current => current && ({ ...current, ...patch }))
  }
  const legacy = systemTypeDraft === 'IE_UKEY'

  return (
    <div className="sz-page">
      {/* Top Header Bar */}
      <header className="sz-header">
        <div className="sz-header-left">
          <button
            type="button"
            onClick={onBack}
            className="sz-btn-link sz-btn-link--muted"
          >
            <ArrowLeft className="sz-icon-16" />
            <span>{legalReportT('legalReport.components.ReportConfigView.10')}</span>
          </button>
          <span className="sz-divider-v" aria-hidden="true">
            /
          </span>
          <h1 className="sz-page-title">{legalReportT('legalReport.components.ReportConfigView.11')}</h1>
        </div>

        <button
          type="button"
          onClick={() =>{  onNotify('日报配置与系统取数规则已保存生效') }}
          className="sz-btn sz-btn-primary"
        >
          <Save className="sz-icon-14" />
          <span>{legalReportT('legalReport.components.ReportConfigView.12')}</span>
        </button>
      </header>

      {/* Main Two-Card Stacked Layout */}
      <main className="sz-main">
        <EngineStatus onApplyTestPreset={onApplyTestPreset} onRestoreDefaultSkills={onRestoreDefaultSkills} />
        {/* Card A: 日报配置 (Template management + Fault Tolerance; no scheduled timer) */}
        <section className="sz-card sz-card-pad">
          <div className="sz-config-card-head">
            <h2 className="sz-section-title">{legalReportT('legalReport.components.ReportConfigView.13')}</h2>
          </div>

          <div className="sz-config-two-col">
            {/* Template Selector + Preview + Upload + Delete */}
            <div className="sz-config-col">
              <div className="sz-config-label-row">
                <label
                  htmlFor="tpl-select"
                  className="sz-text-secondary"
                  style={{ fontSize: '13px', fontWeight: 500 }}
                >
                  {legalReportT('legalReport.components.ReportConfigView.14')}</label>
                <div className="sz-config-inline-actions">
                  <button
                    type="button"
                    onClick={() =>{  setShowTemplateModal(true) }}
                    className="sz-btn-link sz-btn-link--sm"
                  >
                    <Eye className="sz-icon-14" />
                    <span>{legalReportT('legalReport.components.ReportConfigView.15')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setParsedTemplateDraft(null)
                      setUploadFileName('')
                      setUploadNameInput('')
                      setShowUploadModal(true)
                    }}
                    className="sz-btn-link sz-btn-link--sm"
                  >
                    <Upload className="sz-icon-14" />
                    <span>{legalReportT('legalReport.components.ReportConfigView.16')}</span>
                  </button>
                  {activeTemplate && !activeTemplate.isBuiltIn && (
                    <button
                      type="button"
                      onClick={() => {
                        setDeleteTemplateTarget(activeTemplate)
                        setDeleteDoubleChecked(false)
                      }}
                      className="sz-btn-link sz-btn-link--sm sz-btn-link--danger"
                    >
                      <Trash2 className="sz-icon-14" />
                      <span>{legalReportT('legalReport.components.ReportConfigView.17')}</span>
                    </button>
                  )}
                </div>
              </div>

              <select
                id="tpl-select"
                value={activeTemplate?.id ?? ''}
                onChange={(e) =>{
                  onUpdateSchedule({ ...schedule, template_id: e.target.value }) }
                }
                className="sz-select sz-select--subtle"
              >
                {templates.map(tpl => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.name}
                    {tpl.isBuiltIn ? '' : legalReportT('legalReport.components.ReportConfigView.18')}
                  </option>
                ))}
              </select>
            </div>

            {/* Fault Tolerance Strategy */}
            <div className="sz-config-col">
              <div
                className="sz-text-secondary"
                style={{ fontSize: '13px', fontWeight: 500 }}
              >
                {legalReportT('legalReport.components.ReportConfigView.19')}</div>
              <div className="sz-radio-stack">
                <label className="sz-radio-row">
                  <input
                    type="radio"
                    name="fault_tolerance"
                    checked={
                      schedule.fault_tolerance === 'GENERATE_DRAFT_WITH_RED_MARK'
                    }
                    onChange={() =>{
                      onUpdateSchedule({
                        ...schedule,
                        fault_tolerance: 'GENERATE_DRAFT_WITH_RED_MARK',
                      }) }
                    }
                    className="sz-radio"
                  />
                  <span>{legalReportT('legalReport.components.ReportConfigView.20')}</span>
                </label>
                <label className="sz-radio-row">
                  <input
                    type="radio"
                    name="fault_tolerance"
                    checked={schedule.fault_tolerance === 'ABORT_ON_ANY_FAILURE'}
                    onChange={() =>{
                      onUpdateSchedule({
                        ...schedule,
                        fault_tolerance: 'ABORT_ON_ANY_FAILURE',
                      }) }
                    }
                    className="sz-radio"
                  />
                  <span>{legalReportT('legalReport.components.ReportConfigView.21')}</span>
                </label>
              </div>
            </div>
          </div>
        </section>

        {/* Card B: 系统取数技能（Skill）配置 (系统1 ~ 系统9) */}
        <section className="sz-card sz-card-pad">
          <div className="sz-config-card-head">
            <div className="sz-config-card-head-left">
              <h2 className="sz-section-title">{legalReportT('legalReport.components.ReportConfigView.22')}</h2>
              <span className="sz-text-secondary" style={{ fontSize: '13px' }}>
                {legalReportT('legalReport.components.ReportConfigView.23')}{' '}
                <strong className="tabular-num sz-text-brand">
                  {enabledCount} / {skills.length}
                </strong>{' '}
                {legalReportT('legalReport.components.ReportConfigView.24')}</span>
            </div>

            <button
              type="button"
              onClick={() =>{  onToggleAllSkills(!allEnabled) }}
              className="sz-btn sz-btn-secondary"
            >
              {allEnabled ? legalReportT('legalReport.components.ReportConfigView.25') : legalReportT('legalReport.components.ReportConfigView.26')}
            </button>
          </div>

          <div className="sz-skill-grid">
            {skills.map((skill, idx) => {
              const hasApiKey = Boolean(skill.api_key?.trim())
              const isClientApi = skill.system_type === 'IE_UKEY'
              const orderNum = skill.execution_order ?? idx + 1
              return (
                <div
                  key={skill.skill_id}
                  className={
                    skill.enabled
                      ? 'sz-skill-card'
                      : 'sz-skill-card sz-skill-card--disabled'
                  }
                >
                  <div className="sz-skill-card-body">
                    {/* Card Header: Order + Checkbox + 系统N + Status */}
                    <div className="sz-skill-card-top">
                      <label className="sz-skill-title-label">
                        <input
                          type="checkbox"
                          checked={skill.enabled}
                          onChange={() =>{  onToggleSkill(skill.skill_id) }}
                          className="sz-checkbox"
                        />
                        <span className="tabular-num sz-text-brand sz-nowrap" style={{ fontSize: '12px', fontWeight: 600 }}>
                          {legalReportT('bridge.orderBadge', { n: orderNum })}
                        </span>
                        <span className="sz-skill-name sz-truncate">
                          {skill.system_name}
                        </span>
                      </label>

                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => { onMoveSkill(skill.skill_id, 'up') }}
                          className="sz-btn-icon"
                          title={legalReportT('bridge.moveUp')}
                          aria-label={legalReportT('bridge.moveUp')}
                        >
                          <ArrowUp className="sz-icon-14" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === skills.length - 1}
                          onClick={() => { onMoveSkill(skill.skill_id, 'down') }}
                          className="sz-btn-icon"
                          title={legalReportT('bridge.moveDown')}
                          aria-label={legalReportT('bridge.moveDown')}
                        >
                          <ArrowDown className="sz-icon-14" />
                        </button>
                        {skill.health === 'READY' ? (
                          <span
                            className="sz-text-success sz-nowrap"
                            style={{ fontSize: '12px', fontWeight: 500 }}
                          >
                            {legalReportT('legalReport.components.ReportConfigView.27')}</span>
                        ) : (
                          <span
                            className="sz-text-danger sz-nowrap"
                            style={{ fontSize: '12px', fontWeight: 500 }}
                          >
                            {legalReportT('legalReport.components.ReportConfigView.28')}</span>
                        )}
                      </div>
                    </div>

                    {/* Target URL / Client Request URL */}
                    <div
                      className="sz-skill-url tabular-num sz-truncate"
                      title={isClientApi ? (skill.client_request_url || skill.target_url) : skill.target_url}
                    >
                      {isClientApi ? (skill.client_request_url || skill.target_url) : skill.target_url}
                    </div>

                    {/* System Auth Type + Acquisition Channel + Static HTML Badge */}
                    <div className="sz-skill-meta">
                      <span className="sz-text-muted">{legalReportT('legalReport.components.ReportConfigView.29')}</span>
                      <span
                        className="sz-text-primary"
                        style={{ fontWeight: 500 }}
                      >
                        {SYSTEM_TYPE_LABELS[skill.system_type]}
                      </span>
                      <span className="sz-divider-dot" aria-hidden="true">·</span>
                      <span className={isClientApi ? 'sz-text-brand' : 'sz-text-secondary'}>
                        {legalReportT(isClientApi ? 'bridge.channelClientApi' : 'bridge.channelBrowser')}
                      </span>
                      {isClientApi && skill.static_html_template && (
                        <>
                          <span className="sz-divider-dot" aria-hidden="true">·</span>
                          <span className="sz-text-success">{legalReportT('bridge.staticHtmlBound')}</span>
                        </>
                      )}
                      {skill.system_type === 'API_KEY' && (
                        <>
                          <span className="sz-divider-dot" aria-hidden="true">
                            ·
                          </span>
                          <span
                            className={
                              hasApiKey ? 'sz-text-success' : 'sz-text-warning'
                            }
                            style={{ fontWeight: 500 }}
                          >
                            {hasApiKey ? legalReportT('legalReport.components.ReportConfigView.30') : legalReportT('legalReport.components.ReportConfigView.31')}
                          </span>
                        </>
                      )}
                    </div>

                    {/* Last Execution Info */}
                    <div className="sz-skill-foot-meta">
                      <span>{skill.last_run_text}</span>
                      <span
                        style={{ margin: '0 6px' }}
                        aria-hidden="true"
                      >
                        ·
                      </span>
                      <span className="tabular-num">
                        {legalReportT('legalReport.components.ReportConfigView.32')}{skill.last_duration_s.toFixed(1)}{legalReportT('legalReport.components.ReportConfigView.33')}</span>
                    </div>
                  </div>

                  {/* Card Footer: Single-point Test + 规则配置 */}
                  <div className="sz-skill-card-footer">
                    <button
                      type="button"
                      onClick={() =>{  handleRunSingleTest(skill) }}
                      className="sz-skill-action sz-skill-action--test"
                    >
                      <Play className="sz-icon-14" />
                      <span>{legalReportT('legalReport.components.ReportConfigView.34')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>{  openRuleConfigModal(skill) }}
                      className="sz-skill-action sz-skill-action--rule"
                    >
                      <SlidersHorizontal className="sz-icon-14" />
                      <span>{legalReportT('legalReport.components.ReportConfigView.35')}</span>
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      </main>

      {/* Template Specification Preview Modal (No summary/description field) */}
      {showTemplateModal && activeTemplate && (
        <div
          className="sz-modal-backdrop"
          role="dialog"
          aria-modal="true"
        >
          <div className="sz-modal sz-modal--lg">
            <div className="sz-modal-header">
              <div className="sz-modal-title-group">
                <h3 className="sz-modal-title sz-truncate">
                  {activeTemplate.name}
                </h3>
                <span
                  className="tabular-num sz-text-muted sz-nowrap"
                  style={{ fontSize: '12px' }}
                >
                  {activeTemplate.updatedAt}
                </span>
              </div>
              <button
                type="button"
                onClick={() =>{  setShowTemplateModal(false) }}
                className="sz-btn-icon"
                aria-label={legalReportT('legalReport.components.ReportConfigView.36')}
              >
                <X className="sz-icon-16" />
              </button>
            </div>
            <div className="sz-modal-body">
              <div>
                <div className="sz-tpl-section-title">{legalReportT('legalReport.components.ReportConfigView.37')}</div>
                <ul className="sz-tpl-list">
                  {activeTemplate.sections.map((sec, idx) => (
                    <li key={idx}>{sec}</li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="sz-tpl-section-title">{legalReportT('legalReport.components.ReportConfigView.38')}</div>
                <ul className="sz-tpl-list">
                  {activeTemplate.rules.map((rule, idx) => (
                    <li key={idx}>{rule}</li>
                  ))}
                </ul>
              </div>
            </div>
            <div className="sz-modal-footer">
              <button
                type="button"
                onClick={() =>{  setShowTemplateModal(false) }}
                className="sz-btn sz-btn-primary"
              >
                {legalReportT('legalReport.components.ReportConfigView.39')}</button>
            </div>
          </div>
        </div>
      )}

      {/* Upload New Template Modal (with Word .docx Sample Download, no summary field) */}
      {showUploadModal && (
        <div
          className="sz-modal-backdrop"
          role="dialog"
          aria-modal="true"
        >
          <div className="sz-modal sz-modal--lg">
            <div className="sz-modal-header">
              <h3 className="sz-modal-title">{legalReportT('legalReport.components.ReportConfigView.40')}</h3>
              <button
                type="button"
                onClick={() =>{  setShowUploadModal(false) }}
                className="sz-btn-icon"
                aria-label={legalReportT('legalReport.components.ReportConfigView.41')}
              >
                <X className="sz-icon-16" />
              </button>
            </div>

            <div className="sz-modal-body">
              {/* Word Sample Download Row */}
              <div className="sz-sample-row">
                <div className="sz-sample-row-left">
                  <FileText className="sz-icon-16 sz-text-brand" />
                  <span className="sz-truncate">
                    {legalReportT('legalReport.components.ReportConfigView.42')}</span>
                </div>
                <button
                  type="button"
                  disabled={uploadDownloadingSample}
                  onClick={() => { void handleDownloadSampleDocx() }}
                  className="sz-btn-link sz-btn-link--sm"
                >
                  <Download className="sz-icon-14" />
                  <span>
                    {uploadDownloadingSample ? legalReportT('legalReport.components.ReportConfigView.43') : legalReportT('legalReport.components.ReportConfigView.44')}
                  </span>
                </button>
              </div>

              {/* Hidden File Input + Upload Box */}
              <input
                ref={fileInputRef}
                type="file"
                accept=".docx,.txt,.md"
                onChange={(event) => { void handleTemplateFileChange(event) }}
                className="sz-hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="sz-upload-dropzone"
              >
                {uploadParsing ? (
                  <>
                    <RefreshCw className="sz-icon-20 sz-text-brand sz-spin" />
                    <span
                      className="sz-text-primary"
                      style={{ fontSize: '13px', fontWeight: 500 }}
                    >
                      {legalReportT('legalReport.components.ReportConfigView.45')}</span>
                  </>
                ) : (
                  <>
                    <Upload className="sz-icon-20 sz-text-brand" />
                    <span
                      className="sz-text-primary"
                      style={{ fontSize: '13px', fontWeight: 500 }}
                    >
                      {uploadFileName
                        ? legalReportT('legalReport.components.ReportConfigView.46', { p0: uploadFileName })
                        : legalReportT('legalReport.components.ReportConfigView.47')}
                    </span>
                    <span
                      className="sz-text-muted"
                      style={{ fontSize: '12px' }}
                    >
                      {legalReportT('legalReport.components.ReportConfigView.48')}</span>
                  </>
                )}
              </button>

              {parsedTemplateDraft && (
                <>
                  <div>
                    <label
                      htmlFor="upload-tpl-name"
                      className="sz-field-label"
                    >
                      {legalReportT('legalReport.components.ReportConfigView.49')}</label>
                    <input
                      id="upload-tpl-name"
                      type="text"
                      value={uploadNameInput}
                      onChange={(e) =>{  setUploadNameInput(e.target.value) }}
                      placeholder={legalReportT('legalReport.components.ReportConfigView.50')}
                      className="sz-input sz-input--subtle"
                    />
                  </div>

                  <div className="sz-parsed-preview">
                    <div
                      className="sz-text-primary"
                      style={{ fontWeight: 500 }}
                    >
                      {legalReportT('legalReport.components.ReportConfigView.51')}{parsedTemplateDraft.sections.length} {legalReportT('legalReport.components.ReportConfigView.52')}{' '}
                      {parsedTemplateDraft.rules.length} {legalReportT('legalReport.components.ReportConfigView.53')}</div>
                    <ul>
                      {parsedTemplateDraft.sections.map((s, idx) => (
                        <li key={idx}>{s}</li>
                      ))}
                    </ul>
                  </div>
                </>
              )}
            </div>

            <div className="sz-modal-footer">
              <button
                type="button"
                onClick={() =>{  setShowUploadModal(false) }}
                className="sz-btn sz-btn-secondary"
              >
                {legalReportT('legalReport.components.ReportConfigView.54')}</button>
              <button
                type="button"
                disabled={!parsedTemplateDraft || !uploadNameInput.trim()}
                onClick={handleConfirmUploadTemplate}
                className="sz-btn sz-btn-primary"
              >
                {legalReportT('legalReport.components.ReportConfigView.55')}</button>
            </div>
          </div>
        </div>
      )}

      {/* Double-Confirmation Delete Template Modal */}
      {deleteTemplateTarget && (
        <div
          className="sz-modal-backdrop"
          role="dialog"
          aria-modal="true"
        >
          <div className="sz-modal sz-modal--sm">
            <div className="sz-modal-header">
              <h3 className="sz-modal-title">{legalReportT('legalReport.components.ReportConfigView.56')}</h3>
              <button
                type="button"
                onClick={() =>{  setDeleteTemplateTarget(null) }}
                className="sz-btn-icon"
                aria-label={legalReportT('legalReport.components.ReportConfigView.57')}
              >
                <X className="sz-icon-16" />
              </button>
            </div>

            <div className="sz-modal-body">
              <div className="sz-text-primary" style={{ lineHeight: 1.65 }}>
                {legalReportT('legalReport.components.ReportConfigView.58')}{' '}
                <strong className="sz-text-danger">
                  {deleteTemplateTarget.name}
                </strong>
                {legalReportT('legalReport.components.ReportConfigView.59')}</div>

              <label className="sz-double-confirm-box">
                <input
                  type="checkbox"
                  checked={deleteDoubleChecked}
                  onChange={(e) =>{  setDeleteDoubleChecked(e.target.checked) }}
                  className="sz-checkbox sz-checkbox--danger"
                />
                <span>{legalReportT('legalReport.components.ReportConfigView.60')}</span>
              </label>
            </div>

            <div className="sz-modal-footer">
              <button
                type="button"
                onClick={() =>{  setDeleteTemplateTarget(null) }}
                className="sz-btn sz-btn-secondary"
              >
                {legalReportT('legalReport.components.ReportConfigView.61')}</button>
              <button
                type="button"
                disabled={!deleteDoubleChecked}
                onClick={() => {
                  onDeleteTemplate(deleteTemplateTarget.id)
                  setDeleteTemplateTarget(null)
                  setDeleteDoubleChecked(false)
                }}
                className="sz-btn sz-btn-danger"
              >
                {legalReportT('legalReport.components.ReportConfigView.62')}</button>
            </div>
          </div>
        </div>
      )}

      {/* Single-Point Test Modal (Intercepted JSON + Snapshot Preview) */}
      {testingSkill && (
        <div
          className="sz-modal-backdrop"
          role="dialog"
          aria-modal="true"
        >
          <div className="sz-modal sz-modal--test">
            <div className="sz-modal-header">
              <div className="sz-modal-title-group">
                <h3 className="sz-modal-title">
                  {testingSkill.system_name} {legalReportT('legalReport.components.ReportConfigView.63')}</h3>
                {!testLoading && testEvidence && (
                  <span
                    className="sz-status-inline sz-text-success"
                    style={{ fontSize: '12px' }}
                  >
                    <CheckCircle2 className="sz-icon-14" />
                    {legalReportT('legalReport.components.ReportConfigView.64')}</span>
                )}
              </div>
              <button
                type="button"
                onClick={() =>{  test.current?.abort(); setTestingSkill(null) }}
                className="sz-btn-icon"
                aria-label={legalReportT('legalReport.components.ReportConfigView.65')}
              >
                <X className="sz-icon-16" />
              </button>
            </div>

            <div className="sz-modal-body">
              {testLoading ? (
                <div className="sz-test-loading">
                  <RefreshCw className="sz-icon-24 sz-text-brand sz-spin" />
                  <div
                    className="sz-text-primary"
                    style={{ fontSize: '14px', fontWeight: 500 }}
                  >
                    {legalReportT('legalReport.components.ReportConfigView.66')}{testingSkill.system_name} {legalReportT('legalReport.components.ReportConfigView.67')}</div>
                  <div
                    className="tabular-num sz-text-muted"
                    style={{ fontSize: '12px' }}
                  >
                    {legalReportT('legalReport.components.ReportConfigView.68')}{testingSkill.system_type === 'IE_UKEY' ? testingSkill.client_request_url : testingSkill.intercept_api} {legalReportT('legalReport.components.ReportConfigView.69')}{testingSkill.wait_selector}
                  </div>
                </div>
              ) : testEvidence ? (
                <div className="sz-test-grid">
                  <div className="sz-test-left">
                    {testEvidence.collection_mode === 'DEMO' && <strong>{legalReportT('bridge.demo')}</strong>}
                    {testEvidence.collection_mode === 'MANUAL' && <strong>{legalReportT('bridge.manual')}</strong>}
                    {!!testEvidence.missing_metrics?.length && <div role="alert">
                      {legalReportT('bridge.partial', { labels: testEvidence.missing_metrics.join('、') })}
                    </div>}
                    {testEvidence.metrics.map(m => <div key={m.metric_key}>{m.label}　<strong>{m.extracted_value}{m.unit}</strong></div>)}
                    <div
                      className="sz-text-primary"
                      style={{ fontSize: '13px', fontWeight: 600 }}
                    >
                      {legalReportT('legalReport.components.ReportConfigView.70')}</div>
                    <pre className="sz-json-pre tabular-num">
                      {JSON.stringify(testEvidence.raw_api_data, null, 2)}
                    </pre>
                    <div
                      className="sz-text-secondary"
                      style={{ fontSize: '12px', lineHeight: 1.7 }}
                    >
                      <div>
                        <span className="sz-text-muted">{legalReportT('legalReport.components.ReportConfigView.71')}</span>
                        <span className="tabular-num">
                          {testingSkill.wait_selector}
                        </span>
                      </div>
                      <div>
                        <span className="sz-text-muted">{legalReportT('legalReport.components.ReportConfigView.72')}</span>
                        <span className="tabular-num">
                          {testEvidence.metrics.length} {legalReportT('legalReport.components.ReportConfigView.73')}</span>
                      </div>
                    </div>
                  </div>
                  <div className="sz-test-right">
                    <div
                      className="sz-text-primary"
                      style={{ fontSize: '13px', fontWeight: 600 }}
                    >
                      {legalReportT('legalReport.components.ReportConfigView.74')}</div>
                    <div className="sz-test-canvas-box">
                      <SystemSnapshotCanvas
                        evidence={testEvidence}
                        activeMetricKey={
                          testEvidence.metrics[0]?.metric_key ?? null
                        }
                        zoom={1}
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <div className="sz-alert-danger">
                  <AlertCircle className="sz-icon-16" />{' '}
                  {legalReportT('legalReport.components.ReportConfigView.75')}</div>
              )}
            </div>

            <div className="sz-modal-footer">
              <button
                type="button"
                onClick={() =>{  test.current?.abort(); setTestingSkill(null) }}
                className="sz-btn sz-btn-primary"
              >
                {legalReportT('legalReport.components.ReportConfigView.76')}</button>
            </div>
          </div>
        </div>
      )}

      {/* Rule Configuration Modal */}
      {configuringSkill && (
        <div
          className="sz-modal-backdrop"
          role="dialog"
          aria-modal="true"
        >
          <div className="sz-modal sz-modal--lg">
            <div className="sz-modal-header">
              <h3 className="sz-modal-title">
                {configuringSkill.system_name} {legalReportT('legalReport.components.ReportConfigView.77')}</h3>
              <button
                type="button"
                onClick={() =>{  setConfiguringSkill(null) }}
                className="sz-btn-icon"
                aria-label={legalReportT('legalReport.components.ReportConfigView.78')}
              >
                <X className="sz-icon-16" />
              </button>
            </div>

            <div className="sz-modal-body">
              <label className="sz-field-label">{legalReportT('bridge.url')}
                <input className="sz-input" value={configuringSkill.target_url} onChange={(e) => { updateRule({ target_url: e.target.value }) }} />
              </label>
              <label className="sz-field-label">{legalReportT('bridge.mode')}
                <select className="sz-input" value={configuringSkill.execution_mode ?? 'AUTO'} onChange={(e) => { updateRule({ execution_mode: e.target.value as SystemSkillConfig['execution_mode'] }) }}>
                  <option value="AUTO">{legalReportT('bridge.auto')}</option>
                  <option value="REAL">{legalReportT('bridge.real')}</option>
                  <option value="MOCK">{legalReportT('bridge.mock')}</option>
                </select>
              </label>
              <label className="sz-field-label">{legalReportT('bridge.metrics')}
                <input className="sz-input" value={configuringSkill.metrics.join(',')} onChange={(e) => { updateRule({ metrics: e.target.value.split(/[,，]/) }) }} />
              </label>
              {!legacy && <>
                <label className="sz-field-label">{legalReportT('bridge.api')}
                  <input className="sz-input" value={configuringSkill.intercept_api} onChange={(e) => { updateRule({ intercept_api: e.target.value }) }} />
                </label>
                <label className="sz-field-label">{legalReportT('bridge.selector')}
                  <input className="sz-input" value={configuringSkill.wait_selector} onChange={(e) => { updateRule({ wait_selector: e.target.value }) }} />
                </label>
              </>}

              {/* System Type (Editable Radio Group) */}
              <div>
                <div className="sz-field-label">{legalReportT('legalReport.components.ReportConfigView.82')}</div>
                <div className="sz-radio-grid">
                  {SYSTEM_TYPE_OPTIONS.map((opt) => {
                    const checked = systemTypeDraft === opt.value
                    return (
                      <label
                        key={opt.value}
                        className={
                          checked
                            ? 'sz-radio-card sz-radio-card--active'
                            : 'sz-radio-card'
                        }
                      >
                        <input
                          type="radio"
                          name="skill_system_type"
                          value={opt.value}
                          checked={checked}
                          onChange={() =>{  setSystemTypeDraft(opt.value) }}
                          className="sz-radio"
                        />
                        <span className="sz-truncate">{opt.label}</span>
                      </label>
                    )
                  })}
                </div>
              </div>

              {legacy && <>
                <label className="sz-field-label">{legalReportT('bridge.endpoint')}
                  <input className="sz-input" value={configuringSkill.client_request_url ?? ''} onChange={(e) => { updateRule({ client_request_url: e.target.value }) }} />
                </label>
                <label className="sz-field-label">{legalReportT('bridge.method')}
                  <select className="sz-input" value={configuringSkill.client_request_method ?? 'GET'} onChange={(e) => { updateRule({ client_request_method: e.target.value as SystemSkillConfig['client_request_method'] }) }}>
                    <option value="GET">{legalReportT('bridge.get')}</option>
                    <option value="POST">{legalReportT('bridge.post')}</option>
                    <option value="TAB_MAIN_WORLD">{legalReportT('bridge.tab')}</option>
                  </select>
                </label>
                <label className="sz-field-label">{legalReportT('bridge.pattern')}
                  <input className="sz-input" value={configuringSkill.tab_url_pattern ?? ''} onChange={(e) => { updateRule({ tab_url_pattern: e.target.value }) }} />
                </label>
                <label className="sz-field-label">{legalReportT('bridge.headers')}
                  <textarea className="sz-textarea" rows={2} value={configuringSkill.client_request_headers ?? ''} onChange={(e) => { updateRule({ client_request_headers: e.target.value }) }} />
                </label>
                <label className="sz-field-label">{legalReportT('bridge.body')}
                  <textarea className="sz-textarea" rows={4} value={configuringSkill.client_request_body ?? ''} onChange={(e) => { updateRule({ client_request_body: e.target.value }) }} />
                </label>
                <label className="sz-field-label">{legalReportT('bridge.template')}
                  <textarea className="sz-textarea" rows={9} value={configuringSkill.static_html_template ?? DEFAULT_LEGACY_STATIC_HTML_TEMPLATE} onChange={(e) => { updateRule({ static_html_template: e.target.value }) }} />
                </label>
                <button type="button" className="sz-btn sz-btn-secondary" onClick={() => { updateRule({ static_html_template: DEFAULT_LEGACY_STATIC_HTML_TEMPLATE }) }}>{legalReportT('bridge.reset')}</button>
              </>}
              {!legacy && (
              <div className="sz-rule-key-section">
                <div className="sz-rule-key-head">
                  <label
                    htmlFor="skill-api-key-input"
                    className="sz-rule-key-label"
                  >
                    <KeyRound className="sz-icon-14 sz-text-brand" />
                    <span>{legalReportT('legalReport.components.ReportConfigView.83')}</span>
                  </label>
                  {systemTypeDraft !== 'API_KEY' && (
                    <span
                      className="sz-text-muted"
                      style={{ fontSize: '11px' }}
                    >
                      {legalReportT('legalReport.components.ReportConfigView.84')}</span>
                  )}
                </div>
                <div className="sz-input-wrap">
                  <input
                    id="skill-api-key-input"
                    type={showApiKeyPlain ? 'text' : 'password'}
                    value={apiKeyDraft}
                    onChange={(e) =>{  setApiKeyDraft(e.target.value) }}
                    placeholder={legalReportT('legalReport.components.ReportConfigView.85')}
                    className="sz-input sz-input--with-right tabular-num"
                  />
                  <button
                    type="button"
                    onClick={() =>{  setShowApiKeyPlain(v => !v) }}
                    title={showApiKeyPlain ? legalReportT('legalReport.components.ReportConfigView.86') : legalReportT('legalReport.components.ReportConfigView.87')}
                    className="sz-input-eye"
                  >
                    {showApiKeyPlain ? (
                      <EyeOff className="sz-icon-16" />
                    ) : (
                      <Eye className="sz-icon-16" />
                    )}
                  </button>
                </div>
              </div>
              )}
            </div>

            <div className="sz-modal-footer">
              <button
                type="button"
                onClick={() =>{  setConfiguringSkill(null) }}
                className="sz-btn sz-btn-secondary"
              >
                {legalReportT('legalReport.components.ReportConfigView.88')}</button>
              <button
                type="button"
                onClick={handleSaveRuleConfig}
                className="sz-btn sz-btn-primary"
              >
                {legalReportT('legalReport.components.ReportConfigView.89')}</button>
            </div>
          </div>
        </div>
      )}
      {ukey && <UKeyClientBridgeModal prompt={ukey.prompt} onResolve={(decision) => { setUKey(undefined); ukey.resolve(decision) }} />}
      {login && <RemoteBrowserTakeoverModal prompt={login.prompt} onMinimize={() => { setLogin(undefined); login.resolve({ action: 'skip' }) }}
        onResolve={(decision) => { setLogin(undefined); login.resolve(decision) }} />}
    </div>
  )
}
