/** Resolve authenticated report requests inside the current portal user prefix. */
import { portalCsrfToken } from '../../portal-endpoint.ts'

/** Resolve a report route.
 * @param route - Path below legal-report, including an optional query.
 * @returns Absolute browser URL.
 */
export function legalUrl(route: string): string {
  return new URL(`api/legal-report/${route}`, document.baseURI).href
}

/** Check cancellation on browsers predating AbortSignal.throwIfAborted.
 * @param signal - Collection lifetime.
 * @returns Normally while the operation is active.
 */
export function checkCancellation(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
}

/** Submit JSON to the current user's Host.
 * @param route - Report route.
 * @param body - JSON request.
 * @param signal - Operation lifetime.
 * @returns Decoded Host response.
 */
export async function legalPost<T>(route: string, body: object, signal?: AbortSignal): Promise<T> {
  const response = await window.fetch(legalUrl(route), {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': portalCsrfToken() },
    body: JSON.stringify(body), signal: signal ?? null,
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return await response.json() as T
}
