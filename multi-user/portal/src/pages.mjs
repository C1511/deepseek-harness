/** 政务风页面模板：登录、启动中、错误、修改口令。样式与脚本内联，素材由门户同源提供，无外网依赖。 */
import { config } from './config.mjs'

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/** 把值安全地嵌进内联脚本。 */
function scriptJson(value) {
  return JSON.stringify(value).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e')
}

const FAVICON = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Cpath d='M16 2 29 6v11c0 7.5-5.5 12-13 14C8.5 29 3 24.5 3 17V6z' fill='%230B3B6F'/%3E%3Cpath d='M16 8.5l1.4 3.4 3.6.2-2.8 2.3.9 3.5-3.1-1.9-3.1 1.9.9-3.5-2.8-2.3 3.6-.2z' fill='%23F2D68A'/%3E%3C/svg%3E"

/** 警徽标识：郴州市公安局官方警徽（PNG），页面与静态稿统一使用。 */
const POLICE_BADGE = '<img class="emblem" src="/assets/police-badge.png" alt="警徽" />'

const BASE_CSS = `
:root {
  --gov-blue: #0B3B6F;
  --gov-blue-dark: #082E57;
  --gov-blue-light: #14518F;
  --gov-red: #A61B29;
  --gold: #D9C08A;
  --bg: #EDF1F6;
  --panel: #FFFFFF;
  --text: #1B2838;
  --text-2: #3E4C5E;
  --muted: #5B6675;
  --muted-2: #8A95A5;
  --line: #D7DFE9;
  --field: #FAFBFD;
  --ok: #1E7A4C;
  --err: #A61B29;
  --radius: 4px;
}
* { box-sizing: border-box; }
html, body { height: 100%; }
body {
  margin: 0;
  min-height: 100vh;
  background: var(--bg);
  color: var(--text);
  font-family: "Microsoft YaHei", "PingFang SC", "Source Han Sans SC", "Noto Sans CJK SC", "Hiragino Sans GB", sans-serif;
  font-size: 14px;
  line-height: 1.6;
  -webkit-font-smoothing: antialiased;
  display: flex;
  flex-direction: column;
}
.top-rule { height: 3px; background: var(--gov-red); flex: 0 0 auto; }
a { color: var(--gov-blue); text-decoration: none; }
a:hover { text-decoration: underline; }
button, input { font-family: inherit; }
button:focus-visible, a:focus-visible, input:focus-visible, img:focus-visible {
  outline: 2px solid var(--gov-blue);
  outline-offset: 2px;
}
html[data-legacy-focus] body :focus { outline: none; }
html[data-legacy-focus] body input:focus { border-color: var(--muted); box-shadow: none; }
html[data-legacy-focus="keyboard"] body :focus { outline: 1px dashed var(--muted); outline-offset: 2px; }
.gov-footer {
  flex: 0 0 auto;
  padding: 0 24px 24px;
  text-align: center;
  font-size: 12px;
  color: #6B7686;
}
.gov-footer .row {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  align-items: center;
  margin: -7px;
}
.gov-footer .row > * { margin: 7px; }
.gov-footer .sep { width: 1px; height: 11px; background: #C6CFDB; }
.gov-footer .muted { color: #8A95A5; }
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 132px;
  height: 40px;
  padding: 0 20px;
  border-radius: var(--radius);
  font-size: 14px;
  letter-spacing: 1px;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s, color 0.15s;
}
.btn-primary { border: 1px solid var(--gov-blue); background: var(--gov-blue); color: #fff; }
.btn-primary:hover { background: var(--gov-blue-light); border-color: var(--gov-blue-light); text-decoration: none; }
.btn-ghost { border: 1px solid #C9D6E6; background: #fff; color: var(--gov-blue); }
.btn-ghost:hover { background: #F2F6FB; border-color: #AFC1D6; text-decoration: none; }
.header-bar { background: var(--panel); border-bottom: 1px solid #DCE3EC; flex: 0 0 auto; }
.header-inner {
  max-width: 1120px;
  margin: 0 auto;
  padding: 14px 24px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.brand { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 12px; min-width: 0; }
.emblem {
  width: 48px; height: 48px; flex: 0 0 48px;
  display: grid; place-items: center;
  filter: drop-shadow(0 2px 4px rgba(12, 40, 74, 0.18));
  user-select: none;
}
.emblem img { width: 100%; height: 100%; display: block; object-fit: contain; }
.unit-name { font-size: 15px; font-weight: 600; letter-spacing: 1px; color: #17253A; }
.unit-sub { margin-top: 1px; font-size: 11px; color: var(--muted-2); letter-spacing: 0.5px; }
.platform-name { font-size: 15px; font-weight: 600; letter-spacing: 3px; color: var(--gov-blue); white-space: nowrap; }
@media (max-width: 720px) {
  .header-inner { padding: 12px 18px; }
  .platform-name { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  * { transition: none !important; }
}
`

