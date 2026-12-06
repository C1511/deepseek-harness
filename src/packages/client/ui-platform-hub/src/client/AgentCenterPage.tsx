/** Agent center: the platform's declared agent presets, read-only. */
import clsx from 'clsx'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { AgentCenterInjected } from './contract.ts'
import { HubPage } from './HubPage.tsx'
import css from './HubPage.module.css'

/** Root-scoped Agent center props. */
export type AgentCenterPageProps = PropsRuntime<'main'> & InjectFace<AgentCenterInjected> & PropsLocale<'platformHub'>

/**
 * Render the agent preset roster.
 * @param props - roster snapshot, refresh action, and localized copy.
 * @returns the preset rows with their readiness.
 */
export function AgentCenterPage({ useRoster, refresh, t }: AgentCenterPageProps) {
  const roster = useRoster(snapshot => snapshot)
  return (
    <HubPage
      title={t('agents.title')}
      subtitle={t('agents.subtitle')}
      actions={<Button variant="outline" onClick={refresh}>{t('common.refresh')}</Button>}
    >
      <p className={css.inlineNotice}>{t('agents.readOnlyNote')}</p>
      {roster.status === 'loading' && <p className={css.notice}>{t('agents.loading')}</p>}
      {roster.status === 'error' && <p className={css.error}>{roster.message ?? t('agents.error')}</p>}
      {roster.status === 'ready' && roster.presets.length === 0 && <p className={css.notice}>{t('agents.empty')}</p>}
      {roster.presets.length > 0 && (
        <div className={css.list}>
          {roster.presets.map(preset => (
            <div key={preset.id} className={css.listRow}>
              <div className={css.rowMain}>
                <span className={css.rowTitle}>
                  {preset.name ?? preset.id}
                  <span className={css.rowName}>{preset.id}</span>
                  {preset.isDefault && <span className={clsx(css.badge, css.badgeDefault)}>{t('agents.default')}</span>}
                  {preset.broken !== undefined && <span className={clsx(css.badge, css.badgeBroken)}>{t('agents.broken')}</span>}
                </span>
                {preset.description !== undefined && <span className={css.rowBody}>{preset.description}</span>}
                {preset.broken !== undefined && <span className={css.rowBody}>{preset.broken}</span>}
              </div>
            </div>
          ))}
        </div>
      )}
    </HubPage>
  )
}
