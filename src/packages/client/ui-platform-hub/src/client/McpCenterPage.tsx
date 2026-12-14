/** MCP center: server status, probe results, and restart requests. */
import { useEffect, useState } from 'react'
import clsx from 'clsx'
import { Button, StateDot, type StateDotState } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { McpCenterInjected, McpProbeOutcome, McpServerCard, McpServerState, PresentationLayers } from './contract.ts'
import { DisplayEditor } from './DisplayEditor.tsx'
import { PublishRequestForm } from './PublishRequestForm.tsx'
import { HubPage } from './HubPage.tsx'
import type { PlatformHubLocaleKey } from './locales.ts'
import css from './HubPage.module.css'

/** Root-scoped MCP center props. */
export type McpCenterPageProps = PropsRuntime<'main'> & InjectFace<McpCenterInjected> & PropsLocale<'platformHub'>

/** One row's own operation state. */
type RowBusy = 'probe' | 'restart'

/** One row's last settled outcome. */
type RowNotice = McpProbeOutcome | 'restart-done' | 'restart-failed'

/** Localized state labels, one key per flattened connection state. */
const STATE_LABEL: Record<McpServerState, PlatformHubLocaleKey> = {
  connected: 'mcp.state.connected',
  connecting: 'mcp.state.connecting',
  reconnecting: 'mcp.state.reconnecting',
  failed: 'mcp.state.failed',
  disabled: 'mcp.state.disabled',
  waiting: 'mcp.state.waiting',
  closed: 'mcp.state.closed',
}

/** Dot semantics of each flattened connection state. */
function dotOf(state: McpServerState): StateDotState {
  if (state === 'connected') return 'done'
  if (state === 'failed') return 'error'
  if (state === 'connecting' || state === 'reconnecting' || state === 'waiting') return 'ongoing'
  return 'idle'
}

/** Color of each flattened connection state. */
function stateClass(state: McpServerState): string | undefined {
  if (state === 'connected') return css.stateConnected
  if (state === 'failed') return css.stateFailed
  if (state === 'connecting' || state === 'reconnecting' || state === 'waiting') return css.statePending
  return undefined
}

/** Auxiliary facts of one row. */
function factsOf(server: McpServerCard, t: PropsLocale<'platformHub'>['t']): string[] {
  const facts: string[] = [server.configured ? t('mcp.configured') : t('mcp.registered')]
  if (server.toolCount !== undefined) facts.push(t('mcp.tools', { count: server.toolCount }))
  if (server.attempt !== undefined) facts.push(t('mcp.attempt', { attempt: server.attempt }))
  if (server.detail !== undefined) facts.push(server.detail)
  return facts
}

/** Render one settled row notice. */
function noticeOf(notice: RowNotice, t: PropsLocale<'platformHub'>['t']): { readonly text: string; readonly ok: boolean } {
  if (notice === 'restart-done') return { text: t('mcp.restartDone'), ok: true }
  if (notice === 'restart-failed') return { text: t('mcp.restartFailed'), ok: false }
  if ('stage' in notice) {
    return {
      ok: false,
      text: t('mcp.probeFailed', {
        stage: notice.stage === 'connect' ? t('mcp.stage.connect') : t('mcp.stage.list'),
        message: notice.message,
      }),
    }
  }
  return {
    ok: true,
    text: notice.truncated
      ? t('mcp.probeTruncated', { count: notice.tools.length })
      : t('mcp.probeOk', { count: notice.tools.length, duration: notice.durationMs }),
  }
}

/**
 * Render the MCP server list.
 * @param props - catalog snapshot, probe and restart actions, and localized copy.
 * @returns the server rows with per-row operations.
 */
