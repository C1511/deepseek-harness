import { t as legalReportT } from '../locales/index.ts'
import React from 'react'
import { ArrowRight, CheckCircle2, Clock, Eye, RotateCcw } from 'lucide-react'
import type { DailyReportTask } from '../types/report.ts'

interface WorkspaceViewProps {
  reports: DailyReportTask[]
  onOpenDetail: (reportId: string) => void
  onGoToReports: () => void
  onResetDemo: () => void
}

export const WorkspaceView: React.FC<WorkspaceViewProps> = ({
  reports,
  onOpenDetail,
  onGoToReports,
  onResetDemo,
}) => {
  const unreadCompletedReports = reports.filter(
    r => !r.is_archived && !r.is_viewed && r.status === 'COMPLETED',
  )
  const displayReports =
    unreadCompletedReports.length > 0
      ? unreadCompletedReports
      : reports
        .filter(r => !r.is_archived && r.status === 'COMPLETED')
        .slice(0, 2)

  const unreadCount = unreadCompletedReports.length
  const partialCount = reports.filter(
    r => !r.is_archived && r.status === 'PARTIAL_SUCCESS',
  ).length
  const archivedCount = reports.filter(r => Boolean(r.is_archived)).length

  return (
    <div className="sz-page">
      {/* Top Header Bar */}
      <header className="sz-header">
        <h1 className="sz-page-title">{legalReportT('legalReport.components.WorkspaceView.1')}</h1>
        <button
          type="button"
          onClick={onResetDemo}
          className="sz-btn sz-btn-secondary sz-btn-sm"
          title={legalReportT('legalReport.components.WorkspaceView.2')}
        >
          <RotateCcw className="sz-icon-14" />
          <span>{legalReportT('legalReport.components.WorkspaceView.3')}</span>
        </button>
      </header>

      {/* Main Content */}
      <main className="sz-main">
        {/* Compact Horizontal Overview Strip */}
        <div className="sz-overview-strip">
          <div className="sz-overview-cell">
            <div className="sz-overview-label">{legalReportT('legalReport.components.WorkspaceView.4')}</div>
            <div className="tabular-num sz-overview-value sz-text-primary">
              {unreadCount}
            </div>
          </div>
          <div className="sz-overview-cell">
            <div className="sz-overview-label">{legalReportT('legalReport.components.WorkspaceView.5')}</div>
            <div className="tabular-num sz-overview-value sz-text-warning">
              {partialCount}
            </div>
          </div>
          <div className="sz-overview-cell">
            <div className="sz-overview-label">{legalReportT('legalReport.components.WorkspaceView.6')}</div>
            <div className="tabular-num sz-overview-value sz-text-success">
              {archivedCount}
            </div>
          </div>
        </div>

        {/* Section 1: 待查看的报告 (Only COMPLETED reports) */}
        <section className="sz-card">
          <div className="sz-card-header">
            <h2 className="sz-section-title">{legalReportT('legalReport.components.WorkspaceView.7')}</h2>
            <button
              type="button"
              onClick={onGoToReports}
              className="sz-btn-link"
            >
              <span>{legalReportT('legalReport.components.WorkspaceView.8')}</span>
              <ArrowRight className="sz-icon-14" />
            </button>
          </div>

          {displayReports.length === 0 ? (
            <div className="sz-empty-panel">{legalReportT('legalReport.components.WorkspaceView.9')}</div>
          ) : (
            <div className="sz-list-divide">
              {displayReports.map((report) => {
                const totalSkills = report.skill_executions.length
                const successSkills = report.skill_executions.filter(
                  s => s.status === 'SUCCESS',
                ).length

                return (
                  <div key={report.report_id} className="sz-report-row">
                    <div className="sz-report-row-main">
                      <div className="sz-report-row-title-line">
                        <button
                          type="button"
                          onClick={() =>{  onOpenDetail(report.report_id) }}
                          className="sz-report-row-title sz-truncate"
                        >
                          {report.title}
                        </button>
                        {!report.is_viewed && (
                          <span className="sz-badge sz-badge--blue">{legalReportT('legalReport.components.WorkspaceView.10')}</span>
                        )}
                      </div>
                      <div className="sz-report-row-meta">
                        <span>
                          {legalReportT('legalReport.components.WorkspaceView.11')}<span className="tabular-num sz-text-secondary">
                            {report.stat_date}
                          </span>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {legalReportT('legalReport.components.WorkspaceView.12')}<span className="tabular-num sz-text-secondary">
                            {successSkills} / {totalSkills} {legalReportT('legalReport.components.WorkspaceView.13')}</span>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {legalReportT('legalReport.components.WorkspaceView.14')}<span className="tabular-num sz-text-secondary">
                            {report.created_at}
                          </span>
                        </span>
                      </div>
                    </div>

                    <div className="sz-report-row-right">
                      <span className="sz-status-inline sz-text-success">
                        <CheckCircle2 className="sz-icon-14" />
                        {legalReportT('legalReport.components.WorkspaceView.15')}</span>

                      <button
                        type="button"
                        onClick={() =>{  onOpenDetail(report.report_id) }}
                        className="sz-btn sz-btn-soft-blue"
                      >
                        <Eye className="sz-icon-14" />
                        <span>{legalReportT('legalReport.components.WorkspaceView.16')}</span>
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </section>

        {/* Section 2: 待处理的任务（待上线） */}
        <section className="sz-card">
          <div className="sz-card-header" style={{ justifyContent: 'flex-start', gap: 10 }}>
            <h2 className="sz-section-title">{legalReportT('legalReport.components.WorkspaceView.17')}</h2>
            <span className="sz-badge sz-badge--neutral">
              <Clock className="sz-icon-12" />
              {legalReportT('legalReport.components.WorkspaceView.18')}</span>
          </div>

          <div className="sz-empty-panel">
            <Clock className="sz-icon-24" style={{ color: '#C9CDD4' }} />
            <div>{legalReportT('legalReport.components.WorkspaceView.19')}</div>
          </div>
        </section>
      </main>
    </div>
  )
}
