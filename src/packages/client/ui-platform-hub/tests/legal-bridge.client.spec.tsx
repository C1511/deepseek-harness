// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { LegalReportPage } from '../src/client/legal-report/LegalReportPage.tsx'
import { createTestEnvSitePreset, INITIAL_SYSTEM_SKILLS } from '../src/client/legal-report/data/mockData.ts'
import { executeClientSideFetch, parseClientPayloadToEvidence } from '../src/client/legal-report/utils/clientBridge.ts'
import { collectSkill } from '../src/client/legal-report/utils/collectSkill.ts'
import { KPI_BBOXES, populateStaticHtmlTemplate } from '../src/client/legal-report/utils/staticHtmlScreenshot.ts'
import type { DailyReportTask } from '../src/client/legal-report/types/report.ts'

const skill = INITIAL_SYSTEM_SKILLS.find(s => s.system_type === 'IE_UKEY')!
const date = '2026-12-14'
const values = { total_alarm: 128, admin_accepted: 41, criminal_filed: 87 }
const table = '<table><tr><th>单位</th><th>接报警情</th><th>行政受案</th><th>刑事受案</th></tr>' +
  '<tr><td>城东</td><td>77</td><td>26</td><td>51</td></tr>' +
  '<tr><td>总计</td><td>128</td><td>41</td><td>87</td></tr></table>'

afterEach(() => {
  cleanup()
  document.head.querySelector('base')?.remove()
  localStorage.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it.each([
  JSON.stringify(values),
  JSON.stringify({ data: { metrics: values, rows: [{ unit: '城东', total_alarm: 77 }] } }),
  JSON.stringify([{ unit: '城东', ...values }]),
  '接报警情合计:128\n行政受案合计：41\n刑事受案合计=87',
  table,
  `dwr.engine._remoteHandleCallback('0','0','${table.replaceAll('<', '\\u003c').replaceAll('>', '\\u003e')}');`,
])('maps local payload %# to a complete static snapshot without a backend', async (raw) => {
  const page = await parseClientPayloadToEvidence(raw, skill, date, 'DEMO')
  expect(page.metrics.map(m => m.extracted_value)).toEqual(['128', '41', '87'])
  expect(page.metrics.map(m => m.bbox)).toEqual(KPI_BBOXES.slice(0, 3))
  expect(page.screenshot_source).toBe('STATIC_HTML')
  expect(page.populated_static_html).toContain('data-metric-key="total_alarm">128')
  expect(page.populated_static_html).toContain(date)
  const image = decodeURIComponent(page.screenshot_data_url!)
  expect(image).toContain('width="1440" height="900"')
  expect(image).toContain('>128</text>')
  if (raw.includes('table')) {
    expect(page.table_rows[0]).toMatchObject({ unit: '城东', col1: '77' })
    expect(page.table_total_row.col3).toBe('87')
  }
})

it('escapes substitutions once and uses the measured Host boxes through the user portal', async () => {
  const base = document.createElement('base')
  base.href = '/u/chen/'
  document.head.append(base)
  const box = { x: 65, y: 209, w: 58, h: 44 }
  const fetch = vi.fn().mockResolvedValue(Response.json({
    ok: true, dataUrl: 'data:image/png;base64,AA', bboxes: { total_alarm: box },
  }))
  vi.stubGlobal('fetch', fetch)
  const page = await parseClientPayloadToEvidence('{"total_alarm":0}', {
    ...skill, metrics: [skill.metrics[0]!], system_name: '<img onerror="x">&{{stat_date}}',
  }, date)
  expect(fetch).toHaveBeenCalledWith(new URL('/u/chen/api/legal-report/render-static-screenshot', location.origin).href,
    expect.objectContaining({ method: 'POST' }))
  expect(page.screenshot_data_url).toBe('data:image/png;base64,AA')
  expect(page.metrics[0]?.bbox).toEqual(box)
  const html = populateStaticHtmlTemplate('{{system_name}} {{metric:total_alarm}} {{raw_json}}', { ...page, stat_date: date })
  expect(html).toContain('&lt;img onerror=&quot;x&quot;&gt;&amp;{{stat_date}} 0 ')
  expect(html).not.toContain('<img')
})

it('uses the browser for a dated credentialed POST when neither extension transport is available', async () => {
  vi.useFakeTimers()
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ connected: false })).mockResolvedValueOnce(Response.json(values))
  vi.stubGlobal('fetch', fetch)
  const result = executeClientSideFetch({
    ...skill, client_request_url: 'http://127.0.0.1/query?d={date}', client_request_body: 'start={startDate}&end={endDate}',
  }, date)
  await vi.advanceTimersByTimeAsync(300)
  expect(await result).toMatchObject({ ok: true, bodyText: JSON.stringify(values) })
  expect(fetch).toHaveBeenLastCalledWith(`http://127.0.0.1/query?d=${date}`, expect.objectContaining({
    method: 'POST', credentials: 'include', body: `start=${date}&end=${date}`,
  }))
})

