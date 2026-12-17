/**
 * Wire protocol shared by the plugin's Host and Client halves.
 *
 * Nothing here may import a DSH runtime value: the Client bundle is built from
 * these same files, so this module must stay plain JSON-shaped types.
 * @module dsh-browser/protocol
 */

/** Protocol revision; a Client that disagrees must refuse to attach. */
export const PROTOCOL_VERSION = 2

/** Exact HTTP routes the Host owns below the API channel. */
export const ROUTE_STATUS = '/api/dsh-browser/status'
/** List and manage open tabs. */
export const ROUTE_VIEWS = '/api/dsh-browser/views'
/** Manage stored browser profiles. */
export const ROUTE_PROFILE = '/api/dsh-browser/profile'
/** WebSocket endpoint for screencast and input. */
export const WS_PATH = '/api/dsh-browser/ws'
/** Custom close code when a browser slot is reclaimed for another Session. */
export const WS_CLOSE_REASSIGNED = 4409

/** Who is driving the browser right now. */
export type ControlState = 'idle' | 'agent' | 'human'

/** One browser view (tab) as the Client sees it. */
export interface ViewSummary {
  readonly viewId: string
  readonly url: string
  readonly title: string
  readonly loading: boolean
}

/** The Host's answer to a status poll. */
export interface StatusPayload {
  readonly protocol: number
  /** Version of the Host build answering this request. */
  readonly version: string
  readonly state: ControlState
  readonly holder: 'agent' | 'human' | undefined
  readonly leaseExpiresAt: number | undefined
  readonly views: readonly ViewSummary[]
  readonly activeViewId: string | undefined
  readonly viewport: { readonly width: number; readonly height: number }
  /** Present while the Agent is waiting for a human action. */
  readonly request: { readonly reason: string; readonly startedAt: number } | undefined
  readonly profile: 'persistent' | 'ephemeral'
  /** Windows currently mirroring this browser; idle reclamation needs zero. */
  readonly watching: number
  readonly runs: { readonly active: number; readonly max: number }
}

/** Client to Host frames. */
export type ClientFrame =
  | { readonly t: 'hello'; readonly proto: number }
  | { readonly t: 'ack'; readonly frameId: number }
  | {
    readonly t: 'mouse'
    readonly type: 'down' | 'up' | 'move'
    readonly x: number
    readonly y: number
    readonly button: 0 | 1 | 2
    readonly clickCount: number
    readonly modifiers: number
  }
  | { readonly t: 'wheel'; readonly x: number; readonly y: number; readonly dx: number; readonly dy: number }
  | {
    readonly t: 'key'
    readonly type: 'down' | 'up'
    readonly key: string
    readonly code: string
    readonly vk: number
    readonly text?: string
    readonly modifiers: number
  }
  | { readonly t: 'text'; readonly text: string }
  | { readonly t: 'resize'; readonly cssWidth: number; readonly cssHeight: number; readonly devicePixelRatio?: number }
  | { readonly t: 'navigate'; readonly url: string }
  | { readonly t: 'back' }
  | { readonly t: 'forward' }
  | { readonly t: 'reload' }
  | { readonly t: 'control'; readonly action: 'take' | 'release' }
  | { readonly t: 'human-done' }
  | { readonly t: 'view'; readonly action: 'select' | 'create' | 'close'; readonly viewId?: string }

/** Host to Client frames (text frames; binary frames carry screencast JPEGs). */
export type ServerFrame =
  | {
    readonly t: 'ready'
    readonly proto: number
    readonly state: ControlState
    readonly views: readonly ViewSummary[]
    readonly activeViewId: string | undefined
    readonly viewport: { readonly width: number; readonly height: number }
    readonly request: { readonly reason: string; readonly startedAt: number } | undefined
  }
  | {
    readonly t: 'views'
    readonly views: readonly ViewSummary[]
    readonly activeViewId: string | undefined
  }
  | { readonly t: 'nav'; readonly viewId: string; readonly url: string; readonly title: string; readonly loading: boolean }
  | { readonly t: 'state'; readonly state: ControlState; readonly holder: 'agent' | 'human' | undefined; readonly leaseExpiresAt: number | undefined }
  | { readonly t: 'request'; readonly reason: string; readonly startedAt: number }
  | { readonly t: 'request-done'; readonly outcome: 'released' | 'timeout' | 'cancelled' }
  | { readonly t: 'viewport'; readonly width: number; readonly height: number }
  | { readonly t: 'error'; readonly code: string; readonly message: string }

