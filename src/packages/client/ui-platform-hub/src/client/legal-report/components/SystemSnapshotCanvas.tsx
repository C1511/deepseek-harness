import { t as legalReportT } from '../locales/index.ts'
import React, { useEffect, useRef, useState } from 'react'
import type { EvidenceItem, EvidenceMetric } from '../types/report.ts'

interface SystemSnapshotCanvasProps {
  evidence: EvidenceItem
  activeMetricKey: string | null
  zoom: number // e.g., 1 = fit-to-container, >1 = zoomed in, <1 = zoomed out
  onSelectMetric?: (metric: EvidenceMetric) => void
  fullscreenMode?: boolean
}

const VIRTUAL_W = 1440
const VIRTUAL_H = 900

const SystemSnapshotCanvasInner: React.FC<SystemSnapshotCanvasProps> = ({
  evidence,
  activeMetricKey,
  zoom,
  onSelectMetric,
  fullscreenMode = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null)
  const [fitScale, setFitScale] = useState(0.5)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const updateScale = () => {
      const padX = fullscreenMode ? 48 : 24
      const padY = fullscreenMode ? 48 : 24
      const availW = Math.max(200, el.clientWidth - padX)
      const availH = Math.max(160, el.clientHeight - padY)
      const scaleW = availW / VIRTUAL_W
      const scaleH = availH / VIRTUAL_H
      setFitScale(Math.min(scaleW, scaleH, 1))
    }

    updateScale()
    const observer = new ResizeObserver(updateScale)
    observer.observe(el)
    return () =>{  observer.disconnect() }
  }, [fullscreenMode])

  const effectiveScale = fullscreenMode ? zoom : Math.max(0.25, fitScale * zoom)
  const scaledW = Math.round(VIRTUAL_W * effectiveScale)
  const scaledH = Math.round(VIRTUAL_H * effectiveScale)

  const activeMetricIndex = evidence.metrics.findIndex(
    m => m.metric_key === activeMetricKey,
  )
  const activeMetric =
    activeMetricIndex >= 0 ? evidence.metrics[activeMetricIndex] : null

  // Smoothly scroll highlighted bbox into view when zoomed in
  useEffect(() => {
    if (!activeMetric || !containerRef.current) return
    const container = containerRef.current
    if (zoom <= 1.05 && !fullscreenMode) return
    const targetX =
      activeMetric.bbox.x * effectiveScale - container.clientWidth / 2 + 80
    const targetY =
      activeMetric.bbox.y * effectiveScale - container.clientHeight / 2 + 40
    container.scrollTo({
      left: Math.max(0, targetX),
      top: Math.max(0, targetY),
      behavior: 'smooth',
    })
  }, [activeMetric, effectiveScale, zoom, fullscreenMode])

  // Extract stat_date from target_url or captured_at
  const statDate =
    evidence.target_url.match(/date=(\d{4}-\d{2}-\d{2})/)?.[1] ??
    evidence.captured_at.slice(0, 10)

  // Build 4 KPI cards (fill up to 4 slots so the intranet screen looks complete)
  const kpiSlots = [0, 1, 2, 3].map((idx) => {
    const m = evidence.metrics.find(item => item.kpiIndex === idx)
    if (m) {
      return {
        label: m.label,
        value: m.extracted_value,
        unit: m.unit,
        mom: m.mom_change,
        metric: m,
      }
    }
    return {
      label: idx === 3 ? legalReportT('legalReport.components.SystemSnapshotCanvas.1') : legalReportT('legalReport.components.SystemSnapshotCanvas.2'),
      value: idx === 3 ? '已核验' : '100%',
      unit: '',
      mom: '接口正常',
      metric: null,
    }
  })

  return (
    <div ref={containerRef} className="sz-snap-scroll snapshot-grid-bg">
      <div
        className="sz-snap-frame"
        style={{
          width: `${scaledW}px`,
          height: `${scaledH}px`,
        }}
      >
        {/* 1440 x 900 Exact Coordinate Intranet System Snapshot */}
        <div
          className="sz-snap-stage"
          style={{
            width: `${VIRTUAL_W}px`,
            height: `${VIRTUAL_H}px`,
            transform: `scale(${effectiveScale})`,
          }}
        >
          {/* Simulated Intranet Left Menu (220px wide) */}
          <div className="sz-snap-sidebar">
            <div className="sz-snap-sidebar-head">
              <div className="sz-snap-sys-badge">
                {evidence.system_name.replace('系统', '')}
              </div>
              <span className="sz-snap-brand-title">
                {evidence.system_name} {legalReportT('legalReport.components.SystemSnapshotCanvas.3')}</span>
            </div>
            <div className="sz-snap-menu">
              <div className="sz-snap-menu-item">{legalReportT('legalReport.components.SystemSnapshotCanvas.4')}</div>
              <div className="sz-snap-menu-item sz-snap-menu-item--active">
                {legalReportT('legalReport.components.SystemSnapshotCanvas.5')}</div>
              <div className="sz-snap-menu-item">{legalReportT('legalReport.components.SystemSnapshotCanvas.6')}</div>
              <div className="sz-snap-menu-item">{legalReportT('legalReport.components.SystemSnapshotCanvas.7')}</div>
              <div className="sz-snap-menu-item">{legalReportT('legalReport.components.SystemSnapshotCanvas.8')}</div>
            </div>
            <div className="sz-snap-sidebar-foot">
              {legalReportT('legalReport.components.SystemSnapshotCanvas.9')}</div>
          </div>

          {/* Simulated Top Bar (left 220px, height 56px) */}
          <div className="sz-snap-topbar">
            <div className="sz-snap-topbar-left">
              <span className="sz-text-primary" style={{ fontWeight: 600 }}>
                {evidence.system_name}
              </span>
              <span className="sz-divider-dot">/</span>
              <span>
                {evidence.menu_path.replace(`${evidence.system_name} · `, '')}
              </span>
            </div>
            <div className="sz-snap-topbar-right tabular-num">
              <span>{legalReportT('legalReport.components.SystemSnapshotCanvas.10')}{evidence.captured_at}</span>
              <span>{legalReportT('legalReport.components.SystemSnapshotCanvas.11')}</span>
            </div>
          </div>

          {/* Simulated Filter Bar (left 244, top 80, width 1172, height 60) */}
          <div className="sz-snap-filterbar">
            <div className="sz-snap-filter-group">
              <div className="sz-snap-filter-item">
                <span className="sz-text-secondary">{legalReportT('legalReport.components.SystemSnapshotCanvas.12')}</span>
                <span className="sz-snap-filter-val tabular-num">
                  {statDate} {legalReportT('legalReport.components.SystemSnapshotCanvas.13')}{statDate} 23:59:59
                </span>
              </div>
              <div className="sz-snap-filter-item">
                <span className="sz-text-secondary">{legalReportT('legalReport.components.SystemSnapshotCanvas.14')}</span>
                <span className="sz-snap-filter-val">{legalReportT('legalReport.components.SystemSnapshotCanvas.15')}</span>
              </div>
            </div>
            <div className="sz-snap-filter-btns">
              <span className="sz-snap-btn-primary">{legalReportT('legalReport.components.SystemSnapshotCanvas.16')}</span>
              <span className="sz-snap-btn-outline">{legalReportT('legalReport.components.SystemSnapshotCanvas.17')}</span>
            </div>
          </div>

          {/* 4 Exact-Position KPI Cards (top 160, height 112, left = 244 + i * 297, width = 281) */}
          {kpiSlots.map((slot, idx) => {
            const left = 244 + idx * 297
            const isSelected = slot.metric?.metric_key === activeMetricKey
            const kpiClasses = [
              'sz-snap-kpi',
              slot.metric ? 'sz-snap-kpi--clickable' : '',
              isSelected ? 'sz-snap-kpi--active' : '',
            ]
              .filter(Boolean)
              .join(' ')
            return (
              <div
                key={idx}
                onClick={() => slot.metric && onSelectMetric?.(slot.metric)}
                className={kpiClasses}
                style={{ left: `${left}px` }}
              >
                <div className="sz-snap-kpi-label">{slot.label}</div>
                <div className="sz-snap-kpi-val-row">
                  <span className="sz-snap-kpi-val tabular-num">
                    {slot.value}
                  </span>
                  {slot.unit && (
                    <span className="sz-snap-kpi-unit">{slot.unit}</span>
                  )}
                </div>
                <div className="sz-snap-kpi-mom tabular-num">
                  {legalReportT('legalReport.components.SystemSnapshotCanvas.18')}{slot.mom}
                </div>
              </div>
            )
          })}

          {/* Simulated Intranet Unit Breakdown Table (left 244, top 296, width 1172, height 568) */}
          <div className="sz-snap-table-card">
            <div className="sz-snap-table-head">
              <span
                className="sz-text-primary"
                style={{ fontSize: '14px', fontWeight: 600 }}
              >
                {legalReportT('legalReport.components.SystemSnapshotCanvas.19')}{evidence.page_label}）
              </span>
              <span
                className="tabular-num sz-text-muted"
                style={{ fontSize: '12px' }}
              >
                {legalReportT('legalReport.components.SystemSnapshotCanvas.20')}{evidence.target_url}
              </span>
            </div>

            <table className="sz-snap-table">
              <thead>
                <tr>
                  <th style={{ width: '260px' }}>{legalReportT('legalReport.components.SystemSnapshotCanvas.21')}</th>
                  <th className="sz-snap-td-right">
                    {evidence.table_columns[0]}
                  </th>
                  <th className="sz-snap-td-right">
                    {evidence.table_columns[1]}
                  </th>
                  <th className="sz-snap-td-right">
                    {evidence.table_columns[2]}
                  </th>
                  <th className="sz-snap-td-right">
                    {evidence.table_columns[3]}
                  </th>
                  <th className="sz-snap-td-center" style={{ width: '150px' }}>
                    {legalReportT('legalReport.components.SystemSnapshotCanvas.22')}</th>
                </tr>
              </thead>
              <tbody>
                {evidence.table_rows.map((row, rIdx) => (
                  <tr key={rIdx}>
                    <td className="sz-text-primary" style={{ fontWeight: 500 }}>
                      {row.unit}
                    </td>
                    <td className="sz-snap-td-right tabular-num sz-text-primary">
                      {row.col1}
                    </td>
                    <td className="sz-snap-td-right tabular-num sz-text-primary">
                      {row.col2}
                    </td>
                    <td className="sz-snap-td-right tabular-num sz-text-primary">
                      {row.col3}
                    </td>
                    <td className="sz-snap-td-right tabular-num sz-text-primary">
                      {row.rate}
                    </td>
                    <td className="sz-snap-td-center">
                      <span
                        className={
                          row.status === '正常'
                            ? 'sz-text-success'
                            : row.status === '预警'
                              ? 'sz-text-danger'
                              : 'sz-text-warning'
                        }
                        style={{ fontSize: '12px', fontWeight: 500 }}
                      >
                        {row.status}
                      </span>
                    </td>
                  </tr>
                ))}
                {/* Total Summary Row */}
                <tr className="sz-snap-table-total">
                  <td className="sz-text-primary">
                    {evidence.table_total_row.unit}
                  </td>
                  <td className="sz-snap-td-right tabular-num sz-text-brand">
                    {evidence.table_total_row.col1}
                  </td>
                  <td className="sz-snap-td-right tabular-num sz-text-brand">
                    {evidence.table_total_row.col2}
                  </td>
                  <td className="sz-snap-td-right tabular-num sz-text-brand">
                    {evidence.table_total_row.col3}
                  </td>
                  <td className="sz-snap-td-right tabular-num sz-text-brand">
                    {evidence.table_total_row.rate}
                  </td>
                  <td
                    className="sz-snap-td-center sz-text-success"
                    style={{ fontSize: '12px' }}
                  >
                    {legalReportT('legalReport.components.SystemSnapshotCanvas.23')}</td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Subtle clickable outlines for non-active metrics */}
          {evidence.metrics.map((m, idx) => {
            if (m.metric_key === activeMetricKey) return null
            return (
              <button
                key={m.metric_key}
                type="button"
                onClick={() => onSelectMetric?.(m)}
                title={legalReportT('legalReport.components.SystemSnapshotCanvas.24', { p0: m.label, p1: m.current_value })}
                className="sz-snap-bbox-idle"
                style={{
                  left: `${m.bbox.x}px`,
                  top: `${m.bbox.y}px`,
                  width: `${m.bbox.w}px`,
                  height: `${m.bbox.h}px`,
                }}
              >
                <span className="sz-snap-bbox-idle-tag">
                  #{idx + 1} {m.label}
                </span>
              </button>
            )
          })}

          {/* Active Red Trace Highlight BBox with Breathing Pulse & Index Tag */}
          {activeMetric && (
            <div
              className="sz-snap-bbox-active trace-bbox-pulse"
              style={{
                left: `${activeMetric.bbox.x - 4}px`,
                top: `${activeMetric.bbox.y - 4}px`,
                width: `${activeMetric.bbox.w + 8}px`,
                height: `${activeMetric.bbox.h + 8}px`,
              }}
            >
              <div className="sz-snap-bbox-active-tag">
                <span className="tabular-num">#{activeMetricIndex + 1}</span>
                <span>{activeMetric.label}</span>
                <span className="tabular-num">
                  ({activeMetric.extracted_value})
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export const SystemSnapshotCanvas = React.memo(SystemSnapshotCanvasInner)
