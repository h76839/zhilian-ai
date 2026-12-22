import { blankCount } from './questionTypes'
import { normalizeDraft } from './importParser'

export const columns = {
  sourceNumber: '原题号',
  stem: '题干', type: '题型', A: '选项 A', B: '选项 B', C: '选项 C',
  D: '选项 D', E: '选项 E', F: '选项 F', answer: '答案', officialExplanation: '解析', tags: '标签',
}
export type Column = keyof typeof columns
export type Mapping = Record<Column, number>
export interface Sheet { headers: string[]; rows: string[][]; mapping: Mapping }

const patterns = {
  sourceNumber: /^(原题号|题号|原始题号|序号|编号|试题编号|sourcenumber|number|no\.?)$/,
  stem: /^(题干|题目|试题|试题内容|题目内容|问题|内容|stem|question)$/,
  type: /^(题型|类型|题目类型|type)$/,
  answer: /^(答案|标准答案|参考答案|正确答案|正确选项|answer|answers)$/,
  officialExplanation: /^(答案解析|题目解析|解析|详解|解释|officialexplanation|explanation)$/,
  tags: /^(标签|知识点|考点|tags?)$/,
}

export function detectColumns(headers: string[]): Mapping {
  const clean = headers.map(h => h.normalize('NFKC').toLowerCase().replace(/[\s:、.()_*]/g, ''))
  const mapping = {} as Mapping
  for (const key of Object.keys(columns) as Column[]) {
    const pattern = key in patterns ? patterns[key as keyof typeof patterns]
      : new RegExp('^(?:选项|option)?' + key + '(?:选项)?$', 'i')
    mapping[key] = clean.findIndex(h => pattern.test(h))
  }
  return mapping
}

function decodeText(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer)
  if (bytes[0] === 255 && bytes[1] === 254) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 254 && bytes[1] === 255) return new TextDecoder('utf-16be').decode(bytes)
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
  catch { return new TextDecoder('gb18030').decode(bytes) }
}

export async function readSheet(file: File): Promise<Sheet> {
  const [xlsx, bytes] = await Promise.all([import('xlsx'), file.arrayBuffer()])
  const book = /\.csv$/i.test(file.name)
    ? xlsx.read(decodeText(bytes), { type: 'string', raw: true })
    : xlsx.read(bytes, { type: 'array', sheets: 0 })
  const first = book.Sheets[book.SheetNames[0]]
  if (!first) throw new Error('首个工作表为空。')
  const data = xlsx.utils.sheet_to_json<string[]>(first, { header: 1, defval: '', blankrows: false, raw: false })
  if (data.length < 2) throw new Error('请提供带表头且至少有一行题目的表格。')
  const headerRow = data.slice(0, 10).findIndex(row => {
    const map = detectColumns(row.map(String))
    return map.stem >= 0 && (map.type >= 0 || map.answer >= 0 || map.A >= 0)
  })
  const headers = data[Math.max(0, headerRow)].map(h => String(h).trim())
  return { headers, rows: data.slice(Math.max(0, headerRow) + 1), mapping: detectColumns(headers) }
}

export function sheetDrafts({ rows, mapping }: Sheet) {
  if (mapping.stem < 0) throw new Error('请先映射题干列。')
  return rows.map(row => {
    const value = (key: Column) => String(row[mapping[key]] ?? '').trim()
    const options = Array.from('ABCDEF', key => ({ key, text: value(key as Column) })).filter(o => o.text)
    const type = value('type')
    const stem = value('stem')
    const raw = value('answer')
    const count = blankCount(stem)
    // 单元格内常以顿号、逗号分空；只在空位数吻合时拆分，避免拆开数字及公式。
    const parts = raw.split(/[,，、]/)
    const answer = (/填空|fill|blank/i.test(type) || (!type && !options.length)) &&
      count > 1 && parts.length === count && !raw.includes('$') ? parts : raw
    return normalizeDraft({
      sourceNumber: value('sourceNumber'), stem, type, options, answer,
      officialExplanation: value('officialExplanation'), tags: value('tags'),
    })
  })
}