const LOGIN_CSS = `
/* ---------- 背景视频 ---------- */
/* 视频画面较亮、颜色较鲜艳：只取它的明暗，色相统一为政务深蓝，再整体压暗。
   调整存在感改 --video-opacity（越大越明显）；想保留原色，把 mix-blend-mode 改成 normal，
   并在 filter 里加 saturate(0.6)。 */
body { background: #061F3D; }
.bg {
  --video-opacity: 0.55;
  --video-brightness: 0.72;
  --video-contrast: 1.04;
  position: fixed;
  top: 0; right: 0; bottom: 0; left: 0;
  z-index: -1;
  overflow: hidden;
  pointer-events: none;
  background: linear-gradient(135deg, #061F3D 0%, #0A3565 55%, #0F4A8A 100%);
}
.bg-video {
  position: absolute;
  top: 0; right: 0; bottom: 0; left: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  mix-blend-mode: luminosity;
  filter: brightness(var(--video-brightness)) contrast(var(--video-contrast));
  opacity: 0;
  transition: opacity 1.6s ease-out;
}
.bg-video.is-playing { opacity: var(--video-opacity); }
/* 压暗层：四周和底部加深，页脚文字保持可读 */
.bg::after {
  content: "";
  position: absolute;
  top: 0; right: 0; bottom: 0; left: 0;
  background:
    radial-gradient(120% 90% at 50% 40%, rgba(4, 20, 40, 0) 45%, rgba(4, 20, 40, 0.42) 100%),
    linear-gradient(180deg, rgba(6, 31, 61, 0.30) 0%, rgba(6, 31, 61, 0.16) 42%, rgba(4, 20, 40, 0.74) 100%);
}
.gov-footer { width: 1072px; max-width: 100%; color: rgba(255, 255, 255, 0.72); }
.gov-footer .sep { background: rgba(255, 255, 255, 0.24); }
.gov-footer .muted { color: rgba(255, 255, 255, 0.56); }
/* 宽屏下让登录框与页脚这一组内容的中心位于视口左侧 1/3；空间不足时保留安全边距。 */
.page { width: 100%; max-width: none; margin: 0; padding: 42px 24px 26px; padding-left: max(24px, calc(33.333vw - 536px)); flex: 1 0 auto; display: flex; flex-direction: column; justify-content: center; align-items: flex-start; }
/* 两侧均轻微透出视频背景，不使用整体 opacity，避免文字与控件一并变淡。 */
.frame { width: 1072px; max-width: 100%; display: grid; grid-template-columns: 460px minmax(0, 1fr); min-height: 620px; background: transparent; border: 1px solid rgba(220, 227, 236, 0.55); border-radius: 8px; overflow: hidden; box-shadow: 0 30px 80px rgba(2, 14, 28, 0.45); }
.visual { position: relative; overflow: hidden; background: linear-gradient(165deg, rgba(8, 46, 87, 0.86) 0%, rgba(11, 59, 111, 0.90) 100%); color: #fff; padding: 52px 44px 34px; display: flex; flex-direction: column; }
.visual::before, .visual::after { content: ""; position: absolute; border: 1px solid rgba(255, 255, 255, 0.07); border-radius: 50%; pointer-events: none; }
.visual::before { width: 420px; height: 420px; right: -190px; bottom: -180px; }
.visual::after { width: 300px; height: 300px; right: -130px; bottom: -120px; }
.visual-top { position: relative; z-index: 1; display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 14px; }
.visual .emblem { width: 56px; height: 56px; flex: 0 0 56px; }
.visual .unit-name { color: #fff; }
.visual .unit-sub { color: rgba(255, 255, 255, 0.58); }
.visual-main { position: relative; z-index: 1; margin-top: 46px; }
.red-bar { width: 36px; height: 3px; background: var(--gold); margin-bottom: 20px; }
.visual h1 { margin: 0; font-size: 36px; font-weight: 700; letter-spacing: 3px; line-height: 1.25; }
.visual .en { margin: 10px 0 0; font-size: 10px; letter-spacing: 3px; color: rgba(255, 255, 255, 0.48); text-transform: uppercase; }
.visual .lead { margin: 26px 0 0; font-size: 14px; line-height: 2; color: rgba(255, 255, 255, 0.84); }
.points { position: relative; z-index: 1; margin: 26px 0 0; padding: 0; list-style: none; }
.points li { position: relative; padding-left: 16px; margin-bottom: 12px; font-size: 13px; line-height: 1.7; color: rgba(255, 255, 255, 0.76); }
.points li::before { content: ""; position: absolute; left: 0; top: 9px; width: 5px; height: 5px; background: var(--gold); }
.visual-foot { position: relative; z-index: 1; margin-top: auto; padding-top: 18px; border-top: 1px solid rgba(255, 255, 255, 0.12); font-size: 11px; line-height: 1.8; color: rgba(255, 255, 255, 0.52); letter-spacing: 0.5px; }
.login { padding: 56px 64px 44px; display: flex; flex-direction: column; justify-content: center; min-width: 0; background: rgba(255, 255, 255, 0.80); }
.login-head h2 { margin: 0; font-size: 23px; font-weight: 600; letter-spacing: 1px; color: #16243A; }
.login-head p { margin: 9px 0 0; font-size: 13px; color: var(--muted); }
.net-tag { display: inline-grid; grid-auto-flow: column; align-items: center; gap: 6px; margin-left: 2px; padding: 2px 8px; border: 1px solid #C9D6E6; border-radius: 2px; font-size: 11px; color: var(--gov-blue); background: #F5F8FC; letter-spacing: 0.5px; vertical-align: 2px; }
.net-tag::before { content: ""; width: 5px; height: 5px; border-radius: 50%; background: var(--gov-blue); }
form { margin-top: 30px; }
.field { display: block; margin-bottom: 18px; }
.field > .label { display: block; margin-bottom: 8px; font-size: 13px; color: var(--text-2); letter-spacing: 0.5px; }
input[type="text"], input[type="password"] { width: 100%; height: 42px; padding: 0 12px; border: 1px solid var(--line); border-radius: var(--radius); background: var(--field); color: var(--text); font-size: 14px; outline: none; transition: border-color 0.15s, box-shadow 0.15s, background 0.15s; }
input[type="text"]::placeholder, input[type="password"]::placeholder { color: #A7B1BF; }
input[type="text"]:hover, input[type="password"]:hover { border-color: #C2CEDD; }
input[type="text"]:focus, input[type="password"]:focus { border-color: var(--gov-blue); background: #fff; box-shadow: 0 0 0 3px rgba(11, 59, 111, 0.10); }
.input-wrap { position: relative; display: block; }
.input-wrap input { padding-right: 52px; }
.text-toggle { position: absolute; top: 50%; right: 6px; transform: translateY(-50%); height: 30px; padding: 0 8px; border: 0; border-radius: 3px; background: transparent; color: var(--gov-blue); font-size: 12px; cursor: pointer; }
.text-toggle:hover { background: #EDF2F8; }
.captcha-row { display: grid; grid-template-columns: minmax(0, 1fr) 112px 58px; align-items: center; gap: 8px; }
#captchaImg { display: block; width: 112px; height: 42px; border: 1px solid var(--line); border-radius: var(--radius); background: #F2F5F9; cursor: pointer; }
.refresh { padding: 0; border: 0; background: transparent; color: var(--gov-blue); font-size: 12px; cursor: pointer; text-align: left; white-space: nowrap; }
.refresh:hover { text-decoration: underline; }
.options { display: grid; grid-auto-flow: column; align-items: center; justify-content: space-between; gap: 12px; margin: 4px 0 6px; font-size: 12.5px; color: var(--muted); }
.checkbox { display: inline-grid; grid-auto-flow: column; align-items: center; gap: 7px; cursor: pointer; user-select: none; }
.checkbox input { width: 14px; height: 14px; margin: 0; accent-color: var(--gov-blue); cursor: pointer; }
.msg { min-height: 21px; margin: 8px 0 4px; font-size: 12.5px; line-height: 1.6; color: var(--err); display: flex; align-items: center; gap: 6px; }
.msg.ok { color: var(--ok); }
.msg:empty { visibility: hidden; }
.submit { width: 100%; height: 44px; margin-top: 6px; border: 0; border-radius: var(--radius); background: var(--gov-blue); color: #fff; font-size: 15px; font-weight: 500; letter-spacing: 5px; text-indent: 5px; cursor: pointer; transition: background 0.15s; }
.submit:hover { background: var(--gov-blue-light); }
.submit:active { background: var(--gov-blue-dark); }
.submit:disabled { background: #6E88A6; cursor: default; }
.tip { margin: 16px 0 0; font-size: 11.5px; line-height: 1.8; color: var(--muted-2); text-align: center; }
.security-note { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: flex-start; gap: 7px; margin-top: 22px; padding-top: 16px; border-top: 1px solid #EDF1F6; font-size: 11.5px; line-height: 1.7; color: var(--muted-2); }
.security-note svg { flex: 0 0 14px; margin-top: 2px; color: #93A0B1; }
@media (max-width: 980px) {
  .page { padding: 24px 18px; }
  .frame { grid-template-columns: 1fr; min-height: 0; }
  .visual { padding: 34px 30px 26px; }
  .visual-main { margin-top: 26px; }
  .visual h1 { font-size: 30px; }
  .points { display: none; }
  .visual-foot { margin-top: 24px; }
  .login { padding: 34px 30px 30px; }
}
@media (max-width: 520px) {
  .visual-top { gap: 10px; }
  .visual .emblem { width: 46px; height: 46px; flex-basis: 46px; }
  .login { padding: 28px 20px 24px; }
  .login-head h2 { font-size: 20px; }
  .captcha-row { grid-template-columns: minmax(0, 1fr) 96px; }
  #captchaImg { width: 96px; height: 42px; }
  .refresh { grid-column: 1 / -1; text-align: right; }
  .options { grid-auto-flow: row; justify-content: start; justify-items: start; gap: 8px; }
}
@media (prefers-reduced-motion: reduce) {
  .bg-video { display: none; }
}
`

