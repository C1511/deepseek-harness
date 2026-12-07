/**
 * Re-run the CSS anchor-positioning polyfill when the deployment installed one
 * for engines without native support. The government build emits that hook; in
 * every other build, and on engines with native support, this is a no-op.
 */
export function rerunAnchorPolyfill(): void {
  const rerun = (globalThis as typeof globalThis & { readonly __dshAnchorPolyfill?: () => void })
    .__dshAnchorPolyfill
  rerun?.()
}