it('pauses for manual recovery on a local login challenge without silently using demo data', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json({ connected: false }))
    .mockResolvedValueOnce(new Response('', { status: 403 })).mockResolvedValueOnce(Response.json({ ok: false })))
  const ukey = vi.fn().mockResolvedValue({ action: 'manual_json', rawPayload: table })
  const run = collectSkill({ ...skill, execution_mode: 'REAL' }, {
    reportId: 'test', statDate: date, signal: new AbortController().signal, ukey, takeover: vi.fn(),
  })
  await vi.advanceTimersByTimeAsync(300)
  const [page] = await run
  expect(ukey).toHaveBeenCalledWith(expect.objectContaining({
    reason: 'UKEY_AUTH_REQUIRED',
    installGuidePdfUrl: new URL('api/legal-report/extension-install-guide.pdf', document.baseURI).href,
  }))
  expect(page).toMatchObject({ collection_mode: 'MANUAL', screenshot_source: 'STATIC_HTML' })
  expect(page?.metrics[0]?.extracted_value).toBe('128')
})

it('runs a UKey rule in LegalReportPage and keeps paragraph tokens aligned with clickable evidence', async () => {
  vi.useFakeTimers()
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  localStorage.setItem('szys_platform_v1_reports', '[]')
  localStorage.setItem('szys_platform_v1_skills', JSON.stringify([skill]))
  render(<LegalReportPage />)
  fireEvent.click(screen.getByRole('button', { name: '立即生成今日日报' }))
  expect(screen.getByText('IE / U 盾').textContent).toContain('1')
  fireEvent.click(screen.getByRole('button', { name: '开始采集并生成' }))
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
  expect(fetch).not.toHaveBeenCalled()
  const reports = JSON.parse(localStorage.getItem('szys_platform_v1_reports')!) as DailyReportTask[]
  const report = reports[0]!
  const page = report.evidences[0]!
  expect(report.status).toBe('COMPLETED')
  expect(report.skill_executions[0]?.extracted_count).toBe(3)
  expect(report.content_blocks[1]?.text).toContain(`{{${page.evidence_id}:total_alarm}}`)
  expect(screen.getByRole('img', { name: skill.system_name }).getAttribute('src')).toBe(page.screenshot_data_url)
  expect(document.querySelectorAll('.sz-snap-bbox-idle').length).toBeGreaterThan(0)
  fireEvent.click(screen.getByRole('button', { name: '静态 HTML' }))
  expect(screen.getByText('下载 HTML').getAttribute('download')).toBe(page.evidence_id + '.html')
})

it('can cancel collection on legacy Chromium without AbortSignal.throwIfAborted', async () => {
  const controller = new AbortController()
  Object.defineProperty(controller.signal, 'throwIfAborted', { value: undefined })
  controller.abort()
  await expect(collectSkill(skill, {
    reportId: 'cancelled', statDate: date, signal: controller.signal, ukey: vi.fn(), takeover: vi.fn(),
  })).rejects.toMatchObject({ name: 'AbortError' })
})

