/** The migrated legal-report simulation runs inside the shipped platform shell. */
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { launchWebScaffold, watchConsole } from './scaffold.ts'
import { ZH_BROWSER_LOCALE } from './support.ts'

it('opens the legal-report list from the agent-center drawer', async () => {
  const scaffold = await launchWebScaffold()
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      locale: ZH_BROWSER_LOCALE,
      timezoneId: 'Asia/Shanghai',
    })
    const console = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl)

    const agents = page.getByRole('button', { name: '智能体中心', exact: true })
    const legalReport = page.getByRole('button', { name: '法制报告智能体', exact: true })
    await agents.waitFor()
    expect(await agents.getAttribute('aria-expanded')).toBe('false')
    await agents.click()
    await legalReport.waitFor()
    expect(await agents.getAttribute('aria-expanded')).toBe('true')
    const agentsBox = await agents.boundingBox()
    const legalReportBox = await legalReport.boundingBox()
    expect(agentsBox).not.toBeNull()
    expect(legalReportBox).not.toBeNull()
    expect(legalReportBox!.y).toBeGreaterThan(agentsBox!.y + agentsBox!.height - 1)

    await agents.click()
    expect(await legalReport.count()).toBe(0)
    await agents.click()
    await legalReport.waitFor()

    await legalReport.click()
    await page.getByRole('heading', { name: '法制报告', exact: true }).waitFor()
    expect(await page.getByText('数智跃升平台', { exact: true }).count()).toBe(0)
    expect(await page.getByRole('button', { name: '返回工作台', exact: true }).count()).toBe(0)
    await page.getByRole('button', { name: '法制报告智能体', exact: true }).waitFor()

    const screenshotDir = process.env.DSH_LEGAL_REPORT_SCREENSHOTS
    if (screenshotDir !== undefined) {
      await mkdir(screenshotDir, { recursive: true })
      await page.screenshot({ path: join(screenshotDir, 'report-list-desktop.png'), fullPage: true })
    }

    await page.getByRole('button', { name: '日报配置', exact: true }).click()
    await page.getByRole('heading', { name: '日报配置', exact: true, level: 1 }).waitFor()
    await page.getByRole('button', { name: '返回法制报告', exact: true }).click()
    await page.getByRole('heading', { name: '法制报告', exact: true }).waitFor()

    for (const width of [1024, 390]) {
      await page.setViewportSize({ width, height: 900 })
      await expect.poll(() => page.locator('html').evaluate(element =>
        element.scrollWidth <= element.clientWidth)).toBe(true)
      await page.getByRole('heading', { name: '法制报告', exact: true }).waitFor()
      if (screenshotDir !== undefined) {
        await page.screenshot({ path: join(screenshotDir, `report-list-${width}.png`), fullPage: true })
      }
    }
    expect(console.pageErrors).toEqual([])
  } finally {
    await browser.close()
    await scaffold.close()
  }
})
