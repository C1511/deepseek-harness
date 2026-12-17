/** Binary WebSocket compatibility, including browsers without Blob.arrayBuffer. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { binaryPayload } from '../src/client/binary.ts'

const originalArrayBuffer = Object.getOwnPropertyDescriptor(Blob.prototype, 'arrayBuffer')

afterEach(() => {
  vi.unstubAllGlobals()
  if (originalArrayBuffer !== undefined) Object.defineProperty(Blob.prototype, 'arrayBuffer', originalArrayBuffer)
})

describe('binaryPayload', () => {
  it('passes an ArrayBuffer through unchanged', async () => {
    const buffer = Uint8Array.from([1, 2, 3]).buffer
    await expect(binaryPayload(buffer)).resolves.toBe(buffer)
  })

  it('reads a Blob through the native API when available', async () => {
    const buffer = await binaryPayload(new Blob(['jpeg']))
    expect(new TextDecoder().decode(buffer)).toBe('jpeg')
  })

  it('falls back to FileReader when Blob.arrayBuffer is unavailable', async () => {
    Object.defineProperty(Blob.prototype, 'arrayBuffer', { value: undefined, configurable: true })
    class Reader {
      result: ArrayBuffer | null = null
      error: Error | null = null
      onload: (() => void) | undefined
      onerror: (() => void) | undefined
      readAsArrayBuffer(blob: Blob): void {
        void blob.text().then(text => {
          this.result = Uint8Array.from([...text].map(character => character.charCodeAt(0))).buffer
          this.onload?.()
        })
      }
    }
    vi.stubGlobal('FileReader', Reader)

    const buffer = await binaryPayload(new Blob(['jpeg']))
    expect(new TextDecoder().decode(buffer)).toBe('jpeg')
  })
})
