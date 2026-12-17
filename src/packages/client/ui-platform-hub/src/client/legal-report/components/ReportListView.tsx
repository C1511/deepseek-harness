import { t as legalReportT } from '../locales/index.ts'
import React, { useMemo, useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  FileText,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Trash2,
  X,
} from 'lucide-react'
import type {
  DailyReportTask,
  ReportStatus,
  SystemSkillConfig,
} from '../types/report.ts'

interface ReportListViewProps {
  reports: DailyReportTask[]
  skills: SystemSkillConfig[]
  retryingIds: Record<string, boolean>
  activeRunIds: Record<string, boolean>
  onOpenConfig: () => void
  onOpenDetail: (reportId: string) => void
  onResetDemo: () => void
  onGenerateReport: (
    statDate: string,
    options?: {
      simulateSys3KeyInvalid?: boolean
      simulateSys3Timeout?: boolean
    },
  ) => void
  onRetryReport: (reportId: string) => void
  onDeleteReport: (reportId: string) => void
}

const STATUS_OPTIONS: { value: '' | ReportStatus; label: string }[] = [
  { value: '', label: legalReportT('legalReport.components.ReportListView.1') },
  { value: 'COLLECTING', label: legalReportT('legalReport.components.ReportListView.2') },
  { value: 'GENERATING', label: legalReportT('legalReport.components.ReportListView.3') },
  { value: 'PARTIAL_SUCCESS', label: legalReportT('legalReport.components.ReportListView.4') },
  { value: 'COMPLETED', label: legalReportT('legalReport.components.ReportListView.5') },
  { value: 'FAILED', label: legalReportT('legalReport.components.ReportListView.6') },
]

