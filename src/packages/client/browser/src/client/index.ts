/**
 * The sidebar's browser tab, and the bundle's settings page.
 * @module dsh-browser/client
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-connection/client'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { BrowserBody } from './body.tsx'
import { TAB_ID, tabDefinition } from './definition.ts'
import { SettingsController, SETTINGS_NAMESPACE } from './settings.ts'
import { SettingsPanel } from './SettingsPanel.tsx'
import { revealBrowserTab, watchBrowserEvents } from './events.ts'
import { en, zh } from './locales.ts'
import stylesheet from './body.css?inline'

/** Services this plugin needs. */
export const inject = ['slots', 'sidebarRight', 'sidebarRightTabs', 'configForms', 'locale', 'connection']

/**
 * Register the tab type, its body, and the bundle's settings page.
 *
 * The settings page exists only while the Host serves this bundle's namespace,
 * so a deployment that never loads the Host half shows no trace of it.
 */
export function apply(ctx: Context): void {
  const namespace = 'dshBrowser' as const
  const t = ctx.locale.bind(namespace)
  const connection = ctx.get('connection') as ConnectionHandle
  ctx.effect(() => {
    if (typeof document === 'undefined') return () => {}
    const tag = document.createElement('style')
    tag.id = 'dsh-browser-style'
    tag.textContent = stylesheet
    document.head.appendChild(tag)
    return () => { tag.remove() }
  }, 'dsh-browser: styles')
  ctx.effect(() => ctx.locale.register(namespace, { zh, en }), 'dsh-browser: copy')
  ctx.effect(() => ctx.sidebarRightTabs.register(tabDefinition(t)), 'dsh-browser: tab type')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab',
    key: TAB_ID,
    locale: namespace,
    inject: () => ({ openSocket: (path: string) => connection.openWebSocket(path) }),
  }, BrowserBody)), 'dsh-browser: tab body')

  ctx.effect(() => ctx.configForms.whileServed([SETTINGS_NAMESPACE], () => watchBrowserEvents({
    openSocket: (path: string) => connection.openWebSocket(path),
    onSessionOpen: (frame) => { revealBrowserTab(ctx.sidebarRight, frame.agentId) },
  })), 'dsh-browser: auto-open')

  const settings = new SettingsController(ctx)
  ctx.effect(() => () => { settings.dispose() }, 'dsh-browser: settings form')
  ctx.effect(() => ctx.configForms.whileServed([SETTINGS_NAMESPACE], () => ctx.slots.inject(
    'plugins.bundle.config',
    () => ctx.slots.register({
      name: 'plugins.bundle.config',
      key: TAB_ID,
      locale: namespace,
      inject: () => ({ settings }),
    }, SettingsPanel),
  )), 'dsh-browser: settings page')
}
