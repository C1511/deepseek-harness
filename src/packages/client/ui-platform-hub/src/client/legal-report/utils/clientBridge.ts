/** User-browser requests and parsing of legacy statistical responses. */
import { t as legalReportT } from '../locales/index.ts'
import type { EvidenceItem, EvidenceMetric, SnapshotTableRow, SystemSkillConfig } from '../types/report.ts'
import { checkCancellation, legalPost, legalUrl } from './legalApi.ts'
import { DEFAULT_LEGACY_STATIC_HTML_TEMPLATE, KPI_BBOXES, offlineSnapshot, populateStaticHtmlTemplate, renderStaticHtmlToScreenshot } from './staticHtmlScreenshot.ts'

interface Reply {
  ok: boolean
  bodyText?: string
  errorCode?: string
  errorMessage?: string
  extensionVersion?: string
  extractedRows?: string[][]
}

function message(type: 'PING' | 'EXEC_CLIENT_FETCH', payload?: object, signal?: AbortSignal): Promise<Reply | undefined> {
  const requestId = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
  return new Promise((resolve) => {
    const done = (reply?: Reply) => {
      clearTimeout(timer)
      window.removeEventListener('message', receive)
      signal?.removeEventListener('abort', abort)
      resolve(reply)
    }
    const abort = () => { done() }
    const receive = (event: MessageEvent<{ source: string; requestId: string; payload?: Reply } & Partial<Reply> | null>) => {
      if (event.source !== window || event.origin !== window.location.origin) return
      const data = event.data
      if (data?.source !== 'dsh-legal-bridge-ext' || data.requestId !== requestId) return
      if (data.payload) done(data.payload)
      else if (type === 'PING') done({ ok: true, extensionVersion: data.extensionVersion ?? '' })
    }
    const timer = setTimeout(abort, type === 'PING' ? 250 : 32_000)
    if (signal?.aborted) {
      abort()
      return
    }
    signal?.addEventListener('abort', abort, { once: true })
    window.addEventListener('message', receive)
    window.postMessage({ source: 'dsh-legal-report-ui', type, requestId, payload }, window.location.origin)
  })
}

