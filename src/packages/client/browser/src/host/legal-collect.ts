/** Collect visible evidence from the dedicated interactive report tab. */
import { setTimeout as delay } from 'node:timers/promises'
import { isAllowedAddress } from '../shared/protocol.ts'
import type { BrowserSession } from './session.ts'
import type { MetricBoxes } from '../shared/legal-bridge.ts'
import type { BrowserView } from './view.ts'

/** Report skill fields accepted by the collection route. */
export interface CollectRequest {
  targetUrl: string
  statDate: string
  interceptApi?: string
  waitSelector?: string
  waitDelayMs?: number
  metricLabels?: string[]
  checkLoginOnly?: boolean
  releaseHumanFirst?: boolean
}

interface PageInspection {
  login: boolean
  currentUrl: string
  title: string
  metrics: { label: string; value: string; bbox: MetricBoxes[string] }[]
  tableColumns: string[]
  tableRows: string[][]
  tableTotalRow?: string[]
}

type CollectionResult =
  | { ok: true; status: 'WAITING_LOGIN'; browserAgentId: 'legal-report'; currentUrl: string; title: string }
  | (PageInspection & { ok: true; status: 'SUCCESS'; screenshotDataUrl: string; rawApiData: unknown })

const inspect = String.raw`(labels => {
  const visible = el => {
    const r = el.getBoundingClientRect()
    const s = getComputedStyle(el)
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.opacity !== '0'
  }
  const login = Array.from(document.querySelectorAll('input[type=password]')).some(visible) ||
    /(?:^|[./_-])(login|signin|logon)(?:[./_-]|$)/i.test(location.hostname + location.pathname)
  const result = {login, currentUrl:location.href, title:document.title, metrics:[], tableRows:[], tableColumns:[]}
  if (login) return result
  const text = el => (el.innerText || '').trim()
  const tables = Array.from(document.querySelectorAll('table')).filter(visible).sort((a,b) => b.rows.length-a.rows.length)
  const table = tables[0]
  const total = row => /合计|总计/.test(row.cells[0]?.innerText || '')
  if (table) {
    const cells = row => Array.from(row.cells,text)
    result.tableColumns = cells(table.rows[0] || {cells:[]})
    for (const row of Array.from(table.rows).slice(1,501)) {
      if (total(row)) result.tableTotalRow = cells(row)
      else result.tableRows.push(cells(row))
    }
  }
  const candidates = Array.from(document.querySelectorAll('body *')).filter(el =>
    !el.children.length || el.children.length < 8).filter(el => el.textContent.length < 180 && visible(el))
  const number = /[-+]?\d+(?:,\d{3})*(?:\.\d+)?\s*[%％]?/g
  for (const label of labels) {
    const record = (el,value) => {
      if (!el || !value || !visible(el)) return false
      const r = el.getBoundingClientRect()
      if (r.x < 0 || r.y < 0 || r.right > innerWidth || r.bottom > innerHeight) return false
      result.metrics.push({label,value:value.trim(),bbox:{x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)}})
      return true
    }
    const matches = candidates.filter(el => text(el).includes(label)).sort((a,b) => text(a).length-text(b).length)
    for (const el of matches) {
      const cell = el.closest('td,th')
      if (cell) {
        const rows = Array.from(cell.closest('table').rows)
        const summary = rows.find(total) || (rows.length === 2 ? rows[1] : null)
        const valueCell = summary && summary.cells[cell.cellIndex]
        if (valueCell && valueCell !== cell && record(valueCell,text(valueCell).match(number)?.[0])) break
      }
      const inline = text(el).split(label).pop().match(number)
      if (inline?.length === 1 && record(el,inline[0])) break
      const next = el.nextElementSibling || el.parentElement?.nextElementSibling
      const values = next && text(next).match(number)
      if (values?.length === 1 && record(next,values[0])) break
    }
  }
  return result
})`

async function inspectPage(view: BrowserView, labels: string[]) {
  const { result } = await view.connection.send<{ result: { value?: PageInspection } }>('Runtime.evaluate', {
    expression: `${inspect}(${JSON.stringify(labels)})`, returnByValue: true,
  }, view.sessionId)
  if (!result.value) throw new Error('Cannot inspect the report page')
  return result.value
}

/** Capture one page, yielding control before any login credentials are entered.
 * @param session - Dedicated legal-report session.
 * @param input - Skill settings.
 * @param signal - HTTP request lifetime.
 * @returns Login handoff or the visible metrics and PNG.
 */
export async function collectPage(session: BrowserSession, input: CollectRequest, signal: AbortSignal): Promise<CollectionResult> {
  const url = input.targetUrl.replaceAll('{date}', input.statDate)
  const labels = input.metricLabels ?? []
  if (!isAllowedAddress(url) || !Array.isArray(labels) || labels.length > 100 ||
    labels.some(label => typeof label !== 'string' || !label.trim())) throw new Error('Invalid target or labels')
  if (input.releaseHumanFirst) {
    session.finishHumanRequest('released')
    session.releaseToAgent()
  }
  await session.claimAgent(signal)
  await session.resize({ width: 1440, height: 900 })
  const view = session.activeView ?? await session.createView('about:blank', signal)
  let responseId: string | undefined
  const off = view.connection.onEvent((event) => {
    if (!input.interceptApi || event.sessionId !== view.sessionId || event.method !== 'Network.responseReceived') return
    const response = event.params?.response as { url?: string } | undefined
    if (response?.url?.includes(input.interceptApi) && typeof event.params?.requestId === 'string') responseId = event.params.requestId
  })
  try {
    if (input.interceptApi) await view.connection.send('Network.enable', {}, view.sessionId)
    await view.navigate(url)
    if (!(await view.waitFor({ timeoutMs: 15_000 })).met) throw new Error('Page load timed out')
    await delay(Math.min(10_000, Math.max(0, Number(input.waitDelayMs) || 0)), undefined, { signal })
    let page = await inspectPage(view, [])
    if (!page.login && !input.checkLoginOnly) {
      if (input.waitSelector) await view.waitFor({ selector: input.waitSelector, timeoutMs: 5000 })
      page = await inspectPage(view, labels)
    }
    signal.throwIfAborted()
    if (page.login || input.checkLoginOnly) {
      await session.claimHuman(signal)
      return { ok: true, status: 'WAITING_LOGIN', browserAgentId: 'legal-report', currentUrl: page.currentUrl, title: page.title }
    }
    if (!session.allowsAgent || !isAllowedAddress(page.currentUrl)) throw new Error('Page unavailable')
    const screenshot = await view.screenshot()
    let rawApiData: unknown = null
    if (responseId) {
      const data = await view.connection.send<{ body: string; base64Encoded: boolean }>(
        'Network.getResponseBody', { requestId: responseId }, view.sessionId,
      ).catch(() => undefined)
      if (data && data.body.length <= 2_000_000) {
        const text = data.base64Encoded ? Buffer.from(data.body, 'base64').toString() : data.body
        try { rawApiData = JSON.parse(text) } catch (error) { if (!(error instanceof SyntaxError)) throw error; rawApiData = text }
      }
    }
    return { ...page, ok: true, status: 'SUCCESS', screenshotDataUrl: `data:image/png;base64,${screenshot.toString('base64')}`, rawApiData }
  } finally { off() }
}