export async function documentText(file: File): Promise<string> {
  const arrayBuffer = await file.arrayBuffer()
  if (!/\.docx$/i.test(file.name)) return decodeText(arrayBuffer)
  const [mammoth, { default: JSZip }] = await Promise.all([import('mammoth'), import('jszip')])
  // 转换版 Word 会把答案表中的 “116−120” 存成数学对象，Mammoth 忽略该对象。
  // 仅将明确的纯数字范围还原为文字，其他公式和用户文件保持原样。
  const archive = await JSZip.loadAsync(arrayBuffer)
  const xml = await archive.file('word/document.xml')?.async('string')
  if (xml?.includes('<m:oMath')) {
    const repaired = xml.replace(/<m:oMath\b[^>]*>[\s\S]*?<\/m:oMath>/g, math => {
      const range = math.replace(/<[^>]+>/g, '').trim()
      return /^\d{1,4}\s*[-~～−—–]\s*\d{1,4}$/.test(range)
        ? '<w:t xml:space="preserve">' + range + ' </w:t>' : math
    })
    if (repaired !== xml) {
      archive.file('word/document.xml', repaired)
      return (await mammoth.extractRawText({ arrayBuffer: await archive.generateAsync({ type: 'arraybuffer' }) })).value
    }
  }
  return (await mammoth.extractRawText({ arrayBuffer })).value
}

const pageNumber = /^[ \t]*[-—]?[ \t]*\d{1,3}[ \t]*[-—]?[ \t]*$/
const optionLine = /^[ \t]*[（(]?[A-FＡ-Ｆ](?:[.、．:：)）]|[ \t])+[ \t]*\S/i
const questionLine = /^[ \t]*[（(]?(?:第[ \t]*)?\d{1,4}(?:[、．)）]|[.](?!\d)|[ \t]+|题)[ \t]*\S/

// 仅清除题目上下文夹住的页码。相邻页的页脚、页眉有时会连续出现。
export function stripPageNumbers(text: string) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const kept: string[] = []
  for (let i = 0; i < lines.length; i++) {
    if (!pageNumber.test(lines[i])) { kept.push(lines[i]); continue }
    let left = i - 1, right = i + 1
    while (left >= 0 && !lines[left].trim()) left--
    while (right < lines.length && (!lines[right].trim() || pageNumber.test(lines[right]))) right++
    const before = lines[left] ?? '', after = lines[right] ?? ''
    const between = (optionLine.test(before) || questionLine.test(before)) &&
      (optionLine.test(after) || questionLine.test(after))
    if (!between) kept.push(...lines.slice(i, right))
    i = right - 1
  }
  return kept.join('\n')
}

export function splitTextIntoChunks(text: string, maxChars = 2800, overlap = 400): string[] {
  if (!Number.isSafeInteger(maxChars) || maxChars < 1) throw new Error('切片长度应为正整数。')
  if (!Number.isSafeInteger(overlap) || overlap < 0) throw new Error('重叠长度应为非负整数。')
  const normalized = stripPageNumbers(text).trim()
  const shared = Math.min(overlap, Math.floor(maxChars / 3))
  const boundary = /^[ \t]*[（(]?[ \t]*(?:第[ \t]*)?(\d{1,4})(?:[ \t]*[-~～—至][ \t]*(\d+)[^\n]{0,15}共用|[ \t]*题|(?:[.](?!\d)|[、．)），]|[ \t])[ \t]*(?=\S))/gm
  // 避免在共用题干或备选答案之后立即切开第一个子题。
  const starts: number[] = []
  let groupStart = -1, groupEnd = -1
  for (const match of normalized.matchAll(boundary)) {
    const number = Number(match[1])
    if (!match[2] && number >= groupStart && number <= groupEnd) {
      if (number === groupEnd) groupEnd = -1
      continue
    }
    // 下卷从 1 重新编号，即使前一组末题漏识别也要恢复正常切片。
    starts.push(match.index)
    groupStart = number
    groupEnd = match[2] ? Number(match[2]) : -1
  }
  const chunks: string[] = []
  let start = 0, cursor = 0
  while (start < normalized.length) {
    let end = start + maxChars
    if (end >= normalized.length) {
      chunks.push(normalized.slice(start))
      break
    }
    while (cursor < starts.length && starts[cursor] <= end) cursor++
    const preferred = starts[cursor - 1]
    const line = normalized.lastIndexOf('\n', end - 1)
    if (preferred > start + shared) end = preferred
    else if (line >= start + maxChars / 2) {
      end = line + 1
      // 单题超长时，尽可能把整组选项移到下一片，避免在 C、D 等选项间断开。
      if (optionLine.test(normalized.slice(end, end + 80))) {
        let optionStart = end
        while (optionStart > start + shared) {
          const prev = normalized.lastIndexOf('\n', optionStart - 2) + 1
          if (prev <= start + shared || !optionLine.test(normalized.slice(prev, optionStart))) break
          optionStart = prev
        }
        if (optionStart >= start + maxChars / 2) end = optionStart
      }
    }
    const chunk = normalized.slice(start, end)
    chunks.push(shared ? chunk : chunk.trimEnd())
    start = end - shared
  }
  return chunks.filter(chunk => chunk.trim())
}

