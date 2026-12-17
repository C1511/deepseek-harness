/** Inline form submitting one MCP or agent definition for platform review. */
import { useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { ObjectPublishInput, PortalActionResult } from './contract.ts'
import css from './HubPage.module.css'

/** Props of one release-request form. */
export interface PublishRequestFormProps {
  /** Object kind the request carries. */
  readonly kind: 'mcp' | 'agent'
  /** Portal action that files the request. */
  readonly submit: (input: ObjectPublishInput) => Promise<PortalActionResult>
  readonly t: PropsLocale<'platformHub'>['t']
}

/**
 * Render the fields one MCP or agent release request needs, and file it.
 * @param props - object kind, portal action, and localized copy.
 * @returns the form, which stays open until the request is accepted.
 */
export function PublishRequestForm({ kind, submit, t }: PublishRequestFormProps) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [transport, setTransport] = useState('streamable-http')
  const [url, setUrl] = useState('')
  const [command, setCommand] = useState('')
  const [args, setArgs] = useState('')
  const [persona, setPersona] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const send = (): void => {
    const trimmed = name.trim()
    if (trimmed === '') {
      setMessage(t('publishRequest.nameRequired'))
      return
    }
    const payload: Record<string, unknown> = kind === 'mcp'
      ? {
          name: trimmed,
          transport,
          headers: {},
          env: {},
          ...transport === 'streamable-http' ? { url: url.trim() } : { command: command.trim(), args: args.split(/\s+/u).filter(Boolean) },
        }
      : {
          id: trimmed,
          name: trimmed,
          description: description.trim(),
          persona: persona.trim(),
          order: 50,
          tools: [],
        }
    setBusy(true)
    void submit({ payload, displayName: trimmed, description: description.trim() }).then((result) => {
      setBusy(false)
      if (!result.ok) {
        setMessage(result.message ?? t('publishRequest.failed'))
        return
      }
      setMessage(t('publishRequest.ok'))
      setName('')
      setDescription('')
      setUrl('')
      setCommand('')
      setArgs('')
      setPersona('')
    })
  }
  return (
    <section style={{ display: 'grid', gap: 8, marginBottom: 16 }}>
      <span className={css.rowTitle}>{t('publishRequest.title')}</span>
      <label className={css.rowMeta}>{t('publishRequest.name')}
        <input className={css.select} value={name} maxLength={60} onChange={(event) => { setName(event.target.value) }} />
      </label>
      <label className={css.rowMeta}>{t('publishRequest.description')}
        <input className={css.select} value={description} maxLength={300} onChange={(event) => { setDescription(event.target.value) }} />
      </label>
      {kind === 'mcp' && (
        <>
          <label className={css.rowMeta}>{t('publishRequest.transport')}
            <select className={css.select} value={transport} onChange={(event) => { setTransport(event.target.value) }}>
              <option value="streamable-http">streamable-http</option>
              <option value="stdio">{t('publishRequest.stdio')}</option>
            </select>
          </label>
          {transport === 'streamable-http'
            ? (
              <label className={css.rowMeta}>{t('publishRequest.url')}
                <input className={css.select} value={url} onChange={(event) => { setUrl(event.target.value) }} />
              </label>
            )
            : (
              <>
                <label className={css.rowMeta}>{t('publishRequest.command')}
                  <input className={css.select} value={command} onChange={(event) => { setCommand(event.target.value) }} />
                </label>
                <label className={css.rowMeta}>{t('publishRequest.args')}
                  <input className={css.select} value={args} onChange={(event) => { setArgs(event.target.value) }} />
                </label>
              </>
            )}
        </>
      )}
      {kind === 'agent' && (
        <label className={css.rowMeta}>{t('publishRequest.persona')}
          <input className={css.select} value={persona} maxLength={2000} onChange={(event) => { setPersona(event.target.value) }} />
        </label>
      )}
      {message === '' ? null : <span className={css.rowMeta}>{message}</span>}
      <div style={{ display: 'flex', gap: 8 }}>
        <Button size="sm" variant="primary" disabled={busy} onClick={send}>
          {busy ? t('publishRequest.sending') : t('publishRequest.submit')}
        </Button>
      </div>
    </section>
  )
}
