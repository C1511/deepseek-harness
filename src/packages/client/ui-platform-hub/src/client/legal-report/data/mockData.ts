import {
  KPI_BBOXES,
  offlineSnapshot,
  populateStaticHtmlTemplate,
  DEFAULT_LEGACY_STATIC_HTML_TEMPLATE,
  LEGACY_CASE_DWR_STATIC_HTML_TEMPLATE,
  LEGACY_PROPERTY_STATIC_HTML_TEMPLATE,
} from '../utils/staticHtmlScreenshot.ts'
export { KPI_BBOXES } from '../utils/staticHtmlScreenshot.ts'
import { t as legalReportT } from '../locales/index.ts'
import type {
  AuthChannelState,
  ContentBlock,
  DailyReportTask,
  EvidenceItem,
  ReportTemplate,
  ScheduleConfig,
  SkillExecution,
  SystemSkillConfig,
} from '../types/report.ts'

/** Built-in daily report templates. */
export const REPORT_TEMPLATES: [ReportTemplate, ...ReportTemplate[]] = [
  {
    id: 'tpl_fz_v2_1',
    name: '《公安法制执法监督日报编制规范 v2.1》',
    updatedAt: '2026-11-18',
    isBuiltIn: true,
    sections: [
      '一、总体执法态势与接报警情受立案情况（来源：系统1、系统2、系统5）',
      '二、执法办案管理中心与涉案财物闭环管理情况（来源：系统3、系统4）',
      '三、每日案件评查、视音频关联与法制审核情况（来源：系统6、系统7、系统8）',
      '四、重点执法风险预警与当日督办建议',
    ],
    rules: [
      '所有统计数字须通过系统取数 Skill 拦截接口原始 JSON 获取，严禁文本生成环节自由改写或心算。',
      '同比与环比均由规则引擎依据前一日已落库指标自动计算，保留一位小数。',
      '单系统采集失败时，在公文对应位置插入红色缺失占位标记，待单点重采或人工核录后再导出纯净版 Word。',
      '导出纯净版 Word 时自动剥离所有浅蓝/浅橙底纹、虚线及溯源锚点，统一按仿宋_GB2312 三号正文与黑体三级标题排版。',
    ],
  },
  {
    id: 'tpl_fz_special_v1_4',
    name: '《重点执法突出问题日督察专报规范 v1.4》',
    updatedAt: '2026-10-09',
    isBuiltIn: true,
    sections: [
      '一、当日专项巡查与受立案异常核查汇总',
      '二、重点单位执法瑕疵整改推进明细',
      '三、次日挂牌督办清单',
    ],
    rules: [
      '仅汇总预警与异常指标，自动过滤零异常单位。',
      '每项异常数据必须附带业务系统原始快照证据及精确坐标框。',
    ],
  },
]

/** Default schedule and collection policy. */
export const INITIAL_SCHEDULE_CONFIG: ScheduleConfig = {
  template_id: 'tpl_fz_v2_1',
  fault_tolerance: 'GENERATE_DRAFT_WITH_RED_MARK',
  max_concurrency: 4,
}

/** Initial demonstration sign-in state. */
export const INITIAL_AUTH_CHANNEL: AuthChannelState = {
  connected: true,
  last_sync_at: '2026-12-09 07:55:18',
  channel_name: '本地数字证书验证通道（PKI/SSO）',
  token_valid_until: '2026-12-09 20:00:00',
}

const legacy: SystemSkillConfig = {
  skill_id: 'skill_sys_10', system_name: legalReportT('bridge.name'), system_type: 'IE_UKEY',
  execution_order: 10, execution_mode: 'AUTO', enabled: true, health: 'READY',
  target_url: 'http://sys10.legacy-ie.intranet.fz.gov/legacy-ie/case-supervision.jsp',
  client_request_url: 'http://sys10.legacy-ie.intranet.fz.gov/legacy-ie/dwr/call/plaincall/TjDwrJS.tj_zfbaypdq_jcj.dwr',
  client_request_method: 'POST', menu_path: legalReportT('bridge.menu'),
  intercept_api: '/legacy-ie/dwr/call/plaincall/TjDwrJS.tj_zfbaypdq_jcj.dwr',
  wait_selector: 'table', wait_delay_ms: 0,
  static_html_template: LEGACY_CASE_DWR_STATIC_HTML_TEMPLATE,
  metrics: [legalReportT('bridge.alarm'), legalReportT('bridge.admin'), legalReportT('bridge.criminal')],
  last_run_text: '—', last_duration_s: 0, description: legalReportT('bridge.description'),
}

