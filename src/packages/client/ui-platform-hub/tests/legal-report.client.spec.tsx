// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LegalReportPage } from '../src/client/legal-report/LegalReportPage.tsx'
import { INITIAL_SYSTEM_SKILLS } from '../src/client/legal-report/data/mockData.ts'
import { agUiOrchestrator } from '../src/client/legal-report/utils/agUiEngine.ts'
import type { AgUiEvent } from '../src/client/legal-report/utils/agUiEngine.ts'

describe('LegalReportPage', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    cleanup()
    agUiOrchestrator.cancelAll()
  })

  it('opens the report list directly and keeps configuration navigation inside the main panel', () => {
    render(<LegalReportPage />)

    expect(screen.getByRole('heading', { name: '法制报告' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '返回工作台' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '日报配置' }))
    expect(screen.getByRole('heading', { name: '日报配置', level: 1 })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '返回法制报告' }))
    expect(screen.getByRole('heading', { name: '法制报告' })).toBeTruthy()
  })

  it('restores the initial demonstration reports', () => {
    localStorage.setItem('szys_platform_v1_reports', '[]')
    render(<LegalReportPage />)

    expect(screen.queryByText(/公安法制执法监督日报/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '重置演示数据' }))

    expect(screen.getAllByText(/公安法制执法监督日报/).length).toBeGreaterThan(0)
  })
})

describe('legal-report mock execution', () => {
  afterEach(() => {
    agUiOrchestrator.cancelAll()
    vi.useRealTimers()
  })

  it('completes a normal-skill report without any backend service', async () => {
    vi.useFakeTimers()
    const skill = INITIAL_SYSTEM_SKILLS.find(item => item.system_type === 'NORMAL')
    if (skill === undefined) throw new Error('A normal mock skill is required')

    const events: AgUiEvent[] = []
    const unsubscribe = agUiOrchestrator.subscribe((event) => { events.push(event) })
    const running = agUiOrchestrator.startReportGenerationRun({
      reportId: 'report-test',
      statDate: '2026-12-10',
      enabledSkills: [{ ...skill, api_key: undefined }],
    })
    await vi.advanceTimersByTimeAsync(60_000)
    await running
    unsubscribe()

    expect(events.some(event => event.type === 'RUN_STARTED')).toBe(true)
    expect(events.some(event => event.type === 'RUN_FINISHED' && event.finalStatus === 'COMPLETED')).toBe(true)
    expect(events.some(event => event.type === 'TEXT_MESSAGE_CONTENT')).toBe(true)
  })
})
