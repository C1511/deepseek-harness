/** Wire types for a single user's legal report worker. */

/** An HTTP operation executed by the local browser. */
export interface ClientFetchTask {
  id: string
  url: string
  method: 'GET' | 'POST'
  headers: Record<string, string>
  body?: string
  executionMode: 'EXTENSION_FETCH' | 'TAB_MAIN_WORLD'
  tabUrlPattern?: string
  timeoutMs: number
}

/** Raw reply or a recoverable bridge failure. */
export interface ClientFetchReply {
  ok: boolean
  status?: number
  statusText?: string
  contentType?: string
  bodyText?: string
  extractedRows?: string[][]
  errorCode?: string
  errorMessage?: string
}

/** CSS pixel bounds within the captured viewport. */
export type MetricBoxes = Record<string, { x: number; y: number; w: number; h: number }>