/** Built-in report systems and default acquisition rules. */
export const INITIAL_SYSTEM_SKILLS: SystemSkillConfig[] = [
  {
    skill_id: 'skill_sys_01',
    system_name: '系统1',
    execution_order: 1,
    system_type: 'NORMAL',
    enabled: true,
    health: 'READY',
    target_url: 'https://sys01.case.intranet.fz.gov/sys01/case/daily-overview',
    menu_path: '执法总览 / 每日警情与受立案统计',
    intercept_api: '/api/v2/sys01/daily-case-summary',
    wait_selector: '.ant-table-tbody tr:first-child',
    wait_delay_ms: 800,
    metrics: ['接报警情数', '受理行政案件', '立案刑事案件', '有效警情转化率'],
    last_run_text: '今日 08:02',
    last_duration_s: 4.2,
    description: '采集每日全局接报警情、行政受案与刑事立案核心指标。',
  },
  {
    skill_id: 'skill_sys_02',
    system_name: '系统2',
    execution_order: 2,
    system_type: 'NORMAL',
    enabled: true,
    health: 'READY',
    target_url: 'https://sys02.dispatch.intranet.fz.gov/sys02/dispatch/supervision',
    menu_path: '接处警监督 / 处警时效与规范率看板',
    intercept_api: '/api/v1/sys02/dispatch-kpi',
    wait_selector: '#dispatch-summary-grid',
    wait_delay_ms: 600,
    metrics: ['接处警总数', '处警超时预警', '现场规范处置率'],
    last_run_text: '今日 08:02',
    last_duration_s: 3.1,
    description: '采集每日接处警响应时效、超时预警及现场规范率。',
  },
  {
    skill_id: 'skill_sys_03',
    system_name: '系统3',
    execution_order: 3,
    system_type: 'API_KEY',
    api_key: 'fz-key-sys03-9a8f4c2e10b7',
    enabled: true,
    health: 'ERROR',
    target_url: 'https://sys03.property.intranet.fz.gov/sys03/property/ledger-audit',
    menu_path: '财物监管 / 涉案财物出入库台账',
    intercept_api: '/api/v1/sys03/property-daily-stat',
    wait_selector: '.ledger-summary-table',
    wait_delay_ms: 1500,
    static_html_template: LEGACY_PROPERTY_STATIC_HTML_TEMPLATE,
    metrics: ['入库财物批次', '账实一致率', '超期未处置预警'],
    last_run_text: '昨日 08:04（超时）',
    last_duration_s: 15.0,
    description: '采集涉案财物入库批次、账实核对一致率与超期滞留预警。',
  },
  {
    skill_id: 'skill_sys_04',
    system_name: '系统4',
    execution_order: 4,
    system_type: 'CAPTCHA_LOGIN',
    enabled: true,
    health: 'READY',
    target_url: 'https://sys04.center.intranet.fz.gov/sys04/center/entry-monitor',
    menu_path: '办案区运行 / 入区登记与安全监管',
    intercept_api: '/api/v2/sys04/center-metrics',
    wait_selector: '.center-kpi-panel',
    wait_delay_ms: 700,
    metrics: ['入区嫌疑人数', '同步录音录像率', '超期滞留预警'],
    last_run_text: '今日 08:03',
    last_duration_s: 3.8,
    description: '采集办案中心入区人数、讯询问同步录音录像率及滞留预警。',
  },
  {
    skill_id: 'skill_sys_05',
    system_name: '系统5',
    execution_order: 5,
    system_type: 'NORMAL',
    enabled: true,
    health: 'READY',
    target_url: 'https://sys05.filing.intranet.fz.gov/sys05/filing/inspection',
    menu_path: '受立案巡查 / 异常警情核查台账',
    intercept_api: '/api/v1/sys05/filing-audit',
    wait_selector: '.filing-audit-table',
    wait_delay_ms: 900,
    metrics: ['如实受案率', '有案不立预警', '压案不查核查数'],
    last_run_text: '今日 08:03',
    last_duration_s: 4.5,
    description: '采集如实受案率、有案不立及压案不查专项预警核查数据。',
  },
  {
    skill_id: 'skill_sys_06',
    system_name: '系统6',
    execution_order: 6,
    system_type: 'NORMAL',
    enabled: true,
    health: 'READY',
    target_url: 'https://sys06.review.intranet.fz.gov/sys06/review/quality-daily',
    menu_path: '质量考评 / 每日案卷评查工作台',
    intercept_api: '/api/v2/sys06/case-review-stat',
    wait_selector: '#review-score-table',
    wait_delay_ms: 750,
    metrics: ['抽查案卷数', '优秀案卷数', '执法瑕疵整改数'],
    last_run_text: '今日 08:03',
    last_duration_s: 3.6,
    description: '采集每日抽查案卷数量、优秀案卷及执法瑕疵整改闭环数。',
  },
  {
    skill_id: 'skill_sys_07',
    system_name: '系统7',
    execution_order: 7,
    system_type: 'API_KEY',
    api_key: 'fz-key-sys07-3d7b9e6a55f1',
    enabled: true,
    health: 'READY',
    target_url: 'https://sys07.media.intranet.fz.gov/sys07/media/bind-check',
    menu_path: '视音频监管 / 现场执法音视频关联率',
    intercept_api: '/api/v1/sys07/media-association',
    wait_selector: '.media-stat-cards',
    wait_delay_ms: 850,
    metrics: ['视音频上传条数', '警情关联率', '未按规定摄录预警'],
    last_run_text: '今日 08:04',
    last_duration_s: 4.9,
    description: '采集执法视音频上传总量、与警情/案件关联率及漏录预警。',
  },
  {
    skill_id: 'skill_sys_08',
    system_name: '系统8',
    execution_order: 8,
    system_type: 'NORMAL',
    enabled: true,
    health: 'READY',
    target_url: 'https://sys08.legal.intranet.fz.gov/sys08/legal/audit-review',
    menu_path: '法制审核 / 审核签批与复议应诉统计',
    intercept_api: '/api/v2/sys08/legal-review-daily',
    wait_selector: '.legal-review-grid',
    wait_delay_ms: 650,
    metrics: ['法制审核件数', '法制审核通过率', '行政复议应诉件'],
    last_run_text: '今日 08:04',
    last_duration_s: 2.9,
    description: '采集每日法制审核受理件数、一次通过率与复议应诉案件数。',
  },
  {
    skill_id: 'skill_sys_09',
    system_name: '系统9',
    execution_order: 9,
    system_type: 'NORMAL',
    enabled: false,
    health: 'READY',
    target_url: 'https://sys09.directive.intranet.fz.gov/sys09/supervision/directive',
    menu_path: '上级督办 / 专项通报与挂牌督办台账',
    intercept_api: '/api/v1/sys09/directive-list',
    wait_selector: '.directive-table',
    wait_delay_ms: 900,
    metrics: ['上级督办件', '按期办结率'],
    last_run_text: '2026-12-05 08:04',
    last_duration_s: 3.4,
    description: '按需启用：采集上级法制部门下发的重点执法督办件与办结率。',
  },
  legacy,
]

/** Build an ordered 4-site test configuration pointing at independent mock intranet origins.
 * @param host - Test server IP or hostname hosting mock ports 18101..18104.
 * @returns Pre-configured ordered skills covering browser capture, login takeover, and IE/UKey static-HTML screenshot generation.
 */
export function createTestEnvSitePreset(host = '192.168.10.4'): SystemSkillConfig[] {
  const cleanHost = host.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '') || '192.168.10.4'
  return [
    {
      skill_id: 'skill_sys_01',
      system_name: '站点1 · 警情与受立案总览系统',
      execution_order: 1,
      system_type: 'NORMAL',
      execution_mode: 'REAL',
      enabled: true,
      health: 'READY',
      target_url: `http://${cleanHost}:18101/case/daily-overview?date={date}`,
      menu_path: '执法总览 / 每日警情与受立案统计',
      intercept_api: '/api/v2/sys01/daily-case-summary',
      wait_selector: '#case-ready',
      wait_delay_ms: 500,
      metrics: ['接报警情数', '受理行政案件', '立案刑事案件', '有效警情转化率'],
      last_run_text: '待实测',
      last_duration_s: 0,
      description: '顺序 #1：通过服务端 dsh-client-browser 直接打开网页、提取指标并截取真实网页 PNG。',
    },
    {
      skill_id: 'skill_sys_04',
      system_name: '站点2 · 执法办案中心监管系统（账密登录）',
      execution_order: 2,
      system_type: 'CAPTCHA_LOGIN',
      execution_mode: 'REAL',
      enabled: true,
      health: 'READY',
      target_url: `http://${cleanHost}:18102/center/monitor?date={date}`,
      menu_path: '办案区运行 / 入区登记与安全监管',
      intercept_api: '/api/v2/sys04/center-metrics',
      wait_selector: '#center-ready',
      wait_delay_ms: 500,
      metrics: ['入区嫌疑人数', '同步录音录像率', '超期滞留预警'],
      last_run_text: '待实测',
      last_duration_s: 0,
      description: '顺序 #2：需账号密码与验证码登录，通过 dsh-client-browser 实时人工接管登录后自动截图取数。',
    },
    {
      skill_id: 'skill_sys_03',
      system_name: '站点3 · 涉案财物老系统（IE/U盾 · JSON接口）',
      execution_order: 3,
      system_type: 'IE_UKEY',
      execution_mode: 'REAL',
      enabled: true,
      health: 'READY',
      target_url: `http://${cleanHost}:18103/property/ledger.jsp?date={date}`,
      client_request_url: `http://${cleanHost}:18103/api/property/daily-stat?date={date}`,
      client_request_method: 'GET',
      menu_path: '财物监管 / 涉案财物出入库台账',
      intercept_api: '/api/property/daily-stat',
      wait_selector: 'table',
      wait_delay_ms: 0,
      static_html_template: LEGACY_PROPERTY_STATIC_HTML_TEMPLATE,
      metrics: ['入库财物批次', '账实一致率', '超期未处置预警'],
      last_run_text: '待实测',
      last_duration_s: 0,
      description: '顺序 #3：老旧 IE/U盾系统，用户浏览器端直取 JSON 接口并填充预置涉案财物静态 HTML 生成截图。',
    },
    {
      skill_id: 'skill_sys_10',
      system_name: '站点4 · 全量案件服务监管老系统（IE/U盾 · DWR）',
      execution_order: 4,
      system_type: 'IE_UKEY',
      execution_mode: 'REAL',
      enabled: true,
      health: 'READY',
      target_url: `http://${cleanHost}:18104/WLZFBA/tongji/tj_zfbaypdd`,
      client_request_url: `http://${cleanHost}:18104/WLZFBA/dwr/call/plaincall/TjDwrJS.tj_zfbaypdq_jcj.dwr`,
      client_request_method: 'POST',
      client_request_headers: '{"Content-Type":"text/plain; charset=utf-8"}',
      client_request_body: 'callCount=1\nc0-scriptName=TjDwrJS\nc0-methodName=tj_zfbaypdq_jcj\nc0-e3=string:{startDate}\nc0-e4=string:{endDate}',
      menu_path: legalReportT('bridge.menu'),
      intercept_api: '/WLZFBA/dwr/call/plaincall/TjDwrJS.tj_zfbaypdq_jcj.dwr',
      wait_selector: 'table',
      wait_delay_ms: 0,
      static_html_template: LEGACY_CASE_DWR_STATIC_HTML_TEMPLATE,
      metrics: [legalReportT('bridge.alarm'), legalReportT('bridge.admin'), legalReportT('bridge.criminal')],
      last_run_text: '待实测',
      last_duration_s: 0,
      description: '顺序 #4：老旧 IE/U盾 DWR 系统，模拟 U 盾会话校验，用户端获取 HTML 表格后填充预置静态页生成截图。',
    },
  ]
}

