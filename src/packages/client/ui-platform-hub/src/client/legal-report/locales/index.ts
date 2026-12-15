import { zh } from './zh.ts'

export type LegalReportLocaleKey = keyof typeof zh

/** Translate the migrated Chinese-only simulation and interpolate its dynamic values. */
export function t(
  key: LegalReportLocaleKey,
  params: Readonly<Record<string, string | number>> = {},
): string {
  return zh[key].replace(/\{([^{}]+)\}/g, (match, name: string) => {
    const value = params[name]
    return value === undefined ? match : String(value)
  })
}
