/** Tab strip behavior: what it lists, which tab reads as current, and what each click reports. */
import { describe, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { zh } from '../src/client/locales.ts'
import { BrowserTabs, type BrowserTabsProps } from '../src/client/tabs.tsx'
import type { ViewSummary } from '../src/shared/protocol.ts'

const views: readonly ViewSummary[] = [
  { viewId: 'view-1', url: 'https://www.baidu.com/', title: '百度一下，你就知道', loading: false },
  { viewId: 'view-2', url: 'https://example.test/', title: '', loading: true },
]
const messages: Readonly<Record<string, string>> = zh

/** The element props the assertions read. */
interface StripElementProps {
  readonly children?: ReactNode
  readonly className?: string
  readonly 'aria-label'?: string
  readonly 'aria-current'?: string
  readonly onClick?: () => void
}

/** Elements of one render, in document order, without rendering machinery. */
function elementsOf(node: ReactNode): ReactElement<StripElementProps>[] {
  if (Array.isArray(node)) return node.flatMap(elementsOf)
  if (!isValidElement<StripElementProps>(node)) return []
  return [node, ...elementsOf(node.props.children)]
}

function strip(overrides: Partial<BrowserTabsProps> = {}) {
  const props: BrowserTabsProps = {
    views,
    activeViewId: 'view-2',
    t: (key, params) => {
      const template = messages[key] ?? key
      return params === undefined ? template : template.replace(/\{(\w+)\}/g, (_match, name: string) => String(params[name]))
    },
    onSelect: vi.fn(),
    onClose: vi.fn(),
    onCreate: vi.fn(),
    ...overrides,
  }
  const elements = elementsOf(BrowserTabs(props))
  const buttons = (className: string) => elements.filter((element) => element.type === 'button' && element.props.className === className)
  return {
    props,
    group: elements.find((element) => element.type === 'div'),
    select: buttons('dsh-browser-tab-select'),
    close: buttons('dsh-browser-tab-close'),
    create: buttons('dsh-browser-tab-new'),
  }
}

describe('BrowserTabs', () => {
  it('lists each tab by title, or by address until the page reports a title', () => {
    const { select } = strip()
    expect(select.map((button) => button.props.children)).toEqual(['百度一下，你就知道', 'https://example.test/'])
  })

  it('marks the active tab, and no other, as current', () => {
    const { select } = strip()
    expect(select.map((button) => button.props['aria-current'])).toEqual([undefined, 'true'])
  })

  it('reports select, close, and new-tab clicks for the tab they belong to', () => {
    const { props, select, close, create } = strip()

    select[0]?.props.onClick?.()
    close[1]?.props.onClick?.()
    create[0]?.props.onClick?.()

    expect(props.onSelect).toHaveBeenCalledWith('view-1')
    expect(props.onClose).toHaveBeenCalledWith('view-2')
    expect(props.onCreate).toHaveBeenCalledOnce()
  })

  it('names the strip, the new-tab action, and each close action after its tab', () => {
    const { close, create, group } = strip()
    expect(group?.props['aria-label']).toBe(zh['tabs.label'])
    expect(create[0]?.props['aria-label']).toBe(zh['tabs.new'])
    expect(close.map((button) => button.props['aria-label']))
      .toEqual(['关闭标签页“百度一下，你就知道”', '关闭标签页“https://example.test/”'])
  })

  it('keeps the new-tab action when no tab is left', () => {
    const { create, select } = strip({ views: [], activeViewId: undefined })
    expect(select).toHaveLength(0)
    expect(create).toHaveLength(1)
  })
})
