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
import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import type { PresentationLayers, SkillCard, SkillsCenterInjected } from './contract.ts'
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
export function SkillsCenterPage({ useSessions, loadSkills, loadPresentation, savePresentation, uploadSkill, loadSkillText, openSkillFile, startSession, t }: SkillsCenterPageProps) {
  const sessions = useSessions(state => state)
  // A blank Session has no turns, so it can neither own a skill nor appear in the picker.
  const options = useMemo(() => sessions.ids
    .flatMap(id => (sessions.byId[id] === undefined ? [] : [sessions.byId[id]]))
    .filter(row => !row.blank)
    .toSorted((left, right) => right.updatedAt - left.updatedAt), [sessions])
  const [scope, setScope] = useState<Scope>('all')
  const [catalog, setCatalog] = useState<CatalogState>(INITIAL)
  const selectedScope: Scope = scope === 'all' || options.some(option => option.id === scope) ? scope : 'all'
  // `all` reads the account-wide catalog, which needs no Session: a new account
  // sees its skills before it starts one.
  const readScope = selectedScope === 'all' ? undefined : selectedScope
  const [catalogRevision, setCatalogRevision] = useState(0)
  const [uploading, setUploading] = useState(false)
  const fileInput = useRef<HTMLInputElement | null>(null)
  useEffect(() => {
    let cancelled = false
    setCatalog(previous => ({ status: 'loading', skills: previous.skills }))
    void loadSkills(readScope).then((skills) => {
      if (cancelled) return
      setCatalog(skills === undefined ? { status: 'error', skills: [] } : { status: 'ready', skills })
    })
    return () => { cancelled = true }
  }, [readScope, loadSkills, catalogRevision])
  const [overrides, setOverrides] = useState<PresentationLayers | undefined>(undefined)
  const [overridesRevision, setOverridesRevision] = useState(0)
  // Display overrides live in the portal, not in SKILL.md: the account's own
  // layer wins over the platform-wide one, and the original name stays the key.
  useEffect(() => {
    let cancelled = false
    void loadPresentation().then((value) => { if (!cancelled) setOverrides(value) })
    return () => { cancelled = true }
  }, [loadPresentation, overridesRevision])
  const [editing, setEditing] = useState<string | undefined>(undefined)
  const [draftName, setDraftName] = useState('')
  const [draftDescription, setDraftDescription] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveMessage, setSaveMessage] = useState('')
  const display = (name: string): { displayName?: string; description?: string } => {
    const displayName = overrides?.user.skill[name]?.displayName ?? overrides?.platform.skill[name]?.displayName
    const description = overrides?.user.skill[name]?.description ?? overrides?.platform.skill[name]?.description
    return {
      ...displayName === undefined ? {} : { displayName },
      ...description === undefined ? {} : { description },
    }
  }
  const beginEdit = (name: string): void => {
    const shown = display(name)
    setEditing(name)
    setDraftName(shown.displayName ?? '')
    setDraftDescription(shown.description ?? '')
    setSaveMessage('')
  }
  const submitDisplay = async (name: string): Promise<void> => {
    setSaving(true)
    const result = await savePresentation({ kind: 'skill', key: name, displayName: draftName.trim(), description: draftDescription.trim() })
    setSaving(false)
    if (!result.ok) {
      setSaveMessage(result.message ?? t('skills.displayFailed'))
      return
    }
    setEditing(undefined)
    setSaveMessage('')
    setOverridesRevision(value => value + 1)
  }
  const onUploadFiles = async (files: readonly File[]): Promise<void> => {
    if (files.length === 0) return
    const first = files[0] as File & { webkitRelativePath?: string }
    const root = first.webkitRelativePath?.split('/')[0] ?? ''
    if (root === '') {
      setSaveMessage(t('skills.uploadPick'))
      return
    }
    setUploading(true)
    try {
      const payload = await Promise.all(files.map(async (file) => {
        const path = (file as File & { webkitRelativePath?: string }).webkitRelativePath ?? file.name
        const bytes = new Uint8Array(await file.arrayBuffer())
        let binary = ''
        for (const byte of bytes) binary += String.fromCharCode(byte)
        return { path: path.split('/').slice(1).join('/'), data: btoa(binary) }
      }))
      const result = await uploadSkill({ name: root.toLowerCase(), files: payload })
      setSaveMessage(result.ok ? t('skills.uploadOk') : result.message ?? t('skills.uploadFailed'))
      if (result.ok) setCatalogRevision(value => value + 1)
    } finally {
      setUploading(false)
    }
  }
  const [preview, setPreview] = useState<{ name: string; path: string; text: string; truncated: boolean } | undefined>(undefined)
  const [previewing, setPreviewing] = useState('')
  const openPreview = (name: string): void => {
    setPreviewing(name)
    void loadSkillText(name).then((value) => {
      setPreviewing('')
      setPreview(value === undefined ? undefined : { name, ...value })
    })
  }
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
  return (
    <HubPage title={t('skills.title')} subtitle={t('skills.subtitle')}
      actions={<>
        {options.length === 0 && <Button variant="primary" onClick={startSession}>{t('skills.startSession')}</Button>}
        <Button variant="outline" disabled={uploading} onClick={() => { fileInput.current?.click() }}>
          {uploading ? t('skills.uploading') : t('skills.upload')}
        </Button>
        <Button variant="outline" onClick={publish}>{t('skills.publish')}</Button>
      </>}>
      <input
        ref={fileInput}
        type="file"
        multiple
        style={{ display: 'none' }}
        {...{ webkitdirectory: '' }}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          event.target.value = ''
          void onUploadFiles(files)
        }}
      />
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
      {preview !== undefined && (
        <section style={{ border: '1px solid var(--line)', borderRadius: 8, padding: 12, marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span className={css.rowTitle}>{preview.name}</span>
            <Button size="sm" variant="outline" onClick={() => { setPreview(undefined) }}>{t('skills.cancel')}</Button>
          </div>
          <pre style={{ whiteSpace: 'pre-wrap', maxHeight: 420, overflow: 'auto', fontSize: 12, margin: '8px 0 0' }}>
            {preview.text}
          </pre>
          {preview.truncated && <span className={css.rowMeta}>{t('skills.previewTruncated')}</span>}
        </section>
      )}
      {saveMessage !== '' && <p className={css.error}>{saveMessage}</p>}
      {visible.length > 0 && (
        <div className={css.list}>
          {visible.map(skill => {
            const path = skill.path
            const session = selectedScope === 'all' ? owners.get(skill.name) ?? options[0]?.id : selectedScope
            const shown = display(skill.name)
            return (
              <div key={skill.name} className={css.listRow}>
                <div className={css.rowMain}>
                  <span className={css.rowTitle}>
                    {shown.displayName ?? skill.name}
                    {shown.displayName !== undefined && <span className={css.badge}>{skill.name}</span>}
                    {isPersonal(skill) && <span className={css.badge}>{t('skills.own')}</span>}
                    {skill.provider !== undefined && <span className={css.badge}>{skill.provider}</span>}
                    <span className={css.badge}>
                      {skill.modelInvocable ? t('skills.modelInvocable') : t('skills.humanOnly')}
                    </span>
                  </span>
                  <span className={css.rowBody}>{shown.description ?? skill.description}</span>
                  {skill.whenToUse !== undefined && (
                    <span className={css.rowMeta}>{t('skills.whenToUseLine', { text: skill.whenToUse })}</span>
                  )}
                  {editing === skill.name && (
                    <div style={{ display: 'grid', gap: 6, marginTop: 8, width: '100%' }}>
                      <label className={css.rowMeta}>
                        {t('skills.displayName')}
                        <input className={css.select} value={draftName} maxLength={60}
                          placeholder={t('skills.displayNamePlaceholder')}
                          onChange={(event) => { setDraftName(event.target.value) }} />
                      </label>
                      <label className={css.rowMeta}>
                        {t('skills.descriptionLabel')}
                        <input className={css.select} value={draftDescription} maxLength={300}
                          placeholder={t('skills.descriptionPlaceholder')}
                          onChange={(event) => { setDraftDescription(event.target.value) }} />
                      </label>
                      <span className={css.rowMeta}>{t('skills.displayHint')}</span>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <Button variant="primary" disabled={saving} onClick={() => { void submitDisplay(skill.name) }}>
                          {saving ? t('skills.savingDisplay') : t('skills.saveDisplay')}
                        </Button>
                        <Button variant="outline" onClick={() => { setEditing(undefined) }}>{t('skills.cancel')}</Button>
                      </div>
                    </div>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <Button variant="outline" disabled={previewing === skill.name} onClick={() => { openPreview(skill.name) }}>
                    {previewing === skill.name ? t('skills.previewing') : t('skills.preview')}
                  </Button>
                  <Button variant="outline" onClick={() => { beginEdit(skill.name) }}>{t('skills.editDisplay')}</Button>
                  {path !== undefined && session !== undefined && (
                    <Button variant="outline" onClick={() => { openSkillFile(session, path) }}>{t('skills.open')}</Button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </HubPage>
  )
}
