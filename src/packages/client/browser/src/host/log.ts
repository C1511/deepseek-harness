/**
 * Logging contract shared by the browser process, session, and views.
 * @module dsh-browser/host/log
 */

/** The slice of DSH's logger this plugin uses. */
export interface Log {
  debug(message: string, error?: unknown): void
  info(message: string): void
  warn(message: string, error?: unknown): void
  error(message: string, error?: unknown): void
}
