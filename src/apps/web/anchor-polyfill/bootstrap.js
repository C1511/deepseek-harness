/**
 * Government build only: fill the engine gaps that predate CSS anchor
 * positioning (Chromium < 125) and the standard methods the client bundle uses.
 *
 * Two things break on those engines, and both are silent:
 *
 * 1. `anchor-name` and `position-anchor` are not registered in CSSOM before
 *    Chromium ~120. A React style object (`style={{ anchorName }}`) therefore
 *    leaves only a JavaScript expando: no declaration reaches the style
 *    attribute, and the polyfill — which reads CSS text — never learns which
 *    element anchors which popup. Every menu then falls back to the document
 *    origin, which reads as "popups fly around". The mirror below copies each
 *    declaration into a generated rule keyed by a data attribute, which the
 *    polyfill parses as ordinary CSS text on every engine.
 * 2. Chromium 103 predates `Array.prototype.toSorted`/`toReversed`/`toSpliced`
 *    and `AbortSignal.any`; those appear on ordinary UI paths.
 *
 * `__dshAnchorPolyfillState` reports what happened, because the polyfill is the
 * only way those popups position: `native`, `polyfill`, or `failed`.
 */

// The anchor polyfill is imported on demand rather than statically: on an engine
// old enough to fail parsing that vendor bundle, a static import would abort this
// whole module — including the API fills and the version gate above.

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
    + '平台无法运行。请升级到 Chrome 103 或更高版本后刷新页面；无法升级时请联系管理员。'
  banner.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;'
    + 'justify-content:center;padding:48px;background:#fff;color:#1f2328;'
    + 'font:16px/1.9 system-ui,-apple-system,"Microsoft YaHei",sans-serif;text-align:center;'
  const show = () => { if (!banner.isConnected && document.body !== null) document.body.append(banner) }
  if (document.body === null) document.addEventListener('DOMContentLoaded', show, { once: true })
  else show()
}

