import { joinAnswerRows, parseAnswerKeyDetails } from './answerMatcher'
import { normalizeDraft, type AnswerItem, type ImportResult } from './importParser'

type Line = { text: string; offset: number }
type Section = { start: number; end: number; result: ImportResult }
export type TextPart = { text: string; followsAnswerTable: boolean } | { result: ImportResult }

const declaration = /^[（(]?\s*(\d{1,4})\s*[-~～—–至]\s*(\d{1,4})\s*题\s*共用\s*(?:备选|各选|候选|选择)?(?:答案|选项)\s*[)）：:]?$/
const bTitle = /^B1?\s*型题/i
const optionStart = /^A[.．、:：]/
const answerTitle = /^(?:(?:参考|标准)?答案(?:[（(]仅供参考[）)])?|选择(?:题)?(?:答案)?|单选题答案)\s*[:：]?$/
// 仅在分组声明与 A 选项之间、或末题和下一组声明之间容忍孤立 OCR 字符。
const noise = /^[\u3400-\u9fff][，,]?$/

function readOptions(source: string) {
  const marks = [...source.matchAll(/([A-H])[.．、:：]/g)]
  if (!/^ABCDEF?$/.test(marks.map(m => m[1]).join('')) || marks[0].index !== 0) return
  const options = marks.map((m, i) => ({
    key: m[1], text: source.slice(m.index + m[0].length, marks[i + 1]?.index).trim().replace(/＼;$/, ''),
  }))
  return options.every(o => o.text) ? options : undefined
}

// 仅截取能完整核对范围、选项和连续子题的整组，其余排版保留原文交给模型。
function readPairing(lines: Line[], at: number): Section | undefined {
  const match = lines[at].text.match(declaration)
  if (!match) return
  const first = Number(match[1]), last = Number(match[2])
  if (first < 1 || last <= first || last - first > 50) return
  let start = at, i = at + 1
  if (noise.test(lines[i]?.text ?? '') && optionStart.test(lines[i + 1]?.text ?? '')) i++
  let optionText = ''
  if (optionStart.test(lines[i]?.text ?? '')) {
    while (/^[A-H][.．、:：]/.test(lines[i]?.text ?? '')) optionText += ' ' + lines[i++].text
  } else {
    // 部分扫描卷把下一组选项排在上一组末题之后、自己的范围声明之前。
    while (start > 0 && at - start < 6 && /^[A-H][.．、:：]/.test(lines[start - 1].text)) {
      optionText = lines[--start].text + ' ' + optionText
      if (optionStart.test(lines[start].text)) break
    }
  }
  const options = readOptions(optionText.trim())
  if (!options) return
  const questions = []
  for (let n = first; n <= last; n++) {
    const item = lines[i++]?.text.match(/^(\d{1,4})(?:[.．、，,)）:：\s]+|(?=[\u3400-\u9fff]))(.+)$/)
    if (!item || Number(item[1]) !== n || /【(?:答案|解析)】|答案[:：]|[A-E][.．、]\s*\S/.test(item[2])) return
    questions.push(normalizeDraft({ sourceNumber: item[1], type: 'single', stem: item[2] }))
  }
  if (noise.test(lines[i]?.text ?? '') && declaration.test(lines[i + 1]?.text ?? '')) i++
  const next = lines[i]?.text
  if (next && !declaration.test(next) && !answerTitle.test(next) && !/^(?:\d+[.、．]|[一二三四五六七八九十][、．.])/.test(next) &&
      !(optionStart.test(next) && lines.slice(i + 1, i + 7).some(line => declaration.test(line.text)))) return
  if (start && bTitle.test(lines[start - 1].text)) {
    if (/多选|多项/.test(lines[start - 1].text)) return
    start--
  }
  return { start, end: i, result: { questions, answerBlocks: [],
    sharedOptionGroups: [{ rangeStart: match[1], rangeEnd: match[2], options }] } }
}

