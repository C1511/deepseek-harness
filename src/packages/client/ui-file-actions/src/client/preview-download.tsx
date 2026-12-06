/** Header download control for the file a document preview is showing. */
import { Button, IconDownloadOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { FileActionKey } from './locales.ts'

/** Props shared by the preview toolbar and its unpreviewable empty state. */
export interface PreviewDownloadProps {
  /** Absolute path of the previewed file in its execution environment. */
  readonly absolutePath: string
  /** Localized file-action labels. */
  readonly t: (key: FileActionKey) => string
  /**
   * Request a browser download of the file's original bytes.
   * @param absolutePath - absolute path of the file to download.
   */
  readonly download: (absolutePath: string) => Promise<void>
}

/**
 * Offer the original bytes from the preview header and from a file this preview cannot render,
 * so a failed render never hides the download.
 * @param props - previewed file path, localized labels, and the save operation.
 * @returns the download button.
 */
export function PreviewDownloadAction(props: PreviewDownloadProps): React.JSX.Element {
  const { absolutePath, t, download } = props
  const label = t('menu.download')
  return (
    <Button
      variant="toolbar"
      size="sm"
      icon={<IconDownloadOutlineRegular />}
      title={label}
      aria-label={label}
      onClick={() => { void download(absolutePath) }}
    >
      {label}
    </Button>
  )
}