export function parsePageRange(input: string, total: number) {
  if (!input.trim()) return Array.from({ length: total }, (_, i) => i + 1)
  const pages = new Set<number>()
  for (const part of input.split(/[,，、]/)) {
    const m = part.trim().match(/^(\d+)(?:\s*[-–—]\s*(\d+))?$/)
    if (!m) throw new Error('页码格式请使用 1-20 或 1,3-5。')
    const start = Number(m[1]), end = Number(m[2] ?? m[1])
    if (start < 1 || end > total || start > end) throw new Error('页码应在 1 至 ' + total + ' 之间，且起始页不大于结束页。')
    for (let i = start; i <= end; i++) pages.add(i)
  }
  return [...pages].sort((a, b) => a - b)
}

export function asDataUrl(blob: Blob, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    const abort = () => reader.abort()
    signal.addEventListener('abort', abort, { once: true })
    reader.onloadend = () => signal.removeEventListener('abort', abort)
    reader.onabort = () => reject(signal.reason)
    reader.onerror = () => reject(reader.error)
    reader.onload = () => resolve(String(reader.result))
    reader.readAsDataURL(blob)
  })
}

export async function openPdf(file: File, signal: AbortSignal) {
  const [pdf, data] = await Promise.all([
    import('./pdfRuntime'), file.arrayBuffer(),
  ])
  signal.throwIfAborted()
  const assets = new URL(import.meta.env.BASE_URL + 'pdfjs/', document.baseURI).href
  const loading = pdf.getDocument({
    data, cMapUrl: assets + 'cmaps/', cMapPacked: true, standardFontDataUrl: assets + 'standard_fonts/',
    wasmUrl: assets + 'wasm/', iccUrl: assets + 'iccs/',
  })
  const close = () => { void loading.destroy().catch(() => {}) }
  signal.addEventListener('abort', close, { once: true })
  try {
    const doc = await loading.promise
    return {
      total: doc.numPages, close,
      async text(n: number, cancel: AbortSignal) {
        cancel.throwIfAborted()
        const page = await doc.getPage(n)
        try {
          const { items } = await page.getTextContent()
          return items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('')
        } finally { page.cleanup() }
      },
      async jpeg(n: number, cancel: AbortSignal) {
        cancel.throwIfAborted()
        const page = await doc.getPage(n)
        const canvas = document.createElement('canvas')
        const viewport = page.getViewport({ scale: 1.5 })
        canvas.width = Math.ceil(viewport.width)
        canvas.height = Math.ceil(viewport.height)
        const rendering = page.render({ canvas, viewport })
        const abort = () => rendering.cancel()
        cancel.addEventListener('abort', abort, { once: true })
        try {
          cancel.throwIfAborted()
          await rendering.promise
          cancel.throwIfAborted()
          const url = canvas.toDataURL('image/jpeg', 0.9)
          if (!url.startsWith('data:image/jpeg')) throw new Error('无法渲染该页，请检查页面尺寸。')
          return url
        } finally {
          cancel.removeEventListener('abort', abort)
          canvas.width = canvas.height = 0
          page.cleanup()
        }
      },
    }
  } catch (error) {
    close()
    throw error
  } finally { signal.removeEventListener('abort', close) }
}