/** Build deterministic sample pages.
 * @param dateStr - Report date.
 * @param opts - Optional omissions, edits and value offsets.
 * @returns Sample evidence, including the populated legacy page.
 */
export function buildEvidencesForDate(
  dateStr: string,
  opts?: { omitSys3?: boolean; editedMetric?: boolean; seedShift?: number },
): [EvidenceItem, ...EvidenceItem[]] {
  const shift = opts?.seedShift ?? 0
  const dateCompact = dateStr.replace(/-/g, '')
  const capBase = `${dateStr} 08:02`

  const totalAlarm = 128 + shift * 7
  const adminCase = 45 + shift * 3
  const crimCase = 83 + shift * 4
  const convertRate = (94.6 + shift * 0.2).toFixed(1) + '%'

  const dispatchTotal = 124 + shift * 6
  const dispatchOvertime = Math.max(1, 3 + (shift % 2))
  const dispatchNormRate = (97.6 - (shift % 2) * 0.3).toFixed(1) + '%'

  const propBatch = 34 + shift * 2
  const propMatchRate = '99.4%'
  const propOverdue = Math.max(0, 2 - (shift % 2))

  const centerEntry = 62 + shift * 4
  const avSyncRate = '100.0%'
  const centerOvertime = 1

  const filingRate = '98.9%'
  const unfiledWarn = 2 + Math.abs(shift % 2)
  const delayedCheck = 5 + Math.abs(shift % 3)

  const reviewCount = 56 + shift * 3
  const excellentCount = 41 + shift * 2
  const defectFixed = 11 + Math.abs(shift % 3)

  const mediaUploads = 418 + shift * 19
  const mediaBindRate = '96.8%'
  const mediaMissing = 4 + Math.abs(shift % 2)

  const legalReviewCount = 92 + shift * 5
  const legalPassRate = '95.7%'
  const reconCount = 3

  const list: [EvidenceItem, ...EvidenceItem[]] = [
    // 系统1 - 页面1（警情与受立案总览）
    {
      evidence_id: `ev_${dateCompact}_sys01_001`,
      skill_id: 'skill_sys_01',
      system_name: '系统1',
      menu_path: '系统1 · 执法总览 / 每日警情与受立案统计',
      page_label: '第 1 页 · 警情与受立案汇总',
      target_url: `https://intranet.fz.gov/sys01/case/daily-overview?date=${dateStr}`,
      captured_at: `${capBase}:14`,
      screenshot_size: { width: 1440, height: 900 },
      raw_api_data: {
        stat_date: dateStr,
        total_alarm: totalAlarm,
        admin_accepted: adminCase,
        criminal_filed: crimCase,
        valid_convert_rate: convertRate,
      },
      metrics: [
        {
          metric_key: 'total_alarm',
          label: '接报警情总数',
          unit: '起',
          extracted_value: String(totalAlarm),
          current_value: opts?.editedMetric ? String(totalAlarm + 2) : String(totalAlarm),
          yesterday_value: String(totalAlarm - 6),
          mom_change: '+4.9%',
          is_manually_edited: Boolean(opts?.editedMetric),
          edited_at: opts?.editedMetric ? `${dateStr} 08:26:11` : undefined,
          bbox: KPI_BBOXES[0],
          kpiIndex: 0,
        },
        {
          metric_key: 'admin_accepted',
          label: '受理行政案件',
          unit: '件',
          extracted_value: String(adminCase),
          current_value: String(adminCase),
          yesterday_value: String(adminCase - 2),
          mom_change: '+4.7%',
          is_manually_edited: false,
          bbox: KPI_BBOXES[1],
          kpiIndex: 1,
        },
        {
          metric_key: 'criminal_filed',
          label: '立案刑事案件',
          unit: '件',
          extracted_value: String(crimCase),
          current_value: String(crimCase),
          yesterday_value: String(crimCase + 4),
          mom_change: '-4.6%',
          is_manually_edited: false,
          bbox: KPI_BBOXES[2],
          kpiIndex: 2,
        },
        {
          metric_key: 'valid_convert_rate',
          label: '有效警情转化率',
          unit: '',
          extracted_value: convertRate,
          current_value: convertRate,
          yesterday_value: '94.1%',
          mom_change: '+0.5pt',
          is_manually_edited: false,
          bbox: KPI_BBOXES[3],
          kpiIndex: 3,
        },
      ],
      table_columns: ['接报警情(起)', '行政受案(件)', '刑事立案(件)', '转化率'],
      table_rows: [
        { unit: '城中分局法制大队', col1: '36', col2: '13', col3: '23', rate: '95.8%', status: '正常' },
        { unit: '高新分局法制大队', col1: '29', col2: '11', col3: '18', rate: '94.2%', status: '正常' },
        { unit: '城北分局法制大队', col1: '24', col2: '8', col3: '16', rate: '93.5%', status: '待复核' },
        { unit: '经开分局法制大队', col1: '21', col2: '7', col3: '14', rate: '95.1%', status: '正常' },
        { unit: '水岸分局法制大队', col1: '18', col2: '6', col3: '12', rate: '94.4%', status: '正常' },
      ],
      table_total_row: {
        unit: '全局合计',
        col1: String(totalAlarm),
        col2: String(adminCase),
        col3: String(crimCase),
        rate: convertRate,
        status: '正常',
      },
    },
    // 系统1 - 页面2（重点类案分布）
    {
      evidence_id: `ev_${dateCompact}_sys01_002`,
      skill_id: 'skill_sys_01',
      system_name: '系统1',
      menu_path: '系统1 · 执法总览 / 重点类案受立案分布',
      page_label: '第 2 页 · 重点类案明细',
      target_url: `https://intranet.fz.gov/sys01/case/category-breakdown?date=${dateStr}`,
      captured_at: `${capBase}:18`,
      screenshot_size: { width: 1440, height: 900 },
      raw_api_data: {
        stat_date: dateStr,
        telecom_fraud_cases: 19,
        traffic_admin_cases: 26,
        fast_track_rate: '68.4%',
      },
      metrics: [
        {
          metric_key: 'telecom_fraud_cases',
          label: '涉诈刑事立案',
          unit: '件',
          extracted_value: '19',
          current_value: '19',
          yesterday_value: '22',
          mom_change: '-13.6%',
          is_manually_edited: false,
          bbox: KPI_BBOXES[0],
          kpiIndex: 0,
        },
        {
          metric_key: 'fast_track_rate',
          label: '行政快办适用率',
          unit: '',
          extracted_value: '68.4%',
          current_value: '68.4%',
          yesterday_value: '66.0%',
          mom_change: '+2.4pt',
          is_manually_edited: false,
          bbox: KPI_BBOXES[1],
          kpiIndex: 1,
        },
      ],
      table_columns: ['涉诈立案(件)', '盗抢骗(件)', '行政快办(件)', '快办占比'],
      table_rows: [
        { unit: '城中分局法制大队', col1: '6', col2: '7', col3: '11', rate: '71.2%', status: '正常' },
        { unit: '高新分局法制大队', col1: '5', col2: '5', col3: '9', rate: '69.0%', status: '正常' },
        { unit: '城北分局法制大队', col1: '4', col2: '4', col3: '7', rate: '64.5%', status: '正常' },
        { unit: '经开分局法制大队', col1: '4', col2: '3', col3: '6', rate: '67.8%', status: '正常' },
      ],
      table_total_row: {
        unit: '全局合计',
        col1: '19',
        col2: '19',
        col3: '33',
        rate: '68.4%',
        status: '正常',
      },
    },
    // 系统2
    {
      evidence_id: `ev_${dateCompact}_sys02_001`,
      skill_id: 'skill_sys_02',
      system_name: '系统2',
      menu_path: '系统2 · 接处警监督 / 处警时效与规范率看板',
      page_label: '第 1 页 · 接处警时效监控',
      target_url: `https://intranet.fz.gov/sys02/dispatch/supervision?date=${dateStr}`,
      captured_at: `${capBase}:22`,
      screenshot_size: { width: 1440, height: 900 },
      raw_api_data: {
        dispatch_total: dispatchTotal,
        dispatch_overtime: dispatchOvertime,
        dispatch_norm_rate: dispatchNormRate,
      },
      metrics: [
        {
          metric_key: 'dispatch_total',
          label: '接处警核查总数',
          unit: '起',
          extracted_value: String(dispatchTotal),
          current_value: String(dispatchTotal),
          yesterday_value: String(dispatchTotal - 5),
          mom_change: '+4.2%',
          is_manually_edited: false,
          bbox: KPI_BBOXES[0],
          kpiIndex: 0,
        },
        {
          metric_key: 'dispatch_overtime',
          label: '处警超时预警',
          unit: '起',
          extracted_value: String(dispatchOvertime),
          current_value: String(dispatchOvertime),
          yesterday_value: '5',
          mom_change: '-40.0%',
          is_manually_edited: false,
          bbox: KPI_BBOXES[1],
          kpiIndex: 1,
        },
        {
          metric_key: 'dispatch_norm_rate',
          label: '现场规范处置率',
          unit: '',
          extracted_value: dispatchNormRate,
          current_value: dispatchNormRate,
          yesterday_value: '96.9%',
          mom_change: '+0.7pt',
          is_manually_edited: false,
          bbox: KPI_BBOXES[2],
          kpiIndex: 2,
        },
      ],
      table_columns: ['核查警情(起)', '超时预警(起)', '已回访(起)', '现场规范率'],
      table_rows: [
        { unit: '城中分局指挥室', col1: '35', col2: '1', col3: '34', rate: '97.1%', status: '正常' },
        { unit: '高新分局指挥室', col1: '28', col2: '0', col3: '28', rate: '98.9%', status: '正常' },
        { unit: '城北分局指挥室', col1: '24', col2: '2', col3: '22', rate: '95.8%', status: '预警' },
        { unit: '经开分局指挥室', col1: '20', col2: '0', col3: '20', rate: '98.5%', status: '正常' },
        { unit: '水岸分局指挥室', col1: '17', col2: '0', col3: '17', rate: '97.9%', status: '正常' },
      ],
      table_total_row: {
        unit: '全局合计',
        col1: String(dispatchTotal),
        col2: String(dispatchOvertime),
        col3: String(dispatchTotal - dispatchOvertime),
        rate: dispatchNormRate,
        status: '正常',
      },
    },
  ]

  // 系统3 (涉案财物) - omitted if simulating partial failure
  if (!opts?.omitSys3) {
    list.push({
      evidence_id: `ev_${dateCompact}_sys03_001`,
      skill_id: 'skill_sys_03',
      system_name: '系统3',
      menu_path: '系统3 · 财物监管 / 涉案财物出入库台账',
      page_label: '第 1 页 · 涉案财物每日核对',
      target_url: `https://intranet.fz.gov/sys03/property/ledger-audit?date=${dateStr}`,
      captured_at: `${capBase}:39`,
      screenshot_size: { width: 1440, height: 900 },
      raw_api_data: {
        property_batch_in: propBatch,
        ledger_match_rate: propMatchRate,
        overdue_disposal_warn: propOverdue,
      },
      metrics: [
        {
          metric_key: 'property_batch_in',
          label: '入库财物批次',
          unit: '批',
          extracted_value: String(propBatch),
          current_value: String(propBatch),
          yesterday_value: String(propBatch - 3),
          mom_change: '+9.7%',
          is_manually_edited: false,
          bbox: KPI_BBOXES[0],
          kpiIndex: 0,
        },
        {
          metric_key: 'ledger_match_rate',
          label: '账实一致率',
          unit: '',
          extracted_value: propMatchRate,
          current_value: propMatchRate,
          yesterday_value: '99.1%',
          mom_change: '+0.3pt',
          is_manually_edited: false,
          bbox: KPI_BBOXES[1],
          kpiIndex: 1,
        },
        {
          metric_key: 'overdue_disposal_warn',
          label: '超期未处置预警',
          unit: '件',
          extracted_value: String(propOverdue),
          current_value: String(propOverdue),
          yesterday_value: '3',
          mom_change: '-33.3%',
          is_manually_edited: false,
          bbox: KPI_BBOXES[2],
          kpiIndex: 2,
        },
      ],
      table_columns: ['当日入库(批)', '出库处置(批)', '超期预警(件)', '账实一致率'],
      table_rows: [
        { unit: '市局涉案财物中心', col1: '12', col2: '9', col3: '0', rate: '100.0%', status: '正常' },
        { unit: '城中涉案财物分库', col1: '9', col2: '7', col3: '1', rate: '99.1%', status: '预警' },
        { unit: '高新涉案财物分库', col1: '7', col2: '6', col3: '0', rate: '99.6%', status: '正常' },
        { unit: '城北涉案财物分库', col1: '6', col2: '5', col3: '1', rate: '98.8%', status: '预警' },
      ],
      table_total_row: {
        unit: '全局合计',
        col1: String(propBatch),
        col2: '27',
        col3: String(propOverdue),
        rate: propMatchRate,
        status: '正常',
      },
    })
  }

  // 系统4
  list.push({
    evidence_id: `ev_${dateCompact}_sys04_001`,
    skill_id: 'skill_sys_04',
    system_name: '系统4',
    menu_path: '系统4 · 办案区运行 / 入区登记与安全监管',
    page_label: '第 1 页 · 办案区运行监控',
    target_url: `https://intranet.fz.gov/sys04/center/entry-monitor?date=${dateStr}`,
    captured_at: `${capBase}:45`,
    screenshot_size: { width: 1440, height: 900 },
    raw_api_data: {
      center_entry_count: centerEntry,
      av_sync_rate: avSyncRate,
      center_overtime_warn: centerOvertime,
    },
    metrics: [
      {
        metric_key: 'center_entry_count',
        label: '入区嫌疑人数',
        unit: '人',
        extracted_value: String(centerEntry),
        current_value: String(centerEntry),
        yesterday_value: String(centerEntry - 4),
        mom_change: '+6.9%',
        is_manually_edited: false,
        bbox: KPI_BBOXES[0],
        kpiIndex: 0,
      },
      {
        metric_key: 'av_sync_rate',
        label: '同步录音录像率',
        unit: '',
        extracted_value: avSyncRate,
        current_value: avSyncRate,
        yesterday_value: '99.6%',
        mom_change: '+0.4pt',
        is_manually_edited: false,
        bbox: KPI_BBOXES[1],
        kpiIndex: 1,
      },
      {
        metric_key: 'center_overtime_warn',
        label: '超期滞留预警',
        unit: '起',
        extracted_value: String(centerOvertime),
        current_value: String(centerOvertime),
        yesterday_value: '2',
        mom_change: '-50.0%',
        is_manually_edited: false,
        bbox: KPI_BBOXES[2],
        kpiIndex: 2,
      },
    ],
    table_columns: ['入区人数(人)', '审讯室使用(间)', '滞留预警(起)', '同步录影率'],
    table_rows: [
      { unit: '城中执法办案中心', col1: '21', col2: '8', col3: '0', rate: '100.0%', status: '正常' },
      { unit: '高新执法办案中心', col1: '17', col2: '6', col3: '0', rate: '100.0%', status: '正常' },
      { unit: '城北执法办案中心', col1: '14', col2: '5', col3: '1', rate: '100.0%', status: '预警' },
      { unit: '经开执法办案中心', col1: '10', col2: '4', col3: '0', rate: '100.0%', status: '正常' },
    ],
    table_total_row: {
      unit: '全局合计',
      col1: String(centerEntry),
      col2: '23',
      col3: String(centerOvertime),
      rate: avSyncRate,
      status: '正常',
    },
  })

  // 系统5
  list.push({
    evidence_id: `ev_${dateCompact}_sys05_001`,
    skill_id: 'skill_sys_05',
    system_name: '系统5',
    menu_path: '系统5 · 受立案巡查 / 异常警情核查台账',
    page_label: '第 1 页 · 受立案专项巡查',
    target_url: `https://intranet.fz.gov/sys05/filing/inspection?date=${dateStr}`,
    captured_at: `${capBase}:51`,
    screenshot_size: { width: 1440, height: 900 },
    raw_api_data: {
      truthful_filing_rate: filingRate,
      unfiled_warning: unfiledWarn,
      delayed_check_count: delayedCheck,
    },
    metrics: [
      {
        metric_key: 'truthful_filing_rate',
        label: '如实受案率',
        unit: '',
        extracted_value: filingRate,
        current_value: filingRate,
        yesterday_value: '98.5%',
        mom_change: '+0.4pt',
        is_manually_edited: false,
        bbox: KPI_BBOXES[0],
        kpiIndex: 0,
      },
      {
        metric_key: 'unfiled_warning',
        label: '有案不立预警',
        unit: '起',
        extracted_value: String(unfiledWarn),
        current_value: String(unfiledWarn),
        yesterday_value: '3',
        mom_change: '-33.3%',
        is_manually_edited: false,
        bbox: KPI_BBOXES[1],
        kpiIndex: 1,
      },
      {
        metric_key: 'delayed_check_count',
        label: '压案不查核查数',
        unit: '件',
        extracted_value: String(delayedCheck),
        current_value: String(delayedCheck),
        yesterday_value: '6',
        mom_change: '-16.7%',
        is_manually_edited: false,
        bbox: KPI_BBOXES[2],
        kpiIndex: 2,
      },
    ],
    table_columns: ['巡查警情(起)', '有案不立预警(起)', '压案核查(件)', '如实受案率'],
    table_rows: [
      { unit: '城中分局巡查组', col1: '36', col2: '0', col3: '1', rate: '99.4%', status: '正常' },
      { unit: '高新分局巡查组', col1: '29', col2: '1', col3: '2', rate: '98.6%', status: '待复核' },
      { unit: '城北分局巡查组', col1: '24', col2: '1', col3: '2', rate: '98.1%', status: '预警' },
      { unit: '经开分局巡查组', col1: '21', col2: '0', col3: '0', rate: '99.5%', status: '正常' },
    ],
    table_total_row: {
      unit: '全局合计',
      col1: '110',
      col2: String(unfiledWarn),
      col3: String(delayedCheck),
      rate: filingRate,
      status: '正常',
    },
  })

  // 系统6
  list.push({
    evidence_id: `ev_${dateCompact}_sys06_001`,
    skill_id: 'skill_sys_06',
    system_name: '系统6',
    menu_path: '系统6 · 质量考评 / 每日案卷评查工作台',
    page_label: '第 1 页 · 案卷质量评查',
    target_url: `https://intranet.fz.gov/sys06/review/quality-daily?date=${dateStr}`,
    captured_at: `${dateStr} 08:03:08`,
    screenshot_size: { width: 1440, height: 900 },
    raw_api_data: {
      reviewed_files: reviewCount,
      excellent_files: excellentCount,
      defect_rectified: defectFixed,
    },
    metrics: [
      {
        metric_key: 'reviewed_files',
        label: '抽查案卷数',
        unit: '卷',
        extracted_value: String(reviewCount),
        current_value: String(reviewCount),
        yesterday_value: '52',
        mom_change: '+7.7%',
        is_manually_edited: false,
        bbox: KPI_BBOXES[0],
        kpiIndex: 0,
      },
      {
        metric_key: 'excellent_files',
        label: '优秀案卷数',
        unit: '卷',
        extracted_value: String(excellentCount),
        current_value: String(excellentCount),
        yesterday_value: '38',
        mom_change: '+7.9%',
        is_manually_edited: false,
        bbox: KPI_BBOXES[1],
        kpiIndex: 1,
      },
      {
        metric_key: 'defect_rectified',
        label: '执法瑕疵整改数',
        unit: '项',
        extracted_value: String(defectFixed),
        current_value: String(defectFixed),
        yesterday_value: '14',
        mom_change: '-21.4%',
        is_manually_edited: false,
        bbox: KPI_BBOXES[2],
        kpiIndex: 2,
      },
    ],
    table_columns: ['抽查案卷(卷)', '优秀案卷(卷)', '整改闭环(项)', '优秀率'],
    table_rows: [
      { unit: '城中评查专班', col1: '18', col2: '14', col3: '3', rate: '77.8%', status: '正常' },
      { unit: '高新评查专班', col1: '15', col2: '11', col3: '3', rate: '73.3%', status: '正常' },
      { unit: '城北评查专班', col1: '13', col2: '9', col3: '4', rate: '69.2%', status: '待复核' },
      { unit: '经开评查专班', col1: '10', col2: '7', col3: '1', rate: '70.0%', status: '正常' },
    ],
    table_total_row: {
      unit: '全局合计',
      col1: String(reviewCount),
      col2: String(excellentCount),
      col3: String(defectFixed),
      rate: '73.2%',
      status: '正常',
    },
  })

  // 系统7
  list.push({
    evidence_id: `ev_${dateCompact}_sys07_001`,
    skill_id: 'skill_sys_07',
    system_name: '系统7',
    menu_path: '系统7 · 视音频监管 / 现场执法音视频关联率',
    page_label: '第 1 页 · 视音频关联审计',
    target_url: `https://intranet.fz.gov/sys07/media/bind-check?date=${dateStr}`,
    captured_at: `${dateStr} 08:03:27`,
    screenshot_size: { width: 1440, height: 900 },
    raw_api_data: {
      media_uploads: mediaUploads,
      media_bind_rate: mediaBindRate,
      media_missing_warn: mediaMissing,
    },
    metrics: [
      {
        metric_key: 'media_uploads',
        label: '视音频上传条数',
        unit: '条',
        extracted_value: String(mediaUploads),
        current_value: String(mediaUploads),
        yesterday_value: '396',
        mom_change: '+5.6%',
        is_manually_edited: false,
        bbox: KPI_BBOXES[0],
        kpiIndex: 0,
      },
      {
        metric_key: 'media_bind_rate',
        label: '警情关联率',
        unit: '',
        extracted_value: mediaBindRate,
        current_value: mediaBindRate,
        yesterday_value: '96.2%',
        mom_change: '+0.6pt',
        is_manually_edited: false,
        bbox: KPI_BBOXES[1],
        kpiIndex: 1,
      },
      {
        metric_key: 'media_missing_warn',
        label: '未按规定摄录预警',
        unit: '起',
        extracted_value: String(mediaMissing),
        current_value: String(mediaMissing),
        yesterday_value: '6',
        mom_change: '-33.3%',
        is_manually_edited: false,
        bbox: KPI_BBOXES[2],
        kpiIndex: 2,
      },
    ],
    table_columns: ['上传条数(条)', '有效关联(条)', '漏录预警(起)', '警情关联率'],
    table_rows: [
      { unit: '城中分局执法记录', col1: '132', col2: '129', col3: '1', rate: '97.7%', status: '正常' },
      { unit: '高新分局执法记录', col1: '108', col2: '105', col3: '1', rate: '97.2%', status: '正常' },
      { unit: '城北分局执法记录', col1: '96', col2: '91', col3: '2', rate: '94.8%', status: '预警' },
      { unit: '经开分局执法记录', col1: '82', col2: '80', col3: '0', rate: '97.6%', status: '正常' },
    ],
    table_total_row: {
      unit: '全局合计',
      col1: String(mediaUploads),
      col2: String(mediaUploads - 13),
      col3: String(mediaMissing),
      rate: mediaBindRate,
      status: '正常',
    },
  })

  // 系统8
  list.push({
    evidence_id: `ev_${dateCompact}_sys08_001`,
    skill_id: 'skill_sys_08',
    system_name: '系统8',
    menu_path: '系统8 · 法制审核 / 审核签批与复议应诉统计',
    page_label: '第 1 页 · 法制审核统计',
    target_url: `https://intranet.fz.gov/sys08/legal/audit-review?date=${dateStr}`,
    captured_at: `${dateStr} 08:03:49`,
    screenshot_size: { width: 1440, height: 900 },
    raw_api_data: {
      legal_review_count: legalReviewCount,
      legal_pass_rate: legalPassRate,
      reconsideration_count: reconCount,
    },
    metrics: [
      {
        metric_key: 'legal_review_count',
        label: '法制审核件数',
        unit: '件',
        extracted_value: String(legalReviewCount),
        current_value: String(legalReviewCount),
        yesterday_value: '87',
        mom_change: '+5.7%',
        is_manually_edited: false,
        bbox: KPI_BBOXES[0],
        kpiIndex: 0,
      },
      {
        metric_key: 'legal_pass_rate',
        label: '法制审核通过率',
        unit: '',
        extracted_value: legalPassRate,
        current_value: legalPassRate,
        yesterday_value: '95.1%',
        mom_change: '+0.6pt',
        is_manually_edited: false,
        bbox: KPI_BBOXES[1],
        kpiIndex: 1,
      },
      {
        metric_key: 'reconsideration_count',
        label: '行政复议应诉件',
        unit: '件',
        extracted_value: String(reconCount),
        current_value: String(reconCount),
        yesterday_value: '4',
        mom_change: '-25.0%',
        is_manually_edited: false,
        bbox: KPI_BBOXES[2],
        kpiIndex: 2,
      },
    ],
    table_columns: ['受理审核(件)', '一次通过(件)', '复议应诉(件)', '审核通过率'],
    table_rows: [
      { unit: '市局法制审核大队', col1: '31', col2: '30', col3: '1', rate: '96.8%', status: '正常' },
      { unit: '城中法制审核室', col1: '24', col2: '23', col3: '1', rate: '95.8%', status: '正常' },
      { unit: '高新法制审核室', col1: '20', col2: '19', col3: '0', rate: '95.0%', status: '正常' },
      { unit: '城北法制审核室', col1: '17', col2: '16', col3: '1', rate: '94.1%', status: '待复核' },
    ],
    table_total_row: {
      unit: '全局合计',
      col1: String(legalReviewCount),
      col2: String(legalReviewCount - 4),
      col3: String(reconCount),
      rate: legalPassRate,
      status: '正常',
    },
  })

  const source = list[0]
  const metrics = source.metrics.slice(0, 3).map((m, i) => ({
    ...m, label: legacy.metrics[i] ?? m.label, current_value: m.extracted_value, is_manually_edited: false, edited_at: undefined,
  }))
  const snapshot: EvidenceItem = {
    ...source, evidence_id: `ev_${dateCompact}_sys10_001`, skill_id: legacy.skill_id,
    system_name: legacy.system_name, menu_path: legacy.menu_path, page_label: legacy.menu_path,
    target_url: legacy.target_url, metrics, collection_mode: 'DEMO', screenshot_source: 'STATIC_HTML',
    table_columns: [metrics[0]?.label ?? '', metrics[1]?.label ?? '', metrics[2]?.label ?? '', source.table_columns[3]],
  }
  snapshot.populated_static_html = populateStaticHtmlTemplate(DEFAULT_LEGACY_STATIC_HTML_TEMPLATE, { ...snapshot, stat_date: dateStr })
  snapshot.screenshot_data_url = offlineSnapshot(snapshot.populated_static_html, metrics).dataUrl
  list.push(snapshot)
  return list
}

