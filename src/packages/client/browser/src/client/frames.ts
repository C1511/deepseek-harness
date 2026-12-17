/** Ordered screencast decoding, filtering, drawing, and acknowledgement. */
import { decodeScreencastFrame, type DecodedScreencastFrame } from '../shared/protocol.ts'
import { binaryPayload } from './binary.ts'

export interface FrameQueueHandlers {
  readonly visible: (viewId: string | undefined) => boolean
  readonly draw: (frame: DecodedScreencastFrame) => void
  readonly ack: (frameId: number) => void
  readonly fail: () => void
}

/** Serialize the entire receive path so slow Blob reads cannot reorder frames. */
export function createFrameQueue(handlers: FrameQueueHandlers) {
  let pending = Promise.resolve()
  return {
    push(data: ArrayBuffer | Blob): void {
      pending = pending.then(async () => {
        const buffer = await binaryPayload(data)
        const frame = decodeScreencastFrame(buffer)
        if (frame === undefined) throw new Error('invalid browser frame')
        // Inactive views still need their ACK, but must never paint over the
        // currently selected page when an older frame finishes later.
        if (handlers.visible(frame.viewId)) handlers.draw(frame)
        handlers.ack(frame.frameId)
      }).catch(handlers.fail)
    },
  }
}