/** Host to Client session-level notifications on `?mode=events`. */
export type BrowserEventFrame =
  | { readonly t: 'session-open'; readonly agentId: string; readonly reason: 'agent' | 'request' }

/** Binary frame layout: [0x01][frameId uint32 BE][JPEG bytes]. */
export const FRAME_MAGIC = 0x01
/** Bytes preceding each JPEG payload. */
export const FRAME_HEADER_BYTES = 5
/** Optional binary payload identifying the BrowserView that produced a frame. */
export const FRAME_VIEW_ID = 'dsh-browser-view'

/** Encode one screencast frame, optionally tagged with its owning view. */
export function encodeScreencastFrame(frameId: number, jpeg: Uint8Array, viewId?: string): Uint8Array<ArrayBuffer> {
  if (viewId === undefined) {
    const payload = new Uint8Array(FRAME_HEADER_BYTES + jpeg.byteLength)
    const header = new DataView(payload.buffer)
    header.setUint8(0, FRAME_MAGIC)
    header.setUint32(1, frameId >>> 0)
    payload.set(jpeg, FRAME_HEADER_BYTES)
    return payload
  }
  const encoder = new TextEncoder()
  const id = encoder.encode(viewId)
  const kind = encoder.encode(FRAME_VIEW_ID)
  if (id.byteLength > 255) throw new Error('browser view id is too long for a screencast frame')
  const payload = new Uint8Array(1 + kind.byteLength + 1 + id.byteLength + 4 + jpeg.byteLength)
  let offset = 0
  payload[offset++] = FRAME_VIEW_ID.length
  payload.set(kind, offset)
  offset += kind.byteLength
  payload[offset++] = id.byteLength
  payload.set(id, offset)
  offset += id.byteLength
  new DataView(payload.buffer).setUint32(offset, frameId >>> 0)
  offset += 4
  payload.set(jpeg, offset)
  return payload
}

/** Decoded screencast payload; legacy magic frames have no view identity. */
export interface DecodedScreencastFrame {
  readonly frameId: number
  readonly viewId: string | undefined
  readonly jpeg: Uint8Array<ArrayBuffer>
}

/** Decode current view-tagged or legacy magic-prefixed screencast bytes. */
export function decodeScreencastFrame(buffer: ArrayBuffer): DecodedScreencastFrame | undefined {
  if (buffer.byteLength === 0) return undefined
  const bytes = new Uint8Array(buffer)
  if (bytes[0] === FRAME_MAGIC) {
    if (buffer.byteLength < FRAME_HEADER_BYTES) return undefined
    return { frameId: new DataView(buffer).getUint32(1), viewId: undefined, jpeg: bytes.subarray(FRAME_HEADER_BYTES) }
  }
  const kindLength = bytes[0]
  if (kindLength !== FRAME_VIEW_ID.length || buffer.byteLength < 2 + kindLength) return undefined
  const decoder = new TextDecoder()
  let offset = 1
  if (decoder.decode(bytes.subarray(offset, offset + kindLength)) !== FRAME_VIEW_ID) return undefined
  offset += kindLength
  const idLength = bytes[offset]
  if (idLength === undefined) return undefined
  offset++
  if (offset + idLength > buffer.byteLength) return undefined
  const viewId = decoder.decode(bytes.subarray(offset, offset + idLength))
  offset += idLength
  if (offset + 4 > buffer.byteLength) return undefined
  const frameId = new DataView(buffer).getUint32(offset)
  offset += 4
  return { frameId, viewId, jpeg: bytes.subarray(offset) }
}

/**
 * Whether an HTTP(S) address is one this plugin is willing to open.
 * @param value - Candidate navigation URL.
 * @returns Whether navigation is allowed.
 */
export function isAllowedAddress(value: string): boolean {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
  if (url.username !== '' || url.password !== '') return false
  return url.hostname !== ''
}

/**
 * Normalize address-bar input into an absolute HTTP(S) URL, or `undefined` when it cannot be one.
 * @param input - Address bar text.
 * @returns The normalized URL when valid.
 */
export function normalizeAddress(input: string): string | undefined {
  const trimmed = input.trim()
  if (trimmed === '') return undefined
  // A scheme needs "://": without it, "localhost:8080" is a host and port, not a scheme.
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  if (!isAllowedAddress(candidate)) return undefined
  return new URL(candidate).href
}
