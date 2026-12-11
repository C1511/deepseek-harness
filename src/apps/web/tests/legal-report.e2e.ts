/** The migrated legal-report simulation runs inside the shipped platform shell. */
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { launchWebScaffold, watchConsole } from './scaffold.ts'
import { ZH_BROWSER_LOCALE } from './support.ts'

it('opens the legal-report workbench below the police knowledge base', async () => {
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

    const knowledge = page.getByRole('button', { name: '警用知识库', exact: true })
    const legalReport = page.getByRole('button', { name: '法制报告智能体', exact: true })
    await legalReport.waitFor()
    const knowledgeBox = await knowledge.boundingBox()
    const legalReportBox = await legalReport.boundingBox()
    expect(knowledgeBox).not.toBeNull()
    expect(legalReportBox).not.toBeNull()
    expect(legalReportBox!.y).toBeGreaterThan(knowledgeBox!.y + knowledgeBox!.height - 1)

    await legalReport.click()
    await page.getByRole('heading', { name: '用户工作台', exact: true }).waitFor()
    expect(await page.getByText('数智跃升平台', { exact: true }).count()).toBe(0)
    await page.getByRole('button', { name: '法制报告智能体', exact: true }).waitFor()

    const screenshotDir = process.env.DSH_LEGAL_REPORT_SCREENSHOTS
    if (screenshotDir !== undefined) {
      await mkdir(screenshotDir, { recursive: true })
      await page.screenshot({ path: join(screenshotDir, 'workbench-desktop.png'), fullPage: true })
    }

    await page.getByRole('button', { name: '全部法制报告', exact: true }).click()
    await page.getByRole('heading', { name: '法制报告', exact: true }).waitFor()
    await page.getByRole('button', { name: '日报配置', exact: true }).click()
    await page.getByRole('heading', { name: '日报配置', exact: true }).waitFor()
    await page.getByRole('button', { name: '返回日报', exact: true }).click()
    await page.getByRole('button', { name: '返回工作台', exact: true }).click()
    await page.getByRole('heading', { name: '用户工作台', exact: true }).waitFor()

    for (const width of [1024, 390]) {
      await page.setViewportSize({ width, height: 900 })
      await expect.poll(() => page.locator('html').evaluate(element =>
        element.scrollWidth <= element.clientWidth)).toBe(true)
      await page.getByRole('heading', { name: '用户工作台', exact: true }).waitFor()
      if (screenshotDir !== undefined) {
        await page.screenshot({ path: join(screenshotDir, `workbench-${width}.png`), fullPage: true })
      }
    }
    expect(console.pageErrors).toEqual([])
  } finally {
    await browser.close()
    await scaffold.close()
  }
})