/** Browse daily reports and review enabled systems before starting collection. */
export const ReportListView: React.FC<ReportListViewProps> = ({
  reports,
  skills,
  retryingIds,
  activeRunIds,
  onOpenConfig,
  onOpenDetail,
  onResetDemo,
  onGenerateReport,
  onRetryReport,
  onDeleteReport,
}) => {
  const [activeTab, setActiveTab] = useState<'daily' | 'weekly' | 'monthly'>('daily')

  const [startDate, setStartDate] = useState('2026-12-03')
  const [endDate, setEndDate] = useState('2026-12-10')
  const [statusFilter, setStatusFilter] = useState<'' | ReportStatus>('')
  const [archiveFilter, setArchiveFilter] = useState<'all' | 'active' | 'archived'>('all')
  const [keyword, setKeyword] = useState('')

  const [appliedFilters, setAppliedFilters] = useState({
    startDate: '2026-12-03',
    endDate: '2026-12-10',
    status: '' as '' | ReportStatus,
    archive: 'all' as 'all' | 'active' | 'archived',
    keyword: '',
  })

  const [page, setPage] = useState(1)
  const pageSize = 6

  const [showGenerateModal, setShowGenerateModal] = useState(false)
  const [generateDate, setGenerateDate] = useState('2026-12-09')
  const [simulateSys3KeyInvalid, setSimulateSys3KeyInvalid] = useState(true)
  const [simulateSys3Timeout, setSimulateSys3Timeout] = useState(false)
  const [inspectReportId, setInspectReportId] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<DailyReportTask | null>(null)

  const enabledSkills = useMemo(() => skills.filter(s => s.enabled), [skills])

  const filteredReports = useMemo(() => {
    return reports.filter((r) => {
      if (appliedFilters.startDate && r.stat_date < appliedFilters.startDate) {
        return false
      }
      if (appliedFilters.endDate && r.stat_date > appliedFilters.endDate) {
        return false
      }
      if (appliedFilters.status && r.status !== appliedFilters.status) {
        return false
      }
      if (appliedFilters.archive === 'archived' && !r.is_archived) {
        return false
      }
      if (appliedFilters.archive === 'active' && r.is_archived) {
        return false
      }
      if (
        appliedFilters.keyword.trim() &&
        !r.title.toLowerCase().includes(appliedFilters.keyword.trim().toLowerCase())
      ) {
        return false
      }
      return true
    })
  }, [reports, appliedFilters])

  const totalPages = Math.max(1, Math.ceil(filteredReports.length / pageSize))
  const safePage = Math.min(page, totalPages)
  const pagedReports = filteredReports.slice(
    (safePage - 1) * pageSize,
    safePage * pageSize,
  )

  const inspectedReport = useMemo(
    () => reports.find(r => r.report_id === inspectReportId) ?? null,
    [reports, inspectReportId],
  )

  const handleSearch = (e?: React.FormEvent) => {
    e?.preventDefault()
    setAppliedFilters({
      startDate,
      endDate,
      status: statusFilter,
      archive: archiveFilter,
      keyword,
    })
    setPage(1)
  }

  const handleReset = () => {
    setStartDate('2026-12-03')
    setEndDate('2026-12-10')
    setStatusFilter('')
    setArchiveFilter('all')
    setKeyword('')
    setAppliedFilters({
      startDate: '2026-12-03',
      endDate: '2026-12-10',
      status: '',
      archive: 'all',
      keyword: '',
    })
    setPage(1)
  }

  const handleConfirmGenerate = () => {
    setShowGenerateModal(false)
    if (generateDate < appliedFilters.startDate) {
      setStartDate(generateDate)
      setAppliedFilters(prev => ({ ...prev, startDate: generateDate }))
    }
    if (generateDate > appliedFilters.endDate) {
      setEndDate(generateDate)
      setAppliedFilters(prev => ({ ...prev, endDate: generateDate }))
    }
    onGenerateReport(generateDate, {
      simulateSys3KeyInvalid,
      simulateSys3Timeout,
    })
    setSimulateSys3Timeout(false)
    setPage(1)
  }

  const renderStatusCell = (status: ReportStatus) => {
    switch (status) {
      case 'COMPLETED':
        return (
          <span className="sz-status-inline sz-text-success">
            <span className="sz-status-dot sz-status-dot--success" />
            {legalReportT('legalReport.components.ReportListView.7')}</span>
        )
      case 'PARTIAL_SUCCESS':
        return (
          <span className="sz-status-inline sz-text-warning">
            <span className="sz-status-dot sz-status-dot--warning" />
            {legalReportT('legalReport.components.ReportListView.8')}</span>
        )
      case 'COLLECTING':
        return (
          <span className="sz-status-inline sz-text-brand">
            <RefreshCw className="sz-icon-14 sz-spin" />
            {legalReportT('legalReport.components.ReportListView.9')}</span>
        )
      case 'GENERATING':
        return (
          <span className="sz-status-inline sz-text-brand">
            <RefreshCw className="sz-icon-14 sz-spin" />
            {legalReportT('legalReport.components.ReportListView.10')}</span>
        )
      case 'FAILED':
        return (
          <span className="sz-status-inline sz-text-danger">
            <span className="sz-status-dot sz-status-dot--danger" />
            {legalReportT('legalReport.components.ReportListView.11')}</span>
        )
    }
  }

  const renderProgressCell = (report: DailyReportTask) => {
    const total = report.skill_executions.length
    const success = report.skill_executions.filter(s => s.status === 'SUCCESS').length
    const failed = report.skill_executions.filter(s => s.status === 'FAILED').length

    if (report.status === 'COLLECTING' || report.status === 'GENERATING') {
      return (
        <span className="tabular-num sz-text-brand sz-nowrap" style={{ fontWeight: 500 }}>
          {success}/{total} {report.status === 'COLLECTING' ? legalReportT('legalReport.components.ReportListView.12') : legalReportT('legalReport.components.ReportListView.13')}
        </span>
      )
    }
    if (report.status === 'PARTIAL_SUCCESS') {
      return (
        <span className="tabular-num sz-text-primary sz-nowrap">
          {success}/{total}
          <span className="sz-text-danger" style={{ marginLeft: 4 }}>
            ({failed}{legalReportT('legalReport.components.ReportListView.14')}</span>
        </span>
      )
    }
    if (report.status === 'FAILED') {
      return (
        <span className="tabular-num sz-text-danger sz-nowrap">
          0/{total} {legalReportT('legalReport.components.ReportListView.15')}</span>
      )
    }
    return (
      <span className="tabular-num sz-text-primary sz-nowrap">
        {success}/{total} {legalReportT('legalReport.components.ReportListView.16')}</span>
    )
  }

  return (
    <div className="sz-page">
      {/* Top Header Bar */}
      <header className="sz-header">
        <div className="sz-header-left sz-legal-report-list-heading">
          <h1 className="sz-page-title">{legalReportT('legalReport.components.ReportListView.18')}</h1>

          <nav className="sz-header-tabs" aria-label={legalReportT('legalReport.components.ReportListView.19')}>
            <button
              type="button"
              onClick={() =>{  setActiveTab('daily') }}
              className={`sz-tab-btn ${activeTab === 'daily' ? 'sz-tab-btn--active' : ''}`}
            >
              <span>{legalReportT('legalReport.components.ReportListView.20')}</span>
            </button>

            <button
              type="button"
              onClick={() =>{  setActiveTab('weekly') }}
              className={`sz-tab-btn ${activeTab === 'weekly' ? 'sz-tab-btn--active' : ''}`}
            >
              <span>{legalReportT('legalReport.components.ReportListView.21')}</span>
              <span className="sz-tab-tag">{legalReportT('legalReport.components.ReportListView.22')}</span>
            </button>

            <button
              type="button"
              onClick={() =>{  setActiveTab('monthly') }}
              className={`sz-tab-btn ${activeTab === 'monthly' ? 'sz-tab-btn--active' : ''}`}
            >
              <span>{legalReportT('legalReport.components.ReportListView.23')}</span>
              <span className="sz-tab-tag">{legalReportT('legalReport.components.ReportListView.24')}</span>
            </button>
          </nav>
        </div>

        {activeTab === 'daily' && (
          <div className="sz-header-actions">
            <button
              type="button"
              onClick={onResetDemo}
              className="sz-btn sz-btn-outline"
              title={legalReportT('legalReport.components.ReportListView.resetDemoTitle')}
            >
              <RotateCcw className="sz-icon-14 sz-text-secondary" />
              <span>{legalReportT('legalReport.components.ReportListView.resetDemo')}</span>
            </button>
            <button
              type="button"
              onClick={onOpenConfig}
              className="sz-btn sz-btn-outline"
            >
              <Settings className="sz-icon-14 sz-text-secondary" />
              <span>{legalReportT('legalReport.components.ReportListView.25')}</span>
            </button>

            <button
              type="button"
              onClick={() =>{  setShowGenerateModal(true) }}
              className="sz-btn sz-btn-primary"
            >
              <Plus className="sz-icon-14" />
              <span>{legalReportT('legalReport.components.ReportListView.26')}</span>
            </button>
          </div>
        )}
      </header>

      {/* Main Content */}
      {activeTab !== 'daily' ? (
        <main className="sz-main">
          <div className="sz-card sz-empty-panel sz-empty-panel--tall">
            <Clock className="sz-icon-28 sz-text-muted" />
            <div className="sz-section-title">
              {activeTab === 'weekly' ? legalReportT('legalReport.components.ReportListView.27') : legalReportT('legalReport.components.ReportListView.28')} {legalReportT('legalReport.components.ReportListView.29')}</div>
            <button
              type="button"
              onClick={() =>{  setActiveTab('daily') }}
              className="sz-btn sz-btn-soft-blue"
              style={{ marginTop: 8 }}
            >
              {legalReportT('legalReport.components.ReportListView.30')}</button>
          </div>
        </main>
      ) : (
        <main className="sz-main sz-main--compact">
          {/* Filter Toolbar Card */}
          <form onSubmit={handleSearch} className="sz-filter-bar">
            <div className="sz-filter-fields">
              <div className="sz-filter-group">
                <label className="sz-filter-label">{legalReportT('legalReport.components.ReportListView.31')}</label>
                <div className="sz-date-range">
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) =>{  setStartDate(e.target.value) }}
                    className="tabular-num sz-date-input"
                    aria-label={legalReportT('legalReport.components.ReportListView.32')}
                  />
                  <span className="sz-date-sep">{legalReportT('legalReport.components.ReportListView.33')}</span>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) =>{  setEndDate(e.target.value) }}
                    className="tabular-num sz-date-input"
                    aria-label={legalReportT('legalReport.components.ReportListView.34')}
                  />
                </div>
              </div>

              <div className="sz-filter-group">
                <label htmlFor="status-select" className="sz-filter-label">
                  {legalReportT('legalReport.components.ReportListView.35')}</label>
                <select
                  id="status-select"
                  value={statusFilter}
                  onChange={(e) =>{  setStatusFilter(e.target.value as '' | ReportStatus) }}
                  className="sz-select sz-select--sm sz-select--subtle"
                  style={{ width: 'auto' }}
                >
                  {STATUS_OPTIONS.map(opt => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sz-filter-group">
                <label htmlFor="archive-select" className="sz-filter-label">
                  {legalReportT('legalReport.components.ReportListView.36')}</label>
                <select
                  id="archive-select"
                  value={archiveFilter}
                  onChange={(e) =>{
                    setArchiveFilter(e.target.value as 'all' | 'active' | 'archived') }
                  }
                  className="sz-select sz-select--sm sz-select--subtle"
                  style={{ width: 'auto' }}
                >
                  <option value="all">{legalReportT('legalReport.components.ReportListView.37')}</option>
                  <option value="active">{legalReportT('legalReport.components.ReportListView.38')}</option>
                  <option value="archived">{legalReportT('legalReport.components.ReportListView.39')}</option>
                </select>
              </div>

              <div className="sz-filter-group sz-filter-group--grow">
                <label htmlFor="keyword-input" className="sz-filter-label">
                  {legalReportT('legalReport.components.ReportListView.40')}</label>
                <div className="sz-input-wrap">
                  <Search className="sz-icon-14 sz-input-left-icon" />
                  <input
                    id="keyword-input"
                    type="text"
                    value={keyword}
                    onChange={(e) =>{  setKeyword(e.target.value) }}
                    placeholder={legalReportT('legalReport.components.ReportListView.41')}
                    className="sz-input sz-input--sm sz-input--subtle sz-input--with-left"
                  />
                </div>
              </div>
            </div>

            <div className="sz-filter-actions">
              <button type="submit" className="sz-btn sz-btn-primary">
                {legalReportT('legalReport.components.ReportListView.42')}</button>
              <button
                type="button"
                onClick={handleReset}
                className="sz-btn sz-btn-secondary"
              >
                <RotateCcw className="sz-icon-14" />
                <span>{legalReportT('legalReport.components.ReportListView.43')}</span>
              </button>
            </div>
          </form>

          {/* Main Data Table Card */}
          <div className="sz-table-card">
            <div className="sz-table-wrap">
              <table className="sz-table">
                <thead>
                  <tr>
                    <th>{legalReportT('legalReport.components.ReportListView.44')}</th>
                    <th className="sz-col-date">{legalReportT('legalReport.components.ReportListView.45')}</th>
                    <th className="sz-col-progress">{legalReportT('legalReport.components.ReportListView.46')}</th>
                    <th className="sz-col-trigger">{legalReportT('legalReport.components.ReportListView.47')}</th>
                    <th className="sz-col-status">{legalReportT('legalReport.components.ReportListView.48')}</th>
                    <th className="sz-col-created">{legalReportT('legalReport.components.ReportListView.49')}</th>
                    <th className="sz-col-actions">{legalReportT('legalReport.components.ReportListView.50')}</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedReports.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="sz-table-empty">
                        {legalReportT('legalReport.components.ReportListView.51')}</td>
                    </tr>
                  ) : (
                    pagedReports.map((report) => {
                      const isRetrying = Boolean(retryingIds[report.report_id])
                      const isLiveRun = Boolean(activeRunIds[report.report_id])
                      const canOpenDetail =
                        report.status === 'COMPLETED' ||
                        report.status === 'PARTIAL_SUCCESS' ||
                        isLiveRun
                      const isUnreadCompleted =
                        !report.is_archived &&
                        !report.is_viewed &&
                        report.status === 'COMPLETED'

                      return (
                        <tr key={report.report_id}>
                          <td>
                            {canOpenDetail ? (
                              <button
                                type="button"
                                onClick={() =>{  onOpenDetail(report.report_id) }}
                                title={report.title}
                                className="sz-table-title-btn"
                              >
                                <FileText className="sz-icon-14 sz-text-brand" />
                                <span className="sz-truncate">{report.title}</span>
                                {report.is_archived ? (
                                  <span className="sz-badge sz-badge--archived">
                                    {legalReportT('legalReport.components.ReportListView.52')}</span>
                                ) : (
                                  isUnreadCompleted && (
                                    <span className="sz-badge sz-badge--blue">
                                      {legalReportT('legalReport.components.ReportListView.53')}</span>
                                  )
                                )}
                              </button>
                            ) : (
                              <span
                                title={report.title}
                                className="sz-table-title-static"
                              >
                                <FileText className="sz-icon-14 sz-text-muted" />
                                <span className="sz-truncate">{report.title}</span>
                              </span>
                            )}
                          </td>
                          <td className="tabular-num sz-text-secondary sz-nowrap">
                            {report.stat_date}
                          </td>
                          <td className="sz-nowrap">{renderProgressCell(report)}</td>
                          <td className="sz-col-trigger sz-text-secondary sz-nowrap">
                            {legalReportT('legalReport.components.ReportListView.54')}</td>
                          <td className="sz-nowrap">
                            {renderStatusCell(report.status)}
                          </td>
                          <td
                            className="sz-col-created tabular-num sz-text-secondary sz-nowrap"
                            title={report.created_at}
                          >
                            <span className="sz-created-full">
                              {report.created_at}
                            </span>
                            <span className="sz-created-short">
                              {report.created_at.slice(5, 16)}
                            </span>
                          </td>
                          <td className="sz-col-actions sz-nowrap">
                            <div className="sz-table-actions">
                              {canOpenDetail && (
                                <button
                                  type="button"
                                  onClick={() =>{  onOpenDetail(report.report_id) }}
                                  className="sz-btn-link"
                                >
                                  <Eye className="sz-icon-14 sz-action-icon-xl" />
                                  <span>{legalReportT('legalReport.components.ReportListView.55')}</span>
                                </button>
                              )}

                              {(report.status === 'PARTIAL_SUCCESS' ||
                                report.status === 'FAILED') && (
                                <button
                                  type="button"
                                  disabled={isRetrying}
                                  onClick={() =>{  onRetryReport(report.report_id) }}
                                  className="sz-btn-link sz-btn-link--warning"
                                >
                                  <RefreshCw
                                    className={`sz-icon-14 sz-action-icon-xl ${
                                      isRetrying ? 'sz-spin' : ''
                                    }`}
                                  />
                                  <span>{isRetrying ? legalReportT('legalReport.components.ReportListView.56') : legalReportT('legalReport.components.ReportListView.57')}</span>
                                </button>
                              )}

                              {(report.status === 'COLLECTING' ||
                                report.status === 'GENERATING') && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (isLiveRun) onOpenDetail(report.report_id)
                                    else setInspectReportId(report.report_id)
                                  }}
                                  className="sz-btn-link"
                                >
                                  {isLiveRun ? legalReportT('legalReport.components.ReportListView.58') : legalReportT('legalReport.components.ReportListView.59')}
                                </button>
                              )}

                              {report.status === 'FAILED' && (
                                <button
                                  type="button"
                                  onClick={() =>{  setInspectReportId(report.report_id) }}
                                  className="sz-btn-link sz-btn-link--muted"
                                >
                                  {legalReportT('legalReport.components.ReportListView.60')}</button>
                              )}

                              <button
                                type="button"
                                onClick={() =>{  setDeleteTarget(report) }}
                                className="sz-btn-link sz-btn-link--danger"
                              >
                                <Trash2 className="sz-icon-14 sz-action-icon-xl" />
                                <span>{legalReportT('legalReport.components.ReportListView.61')}</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Footer */}
            <div className="sz-pagination">
              <div>
                {legalReportT('legalReport.components.ReportListView.62')}{' '}
                <span
                  className="tabular-num sz-text-primary"
                  style={{ fontWeight: 500 }}
                >
                  {filteredReports.length}
                </span>{' '}
                {legalReportT('legalReport.components.ReportListView.63')}</div>
              <div className="sz-pagination-controls">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() =>{  setPage(p => Math.max(1, p - 1)) }}
                  className="sz-page-btn"
                  aria-label={legalReportT('legalReport.components.ReportListView.64')}
                >
                  <ChevronLeft className="sz-icon-16" />
                </button>
                {Array.from({ length: totalPages }, (_, idx) => idx + 1).map(p => (
                  <button
                    key={p}
                    type="button"
                    onClick={() =>{  setPage(p) }}
                    className={`tabular-num sz-page-btn ${
                      p === safePage ? 'sz-page-btn--active' : ''
                    }`}
                  >
                    {p}
                  </button>
                ))}
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() =>{  setPage(p => Math.min(totalPages, p + 1)) }}
                  className="sz-page-btn"
                  aria-label={legalReportT('legalReport.components.ReportListView.65')}
                >
                  <ChevronRight className="sz-icon-16" />
                </button>
              </div>
            </div>
          </div>
        </main>
      )}

      {/* Generate Today Report Modal */}
      {showGenerateModal && (
        <div
          className="sz-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="generate-modal-title"
        >
          <div className="sz-modal sz-modal--md">
            <div className="sz-modal-header">
              <h3 id="generate-modal-title" className="sz-modal-title">
                {legalReportT('legalReport.components.ReportListView.66')}</h3>
              <button
                type="button"
                onClick={() =>{  setShowGenerateModal(false) }}
                className="sz-btn-icon"
                aria-label={legalReportT('legalReport.components.ReportListView.67')}
              >
                <X className="sz-icon-16" />
              </button>
            </div>

            <div className="sz-modal-body">
              <div>
                <label
                  htmlFor="gen-stat-date"
                  className="sz-field-label sz-field-label--strong"
                >
                  {legalReportT('legalReport.components.ReportListView.68')}</label>
                <input
                  id="gen-stat-date"
                  type="date"
                  value={generateDate}
                  onChange={(e) =>{  setGenerateDate(e.target.value) }}
                  className="sz-input sz-input--subtle tabular-num"
                />
              </div>

              <div className="sz-summary-box">
                <div className="sz-summary-row">
                  <span className="sz-text-secondary">{legalReportT('legalReport.components.ReportListView.69')}</span>
                  <span
                    className="tabular-num sz-text-brand"
                    style={{ fontWeight: 600 }}
                  >
                    {enabledSkills.length} / {skills.length} {legalReportT('legalReport.components.ReportListView.70')}</span>
                </div>
                <div className="sz-text-muted" style={{ fontSize: 12, lineHeight: 1.6 }}>
                  {enabledSkills.map(s => s.system_name).join(' · ')}
                </div>
                <div className="sz-summary-types">
                  <span>
                    {legalReportT('legalReport.components.ReportListView.71')}{' '}
                    <strong className="tabular-num sz-text-primary">
                      {enabledSkills.filter(s => s.system_type === 'NORMAL').length}
                    </strong>
                  </span>
                  <span className="sz-divider-dot" aria-hidden="true">
                    ·
                  </span>
                  <span>
                    {legalReportT('legalReport.components.ReportListView.72')}{' '}
                    <strong className="tabular-num sz-text-primary">
                      {enabledSkills.filter(s => s.system_type === 'API_KEY').length}
                    </strong>
                  </span>
                  <span className="sz-divider-dot" aria-hidden="true">
                    ·
                  </span>
                  <span>
                    {legalReportT('legalReport.components.ReportListView.73')}{' '}
                    <strong className="tabular-num sz-text-primary">
                      {
                        enabledSkills.filter(
                          s => s.system_type === 'CAPTCHA_LOGIN',
                        ).length
                      }
                    </strong>
                  </span>
                  <span className="sz-divider-dot" aria-hidden="true">·</span>
                  <span>
                    {legalReportT('bridge.summary')}{' '}
                    <strong className="tabular-num sz-text-primary">
                      {enabledSkills.filter(s => s.system_type === 'IE_UKEY').length}
                    </strong>
                  </span>
                </div>
              </div>

              {enabledSkills.some(s => s.skill_id === 'skill_sys_03') && (
                <div className="sz-check-list">
                  <label className="sz-check-row">
                    <input
                      type="checkbox"
                      checked={simulateSys3KeyInvalid}
                      onChange={(e) =>{
                        setSimulateSys3KeyInvalid(e.target.checked) }
                      }
                      className="sz-checkbox"
                    />
                    <span>{legalReportT('legalReport.components.ReportListView.74')}</span>
                  </label>
                  <label className="sz-check-row">
                    <input
                      type="checkbox"
                      checked={simulateSys3Timeout}
                      onChange={(e) =>{  setSimulateSys3Timeout(e.target.checked) }}
                      className="sz-checkbox"
                    />
                    <span>{legalReportT('legalReport.components.ReportListView.75')}</span>
                  </label>
                </div>
              )}
            </div>

            <div className="sz-modal-footer">
              <button
                type="button"
                onClick={() =>{  setShowGenerateModal(false) }}
                className="sz-btn sz-btn-secondary"
              >
                {legalReportT('legalReport.components.ReportListView.76')}</button>
              <button
                type="button"
                disabled={enabledSkills.length === 0}
                onClick={handleConfirmGenerate}
                className="sz-btn sz-btn-primary"
              >
                {legalReportT('legalReport.components.ReportListView.77')}</button>
            </div>
          </div>
        </div>
      )}

      {/* Execution Progress / Log Inspect Modal */}
      {inspectedReport && (
        <div
          className="sz-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="inspect-modal-title"
        >
          <div className="sz-modal sz-modal--xl">
            <div className="sz-modal-header">
              <div className="sz-modal-title-group">
                <h3 id="inspect-modal-title" className="sz-modal-title">
                  {inspectedReport.status === 'FAILED'
                    ? legalReportT('legalReport.components.ReportListView.78')
                    : legalReportT('legalReport.components.ReportListView.79')}
                </h3>
                <span className="tabular-num sz-text-muted" style={{ fontSize: 12 }}>
                  {inspectedReport.stat_date}
                </span>
              </div>
              <button
                type="button"
                onClick={() =>{  setInspectReportId(null) }}
                className="sz-btn-icon"
                aria-label={legalReportT('legalReport.components.ReportListView.80')}
              >
                <X className="sz-icon-16" />
              </button>
            </div>

            <div className="sz-modal-body">
              <div className="sz-inspect-bar">
                {legalReportT('legalReport.components.ReportListView.81')}{inspectedReport.auth_channel_verified_at}
              </div>

              <div className="sz-inspect-list">
                {inspectedReport.skill_executions.map(exec => (
                  <div key={exec.skill_id} className="sz-inspect-item">
                    <div className="sz-inspect-item-info">
                      <div className="sz-inspect-item-head">
                        <span style={{ fontWeight: 500 }}>{exec.system_name}</span>
                        <span
                          className="tabular-num sz-text-muted sz-truncate"
                          style={{ fontSize: 12 }}
                        >
                          {exec.intercept_api}
                        </span>
                      </div>
                      {exec.error_msg && (
                        <div className="sz-text-danger" style={{ fontSize: 12 }}>
                          {legalReportT('legalReport.components.ReportListView.82')}{exec.error_msg}
                        </div>
                      )}
                    </div>
                    <div className="sz-inspect-item-right">
                      <span className="tabular-num sz-text-muted" style={{ fontSize: 12 }}>
                        {exec.duration_ms > 0
                          ? legalReportT('legalReport.components.ReportListView.83', { p0: (exec.duration_ms / 1000).toFixed(1) })
                          : legalReportT('legalReport.components.ReportListView.84')}
                      </span>
                      {exec.status === 'SUCCESS' && (
                        <span className="sz-status-inline sz-text-success">
                          <CheckCircle2 className="sz-icon-14" />
                          {legalReportT('legalReport.components.ReportListView.85')}</span>
                      )}
                      {exec.status === 'RUNNING' && (
                        <span className="sz-status-inline sz-text-brand">
                          <RefreshCw className="sz-icon-14 sz-spin" />
                          {legalReportT('legalReport.components.ReportListView.86')}</span>
                      )}
                      {exec.status === 'WAITING_LOGIN' && (
                        <span className="sz-status-inline sz-text-warning">
                          <AlertCircle className="sz-icon-14" />
                          {legalReportT('legalReport.components.ReportListView.87')}</span>
                      )}
                      {exec.status === 'PENDING' && (
                        <span className="sz-text-muted">{legalReportT('legalReport.components.ReportListView.88')}</span>
                      )}
                      {exec.status === 'FAILED' && (
                        <span className="sz-status-inline sz-text-danger">
                          <AlertCircle className="sz-icon-14" />
                          {legalReportT('legalReport.components.ReportListView.89')}</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="sz-modal-footer">
              {(inspectedReport.status === 'FAILED' ||
                inspectedReport.status === 'PARTIAL_SUCCESS') && (
                <button
                  type="button"
                  onClick={() => {
                    onRetryReport(inspectedReport.report_id)
                    setInspectReportId(null)
                  }}
                  className="sz-btn sz-btn-primary"
                >
                  {legalReportT('legalReport.components.ReportListView.90')}</button>
              )}
              <button
                type="button"
                onClick={() =>{  setInspectReportId(null) }}
                className="sz-btn sz-btn-secondary"
              >
                {legalReportT('legalReport.components.ReportListView.91')}</button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Report Confirmation Modal */}
      {deleteTarget && (
        <div
          className="sz-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-modal-title"
        >
          <div className="sz-modal sz-modal--sm">
            <div className="sz-modal-header">
              <h3 id="delete-modal-title" className="sz-modal-title">
                {legalReportT('legalReport.components.ReportListView.92')}</h3>
              <button
                type="button"
                onClick={() =>{  setDeleteTarget(null) }}
                className="sz-btn-icon"
                aria-label={legalReportT('legalReport.components.ReportListView.93')}
              >
                <X className="sz-icon-16" />
              </button>
            </div>

            <div className="sz-modal-body sz-text-secondary" style={{ lineHeight: 1.65 }}>
              <div>
                {legalReportT('legalReport.components.ReportListView.94')}<span className="sz-text-primary" style={{ fontWeight: 500 }}>
                  {deleteTarget.title}
                </span>
                {legalReportT('legalReport.components.ReportListView.95')}</div>
            </div>

            <div className="sz-modal-footer">
              <button
                type="button"
                onClick={() =>{  setDeleteTarget(null) }}
                className="sz-btn sz-btn-secondary"
              >
                {legalReportT('legalReport.components.ReportListView.96')}</button>
              <button
                type="button"
                onClick={() => {
                  onDeleteReport(deleteTarget.report_id)
                  setDeleteTarget(null)
                }}
                className="sz-btn sz-btn-danger"
              >
                {legalReportT('legalReport.components.ReportListView.97')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
