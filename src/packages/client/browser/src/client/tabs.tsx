/**
 * The tab strip under the toolbar: one entry per Chromium tab, plus a new one.
 *
 * A page can open tabs on its own, so the tab in the mirror is not always the
 * one the user started from. Each action here is one client frame; the Host
 * answers with the updated tab list and the active tab.
 * @module dsh-browser/tabs
 */
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { ViewSummary } from '../shared/protocol.ts'
import type {} from './locales.ts'

/** What the tab strip lists and how it reports the three tab actions. */
export interface BrowserTabsProps {
  readonly views: readonly ViewSummary[]
  readonly activeViewId: string | undefined
  readonly t: PropsLocale<'dshBrowser'>['t']
  readonly onSelect: (viewId: string) => void
  readonly onClose: (viewId: string) => void
  readonly onCreate: () => void
}

/** A tab's own label: its title, or its address until the page reports one. */
function labelOf(view: ViewSummary): string {
  return view.title === '' ? view.url : view.title
}

/** Render the browser tabs. */
export function BrowserTabs(props: BrowserTabsProps): React.ReactElement {
  const { views, activeViewId, t, onSelect, onClose, onCreate } = props
  return (
    <div className="dsh-browser-tabs" role="group" aria-label={t('tabs.label')}>
      {views.map((view) => {
        const label = labelOf(view)
        const active = view.viewId === activeViewId
        return (
          <div key={view.viewId} className={active ? 'dsh-browser-tab dsh-browser-tab--active' : 'dsh-browser-tab'}>
            <button
              type="button"
              className="dsh-browser-tab-select"
              aria-current={active ? 'true' : undefined}
              title={view.url}
              onClick={() => { onSelect(view.viewId) }}
            >
              {label}
            </button>
            <button
              type="button"
              className="dsh-browser-tab-close"
              aria-label={t('tabs.close', { title: label })}
              title={t('tabs.close', { title: label })}
              onClick={() => { onClose(view.viewId) }}
            >
              ×
            </button>
          </div>
        )
      })}
      <button
        type="button"
        className="dsh-browser-tab-new"
        aria-label={t('tabs.new')}
        title={t('tabs.new')}
        onClick={() => { onCreate() }}
      >
        +
      </button>
    </div>
  )
}