/** Build sample report paragraphs.
 * @param dateStr - Report date.
 * @param opts - Systems omitted in the example.
 * @returns Blocks with matching evidence references.
 */
export function buildContentBlocksForDate(
  dateStr: string,
  opts?: { omitSys3?: boolean; omitSys4?: boolean },
): ContentBlock[] {
  const dc = dateStr.replace(/-/g, '')
  const [y, m, d] = dateStr.split('-')
  const cnDate = `${y}年${Number(m)}月${Number(d)}日`

  const sys3RecoveredText = legalReportT('legalReport.data.mockData.1', { p0: dc, p1: dc, p2: dc })

  const sys3Paragraph: ContentBlock = opts?.omitSys3
    ? {
      id: `blk_${dc}_sys3`,
      type: 'paragraph',
      text: '涉案财物管理方面，{{failed:skill_sys_03:系统3:入库财物批次/账实一致率/超期未处置预警}}，请通过右侧执行流或直接点击此处重试采集，或手工核录当日台账数据。',
      recovered_text: sys3RecoveredText,
      failed_skill_id: 'skill_sys_03',
    }
    : {
      id: `blk_${dc}_sys3`,
      type: 'paragraph',
      text: sys3RecoveredText,
    }

  const sys4RecoveredText = legalReportT('legalReport.data.mockData.2', { p0: dc, p1: dc, p2: dc })

  const sys4Paragraph: ContentBlock = opts?.omitSys4
    ? {
      id: `blk_${dc}_p3`,
      type: 'paragraph',
      text: '执法办案管理中心方面，{{failed:skill_sys_04:系统4:入区嫌疑人数/同步录音录像率/超期滞留预警}}，请通过右侧执行流重新接管登录或手工补录当日办案区数据。',
      recovered_text: sys4RecoveredText,
      failed_skill_id: 'skill_sys_04',
    }
    : {
      id: `blk_${dc}_p3`,
      type: 'paragraph',
      text: sys4RecoveredText,
    }

  return [
    {
      id: `blk_${dc}_title`,
      type: 'h1',
      text: `${cnDate} 公安法制执法监督日报`,
    },
    {
      id: `blk_${dc}_h2_1`,
      type: 'h2',
      text: '一、总体执法态势与接报警情受立案情况',
    },
    {
      id: `blk_${dc}_p1`,
      type: 'paragraph',
      text: `${cnDate}，全局执法运行总体平稳有序。系统1汇总显示，当日共接报警情 {{ev_${dc}_sys01_001:total_alarm}} 起，其中受理行政案件 {{ev_${dc}_sys01_001:admin_accepted}} 件、立案刑事案件 {{ev_${dc}_sys01_001:criminal_filed}} 件，有效警情转化率达 {{ev_${dc}_sys01_001:valid_convert_rate}}。在重点类案结构中，涉诈刑事立案 {{ev_${dc}_sys01_002:telecom_fraud_cases}} 件，行政快办适用率提升至 {{ev_${dc}_sys01_002:fast_track_rate}}。`,
    },
    {
      id: `blk_${dc}_p2`,
      type: 'paragraph',
      text: `接处警与受立案巡查方面，系统2当日共核查接处警情 {{ev_${dc}_sys02_001:dispatch_total}} 起，触发处警超时预警 {{ev_${dc}_sys02_001:dispatch_overtime}} 起，现场规范处置率达到 {{ev_${dc}_sys02_001:dispatch_norm_rate}}。系统5专项巡查显示，当日全局如实受案率为 {{ev_${dc}_sys05_001:truthful_filing_rate}}，共筛查出有案不立预警 {{ev_${dc}_sys05_001:unfiled_warning}} 起、开展压案不查重点核查 {{ev_${dc}_sys05_001:delayed_check_count}} 件，均已同步下发法制督察提醒单。`,
    },
    {
      id: `blk_${dc}_h2_2`,
      type: 'h2',
      text: '二、执法办案管理中心与涉案财物闭环管理情况',
    },
    {
      id: `blk_${dc}_sys10`, type: 'paragraph',
      text: `${legacy.system_name}（${legalReportT('bridge.demo')}），${legacy.metrics[0]} {{ev_${dc}_sys10_001:total_alarm}}，${legacy.metrics[1]} {{ev_${dc}_sys10_001:admin_accepted}}，${legacy.metrics[2]} {{ev_${dc}_sys10_001:criminal_filed}}。`,
    },
    sys4Paragraph,
    sys3Paragraph,
    {
      id: `blk_${dc}_h2_3`,
      type: 'h2',
      text: '三、每日案件评查、视音频关联与法制审核情况',
    },
    {
      id: `blk_${dc}_p5`,
      type: 'paragraph',
      text: `案件质量评查持续深化。系统6当日共随机抽查在办及办结案卷 {{ev_${dc}_sys06_001:reviewed_files}} 卷，评定优秀案卷 {{ev_${dc}_sys06_001:excellent_files}} 卷，推动完成执法瑕疵整改闭环 {{ev_${dc}_sys06_001:defect_rectified}} 项。系统7数据显示，当日共上传现场执法视音频 {{ev_${dc}_sys07_001:media_uploads}} 条，警情关联率达 {{ev_${dc}_sys07_001:media_bind_rate}}，发现未按规定摄录预警 {{ev_${dc}_sys07_001:media_missing_warn}} 起。`,
    },
    {
      id: `blk_${dc}_p6`,
      type: 'paragraph',
      text: `法制审核把关严密，系统8当日共受理法制审核案件 {{ev_${dc}_sys08_001:legal_review_count}} 件，一次审核通过率达到 {{ev_${dc}_sys08_001:legal_pass_rate}}；同期新增行政复议与应诉案件 {{ev_${dc}_sys08_001:reconsideration_count}} 件，法制支队已指派专人跟进答辩与出庭应诉准备。`,
    },
    {
      id: `blk_${dc}_h2_4`,
      type: 'h2',
      text: '四、重点执法风险预警与当日督办建议',
    },
    {
      id: `blk_${dc}_p7`,
      type: 'paragraph',
      text: '一是聚焦城北分局接处警超时预警与现场视音频漏录问题，由片区巡查法制员于当日 16:00 前完成逐案回溯核查；二是紧盯办案中心超期滞留与受立案预警工单，严格落实“日清日结”闭环整改机制，确保执法质量指标稳步提升。',
    },
  ]
}

