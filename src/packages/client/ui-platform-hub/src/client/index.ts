/**
 * Platform hub, browser half: five sidebar sections fixed above the workspace
 * browser. Workbench overviews the other four and the recent Sessions; the MCP
 * center reads the Host's managed-server catalog through its stream and offers
 * probe/restart; the Skills center reads one Session's human-invocable catalog;
 * the Agent center reads the declared preset roster; the knowledge-base page
 * starts a Session whose draft asks for the `weknora_search` tool the platform
 * mounts from the WeKnora plugin, so
 * retrieval keeps running through the conversation tool rather than a new
 * browser-to-knowledge-base channel.
 *
 * Every page is read-only. Host Remote payloads are mapped into the local
 * contracts at this boundary so the pages never depend on Host package types.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import type {
  AgentCenterInjected, KnowledgeBaseInjected, McpCenterInjected, McpProbeOutcome, SkillCard, SkillsCenterInjected,
  WorkbenchInjected,
} from './contract.ts'
import { createAgentRoster } from './agent-roster.ts'
import { fileAddressFor } from '@deepseek-ai/dsh-util-workspace-path'
import { createMcpCatalog } from './mcp-catalog.ts'
import { AgentCenterIcon, KnowledgeBaseIcon, McpCenterIcon, SkillsCenterIcon, WorkbenchIcon } from './icons.tsx'
import { AgentCenterPage } from './AgentCenterPage.tsx'
import { KnowledgeBasePage } from './KnowledgeBasePage.tsx'
import { McpCenterPage } from './McpCenterPage.tsx'
import { SkillsCenterPage } from './SkillsCenterPage.tsx'
import { WorkbenchPage } from './WorkbenchPage.tsx'
import { AGENTS_PANEL, KNOWLEDGE_PANEL, MCP_PANEL, SKILLS_PANEL, WORKBENCH_PANEL } from './panels.ts'
import { en, zh, type PlatformHubLocaleKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Platform hub page and panel copy. */
    platformHub: PlatformHubLocaleKey
  }
}

/** Dictionary namespace owned by this plugin. */
export const NS = 'platformHub'

/** Services required by the five pages and their sidebar entries. */
export const inject = [
  'slots', 'locale', 'layout', 'uiWorkspace', 'remote', 'remote.mcpManager', 'remote.skills', 'remote.agentPresets',
  'sidebarRight',
]

/** Diagnostics from the catalog sources share one prefix. */
const LOG_PREFIX = 'ui-platform-hub'

/**
 * Contribute the five platform sections and their pages.
 * @param ctx - browser services used by these contributions.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-platform-hub: dictionaries')
  const t = ctx.locale.bind(NS)
  const report = (error: unknown): void => { ctx.logger.warn(`${LOG_PREFIX}: ${String(error)}`) }

  const mcp = createMcpCatalog(ctx.remote, report)
  ctx.effect(() => () => { void mcp.dispose() }, 'ui-platform-hub: MCP catalog lifetime')
  const roster = createAgentRoster(ctx.remote, report)

  const startSession = (): void => { ctx.uiWorkspace.startSession() }
  const openSession = (sessionId: SessionId): void => { ctx.uiWorkspace.openSession(sessionId) }
  const openPanel = (id: MainPanelId): void => { ctx.layout.selectPanel(id) }
  const startKnowledgeSession = (prompt: string): void => {
    ctx.uiWorkspace.startSession(undefined, { prompt, whenDraftExists: 'append' })
  }
  const probe = (name: string): Promise<McpProbeOutcome> => mcp.probe(name, new AbortController().signal)
  const restart = (name: string): Promise<boolean> => mcp.restart(name)
  const refreshMcp = (): void => { mcp.refresh() }
  const refreshRoster = (): void => { roster.refresh() }
  const loadSkills = async (sessionId: SessionId): Promise<readonly SkillCard[] | undefined> => {
    try {
      const result = await ctx.remote.skills.list({ sessionId }, new AbortController().signal)
      if (!result.ok) {
        report(new Error(`${result.error.code}: ${result.error.message}`))
        return undefined
      }
      return result.value.skills.map(skill => ({
        name: skill.name,
        description: skill.description,
        modelInvocable: skill.modelInvocable,
        ...skill.provider === undefined ? {} : { provider: skill.provider },
        ...skill.whenToUse === undefined ? {} : { whenToUse: skill.whenToUse },
        ...skill.path === undefined ? {} : { path: skill.path },
      }))
    } catch (error: unknown) {
      report(error)
      return undefined
    }
  }
  const openSkillFile = (sessionId: SessionId, path: string): void => {
    ctx.sidebarRight.openResource(fileAddressFor(sessionId, undefined, path))
  }

  ctx.slots.inject('main', function* () {
    yield ctx.slots.register({
      name: 'main', key: WORKBENCH_PANEL, locale: NS,
      inject: (): WorkbenchInjected => ({ startSession, openSession, openPanel }),
    }, WorkbenchPage)
    yield ctx.slots.register({
      name: 'main', key: MCP_PANEL, locale: NS,
      inject: (): McpCenterInjected => ({ hooks: { catalog: mcp.source }, refresh: refreshMcp, probe, restart }),
    }, McpCenterPage)
    yield ctx.slots.register({
      name: 'main', key: SKILLS_PANEL, locale: NS,
      inject: (): SkillsCenterInjected => ({ loadSkills, openSkillFile, startSession }),
    }, SkillsCenterPage)
    yield ctx.slots.register({
      name: 'main', key: AGENTS_PANEL, locale: NS,
      inject: (): AgentCenterInjected => ({ hooks: { roster: roster.source }, refresh: refreshRoster }),
    }, AgentCenterPage)
    yield ctx.slots.register({
      name: 'main', key: KNOWLEDGE_PANEL, locale: NS,
      inject: (): KnowledgeBaseInjected => ({ startKnowledgeSession }),
    }, KnowledgeBasePage)
  })

  ctx.slots.inject('sidebar.panellist', function* () {
    yield ctx.slots.register({
      name: 'sidebar.panellist', id: WORKBENCH_PANEL, order: 10, locale: NS,
      label: () => t('panel.workbench'),
    }, WorkbenchIcon)
    yield ctx.slots.register({
      name: 'sidebar.panellist', id: MCP_PANEL, order: 20, locale: NS,
      label: () => t('panel.mcp'),
    }, McpCenterIcon)
    yield ctx.slots.register({
      name: 'sidebar.panellist', id: SKILLS_PANEL, order: 30, locale: NS,
      label: () => t('panel.skills'),
    }, SkillsCenterIcon)
    yield ctx.slots.register({
      name: 'sidebar.panellist', id: AGENTS_PANEL, order: 40, locale: NS,
      label: () => t('panel.agents'),
    }, AgentCenterIcon)
    yield ctx.slots.register({
      name: 'sidebar.panellist', id: KNOWLEDGE_PANEL, order: 50, locale: NS,
      label: () => t('panel.knowledge'),
    }, KnowledgeBaseIcon)
  })
}
