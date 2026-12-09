/**
 * Explicit placement for menu layers on engines without CSS anchor positioning.
 *
 * The government build's anchor polyfill resolves plain `anchor()` lengths but
 * drops the `@position-try` rules every portalled card relies on to stay inside
 * the viewport. On Chromium below 125 the card therefore lands on the window
 * fallback — the top of the page — instead of beside its trigger. These helpers
 * write the same placement as inline offsets, which outrank the CSS rules, and
 * keep it current while the page scrolls, zooms, or the card changes size.
 * Engines with native support never call them and keep the pure-CSS behavior.
 */

/** Gap between an anchor and its card, matching Menu.module.css. */
const GAP = 4
/** Inset every card keeps from the viewport edges, matching Menu.module.css. */
const MARGIN = 12

/** Side of the anchor a card opens on. */
export type PlacementSide = 'bottom' | 'top' | 'right'

/** Alignment of a card against the anchor's inline edges. */
export type PlacementAlign = 'start' | 'end'

/** Placement request for one fixed-position card. */
export interface PlacementOptions {
  /** Side of the anchor to open on; `bottom` by default. */
  side?: PlacementSide
  /** Inline alignment against the anchor; `start` by default. */
  align?: PlacementAlign
  /** Take the anchor's own box instead of opening beside it (a child page card). */
  cover?: boolean
  /** Never be narrower than the anchor (a card kept as wide as its trigger). */
  matchWidth?: boolean
  /**
   * Extra distance from the anchor's top edge, read on every placement: a child
   * card aligns with the active row inside a parent card that may scroll.
   */
  offsetTop?: () => number
}

/** Resolved inline placement for one fixed-position card. */
export interface Placement {
  top: number
  left: number
  minWidth?: number
}

/**
 * Report whether the page emulates anchor positioning through the polyfill.
 * @returns true when CSS anchor positioning is emulated, false on a native engine.
 */
export function isLegacyAnchorEngine(): boolean {
  return (globalThis as { readonly __dshAnchorPolyfillState?: string }).__dshAnchorPolyfillState === 'polyfill'
}

/** Layout viewport size, excluding the classic scrollbars. */
function viewportSize(): { width: number; height: number } {
  const root = document.documentElement
  return {
    width: root.clientWidth || window.innerWidth,
    height: root.clientHeight || window.innerHeight,
  }
}

/**
 * Compute a fixed-position card's offsets inside the layout viewport: below,
 * above, or beside the anchor, flipped when that side lacks room, and clamped to
 * the shared margins.
 * @param anchor - anchor rectangle in client coordinates.
 * @param card - card's natural size.
 * @param viewport - layout viewport size.
 * @param options - side, alignment, cover, and minimum width.
 * @returns the offsets and any minimum width to write as inline styles.
 */
export function placeCard(
  anchor: { readonly top: number; readonly bottom: number; readonly left: number; readonly right: number; readonly width: number },
  card: { readonly width: number; readonly height: number },
  viewport: { readonly width: number; readonly height: number },
  options: Pick<PlacementOptions, 'side' | 'align' | 'cover' | 'matchWidth'> = {},
): Placement {
  const { side = 'bottom', align = 'start', cover = false, matchWidth = false } = options
  const width = Math.min(card.width, viewport.width - MARGIN * 2)
  const height = Math.min(card.height, viewport.height - MARGIN * 2)
  const clampX = (value: number): number => Math.max(MARGIN, Math.min(value, viewport.width - MARGIN - width))
  const clampY = (value: number): number => Math.max(MARGIN, Math.min(value, viewport.height - MARGIN - height))
  let top: number
  let left: number
  if (cover) {
    top = clampY(anchor.top)
    left = clampX(anchor.left)
  } else if (side === 'right') {
    const beside = anchor.right + GAP
    left = clampX(beside + width > viewport.width - MARGIN ? anchor.left - GAP - width : beside)
    top = clampY(anchor.top)
  } else {
    const below = anchor.bottom + GAP
    const above = anchor.top - GAP - height
    const belowFits = below + height <= viewport.height - MARGIN
    const aboveFits = above >= MARGIN
    const preferBelow = side === 'bottom'
    top = clampY(preferBelow ? (belowFits || !aboveFits ? below : above) : (aboveFits || !belowFits ? above : below))
    left = clampX(align === 'end' ? anchor.right - width : anchor.left)
  }
  return matchWidth
    ? { top, left, minWidth: Math.min(anchor.width, viewport.width - MARGIN * 2) }
    : { top, left }
}

/**
 * Place a fixed-position card against an anchor now and keep it placed while the
 * page scrolls, the window resizes, or either box changes size.
 * @param card - the portalled card element.
 * @param anchor - resolves the element to place against; null leaves the card alone.
 * @param options - placement request; `offsetTop` is re-read on every placement.
 * @returns cleanup that stops tracking; the last placement stays on the card,
 * which keeps a fading card in place until its owner removes it.
 */
export function trackFixedPlacement(
  card: HTMLElement,
  anchor: () => Element | null,
  options: PlacementOptions = {},
): () => void {
  let frame = 0
  const apply = (): void => {
    frame = 0
    const element = anchor()
    if (element === null || !element.isConnected) return
    const rect = element.getBoundingClientRect()
    const shift = options.offsetTop?.() ?? 0
    const anchorRect = shift === 0 ? rect : new DOMRect(rect.left, rect.top + shift, rect.width, rect.height)
    const box = card.getBoundingClientRect()
    const placement = placeCard(anchorRect, { width: box.width, height: box.height }, viewportSize(), options)
    card.style.position = 'fixed'
    card.style.top = `${placement.top}px`
    card.style.left = `${placement.left}px`
    card.style.right = 'auto'
    card.style.bottom = 'auto'
    if (placement.minWidth !== undefined && placement.minWidth > 0) card.style.minWidth = `${placement.minWidth}px`
    else card.style.removeProperty('min-width')
  }
  const schedule = (): void => {
    if (frame === 0) frame = requestAnimationFrame(apply)
  }
  apply()
  window.addEventListener('scroll', schedule, true)
  window.addEventListener('resize', schedule)
  const observer = new ResizeObserver(schedule)
  observer.observe(card)
  const element = anchor()
  if (element !== null) observer.observe(element)
  return () => {
    if (frame !== 0) cancelAnimationFrame(frame)
    window.removeEventListener('scroll', schedule, true)
    window.removeEventListener('resize', schedule)
    observer.disconnect()
  }
}