const CARD_CSS = `
main { width: 100%; max-width: 1120px; margin: 0 auto; padding: 44px 24px 24px; flex: 1 0 auto; display: flex; flex-direction: column; justify-content: center; }
.card { width: 100%; max-width: 620px; margin: 0 auto; background: var(--panel); border: 1px solid #DCE3EC; border-radius: 8px; box-shadow: 0 16px 42px rgba(12, 40, 74, 0.09); padding: 42px 48px 36px; text-align: center; }
.card.wide { max-width: 560px; text-align: left; }
.state-icon { width: 56px; height: 56px; margin: 0 auto 18px; display: block; }
.spinner { animation: spin 1.1s linear infinite; transform-origin: 50% 50%; }
@keyframes spin { to { transform: rotate(360deg); } }
h1 { margin: 0; font-size: 21px; font-weight: 600; letter-spacing: 1px; color: #16243A; }
.lead { margin: 10px 0 0; font-size: 13px; line-height: 1.8; color: var(--muted); }
.steps { margin: 26px 0 0; padding: 16px 20px; text-align: left; background: #F7F9FC; border: 1px solid #E3E9F1; border-radius: var(--radius); }
.step { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: flex-start; gap: 12px; padding: 9px 0; font-size: 13px; }
.step + .step { border-top: 1px dashed #E3E9F1; }
.step .dot { width: 18px; height: 18px; flex: 0 0 18px; margin-top: 1px; border: 1px solid #C9D6E6; border-radius: 50%; display: grid; place-items: center; background: #fff; font-size: 11px; color: #fff; }
.step.done .dot { background: var(--gov-blue); border-color: var(--gov-blue); }
.step.current .dot { border-color: var(--gov-blue); }
.step.current .dot::after { content: ""; width: 6px; height: 6px; border-radius: 50%; background: var(--gov-blue); animation: pulse 1.2s ease-in-out infinite; }
@keyframes pulse { 0%, 100% { opacity: 0.35; transform: scale(0.9); } 50% { opacity: 1; transform: scale(1); } }
.step .txt { min-width: 0; }
.step .txt strong { display: block; font-size: 13px; font-weight: 600; color: #24324A; }
.step .txt span { display: block; margin-top: 2px; font-size: 12px; color: var(--muted-2); }
.progress { height: 3px; margin-top: 22px; background: #E3E9F1; border-radius: 2px; overflow: hidden; }
.progress::after { content: ""; display: block; width: 38%; height: 100%; background: var(--gov-blue); animation: slide 1.5s ease-in-out infinite; }
@keyframes slide { 0% { transform: translateX(-100%); } 100% { transform: translateX(320%); } }
.actions { display: flex; justify-content: center; align-items: center; margin: 22px -6px -6px; flex-wrap: wrap; }
.actions > * { margin: 6px; }
.actions[hidden], .progress[hidden] { display: none; }
.meta { margin: 22px 0 0; padding-top: 16px; border-top: 1px solid #EDF1F6; font-size: 11.5px; line-height: 1.8; color: var(--muted-2); }
.meta code { font-family: Consolas, "Courier New", monospace; font-size: 11.5px; color: var(--text-2); background: #F2F5F9; padding: 1px 5px; border-radius: 2px; }
.code-badge { display: inline-block; margin-top: 14px; padding: 3px 10px; border: 1px solid #E7C9CE; border-radius: 2px; background: #FCF5F6; color: var(--gov-red); font-size: 12px; letter-spacing: 1px; }
.field { display: block; margin-bottom: 16px; }
.field > .label { display: block; margin-bottom: 8px; font-size: 13px; color: var(--text-2); }
.field input { width: 100%; height: 42px; padding: 0 12px; border: 1px solid var(--line); border-radius: var(--radius); background: var(--field); color: var(--text); font-size: 14px; outline: none; }
.field input:focus { border-color: var(--gov-blue); background: #fff; box-shadow: 0 0 0 3px rgba(11, 59, 111, 0.10); }
.form-hint { margin: -4px 0 14px; font-size: 12px; line-height: 1.7; color: var(--muted-2); }
.form-msg { min-height: 21px; margin: 0 0 10px; font-size: 12.5px; color: var(--err); }
.form-msg.ok { color: var(--ok); }
.form-msg:empty { visibility: hidden; }
table.rows { width: 100%; border-collapse: collapse; margin-top: 10px; }
table.rows th, table.rows td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--line); font-size: 13px; vertical-align: top; }
table.rows th { color: var(--muted); font-weight: 600; }
.tiny { height: 30px; min-width: auto; padding: 0 12px; font-size: 12px; }
@media (max-width: 720px) {
  main { padding: 24px 18px; }
  .card { padding: 32px 24px 28px; }
  .actions { flex-direction: column; }
  .actions .btn { width: 100%; }
}
@media (prefers-reduced-motion: reduce) {
  .spinner, .step.current .dot::after, .progress::after { animation: none; }
  * { transition: none !important; }
}
`

