/** Workspace publication contract for browser screenshots. */
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { FsTarget } from '@deepseek-ai/dsh-fs'
import { saveScreenshot, type ScreenshotServices } from '../src/host/screenshot.ts'

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const agent = { id: 'session-a' } as Agent

async function fixture() {
  const cwd = await mkdtemp(join(tmpdir(), 'dsh-browser-screenshot-'))
  const services: ScreenshotServices = {
    workingDirectory: { ensure: async () => cwd },
    fs: {
      async resolve(path, options) {
        const base = options?.cwd
        if (base === undefined) throw new Error('fixture requires cwd')
        const displayPath = resolve(base, path)
        return { targetKey: displayPath as FsTarget['targetKey'], displayPath }
      },
      processPath: target => target.displayPath,
    },
  }
  return { cwd, services }
}

describe('saveScreenshot', () => {
  it('creates a unique PNG in the current working directory by default', async () => {
    const { cwd, services } = await fixture()
    try {
      const first = await saveScreenshot(services, agent, undefined, PNG, new AbortController().signal)
      const second = await saveScreenshot(services, agent, undefined, PNG, new AbortController().signal)

      expect(dirname(first)).toBe(cwd)
      expect(first).not.toBe(second)
      expect(first).toMatch(/browser-screenshot-.*\.png$/iu)
      expect([...await readFile(first)]).toEqual([...PNG])
      expect((await stat(first)).isFile()).toBe(true)
    } finally {
      await rm(cwd, { recursive: true, force: true })
    }
  })

  it('creates parent directories for a requested workspace-relative PNG', async () => {
    const { cwd, services } = await fixture()
    try {
      const path = await saveScreenshot(services, agent, 'captures/baidu.png', PNG, new AbortController().signal)

      expect(path).toBe(resolve(cwd, 'captures/baidu.png'))
      expect([...await readFile(path)]).toEqual([...PNG])
    } finally {
      await rm(cwd, { recursive: true, force: true })
    }
  })

  it('rejects an empty or non-PNG destination before writing', async () => {
    const { cwd, services } = await fixture()
    try {
      await expect(saveScreenshot(services, agent, ' ', PNG, new AbortController().signal)).rejects.toThrow('must not be empty')
      await expect(saveScreenshot(services, agent, 'capture.jpg', PNG, new AbortController().signal)).rejects.toThrow('must end in .png')
      await expect(stat(resolve(cwd, 'capture.jpg'))).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      await rm(cwd, { recursive: true, force: true })
    }
  })

  it('rejects a destination outside the current working directory', async () => {
    const { cwd, services } = await fixture()
    try {
      await expect(saveScreenshot(services, agent, '../outside.png', PNG, new AbortController().signal))
        .rejects.toThrow('must stay within the current working directory')
      await expect(stat(resolve(cwd, '../outside.png'))).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      await rm(cwd, { recursive: true, force: true })
    }
  })
})