it('prefers a reply from the active tab over a Host dispatch or direct HTTP request', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const messages: string[] = []
  vi.spyOn(window, 'postMessage').mockImplementation((message: { type: string; requestId: string }) => {
    messages.push(message.type)
    window.dispatchEvent(new MessageEvent('message', {
      origin: location.origin, source: window,
      data: { source: 'dsh-legal-bridge-ext', requestId: message.requestId, payload: { ok: true, bodyText: table } },
    }))
  })
  expect(await executeClientSideFetch(skill, date)).toMatchObject({ ok: true, bodyText: table })
  expect(messages).toEqual(['PING', 'EXEC_CLIENT_FETCH'])
  expect(fetch).not.toHaveBeenCalled()
})

it('keeps missing metrics retryable and dispatches the local POST only once over the Host bridge', async () => {
  vi.useFakeTimers()
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ connected: true }))
    .mockResolvedValueOnce(Response.json({ ok: true, bodyText: '{"total_alarm":17}' }))
    .mockResolvedValueOnce(Response.json({ ok: false, renderer: 'unavailable' }))
  vi.stubGlobal('fetch', fetch)
  localStorage.setItem('szys_platform_v1_reports', '[]')
  localStorage.setItem('szys_platform_v1_skills', JSON.stringify([{ ...skill, execution_mode: 'REAL' }]))
  render(<LegalReportPage />)
  fireEvent.click(screen.getByRole('button', { name: '立即生成今日日报' }))
  fireEvent.click(screen.getByRole('button', { name: '开始采集并生成' }))
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
  expect(fetch).toHaveBeenCalledTimes(3)
  expect(fetch).toHaveBeenNthCalledWith(2, new URL('api/legal-report/client-bridge', document.baseURI).href,
    expect.objectContaining({ method: 'POST' }))
  const reports = JSON.parse(localStorage.getItem('szys_platform_v1_reports')!) as DailyReportTask[]
  expect(reports[0]?.status).toBe('PARTIAL_SUCCESS')
  expect(reports[0]?.skill_executions[0]).toMatchObject({ extracted_count: 1, status: 'FAILED' })
  expect(reports[0]?.evidences[0]?.metrics[0]?.extracted_value).toBe('17')
  expect(reports[0]?.content_blocks[1]?.text).toContain(':total_alarm}}')
  expect(reports[0]?.content_blocks[1]?.text).toContain('{{failed:skill_sys_10:')
})

it('loads the 4-site ordered test preset with distinct origins and pre-bound static HTML templates, and supports reordering', () => {
  const preset = createTestEnvSitePreset('192.168.10.4')
  expect(preset.map(s => s.execution_order)).toEqual([1, 2, 3, 4])
  expect(new Set(preset.map(s => new URL(s.target_url).origin)).size).toBe(4)
  const ukeySites = preset.filter(s => s.system_type === 'IE_UKEY')
  expect(ukeySites).toHaveLength(2)
  expect(ukeySites[0]?.static_html_template).not.toBe(ukeySites[1]?.static_html_template)

  render(<LegalReportPage />)
  fireEvent.click(screen.getByRole('button', { name: '日报配置' }))
  const guideLink = screen.getByRole('link', { name: '下载安装教程 (.pdf)' })
  expect(guideLink.getAttribute('href')).toBe(new URL('api/legal-report/extension-install-guide.pdf', document.baseURI).href)
  expect(guideLink.getAttribute('download')).toBe('DSH浏览器扩展手动安装教程.pdf')
  fireEvent.click(screen.getByRole('button', { name: '一键载入 4 站模拟配置' }))
  expect(screen.getByText('站点1 · 警情与受立案总览系统')).toBeTruthy()
  expect(screen.getByText('站点3 · 涉案财物老系统（IE/U盾 · JSON接口）')).toBeTruthy()
  expect(screen.getByText('站点4 · 全量案件服务监管老系统（IE/U盾 · DWR）')).toBeTruthy()

  const moveDownButtons = screen.getAllByRole('button', { name: '下移顺序' })
  fireEvent.click(moveDownButtons[0]!)
  const saved = JSON.parse(localStorage.getItem('szys_platform_v1_skills')!) as { skill_id: string; execution_order: number }[]
  expect(saved.slice(0, 2).map(s => [s.skill_id, s.execution_order])).toEqual([
    ['skill_sys_04', 1],
    ['skill_sys_01', 2],
  ])
})
