/** Inline editor for one object's display-only name and description. */
import { useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { PresentationEntry, PresentationSaveInput } from './contract.ts'
import css from './HubPage.module.css'

/** Props of one inline display editor. */
export interface DisplayEditorProps {
  /** Object kind the override belongs to. */
  readonly kind: PresentationSaveInput['kind']
  /** Original name or id; the override key. */
  readonly target: string
  /** Current merged override, used as the draft's starting value. */
  readonly shown: PresentationEntry
  /** Persist one edit; the portal owns the store. */
  readonly save: (input: PresentationSaveInput) => Promise<{ readonly ok: boolean; readonly message?: string }>
  /** Called after a successful save so the page can re-read the overrides. */
  readonly onSaved: () => void
  readonly t: PropsLocale<'platformHub'>['t']
}

/**
 * Render a button that expands into display-name and description inputs.
 * @param props - object identity, current override, save action, and localized copy.
 * @returns the collapsed button, or the open editor.
 */
export function DisplayEditor({ kind, target, shown, save, onSaved, t }: DisplayEditorProps) {
  const [open, setOpen] = useState(false)
  const [displayName, setDisplayName] = useState('')
  const [description, setDescription] = useState('')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const begin = (): void => {
    setDisplayName(shown.displayName ?? '')
    setDescription(shown.description ?? '')
    setMessage('')
    setOpen(true)
  }
  const submit = (): void => {
    setSaving(true)
    void save({ kind, key: target, displayName: displayName.trim(), description: description.trim() }).then((result) => {
      setSaving(false)
      if (!result.ok) {
        setMessage(result.message ?? t('skills.displayFailed'))
        return
      }
      setOpen(false)
      onSaved()
    })
  }
  if (!open) return <Button size="sm" variant="ghost" onClick={begin}>{t('skills.editDisplay')}</Button>
  return (
    <div style={{ display: 'grid', gap: 6, marginTop: 8, width: '100%' }}>
      <label className={css.rowMeta}>
        {t('skills.displayName')}
        <input className={css.select} value={displayName} maxLength={60}
          placeholder={t('skills.displayNamePlaceholder')} onChange={(event) => { setDisplayName(event.target.value) }} />
      </label>
      <label className={css.rowMeta}>
        {t('skills.descriptionLabel')}
        <input className={css.select} value={description} maxLength={300}
          placeholder={t('skills.descriptionPlaceholder')} onChange={(event) => { setDescription(event.target.value) }} />
      </label>
      <span className={css.rowMeta}>{t('skills.displayHint')}</span>
      {message === '' ? null : <span className={css.error}>{message}</span>}
      <div style={{ display: 'flex', gap: 8 }}>
        <Button size="sm" variant="primary" disabled={saving} onClick={submit}>
          {saving ? t('skills.savingDisplay') : t('skills.saveDisplay')}
        </Button>
        <Button size="sm" variant="outline" onClick={() => { setOpen(false) }}>{t('skills.cancel')}</Button>
      </div>
    </div>
  )
}
