/** Session-addressed, cold-readable skill catalog Remote. */

import { readFile, stat } from 'node:fs/promises'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent-preset-registry/types'
import { SessionQueryError } from '@deepseek-ai/dsh-session-query'
import { isSkillName, isUserInvocable } from '@deepseek-ai/dsh-skill'
import type {} from '@deepseek-ai/dsh-working-directory'
import type {} from '@deepseek-ai/dsh-workspace'
import type { ScopeKey } from '@deepseek-ai/dsh-scope'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { SkillListRequest, SkillListValue, SkillReadRequest, SkillReadValue, SkillShortcut } from './types.ts'

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isCategory(value: unknown): value is NonNullable<SkillShortcut['category']> {
  return ['chat', 'ppt', 'document', 'report', 'data', 'law', 'proofread', 'other'].some(category => category === value)
}

function shortcutMetadata(metadata: Readonly<Record<string, unknown>> | undefined, name: string): SkillShortcut | undefined {
  const value = metadata?.盅友
  if (value === undefined) return undefined
  const invalid = (): never => { throw new Error(`skill "${name}" shortcut must contain zh/en labels, an optional category (chat, ppt, document, report, data, law, proofread, other), a skill-name parent and an integer order`) }
  if (!record(value) || Object.keys(value).some(key => !['label', 'parent', 'order', 'category'].includes(key))) return invalid()
  const label = value.label
  if (!record(label) || Object.keys(label).some(key => key !== 'zh' && key !== 'en')
    || typeof label.zh !== 'string' || label.zh.trim() === '' || typeof label.en !== 'string' || label.en.trim() === '') return invalid()
  if (value.parent !== undefined && (typeof value.parent !== 'string' || !isSkillName(value.parent) || value.parent === name)) return invalid()
  if (value.order !== undefined && (typeof value.order !== 'number' || !Number.isSafeInteger(value.order))) return invalid()
  const category = value.category
  if (category !== undefined && !isCategory(category)) return invalid()
  return {
    label: { zh: label.zh, en: label.en },
    ...category === undefined ? {} : { category },
    ...typeof value.parent === 'string' ? { parent: value.parent } : {},
    ...typeof value.order === 'number' ? { order: value.order } : {},
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Host owner of the Session-addressed `skills` Remote namespace. */
    sessionSkillCatalog: SessionSkillCatalog
  }
}

/**
 * Modification time of one skill's instruction file.
 * @param path - absolute SKILL.md path reported by the provider.
 * @returns epoch milliseconds, or undefined when the file vanished or cannot be read.
 */
async function instructionMtime(path: string): Promise<number | undefined> {
  try {
    return (await stat(path)).mtimeMs
  } catch {
    /* A provider may list a skill whose file vanished; the entry stays without a time. */
    return undefined
  }
}

/** Host service backing `ctx.remote.skills` without activating a cold Agent. */
export class SessionSkillCatalog extends TypertRemoteService {
  static inject = ['agents', 'sessionQuery', 'typert', 'workingDirectory']
  /** @param ctx - Host context carrying Session reads and optional skill/preset services. */
  constructor(ctx: Context) {
    super(ctx, 'sessionSkillCatalog', { namespace: 'skills' })
    ctx.on('skills/change', () => { ctx.emit('api-session/skills-changed') })
  }

