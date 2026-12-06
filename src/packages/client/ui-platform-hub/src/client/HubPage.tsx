/** Shared page shell: heading, actions, and one scrollable content column. */
import type { ReactNode } from 'react'
import css from './HubPage.module.css'

/** Props of the shared page shell. */
export interface HubPageProps {
  /** First-level page title. */
  readonly title: string
  /** One-line description under the title. */
  readonly subtitle?: string | undefined
  /** Trailing controls of the heading row. */
  readonly actions?: ReactNode
  /** Page body. */
  readonly children: ReactNode
}

/**
 * Render one platform-hub page.
 * @param props - title, optional subtitle and heading actions, and the body.
 * @returns the scrollable page element.
 */
export function HubPage({ title, subtitle, actions, children }: HubPageProps) {
  return (
    <div className={css.page}>
      <div className={css.scroll}>
        <div className={css.content}>
          <header className={css.heading}>
            <div className={css.headingText}>
              <h1>{title}</h1>
              {subtitle !== undefined && <p className={css.subtitle}>{subtitle}</p>}
            </div>
            {actions !== undefined && <div className={css.actions}>{actions}</div>}
          </header>
          {children}
        </div>
      </div>
    </div>
  )
}

/**
 * Render a second-level section heading.
 * @param props.text - localized heading text.
 * @returns the heading element.
 */
export function SectionTitle({ text }: { readonly text: string }) {
  return <h2 className={css.sectionTitle}>{text}</h2>
}