/** Build example collection logs.
 * @param dateStr - Report date.
 * @param evidences - Captured example pages.
 * @param mode - Scenario for execution status.
 * @returns Execution records for enabled rules.
 */
export function buildExecutionsForEvidences(
  dateStr: string,
  evidences: EvidenceItem[],
  mode: 'COMPLETED' | 'PARTIAL_SYS3_FAIL' | 'COLLECTING' | 'FAILED',
): SkillExecution[] {
  const activeSkills = INITIAL_SYSTEM_SKILLS.filter(skill => skill.enabled)
  return activeSkills.map((sk, idx) => {
    const ev = evidences.find(e => e.skill_id === sk.skill_id)
    if (mode === 'FAILED') {
      return {
        skill_id: sk.skill_id,
        system_name: sk.system_name,
        status: 'FAILED',
        duration_ms: 15000,
        executed_at: `${dateStr} 08:02:${String(10 + idx).padStart(2, '0')}`,
        intercept_api: sk.intercept_api,
        extracted_count: 0,
        error_msg: idx === 0 ? '本地数字证书会话过期，接口返回 401 Unauthorized' : '前置鉴权校验失败，任务中止',
      }
    }
    if (mode === 'COLLECTING') {
      if (idx < 3) {
        return {
          skill_id: sk.skill_id,
          system_name: sk.system_name,
          status: 'SUCCESS',
          duration_ms: Math.round(sk.last_duration_s * 1000),
          executed_at: `${dateStr} 14:20:${String(10 + idx * 4).padStart(2, '0')}`,
          intercept_api: sk.intercept_api,
          extracted_count: ev ? ev.metrics.length : 3,
          raw_summary: ev?.raw_api_data,
        }
      }
      if (idx < 5) {
        return {
          skill_id: sk.skill_id,
          system_name: sk.system_name,
          status: 'RUNNING',
          duration_ms: 2100,
          executed_at: `${dateStr} 14:20:24`,
          intercept_api: sk.intercept_api,
          extracted_count: 0,
        }
      }
      return {
        skill_id: sk.skill_id,
        system_name: sk.system_name,
        status: 'PENDING',
        duration_ms: 0,
        executed_at: '-',
        intercept_api: sk.intercept_api,
        extracted_count: 0,
      }
    }
    if (mode === 'PARTIAL_SYS3_FAIL' && sk.skill_id === 'skill_sys_03') {
      return {
        skill_id: sk.skill_id,
        system_name: sk.system_name,
        status: 'FAILED',
        duration_ms: 15020,
        executed_at: `${dateStr} 08:06:15`,
        intercept_api: sk.intercept_api,
        extracted_count: 0,
        error_msg: '页面 DOM 节点 (.ledger-summary-table) 渲染超时（15000ms），截图任务已熔断隔离',
      }
    }
    return {
      skill_id: sk.skill_id,
      system_name: sk.system_name,
      status: 'SUCCESS',
      duration_ms: Math.round(sk.last_duration_s * 1000),
      executed_at: `${dateStr} 08:02:${String(14 + idx * 6).padStart(2, '0')}`,
      intercept_api: sk.intercept_api,
      extracted_count: ev ? ev.metrics.length : 3,
      raw_summary: ev?.raw_api_data,
    }
  })
}

