/**
 * Static tab-type registration for the browser.
 *
 * `id` must be the package name: the keyed tab-body slot dispatches by it.
 * @module dsh-browser/definition
 */
import type { SidebarRightTabDefinition } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from './locales.ts'

/** Tab kind, used by `openTab` callers and the guide. */
export const TAB_KIND = 'dshbrowser'
/** Registration identity; must equal the package name so slots dispatch. */
export const TAB_ID = '@deepseek-ai/dsh-client-browser'

/**
 * Build the tab definition.
 * @param t - Browser translations.
 * @returns The localized sidebar registration.
 */
export function tabDefinition(t: TranslateNS<'dshBrowser'>): SidebarRightTabDefinition {
  return {
    id: TAB_ID,
    kind: TAB_KIND,
    multiple: false,
    priority: 'extension',
    keepMounted: true,
    title: () => t('tab.title'),
    guide: [{
      id: 'new',
      order: 25,
      title: () => t('guide.title'),
      description: () => t('guide.description'),
    }],
  }
}