// --- Standard methods this bundle targets --------------------------------
// `Promise.withResolvers` is the one that actually blocks the platform: the
// Session binding and the Remote stream client construct their readiness
// promises with it, so on any engine below Chromium 119 the connection never
// binds and the banner sits on "reconnecting" forever — no amount of refreshing
// helps.
//
// This file is loaded as a classic script so these fills exist during parsing:
// the host injects parser-time inline scripts that call into them, and a module
// script would not have run yet. Keep it free of static import/export.
if (typeof Promise.withResolvers !== 'function') {
  Promise.withResolvers = () => {
    let resolve
    let reject
    const promise = new Promise((accept, decline) => {
      resolve = accept
      reject = decline
    })
    return { promise, resolve, reject }
  }
}
if (typeof structuredClone !== 'function') {
  // Client callers clone plain JSON-shaped config, which this covers.
  globalThis.structuredClone = (value) => JSON.parse(JSON.stringify(value))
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
if (typeof Object.hasOwn !== 'function') {
  Object.hasOwn = (target, key) => Object.prototype.hasOwnProperty.call(target, key)
}
if (typeof Array.prototype.at !== 'function') {
  Object.defineProperty(Array.prototype, 'at', {
    configurable: true, writable: true,
    value(index) {
      const offset = Math.trunc(index) || 0
      return this[offset < 0 ? this.length + offset : offset]
    },
  })
}
if (typeof Array.prototype.findLast !== 'function') {
  Object.defineProperty(Array.prototype, 'findLast', {
    configurable: true, writable: true,
    value(predicate, thisArg) {
      for (let index = this.length - 1; index >= 0; index -= 1) {
        if (predicate.call(thisArg, this[index], index, this)) return this[index]
      }
      return undefined
    },
  })
}
if (typeof Array.prototype.findLastIndex !== 'function') {
  Object.defineProperty(Array.prototype, 'findLastIndex', {
    configurable: true, writable: true,
    value(predicate, thisArg) {
      for (let index = this.length - 1; index >= 0; index -= 1) {
        if (predicate.call(thisArg, this[index], index, this)) return index
      }
      return -1
    },
  })
}
if (typeof AbortSignal.timeout !== 'function') {
  AbortSignal.timeout = (milliseconds) => {
    const controller = new AbortController()
    setTimeout(() => { controller.abort(new DOMException('signal timed out', 'TimeoutError')) }, milliseconds)
    return controller.signal
  }
}
if (typeof Array.prototype.toSorted !== 'function') {
  Object.defineProperty(Array.prototype, 'toSorted', {
    configurable: true, writable: true,
    value(compare) { return [...this].sort(compare) },
  })
}
if (typeof Array.prototype.toReversed !== 'function') {
  Object.defineProperty(Array.prototype, 'toReversed', {
    configurable: true, writable: true,
    value() { return [...this].reverse() },
  })
}
if (typeof Array.prototype.toSpliced !== 'function') {
  Object.defineProperty(Array.prototype, 'toSpliced', {
    configurable: true, writable: true,
    value(start, deleteCount, ...items) {
      const copy = [...this]
      copy.splice(start, deleteCount, ...items)
      return copy
    },
  })
}
if (typeof AbortSignal.any !== 'function') {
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
  /** JavaScript style property, CSS property, and the data attribute carrying the value. */
  const MIRRORED = [
    ['anchorName', 'anchor-name', 'data-dsh-anchor-name'],
    ['positionAnchor', 'position-anchor', 'data-dsh-anchor-position'],
  ]
  const written = new Set()
  let queued = false

  /**
   * Copy one element's anchor declarations into generated CSS text.
   * @param element - node whose anchor declaration may exist as a data
   * attribute (components mirror it there) or only as a JavaScript style value.
   * @returns whether a new rule appeared (the polyfill must run again).
   */
  const mirror = (element) => {
    if (!(element instanceof Element)) return false
    const style = element.style
    let added = false
    for (const [jsName, cssName, attribute] of MIRRORED) {
      const declared = element.getAttribute(attribute)
      const inherited = style !== undefined && typeof style[jsName] === 'string' ? style[jsName] : ''
      const value = declared ?? inherited
      if (typeof value !== 'string' || value === '') continue
      if (declared === null) element.setAttribute(attribute, value)
      const rule = `[${attribute}="${CSS.escape(value)}"] { ${cssName}: ${value}; }`
      if (written.has(rule)) continue
      written.add(rule)
      const sheet = document.createElement('style')
      sheet.setAttribute('data-dsh-anchor-mirror', '')
      sheet.textContent = `${rule}\n`
      document.head.append(sheet)
      added = true
    }
    return added
  }

  /**
   * Mirror one added subtree.
   * @param root - added node, or an element whose style attribute changed.
   * @returns whether a new rule appeared.
   */
  const scan = (root) => {
    if (!(root instanceof Element)) return false
    let added = mirror(root)
    for (const child of root.querySelectorAll('*')) added = mirror(child) || added
    return added
  }

  const run = () => import('./css-anchor-positioning-fn.js')
    .then((module) => module.default())
    .catch((error) => {
      globalThis.__dshAnchorPolyfillState = 'failed'
      console.error('[anchor-polyfill] positioning failed', error)
    })

  const schedule = () => {
    if (queued) return
    queued = true
    requestAnimationFrame(() => {
      queued = false
      void run()
    })
  }

  // Popups mount one commit before their styles are readable, and lists of
  // menus appear on later renders; a mutation pass catches both without
  // scanning the whole document on every open. The two mirror attributes are
  // observed because components publish them after mount (a portaled menu names
  // its trigger in an effect), so watching only `class`/`style` would leave that
  // anchor nameless and the popup unpositioned.
  const observer = new MutationObserver((records) => {
    let added = false
    for (const record of records) {
      if (record.type === 'attributes') added = mirror(record.target) || added
      else for (const node of record.addedNodes) added = scan(node) || added
    }
    if (added) schedule()
  })
  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['class', 'style', 'data-dsh-anchor-name', 'data-dsh-anchor-position'],
  })

  // Components that publish an anchor name after mount call this directly. The
  // observer normally catches the attribute write, but a popup must not depend
  // on attribute observation to position.
  globalThis.__dshAnchorMirror = (element) => {
    if (mirror(element)) schedule()
  }

  // Menu code calls this after a popup mounts; the mirror has already run for
  // that subtree, so one more polyfill pass is all that is missing.
  globalThis.__dshAnchorPolyfill = () => { void run() }
  void run()
}
