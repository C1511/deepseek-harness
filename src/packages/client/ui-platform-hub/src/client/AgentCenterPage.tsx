/** Agent center: the platform's declared agent presets, read-only. */
import { useEffect, useState } from 'react'
import clsx from 'clsx'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { AgentCenterInjected, PresentationLayers } from './contract.ts'
import { DisplayEditor } from './DisplayEditor.tsx'
import { PublishRequestForm } from './PublishRequestForm.tsx'
import { HubPage } from './HubPage.tsx'
import css from './HubPage.module.css'

/** Root-scoped Agent center props. */
export type AgentCenterPageProps = PropsRuntime<'main'> & InjectFace<AgentCenterInjected> & PropsLocale<'platformHub'>

/**
 * Render the agent preset roster.
 * @param props - roster snapshot, refresh action, and localized copy.
 * @returns the preset rows with their readiness.
 */
export function AgentCenterPage({ useRoster, refresh, loadPresentation, savePresentation, requestPublish, t }: AgentCenterPageProps) {
  const roster = useRoster(snapshot => snapshot)
  const [requesting, setRequesting] = useState(false)
  const [overrides, setOverrides] = useState<PresentationLayers | undefined>(undefined)
  const [revision, setRevision] = useState(0)
  // Display overrides live in the portal; the preset id stays the identity.
  useEffect(() => {
    let cancelled = false
    void loadPresentation().then((value) => { if (!cancelled) setOverrides(value) })
    return () => { cancelled = true }
  }, [loadPresentation, revision])
  const display = (id: string): { displayName?: string; description?: string } => {
    const displayName = overrides?.user.agent[id]?.displayName ?? overrides?.platform.agent[id]?.displayName
    const description = overrides?.user.agent[id]?.description ?? overrides?.platform.agent[id]?.description
    return {
      ...displayName === undefined ? {} : { displayName },
      ...description === undefined ? {} : { description },
    }
  }
  return (
    <HubPage
      title={t('agents.title')}
      subtitle={t('agents.subtitle')}
      actions={<>
        <Button variant="outline" onClick={() => { setRequesting(value => !value) }}>{t('publishRequest.open')}</Button>
        <Button variant="outline" onClick={refresh}>{t('common.refresh')}</Button>
      </>}
    >
      {requesting && <PublishRequestForm kind="agent" submit={requestPublish} t={t} />}
      <p className={css.inlineNotice}>{t('agents.readOnlyNote')}</p>
      {roster.status === 'loading' && <p className={css.notice}>{t('agents.loading')}</p>}
      {roster.status === 'error' && <p className={css.error}>{roster.message ?? t('agents.error')}</p>}
      {roster.status === 'ready' && roster.presets.length === 0 && <p className={css.notice}>{t('agents.empty')}</p>}
      {roster.presets.length > 0 && (
        <div className={css.list}>
          {roster.presets.map(preset => {
            const shown = display(preset.id)
            return (
              <div key={preset.id} className={css.listRow}>
                <div className={css.rowMain}>
                  <span className={css.rowTitle}>
                    <span>{shown.displayName ?? preset.name ?? preset.id}</span>
                    <span className={css.rowName}>{preset.id}</span>
                    {preset.isDefault && <span className={clsx(css.badge, css.badgeDefault)}>{t('agents.default')}</span>}
                    {preset.broken !== undefined && <span className={clsx(css.badge, css.badgeBroken)}>{t('agents.broken')}</span>}
                  </span>
                  {(shown.description ?? preset.description) !== undefined && (
                    <span className={css.rowBody}>{shown.description ?? preset.description}</span>
                  )}
                  {preset.broken !== undefined && <span className={css.rowBody}>{preset.broken}</span>}
                  <DisplayEditor kind="agent" target={preset.id} shown={shown}
                    save={savePresentation} onSaved={() => { setRevision(value => value + 1) }} t={t} />
                </div>
              </div>
            )
          })}
        </div>
      )}
    </HubPage>
  )
}