// 将整张连续选择题答案表作为独立事件，避免跨片重复输出，或落到下一套同号题之后。
function readTable(lines: Line[], at: number): Section | undefined {
  if (!answerTitle.test(lines[at].text)) return
  let end = at + 1
  const rows: { start: number; explicit: boolean; count: number }[] = []
  while (end < lines.length) {
    const m = lines[end].text.match(/^(\d{1,4})(?:\s*[-~～—–−至]\s*(\d{1,4}))?\s*([A-H]{3,})$/)
    if (!m || (!m[2] && !/^[A-E]+$/.test(m[3]))) break
    if (rows.length && Number(m[1]) <= rows.at(-1)!.start) return
    rows.push({ start: Number(m[1]), explicit: !!m[2], count: m[3].length })
    end++
  }
  if (rows.length < 3 || /^(?:【解析】|解析[:：]|答案解析)/.test(lines[end]?.text ?? '')) return
  const { entries, issues } = parseAnswerKeyDetails(lines.slice(at + 1, end).map(l => l.text).join('\n'))
  const items = Object.entries(entries).map(([sourceNumber, entry]) => ({ sourceNumber, ...entry }))
  if (!items.length) return
  const step = rows[1].start - rows[0].start
  const suspectRows: NonNullable<ImportResult['suspectRows']> = []
  for (const [i, row] of rows.entries()) {
    const raw = lines[at + 1 + i].text
    const last = Number(raw.match(/[-~～—–−至]\s*(\d+)/)?.[1])
    if (row.explicit && last - row.start + 1 !== row.count) suspectRows.push({ start: row.start, end: last, raw })
  }
  if (rows.every((row, i) => !row.explicit && row.start === rows[0].start + step * i)) {
    for (const [i, row] of rows.entries()) {
      if (row.count !== step && (i < rows.length - 1 || row.count > step)) {
        suspectRows.push({ start: row.start, end: row.start + step - 1, raw: lines[at + 1 + i].text })
        issues.push('第 ' + row.start + ' 题起的原文「' + lines[at + 1 + i].text + '」有 ' + row.count + ' 个字母，通常每行 ' + step + ' 个。已按原序读取，请核对。')
      }
    }
  }
  return { start: at, end, result: { questions: [], answerBlocks: [{ targetType: 'choice', items }], sourceNotes: issues, suspectRows } }
}

// 简答题答案有时超过整片长度。仅在明确的答案区内、结束边界明确且编号连续时本地转录。
function readShortKeys(lines: Line[], at: number, afterTable: boolean): Section | undefined {
  const title = /^(?:参考)?答案[:：]?$/.test(lines[at].text)
  if ((!title && !afterTable) || lines[at + Number(title)]?.text !== '简答题') return
  const items: AnswerItem[] = []
  let end = at + Number(title) + 1
  for (; end < lines.length; end++) {
    const line = lines[end].text
    if (/^(?:选择(?:题)?(?:答案)?|单选题答案)$/.test(line) || /学年.{0,60}试卷/.test(line)) break
    if (/[?？]|^[一二三四五六七八九十][.．、]/.test(line) || end - at > 150) return
    // Word 偶尔把下一题的 “2(1）...” 连在上一题句号后。
    for (const segment of line.split(/(?<=。)(?=\d{1,2}[（(]1[)）])/)) {
      const match = segment.match(/^(\d{1,2})(?:[.．、\s]+|(?=[①（(\u3400-\u9fff]))(.*)$/)
      if (match) {
        if (Number(match[1]) !== items.length + 1) return
        items.push({ sourceNumber: match[1], answer: [match[2]] })
      } else {
        const last = items.at(-1)
        if (!last) return
        last.answer[0] = (last.answer[0] + '\n' + segment).trim()
      }
    }
  }
  if (items.length < 2 || items.some(item => !item.answer[0].trim())) return
  return { start: at, end, result: { questions: [], answerBlocks: [{ targetType: 'short', items }] } }
}

export function partitionExamText(raw: string): TextPart[] {
  const text = joinAnswerRows(raw)
  const lines = [...text.matchAll(/[^\r\n]+/g)].map(m => ({ offset: m.index, text: m[0].trim() })).filter(l => l.text)
  const parts: TextPart[] = []
  let cursor = 0, followsAnswerTable = false
  function flush(end: number) {
    const value = text.slice(lines[cursor]?.offset ?? text.length, lines[end]?.offset ?? text.length)
    if (value.trim()) parts.push({ text: value, followsAnswerTable })
  }
  for (let i = 0; i < lines.length; i++) {
    const section: Section | undefined = readPairing(lines, i) ?? readTable(lines, i) ??
      readShortKeys(lines, i, i === cursor && followsAnswerTable)
    if (!section || section.start < cursor) continue
    flush(section.start)
    const previous = parts.at(-1)
    const result: ImportResult = section.result
    // joinAnswerRows 保留了原始字符位置。核对时使用合并换行之前的原文。
    const original = raw.slice(lines[section.start].offset, lines[section.end]?.offset).trim()
    result.source = { label: result.questions.length ? '配伍题原文' : '答案表原文', text: original }
    // 连续 B1 组共享同一任务，保持原文出现顺序。
    if (previous && 'result' in previous && previous.result.sharedOptionGroups && result.sharedOptionGroups) {
      previous.result.questions.push(...result.questions)
      previous.result.sharedOptionGroups.push(...result.sharedOptionGroups)
      previous.result.source!.text += '\n\n' + original
    } else parts.push({ result })
    followsAnswerTable = result.answerBlocks[0]?.targetType === 'choice'
    cursor = section.end
    i = cursor - 1
  }
  if (!parts.length) return [{ text: raw, followsAnswerTable: false }]
  flush(lines.length)
  return parts
}