// AbortSignal.any is unavailable on legacy Chromium builds.
async function timedFetch<T>(timeoutMs: number, signal: AbortSignal | undefined, run: (signal: AbortSignal) => Promise<T>) {
  const controller = new AbortController()
  const abort = () => { controller.abort() }
  const timer = setTimeout(abort, timeoutMs)
  if (signal?.aborted) abort()
  else signal?.addEventListener('abort', abort, { once: true })
  try {
    return await run(controller.signal)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}

async function hostStatus(signal?: AbortSignal) {
  try {
    return await timedFetch(2500, signal, async (timeout) => {
      const response = await window.fetch(legalUrl('client-bridge?mode=status'), { cache: 'no-store', signal: timeout })
      if (response.ok) return await response.json() as { connected: boolean; extensionVersion: string | null; chromiumAvailable: boolean }
    })
  } catch (error) {
    if (signal?.aborted) throw error
    // A standalone client can still reach its local service directly.
  }
}

/** Check the current tab and Host worker independently.
 * @returns Worker and renderer availability plus portal-relative downloads.
 */
export async function probeClientBridge(): Promise<{
  extensionConnected: boolean
  extensionVersion: string | null
  hostBridgeAvailable: boolean
  chromiumAvailable: boolean
  extensionZipUrl: string
  legacyExtensionZipUrl: string
  installGuidePdfUrl: string
}> {
  const [local, host] = await Promise.all([message('PING'), hostStatus()])
  return {
    extensionConnected: Boolean(local || host?.connected), extensionVersion: local?.extensionVersion ?? host?.extensionVersion ?? null,
    hostBridgeAvailable: Boolean(host?.connected), chromiumAvailable: Boolean(host?.chromiumAvailable),
    extensionZipUrl: legalUrl('extension.zip?manifest=v3'), legacyExtensionZipUrl: legalUrl('extension.zip?manifest=v2'),
    installGuidePdfUrl: legalUrl('extension-install-guide.pdf'),
  }
}

function dated(value: string, date: string) {
  return value.replace(/\{(?:date|startDate|endDate)\}/g, date)
}

/** Validate a rule's optional HTTP header object.
 * @param text - JSON object with string values.
 * @returns Headers accepted by both browser paths.
 */
export function requestHeaders(text?: string): Record<string, string> {
  const headers: unknown = JSON.parse(text?.trim() || '{}')
  if (!headers || typeof headers !== 'object' || Array.isArray(headers) ||
    Object.values(headers).some(v => typeof v !== 'string')) throw new Error(legalReportT('bridge.ruleError'))
  return headers as Record<string, string>
}

/** Execute in the user's browser, never replaying a dispatched POST on another transport.
 * @param skill - User's endpoint and tab settings.
 * @param statDate - Report date.
 * @param signal - Collection lifetime.
 * @returns Raw response or an actionable failure.
 */
export async function executeClientSideFetch(skill: SystemSkillConfig, statDate: string, signal?: AbortSignal): Promise<Reply> {
  const url = dated(skill.client_request_url || skill.target_url, statDate)
  const headers = requestHeaders(skill.client_request_headers)
  const body = dated(skill.client_request_body ?? '', statDate)
  const tab = skill.client_request_method === 'TAB_MAIN_WORLD' || Boolean(skill.tab_url_pattern)
  const method = skill.client_request_method === 'POST' || (tab && body) ? 'POST' : 'GET'
  const task = { url, method, headers, body, executionMode: tab ? 'TAB_MAIN_WORLD' : 'EXTENSION_FETCH',
    tabUrlPattern: skill.tab_url_pattern, timeoutMs: 30_000 }
  const failure = { ok: false, errorCode: 'REQUEST_FAILED' }
  const missing = { ok: false, errorCode: 'EXTENSION_MISSING' }
  if (!/^https?:\/\//i.test(url)) return failure
  if (await message('PING', undefined, signal)) return await message('EXEC_CLIENT_FETCH', task, signal) ?? failure
  checkCancellation(signal)
  if ((await hostStatus(signal))?.connected) {
    const reply = await legalPost<Reply>('client-bridge', { action: 'dispatch', task }, signal)
    if (reply.errorCode !== 'EXTENSION_NOT_CONNECTED') return reply
  }
  try {
    const { response, bodyText } = await timedFetch(30_000, signal, async (timeout) => {
      const response = await window.fetch(url, {
        method, headers, ...(method === 'POST' ? { body } : {}), credentials: 'include', signal: timeout,
      })
      return { response, bodyText: await response.text() }
    })
    if ([401, 403].includes(response.status) || /\/(?:login|signin|sso)\b/i.test(response.url) ||
      /<input[^>]*type\s*=\s*["']?password/i.test(bodyText)) return { ok: false, errorCode: 'UKEY_AUTH_REQUIRED' }
    return response.ok ? { ok: true, bodyText } : failure
  } catch (error) {
    if (signal?.aborted) throw error
    return missing
  }
}

type Fields = Record<string, string | number>

function scalarFields(value: unknown): Fields {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value).filter(([, v]) => typeof v === 'string' || typeof v === 'number'))
}

function parseData(raw: string) {
  let fields: Fields = {}
  let rows: Fields[] = []
  let columns: string[] = []
  let unitKey = 'unit'
  let parsed: unknown
  try { parsed = JSON.parse(raw) } catch (error) { if (!(error instanceof SyntaxError)) throw error }
  if (parsed && typeof parsed === 'object') {
    const data = ('data' in parsed ? parsed.data : parsed) as Record<string, unknown> | null
    const records = Array.isArray(data) ? data : data?.rows ?? data?.list ?? data?.records
    fields = { ...scalarFields(data), ...scalarFields(data?.metrics), ...scalarFields(data?.summary), ...scalarFields(data?.total) }
    if (Array.isArray(records)) rows = records.map(scalarFields)
    if (Array.isArray(data?.metrics)) {
      for (const item of data.metrics.map(scalarFields)) {
        const key = item.label ?? item.name ?? item.metric_key
        const value = item.value ?? item.current_value
        if (key && value !== undefined) fields[key] = value
      }
    }
    unitKey = Object.keys(rows[0] ?? {}).find(k => /^(unit|unitName|name|department|单位名称|单位|部门|机构|地区)$/i.test(k)) ?? 'unit'
    columns = Object.keys(rows[0] ?? {}).filter(k => k !== unitKey && !/^(status|id|date|序号)$/i.test(k))
  } else {
    // Decode quoted DWR strings without executing callback code, scripts or subresources.
    const decoded = raw.replace(/\\u([\da-f]{4})|\\x([\da-f]{2})/gi, (_m, u: string, x: string) =>
      String.fromCharCode(parseInt(u || x, 16))).replace(/\\(["'\/])/g, '$1').replace(/\\[rnt]/g, ' ')
    const template = document.createElement('template')
    template.innerHTML = decoded
    const table = Array.from(template.content.querySelectorAll('table')).sort((a, b) => b.rows.length - a.rows.length)[0]
    if (table) {
      const matrix = Array.from(table.rows, row => Array.from(row.cells, c => c.textContent.trim()))
      const headers = matrix.shift() ?? []
      const index = Math.max(0, headers.findIndex(v => /单位|部门|地区|机构/.test(v)))
      unitKey = headers[index] || 'unit'
      headers[index] = unitKey
      columns = headers.filter((h, i) => i !== index && h !== '序号')
      rows = matrix.map(cells => Object.fromEntries(headers.map((h, i) => [h, cells[i] ?? ''])))
    } else {
      for (const m of decoded.matchAll(/([^:：=\n,，;；]+?)\s*[:：=]\s*([-+]?\d+(?:,\d{3})*(?:\.\d+)?%?)/g)) {
        if (m[1] && m[2]) fields[m[1].trim()] = m[2]
      }
    }
  }
  const total = rows.find(r => /合计|总计|^total$/i.test(String(r[unitKey])))
  if (total) rows = rows.filter(r => r !== total)
  fields = { ...total, ...fields }
  for (const col of columns) {
    if (fields[col] !== undefined || !rows.length) continue
    const values = rows.map(r => String(r[col]).replace(/,/g, ''))
    if (rows.length === 1 && values[0] !== undefined) fields[col] = values[0]
    else if (!/率|rate|percent/i.test(col) && values.every(v => /^-?\d+(\.\d+)?$/.test(v))) {
      fields[col] = values.reduce((sum, v) => sum + Number(v), 0)
    }
  }
  return { fields, rows, columns, unitKey, total }
}

const aliases = [
  ['total_alarm', 'alarm_total', 'alarmCount', '接报警情', '接警', '接报警情总数', '警情总数', 'jcj'],
  ['admin_accepted', 'admin_cases', 'admin_total', '行政受案', '行政案件', '受理行政案件', 'xzsa'],
  ['criminal_filed', 'criminal_cases', 'criminal_accepted', '刑事受案', '刑事立案', '刑事案件', 'xssa'],
  ['property_batch_in', 'property_batches', 'batchCount', '入库财物批次', '财物入库批次'],
  ['ledger_match_rate', 'property_match_rate', 'matchRate', '账实一致率'],
  ['overdue_disposal_warn', 'property_overdue', 'overdueWarn', '超期未处置预警', '超期预警'],
]
const normalize = (s: string) => s.replace(/[\s_-]|合计|总计|（[^）]*）|\([^)]*\)/g, '').toLowerCase()

/** Normalize one primary table row into the workbench's four data columns.
 * @param cells - Unit name followed by data values.
 * @returns Structured preview row.
 */
export function snapshotRow(cells: string[]): SnapshotTableRow {
  const [unit = '', col1 = '', col2 = '', col3 = '', rate = ''] = cells
  return { unit, col1, col2, col3, rate, status: '待复核' }
}

/** Build traceable evidence from a local or pasted interface response.
 * @param rawText - JSON, table, DWR callback or key-value text.
 * @param skill - Metric labels and template.
 * @param statDate - Report date.
 * @param mode - Acquisition method shown to auditors.
 * @param signal - Collection lifetime.
 * @returns Populated document, screenshot, rows and measured metrics.
 */
export async function parseClientPayloadToEvidence(rawText: string, skill: SystemSkillConfig, statDate: string,
  mode: 'LIVE' | 'MANUAL' | 'DEMO' = 'LIVE', signal?: AbortSignal): Promise<EvidenceItem> {
  const { fields, rows, columns, unitKey, total } = parseData(rawText)
  const metrics: EvidenceMetric[] = []
  const keys = Object.keys(fields)
  for (const [i, label] of skill.metrics.entries()) {
    const group = aliases.find(a => a.some(k => normalize(k) === normalize(label)))
    const key = keys.find(k => normalize(k) === normalize(label)) ??
      keys.find(k => group?.some(alias => normalize(alias) === normalize(k)))
    if (!key) continue
    const value = String(fields[key]).trim()
    if (!/^[-+]?\d+(?:,\d{3})*(?:\.\d+)?\s*[%％起件人次条批宗卷个]*$/.test(value)) continue
    const metricKey = group?.[0] ?? (/^[a-z][\w-]*$/i.test(key) ? key : `metric_${i + 1}`)
    if (metrics.some(m => m.metric_key === metricKey)) continue
    metrics.push({
      metric_key: metricKey, label, unit: '', extracted_value: value, current_value: value,
      yesterday_value: '—', mom_change: '—', is_manually_edited: false, kpiIndex: i, bbox: KPI_BBOXES[i] ?? KPI_BBOXES[0],
    })
  }
  if (!metrics.length || metrics.length > 24) throw new Error(legalReportT('bridge.invalid'))
  const headers = columns.length ? columns : metrics.map(m => m.label)
  const row = (r: Fields) => snapshotRow([String(r[unitKey] ?? legalReportT('bridge.total')), ...columns.map(k => String(r[k] ?? ''))])
  const evidence: EvidenceItem = {
    evidence_id: `ev_${statDate.replace(/-/g, '')}_${skill.skill_id}_client`,
    skill_id: skill.skill_id, system_name: skill.system_name, menu_path: skill.menu_path, page_label: skill.menu_path.split('/').pop()?.trim() ?? skill.menu_path,
    target_url: dated(skill.target_url, statDate), captured_at: new Date().toLocaleString('sv-SE'), collection_mode: mode,
    screenshot_size: { width: 1440, height: 900 }, screenshot_source: 'STATIC_HTML',
    raw_api_data: { ...fields, stat_date: statDate, raw: rawText }, metrics,
    missing_metrics: skill.metrics.filter(label => !metrics.some(m => m.label === label)),
    table_columns: [headers[0] ?? '', headers[1] ?? '', headers[2] ?? '', headers[3] ?? ''],
    table_rows: rows.map(row),
    table_total_row: columns.length ? row(total ?? fields) : snapshotRow([legalReportT('bridge.total'), ...metrics.map(m => m.extracted_value)]),
  }
  const template = skill.static_html_template || DEFAULT_LEGACY_STATIC_HTML_TEMPLATE
  const html = populateStaticHtmlTemplate(template, { ...evidence, stat_date: statDate })
  const snapshot = mode === 'DEMO' ? offlineSnapshot(html, metrics) : await renderStaticHtmlToScreenshot(html, metrics, signal)
  evidence.populated_static_html = html
  evidence.screenshot_data_url = snapshot.dataUrl
  for (const m of metrics) {
    const box = snapshot.bboxes[m.metric_key]
    if (!box) throw new Error(legalReportT('bridge.invalid'))
    m.bbox = box
  }
  return evidence
}
