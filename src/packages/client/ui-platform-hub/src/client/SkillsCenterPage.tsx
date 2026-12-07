/** Skills center: one Session's human-invocable skill catalog, read-only. */
import { useEffect, useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import type { SkillCard, SkillsCenterInjected } from './contract.ts'
import { HubPage } from './HubPage.tsx'
import css from './HubPage.module.css'

/** Root-scoped Skills center props. */
export type SkillsCenterPageProps = PropsRuntime<'main'> & InjectFace<SkillsCenterInjected> & PropsLocale<'platformHub'>

/** One catalog read's state. */
interface CatalogState {
  readonly status: 'loading' | 'ready' | 'error'
  readonly skills: readonly SkillCard[]
}

/** The catalog before the first read settles. */
const INITIAL: CatalogState = { status: 'loading', skills: [] }

/**
 * Render the skill catalog of the selected Session.
 * @param props - Session catalog, catalog reader, and localized copy.
 * @returns the Session picker above the skill rows.
 */
export function SkillsCenterPage({ useSessions, loadSkills, openSkillFile, startSession, t }: SkillsCenterPageProps) {
  const sessions = useSessions(state => state)
  const options = sessions.ids
    .flatMap(id => (sessions.byId[id] === undefined ? [] : [sessions.byId[id]]))
    .toSorted((left, right) => right.updatedAt - left.updatedAt)
  const [selected, setSelected] = useState<SessionId | undefined>(options[0]?.id)
  const [catalog, setCatalog] = useState<CatalogState>(INITIAL)
  const activeId = selected !== undefined && options.some(option => option.id === selected) ? selected : options[0]?.id
  useEffect(() => {
    if (activeId === undefined) {
      setCatalog({ status: 'ready', skills: [] })
      return
    }
    let cancelled = false
    setCatalog(previous => ({ status: 'loading', skills: previous.skills }))
    void loadSkills(activeId).then((skills) => {
      if (cancelled) return
      setCatalog(skills === undefined ? { status: 'error', skills: [] } : { status: 'ready', skills })
    })
    return () => { cancelled = true }
  }, [activeId, loadSkills])
  const publish = (): void => { window.location.href = '/_dsh/publish' }
  if (options.length === 0) {
    return (
      <HubPage
        title={t('skills.title')}
        subtitle={t('skills.subtitle')}
        actions={<>
          <Button variant="outline" onClick={publish}>{t('skills.publish')}</Button>
          <Button variant="primary" onClick={startSession}>{t('skills.startSession')}</Button>
        </>}
      >
        <p className={css.notice}>{t('skills.noSession')}</p>
      </HubPage>
    )
  }
  return (
    <HubPage title={t('skills.title')} subtitle={t('skills.subtitle')}
      actions={<Button variant="outline" onClick={publish}>{t('skills.publish')}</Button>}>
      <label className={css.sessionPicker}>
        <span>{t('skills.session')}</span>
        <select
          className={css.select}
          value={activeId ?? ''}
          onChange={(event) => { setSelected(event.target.value === '' ? undefined : event.target.value as SessionId) }}
        >
          {options.map(option => (
            <option key={option.id} value={option.id}>{option.displayTitle}</option>
          ))}
        </select>
      </label>
      {catalog.status === 'loading' && <p className={css.notice}>{t('skills.loading')}</p>}
      {catalog.status === 'error' && <p className={css.error}>{t('skills.error')}</p>}
      {catalog.status === 'ready' && catalog.skills.length === 0 && <p className={css.notice}>{t('skills.empty')}</p>}
      {catalog.skills.length > 0 && (
        <div className={css.list}>
          {catalog.skills.map(skill => {
            const path = skill.path
            const session = activeId
            return (
              <div key={skill.name} className={css.listRow}>
                <div className={css.rowMain}>
                  <span className={css.rowTitle}>
                    {skill.name}
                    {skill.provider !== undefined && <span className={css.badge}>{skill.provider}</span>}
                    <span className={css.badge}>
                      {skill.modelInvocable ? t('skills.modelInvocable') : t('skills.humanOnly')}
                    </span>
                  </span>
                  <span className={css.rowBody}>{skill.description}</span>
                  {skill.whenToUse !== undefined && (
                    <span className={css.rowMeta}>{t('skills.whenToUseLine', { text: skill.whenToUse })}</span>
                  )}
                </div>
                {path !== undefined && session !== undefined && (
                  <Button variant="outline" onClick={() => { openSkillFile(session, path) }}>{t('skills.open')}</Button>
                )}
              </div>
            )
          })}
        </div>
      )}
    </HubPage>
  )
}
