/** Settings section: every browser currently signed in as this account. */
import { useEffect } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { AccountDevice, AccountDevicesInjected } from './contract.ts'
import styles from './AccountDevices.module.css'

/** Props of the sign-in devices section. */
export type AccountDevicesSectionProps =
  PropsRuntime<'settings.section'>
  & PropsLocale<'platformHub'>
  & InjectFace<AccountDevicesInjected>

/**
 * Short browser and platform label for one recorded user agent.
 * @param ua - user agent captured at login.
 * @returns a label such as `Chrome 103 · Windows`, or an empty string.
 */
function describeAgent(ua: string): string {
  if (ua === '') return ''
  const edge = /Edg\/(\d+)/u.exec(ua)
  const chrome = /Chrome\/(\d+)/u.exec(ua)
  const firefox = /Firefox\/(\d+)/u.exec(ua)
  const browser = edge !== null
    ? `Edge ${edge[1]}`
    : chrome !== null
      ? `Chrome ${chrome[1]}`
      : firefox !== null
        ? `Firefox ${firefox[1]}`
        : ''
  const platform = /Windows NT/u.test(ua)
    ? 'Windows'
    : /Mac OS X/u.test(ua)
      ? 'macOS'
      : /Android/u.test(ua)
        ? 'Android'
        : /Linux/u.test(ua)
          ? 'Linux'
          : ''
  if (browser !== '' && platform !== '') return `${browser} · ${platform}`
  return browser !== '' ? browser : platform
}

/** Render one timestamp in the viewer's locale. */
function when(ms: number): string {
  return new Date(ms).toLocaleString()
}

/**
 * Render the account's signed-in devices with a per-device revoke action.
 * @param props - the session list, its actions, and localized copy.
 * @returns the device rows and the bulk revoke control.
 */
export function AccountDevicesSection({ useAccountDevices, reload, revoke, t }: AccountDevicesSectionProps) {
  const state = useAccountDevices(snapshot => snapshot)
  // Another browser may have signed in or out since this page mounted.
  useEffect(() => { reload() }, [reload])
  const others = state.devices.filter(device => !device.current)
  const label = (device: AccountDevice): string => {
    const agent = describeAgent(device.ua)
    return agent === '' ? t('devices.unknownAgent') : agent
  }
  return (
    <section className={styles.section} aria-label={t('devices.title')}>
      <p className={styles.intro}>{t('devices.subtitle')}</p>
      {state.status === 'loading' && <p className={styles.intro}>{t('devices.loading')}</p>}
      {state.status === 'error' && <p role="alert" className={styles.error}>{state.error ?? t('devices.loadFailed')}</p>}
      {state.status === 'ready' && (
        <ul className={styles.list}>
          {state.devices.map(device => (
            <li key={device.id} className={styles.row}>
              <div className={styles.rowMain}>
                <span className={styles.rowTitle}>
                  <span>{label(device)}</span>
                  {device.current && <span className={styles.badge}>{t('devices.current')}</span>}
                </span>
                <span className={styles.rowMeta}>
                  {t('devices.ip')}: {device.ip === '' ? t('devices.unknownIp') : device.ip}
                </span>
                <span className={styles.rowMeta}>{t('devices.created')}: {when(device.createdAt)}</span>
                <span className={styles.rowMeta}>{t('devices.lastSeen')}: {when(device.lastSeenAt)}</span>
              </div>
              {!device.current && (
                <Button variant="outline" disabled={state.saving} onClick={() => { revoke({ id: device.id }) }}>
                  {t('devices.revoke')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className={styles.actions}>
        {others.length > 0 && (
          <Button variant="outline" disabled={state.saving} onClick={() => { revoke({ all: true }) }}>
            {t('devices.revokeAll')}
          </Button>
        )}
        <Button variant="outline" onClick={() => { window.location.href = '/logout' }}>
          {t('devices.signOut')}
        </Button>
        <Button variant="outline" onClick={() => { reload() }}>{t('common.refresh')}</Button>
        <span className={styles.hint}>{t('devices.hint')}</span>
      </div>
      {state.notice === 'revoked' && <p role="status" className={styles.status}>{t('devices.revoked')}</p>}
      {state.error !== undefined && state.status !== 'error' && (
        <p role="alert" className={styles.error}>{state.error}</p>
      )}
    </section>
  )
}