  /**
   * List the user-invocable skills visible to one Session composition, or the
   * account-wide catalog when the request names no Session.
   * @param request - Session identity whose cwd and preset select the catalog view; absent reads the default directory.
   * @param signal - caller lifetime carried by the Remote transport; admitted catalog reads retain their existing completion semantics.
   * @returns user-invocable skill metadata without loading skill bodies.
   * @throws RemoteError when the Session cannot be inspected or no registry can serve it.
   */
  @Remote
  async list(request: SkillListRequest, signal: AbortSignal): Promise<SkillListValue> {
    const { sessionId } = request
    let cwd: string
    let agentPreset: string | undefined
    if (sessionId === undefined) {
      // No Session exists yet: the account-wide catalog is the same set every
      // Session of this account sees, so read it from the default directory.
      cwd = this.ctx.workingDirectory.defaultDirectory
    } else {
      try {
        using observation = await this.ctx.sessionQuery.observeSession(sessionId)
        if (observation.projections === undefined) {
          throw new Error('skill catalog requires a projected Session observation')
        }
        cwd = observation.projections.values.workingDirectory
          ?? observation.header.cwd
          ?? this.ctx.workingDirectory.defaultDirectory
        agentPreset = observation.projections.values.agentPreset ?? undefined
        const live = this.ctx.agents.get(sessionId)
        if (live !== undefined) cwd = await this.ctx.workingDirectory.ensure(live, signal)
      } catch (error: unknown) {
        if (error instanceof SessionQueryError
          && error.code === 'SESSION_QUERY_SESSION_NOT_FOUND') {
          throw new RemoteError('session/not-found', `session "${sessionId}" not found`, { sessionId })
        }
        throw new RemoteError(
          'gateway/internal',
          `session "${sessionId}" could not be inspected: ${String(error)}`,
          {},
        )
      }
    }

    const live = sessionId === undefined ? undefined : this.ctx.agents.get(sessionId)
    const presets = this.ctx.get('agentPresets')
    const scoped = live === undefined ? undefined : presets?.serviceFor(live, 'skills')
    const skillRegistry = scoped ?? this.ctx.get('skills')
    if (skillRegistry === undefined) {
      throw new RemoteError(
        'gateway/internal',
        'skill registry is absent: neither this session\'s agent preset nor the host composition mounts @deepseek-ai/dsh-skill',
        {},
      )
    }

    await using lease = live === undefined ? await this.scopeFor(agentPreset) : undefined
    const scope = live ?? lease?.key
    const bases = sessionId === undefined ? this.catalogCwds() : [cwd]
    try {
      type Listed = Awaited<ReturnType<typeof skillRegistry.list>>
      const seen = new Set<string>()
      const merged: Listed = []
      for (const base of bases) {
        for (const skill of await skillRegistry.list({ cwd: base, scope })) {
          if (seen.has(skill.name)) continue
          seen.add(skill.name)
          merged.push(skill)
        }
      }
      const listed = merged.filter(isUserInvocable)
      const skills = await Promise.all(listed.map(async (skill) => {
        const shortcut = shortcutMetadata(skill.metadata, skill.name)
        const updatedAt = skill.path === undefined ? undefined : await instructionMtime(skill.path)
        return {
          ...Object.hasOwn(skill, 'provider') ? { provider: skill.provider } : {},
          ...shortcut === undefined ? {} : { shortcut },
          name: skill.name,
          ...skill.path === undefined ? {} : { path: skill.path },
          ...Object.hasOwn(skill, 'source') ? { source: skill.source } : {},
          ...updatedAt === undefined ? {} : { updatedAt },
          description: skill.description,
          ...skill.whenToUse === undefined ? {} : { whenToUse: skill.whenToUse },
          modelInvocable: skill.invocation.modelInvocable,
        }
      }))
      return { skills }
    } catch (error: unknown) {
      throw new RemoteError('gateway/internal', `skill listing failed: ${String(error)}`, {})
    }
  }

  /** Largest instruction file the browser preview shows; the rest is cut. */
  private static readonly READ_LIMIT = 256 * 1024

  /**
   * Read one skill's instruction file for the platform pages.
   * @param request - skill name from the catalog.
   * @param signal - caller lifetime.
   * @returns the file's path and text, cut at the preview bound.
   * @throws RemoteError when the name is invalid, unknown, or the file cannot be read.
   */
  @Remote
  async read(request: SkillReadRequest, signal: AbortSignal): Promise<SkillReadValue> {
    const name = String(request.name ?? '')
    if (!isSkillName(name)) throw new RemoteError('skill/invalid', `skill name "${name}" is invalid`, {})
    const skillRegistry = this.ctx.get('skills')
    if (skillRegistry === undefined) {
      throw new RemoteError('gateway/internal', 'skill registry is absent', {})
    }
    await using lease = this.ctx.get('agentPresets') === undefined ? undefined : await this.scopeFor(undefined)
    let skill: Awaited<ReturnType<typeof skillRegistry.list>>[number] | undefined
    for (const base of this.catalogCwds()) {
      skill = (await skillRegistry.list({ cwd: base, scope: lease?.key })).find(entry => entry.name === name)
      if (skill !== undefined) break
    }
    if (skill === undefined || skill.path === undefined) {
      throw new RemoteError('skill/not-found', `skill "${name}" has no instruction file`, {})
    }
    if (signal.aborted) throw new RemoteError('skill/aborted', 'skill read was cancelled', {})
    try {
      const buffer = await readFile(skill.path)
      const limit = SessionSkillCatalog.READ_LIMIT
      return {
        name,
        path: skill.path,
        text: buffer.subarray(0, limit).toString('utf8'),
        truncated: buffer.length > limit,
      }
    } catch (error: unknown) {
      throw new RemoteError('skill/unreadable', `skill "${name}" cannot be read: ${String(error)}`, {})
    }
  }

  /**
   * Directories an account-wide catalog reads: the default directory plus every
   * registered Workspace, because a skill written in a conversation lives in
   * that Session's Workspace, not in the default directory.
   * @returns distinct directory paths.
   */
  private catalogCwds(): string[] {
    const paths = [this.ctx.workingDirectory.defaultDirectory]
    const registry = this.ctx.get('workspaceRegistry')
    if (registry !== undefined) {
      for (const workspace of registry.list()) {
        if (typeof workspace.path === 'string' && workspace.path !== '') paths.push(workspace.path)
      }
    }
    return [...new Set(paths)]
  }

  /** Resolve a live or standing preset scope without creating an Agent. */
  private async scopeFor(
    agentPreset: string | undefined,
  ): Promise<({ key: ScopeKey } & AsyncDisposable) | undefined> {
    const presets = this.ctx.get('agentPresets')
    if (presets === undefined) return undefined
    try {
      return await presets.acquireScope(agentPreset)
    } catch {
      // An unknown or unusable recorded preset falls back to the global registry.
      return undefined
    }
  }
}

export default SessionSkillCatalog
