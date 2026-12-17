import { t as legalReportT } from '../locales/index.ts'
import React, { useEffect, useRef, useState } from 'react'
import type { EvidenceItem, EvidenceMetric } from '../types/report.ts'

import { KPI_BBOXES } from '../utils/staticHtmlScreenshot.ts'

interface SystemSnapshotCanvasProps {
  structured?: boolean
  evidence: EvidenceItem
  activeMetricKey: string | null
  zoom: number // e.g., 1 = fit-to-container, >1 = zoomed in, <1 = zoomed out
  onSelectMetric?: (metric: EvidenceMetric) => void
  fullscreenMode?: boolean
}

const VIRTUAL_W = 1440
const VIRTUAL_H = 900
const FRAME_BUFFER_PX = 4

function resolveContainerPadding(el: HTMLElement, fullscreenMode: boolean): { padX: number; padY: number } {
  const minPad = fullscreenMode ? 48 : 32
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
    return { padX: minPad, padY: minPad }
  }
  const style = window.getComputedStyle(el)
  const padX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0) + FRAME_BUFFER_PX
  const padY = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0) + FRAME_BUFFER_PX
  return {
    padX: Math.max(minPad, Math.ceil(padX)),
    padY: Math.max(minPad, Math.ceil(padY)),
  }
}

const SystemSnapshotCanvasInner: React.FC<SystemSnapshotCanvasProps> = ({
  evidence: source,
  structured = false,
  activeMetricKey,
  zoom,
  onSelectMetric,
  fullscreenMode = false,
}) => {
  const evidence = React.useMemo(() => structured && source.screenshot_data_url ? {
    ...source, screenshot_data_url: undefined,
    metrics: source.metrics.map((m, i) => ({ ...m, kpiIndex: i, bbox: KPI_BBOXES[i] ?? m.bbox })),
  } : source, [source, structured])
  const containerRef = useRef<HTMLDivElement>(null)
  const [fitScale, setFitScale] = useState(0.5)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const updateScale = () => {
      // Use border-box dimensions so scrollbars inside .sz-snap-scroll cannot feed back into fitScale.
      const boxW = el.offsetWidth || el.clientWidth
      const boxH = el.offsetHeight || el.clientHeight
      if (boxW <= 0 || boxH <= 0) return
      const { padX, padY } = resolveContainerPadding(el, fullscreenMode)
      const availW = Math.max(200, boxW - padX)
      const availH = Math.max(160, boxH - padY)
      const scaleW = availW / VIRTUAL_W
      const scaleH = availH / VIRTUAL_H
      const nextScale = Math.min(scaleW, scaleH, 1)
      setFitScale(prev => (Math.abs(prev - nextScale) < 1e-4 ? prev : nextScale))
    }

    updateScale()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(updateScale)
    try {
      observer.observe(el, { box: 'border-box' })
    } catch {
      observer.observe(el)
    }
    return () => { observer.disconnect() }
  }, [fullscreenMode])

  const effectiveScale = fullscreenMode ? zoom : Math.max(0.25, fitScale * zoom)
  const scaledW = Math.floor(VIRTUAL_W * effectiveScale)
  const scaledH = Math.floor(VIRTUAL_H * effectiveScale)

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
    if (typeof container.scrollTo !== 'function') return
    container.scrollTo({
      left: Math.max(0, targetX),
      top: Math.max(0, targetY),
      behavior: 'smooth',
    })
  }, [activeMetric, effectiveScale, zoom, fullscreenMode])

  const statDate = evidence.raw_api_data.stat_date ??
    evidence.target_url.match(/date=(\d{4}-\d{2}-\d{2})/)?.[1] ??
    evidence.captured_at.slice(0, 10)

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
          {evidence.screenshot_data_url ? (
            <img width={1440} height={900} className="sz-evidence-image" src={evidence.screenshot_data_url} alt={evidence.system_name} />
          ) : (
            <>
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
              {evidence.metrics.map((metric) => {
                const idx = metric.kpiIndex
                if (idx === undefined || idx >= KPI_BBOXES.length) return null
                const left = 244 + idx * 297
                const isSelected = metric.metric_key === activeMetricKey
                const kpiClasses = [
                  'sz-snap-kpi',
                  'sz-snap-kpi--clickable',
                  isSelected ? 'sz-snap-kpi--active' : '',
                ]
                  .filter(Boolean)
                  .join(' ')
                return (
                  <div
                    key={idx}
                    onClick={() => onSelectMetric?.(metric)}
                    className={kpiClasses}
                    style={{ left: `${left}px` }}
                  >
                    <div className="sz-snap-kpi-label">{metric.label}</div>
                    <div className="sz-snap-kpi-val-row">
                      <span className="sz-snap-kpi-val tabular-num">
                        {metric.extracted_value}
                      </span>
                      {metric.unit && (
                        <span className="sz-snap-kpi-unit">{metric.unit}</span>
                      )}
                    </div>
                    <div className="sz-snap-kpi-mom tabular-num">
                      {legalReportT('legalReport.components.SystemSnapshotCanvas.18')}{metric.mom_change}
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
                        {evidence.table_total_row.status}</td>
                    </tr>
                  </tbody>
                </table>
              </div>

            </>
          )}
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

/** Scale the image and trace controls together in the captured coordinate system. */
export const SystemSnapshotCanvas = React.memo(SystemSnapshotCanvasInner)
