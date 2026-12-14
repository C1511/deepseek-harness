/**
 * Platform hub, browser half: six sidebar sections fixed above the workspace
 * browser. Workbench overviews the platform capabilities and recent Sessions; the MCP
 * center reads the Host's managed-server catalog through its stream and offers
 * probe/restart; the Skills center reads one Session's human-invocable catalog;
 * the Agent center reads the declared preset roster; the knowledge-base page
 * starts a Session whose draft asks for the `weknora_search` tool the platform
 * mounts from the WeKnora plugin, so
 * retrieval keeps running through the conversation tool rather than a new
 * browser-to-knowledge-base channel. The settings section of the same name
 * edits this account's own WeKnora endpoint and credential. The legal-report
 * agent is a self-contained browser simulation with local demo persistence.
 *
 * Platform-catalog pages are read-only except for their publishing actions.
 * Settings writes through the same-origin portal, which owns the profile block.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import type {
  AccountDevicesInjected, AgentCenterInjected, KnowledgeBaseInjected, McpCenterInjected, McpProbeOutcome,
  ObjectPublishInput, PortalActionResult, PresentationLayers, PresentationSaveInput, SkillCard, SkillUploadFile,
  SkillsCenterInjected, WeKnoraSettingsInjected, WorkbenchInjected,
} from './contract.ts'
import { createAgentRoster } from './agent-roster.ts'
import { fileAddressFor } from '@deepseek-ai/dsh-util-workspace-path'
import { createMcpCatalog } from './mcp-catalog.ts'
import { createWeKnoraSettings } from './weknora-settings.ts'
import { createAccountDevices } from './account-devices.ts'
import { portalCsrfToken, portalFailure } from './portal-endpoint.ts'
import { AgentCenterIcon, KnowledgeBaseIcon, LegalReportIcon, McpCenterIcon, SkillsCenterIcon, WorkbenchIcon } from './icons.tsx'
import { AccountDevicesSection } from './AccountDevicesSection.tsx'
import { AgentCenterPage } from './AgentCenterPage.tsx'
import { KnowledgeBasePage } from './KnowledgeBasePage.tsx'
import { McpCenterPage } from './McpCenterPage.tsx'
import { SkillsCenterPage } from './SkillsCenterPage.tsx'
import { WeKnoraSettingsSection } from './WeKnoraSettingsSection.tsx'
import { WorkbenchPage } from './WorkbenchPage.tsx'
import { LegalReportPage } from './legal-report/LegalReportPage.tsx'
import { AGENTS_PANEL, KNOWLEDGE_PANEL, LEGAL_REPORT_PANEL, MCP_PANEL, SKILLS_PANEL, WORKBENCH_PANEL } from './panels.ts'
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
 * Contribute the platform sections, their pages, and the WeKnora settings section.
 * @param ctx - browser services used by these contributions.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-platform-hub: dictionaries')
  const t = ctx.locale.bind(NS)
  const report = (error: unknown): void => { ctx.logger.warn(`${LOG_PREFIX}: ${String(error)}`) }

  const mcp = createMcpCatalog(ctx.remote, report)
  ctx.effect(() => () => { void mcp.dispose() }, 'ui-platform-hub: MCP catalog lifetime')
  const roster = createAgentRoster(ctx.remote, report)
  const weknora = createWeKnoraSettings(report)
  ctx.effect(() => () => { weknora.dispose() }, 'ui-platform-hub: WeKnora settings lifetime')
  const devices = createAccountDevices(report)
  ctx.effect(() => () => { devices.dispose() }, 'ui-platform-hub: sign-in devices lifetime')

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
  const loadSkills = async (sessionId?: SessionId): Promise<readonly SkillCard[] | undefined> => {
    try {
      const result = await ctx.remote.skills.list(sessionId === undefined ? {} : { sessionId }, new AbortController().signal)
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
        ...skill.source === undefined ? {} : { source: skill.source },
        ...skill.updatedAt === undefined ? {} : { updatedAt: skill.updatedAt },
      }))
    } catch (error: unknown) {
      report(error)
      return undefined
    }
  }
  /** Portal display overrides: the account's own layer over the platform-wide one. */
  const loadPresentation = async (): Promise<PresentationLayers | undefined> => {
    try {
      const response = await fetch('/_dsh/presentation', { credentials: 'include', headers: { Accept: 'application/json' } })
      if (!response.ok) throw new Error(await portalFailure(response))
      const view = await response.json() as PresentationLayers
      return { platform: view.platform, user: view.user }
    } catch (error: unknown) {
      report(error)
      return undefined
    }
  }
  /** Persist one display override; the original name stays the identity. */
  const savePresentation = async (input: PresentationSaveInput): Promise<{ ok: boolean; message?: string }> => {
    try {
      const response = await fetch('/_dsh/presentation', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': portalCsrfToken() },
        body: JSON.stringify({
          kind: input.kind,
          key: input.key,
          displayName: input.displayName,
          description: input.description,
        }),
      })
      if (!response.ok) throw new Error(await portalFailure(response))
      return { ok: true }
    } catch (error: unknown) {
      report(error)
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
  }
  /** Write an uploaded skill folder into this account's workspace skills. */
  const uploadSkill = async (input: { name: string; files: readonly SkillUploadFile[] }): Promise<PortalActionResult> => {
    try {
      const response = await fetch('/_dsh/skills/upload', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': portalCsrfToken() },
        body: JSON.stringify({ name: input.name, files: input.files }),
      })
      if (!response.ok) throw new Error(await portalFailure(response))
      return { ok: true }
    } catch (error: unknown) {
      report(error)
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
  }
  /** Submit one MCP or agent definition for platform review. */
  const requestPublish = (kind: 'mcp' | 'agent') => async (input: ObjectPublishInput): Promise<PortalActionResult> => {
    try {
      const response = await fetch('/_dsh/publish/request-object', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': portalCsrfToken() },
        body: JSON.stringify({ kind, ...input }),
      })
      if (!response.ok) throw new Error(await portalFailure(response))
      return { ok: true }
    } catch (error: unknown) {
      report(error)
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
  }
  /** Read one skill's instruction file for the in-page preview. */
  const loadSkillText = async (name: string): Promise<{ path: string; text: string; truncated: boolean } | undefined> => {
    try {
      const result = await ctx.remote.skills.read({ name }, new AbortController().signal)
      if (!result.ok) {
        report(new Error(`${result.error.code}: ${result.error.message}`))
        return undefined
      }
      return { path: result.value.path, text: result.value.text, truncated: result.value.truncated }
    } catch (error: unknown) {
      report(error)
      return undefined
    }
  }
  const openSkillFile = (sessionId: SessionId, path: string): void => {
    const address = fileAddressFor(sessionId, undefined, path)
    // The right Sidebar only accepts resources inside a mounted Session pane, so
    // open the Session first and retry briefly while its scope comes up.
    ctx.uiWorkspace.openSession(sessionId)
    const attempt = (remaining: number): void => {
      try {
        ctx.sidebarRight.openResource(address)
      } catch (error: unknown) {
        if (remaining === 0) {
          report(error)
          return
        }
        setTimeout(() => { attempt(remaining - 1) }, 120)
      }
    }
    attempt(10)
  }

  ctx.slots.inject('main', function* () {
    yield ctx.slots.register({
      name: 'main', key: WORKBENCH_PANEL, locale: NS,
      inject: (): WorkbenchInjected => ({ startSession, openSession, openPanel }),
    }, WorkbenchPage)
    yield ctx.slots.register({
      name: 'main', key: MCP_PANEL, locale: NS,
      inject: (): McpCenterInjected => ({
        hooks: { catalog: mcp.source }, refresh: refreshMcp, probe, restart, loadPresentation,
        savePresentation, requestPublish: requestPublish('mcp'),
      }),
    }, McpCenterPage)
    yield ctx.slots.register({
      name: 'main', key: SKILLS_PANEL, locale: NS,
      inject: (): SkillsCenterInjected => ({
        loadSkills, loadPresentation, savePresentation, uploadSkill, loadSkillText, openSkillFile, startSession,
      }),
    }, SkillsCenterPage)
    yield ctx.slots.register({
      name: 'main', key: AGENTS_PANEL, locale: NS,
      inject: (): AgentCenterInjected => ({
        hooks: { roster: roster.source }, refresh: refreshRoster, loadPresentation,
        savePresentation, requestPublish: requestPublish('agent'),
      }),
    }, AgentCenterPage)
    yield ctx.slots.register({
      name: 'main', key: KNOWLEDGE_PANEL, locale: NS,
      inject: (): KnowledgeBaseInjected => ({
        startKnowledgeSession,
        hooks: { weKnora: weknora.source },
        reload: () => { weknora.reload() },
      }),
    }, KnowledgeBasePage)
    yield ctx.slots.register({
      name: 'main', key: LEGAL_REPORT_PANEL, locale: NS,
    }, LegalReportPage)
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
    yield ctx.slots.register({
      name: 'sidebar.panellist', id: LEGAL_REPORT_PANEL, parentId: AGENTS_PANEL, order: 60, locale: NS,
      label: () => t('panel.legalReport'),
    }, LegalReportIcon)
  })

  // 警用知识库的地址与凭据按账号配置：设置页一栏，写门户、由门户写进本账号 profile。
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section', id: 'weknora', order: 30, locale: NS,
    label: () => t('kb.settings.nav'),
    inject: (): WeKnoraSettingsInjected => ({
      hooks: { weKnora: weknora.source },
      reload: () => { weknora.reload() },
      save: (input) => { void weknora.save(input) },
    }),
  }, WeKnoraSettingsSection))

  // 登录设备：本人可查看该账号在哪些浏览器登录，并踢掉不再使用的设备。
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section', id: 'devices', order: 40, locale: NS,
    label: () => t('devices.nav'),
    inject: (): AccountDevicesInjected => ({
      hooks: { accountDevices: devices.source },
      reload: () => { devices.reload() },
      revoke: (input) => { void devices.revoke(input) },
    }),
  }, AccountDevicesSection))
}
