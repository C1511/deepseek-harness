/** Shared collection path for reports, partial retries and rule previews. */
import { buildEvidencesForDate } from '../data/mockData.ts'
import { t as legalReportT } from '../locales/index.ts'
import type { BrowserTakeoverDecision, BrowserTakeoverPrompt, EvidenceItem, MetricBBox, SystemSkillConfig, UKeyBridgeDecision, UKeyBridgePrompt } from '../types/report.ts'
import { executeClientSideFetch, parseClientPayloadToEvidence, snapshotRow } from './clientBridge.ts'
import { checkCancellation, legalPost, legalUrl } from './legalApi.ts'

interface Collection {
  reportId: string
  statDate: string
  signal: AbortSignal
  takeover: (prompt: BrowserTakeoverPrompt) => Promise<BrowserTakeoverDecision>
  ukey: (prompt: UKeyBridgePrompt) => Promise<UKeyBridgeDecision>
}

/** Decide before any transport or extension probe is started.
 * @param skill - Current acquisition settings.
 * @returns True for explicit mock mode or built-in demo hosts in AUTO.
 */
export function isDemo(skill: SystemSkillConfig): boolean {
  if (skill.execution_mode === 'MOCK') return true
  if (skill.execution_mode === 'REAL') return false
  const placeholder = (url: string) => /^https?:\/\/(?:[\w-]+\.)*intranet\.fz\.gov(?=[:/?#]|$)/i.test(url)
  return placeholder(skill.target_url) && (skill.system_type !== 'IE_UKEY' || !skill.client_request_url || placeholder(skill.client_request_url))
}

async function legacyEvidence(skill: SystemSkillConfig, context: Collection) {
  const { signal, statDate, reportId } = context
  let decision: UKeyBridgeDecision = { action: isDemo(skill) ? 'use_demo' : 'retry' }
  while (!signal.aborted && decision.action !== 'skip') {
    let reason: UKeyBridgePrompt['reason'] = 'REQUEST_FAILED'
    let errorMsg = legalReportT('bridge.failed')
    let raw: string | undefined
    if (decision.action === 'use_demo') {
      const values = Object.fromEntries(skill.metrics.map((label, i) => [label, [128, 45, 83][i] ?? i * 7]))
      return parseClientPayloadToEvidence(JSON.stringify(values), skill, statDate, 'DEMO', signal)
    }
    if (decision.action === 'manual_json') raw = decision.rawPayload
    else {
      try {
        const reply = await executeClientSideFetch(skill, statDate, signal)
        if (reply.ok) raw = reply.bodyText
        else if (reply.errorCode === 'UKEY_AUTH_REQUIRED' || reply.errorCode === 'EXTENSION_MISSING') {
          reason = reply.errorCode
          errorMsg = legalReportT(reason === 'EXTENSION_MISSING' ? 'bridge.missing' : 'bridge.authError')
        }
      } catch {
        checkCancellation(signal)
      }
    }
    if (raw !== undefined) {
      try {
        return await parseClientPayloadToEvidence(raw, skill, statDate, decision.action === 'manual_json' ? 'MANUAL' : 'LIVE', signal)
      } catch {
        checkCancellation(signal)
        errorMsg = legalReportT('bridge.invalid')
      }
    }
    checkCancellation(signal)
    decision = await context.ukey({
      reportId, skillId: skill.skill_id, systemName: skill.system_name, reason, errorMsg,
      requestUrl: (skill.client_request_url || skill.target_url).replace(/\{(?:date|startDate|endDate)\}/g, statDate),
      extensionDownloadUrl: legalUrl('extension.zip?manifest=v3'), legacyExtensionDownloadUrl: legalUrl('extension.zip?manifest=v2'),
      installGuidePdfUrl: legalUrl('extension-install-guide.pdf'),
    })
  }
  return null
}

interface PageResult {
  ok: boolean
  status: 'WAITING_LOGIN' | 'SUCCESS'
  currentUrl: string
  title: string
  screenshotDataUrl: string
  metrics: { label: string; value: string; bbox: MetricBBox }[]
  tableRows?: string[][]
  tableColumns?: string[]
  tableTotalRow?: string[]
  rawApiData?: unknown
}

function remoteEvidence(skill: SystemSkillConfig, statDate: string, page: PageResult): EvidenceItem {
  const metrics = page.metrics.filter((m) => {
    const r = m.bbox
    return skill.metrics.includes(m.label) && r.x >= 0 && r.y >= 0 && r.w > 0 && r.h > 0 &&
      r.x + r.w <= 1440 && r.y + r.h <= 900 && m.value !== ''
  }).map((m, i) => ({
    metric_key: `metric_${skill.metrics.indexOf(m.label) + 1}`, label: m.label, unit: '', kpiIndex: i,
    current_value: m.value, extracted_value: m.value, yesterday_value: '—', mom_change: '—',
    is_manually_edited: false, bbox: m.bbox,
  }))
  if (!metrics.length || !page.screenshotDataUrl.startsWith('data:image/png;base64,')) throw new Error(legalReportT('bridge.invalid'))
  const [, a = '', b = '', c = '', d = ''] = page.tableColumns ?? []
  return {
    evidence_id: `ev_${statDate.replace(/-/g, '')}_${skill.skill_id}_web`, skill_id: skill.skill_id,
    system_name: skill.system_name, menu_path: skill.menu_path, page_label: page.title || skill.menu_path,
    target_url: page.currentUrl, captured_at: new Date().toLocaleString('sv-SE'), metrics,
    screenshot_size: { width: 1440, height: 900 }, screenshot_source: 'REMOTE_BROWSER',
    screenshot_data_url: page.screenshotDataUrl, collection_mode: 'LIVE',
    missing_metrics: skill.metrics.filter(label => !metrics.some(m => m.label === label)),
    raw_api_data: { ...Object.fromEntries(metrics.map(m => [m.label, m.extracted_value])), stat_date: statDate,
      raw: JSON.stringify(page.rawApiData ?? null) },
    table_columns: [a, b, c, d], table_rows: (page.tableRows ?? []).map(snapshotRow),
    table_total_row: snapshotRow(page.tableTotalRow ?? []),
  }
}

/** Collect only the selected skill, yielding to the caller for interactive steps.
 * @param skill - Saved collection rule.
 * @param context - Report date, lifetime and human decision callbacks.
 * @returns Evidence pages, or an empty list if skipped.
 */
export async function collectSkill(skill: SystemSkillConfig, context: Collection): Promise<EvidenceItem[]> {
  const { reportId, statDate, signal } = context
  checkCancellation(signal)
  if (skill.system_type === 'IE_UKEY') {
    const evidence = await legacyEvidence(skill, context)
    return evidence ? [evidence] : []
  }
  const demo = isDemo(skill)
  const prompt = {
    reportId, skillId: skill.skill_id, systemName: skill.system_name, menuPath: skill.menu_path,
    targetUrl: skill.target_url.replace(/\{date\}/g, statDate),
  }
  if (demo) {
    if (skill.system_type === 'CAPTCHA_LOGIN' && (await context.takeover(prompt)).action === 'skip') return []
    const pages = buildEvidencesForDate(statDate, { seedShift: 1 }).filter(ev => ev.skill_id === skill.skill_id && ev.skill_id !== 'skill_sys_10')
    if (!pages.length) {
      const values = Object.fromEntries(skill.metrics.map((label, i) => [label, i + 1]))
      return [await parseClientPayloadToEvidence(JSON.stringify(values), skill, statDate, 'DEMO', signal)]
    }
    return pages.map(ev => ({ ...ev, captured_at: new Date().toLocaleString('sv-SE'), screenshot_source: 'SIMULATED_CANVAS', collection_mode: 'DEMO' }))
  }
  let releaseHumanFirst = false
  while (!signal.aborted) {
    const page = await legalPost<PageResult>('browser-collect', {
      targetUrl: skill.target_url, statDate, interceptApi: skill.intercept_api, waitSelector: skill.wait_selector,
      waitDelayMs: skill.wait_delay_ms, metricLabels: skill.metrics,
      checkLoginOnly: skill.system_type === 'CAPTCHA_LOGIN' && !releaseHumanFirst, releaseHumanFirst,
    }, signal)
    if (!page.ok) throw new Error(legalReportT('bridge.browserFailed'))
    if (page.status === 'SUCCESS' && (releaseHumanFirst || skill.system_type !== 'CAPTCHA_LOGIN')) {
      return [remoteEvidence(skill, statDate, page)]
    }
    checkCancellation(signal)
    const decision = await context.takeover({ ...prompt, targetUrl: page.currentUrl, liveBrowserAgentId: 'legal-report' })
    if (decision.action === 'skip') return []
    releaseHumanFirst = true
  }
  return []
}

/** Generate text exclusively from traceable captured values.
 * @param evidence - One collected page.
 * @returns Paragraph with metric tokens and acquisition disclosure.
 */
export function evidenceText(evidence: EvidenceItem): string {
  const tag = evidence.collection_mode === 'DEMO' ? legalReportT('bridge.demo') :
    evidence.collection_mode === 'MANUAL' ? legalReportT('bridge.manual') : ''
  const metrics = evidence.metrics.map(m => `${m.label} {{${evidence.evidence_id}:${m.metric_key}}}${m.unit}`)
  const missing = evidence.missing_metrics
  if (missing?.length) metrics.push(`{{failed:${evidence.skill_id}:${evidence.system_name}:${missing.join('/')}}}`)
  return `${evidence.system_name}${tag ? `（${tag}）` : ''}，${metrics.join('，')}。`
}
