import { afterEach, expect, it, vi } from 'vitest'
import { rerunAnchorPolyfill } from '../src/anchor-polyfill.ts'

const host = globalThis as { __dshAnchorPolyfill?: () => void }

afterEach(() => {
  delete host.__dshAnchorPolyfill
})

it('runs the polyfill hook a deployment installed', () => {
  const rerun = vi.fn()
  host.__dshAnchorPolyfill = rerun
  rerunAnchorPolyfill()
  expect(rerun).toHaveBeenCalledTimes(1)
})

it('is a no-op when no hook is installed', () => {
  expect(() => { rerunAnchorPolyfill() }).not.toThrow()
})
