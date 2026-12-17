import {
  AlignmentType,
  BorderStyle,
  Document,
  Packer,
  Paragraph,
  TextRun,
} from 'docx'
import type { ReportTemplate } from '../types/report.ts'

function todayDateStr(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/**
 * Generates and downloads a standard offline Word (.docx) template sample
 * that users can edit locally and upload back into「日报规范模板」.
 */
export async function downloadTemplateSampleDocx(): Promise<void> {
  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 },
          },
        },
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 200 },
            border: {
              bottom: {
                style: BorderStyle.SINGLE,
                size: 12,
                color: '165DFF',
              },
            },
            children: [
              new TextRun({
                text: '公安法制执法监督日报规范模板（样例）',
                bold: true,
                font: 'SimHei',
                size: 32,
                color: '1D2129',
              }),
            ],
          }),
          new Paragraph({
            spacing: { before: 240, after: 120 },
            children: [
              new TextRun({
                text: '【标准公文结构章节】',
                bold: true,
                font: 'SimHei',
                size: 26,
                color: '165DFF',
              }),
            ],
          }),
          ...[
            '一、总体执法态势与接报警情受立案情况（来源：系统1、系统2、系统5）',
            '二、执法办案管理中心与涉案财物闭环管理情况（来源：系统3、系统4）',
            '三、每日案件评查、视音频关联与法制审核情况（来源：系统6、系统7、系统8）',
            '四、重点执法风险预警与当日督办建议',
          ].map(
            sec =>
              new Paragraph({
                indent: { left: 360 },
                spacing: { after: 100, line: 360 },
                children: [
                  new TextRun({
                    text: sec,
                    font: 'FangSong',
                    size: 24,
                    color: '1D2129',
                  }),
                ],
              }),
          ),
          new Paragraph({
            spacing: { before: 280, after: 120 },
            children: [
              new TextRun({
                text: '【数据口径与出稿约束】',
                bold: true,
                font: 'SimHei',
                size: 26,
                color: '165DFF',
              }),
            ],
          }),
          ...[
            '1. 所有核心指标均从对应业务系统原始接口提取，严禁自由改写或心算。',
            '2. 同比与环比由规则引擎依据前一日数据自动计算，保留一位小数。',
            '3. 单系统采集失败时按容错策略标红缺失项，支持单点重试或人工核录。',
            '4. 导出纯净版 Word 自动去除高亮溯源底纹，统一仿宋正文与黑体标题排版。',
          ].map(
            rule =>
              new Paragraph({
                indent: { left: 360 },
                spacing: { after: 100, line: 360 },
                children: [
                  new TextRun({
                    text: rule,
                    font: 'FangSong',
                    size: 24,
                    color: '1D2129',
                  }),
                ],
              }),
          ),
        ],
      },
    ],
  })

  const blob = await Packer.toBlob(doc)
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = '公安法制执法监督日报模板样例.docx'
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

/**
 * Pure client-side ZIP entry extractor for reading word/document.xml inside .docx
 * without any external runtime or server dependency.
 */
async function extractDocxDocumentXml(buffer: ArrayBuffer): Promise<string | null> {
  const view = new DataView(buffer)
  const bytes = new Uint8Array(buffer)
  const decoder = new TextDecoder('utf-8')

  // Locate End of Central Directory (EOCD) signature: 0x06054b50
  let eocdOffset = -1
  const minOffset = Math.max(0, bytes.length - 65557)
  for (let i = bytes.length - 22; i >= minOffset; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i
      break
    }
  }
  if (eocdOffset < 0) return null

  const cdEntries = view.getUint16(eocdOffset + 10, true)
  let cdOffset = view.getUint32(eocdOffset + 16, true)

  for (let i = 0; i < cdEntries; i += 1) {
    if (cdOffset + 46 > bytes.length) break
    if (view.getUint32(cdOffset, true) !== 0x02014b50) break

    const method = view.getUint16(cdOffset + 10, true)
    const compSize = view.getUint32(cdOffset + 20, true)
    const nameLen = view.getUint16(cdOffset + 28, true)
    const extraLen = view.getUint16(cdOffset + 30, true)
    const commentLen = view.getUint16(cdOffset + 32, true)
    const localHeaderOffset = view.getUint32(cdOffset + 42, true)

    const fileName = decoder.decode(
      bytes.subarray(cdOffset + 46, cdOffset + 46 + nameLen),
    )

    if (fileName === 'word/document.xml') {
      const localNameLen = view.getUint16(localHeaderOffset + 26, true)
      const localExtraLen = view.getUint16(localHeaderOffset + 28, true)
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen
      const compressed = bytes.subarray(dataStart, dataStart + compSize)

      if (method === 0) {
        return decoder.decode(compressed)
      }
      if (method === 8 && typeof DecompressionStream !== 'undefined') {
        const ds = new DecompressionStream('deflate-raw')
        const stream = new Blob([compressed]).stream().pipeThrough(ds)
        const decompressedBuf = await new Response(stream).arrayBuffer()
        return decoder.decode(decompressedBuf)
      }
      return null
    }

    cdOffset += 46 + nameLen + extraLen + commentLen
  }

  return null
}

