// @vitest-environment jsdom
/** The document-preview download control saves the previewed file's original bytes. */
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { PreviewDownloadAction } from '../src/client/preview-download.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

const t = makeTranslate(zh)

it('downloads the previewed file by its absolute path', async () => {
  const download = vi.fn(async () => {})
  render(
    <PreviewDownloadAction
      absolutePath="/workspace/report.docx"
      t={t}
      download={download}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: zh['menu.download'] }))
  expect(download).toHaveBeenCalledWith('/workspace/report.docx')
})
