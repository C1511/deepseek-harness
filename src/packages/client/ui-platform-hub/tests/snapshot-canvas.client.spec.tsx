// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { SystemSnapshotCanvas } from '../src/client/legal-report/components/SystemSnapshotCanvas.tsx'
import { INITIAL_SYSTEM_SKILLS } from '../src/client/legal-report/data/mockData.ts'
import { parseClientPayloadToEvidence } from '../src/client/legal-report/utils/clientBridge.ts'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('fits snapshot inside padded container without scrollbar resize oscillation', async () => {
  const skill = INITIAL_SYSTEM_SKILLS[0]!
  const evidence = await parseClientPayloadToEvidence(
    JSON.stringify({ total_alarm: 135, admin_accepted: 48, criminal_filed: 87 }),
    skill,
    '2026-12-17',
    'DEMO',
  )

  let resizeCallback: ResizeObserverCallback | null = null
  const observe = vi.fn()
  const disconnect = vi.fn()
  class MockResizeObserver {
    constructor(cb: ResizeObserverCallback) { resizeCallback = cb }
    observe = observe
    unobserve = vi.fn()
    disconnect = disconnect
  }
  vi.stubGlobal('ResizeObserver', MockResizeObserver)

  let clientW = 580
  let clientH = 380
  const offsetW = 580
  const offsetH = 380
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(offsetW)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(offsetH)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => clientW)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => clientH)

  const originalGetComputedStyle = window.getComputedStyle.bind(window)
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el) => {
    const style = originalGetComputedStyle(el)
    if (el instanceof HTMLElement && el.classList.contains('sz-snap-scroll')) {
      return { ...style, paddingLeft: '14px', paddingRight: '14px', paddingTop: '14px', paddingBottom: '14px' } as CSSStyleDeclaration
    }
    return style
  })

  const { container } = render(
    <SystemSnapshotCanvas
      evidence={evidence}
      activeMetricKey={evidence.metrics[0]?.metric_key ?? null}
      zoom={1}
    />,
  )

  const scrollEl = container.querySelector('.sz-snap-scroll') as HTMLDivElement
  const frameEl = container.querySelector('.sz-snap-frame') as HTMLDivElement
  expect(observe).toHaveBeenCalledWith(scrollEl, { box: 'border-box' })

  const initialW = parseInt(frameEl.style.width, 10)
  const initialH = parseInt(frameEl.style.height, 10)
  // Frame + 28px scroll padding + 2px frame border must fit strictly inside the 580x380 box.
  expect(initialW + 30).toBeLessThanOrEqual(offsetW)
  expect(initialH + 30).toBeLessThanOrEqual(offsetH)

  // Even if inner scrollbars reduce clientWidth/clientHeight, border-box sizing must keep frame stable.
  clientW = offsetW - 17
  clientH = offsetH - 17
  act(() => {
    resizeCallback?.([], {} as ResizeObserver)
  })
  expect(parseInt(frameEl.style.width, 10)).toBe(initialW)
  expect(parseInt(frameEl.style.height, 10)).toBe(initialH)
})