function document({ title, css, body, script = '', extraHead = '' }) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex, nofollow" />
<meta name="theme-color" content="#0B3B6F" />
<title>${escapeHtml(title)}</title>
<link rel="icon" href="${FAVICON}" />
<style>${BASE_CSS}${css}</style>
<script>
if (!CSS.supports('selector(:focus-visible)')) {
  var root = document.documentElement;
  root.setAttribute('data-legacy-focus', '');
  window.addEventListener('pointerdown', function () { root.setAttribute('data-legacy-focus', ''); }, true);
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Tab' || e.key.indexOf('Arrow') === 0) root.setAttribute('data-legacy-focus', 'keyboard');
  }, true);
}
</script>
${extraHead}
</head>
<body>
${body}
${script ? `<script>${script}</script>` : ''}
</body>
</html>`
}

function footer() {
  return `<footer class="gov-footer">
  <div class="row">
    <span>${escapeHtml(config.brandUnit)} · ${escapeHtml(config.brandPlatform)}</span>
    <span class="sep" aria-hidden="true"></span>
    <span class="muted">${escapeHtml(config.brandFooterTech)}</span>
    <span class="sep" aria-hidden="true"></span>
    <span class="muted">${escapeHtml(config.brandFooterRecord)}</span>
    <span class="sep" aria-hidden="true"></span>
    <span class="muted">内部使用 · 请勿外传</span>
  </div>
</footer>`
}

function headerBar() {
  return `<header class="header-bar">
  <div class="header-inner">
    <div class="brand">
      <div class="emblem">${POLICE_BADGE}</div>
      <div>
        <div class="unit-name">${escapeHtml(config.brandUnit)}</div>
        <div class="unit-sub">${escapeHtml(config.brandUnitSub)}</div>
      </div>
    </div>
    <div class="platform-name">${escapeHtml(config.brandPlatform)}</div>
  </div>
</header>`
}

/** 登录页。background 为背景视频地址，为空时不加载视频，页面使用静态深蓝背景。 */
export function renderLogin({ csrf, username = '', error = '', background = '' }) {
  const body = `<div class="bg" aria-hidden="true">
  <video class="bg-video" id="bgVideo" muted loop playsinline preload="auto" tabindex="-1"${background ? ` data-src="${escapeHtml(background)}"` : ''}></video>
</div>
<div class="top-rule" aria-hidden="true"></div>
<div class="page">
  <main class="frame">
    <section class="visual" aria-label="平台信息">
      <div class="visual-top">
        <div class="emblem">${POLICE_BADGE}</div>
        <div>
          <div class="unit-name">${escapeHtml(config.brandUnit)}</div>
          <div class="unit-sub">${escapeHtml(config.brandUnitSub)}</div>
        </div>
      </div>
      <div class="visual-main">
        <div class="red-bar" aria-hidden="true"></div>
        <h1>${escapeHtml(config.brandPlatform)}</h1>
        <p class="en">Intelligent Agent Platform</p>
        <p class="lead">面向全局民警的智能体工作台<br />统一入口 · 一人一空间 · 全程留痕</p>
      </div>
      <ul class="points">
        <li>独立空间：会话、文件与运行环境按人隔离</li>
        <li>连续工作：任务与上下文自动留存，随时接续</li>
        <li>内网运行：模型与数据均不出政务内网</li>
      </ul>
      <div class="visual-foot">本系统仅限授权人员使用，请妥善保管账号与口令。</div>
    </section>

    <section class="login" aria-label="用户登录">
      <div class="login-head">
        <h2>用户登录 <span class="net-tag">政务内网</span></h2>
        <p>请使用统一分配的账号登录平台</p>
      </div>

      <form id="loginForm" method="post" action="/login" autocomplete="on">
        <input type="hidden" name="csrf_token" value="${escapeHtml(csrf)}" />

        <label class="field" for="username">
          <span class="label">用户名</span>
          <input id="username" name="username" type="text" autocomplete="username"
            placeholder="请输入用户名" spellcheck="false" maxlength="64" required
            value="${escapeHtml(username)}" />
        </label>

        <label class="field" for="password">
          <span class="label">密码</span>
          <span class="input-wrap">
            <input id="password" name="password" type="password" autocomplete="current-password"
              placeholder="请输入密码" maxlength="128" required />
            <button class="text-toggle" id="togglePassword" type="button" aria-label="显示密码" aria-pressed="false">显示</button>
          </span>
        </label>

        <label class="field" for="captcha">
          <span class="label">验证码</span>
          <span class="captcha-row">
            <input id="captcha" name="captcha" type="text" autocomplete="off"
              placeholder="请输入验证码" spellcheck="false" maxlength="4" required />
            <img id="captchaImg" src="/captcha.svg" width="112" height="42" alt="验证码，点击刷新" tabindex="0" />
            <button class="refresh" id="refreshCaptcha" type="button">换一张</button>
          </span>
        </label>

        <div class="options">
          <label class="checkbox" for="remember">
            <input id="remember" type="checkbox" />
            <span>记住用户名</span>
          </label>
          <a class="link" id="forgotPassword" href="#" role="button">忘记密码？</a>
          <a class="link" href="/_dsh/publish">申请发布个人技能</a>
        </div>

        <div class="msg" id="message" role="alert" aria-live="polite">${escapeHtml(error)}</div>

        <button class="submit" id="submitButton" type="submit">登 录</button>
        <p class="tip">建议使用 Chrome / Edge 浏览器，分辨率 1366×768 及以上</p>
      </form>

      <div class="security-note">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="4" y="10" width="16" height="10" rx="2"></rect>
          <path d="M8 10V7a4 4 0 0 1 8 0v3"></path>
        </svg>
        <span>账号仅限本人使用，请勿共享口令；离开终端时请及时退出登录。</span>
      </div>
    </section>
  </main>
  ${footer()}
