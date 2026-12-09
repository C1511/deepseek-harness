/** Workbench: platform-capability cards over the recent Session list. */
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import {
  Button, IconAgentPresetOutlineRegular, IconApiOutlineRegular, IconDatabaseOutlineRegular, IconNewChatOutlineRegular,
  IconSkillOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { WorkbenchInjected } from './contract.ts'
import { HubPage, SectionTitle } from './HubPage.tsx'
import { AGENTS_PANEL, KNOWLEDGE_PANEL, MCP_PANEL, SKILLS_PANEL } from './panels.ts'
import css from './HubPage.module.css'

/** Root-scoped Workbench props. */
export type WorkbenchPageProps = PropsRuntime<'main'> & InjectFace<WorkbenchInjected> & PropsLocale<'platformHub'>

/** One capability card. */
interface ModuleCard {
  /** Panel the card opens. */
  readonly id: typeof MCP_PANEL
  /** Card glyph. */
  readonly icon: ReactNode
  /** Localized card title. */
  readonly title: string
  /** Localized one-line description. */
  readonly description: string
}

/** How many recent Sessions the Workbench lists. */
const RECENT_LIMIT = 6

/**
 * Render the Workbench page.
 * @param props - Session catalog, navigation callbacks, and localized copy.
 * @returns the capability cards above the recent-Session list.
 */
export function WorkbenchPage({ useSessions, startSession, openSession, openPanel, t }: WorkbenchPageProps) {
  const sessions = useSessions(state => state)
  // Admins land on the portal's management page at login; this restores the way
  // back once they open the Workbench, without showing the entry to regular users.
  const [isAdmin, setIsAdmin] = useState(false)
  useEffect(() => {
    let active = true
    fetch('/_dsh/status', { credentials: 'include' })
      .then(response => (response.ok ? response.json() : undefined))
      .then((data: { user?: { role?: string } } | undefined) => {
        if (active && data?.user?.role === 'admin') setIsAdmin(true)
      })
      .catch((error: unknown) => {
        // Portal unreachable or session expired: behave like a regular account.
        void error
      })
    return () => { active = false }
  }, [])
  const recent = sessions.ids
    .flatMap(id => (sessions.byId[id] === undefined ? [] : [sessions.byId[id]]))
    .toSorted((left, right) => right.updatedAt - left.updatedAt)
    .slice(0, RECENT_LIMIT)
  const modules: readonly ModuleCard[] = [
    { id: MCP_PANEL, icon: <IconApiOutlineRegular size={18} />, title: t('workbench.mcp.title'), description: t('workbench.mcp.desc') },
    { id: SKILLS_PANEL, icon: <IconSkillOutlineRegular size={18} />, title: t('workbench.skills.title'), description: t('workbench.skills.desc') },
    { id: AGENTS_PANEL, icon: <IconAgentPresetOutlineRegular size={18} />, title: t('workbench.agents.title'), description: t('workbench.agents.desc') },
    { id: KNOWLEDGE_PANEL, icon: <IconDatabaseOutlineRegular size={18} />, title: t('workbench.knowledge.title'), description: t('workbench.knowledge.desc') },
  ]
  return (
    <HubPage
      title={t('workbench.title')}
      subtitle={t('workbench.subtitle')}
      actions={<>
        {isAdmin && <Button variant="outline" onClick={() => { window.location.href = '/_dsh/admin' }}>{t('workbench.admin')}</Button>}
        <Button variant="outline" onClick={() => { window.location.href = '/logout' }}>{t('workbench.logout')}</Button>
        <Button variant="primary" icon={<IconNewChatOutlineRegular size={16} />} onClick={startSession}>{t('workbench.newSession')}</Button>
      </>}
    >
      <SectionTitle text={t('workbench.modules')} />
      <div className={css.cardGrid}>
        {modules.map(module => (
          <button key={module.id} type="button" className={css.card} onClick={() => { openPanel(module.id) }}>
            <span className={css.cardIcon}>{module.icon}</span>
            <span className={css.cardTitle}>{module.title}</span>
            <span className={css.cardDescription}>{module.description}</span>
          </button>
        ))}
      </div>
      <SectionTitle text={t('workbench.recent')} />
      {recent.length === 0
        ? <p className={css.notice}>{t('workbench.recentEmpty')}</p>
        : (
          <div className={css.list}>
            {recent.map(session => (
              <div key={session.id} className={css.listRow}>
                <div className={css.rowMain}>
                  <span className={css.rowTitle}>{session.displayTitle}</span>
                </div>
                <div className={css.rowActions}>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => { openSession(session.id) }}
                  >
                    {t('workbench.openSession')}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
    </HubPage>
  )
}
