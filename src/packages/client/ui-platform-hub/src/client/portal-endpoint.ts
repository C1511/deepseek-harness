/**
 * Shared plumbing for the platform pages that talk to the portal over
 * same-origin `/_dsh/*` endpoints.
 *
 * The portal is the only writer of account state, and it authenticates with its
 * own cookie; these helpers keep the CSRF echo and failure decoding identical
 * across those pages.
 */

/** CSRF cookie the portal issues at login. */
const CSRF_COOKIE = 'dsh_csrf'

/** Read the portal's CSRF token from the cookie jar. */
export function portalCsrfToken(): string {
  for (const part of document.cookie.split(';')) {
    const index = part.indexOf('=')
    if (index <= 0) continue
    if (part.slice(0, index).trim() === CSRF_COOKIE) return decodeURIComponent(part.slice(index + 1).trim())
  }
  return ''
}

/**
 * Turn a refused response into the message the page shows.
 * @param response - refused portal response.
 * @returns the portal's own message, or the HTTP status when it sent none.
 */
export async function portalFailure(response: Response): Promise<string> {
  try {
    const body = await response.json() as { message?: unknown }
    if (typeof body.message === 'string' && body.message !== '') return body.message
  } catch {
    /* A proxy or the web server may answer with HTML; report the status instead. */
  }
  return `HTTP ${response.status}`
}
