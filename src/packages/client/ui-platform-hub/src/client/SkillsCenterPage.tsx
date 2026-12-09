/**
 * Skills center: every skill the account can use, or the skills one Session
 * created.
 *
 * The default scope lists the whole catalog with the account's own skills
 * marked and ordered first, which is the view publishing starts from. A Session
 * scope narrows the list to the skills that Session produced, and Sessions that
 * produced none stay out of the picker. The Host reports each skill's discovery
 * source and instruction-file time; a skill belongs to the next Session whose
 * activity is at or after that time, because a producing turn always records
 * activity after it writes the file.
 */
import { useEffect, useMemo, useState } from 'react'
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

/** `all` lists every skill; a Session id lists only the skills that Session created. */
type Scope = 'all' | SessionId

/** One catalog read's state. */
interface CatalogState {
  readonly status: 'loading' | 'ready' | 'error'
  readonly skills: readonly SkillCard[]
}

/** The catalog before the first read settles. */
const INITIAL: CatalogState = { status: 'loading', skills: [] }

/** Discovery sources that mean the account authored the skill. */
const PERSONAL_SOURCES: readonly string[] = ['project-dsh', 'project-agents', 'user-dsh', 'user-agents', 'runtime']

/** Whether one entry is a skill the account made in its own space. */
function isPersonal(skill: SkillCard): boolean {
  return skill.source !== undefined && PERSONAL_SOURCES.includes(skill.source)
}

/** Order the whole catalog: the account's own skills first, then by name. */
function catalogOrder(left: SkillCard, right: SkillCard): number {
  const personal = Number(isPersonal(right)) - Number(isPersonal(left))
  return personal !== 0 ? personal : left.name.localeCompare(right.name)
}

/**
 * Render the skill catalog, scoped to everything or to one Session.
 * @param props - Session list, catalog reader, and localized copy.
 * @returns the scope picker above the skill rows.
 */
export function SkillsCenterPage({ useSessions, loadSkills, openSkillFile, startSession, t }: SkillsCenterPageProps) {
  const sessions = useSessions(state => state)
  // A blank Session has no turns, so it can neither own a skill nor appear in the picker.
  const options = useMemo(() => sessions.ids
    .flatMap(id => (sessions.byId[id] === undefined ? [] : [sessions.byId[id]]))
    .filter(row => !row.blank)
    .toSorted((left, right) => right.updatedAt - left.updatedAt), [sessions])
  const [scope, setScope] = useState<Scope>('all')
  const [catalog, setCatalog] = useState<CatalogState>(INITIAL)
  const selectedScope: Scope = scope === 'all' || options.some(option => option.id === scope) ? scope : 'all'
  // A scope read needs one Session; `all` borrows the most recent one, whose
  // catalog is the same set every other Session of this account sees.
  const readId = selectedScope === 'all' ? options[0]?.id : selectedScope
  useEffect(() => {
    if (readId === undefined) {
      setCatalog({ status: 'ready', skills: [] })
      return
    }
    let cancelled = false
    setCatalog(previous => ({ status: 'loading', skills: previous.skills }))
    void loadSkills(readId).then((skills) => {
      if (cancelled) return
      setCatalog(skills === undefined ? { status: 'error', skills: [] } : { status: 'ready', skills })
    })
    return () => { cancelled = true }
  }, [readId, loadSkills])
  const owners = useMemo(() => {
    const byName = new Map<string, SessionId>()
    for (const skill of catalog.skills) {
      if (skill.updatedAt === undefined || !isPersonal(skill)) continue
      let owner: SessionId | undefined
      let closest = Number.POSITIVE_INFINITY
      for (const option of options) {
        if (option.updatedAt >= skill.updatedAt && option.updatedAt < closest) {
          closest = option.updatedAt
          owner = option.id
        }
      }
      if (owner !== undefined) byName.set(skill.name, owner)
    }
    return byName
  }, [catalog, options])
  const withSkills = options.filter(option => catalog.skills.some(skill => owners.get(skill.name) === option.id))
  // Keep a selected Session listed while its catalog is still loading.
  const listed = selectedScope === 'all' || withSkills.some(option => option.id === selectedScope)
    ? withSkills
    : [...withSkills, ...options.filter(option => option.id === selectedScope)]
  const visible = selectedScope === 'all'
    ? [...catalog.skills].toSorted(catalogOrder)
    : catalog.skills.filter(skill => owners.get(skill.name) === selectedScope)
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
        <span>{t('skills.scope')}</span>
        <select
          className={css.select}
          value={selectedScope}
          onChange={(event) => { setScope(event.target.value === 'all' ? 'all' : event.target.value as SessionId) }}
        >
          <option value="all">{t('skills.all')}</option>
          {listed.map(option => (
            <option key={option.id} value={option.id}>{option.displayTitle}</option>
          ))}
        </select>
      </label>
      {catalog.status === 'loading' && <p className={css.notice}>{t('skills.loading')}</p>}
      {catalog.status === 'error' && <p className={css.error}>{t('skills.error')}</p>}
      {catalog.status === 'ready' && visible.length === 0 && (
        <p className={css.notice}>
          {selectedScope === 'all' ? t('skills.empty') : t('skills.sessionEmpty')}
        </p>
      )}
      {visible.length > 0 && (
        <div className={css.list}>
          {visible.map(skill => {
            const path = skill.path
            const session = selectedScope === 'all' ? owners.get(skill.name) ?? readId : selectedScope
            return (
              <div key={skill.name} className={css.listRow}>
                <div className={css.rowMain}>
                  <span className={css.rowTitle}>
                    {skill.name}
                    {isPersonal(skill) && <span className={css.badge}>{t('skills.own')}</span>}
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
