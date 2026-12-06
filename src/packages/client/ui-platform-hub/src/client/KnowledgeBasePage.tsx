/** Police knowledge base: compose a retrieval prompt and start a Session with it. */
import { useState } from 'react'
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
 * Render the knowledge-base entry page.
 * @param props - the prompt launcher and localized copy.
 * @returns the query field and bundled example queries.
 */
export function KnowledgeBasePage({ startKnowledgeSession, t }: KnowledgeBasePageProps) {
  const [query, setQuery] = useState('')
  const start = (): void => {
    const trimmed = query.trim()
    startKnowledgeSession(trimmed === '' ? t('kb.promptGeneric') : t('kb.prompt', { query: trimmed }))
  }
  return (
    <HubPage
      title={t('kb.title')}
      subtitle={t('kb.subtitle')}
      actions={<Button variant="primary" icon={<IconDatabaseOutlineRegular size={16} />} onClick={start}>{t('kb.start')}</Button>}
    >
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
    </HubPage>
  )
}
