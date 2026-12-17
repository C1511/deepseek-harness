/** Capture static evidence without inserting untrusted markup into the workbench. */
import { t as legalReportT } from '../locales/index.ts'
import type { EvidenceItem, EvidenceMetric, MetricBBox, SnapshotTableRow } from '../types/report.ts'
import { legalPost } from './legalApi.ts'

/** Exact pixel bounding boxes aligned with SystemSnapshotCanvas (1440x900) */
export const KPI_BBOXES: [MetricBBox, MetricBBox, MetricBBox, MetricBBox] = [
  { x: 262, y: 204, w: 132, h: 40 },
  { x: 559, y: 204, w: 132, h: 40 },
  { x: 856, y: 204, w: 132, h: 40 },
  { x: 1153, y: 204, w: 132, h: 40 },
]

/** Default fixed-size legacy query page. */
export const DEFAULT_LEGACY_STATIC_HTML_TEMPLATE = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>{{system_name}}</title>
<style>
*{box-sizing:border-box}body{margin:0;width:1440px;height:900px;background:#edf3f9;color:#16385e;font:18px "Microsoft YaHei",sans-serif}
header{padding:20px 42px;background:linear-gradient(105deg,#123c7b,#216bb7);color:white;font:bold 30px serif;border-bottom:4px solid #dfb865}
aside{float:right;font:16px sans-serif;padding:6px 12px;border:1px solid #bbd8ff}
nav,section,footer{padding:12px 42px}nav{background:white;border-bottom:1px solid #9ab8d6}
section{display:flex;justify-content:space-between}
main{margin:8px 42px 24px;display:grid;grid-template-columns:repeat(4,1fr);gap:16px}
article{border:1px solid #93b7da;background:white;padding:16px 24px}
strong{display:block;font:bold 32px/44px Arial;color:#094e97;width:fit-content}
table{border-collapse:collapse;margin:0 42px;width:1356px;background:white;table-layout:fixed}
td,th{border:1px solid #a4bed7;padding:12px;text-align:center}
th{background:#d9eafa}tbody tr:nth-child(even){background:#f6faff}tfoot{background:#fff4d9;font-weight:bold}
footer{font-size:15px}
</style></head><body>
<header><aside>{{mode}}</aside>{{system_name}}</header>
<nav>{{menu_path}}</nav>
<section><span>{{page_label}}</span><span>${legalReportT('bridge.date')} {{stat_date}}</span></section>
<main>{{kpi_cards_html}}</main>
<table><thead><tr>{{table_headers_html}}</tr></thead><tbody>{{table_rows_html}}</tbody><tfoot>{{table_total_html}}</tfoot></table>
<footer>${legalReportT('bridge.captured')} {{captured_at}}　{{target_url}}</footer></body></html>`

/** Pre-configured static HTML template for legacy property ledger IE/UKey systems. */
export const LEGACY_PROPERTY_STATIC_HTML_TEMPLATE = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>{{system_name}}</title>
<style>
*{box-sizing:border-box}body{margin:0;width:1440px;height:900px;background:#f2f4f8;color:#1b2c42;font:17px "SimSun","Microsoft YaHei",serif}
header{padding:18px 40px;background:#1d3b66;color:#fff;border-bottom:4px solid #c99738;display:flex;justify-content:space-between;align-items:center}
header h1{margin:0;font-size:26px;letter-spacing:1px}
aside{font:14px "Microsoft YaHei",sans-serif;background:rgba(255,255,255,.14);border:1px solid #9dc0eb;padding:6px 14px}
nav{padding:10px 40px;background:#e4ecf7;border-bottom:1px solid #a9bfd8;font:14px "Microsoft YaHei",sans-serif;display:flex;justify-content:space-between}
main{margin:18px 40px;display:grid;grid-template-columns:repeat(3,1fr);gap:18px}
article{background:#fff;border:1px solid #9db4ce;border-top:3px solid #1d3b66;padding:16px 22px;font-family:"Microsoft YaHei",sans-serif}
strong{display:block;margin-top:8px;font:bold 34px/42px Arial,sans-serif;color:#124584;width:fit-content}
table{border-collapse:collapse;margin:8px 40px 0;width:1360px;background:#fff;font-family:"Microsoft YaHei",sans-serif;font-size:15px}
th,td{border:1px solid #9eb3ca;padding:11px 12px;text-align:center}
th{background:#d4e3f4;color:#143154}tbody tr:nth-child(even){background:#f7faff}tfoot{background:#fef5dc;font-weight:bold}
footer{padding:14px 40px;font:13px "Microsoft YaHei",sans-serif;color:#4a607a;display:flex;justify-content:space-between}
</style></head><body>
<header><h1>{{system_name}} · 涉案财物闭环统计台账</h1><aside>{{mode}}</aside></header>
<nav><span>路径：{{menu_path}} / {{page_label}}</span><span>${legalReportT('bridge.date')}：{{stat_date}}</span></nav>
<main>{{kpi_cards_html}}</main>
<table><thead><tr>{{table_headers_html}}</tr></thead><tbody>{{table_rows_html}}</tbody><tfoot>{{table_total_html}}</tfoot></table>
<footer><span>${legalReportT('bridge.captured')}：{{captured_at}}</span><span>源系统地址：{{target_url}}</span></footer></body></html>`

/** Pre-configured static HTML template for legacy DWR case-supervision IE/UKey systems. */
export const LEGACY_CASE_DWR_STATIC_HTML_TEMPLATE = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>{{system_name}}</title>
<style>
*{box-sizing:border-box}body{margin:0;width:1440px;height:900px;background:#eef2f6;color:#1c2d40;font:17px "Microsoft YaHei",sans-serif}
header{padding:18px 42px;background:linear-gradient(90deg,#0f356c,#1e5ca8);color:#fff;border-bottom:4px solid #d9483b;display:flex;justify-content:space-between;align-items:center}
header h1{margin:0;font:bold 27px "SimHei","Microsoft YaHei",sans-serif}
aside{font-size:14px;padding:5px 12px;border:1px solid #b9d7ff;background:rgba(0,0,0,.18)}
nav{padding:10px 42px;background:#fff;border-bottom:1px solid #b5c6da;font-size:14px;display:flex;justify-content:space-between}
main{margin:16px 42px 20px;display:grid;grid-template-columns:repeat(3,1fr);gap:18px}
article{border:1px solid #9ab4d0;background:#fff;padding:15px 22px}
strong{display:block;margin-top:6px;font:bold 32px/42px Arial,sans-serif;color:#b22222;width:fit-content}
table{border-collapse:collapse;margin:0 42px;width:1356px;background:#fff;font-size:15px}
th,td{border:1px solid #9eb4cc;padding:11px;text-align:center}
th{background:#d7e7f9;color:#11325a}tbody tr:nth-child(even){background:#f5f9fe}tfoot{background:#fff3d6;font-weight:bold}
footer{padding:14px 42px;font-size:13px;color:#4f647c;display:flex;justify-content:space-between}
</style></head><body>
<header><h1>{{system_name}} · 全量案件服务监管统计表</h1><aside>{{mode}}</aside></header>
<nav><span>{{menu_path}} · {{page_label}}</span><span>${legalReportT('bridge.date')}：{{stat_date}}</span></nav>
<main>{{kpi_cards_html}}</main>
<table><thead><tr>{{table_headers_html}}</tr></thead><tbody>{{table_rows_html}}</tbody><tfoot>{{table_total_html}}</tfoot></table>
<footer><span>${legalReportT('bridge.captured')}：{{captured_at}}</span><span>接口源：{{target_url}}</span></footer></body></html>`

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

type TemplateInput = Pick<EvidenceItem, 'system_name' | 'menu_path' | 'page_label' | 'target_url' | 'captured_at' |
  'metrics' | 'table_columns' | 'table_rows' | 'table_total_row' | 'raw_api_data' | 'collection_mode'> & { stat_date: string }

/** Substitute escaped values in one pass so payloads cannot introduce more tokens.
 * @param template - User-configured static document.
 * @param input - Collected data and query date.
 * @returns Populated HTML.
 */
export function populateStaticHtmlTemplate(template: string, input: TemplateInput): string {
  const cells = (values: string[], tag: 'td' | 'th') => values.map(v => `<${tag}>${escapeHtml(v)}</${tag}>`).join('')
  const row = (r: SnapshotTableRow) => `<tr>${cells([r.unit, r.col1, r.col2, r.col3, r.rate], 'td')}</tr>`
  const fields = new Map<string, string>()
  for (const key of ['system_name', 'menu_path', 'page_label', 'target_url', 'stat_date', 'captured_at'] as const) {
    fields.set(key, escapeHtml(input[key]))
  }
  fields.set('mode', legalReportT(input.collection_mode === 'DEMO' ? 'bridge.demo' : input.collection_mode === 'MANUAL' ? 'bridge.manual' : 'bridge.badge'))
  fields.set('raw_json', escapeHtml(JSON.stringify(input.raw_api_data)))
  fields.set('kpi_cards_html', input.metrics.map((m) => {
    const value = escapeHtml(m.extracted_value)
    fields.set(`metric:${m.metric_key}`, value)
    return `<article>${escapeHtml(m.label)}<strong data-metric-key="${escapeHtml(m.metric_key)}">${value}</strong></article>`
  }).join(''))
  fields.set('table_headers_html', cells([legalReportT('bridge.unit'), ...input.table_columns], 'th'))
  fields.set('table_rows_html', input.table_rows.map(row).join(''))
  fields.set('table_total_html', row(input.table_total_row))
  return template.replace(/\{\{([^{}]+)\}\}/g, (token, key: string) => fields.get(key) ?? token)
}

interface Snapshot {
  dataUrl: string
  bboxes: Record<string, MetricBBox>
}

/** Draw the offline SVG on the same coordinate system as metric overlays.
 * @param html - Populated document.
 * @param metrics - Values drawn into KPI slots.
 * @returns Self-contained image and bounding boxes.
 */
export function offlineSnapshot(html: string, metrics: EvidenceMetric[]): Snapshot {
  const template = document.createElement('template')
  template.innerHTML = html
  const root = template.content
  const bboxes: Record<string, MetricBBox> = {}
  const text = (x: number, y: number, value: string, size = 20, fill = '#16385e') =>
    `<text x="${x}" y="${y}" fill="${fill}" font-size="${size}">${escapeHtml(value)}</text>`
  const read = (selector: string) => root.querySelector(selector)?.textContent.trim() ?? ''
  const start = 300 + Math.max(0, Math.ceil(metrics.length / 4) - 1) * 108
  const rows = Array.from(root.querySelectorAll<HTMLTableRowElement>('table tr'))
  const visible = rows.slice(0, Math.max(0, Math.floor((866 - start) / 44)))
  const last = rows[rows.length - 1]
  if (last && visible.length && rows.length > visible.length) visible[visible.length - 1] = last
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="900" font-family="Microsoft YaHei,sans-serif">
  <rect width="1440" height="900" fill="#edf3fa"/><rect width="1440" height="80" fill="#174c89"/>
  ${text(44, 51, read('title') || read('header'), 30, 'white')}${text(1050, 48, read('aside'), 18, 'white')}
  ${text(44, 126, read('nav'))}${text(815, 126, read('section'))}
  ${metrics.map((m, i) => {
    const slot = KPI_BBOXES[i % 4] ?? KPI_BBOXES[0]
    const y = slot.y + Math.floor(i / 4) * 108
    bboxes[m.metric_key] = { ...slot, y }
    return `<rect x="${slot.x - 18}" y="${y - 44}" width="281" height="100" fill="white" stroke="#a4bed7"/>${text(slot.x, y - 12, m.label)}${text(slot.x, y + 32, m.extracted_value, 32)}`
  }).join('')}
  ${visible.map((r, i) => `<rect x="44" y="${start + i * 44}" width="1352" height="44" fill="${i === 0 ? '#d1e4fa' : i % 2 ? 'white' : '#f6faff'}"/>${Array.from(r.cells, (cell, j) => text(66 + j * 264, start + i * 44 + 30, cell.textContent)).join('')}`).join('')}
  ${text(44, 884, read('footer'), 16)}</svg>`
  return { dataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, bboxes }
}

/** Prefer actual DOM measurements and fall back to a deterministic local image.
 * @param populatedHtml - Static evidence document.
 * @param fallbackMetrics - Required traceable values.
 * @param signal - Collection lifetime.
 * @returns PNG or SVG with matching coordinates.
 */
export async function renderStaticHtmlToScreenshot(
  populatedHtml: string, fallbackMetrics: EvidenceMetric[], signal?: AbortSignal,
): Promise<Snapshot> {
  try {
    const result = await legalPost<Snapshot & { ok: boolean }>('render-static-screenshot',
      { html: populatedHtml, width: 1440, height: 900 }, signal)
    if (result.ok && result.dataUrl.startsWith('data:image/png;base64,') && fallbackMetrics.every((m) => {
      const box = result.bboxes[m.metric_key]
      return box && box.w > 0 && box.h > 0 && box.x >= 0 && box.y >= 0 && box.x + box.w <= 1440 && box.y + box.h <= 900
    })) return result
  } catch (error) {
    if (signal?.aborted) throw error
  }
  const snapshot = offlineSnapshot(populatedHtml, fallbackMetrics)
  if (typeof CanvasRenderingContext2D === 'undefined') return snapshot
  const canvas = document.createElement('canvas')
  canvas.width = 1440
  canvas.height = 900
  const context = canvas.getContext('2d')
  if (context) {
    const image = new Image()
    image.src = snapshot.dataUrl
    try {
      await image.decode()
      context.drawImage(image, 0, 0)
      snapshot.dataUrl = canvas.toDataURL('image/png')
    } catch (error) {
      if (signal?.aborted) throw error
      // The SVG remains downloadable when rasterization is disabled.
    }
  }
  return snapshot
}
