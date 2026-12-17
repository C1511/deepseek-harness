/** Resolve the Host account's Documents directory for first-use Workspace creation. */

import { mkdir, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'
import { runNativeCommand, type NativeCommandRunner } from '@deepseek-ai/dsh-native-command'
import { DEFAULT_WORKSPACE_DIRECTORY } from './default-workspace.ts'

/** Platform observations replaceable in directory-resolution tests. */
export interface DocumentsDirectoryInternals {
  readonly platform?: NodeJS.Platform
  readonly home?: string
  readonly dshHome?: string
  readonly lookupTimeoutMs?: number
  readonly run?: NativeCommandRunner
  readonly ensureDirectory?: (directory: string) => Promise<void>
  readonly onFallback?: (failedDirectory: string, fallbackDirectory: string, error: unknown) => void
}

/**
 * Validate a configured or OS-returned Documents path without resolving it against cwd.
 * @param directory - fully qualified directory spelling.
 * @param platform - Host platform.
 * @returns the normalized directory.
 */
export function validateDocumentsDirectory(directory: string, platform: NodeJS.Platform = process.platform): string {
  const paths = platform === 'win32' ? win32 : posix
  const root = paths.parse(directory).root
  if (!paths.isAbsolute(directory) || (platform === 'win32' && (root === '\\' || root === '/'))) {
    throw new Error(`Documents directory must be fully qualified: '${directory}'`)
  }
  return paths.normalize(directory)
}

function tryValidateDirectory(directory: string | undefined, platform: NodeJS.Platform): string | undefined {
  if (directory === undefined || directory === '') return undefined
  try {
    return validateDocumentsDirectory(directory, platform)
  } catch {
    return undefined
  }
}

async function lookupSystemDocuments(
  platform: NodeJS.Platform,
  home: string,
  signal: AbortSignal,
  run: NativeCommandRunner,
): Promise<string | undefined> {
  const paths = platform === 'win32' ? win32 : posix
  let stdout: string
  switch (platform) {
    case 'darwin':
      ({ stdout } = await run('osascript', [
        '-e', 'POSIX path of (path to documents folder from user domain without folder creation)',
      ], signal, 'hidden'))
      break
    case 'win32':
      ({ stdout } = await run('powershell.exe', [
        '-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
        '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); '
        + '[Environment]::GetFolderPath([Environment+SpecialFolder]::MyDocuments, '
        + '[Environment+SpecialFolderOption]::DoNotVerify)',
      ], signal, 'hidden'))
      break
    case 'linux':
      ({ stdout } = await run('xdg-user-dir', ['DOCUMENTS'], signal, 'hidden'))
      break
    default:
      return undefined
  }
  const directory = stdout.replace(/[\r\n]+$/, '')
  // XDG reports the home directory when this user directory is disabled.
  if (directory === '' || (platform === 'linux' && home !== '' && paths.normalize(directory) === paths.normalize(home))) {
    return undefined
  }
  return tryValidateDirectory(directory, platform)
}

function normalizeCandidateKey(directory: string, platform: NodeJS.Platform): string {
  return platform === 'win32' ? directory.toLowerCase() : directory
}

async function ensureDefaultDirectory(directory: string): Promise<void> {
  await mkdir(directory, { recursive: true })
  const canonical = await realpath(directory)
  if (!(await stat(canonical)).isDirectory()) {
    throw new Error(`default Workspace path is not a directory: '${directory}'`)
  }
}

/**
 * Resolve ordered first-use Workspace directory candidates on the Host without
 * creating files. When `documentsDirectory` is explicitly configured, only that
 * single location is returned; otherwise OS Documents lookup is followed by
 * `<home>/Documents`, `$DSH_HOME`, `<home>`, and `<home>/.dsh` fallbacks.
 * @param documentsDirectory - explicit deployment override for the system Documents directory.
 * @param signal - caller lifetime.
 * @param internals - platform facts, optional lookup deadline, and native command runner.
 * @returns deduplicated absolute candidate paths in preference order.
 */
export async function defaultWorkspaceDirectoryCandidates(
  documentsDirectory: string | undefined,
  signal: AbortSignal,
  internals: DocumentsDirectoryInternals = {},
): Promise<string[]> {
  const platform = internals.platform ?? process.platform
  const paths = platform === 'win32' ? win32 : posix
  signal.throwIfAborted()
  if (documentsDirectory !== undefined) {
    const validated = validateDocumentsDirectory(documentsDirectory, platform)
    signal.throwIfAborted()
    return [paths.join(validated, 'platform', DEFAULT_WORKSPACE_DIRECTORY)]
  }

  const home = internals.home ?? homedir()
  const run = internals.run ?? runNativeCommand
  const lookupSignal = internals.lookupTimeoutMs === undefined
    ? signal
    : AbortSignal.any([signal, AbortSignal.timeout(internals.lookupTimeoutMs)])
  let systemDocuments: string | undefined
  try {
    systemDocuments = await lookupSystemDocuments(platform, home, lookupSignal, run)
  } catch {
    signal.throwIfAborted()
    systemDocuments = undefined
  }
  signal.throwIfAborted()

  const candidates: string[] = []
  const seen = new Set<string>()
  const addBase = (base: string | undefined): void => {
    const valid = tryValidateDirectory(base, platform)
    if (valid === undefined) return
    const target = paths.join(valid, 'platform', DEFAULT_WORKSPACE_DIRECTORY)
    const key = normalizeCandidateKey(target, platform)
    if (seen.has(key)) return
    seen.add(key)
    candidates.push(target)
  }

  addBase(systemDocuments)
  const validHome = tryValidateDirectory(home, platform)
  if (validHome !== undefined) addBase(paths.join(validHome, 'Documents'))
  addBase(internals.dshHome ?? process.env.DSH_HOME)
  if (validHome !== undefined) {
    addBase(validHome)
    addBase(paths.join(validHome, '.dsh'))
  }

  if (candidates.length === 0) {
    throw new Error(`system Documents directory is unavailable on ${platform}`)
  }
  return candidates
}

/**
 * Resolve the highest-priority first-use directory on the Host without creating
 * files. Falls back to `<home>/Documents` (or `$DSH_HOME`) when OS Documents
 * lookup is unavailable or times out, while still respecting explicit
 * configuration and caller cancellation.
 * @param documentsDirectory - explicit deployment override for the system Documents directory.
 * @param signal - caller lifetime.
 * @param internals - platform facts, optional lookup deadline, and native command runner.
 * @returns the primary absolute candidate path.
 */
export async function defaultWorkspaceDirectory(
  documentsDirectory: string | undefined,
  signal: AbortSignal,
  internals: DocumentsDirectoryInternals = {},
): Promise<string> {
  const [first] = await defaultWorkspaceDirectoryCandidates(documentsDirectory, signal, internals)
  if (first === undefined) {
    throw new Error(`system Documents directory is unavailable on ${internals.platform ?? process.platform}`)
  }
  return first
}

/**
 * Resolve and create the first-use Workspace directory on disk. When
 * `documentsDirectory` is omitted and creating the primary candidate fails
 * (for example, Windows Controlled Folder Access or an unwritable Documents
 * mount), tries the remaining fallback candidates before failing.
 * @param documentsDirectory - explicit deployment override for the system Documents directory.
 * @param signal - caller lifetime.
 * @param internals - platform facts, lookup deadline, command runner, and directory creator.
 * @returns the created absolute candidate path.
 */
export async function prepareDefaultWorkspaceDirectory(
  documentsDirectory: string | undefined,
  signal: AbortSignal,
  internals: DocumentsDirectoryInternals = {},
): Promise<string> {
  const candidates = await defaultWorkspaceDirectoryCandidates(documentsDirectory, signal, internals)
  const [primary] = candidates
  if (primary === undefined) {
    throw new Error(`system Documents directory is unavailable on ${internals.platform ?? process.platform}`)
  }
  const ensureDirectory = internals.ensureDirectory ?? ensureDefaultDirectory
  let firstError: unknown
  for (const candidate of candidates) {
    signal.throwIfAborted()
    try {
      await ensureDirectory(candidate)
      if (candidate !== primary) internals.onFallback?.(primary, candidate, firstError)
      return candidate
    } catch (error) {
      if (signal.aborted) throw signal.reason
      if (candidate === primary) firstError = error
    }
  }
  throw firstError
}
