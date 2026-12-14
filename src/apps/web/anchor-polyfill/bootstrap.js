// Bundled as a parser-blocking classic script. Each module feature-tests the native API.
import 'core-js/actual/array/at'
import 'core-js/actual/array/find-last'
import 'core-js/actual/array/find-last-index'
import 'core-js/actual/array/to-reversed'
import 'core-js/actual/array/to-sorted'
import 'core-js/actual/array/to-spliced'
import 'core-js/actual/object/has-own'
import 'core-js/actual/promise/all-settled'
import 'core-js/actual/promise/any'
import 'core-js/actual/promise/with-resolvers'
import 'core-js/actual/string/at'
import 'core-js/actual/string/match-all'
import 'core-js/actual/string/replace-all'
import 'core-js/actual/structured-clone'
import 'unicode-segmenter/intl-polyfill'

// Chromium 75 parses gap for Grid, so CSS.supports('gap', '1px') cannot
// distinguish engines that also lay out gaps between flex items.
const gapProbe = document.createElement('div')
gapProbe.style.cssText = 'position:absolute;visibility:hidden;display:flex;flex-direction:column;row-gap:1px;padding:0;border:0'
gapProbe.append(document.createElement('div'), document.createElement('div'))
document.documentElement.appendChild(gapProbe)
if (gapProbe.offsetHeight === 0) document.documentElement.setAttribute('data-no-flex-gap', '')
gapProbe.remove()

if (!CSS.supports('selector(:focus-visible)')) document.documentElement.setAttribute('data-legacy-focus', '')

if (typeof Element.prototype.replaceChildren !== 'function') {
  Element.prototype.replaceChildren = function (...nodes) {
    const fragment = document.createDocumentFragment()
    fragment.append(...nodes)
    this.textContent = ''
    this.appendChild(fragment)
  }
}
// --- Hard requirements ----------------------------------------------------
// An engine missing any of these cannot run the client at all. Without this
// guard the connection banner spins on "reconnecting" forever, which reads as
// "the platform is broken"; naming the missing piece is actionable instead.
const REQUIRED = [
  ['fetch', () => typeof fetch === 'function'],
  ['WebSocket', () => typeof WebSocket === 'function'],
  ['TextDecoder', () => typeof TextDecoder === 'function'],
  ['AbortController', () => typeof AbortController === 'function'],
  ['ResizeObserver', () => typeof ResizeObserver === 'function'],
  ['MutationObserver', () => typeof MutationObserver === 'function'],
  ['requestAnimationFrame', () => typeof requestAnimationFrame === 'function'],
  ['queueMicrotask', () => typeof queueMicrotask === 'function'],
  ['CSS.escape', () => typeof CSS !== 'undefined' && typeof CSS.escape === 'function'],
]
const missing = REQUIRED.filter(([, present]) => {
  try { return !present() } catch { return true }
}).map(([name]) => name)
if (missing.length > 0) {
  const version = /Chrome\/(\d+)/u.exec(navigator.userAgent)
  const banner = document.createElement('div')
  banner.setAttribute('role', 'alert')
  banner.setAttribute('data-dsh-browser-gate', 'blocked')
  banner.textContent = `当前浏览器版本过低（检测到 Chrome ${version === null ? '未知' : version[1]}，缺少 ${missing.join('、')}），`
    + '平台无法运行。请升级到 Chrome 75 或更高版本后刷新页面；无法升级时请联系管理员。'
  banner.style.cssText = 'position:fixed;top:0;right:0;bottom:0;left:0;z-index:2147483647;display:flex;align-items:center;'
    + 'justify-content:center;padding:48px;background:#fff;color:#1f2328;'
    + 'font:16px/1.9 system-ui,-apple-system,"Microsoft YaHei",sans-serif;text-align:center;'
  const show = () => { if (!banner.isConnected && document.body !== null) document.body.append(banner) }
  if (document.body === null) document.addEventListener('DOMContentLoaded', show, { once: true })
  else show()
}

