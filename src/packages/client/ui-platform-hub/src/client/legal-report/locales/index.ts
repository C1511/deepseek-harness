import { zh } from './zh.ts'

/** Legal report translation keys. */
export type LegalReportLocaleKey = keyof typeof zh

/**
 * Translate a legal report message.
 * @param key - Message identifier.
 * @param params - Values for named placeholders.
 * @returns The localized message.
 */
export function t(
  key: LegalReportLocaleKey,
  params: Readonly<Record<string, string | number>> = {},
): string {
  return zh[key].replace(/\{([^{}]+)\}/g, (match, name: string) => {
    const value = params[name]
    return value === undefined ? match : String(value)
  })
}