export function McpCenterPage({ useCatalog, refresh, probe, restart, loadPresentation, savePresentation, requestPublish, t }: McpCenterPageProps) {
  const catalog = useCatalog(snapshot => snapshot)
  const [requesting, setRequesting] = useState(false)
  const [overrides, setOverrides] = useState<PresentationLayers | undefined>(undefined)
  const [revision, setRevision] = useState(0)
  // Display overrides live in the portal; the server name stays the identity.
  useEffect(() => {
    let cancelled = false
    void loadPresentation().then((value) => { if (!cancelled) setOverrides(value) })
    return () => { cancelled = true }
  }, [loadPresentation, revision])
  const display = (name: string): { displayName?: string; description?: string } => {
    const displayName = overrides?.user.mcp[name]?.displayName ?? overrides?.platform.mcp[name]?.displayName
    const description = overrides?.user.mcp[name]?.description ?? overrides?.platform.mcp[name]?.description
    return {
      ...displayName === undefined ? {} : { displayName },
      ...description === undefined ? {} : { description },
    }
  }
  const [busy, setBusy] = useState<Readonly<Record<string, RowBusy | undefined>>>({})
  const [notices, setNotices] = useState<Readonly<Record<string, RowNotice | undefined>>>({})
  const settle = (name: string, notice: RowNotice): void => {
    setNotices(previous => ({ ...previous, [name]: notice }))
    setBusy(previous => ({ ...previous, [name]: undefined }))
  }
  const runProbe = (name: string): void => {
    setBusy(previous => ({ ...previous, [name]: 'probe' }))
    void probe(name).then(outcome => { settle(name, outcome) })
  }
  const runRestart = (name: string): void => {
    setBusy(previous => ({ ...previous, [name]: 'restart' }))
    void restart(name).then(ok => { settle(name, ok ? 'restart-done' : 'restart-failed') })
  }
  return (
    <HubPage
      title={t('mcp.title')}
      subtitle={t('mcp.subtitle')}
      actions={<>
        <Button variant="outline" onClick={() => { setRequesting(value => !value) }}>{t('publishRequest.open')}</Button>
        <Button variant="outline" onClick={refresh}>{t('common.refresh')}</Button>
      </>}
    >
      {requesting && <PublishRequestForm kind="mcp" submit={requestPublish} t={t} />}
      {catalog.status === 'loading' && <p className={css.notice}>{t('mcp.loading')}</p>}
      {catalog.status === 'error' && <p className={css.error}>{catalog.message ?? t('mcp.error')}</p>}
      {catalog.status !== 'loading' && catalog.servers.length === 0 && catalog.status === 'ready'
        && <p className={css.notice}>{t('mcp.empty')}</p>}
      {catalog.servers.length > 0 && (
        <div className={css.list}>
          {catalog.servers.map(server => {
            const notice = notices[server.name]
            const rowBusy = busy[server.name]
            const rendered = notice === undefined ? undefined : noticeOf(notice, t)
            const shown = display(server.name)
            return (
              <div key={server.name} className={css.listRow}>
                <div className={css.rowMain}>
                  <span className={css.rowTitle}>
                    <span>{shown.displayName ?? server.name}</span>
                    {shown.displayName === undefined ? null : <span className={css.rowName}>{server.name}</span>}
                    <span className={clsx(css.status, stateClass(server.state))}>
                      <StateDot state={dotOf(server.state)} />
                      {t(STATE_LABEL[server.state])}
                    </span>
                  </span>
                  {shown.description === undefined ? null : <span className={css.rowBody}>{shown.description}</span>}
                  <span className={css.rowMeta}>
                    {factsOf(server, t).map((fact, index) => <span key={`${server.name}-${String(index)}`}>{fact}</span>)}
                  </span>
                  {rendered !== undefined && (
                    <span
                      className={clsx(css.probe, rendered.ok ? css.probeOk : css.probeFailed)}
                      role="status"
                    >
                      {rendered.text}
                    </span>
                  )}
                  <DisplayEditor kind="mcp" target={server.name} shown={shown}
                    save={savePresentation} onSaved={() => { setRevision(value => value + 1) }} t={t} />
                </div>
                <div className={css.rowActions}>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={rowBusy !== undefined}
                    onClick={() => { runProbe(server.name) }}
                  >
                    {rowBusy === 'probe' ? t('mcp.probeRunning') : t('mcp.probe')}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={rowBusy !== undefined}
                    onClick={() => { runRestart(server.name) }}
                  >
                    {rowBusy === 'restart' ? t('mcp.restartRunning') : t('mcp.restart')}
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </HubPage>
  )
}