</div>`

  const script = `(function () {
  'use strict'
  var form = document.getElementById('loginForm')
  var username = document.getElementById('username')
  var password = document.getElementById('password')
  var captcha = document.getElementById('captcha')
  var remember = document.getElementById('remember')
  var message = document.getElementById('message')
  var submitButton = document.getElementById('submitButton')
  var togglePassword = document.getElementById('togglePassword')
  var captchaImg = document.getElementById('captchaImg')
  var refreshCaptcha = document.getElementById('refreshCaptcha')
  var forgotPassword = document.getElementById('forgotPassword')
  var KEY = 'dsh_login_username'

  function refreshImage() {
    captchaImg.src = '/captcha.svg?t=' + String(Date.now())
  }

  function focusField(field) {
    try { field.focus({ preventScroll: false }) } catch (e) { field.focus() }
  }

  try {
    var saved = window.localStorage.getItem(KEY)
    if (saved && !username.value) {
      username.value = saved
      remember.checked = true
    }
  } catch (e) { /* 本地存储不可用时忽略 */ }

  var bgVideo = document.getElementById('bgVideo')

  // 系统开启“减少动态效果”或浏览器开启省流量时不加载视频，保留静态深蓝背景
  function startBackground() {
    if (!bgVideo || !bgVideo.dataset.src) return
    var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    var connection = navigator.connection
    if (reduceMotion || (connection && connection.saveData)) return
    bgVideo.addEventListener('playing', function () { bgVideo.classList.add('is-playing') }, { once: true })
    bgVideo.src = bgVideo.dataset.src
    var pending = bgVideo.play()
    if (pending && pending.catch) pending.catch(function () { /* 自动播放被浏览器策略拦截时保留静态背景 */ })
  }
  startBackground()

  togglePassword.addEventListener('click', function () {
    var showing = password.type === 'text'
    password.type = showing ? 'password' : 'text'
    togglePassword.textContent = showing ? '显示' : '隐藏'
    togglePassword.setAttribute('aria-label', showing ? '显示密码' : '隐藏密码')
    togglePassword.setAttribute('aria-pressed', showing ? 'false' : 'true')
    focusField(password)
  })

  captchaImg.addEventListener('click', function () { refreshImage(); captcha.value = ''; focusField(captcha) })
  captchaImg.addEventListener('keydown', function (event) {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); refreshImage(); captcha.value = '' }
  })
  refreshCaptcha.addEventListener('click', function () { refreshImage(); captcha.value = ''; focusField(captcha) })

  forgotPassword.addEventListener('click', function (event) {
    event.preventDefault()
    message.textContent = '请联系系统管理员重置密码。'
    message.className = 'msg'
  })

  form.addEventListener('submit', function () {
    try {
      if (remember.checked) window.localStorage.setItem(KEY, username.value.trim())
      else window.localStorage.removeItem(KEY)
    } catch (e) { /* 忽略 */ }
    submitButton.disabled = true
    submitButton.textContent = '登录中…'
  })
})()`

  return document({ title: `${config.brandPlatform} · 用户登录`, css: LOGIN_CSS, body, script })
}

export function renderStarting({ next, display }) {
  const body = `<div class="top-rule" aria-hidden="true"></div>
${headerBar()}
<main>
  <section class="card" role="status" aria-live="polite" aria-label="工作环境状态">
    <svg class="state-icon spinner" viewBox="0 0 56 56" aria-hidden="true">
      <circle cx="28" cy="28" r="24" fill="none" stroke="#DCE4EE" stroke-width="3"></circle>
      <circle cx="28" cy="28" r="24" fill="none" stroke="#0B3B6F" stroke-width="3" stroke-linecap="round" stroke-dasharray="46 105"></circle>
    </svg>
    <h1 id="stateTitle">正在为您准备工作环境</h1>
    <p class="lead" id="stateLead">首次登录需要初始化独立空间，通常在一分钟内完成，请稍候。</p>

    <div class="steps">
      <div class="step done" id="step1">
        <span class="dot">✓</span>
        <span class="txt"><strong>身份校验</strong><span>账号与会话已确认</span></span>
      </div>
      <div class="step current" id="step2">
        <span class="dot"></span>
        <span class="txt"><strong>启动工作环境</strong><span>正在分配独立实例与数据空间</span></span>
      </div>
      <div class="step" id="step3">
        <span class="dot"></span>
        <span class="txt"><strong>进入工作台</strong><span>就绪后自动跳转</span></span>
      </div>
    </div>

    <div class="progress" id="progress" aria-hidden="true"></div>

    <div class="actions" id="actions" hidden>
      <a class="btn btn-primary" id="retryLink" href="#">重新尝试</a>
      <a class="btn btn-ghost" href="/login">返回登录页</a>
    </div>

    <p class="meta">当前用户：<code>${escapeHtml(display || '')}</code> · 如长时间无响应，请联系系统管理员。</p>
  </section>