function extractParagraphsFromDocxXml(xml: string): string[] {
  const parser = new DOMParser()
  const xmlDoc = parser.parseFromString(xml, 'application/xml')
  const paragraphs = Array.from(xmlDoc.getElementsByTagName('w:p'))
  const lines: string[] = []

  for (const p of paragraphs) {
    const texts = Array.from(p.getElementsByTagName('w:t')).map(
      t => t.textContent,
    )
    const joined = texts.join('').trim()
    if (joined) lines.push(joined)
  }
  return lines
}

function classifyLinesToTemplate(
  rawLines: string[],
  fallbackName: string,
): Omit<ReportTemplate, 'id' | 'updatedAt' | 'isBuiltIn'> {
  const cleaned = rawLines
    .map(l => l.replace(/^#+\s*/, '').replace(/^[-*•]\s*/, '').trim())
    .filter(Boolean)

  let mode: 'auto' | 'sections' | 'rules' = 'auto'
  const sections: string[] = []
  const rules: string[] = []
  let detectedName = fallbackName

  cleaned.forEach((line, idx) => {
    if (
      line.includes('标准公文结构章节') ||
      line.includes('结构章节') ||
      line.includes('章节目录')
    ) {
      mode = 'sections'
      return
    }
    if (
      line.includes('数据口径') ||
      line.includes('出稿约束') ||
      line.includes('编写规范') ||
      line.includes('编制规则')
    ) {
      mode = 'rules'
      return
    }

    if (
      idx === 0 &&
      !line.startsWith('一、') &&
      !line.startsWith('1.') &&
      !line.startsWith('1、') &&
      line.length <= 40
    ) {
      detectedName = line.startsWith('《') ? line : `《${line}》`
      return
    }

    if (mode === 'rules') {
      rules.push(line.replace(/^\d+[.、]\s*/, ''))
    } else if (mode === 'sections') {
      sections.push(line)
    } else if (/^[一二三四五六七八九十]+[、.]/.test(line)) {
      sections.push(line)
    } else if (/^\d+[.、]/.test(line)) {
      rules.push(line.replace(/^\d+[.、]\s*/, ''))
    } else {
      sections.push(line)
    }
  })

  return {
    name: detectedName,
    sections:
      sections.length > 0
        ? sections
        : [
          '一、总体执法态势与核心指标概况',
          '二、重点业务系统专项监督情况',
          '三、突出问题预警与督办建议',
        ],
    rules:
      rules.length > 0
        ? rules
        : [
          '所有统计指标均来自对应业务系统原始接口提取数据。',
          '导出纯净版 Word 自动去除高亮溯源锚点，保持公文规范排版。',
        ],
  }
}

/**
 * Parses an uploaded .docx (or fallback .txt / .md) template file entirely offline
 * into a structured ReportTemplate without any description/summary field.
 * @param file - Uploaded template document.
 * @param customName - Optional display name.
 * @returns The parsed report template.
 */
export async function parseUploadedTemplateFile(
  file: File,
  customName?: string,
): Promise<ReportTemplate> {
  const baseFileName = file.name.replace(/\.(docx|doc|txt|md)$/i, '').trim()
  const formattedFallback = baseFileName
    ? baseFileName.startsWith('《')
      ? baseFileName
      : `《${baseFileName}》`
    : '《自定义日报规范模板》'

  let lines: string[] = []
  const lower = file.name.toLowerCase()

  if (lower.endsWith('.docx')) {
    try {
      const buf = await file.arrayBuffer()
      const xml = await extractDocxDocumentXml(buf)
      if (xml) {
        lines = extractParagraphsFromDocxXml(xml)
      }
    } catch (error) {
      void error
      lines = []
    }
  } else {
    try {
      const text = await file.text()
      lines = text.split(/\r?\n/).filter(l => l.trim().length > 0)
    } catch (error) {
      void error
      lines = []
    }
  }

  const parsed = classifyLinesToTemplate(lines, formattedFallback)
  const finalName = customName?.trim()
    ? customName.trim().startsWith('《')
      ? customName.trim()
      : `《${customName.trim()}》`
    : parsed.name

  return {
    id: `tpl_custom_${Date.now().toString(36)}`,
    name: finalName,
    updatedAt: todayDateStr(),
    sections: parsed.sections,
    rules: parsed.rules,
    isBuiltIn: false,
  }
}
