import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx'
import type { DailyReportTask, EvidenceMetric } from '../types/report.ts'

/**
 * Resolves all inline trace tokens ({{evidence_id:metric_key}} and {{failed:...}})
 * into pure plain text so the exported Word file is completely free of highlight styling
 * and internal audit metadata.
 * @param text - Report block containing trace tokens.
 * @param report - Evidence and edited metric values.
 * @returns The resolved text for Word.
 */
export function resolveBlockToPlainText(
  text: string,
  report: DailyReportTask,
): string {
  const metricLookup = new Map<string, EvidenceMetric>()
  for (const ev of report.evidences) {
    for (const m of ev.metrics) {
      metricLookup.set(`${ev.evidence_id}:${m.metric_key}`, m)
    }
  }

  return text
    .replace(/\{\{([^:}]+):([^}]+)\}\}/g, (_match: string, first: string, second: string) => {
      if (first === 'failed') {
        const parts = second.split(':')
        return `【待补录：${parts[1] ?? '业务系统'}数据】`
      }
      const found = metricLookup.get(`${first}:${second}`)
      return found ? found.current_value : '—'
    })
}

/**
 * Download the resolved report as a Word document.
 * @param report - Daily report to export.
 * @returns Resolves once the download starts.
 */
export async function exportCleanReportDocx(report: DailyReportTask): Promise<void> {
  const children: (Paragraph | Table)[] = []

  // Official document subtitle meta
  children.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 120 },
      children: [
        new TextRun({
          text: '数智跃升平台 · 法制执法监督专报',
          font: 'SimHei',
          size: 20,
          color: '666666',
        }),
      ],
    }),
  )

  for (const block of report.content_blocks) {
    const cleanText = resolveBlockToPlainText(block.text, report)
    if (block.type === 'h1') {
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 80, after: 200 },
          children: [
            new TextRun({
              text: cleanText,
              bold: true,
              font: 'SimHei',
              size: 36, // 18pt
              color: '1D2129',
            }),
          ],
        }),
      )
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { after: 320 },
          border: {
            bottom: {
              style: BorderStyle.SINGLE,
              size: 12,
              color: '165DFF',
            },
          },
          children: [
            new TextRun({
              text: `统计日期：${report.stat_date}    编制单位：法制执法监督工作专班    成稿时间：${report.updated_at}`,
              font: 'FangSong',
              size: 21,
              color: '4E5969',
            }),
          ],
        }),
      )
    } else if (block.type === 'h2') {
      children.push(
        new Paragraph({
          spacing: { before: 280, after: 140 },
          children: [
            new TextRun({
              text: cleanText,
              bold: true,
              font: 'SimHei',
              size: 28, // 14pt
              color: '1D2129',
            }),
          ],
        }),
      )
    } else if (block.type === 'h3') {
      children.push(
        new Paragraph({
          spacing: { before: 200, after: 100 },
          children: [
            new TextRun({
              text: cleanText,
              bold: true,
              font: 'KaiTi',
              size: 26,
              color: '1D2129',
            }),
          ],
        }),
      )
    } else {
      children.push(
        new Paragraph({
          indent: { firstLine: 560 }, // 2-char Chinese indent
          spacing: { line: 420, after: 160 },
          children: [
            new TextRun({
              text: cleanText,
              font: 'FangSong',
              size: 24, // 12pt / 小四号
              color: '1D2129',
            }),
          ],
        }),
      )
    }
  }

  // Append clean summary indicator appendix table
  const allMetrics = report.evidences.flatMap(ev =>
    ev.metrics.map(m => ({
      system: ev.system_name,
      label: m.label,
      value: `${m.current_value}${m.unit}`,
      mom: m.mom_change,
    })),
  )

  if (allMetrics.length > 0) {
    children.push(
      new Paragraph({
        spacing: { before: 360, after: 140 },
        children: [
          new TextRun({
            text: '附表：当日核心执法监督指标汇总表',
            bold: true,
            font: 'SimHei',
            size: 24,
            color: '1D2129',
          }),
        ],
      }),
    )

    const headerRow = new TableRow({
      tableHeader: true,
      children: ['来源系统', '指标名称', '当日统计值', '较昨日环比'].map(
        label =>
          new TableCell({
            shading: { fill: 'F2F3F5' },
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 60, after: 60 },
                children: [
                  new TextRun({
                    text: label,
                    bold: true,
                    font: 'SimHei',
                    size: 20,
                    color: '1D2129',
                  }),
                ],
              }),
            ],
          }),
      ),
    })

    const dataRows = allMetrics.map(
      item =>
        new TableRow({
          children: [item.system, item.label, item.value, item.mom].map(
            (val, idx) =>
              new TableCell({
                children: [
                  new Paragraph({
                    alignment: idx >= 2 ? AlignmentType.RIGHT : AlignmentType.LEFT,
                    spacing: { before: 48, after: 48 },
                    children: [
                      new TextRun({
                        text: val,
                        font: idx >= 2 ? 'Calibri' : 'FangSong',
                        size: 20,
                        color: '1D2129',
                      }),
                    ],
                  }),
                ],
              }),
          ),
        }),
    )

    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [headerRow, ...dataRows],
      }),
    )
  }

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 },
          },
        },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  new TextRun({
                    text: `${report.title}（纯净正式版）`,
                    size: 18,
                    color: '86909C',
                    font: 'FangSong',
                  }),
                ],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    text: '数智跃升平台自动生成 · 仅限内部法制监督工作使用',
                    size: 18,
                    color: '86909C',
                    font: 'FangSong',
                  }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  })

  const blob = await Packer.toBlob(doc)
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `${report.title.replace(/\s+/g, '_')}_纯净版.docx`
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}
