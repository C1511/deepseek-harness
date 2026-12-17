import { describe, expect, it, vi } from 'vitest'
import type { NativeCommandRunner } from '@deepseek-ai/dsh-native-command'
import {
  defaultWorkspaceDirectory,
  defaultWorkspaceDirectoryCandidates,
  prepareDefaultWorkspaceDirectory,
  validateDocumentsDirectory,
} from '../src/default-directory.ts'

describe('system Documents directory', () => {
  it.each([
    ['darwin', '/Users/a/文档/\n', '/Users/a/文档/platform/default-workspace', 'osascript'],
    ['win32', 'D:\\Redirected Documents\r\n', 'D:\\Redirected Documents\\platform\\default-workspace', 'powershell.exe'],
    ['linux', '/home/a/My Documents\n', '/home/a/My Documents/platform/default-workspace', 'xdg-user-dir'],
  ] as const)('uses the %s account directory and preserves spaces and Unicode', async (platform, stdout, path, command) => {
    const run = vi.fn<NativeCommandRunner>(async () => ({ stdout, stderr: '' }))
    const signal = new AbortController().signal
    await expect(defaultWorkspaceDirectory(undefined, signal, { platform, run })).resolves.toBe(path)
    expect(run).toHaveBeenCalledWith(command, expect.any(Array), signal, 'hidden')
  })

  it('uses the configured directory without a system lookup', async () => {
    const run = vi.fn<NativeCommandRunner>()
    await expect(defaultWorkspaceDirectory('/documents', new AbortController().signal, { platform: 'linux', run }))
      .resolves.toBe('/documents/platform/default-workspace')
    expect(run).not.toHaveBeenCalled()
  })

  it.each(['', '\r\n', '/home/a\n'])('falls back to <home>/Documents when XDG directory is unavailable: %j', async (stdout) => {
    const run: NativeCommandRunner = async () => ({ stdout, stderr: '' })
    await expect(defaultWorkspaceDirectory(undefined, new AbortController().signal, { platform: 'linux', home: '/home/a', run }))
      .resolves.toBe('/home/a/Documents/platform/default-workspace')
  })

  it.each([
    ['darwin', '/Users/a', '/Users/a/Documents/platform/default-workspace'],
    ['win32', 'C:\\Users\\a', 'C:\\Users\\a\\Documents\\platform\\default-workspace'],
    ['linux', '/home/a', '/home/a/Documents/platform/default-workspace'],
    ['freebsd', '/home/a', '/home/a/Documents/platform/default-workspace'],
  ] as const)('falls back to <home>/Documents when %s lookup fails', async (platform, home, expected) => {
    const run: NativeCommandRunner = async () => { throw new Error('lookup denied') }
    await expect(defaultWorkspaceDirectory(undefined, new AbortController().signal, { platform, home, run }))
      .resolves.toBe(expected)
  })

  it('falls back to <home>/Documents when native lookup times out without caller abort', async () => {
    const run: NativeCommandRunner = (_command, _args, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => {
        const reason: unknown = signal.reason
        reject(reason instanceof Error ? reason : new Error(String(reason)))
      }, { once: true })
    })
    await expect(defaultWorkspaceDirectory(undefined, new AbortController().signal, {
      platform: 'win32',
      home: 'C:\\Users\\a',
      lookupTimeoutMs: 20,
      run,
    })).resolves.toBe('C:\\Users\\a\\Documents\\platform\\default-workspace')
  })

  it('falls back to dshHome when home is unavailable and throws only when all fallbacks fail', async () => {
    const run: NativeCommandRunner = async () => { throw new Error('lookup denied') }
    await expect(defaultWorkspaceDirectory(undefined, new AbortController().signal, {
      platform: 'linux',
      home: '',
      dshHome: '/var/lib/dsh',
      run,
    })).resolves.toBe('/var/lib/dsh/platform/default-workspace')

    await expect(defaultWorkspaceDirectory(undefined, new AbortController().signal, {
      platform: 'linux',
      home: '',
      dshHome: '',
      run,
    })).rejects.toThrow('unavailable')
  })

  it('propagates caller cancellation without falling back', async () => {
    await expect(defaultWorkspaceDirectory('/documents', AbortSignal.abort(), { platform: 'linux' }))
      .rejects.toThrow()
    const controller = new AbortController()
    const run: NativeCommandRunner = (_command, _args, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => {
        const reason: unknown = signal.reason
        reject(reason instanceof Error ? reason : new Error(String(reason)))
      }, { once: true })
      controller.abort(new Error('cancelled'))
    })
    await expect(defaultWorkspaceDirectory(undefined, controller.signal, {
      platform: 'win32',
      home: 'C:\\Users\\a',
      run,
    })).rejects.toThrow('cancelled')
  })

  it.each(['relative', 'C:relative', '\\rooted'])('rejects a Windows path without a fully qualified root: %s', (path) => {
    expect(() => validateDocumentsDirectory(path, 'win32')).toThrow('fully qualified')
  })

  it('accepts redirected UNC Documents directories', () => {
    expect(validateDocumentsDirectory('\\\\server\\share\\Documents', 'win32')).toBe('\\\\server\\share\\Documents')
    expect(() => validateDocumentsDirectory('relative', 'linux')).toThrow('fully qualified')
  })

  it('orders and deduplicates fallback candidates when documentsDirectory is not configured', async () => {
    const run: NativeCommandRunner = async () => ({ stdout: 'C:\\Users\\David\\Documents\r\n', stderr: '' })
    await expect(defaultWorkspaceDirectoryCandidates(undefined, new AbortController().signal, {
      platform: 'win32',
      home: 'C:\\Users\\David',
      dshHome: '',
      run,
    })).resolves.toEqual([
      'C:\\Users\\David\\Documents\\platform\\default-workspace',
      'C:\\Users\\David\\platform\\default-workspace',
      'C:\\Users\\David\\.dsh\\platform\\default-workspace',
    ])

    await expect(defaultWorkspaceDirectoryCandidates(undefined, new AbortController().signal, {
      platform: 'win32',
      home: 'C:\\Users\\David',
      dshHome: 'E:\\dsh-data',
      run,
    })).resolves.toEqual([
      'C:\\Users\\David\\Documents\\platform\\default-workspace',
      'E:\\dsh-data\\platform\\default-workspace',
      'C:\\Users\\David\\platform\\default-workspace',
      'C:\\Users\\David\\.dsh\\platform\\default-workspace',
    ])
  })

  it('falls back when creating the Documents workspace directory fails (e.g. Windows Controlled Folder Access ENOENT)', async () => {
    const run: NativeCommandRunner = async () => ({ stdout: 'C:\\Users\\David\\Documents\r\n', stderr: '' })
    const attempted: string[] = []
    const onFallback = vi.fn()
    const ensureDirectory = vi.fn(async (directory: string) => {
      attempted.push(directory)
      if (directory.startsWith('C:\\Users\\David\\Documents\\')) {
        const error = new Error("ENOENT: no such file or directory, mkdir 'C:\\Users\\David\\Documents\\platform'")
        throw error
      }
    })

    await expect(prepareDefaultWorkspaceDirectory(undefined, new AbortController().signal, {
      platform: 'win32',
      home: 'C:\\Users\\David',
      dshHome: '',
      run,
      ensureDirectory,
      onFallback,
    })).resolves.toBe('C:\\Users\\David\\platform\\default-workspace')

    expect(attempted).toEqual([
      'C:\\Users\\David\\Documents\\platform\\default-workspace',
      'C:\\Users\\David\\platform\\default-workspace',
    ])
    expect(onFallback).toHaveBeenCalledTimes(1)
    expect(onFallback.mock.calls[0]?.[0]).toBe('C:\\Users\\David\\Documents\\platform\\default-workspace')
    expect(onFallback.mock.calls[0]?.[1]).toBe('C:\\Users\\David\\platform\\default-workspace')
    expect(onFallback.mock.calls[0]?.[2]).toBeInstanceOf(Error)
    expect((onFallback.mock.calls[0]?.[2] as Error).message).toContain('ENOENT')
  })

  it('does not fall back outside an explicitly configured documentsDirectory when creation fails', async () => {
    const ensureDirectory = vi.fn(async () => {
      throw new Error('EEXIST: file already exists')
    })
    const onFallback = vi.fn()

    await expect(prepareDefaultWorkspaceDirectory('/configured/Documents', new AbortController().signal, {
      platform: 'linux',
      home: '/home/a',
      dshHome: '/var/lib/dsh',
      ensureDirectory,
      onFallback,
    })).rejects.toThrow('EEXIST')

    expect(ensureDirectory).toHaveBeenCalledTimes(1)
    expect(ensureDirectory).toHaveBeenCalledWith('/configured/Documents/platform/default-workspace')
    expect(onFallback).not.toHaveBeenCalled()
  })

  it('rethrows the primary error when all fallback directories fail to prepare', async () => {
    const run: NativeCommandRunner = async () => ({ stdout: 'C:\\Users\\David\\Documents\r\n', stderr: '' })
    const ensureDirectory = vi.fn(async (directory: string) => {
      throw new Error(`failed at ${directory}`)
    })

    await expect(prepareDefaultWorkspaceDirectory(undefined, new AbortController().signal, {
      platform: 'win32',
      home: 'C:\\Users\\David',
      dshHome: '',
      run,
      ensureDirectory,
    })).rejects.toThrow('failed at C:\\Users\\David\\Documents\\platform\\default-workspace')
    expect(ensureDirectory).toHaveBeenCalledTimes(3)
  })
})
