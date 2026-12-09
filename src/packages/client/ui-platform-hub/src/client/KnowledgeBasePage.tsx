/** Police knowledge base: compose a retrieval prompt and start a Session with it. */
import { useEffect, useState } from 'react'
import clsx from 'clsx'
import { Button, IconDatabaseOutlineRegular, IconSearchOutlineRegular, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { KnowledgeBaseInjected } from './contract.ts'
import { HubPage, SectionTitle } from './HubPage.tsx'
import css from './HubPage.module.css'

/** Root-scoped knowledge-base props. */
export type KnowledgeBasePageProps = PropsRuntime<'main'> & InjectFace<KnowledgeBaseInjected> & PropsLocale<'platformHub'>

/** Bundled example queries. */
const QUICK_KEYS = [
  'kb.quick.fraud',
  'kb.quick.theft',
  'kb.quick.order',
  'kb.quick.traffic',
  'kb.quick.evidence',
] as const

/**
 * Render the knowledge-base entry page, or the setup guidance while this
 * account has not configured its own WeKnora endpoint.
 * @param props - the prompt launcher, the configuration snapshot, and localized copy.
 * @returns the query field and bundled example queries, or the setup card.
 */
export function KnowledgeBasePage({ startKnowledgeSession, useWeKnora, reload, t }: KnowledgeBasePageProps) {
  const state = useWeKnora(snapshot => snapshot)
  const [query, setQuery] = useState('')
  // The configuration may have changed in another tab or on another device.
  useEffect(() => { reload() }, [reload])
  const available = state.status === 'ready' && state.baseUrl !== ''
  const start = (): void => {
    const trimmed = query.trim()
    startKnowledgeSession(trimmed === '' ? t('kb.promptGeneric') : t('kb.prompt', { query: trimmed }))
  }
  return (
    <HubPage
      title={t('kb.title')}
      subtitle={t('kb.subtitle')}
      actions={available
        ? <Button variant="primary" icon={<IconDatabaseOutlineRegular size={16} />} onClick={start}>{t('kb.start')}</Button>
        : undefined}
    >
      {state.status === 'loading' && <p className={css.notice}>{t('kb.loading')}</p>}
      {state.status !== 'loading' && !available && (
        <section
          className={clsx(state.status === 'error' ? css.error : css.notice, css.stack)}
          aria-live="polite"
        >
          <span className={css.rowTitle}>
            {state.status === 'error' ? t('kb.unconfigured.error') : t('kb.unconfigured.title')}
          </span>
          <p className={css.rowBody}>{t('kb.unconfigured.body')}</p>
          <p className={css.rowBody}>{t('kb.unconfigured.steps')}</p>
          <Button variant="outline" onClick={() => { reload() }}>{t('kb.unconfigured.retry')}</Button>
        </section>
      )}
      {available && (
        <>
          <p className={css.rowBody}>{t('kb.intro')}</p>
          <div className={css.inputRow}>
            <Input
              value={query}
              aria-label={t('kb.placeholder')}
              placeholder={t('kb.placeholder')}
              onChange={(event) => { setQuery(event.target.value) }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') start()
              }}
            />
            <Button variant="outline" icon={<IconSearchOutlineRegular size={16} />} onClick={start}>{t('kb.start')}</Button>
          </div>
          <SectionTitle text={t('kb.quickTitle')} />
          <div className={css.chips}>
            {QUICK_KEYS.map(key => (
              <button
                key={key}
                type="button"
                className={css.chip}
                onClick={() => { startKnowledgeSession(t('kb.prompt', { query: t(key) })) }}
              >
                {t(key)}
              </button>
            ))}
          </div>
          <p className={css.footnote}>{t('kb.hint')}</p>
        </>
      )}
    </HubPage>
  )
}