if (typeof globalThis.crypto === 'object' && typeof globalThis.crypto.randomUUID !== 'function') {
  globalThis.crypto.randomUUID = () => {
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))
    bytes[6] = (bytes[6] & 0x0f) | 0x40
    bytes[8] = (bytes[8] & 0x3f) | 0x80
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
  }
}
if (typeof AbortSignal !== 'undefined' && !('reason' in AbortSignal.prototype)) {
  const reasons = new WeakMap()
  const abort = AbortController.prototype.abort
  AbortController.prototype.abort = function (reason = new DOMException('The operation was aborted', 'AbortError')) {
    if (!this.signal.aborted) reasons.set(this.signal, reason)
    return abort.call(this)
  }
  Object.defineProperty(AbortSignal.prototype, 'reason', {
    configurable: true,
    get() {
      if (!this.aborted) return undefined
      if (!reasons.has(this)) reasons.set(this, new DOMException('The operation was aborted', 'AbortError'))
      return reasons.get(this)
    },
  })
}
if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.prototype.throwIfAborted !== 'function') {
  AbortSignal.prototype.throwIfAborted = function () {
    if (this.aborted) throw this.reason
  }
}
if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout !== 'function') {
  AbortSignal.timeout = (milliseconds) => {
    const controller = new AbortController()
    setTimeout(() => { controller.abort(new DOMException('signal timed out', 'TimeoutError')) }, milliseconds)
    return controller.signal
  }
}
if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.any !== 'function') {
  AbortSignal.any = (signals) => {
    const controller = new AbortController()
    const sources = Array.from(signals)
    const onAbort = (event) => {
      if (!controller.signal.aborted) controller.abort(event.target.reason)
      // Drop every listener: a long-lived source signal is joined thousands of
      // times per session, and native `any` holds only weak references.
      for (const source of sources) source.removeEventListener('abort', onAbort)
    }
    for (const source of sources) {
      if (source.aborted) {
        controller.abort(source.reason)
        return controller.signal
      }
      source.addEventListener('abort', onAbort, { once: true })
    }
    return controller.signal
  }
}

const supported = typeof CSS !== 'undefined' && CSS.supports('anchor-name: --a')
globalThis.__dshAnchorPolyfillState = supported ? 'native' : 'polyfill'

if (!supported) {
  // Ordinary menus and submenus track their own rectangles. Only cards that
  // still use CSS anchors (and the macOS menu backing) need the CSS rewriter.
  const popupSelector = '[data-dsh-anchor-position]:not([data-anchor-side])'
  const backingSelector = 'html[data-platform="darwin"] [data-menu-backing]'
  const activeSelector = popupSelector + ', ' + backingSelector
  const written = new Set()
  let queued = false
  let running = false
  let pending = false

  const position = async () => {
    queued = false
    const cards = document.querySelectorAll(activeSelector)
    if (!cards.length) return
    if (running) { pending = true; return }
    running = true
    try {
      for (const card of cards) {
        const name = card.getAttribute('data-dsh-anchor-position')
        if (!name || written.has(name)) continue
        written.add(name)
        const escaped = CSS.escape(name)
        const sheet = document.createElement('style')
        sheet.setAttribute('data-dsh-anchor-mirror', '')
        sheet.textContent = `[data-dsh-anchor-name="${escaped}"] { anchor-name: ${escaped}; }
          [data-dsh-anchor-position="${escaped}"] { position-anchor: ${escaped}; }`
        document.head.append(sheet)
      }
      const module = await import('./css-anchor-positioning-fn.js')
      await module.default()
    } catch (error) {
      console.error('[anchor-polyfill] positioning failed', error)
    } finally {
      running = false
      if (pending) { pending = false; schedule() }
    }
  }
  const schedule = () => {
    if (queued || !document.querySelector(activeSelector)) return
    queued = true
    requestAnimationFrame(position)
  }

  // Some components publish React style properties only. Old CSSOM retains
  // them as JS properties, so expose them to selectors as nodes are mounted.
  const mirror = (el) => {
    if (el.style && el.style.anchorName && !el.hasAttribute('data-dsh-anchor-name')) {
      el.setAttribute('data-dsh-anchor-name', el.style.anchorName)
    }
    if (el.style && el.style.positionAnchor && !el.hasAttribute('data-dsh-anchor-position')) {
      el.setAttribute('data-dsh-anchor-position', el.style.positionAnchor)
    }
    return el.matches(activeSelector)
  }
  new MutationObserver((records) => {
    let needsPosition = false
    for (const record of records) {
      if (record.type === 'attributes') {
        if (record.oldValue !== record.target.getAttribute(record.attributeName)) needsPosition = true
      } else for (const root of record.addedNodes) {
        if (!(root instanceof Element)) continue
        if (mirror(root)) needsPosition = true
        // Unsupported style properties can exist as JS properties alone.
        for (const el of root.querySelectorAll('*')) {
          if (mirror(el)) needsPosition = true
        }
      }
    }
    if (needsPosition) schedule()
  }).observe(document.documentElement, {
    subtree: true, childList: true, attributes: true, attributeOldValue: true,
    attributeFilter: ['data-dsh-anchor-name', 'data-dsh-anchor-position'],
  })
  globalThis.__dshAnchorPolyfill = schedule
}