/** Seed the workbench on first use.
 * @returns Example reports for each supported state.
 */
export function createInitialReports(): DailyReportTask[] {
  const ev09 = buildEvidencesForDate('2026-12-09', { editedMetric: true, seedShift: 0 })
  const ev08 = buildEvidencesForDate('2026-12-08', { omitSys3: true, seedShift: -1 })
  const ev07 = buildEvidencesForDate('2026-12-07', { seedShift: -2 }).slice(0, 3)
  const ev05 = buildEvidencesForDate('2026-12-05', { seedShift: 1 })
  const ev04 = buildEvidencesForDate('2026-12-04', { seedShift: -1 })

  return [
    {
      report_id: 'rpt_20261209',
      title: '2026-12-09 公安法制执法监督日报',
      stat_date: '2026-12-09',
      status: 'COMPLETED',
      trigger_type: 'SCHEDULED',
      created_at: '2026-12-09 08:05:12',
      updated_at: '2026-12-09 08:26:11',
      is_viewed: false,
      template_name: '《公安法制执法监督日报编制规范 v2.1》',
      auth_channel_verified_at: '2026-12-09 07:55:18',
      skill_executions: buildExecutionsForEvidences('2026-12-09', ev09, 'COMPLETED'),
      evidences: ev09,
      content_blocks: buildContentBlocksForDate('2026-12-09'),
    },
    {
      report_id: 'rpt_20261208',
      title: '2026-12-08 公安法制执法监督日报',
      stat_date: '2026-12-08',
      status: 'PARTIAL_SUCCESS',
      trigger_type: 'SCHEDULED',
      created_at: '2026-12-08 08:06:40',
      updated_at: '2026-12-08 08:06:40',
      is_viewed: false,
      template_name: '《公安法制执法监督日报编制规范 v2.1》',
      auth_channel_verified_at: '2026-12-08 07:55:02',
      skill_executions: buildExecutionsForEvidences('2026-12-08', ev08, 'PARTIAL_SYS3_FAIL'),
      evidences: ev08,
      content_blocks: buildContentBlocksForDate('2026-12-08', { omitSys3: true }),
    },
    {
      report_id: 'rpt_20261207',
      title: '2026-12-07 公安法制执法监督日报',
      stat_date: '2026-12-07',
      status: 'COLLECTING',
      trigger_type: 'MANUAL',
      created_at: '2026-12-07 14:20:01',
      updated_at: '2026-12-07 14:20:24',
      is_viewed: true,
      template_name: '《公安法制执法监督日报编制规范 v2.1》',
      auth_channel_verified_at: '2026-12-07 14:19:40',
      skill_executions: buildExecutionsForEvidences('2026-12-07', ev07, 'COLLECTING'),
      evidences: ev07,
      content_blocks: buildContentBlocksForDate('2026-12-07'),
    },
    {
      report_id: 'rpt_20261206',
      title: '2026-12-06 公安法制执法监督日报',
      stat_date: '2026-12-06',
      status: 'FAILED',
      trigger_type: 'SCHEDULED',
      created_at: '2026-12-06 08:02:15',
      updated_at: '2026-12-06 08:02:15',
      is_viewed: true,
      template_name: '《公安法制执法监督日报编制规范 v2.1》',
      auth_channel_verified_at: '2026-12-05 18:10:00（已过期）',
      skill_executions: buildExecutionsForEvidences('2026-12-06', [], 'FAILED'),
      evidences: [],
      content_blocks: [],
    },
    {
      report_id: 'rpt_20261205',
      title: '2026-12-05 公安法制执法监督日报',
      stat_date: '2026-12-05',
      status: 'COMPLETED',
      trigger_type: 'SCHEDULED',
      created_at: '2026-12-05 08:04:55',
      updated_at: '2026-12-05 08:04:55',
      is_viewed: true,
      is_archived: true,
      archived_at: '2026-12-05 09:12:30',
      template_name: '《公安法制执法监督日报编制规范 v2.1》',
      auth_channel_verified_at: '2026-12-05 07:55:10',
      skill_executions: buildExecutionsForEvidences('2026-12-05', ev05, 'COMPLETED'),
      evidences: ev05,
      content_blocks: buildContentBlocksForDate('2026-12-05'),
    },
    {
      report_id: 'rpt_20261204',
      title: '2026-12-04 公安法制执法监督日报',
      stat_date: '2026-12-04',
      status: 'COMPLETED',
      trigger_type: 'SCHEDULED',
      created_at: '2026-12-04 08:05:03',
      updated_at: '2026-12-04 08:05:03',
      is_viewed: true,
      is_archived: true,
      archived_at: '2026-12-04 09:05:18',
      template_name: '《公安法制执法监督日报编制规范 v2.1》',
      auth_channel_verified_at: '2026-12-04 07:55:04',
      skill_executions: buildExecutionsForEvidences('2026-12-04', ev04, 'COMPLETED'),
      evidences: ev04,
      content_blocks: buildContentBlocksForDate('2026-12-04'),
    },
  ]
}
