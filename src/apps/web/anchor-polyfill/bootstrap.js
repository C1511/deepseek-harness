/**
 * Government build only: apply the CSS anchor-positioning polyfill on engines
 * that predate native support (Chromium < 125). Engines with native support
 * skip it, and leave the re-run hook undefined so UI code stays a no-op.
 */
import polyfill from './css-anchor-positioning-fn.js'

if (typeof CSS === 'undefined' || !CSS.supports('anchor-name: --a')) {
  const run = () => { void polyfill().catch(() => {}) }
  globalThis.__dshAnchorPolyfill = run
  run()
}
