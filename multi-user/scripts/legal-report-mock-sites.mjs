#!/usr/bin/env node
/**
 * 零外部依赖的多源内网模拟业务网站集群（用于法制报告智能体端到端测试）。
 *
 * 同时在 4 个独立端口启动 4 个不同业务站点，分别模拟：
 *   - 端口 18101（站点 1）：免登录现代内网网页（dsh-client-browser 自动打开并真实截图）
 *   - 端口 18102（站点 2）：账号密码 + 图形验证码登录网页（dsh-client-browser 人工接管登录并真实截图）
 *   - 端口 18103（站点 3）：老旧 IE / U盾系统 A（用户端直取 JSON 接口 + 填充专属静态 HTML 生成截图）
 *   - 端口 18104（站点 4）：老旧 IE / U盾系统 B（用户端直取 DWR/HTML 表格接口 + 模拟 U盾会话拦截与恢复）
 *
 * 用法：
 *   node multi-user/scripts/legal-report-mock-sites.mjs [--host 0.0.0.0] [--base-port 18101] [--no-strict-ukey]
 */
import http from 'node:http'

function parseArgs(argv) {
  let host = '0.0.0.0'
  let basePort = 18101
  let strictUkeySite4 = true
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--host' && argv[i + 1]) host = argv[++i]
    else if (arg === '--base-port' && argv[i + 1]) basePort = Number(argv[++i]) || 18101
    else if (arg === '--no-strict-ukey') strictUkeySite4 = false
  }
  return { host, basePort, strictUkeySite4 }
}

function parseCookies(req) {
  const out = {}
  const raw = req.headers.cookie || ''
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=')
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim())
  }
  return out
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = []
    req.on('data', c => chunks.push(c))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
  })
}

function dateOffset(dateStr) {
  const m = /(\d{4})-(\d{2})-(\d{2})/.exec(dateStr || '')
  if (!m) return 0
  return (Number(m[3]) % 7) - 3
}

function sendHtml(res, status, html, extraHeaders = {}) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...extraHeaders })
  res.end(html)
}

function sendJson(res, status, data, extraHeaders = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extraHeaders })
  res.end(JSON.stringify(data))
}

