import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const readStyle = (name: string): string => readFileSync(
  new URL(`../src/client/legal-report/styles/${name}`, import.meta.url),
  'utf8',
)

describe('legal-report theme integration', () => {
  it('inherits the host palette and text preferences', () => {
    const base = readStyle('base.css')

    expect(base).toContain('--bg-canvas: var(--dsw-alias-bg-base)')
    expect(base).toContain('--bg-surface: var(--dsw-alias-bg-layer-1)')
    expect(base).toContain('--text-primary: var(--dsw-alias-label-primary)')
    expect(base).toContain('--text-secondary: var(--dsw-alias-label-secondary)')
    expect(base).toContain('--border-subtle: var(--dsw-alias-border-l2)')
    expect(base).toContain('--brand-primary: var(--dsw-alias-button-info-fill)')
    expect(base).toContain('--font-sans: var(--dsw-font-family)')
    expect(base).toContain('font-size: var(--dsh-content-font-size, 14px)')
  })

  it('uses themed surfaces for forms, cards, modals, and the execution workbench', () => {
    const common = readStyle('common.css')
    const pages = readStyle('pages.css')
    const workbench = readStyle('workbench.css')

    for (const [source, selector] of [
      [common, '.sz-modal'],
      [common, '.sz-input'],
      [pages, '.sz-skill-card'],
      [pages, '.sz-upload-dropzone'],
      [workbench, '.sz-step-list'],
      [workbench, '.sz-audit-table-wrap'],
    ] as const) {
      const escaped = selector.replaceAll('.', '\\.')
      expect(source).toMatch(new RegExp(`${escaped}(?=[\\s,{])[^{]*\\{[^}]*background-color: var\\(--bg-surface\\)`, 's'))
    }
  })
})