</main>
${footer()}`

  const script = `(function () {
  'use strict'
  var next = ${scriptJson(next)}
  var statusUrl = '/_dsh/status?next=' + encodeURIComponent(next)
  var title = document.getElementById('stateTitle')
  var lead = document.getElementById('stateLead')
  var progress = document.getElementById('progress')
  var actions = document.getElementById('actions')
  var retryLink = document.getElementById('retryLink')
  var step2 = document.getElementById('step2')
  var step3 = document.getElementById('step3')
  var stopped = false

  function fail(message) {
    if (stopped) return
    stopped = true
    title.textContent = '工作环境启动失败'
    lead.textContent = message || '实例未能按时就绪，请稍后重试或联系系统管理员。'
    progress.hidden = true
    step2.className = 'step'
    step3.className = 'step'
    actions.hidden = false
    retryLink.href = '/_dsh/launch?next=' + encodeURIComponent(next)
  }

  function poll() {
    if (stopped) return
    fetch(statusUrl, { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } })
      .then(function (response) { return response.json() })
      .then(function (data) {
        if (data.state === 'expired') {
          window.location.replace('/login')
          return
        }
        if (data.state === 'ready') {
          stopped = true
          step2.className = 'step done'
          step2.querySelector('.dot').textContent = '✓'
          step3.className = 'step current'
          title.textContent = '环境已就绪，正在进入'
          window.location.replace('/_dsh/launch?next=' + encodeURIComponent(next))
          return
        }
        if (data.state === 'failed') { fail(data.message); return }
        window.setTimeout(poll, data.retryAfterMs || 1500)
      })
      .catch(function () { window.setTimeout(poll, 2500) })
  }

  window.setTimeout(poll, 500)
})()`

  return document({ title: `正在准备工作环境 · ${config.brandPlatform}`, css: CARD_CSS, body, script })
}

const ERROR_TITLES = {
  expired: '登录状态已失效',
  denied: '无权访问该页面',
  server: '服务暂时不可用',
  notfound: '页面不存在',
}

const ADMIN_CSS = `
.admin-page { width: 100%; max-width: 1240px; margin: 0 auto; padding: 22px 24px 32px; flex: 1 0 auto; }
.admin-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 16px; }
.admin-head h1 { margin: 0; font-size: 20px; color: #17253A; }
.admin-links { display: grid; grid-auto-flow: column; justify-content: start; align-items: center; gap: 10px; }
.tabs { display: grid; grid-auto-flow: column; justify-content: start; gap: 8px; margin-bottom: 14px; }
.tab { height: 34px; padding: 0 16px; border: 1px solid #C9D6E6; background: #fff; color: var(--gov-blue); border-radius: var(--radius); cursor: pointer; }
.tab[aria-selected="true"] { background: var(--gov-blue); border-color: var(--gov-blue); color: #fff; }
.panel { display: none; }
.panel.active { display: block; }
.section { border: 1px solid var(--line); background: var(--panel); border-radius: 6px; padding: 16px; margin-bottom: 16px; }
.section h2 { margin: 0 0 12px; font-size: 15px; color: #17253A; }
table.rows { width: 100%; border-collapse: collapse; }
table.rows th, table.rows td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--line); font-size: 13px; vertical-align: top; }
table.rows th { color: var(--muted); font-weight: 600; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 12px; }
.field2 { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; margin-bottom: 10px; }
.field2 label { font-size: 12px; color: var(--text-2); }
.field2 input, .field2 select, .field2 textarea { width: 100%; border: 1px solid #C9D6E6; border-radius: var(--radius); padding: 8px 10px; font: inherit; background: var(--field); color: var(--text); }
.field2 textarea { min-height: 92px; resize: vertical; }
.hint { color: var(--muted-2); font-size: 12px; margin: 4px 0 0; }
.item { border: 1px solid var(--line); border-radius: 6px; padding: 12px; margin-bottom: 12px; background: #FCFDFF; }
.item-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 8px; }
.tools { display: flex; flex-wrap: wrap; margin: -5px -8px; font-size: 13px; }
.tools > * { margin: 5px 8px; }
.tools label { display: inline-grid; grid-auto-flow: column; align-items: center; gap: 6px; }
.msg { margin: 10px 0; font-size: 13px; min-height: 20px; }
.msg.ok { color: var(--ok); }
.msg.err { color: var(--err); }
.tiny { height: 30px; min-width: auto; padding: 0 12px; font-size: 12px; }
`

/** 管理页“展示信息”面板的行：平台技能、MCP、智能体各一组表单。 */
function adminPresentationRows({ csrf, state }) {
  const pres = state.presentation ?? { skill: {}, mcp: {}, agent: {} }
  const row = (kind, key, label, note) => {
    const entry = pres[kind]?.[key] ?? {}
    return `<tr>
      <td><code>${escapeHtml(label)}</code>${note === '' ? '' : `<div class="hint">${escapeHtml(note)}</div>`}</td>
      <td colspan="2">
        <form method="post" action="/_dsh/admin/presentation" class="grid" style="grid-template-columns:1fr 2fr auto;align-items:end">
          <input type="hidden" name="csrf_token" value="${escapeHtml(csrf)}" />
          <input type="hidden" name="kind" value="${escapeHtml(kind)}" />
          <input type="hidden" name="key" value="${escapeHtml(key)}" />
          <div class="field2"><label>展示名</label><input name="displayName" maxlength="60" value="${escapeHtml(entry.displayName ?? '')}" placeholder="留空用原名" /></div>
          <div class="field2"><label>描述</label><input name="description" maxlength="300" value="${escapeHtml(entry.description ?? '')}" placeholder="留空用原描述" /></div>
          <button class="btn btn-primary tiny" type="submit">保存</button>
        </form>
      </td>
    </tr>`
  }
  const groups = [
    ['技能', (state.skills ?? []).map(skill => row('skill', skill.name, skill.name, ''))],
    ['MCP', (state.mcp ?? []).map(server => row('mcp', server.name, server.name, server.transport ?? ''))],
    ['智能体', (state.agents ?? []).map(agent => row('agent', agent.id, agent.name, agent.id))],
  ]
  return groups.map(([title, rows]) => (rows.length === 0
    ? `<tr><td colspan="3" class="meta">暂无${title}。</td></tr>`
    : `<tr><td colspan="3" class="hint">${title}</td></tr>${rows.join('')}`)).join('')
}

export function renderAdmin({ csrf, user, state }) {
  const data = { ...state, csrf }
  const body = `<div class="top-rule" aria-hidden="true"></div>
${headerBar()}
<main class="admin-page">
  <div class="admin-head">
    <div>
      <h1>平台资源管理</h1>
      <p class="hint">发布后所有账号的 DSH profile 自动更新；技能通过只读共享目录即时可见。</p>
    </div>
    <div class="admin-links">
      <span class="hint">${escapeHtml(user.display || user.name)}</span>
      <a class="btn btn-ghost tiny" href="/_dsh/launch?next=${encodeURIComponent(`/u/${user.name}/`)}">进入我的工作台</a>
      <a class="btn btn-ghost tiny" href="/logout">退出登录</a>
    </div>
  </div>
  <div class="tabs" role="tablist">
    <button class="tab" type="button" role="tab" aria-selected="true" data-tab="skills">技能</button>
    <button class="tab" type="button" role="tab" aria-selected="false" data-tab="mcp">MCP</button>
    <button class="tab" type="button" role="tab" aria-selected="false" data-tab="agents">智能体</button>
    <button class="tab" type="button" role="tab" aria-selected="false" data-tab="pending">发布申请</button>
    <button class="tab" type="button" role="tab" aria-selected="false" data-tab="history">发布历史</button>
    <button class="tab" type="button" role="tab" aria-selected="false" data-tab="presentation">展示信息</button>
  </div>
  <div class="msg" id="msg" role="status" aria-live="polite"></div>

  <section class="panel active" id="panel-skills">
    <div class="section">
      <h2>已发布的平台技能</h2>
      <table class="rows">
        <thead><tr><th>名称</th><th>说明</th><th>文件数</th><th>更新时间</th><th></th></tr></thead>
        <tbody id="skillRows"></tbody>
      </table>
      <p class="hint">技能目录需包含 SKILL.md；发布后写入共享目录，所有账号的会话技能目录刷新可见。</p>
    </div>
    <div class="section">
      <h2>发布技能</h2>
      <div class="grid">
        <div class="field2"><label>技能名称</label><input id="skillName" placeholder="police-suspect-search" /></div>
        <div class="field2"><label>选择技能目录</label><input id="skillFiles" type="file" webkitdirectory multiple /></div>
      </div>
      <div class="field2"><label>或直接粘贴 SKILL.md</label><textarea id="skillText" placeholder="---&#10;name: police-suspect-search&#10;description: ...&#10;---"></textarea></div>
      <button class="btn btn-primary tiny" id="saveSkill" type="button">发布技能</button>
    </div>
  </section>

  <section class="panel" id="panel-mcp">
    <div class="section">
      <h2>平台 MCP 服务器</h2>
      <div id="mcpList"></div>
      <div class="item-head">
        <button class="btn btn-ghost tiny" id="addMcp" type="button">添加 MCP</button>
        <button class="btn btn-primary tiny" id="saveMcp" type="button">保存并发布</button>
      </div>
    </div>
  </section>

  <section class="panel" id="panel-agents">
    <div class="section">
      <h2>平台智能体预设</h2>
      <div id="agentList"></div>
      <div class="item-head">
        <button class="btn btn-ghost tiny" id="addAgent" type="button">添加智能体</button>
        <button class="btn btn-primary tiny" id="saveAgents" type="button">保存并发布</button>
      </div>
      <p class="hint">智能体以 DSH agent preset 发布（最多 8 个，使用镜像内置槽位），新建会话时可在预设选择器中选择；普通用户仍可创建个人智能体。</p>
    </div>
  </section>

  <section class="panel" id="panel-pending">
    <div class="section">
      <h2>个人技能发布申请</h2>
      <div id="pendingList"></div>
      <p class="hint">用户在工作区或个人的 skills 目录创建技能后，可在门户“申请发布个人技能”提交；通过后写入平台共享技能。</p>
    </div>
  </section>

  <section class="panel" id="panel-history">
    <div class="section">
      <h2>发布历史</h2>
      <div id="historyList"></div>
      <div class="item-head">
        <span class="hint">保留最近 10 次发布；回滚会把技能、MCP 与智能体恢复到该次发布后的状态。</span>
        <button class="btn btn-ghost tiny" id="reloadHistory" type="button">刷新</button>
      </div>
    </div>
  </section>

  <section class="panel" id="panel-presentation">
    <div class="section">
      <h2>展示信息（名称与描述）</h2>
      <p class="hint">只改平台各处显示的名字与描述，不改写技能文件、MCP 配置或智能体标识；留空恢复原始值。普通用户只能改自己的展示，这里改的是全局。</p>
      ${state.saved === true ? '<p class="msg ok">展示信息已保存。</p>' : ''}
      ${typeof state.error === 'string' && state.error !== '' ? `<p class="msg err">${escapeHtml(state.error)}</p>` : ''}
      <table class="rows">
        <thead><tr><th>对象</th><th colspan="2">展示名与描述</th></tr></thead>
        <tbody>${adminPresentationRows({ csrf, state })}</tbody>
      </table>
    </div>
  </section>

  <script type="application/json" id="adminState">${scriptJson(data)}</script>
</main>
${footer()}`
  return document({ title: `平台资源管理 · ${config.brandPlatform}`, css: ADMIN_CSS, body, script: '', extraHead: '<script src="/_dsh/admin.js" defer></script>' })
}

export function renderPublish({ csrf, user, skills = [], requests = [], presentation = {}, platformPresentation = {}, ok = false, saved = false, error = '' }) {
  const sourceLabel = { workspace: '工作区', home: '个人目录' }
  const statusLabel = { pending: '待审核', approved: '已通过', rejected: '已拒绝' }
  const rows = skills.length === 0
    ? '<tr><td colspan="4" class="meta">还没有个人技能。可在会话里创建技能，或放到个人技能目录后再回来。</td></tr>'
    : skills.map((skill) => {
      const own = presentation.skill?.[skill.name] ?? {}
      const shared = platformPresentation.skill?.[skill.name] ?? {}
      const effectiveName = own.displayName ?? shared.displayName ?? skill.name
      const effectiveDescription = own.description ?? shared.description ?? skill.description ?? ''
      return `<tr>
      <td>
        <code>${escapeHtml(effectiveName)}</code>
        ${effectiveName === skill.name ? '' : `<div class="meta">原名：${escapeHtml(skill.name)}</div>`}
        <details style="margin-top:6px"><summary class="meta">编辑展示</summary>
          <form method="post" action="/_dsh/publish/presentation" style="margin-top:8px;display:grid;gap:6px">
            <input type="hidden" name="csrf_token" value="${escapeHtml(csrf)}" />
            <input type="hidden" name="kind" value="skill" />
            <input type="hidden" name="key" value="${escapeHtml(skill.name)}" />
            <label class="meta">展示名<input type="text" name="displayName" maxlength="60" value="${escapeHtml(own.displayName ?? '')}" placeholder="留空用原名" style="width:100%;margin-top:2px" /></label>
            <label class="meta">描述<input type="text" name="description" maxlength="300" value="${escapeHtml(own.description ?? '')}" placeholder="留空用原描述" style="width:100%;margin-top:2px" /></label>
            <button class="btn btn-ghost tiny" type="submit">保存展示</button>
          </form>
        </details>
      </td>
      <td>${escapeHtml(effectiveDescription)}</td>
      <td>${escapeHtml(sourceLabel[skill.source] || skill.source)}</td>
      <td><form method="post" action="/_dsh/publish/request">
        <input type="hidden" name="csrf_token" value="${escapeHtml(csrf)}" />
        <input type="hidden" name="source" value="${escapeHtml(skill.source)}" />
        <input type="hidden" name="name" value="${escapeHtml(skill.name)}" />
        <button class="btn btn-ghost tiny" type="submit">申请发布</button>
      </form></td>
    </tr>`
    }).join('')
  const requestRows = requests.length === 0
    ? '<tr><td colspan="3" class="meta">暂无申请记录。</td></tr>'
    : requests.map((request) => `<tr>
      <td><code>${escapeHtml(request.name)}</code></td>
      <td>${escapeHtml(sourceLabel[request.source] || request.source)}</td>
      <td>${escapeHtml(statusLabel[request.status] || request.status)}${request.note ? ` · ${escapeHtml(request.note)}` : ''}</td>
    </tr>`).join('')
  const notice = saved ? '<p class="form-msg ok">展示信息已保存。</p>'
    : ok ? '<p class="form-msg ok">申请已提交，等待管理员审核。</p>'
      : error ? `<p class="form-msg">${escapeHtml(error)}</p>` : ''
  const body = `<div class="top-rule" aria-hidden="true"></div>
${headerBar()}
<main>
  <section class="card wide" role="main" style="max-width:960px">
    <h1>申请发布个人技能</h1>
    <p class="lead">管理员审核通过后，该技能会成为平台共享技能，对所有账号可见。个人技能仍保留在您自己的空间。</p>
    ${notice}
    <h2 style="margin-top:24px;font-size:15px">我的个人技能</h2>
    <table class="rows">
      <thead><tr><th>名称</th><th>说明</th><th>来源</th><th></th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <h2 style="margin-top:24px;font-size:15px">我的申请</h2>
    <table class="rows">
      <thead><tr><th>名称</th><th>来源</th><th>状态</th></tr></thead>
      <tbody>${requestRows}</tbody>
    </table>
    <div class="actions" style="margin-top:20px;justify-content:flex-start">
      <a class="btn btn-ghost" href="/_dsh/launch?next=${encodeURIComponent(`/u/${user.name}/`)}">返回工作台</a>
      <a class="btn btn-ghost" href="/logout">退出登录</a>
    </div>
    <p class="meta">普通用户只能提交自己的技能；MCP 与智能体的平台发布由管理员在管理页完成。</p>
  </section>
</main>
${footer()}`
  return document({ title: `申请发布个人技能 · ${config.brandPlatform}`, css: CARD_CSS, body })
}

export function renderError({ code = 'SYS-500', type = 'server', message = '' }) {
  const title = ERROR_TITLES[type] ?? ERROR_TITLES.server
  const defaultMessage = type === 'expired'
    ? '登录状态已过期或已在其他终端退出，请重新登录。'
    : type === 'denied'
      ? '当前账号无权访问该用户空间，或访问地址不正确。'
      : type === 'notfound'
        ? '访问的地址不存在，请从平台首页重新进入。'
        : '服务暂时不可用，请稍后重试；若持续出现，请联系系统管理员。'
  const body = `<div class="top-rule" aria-hidden="true"></div>
${headerBar()}
<main>
  <section class="card" role="alert">
    <svg class="state-icon" viewBox="0 0 56 56" aria-hidden="true">
      <circle cx="28" cy="28" r="24" fill="none" stroke="#E7C9CE" stroke-width="3"></circle>
      <path d="M28 16v16" stroke="#A61B29" stroke-width="3.4" stroke-linecap="round"></path>
      <circle cx="28" cy="39" r="2.2" fill="#A61B29"></circle>
    </svg>
    <h1>${escapeHtml(title)}</h1>
    <p class="lead">${escapeHtml(message || defaultMessage)}</p>
    <div class="code-badge">${escapeHtml(code)}</div>
    <div class="actions">
      <a class="btn btn-primary" href="/">返回平台首页</a>
      <a class="btn btn-ghost" href="/login">重新登录</a>
    </div>
  </section>
</main>
${footer()}`
  return document({ title: `${title} · ${config.brandPlatform}`, css: CARD_CSS, body })
}

export function renderPassword({ csrf, display = '', error = '' }) {
  const body = `<div class="top-rule" aria-hidden="true"></div>
${headerBar()}
<main>
  <section class="card wide" role="main">
    <h1>修改登录口令</h1>
    <p class="lead">首次登录或口令重置后需要修改口令，修改完成后自动进入工作台。</p>
    <form method="post" action="/_dsh/password" autocomplete="off" style="margin-top:26px">
      <input type="hidden" name="csrf_token" value="${escapeHtml(csrf)}" />
      <label class="field" for="current_password">
        <span class="label">当前口令</span>
        <input id="current_password" name="current_password" type="password" autocomplete="current-password" maxlength="128" required />
      </label>
      <label class="field" for="new_password">
        <span class="label">新口令</span>
        <input id="new_password" name="new_password" type="password" autocomplete="new-password" maxlength="128" required />
      </label>
      <label class="field" for="confirm_password">
        <span class="label">确认新口令</span>
        <input id="confirm_password" name="confirm_password" type="password" autocomplete="new-password" maxlength="128" required />
      </label>
      <p class="form-hint">至少 10 位，需包含大写字母、小写字母、数字、符号中的至少三类；不能包含用户名或常见弱口令。</p>
      <div class="form-msg" role="alert" aria-live="polite">${escapeHtml(error)}</div>
      <button class="btn btn-primary" type="submit" style="width:100%;letter-spacing:5px">确认修改</button>
    </form>
    <div class="actions" style="margin-top:16px;justify-content:flex-start">
      <a class="btn btn-ghost" href="/logout">退出登录 / 切换账号</a>
    </div>
    <p class="meta">当前用户：<code>${escapeHtml(display)}</code></p>
  </section>
</main>
${footer()}`
  return document({ title: `修改口令 · ${config.brandPlatform}`, css: CARD_CSS, body })
}

export function renderLogout({ csrf, name = '', display = '' }) {
  const body = `<div class="top-rule" aria-hidden="true"></div>
${headerBar()}
<main>
  <section class="card wide" role="main">
    <h1>退出登录</h1>
    <p class="lead">当前账号：${escapeHtml(display || name)}。退出后需要重新输入账号、口令和验证码。</p>
    <form method="post" action="/logout" style="margin-top:26px">
      <input type="hidden" name="csrf_token" value="${escapeHtml(csrf)}" />
      <div class="actions" style="margin-top:0;justify-content:flex-start">
        <button class="btn btn-primary" type="submit">确认退出</button>
        <a class="btn btn-ghost" href="/u/${encodeURIComponent(name)}/">返回工作台</a>
      </div>
    </form>
    <p class="meta">直接关闭浏览器不会立即注销会话；在公用终端上请务必点击“确认退出”。</p>
  </section>
</main>
${footer()}`
  return document({ title: `退出登录 · ${config.brandPlatform}`, css: CARD_CSS, body })
}

export default { renderLogin, renderStarting, renderError, renderPassword, renderLogout, renderAdmin, renderPublish, escapeHtml }