/** 站点 1：免登录现代内网网页（警情与受立案总览系统） */
function createSite1() {
  return http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://site1.local')
    const date = url.searchParams.get('date') || new Date().toISOString().slice(0, 10)
    const d = dateOffset(date)
    const totalAlarm = 136 + d * 4
    const adminCases = 49 + d * 2
    const crimCases = 87 + d * 2
    const convertRate = `${(95.2 + d * 0.2).toFixed(1)}%`

    if (url.pathname === '/api/v2/sys01/daily-case-summary') {
      return sendJson(res, 200, {
        stat_date: date,
        total_alarm: totalAlarm,
        admin_accepted: adminCases,
        criminal_filed: crimCases,
        valid_convert_rate: convertRate,
      })
    }

    const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>警情与受立案总览系统（模拟站点1）</title>
<style>
*{box-sizing:border-box}body{margin:0;width:1440px;height:900px;background:#f0f5fb;color:#172b4d;font:16px "Noto Sans CJK SC","Microsoft YaHei",sans-serif}
header{background:#0f4c81;color:#fff;padding:18px 36px;display:flex;justify-content:space-between;align-items:center}
header h1{margin:0;font-size:24px}
.sub{padding:10px 36px;background:#fff;border-bottom:1px solid #d4dfec;display:flex;justify-content:space-between;font-size:14px;color:#4a5d75}
.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:18px;padding:24px 36px}
.card{background:#fff;border:1px solid #cfdceb;border-radius:6px;padding:18px 22px}
.card .label{color:#5a6b82;font-size:14px;margin-bottom:8px}
.card .val{font-size:32px;font-weight:700;color:#0f4c81}
table{width:1368px;margin:0 36px;border-collapse:collapse;background:#fff}
th,td{border:1px solid #d0ddea;padding:12px 14px;text-align:center}
th{background:#e3eefb;color:#123862}
tfoot td{background:#fff5da;font-weight:700}
</style></head><body>
<header><h1>警情与受立案总览系统（内网模拟站点 #1）</h1><span>统计日期：${date}</span></header>
<div class="sub"><span>执法总览 / 每日警情与受立案统计</span><span>运行状态：免交互网页直连（由 dsh-client-browser 真实浏览截图）</span></div>
<div class="cards" id="case-kpi">
  <div class="card"><div class="label">接报警情数</div><div class="val">${totalAlarm}</div></div>
  <div class="card"><div class="label">受理行政案件</div><div class="val">${adminCases}</div></div>
  <div class="card"><div class="label">立案刑事案件</div><div class="val">${crimCases}</div></div>
  <div class="card"><div class="label">有效警情转化率</div><div class="val">${convertRate}</div></div>
</div>
<table>
  <thead><tr><th>办案单位</th><th>接报警情数</th><th>受理行政案件</th><th>立案刑事案件</th><th>有效警情转化率</th></tr></thead>
  <tbody>
    <tr><td>城东分局</td><td>${Math.round(totalAlarm * 0.34)}</td><td>${Math.round(adminCases * 0.34)}</td><td>${Math.round(crimCases * 0.34)}</td><td>96.1%</td></tr>
    <tr><td>城西分局</td><td>${Math.round(totalAlarm * 0.28)}</td><td>${Math.round(adminCases * 0.29)}</td><td>${Math.round(crimCases * 0.28)}</td><td>94.8%</td></tr>
    <tr><td>开发区分局</td><td>${Math.round(totalAlarm * 0.22)}</td><td>${Math.round(adminCases * 0.22)}</td><td>${Math.round(crimCases * 0.22)}</td><td>95.5%</td></tr>
    <tr><td>高新分局</td><td>${totalAlarm - Math.round(totalAlarm * 0.34) - Math.round(totalAlarm * 0.28) - Math.round(totalAlarm * 0.22)}</td><td>${adminCases - Math.round(adminCases * 0.34) - Math.round(adminCases * 0.29) - Math.round(adminCases * 0.22)}</td><td>${crimCases - Math.round(crimCases * 0.34) - Math.round(crimCases * 0.28) - Math.round(crimCases * 0.22)}</td><td>94.4%</td></tr>
  </tbody>
  <tfoot><tr><td>合计</td><td>${totalAlarm}</td><td>${adminCases}</td><td>${crimCases}</td><td>${convertRate}</td></tr></tfoot>
</table>
<script>
fetch('/api/v2/sys01/daily-case-summary?date=${encodeURIComponent(date)}')
  .then(r => r.json())
  .then(() => { const d = document.createElement('div'); d.id = 'case-ready'; document.body.appendChild(d); });
</script>
</body></html>`
    sendHtml(res, 200, html)
  })
}

/** 站点 2：账号密码 + 图形验证码登录系统（执法办案中心监管系统） */
function createSite2() {
  const captchaCode = '7K9P'
  return http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://site2.local')
    const cookies = parseCookies(req)

    if (url.pathname === '/logout') {
      res.writeHead(302, { 'Set-Cookie': 'center_sid=; Path=/; Max-Age=0', Location: '/login' })
      return res.end()
    }

    if (url.pathname === '/login' && req.method === 'POST') {
      const form = new URLSearchParams(await readBody(req))
      const user = (form.get('username') || '').trim()
      const pass = (form.get('password') || '').trim()
      const cap = (form.get('captcha') || '').trim().toUpperCase()
      const next = form.get('next') || '/center/monitor'
      if (user === 'admin' && pass === 'Fz@2026' && cap === captchaCode) {
        res.writeHead(302, {
          'Set-Cookie': 'center_sid=ok; Path=/; HttpOnly',
          Location: next.startsWith('/') ? next : '/center/monitor',
        })
        return res.end()
      }
      return sendHtml(res, 200, renderLogin2(next, '账号、密码或验证码错误（测试账号 admin / Fz@2026 / 验证码 7K9P）', captchaCode))
    }

    if (url.pathname === '/login') {
      const next = url.searchParams.get('next') || '/center/monitor'
      return sendHtml(res, 200, renderLogin2(next, '', captchaCode))
    }

    if (cookies.center_sid !== 'ok') {
      res.writeHead(302, { Location: `/login?next=${encodeURIComponent(url.pathname + url.search)}` })
      return res.end()
    }

    const date = url.searchParams.get('date') || new Date().toISOString().slice(0, 10)
    const d = dateOffset(date)
    const entryCount = 68 + d * 3
    const avRate = '99.6%'
    const overtime = Math.max(0, 2 + (d % 2))

    if (url.pathname === '/api/v2/sys04/center-metrics') {
      return sendJson(res, 200, {
        stat_date: date,
        center_entry_count: entryCount,
        av_sync_rate: avRate,
        center_overtime_warn: overtime,
      })
    }

    const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>执法办案中心运行监管系统（模拟站点2）</title>
<style>
*{box-sizing:border-box}body{margin:0;width:1440px;height:900px;background:#eef3f8;color:#172b4d;font:16px "Noto Sans CJK SC","Microsoft YaHei",sans-serif}
header{background:#1c3d6e;color:#fff;padding:18px 36px;display:flex;justify-content:space-between;align-items:center}
header h1{margin:0;font-size:24px}
.bar{padding:10px 36px;background:#fff;border-bottom:1px solid #d4dfec;display:flex;justify-content:space-between;font-size:14px}
.cards{display:grid;grid-template-columns:repeat(3,1fr);gap:22px;padding:24px 36px}
.card{background:#fff;border:1px solid #cbd9e8;border-top:4px solid #1c3d6e;border-radius:6px;padding:20px 24px}
.card .label{color:#53667e;font-size:15px;margin-bottom:8px}
.card .val{font-size:34px;font-weight:700;color:#1c3d6e}
table{width:1368px;margin:0 36px;border-collapse:collapse;background:#fff}
th,td{border:1px solid #ccdbe9;padding:12px 14px;text-align:center}
th{background:#dfebf9;color:#12345d}
tfoot td{background:#fff5d9;font-weight:700}
</style></head><body>
<header><h1>执法办案中心运行监管系统（内网模拟站点 #2）</h1><span>已登录：admin · 统计日期：${date} · <a href="/logout" style="color:#ffd980">退出登录</a></span></header>
<div class="bar"><span>办案区运行 / 入区登记与安全监管</span><span>鉴权方式：账号密码 + 图形验证码（通过 dsh-client-browser 人工接管完成登录）</span></div>
<div class="cards">
  <div class="card"><div class="label">入区嫌疑人数</div><div class="val">${entryCount}</div></div>
  <div class="card"><div class="label">同步录音录像率</div><div class="val">${avRate}</div></div>
  <div class="card"><div class="label">超期滞留预警</div><div class="val">${overtime}</div></div>
</div>
<table>
  <thead><tr><th>办案中心</th><th>入区嫌疑人数</th><th>同步录音录像率</th><th>超期滞留预警</th><th>运行状态</th></tr></thead>
  <tbody>
    <tr><td>市局第一办案中心</td><td>${Math.round(entryCount * 0.4)}</td><td>100.0%</td><td>0</td><td>正常</td></tr>
    <tr><td>城东办案中心</td><td>${Math.round(entryCount * 0.35)}</td><td>99.2%</td><td>${overtime}</td><td>${overtime > 0 ? '预警' : '正常'}</td></tr>
    <tr><td>城西办案中心</td><td>${entryCount - Math.round(entryCount * 0.4) - Math.round(entryCount * 0.35)}</td><td>99.6%</td><td>0</td><td>正常</td></tr>
  </tbody>
  <tfoot><tr><td>合计</td><td>${entryCount}</td><td>${avRate}</td><td>${overtime}</td><td>已核验</td></tr></tfoot>
</table>
<script>
fetch('/api/v2/sys04/center-metrics?date=${encodeURIComponent(date)}')
  .then(r => r.json())
  .then(() => { const d = document.createElement('div'); d.id = 'center-ready'; document.body.appendChild(d); });
</script>
</body></html>`
    sendHtml(res, 200, html)
  })
}

function renderLogin2(next, error, captchaCode) {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>统一身份认证 · 执法办案中心系统</title>
<style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#102a4c;font:15px "Noto Sans CJK SC","Microsoft YaHei",sans-serif}
.box{width:420px;background:#fff;border-radius:8px;padding:30px 32px;box-shadow:0 16px 40px rgba(0,0,0,.3)}
h2{margin:0 0 6px;color:#12345d;font-size:21px}
.hint{background:#eef5ff;border:1px solid #b9d4ff;color:#1d4ed8;padding:10px 12px;border-radius:6px;font-size:13px;margin:12px 0 18px}
.err{background:#fff1f0;border:1px solid #ffa39e;color:#cf1322;padding:8px 12px;border-radius:6px;font-size:13px;margin-bottom:14px}
label{display:block;font-weight:600;margin:12px 0 6px;color:#334155}
input{width:100%;height:38px;padding:0 12px;border:1px solid #cbd5e1;border-radius:6px;font-size:14px;box-sizing:border-box}
.cap-row{display:flex;gap:10px;align-items:center}
button{width:100%;height:40px;margin-top:20px;background:#165dff;color:#fff;border:0;border-radius:6px;font-size:15px;font-weight:600;cursor:pointer}
</style></head><body>
<form class="box" method="POST" action="/login">
  <h2>执法办案中心运行监管系统</h2>
  <div class="hint">测试环境模拟登录：账号 <b>admin</b> ｜ 密码 <b>Fz@2026</b> ｜ 验证码 <b>${captchaCode}</b></div>
  ${error ? `<div class="err">${error}</div>` : ''}
  <input type="hidden" name="next" value="${next.replace(/"/g, '&quot;')}">
  <label for="u">登录账号</label>
  <input id="u" name="username" type="text" placeholder="admin" required>
  <label for="p">登录密码</label>
  <input id="p" name="password" type="password" placeholder="Fz@2026" required>
  <label for="c">图形验证码</label>
  <div class="cap-row">
    <input id="c" name="captcha" type="text" placeholder="${captchaCode}" required>
    <svg width="110" height="38" viewBox="0 0 110 38"><rect width="110" height="38" rx="4" fill="#edf4ff" stroke="#bfd6f6"/><text x="16" y="27" font-size="22" font-weight="700" font-family="monospace" fill="#123c7b" letter-spacing="4">${captchaCode}</text></svg>
  </div>
  <button type="submit">登录系统</button>
</form></body></html>`
}

/** 站点 3：老旧 IE / U盾系统 A（涉案财物台账 · JSON 接口直取） */
function createSite3() {
  let requireUkeyCookie = false
  return http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://site3.local')
    const cookies = parseCookies(req)

    if (url.pathname === '/ukey-login') {
      res.writeHead(302, { 'Set-Cookie': 'ukey_prop=valid; Path=/', Location: '/property/ledger.jsp' })
      return res.end()
    }
    if (url.pathname === '/ukey-logout') {
      res.writeHead(302, { 'Set-Cookie': 'ukey_prop=; Path=/; Max-Age=0', Location: '/property/ledger.jsp' })
      return res.end()
    }
    if (url.pathname === '/toggle-strict') {
      requireUkeyCookie = !requireUkeyCookie
      res.writeHead(302, { Location: '/property/ledger.jsp' })
      return res.end()
    }

    if (url.pathname === '/api/property/daily-stat') {
      if ((requireUkeyCookie || url.searchParams.get('strict_ukey') === '1') && cookies.ukey_prop !== 'valid') {
        return sendJson(res, 403, { error: 'UKEY_REQUIRED', message: '未检测到有效的涉案财物系统 U 盾证书会话' })
      }
      const date = url.searchParams.get('date') || new Date().toISOString().slice(0, 10)
      const d = dateOffset(date)
      const batches = 38 + d * 2
      const matchRate = '99.5%'
      const overdue = Math.max(0, 1 + (d % 2))
      return sendJson(res, 200, {
        stat_date: date,
        source: 'legacy-ie-property-json-api',
        metrics: {
          property_batch_in: batches,
          ledger_match_rate: matchRate,
          overdue_disposal_warn: overdue,
        },
        rows: [
          { unit: '城东财物库', 入库财物批次: 15, 账实一致率: '100.0%', 超期未处置预警: 0, 核验状态: '一致' },
          { unit: '城西财物库', 入库财物批次: 13, 账实一致率: '99.1%', 超期未处置预警: overdue, 核验状态: overdue ? '预警' : '一致' },
          { unit: '开发区财物库', 入库财物批次: batches - 28, 账实一致率: '99.4%', 超期未处置预警: 0, 核验状态: '一致' },
        ],
        total: { unit: '合计', 入库财物批次: batches, 账实一致率: matchRate, 超期未处置预警: overdue, 核验状态: '已核验' },
      })
    }

    const logged = cookies.ukey_prop === 'valid'
    sendHtml(res, 200, `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>涉案财物管理老系统（IE/U盾模拟站点3）</title>
<style>body{font:15px "Microsoft YaHei",sans-serif;max-width:760px;margin:40px auto;padding:0 20px;color:#1e293b}
.card{border:1px solid #cbd5e1;border-radius:8px;padding:24px;background:#f8fafc}
.btn{display:inline-block;padding:8px 16px;border-radius:6px;text-decoration:none;margin-right:10px;font-weight:600}
.primary{background:#165dff;color:#fff}.ghost{background:#e2e8f0;color:#1e293b}</style></head><body>
<div class="card">
  <h2>涉案财物管理老系统（模拟站点 #3 · 仅 IE / U 盾）</h2>
  <p>本页面模拟老旧 ActiveX/IE 系统：服务端 Linux Chromium 无法直接打开该系统截图，需由<b>用户浏览器端扩展</b>直取 <code>/api/property/daily-stat?date=YYYY-MM-DD</code> JSON 数据，并在 DSH 填充到预置的涉案财物静态 HTML 模板生成截图。</p>
  <p>当前浏览器 U 盾会话状态：<b>${logged ? '已插入 U 盾并登录' : '未登录'}</b> ｜ 严格 U 盾校验：<b>${requireUkeyCookie ? '已开启（未登录返回 403）' : '关闭（装扩展即可直取）'}</b></p>
  <p>
    <a class="btn primary" href="/ukey-login">模拟插入 U 盾并登录</a>
    <a class="btn ghost" href="/ukey-logout">模拟拔出 U 盾</a>
    <a class="btn ghost" href="/toggle-strict">${requireUkeyCookie ? '关闭严格校验' : '开启严格 U 盾校验（测试 403 拦截）'}</a>
  </p>
</div></body></html>`)
  })
}

/** 站点 4：老旧 IE / U盾系统 B（全量案件服务监管老系统 · DWR/HTML 表格接口直取） */
function createSite4(initialStrict) {
  let requireUkeyCookie = initialStrict
  return http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://site4.local')
    const cookies = parseCookies(req)

    if (url.pathname === '/ukey-login') {
      res.writeHead(302, { 'Set-Cookie': 'ukey_case=valid; Path=/', Location: '/WLZFBA/tongji/tj_zfbaypdd' })
      return res.end()
    }
    if (url.pathname === '/ukey-logout') {
      res.writeHead(302, { 'Set-Cookie': 'ukey_case=; Path=/; Max-Age=0', Location: '/WLZFBA/tongji/tj_zfbaypdd' })
      return res.end()
    }
    if (url.pathname === '/toggle-strict') {
      requireUkeyCookie = !requireUkeyCookie
      res.writeHead(302, { Location: '/WLZFBA/tongji/tj_zfbaypdd' })
      return res.end()
    }

    if (url.pathname === '/WLZFBA/dwr/call/plaincall/TjDwrJS.tj_zfbaypdq_jcj.dwr') {
      const body = req.method === 'POST' ? await readBody(req) : ''
      if (requireUkeyCookie && cookies.ukey_case !== 'valid') {
        return sendHtml(res, 403, '<html><body><h3>请插入公安数字证书 U 盾登录后再查询统计表</h3><input type="password" name="ukeyPin"></body></html>')
      }
      const m = /c0-e3=string:(\d{4}-\d{2}-\d{2})/.exec(body)
      const date = m?.[1] || url.searchParams.get('date') || new Date().toISOString().slice(0, 10)
      const d = dateOffset(date)
      const alarm = 152 + d * 5
      const admin = 54 + d * 2
      const crim = 31 + d
      const table = `<table><tr><th>单位</th><th>接报警情</th><th>行政受案</th><th>刑事受案</th><th>核查状态</th></tr>` +
        `<tr><td>市局直属</td><td>58</td><td>21</td><td>12</td><td>一致</td></tr>` +
        `<tr><td>城东分局</td><td>52</td><td>18</td><td>11</td><td>一致</td></tr>` +
        `<tr><td>城西分局</td><td>${alarm - 110}</td><td>${admin - 39}</td><td>${crim - 23}</td><td>一致</td></tr>` +
        `<tr><td>总计</td><td>${alarm}</td><td>${admin}</td><td>${crim}</td><td>已核验</td></tr></table>`
      const dwr = `//#DWR-INSERT\n//#DWR-REPLY\ndwr.engine._remoteHandleCallback('0','0','${table.replaceAll('<', '\\u003c').replaceAll('>', '\\u003e')}');`
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' })
      return res.end(dwr)
    }

    const logged = cookies.ukey_case === 'valid'
    sendHtml(res, 200, `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>全量案件服务监管老系统（IE/U盾模拟站点4）</title>
<style>body{font:15px "Microsoft YaHei",sans-serif;max-width:760px;margin:40px auto;padding:0 20px;color:#1e293b}
.card{border:1px solid #cbd5e1;border-radius:8px;padding:24px;background:#f8fafc}
.btn{display:inline-block;padding:8px 16px;border-radius:6px;text-decoration:none;margin-right:10px;font-weight:600}
.primary{background:#b22222;color:#fff}.ghost{background:#e2e8f0;color:#1e293b}</style></head><body>
<div class="card">
  <h2>全量案件服务监管老系统（模拟站点 #4 · 仅 IE / U 盾 · DWR 接口）</h2>
  <p>本站点模拟真实老旧 DWR 业务系统：默认开启 <b>U 盾登录态校验</b>。若未在此浏览器点击下方「模拟插入 U 盾并登录」，DSH 将收到 403 并自动弹出 U 盾登录引导窗；点击登录后再回 DSH 点「已就绪，重新请求接口」，即可由用户浏览器带登录 Cookie 获取 DWR 表格数据，并填充预置静态 HTML 模板生成截图。</p>
  <p>当前浏览器 U 盾会话状态：<b>${logged ? '已插入 U 盾并登录' : '未登录（调用接口将返回 403）'}</b> ｜ 严格 U 盾校验：<b>${requireUkeyCookie ? '已开启' : '已关闭'}</b></p>
  <p>
    <a class="btn primary" href="/ukey-login">模拟插入 U 盾并登录</a>
    <a class="btn ghost" href="/ukey-logout">模拟拔出 U 盾</a>
    <a class="btn ghost" href="/toggle-strict">${requireUkeyCookie ? '关闭严格校验' : '开启严格 U 盾校验'}</a>
  </p>
</div></body></html>`)
  })
}

const { host, basePort, strictUkeySite4 } = parseArgs(process.argv.slice(2))
const servers = [
  { port: basePort, name: '站点1（免登录网页）', server: createSite1() },
  { port: basePort + 1, name: '站点2（账密+验证码登录网页）', server: createSite2() },
  { port: basePort + 2, name: '站点3（老旧 IE/U盾 JSON 接口）', server: createSite3() },
  { port: basePort + 3, name: '站点4（老旧 IE/U盾 DWR 接口）', server: createSite4(strictUkeySite4) },
]

for (const item of servers) {
  item.server.listen(item.port, host, () => {
    console.log(`[legal-mock] ${item.name} listening on http://${host}:${item.port}`)
  })
}

function shutdown() {
  for (const item of servers) item.server.close()
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
