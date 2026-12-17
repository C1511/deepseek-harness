/** Screencast wire identity, ordering, and active-view filtering. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFrameQueue } from '../src/client/frames.ts'
import { decodeScreencastFrame, encodeScreencastFrame } from '../src/shared/protocol.ts'

function buffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer as ArrayBuffer
}

afterEach(() => { vi.restoreAllMocks() })

describe('screencast protocol', () => {
  it('round-trips a view-tagged frame', () => {
    const jpeg = Uint8Array.from([1, 2, 3, 4])
    const frame = decodeScreencastFrame(buffer(encodeScreencastFrame(42, jpeg, 'view-b')))

    expect(frame?.frameId).toBe(42)
    expect(frame?.viewId).toBe('view-b')
    expect([...frame!.jpeg]).toEqual([...jpeg])
  })

  it('keeps legacy magic frames readable without a view id', () => {
    const frame = decodeScreencastFrame(buffer(encodeScreencastFrame(7, Uint8Array.from([5, 6]))))

    expect(frame).toMatchObject({ frameId: 7, viewId: undefined })
    expect([...frame!.jpeg]).toEqual([5, 6])
  })
})

describe('createFrameQueue', () => {
  it('preserves arrival order when a later Blob converts faster', async () => {
    const original = Blob.prototype.arrayBuffer
    vi.spyOn(Blob.prototype, 'arrayBuffer').mockImplementation(async function (this: Blob) {
      const result = await original.call(this)
      await new Promise(resolve => setTimeout(resolve, this.size > 100 ? 20 : 0))
      return result
    })
    const drawn: number[] = []
    const acked: number[] = []
    const queue = createFrameQueue({
      visible: () => true,
      draw: frame => { drawn.push(frame.frameId) },
      ack: frameId => { acked.push(frameId) },
      fail: () => { throw new Error('frame failed') },
    })

    queue.push(new Blob([encodeScreencastFrame(1, new Uint8Array(200), 'view-a')]))
    queue.push(new Blob([encodeScreencastFrame(2, new Uint8Array(1), 'view-a')]))
    await vi.waitFor(() => { expect(acked).toEqual([1, 2]) })
    expect(drawn).toEqual([1, 2])
  })

  it('acks but never draws a frame from an inactive view', async () => {
    const drawn: number[] = []
    const acked: number[] = []
    const queue = createFrameQueue({
      visible: viewId => viewId === 'view-new',
      draw: frame => { drawn.push(frame.frameId) },
      ack: frameId => { acked.push(frameId) },
      fail: () => { throw new Error('frame failed') },
    })

    queue.push(new Blob([encodeScreencastFrame(1, Uint8Array.from([1]), 'view-old')]))
    queue.push(new Blob([encodeScreencastFrame(2, Uint8Array.from([2]), 'view-new')]))
    await vi.waitFor(() => { expect(acked).toEqual([1, 2]) })
    expect(drawn).toEqual([2])
  })
})
