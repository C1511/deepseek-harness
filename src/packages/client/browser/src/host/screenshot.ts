/** Save browser screenshots as ordinary workspace files. */
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, relative } from 'node:path'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { FileSystem } from '@deepseek-ai/dsh-fs'
import type { WorkingDirectoryService } from '@deepseek-ai/dsh-working-directory'

/** Filesystem capabilities needed to publish a screenshot. */
export interface ScreenshotServices {
  readonly workingDirectory: Pick<WorkingDirectoryService, 'ensure'>
  readonly fs: Pick<FileSystem, 'resolve' | 'processPath'>
}

/**
 * Write PNG bytes beneath the Session's current directory by default.
 * @param services - working-directory owner and filesystem path mapper.
 * @param agent - calling Agent whose current directory owns a relative result.
 * @param requestedPath - optional relative or absolute PNG destination.
 * @param data - complete PNG bytes captured from Chromium.
 * @param signal - cancels directory validation and file publication.
 * @returns the absolute path in the filesystem's execution world.
 */
export async function saveScreenshot(
  services: ScreenshotServices,
  agent: Agent,
  requestedPath: string | undefined,
  data: Uint8Array,
  signal: AbortSignal,
): Promise<string> {
  const requested = requestedPath?.trim()
  if (requested !== undefined && requested.length === 0) throw new Error('screenshot path must not be empty')
  const name = requested === undefined ? `browser-screenshot-${randomUUID()}.png` : requested
  if (!/\.png$/iu.test(name)) throw new Error('screenshot path must end in .png')

  const cwd = await services.workingDirectory.ensure(agent, signal)
  const target = await services.fs.resolve(name, { cwd, signal })
  const path = services.fs.processPath(target)
  const outside = relative(cwd, path)
  if (outside === '..' || outside.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) || isAbsolute(outside)) {
    throw new Error('screenshot path must stay within the current working directory')
  }
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, data, { mode: 0o600, signal })
  return path
}
