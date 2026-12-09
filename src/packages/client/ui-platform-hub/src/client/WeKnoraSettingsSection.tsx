/** Settings section: the signed-in account's own WeKnora endpoint and credential. */
import { useEffect, useState } from 'react'
import { Button, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { WeKnoraSettingsInjected } from './contract.ts'
import styles from './WeKnoraSettings.module.css'

/** Props of the WeKnora settings section. */
export type WeKnoraSettingsSectionProps =
  PropsRuntime<'settings.section'>
  & PropsLocale<'platformHub'>
  & InjectFace<WeKnoraSettingsInjected>

/**
 * Render the account's WeKnora configuration form.
 * @param props - the configuration snapshot, its actions, and localized copy.
 * @returns the endpoint, credential, and advanced fields.
 */
export function WeKnoraSettingsSection({ useWeKnora, reload, save, t }: WeKnoraSettingsSectionProps) {
  const state = useWeKnora(snapshot => snapshot)
  const [baseUrl, setBaseUrl] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [tenantId, setTenantId] = useState('')
  const [agentId, setAgentId] = useState('')
  const [knowledgeBaseIds, setKnowledgeBaseIds] = useState('')
  const [clearKey, setClearKey] = useState(false)
  const [loaded, setLoaded] = useState(false)
  // Seed the draft once: later publications (saves, reloads) must never overwrite
  // what the account is typing.
  useEffect(() => {
    if (loaded || state.status !== 'ready') return
    setBaseUrl(state.baseUrl)
    setTenantId(state.tenantId)
    setAgentId(state.agentId)
    setKnowledgeBaseIds(state.knowledgeBaseIds.join(', '))
    setLoaded(true)
  }, [loaded, state])
  // A successful save drops the typed key and the clear request.
  useEffect(() => {
    if (state.notice === undefined) return
    setApiKey('')
    setClearKey(false)
  }, [state.notice])
  const busy = state.status === 'loading' || state.saving
  const submit = (): void => {
    save({
      baseUrl: baseUrl.trim(),
      apiKey: apiKey.trim(),
      clearKey,
      tenantId: tenantId.trim(),
      agentId: agentId.trim(),
      knowledgeBaseIds: knowledgeBaseIds.split(',').map(id => id.trim()).filter(id => id !== ''),
    })
  }
  return (
    <section className={styles.section} aria-label={t('kb.settings.title')}>
      <p className={styles.intro}>{t('kb.settings.subtitle')}</p>
      <form className={styles.form} onSubmit={(event) => { event.preventDefault(); submit() }}>
        <label className={styles.field}>
          <span>{t('kb.settings.baseUrl')}</span>
          <Input type="url" value={baseUrl} disabled={busy} spellCheck={false}
            placeholder={t('kb.settings.baseUrlPlaceholder')}
            onChange={(event) => { setBaseUrl(event.target.value) }} />
        </label>
        <label className={styles.field}>
          <span>{t('kb.settings.apiKey')}</span>
          <Input type="password" value={apiKey} disabled={busy || clearKey} autoComplete="new-password" spellCheck={false}
            placeholder={state.keyConfigured ? t('kb.settings.apiKeySaved') : t('kb.settings.apiKeyPlaceholder')}
            onChange={(event) => { setApiKey(event.target.value) }} />
        </label>
        {state.keyConfigured && (
          <label className={styles.checkbox}>
            <input type="checkbox" checked={clearKey} disabled={busy}
              onChange={(event) => { setClearKey(event.target.checked) }} />
            <span>{t('kb.settings.clearKey')}</span>
          </label>
        )}
        <fieldset className={styles.group}>
          <legend className={styles.legend}>{t('kb.settings.advanced')}</legend>
          <label className={styles.field}>
            <span>{t('kb.settings.tenantId')}</span>
            <Input value={tenantId} disabled={busy} spellCheck={false}
              onChange={(event) => { setTenantId(event.target.value) }} />
          </label>
          <label className={styles.field}>
            <span>{t('kb.settings.agentId')}</span>
            <Input value={agentId} disabled={busy} spellCheck={false}
              onChange={(event) => { setAgentId(event.target.value) }} />
          </label>
          <label className={styles.field}>
            <span>{t('kb.settings.knowledgeBaseIds')}</span>
            <Input value={knowledgeBaseIds} disabled={busy} spellCheck={false}
              placeholder={t('kb.settings.knowledgeBaseIdsPlaceholder')}
              onChange={(event) => { setKnowledgeBaseIds(event.target.value) }} />
          </label>
        </fieldset>
        <div className={styles.actions}>
          <Button variant="primary" type="submit" disabled={busy}>
            {state.saving ? t('kb.settings.saving') : t('kb.settings.save')}
          </Button>
          <span className={styles.hint}>{t('kb.settings.clearHint')}</span>
        </div>
      </form>
      {state.status === 'error' && (
        <div className={styles.actions}>
          <p role="alert" className={styles.error}>{state.error ?? t('kb.settings.loadFailed')}</p>
          <Button variant="outline" onClick={() => { reload() }}>{t('common.refresh')}</Button>
        </div>
      )}
      {state.error !== undefined && state.status !== 'error' && <p role="alert" className={styles.error}>{state.error}</p>}
      {state.notice === 'saved' && <p role="status" className={styles.status}>{t('kb.settings.saved')}</p>}
      {state.notice === 'cleared' && <p role="status" className={styles.status}>{t('kb.settings.cleared')}</p>}
    </section>
  )
}
