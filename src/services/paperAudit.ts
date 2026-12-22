import { selfGraded } from './questionTypes'
import type { ImportChunk, TimelineEvent } from './answerBackfill'
import { joinAnswerRows, parseAnswerKeyText } from './answerMatcher'
import { checkDraft, normalizeAnswers, normalizeDraft, type AnswerBlock, type DraftQuestion, type ImportResult } from './importParser'

type Draft = DraftQuestion
type Kind = Draft['type']
export type SourcePart = NonNullable<ImportResult['source']> & { index: number }
export type SuspectRow = NonNullable<ImportResult['suspectRows']>[number] & { index: number }
export interface Paper {
  index: number
  title: string
  blocks: AnswerBlock[]
  rows: SuspectRow[]
  chunks: number[]
}

const label = (index: number, title = '') => '试卷 ' + (index + 1) + (title ? ' · ' + title : '')

// 卷号只在草稿中使用。保留原始答案块，修改答案后仍能对照导入时的记录。
export function indexPapers(timeline: TimelineEvent[], chunks: ImportChunk[]) {
  const sources: SourcePart[] = []
  const byIndex = new Map(chunks.map(c => [c.chunkIndex, c]))
  for (const c of [...chunks].sort((a,b) => a.chunkIndex - b.chunkIndex)) {
    if (c.source) sources.push({ ...c.source, index: c.chunkIndex })
  }
  const papers: Paper[] = []
  let paper: Paper | undefined
  let afterKeys = false
  const seen = new Set<string>()
  for (const item of timeline) {
    const index = item.chunkIndex!
    const chunk = byIndex.get(index)!
    const q = 'items' in item ? undefined : item
    const key = q?.type + '/' + Number(q?.sourceNumber)
    const heading = q && q.tempId === chunk.questions[0]?.tempId && !chunk.overlapText
      ? chunk.source?.text?.trim().split('\n').slice(0, 5).find(s => /^.{0,70}(?:试卷|考试卷|模拟卷|真题卷)[A-Za-z甲乙丙丁一二三四五（）() \d]*$/.test(s.trim()))?.trim()
      : undefined
    // 只有在卷末答案之后再次出现同型同号，才推断重启；题型换号、普通缺题均不切卷。
    const restart = q && afterKeys && q.sourceNumber && seen.has(key)
    if (!paper || (q && seen.size && (q.startsPaper || heading || restart))) {
      const title = q?.paperTitle || heading
      paper = { index: papers.length, title: label(papers.length, title), blocks: [], rows: [], chunks: [] }
      papers.push(paper)
      seen.clear()
      if (q && papers.length > 1) q.startsPaper = true
    }
    if (paper.chunks.at(-1) !== index) {
      paper.chunks.push(index)
      for (const row of chunk.suspectRows ?? []) paper.rows.push({ ...row, index })
    }
    if ('items' in item) {
      paper.blocks.push(item)
      afterKeys = true
    } else {
      item.paperIndex = paper.index
      seen.add(key)
      afterKeys = false
    }
  }
  return { papers, sources }
}

export interface AuditRow {
  number?: number
  type: Kind
  questions: Draft[]
  refs: { answer: string[]; index: number }[]
  suspect?: SuspectRow
  shift?: { start: number; end: number; distance: number }
  issues: string[]
  sourceIndex?: number
}

const sameAnswers = (a: string[], b: string[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort())
const isChoice = (kind: Kind) => kind === 'single' || kind === 'multiple'

// 连续三道以上的草稿答案与相邻题参考答案相同，才提示检查位移。重复答案不作为证据。
function detectShift(bucket: Map<number, AuditRow>) {
  for (const distance of [-1, 1]) {
    let run: AuditRow[] = []
    function finish() {
      if (run.length >= 3) {
        const shift = { start: run[0].number!, end: run.at(-1)!.number!, distance }
        for (const row of run) {
          row.shift = shift
          row.issues.unshift('疑似答案错位')
        }
      }
      run = []
    }
    for (const n of [...bucket.keys()].sort((a,b) => a - b)) {
      const row = bucket.get(n)!
      const other = bucket.get(n + distance)
      if (run.length && run.at(-1)!.number !== n - 1) finish()
      if (row.questions.length === 1 && row.questions[0].answer.length && row.refs.length === 1 &&
          !row.shift && other?.refs.length === 1 && other.questions.length === 1 &&
          !sameAnswers(row.questions[0].answer, row.refs[0].answer) &&
          sameAnswers(row.questions[0].answer, other.refs[0].answer)) run.push(row)
      else finish()
    }
    finish()
  }
}

// 找到整行答案后再高亮，避免搜索单个字母时定位到另一题。
export function answerFocus(text: string, row: AuditRow) {
  const number = row.number
  const answer = row.refs[0]?.answer ?? []
  if (selfGraded(row.type)) return answer[0]?.slice(0, 24) ?? ''
  if (!number) return ''
  const joined = joinAnswerRows(text)
  if (row.suspect) {
    const pos = joined.indexOf(row.suspect.raw)
    if (pos >= 0) return text.slice(pos, pos + row.suspect.raw.length)
  }
  if (/^\s*[\[{]/.test(text)) {
    for (const item of text.matchAll(/\{[^{}]{1,500}\}/g)) {
      if (!item[0].includes('"sourceNumber"') || item[0].includes('"stem"')) continue
      try {
        const raw = JSON.parse(item[0])
        if (Number(raw.sourceNumber) === number && sameAnswers(normalizeAnswers(row.type,raw.answer),answer)) return item[0]
      } catch { /* 容错 JSON 仍可手动搜索。 */ }
    }
  }
  for (const line of joined.matchAll(/[^\r\n]+/g)) {
    if (!/^\s*\d/.test(line[0]) || line[0].length > 1000) continue
    const key = parseAnswerKeyText(line[0])[number]
    if (key && sameAnswers(normalizeAnswers(row.type,key),answer)) return text.slice(line.index,line.index + line[0].length)
  }
  return ''
}

export function auditPaper(paper: Paper, drafts: Draft[]) {
  const rows: AuditRow[] = []
  const buckets = new Map<Kind, Map<number, AuditRow>>()
  const typesAt = new Map<number, Set<Kind>>()
  const get = (type: Kind, number: number): AuditRow => {
    const bucket = buckets.get(type) ?? new Map<number, AuditRow>()
    buckets.set(type, bucket)
    const found = bucket.get(number)
    if (found) return found
    const row: AuditRow = { type, number, questions: [], refs: [], issues: [] }
    bucket.set(number, row)
    return row
  }
  for (const q of drafts) {
    if (q.paperIndex !== paper.index) continue
    const n = Number(q.sourceNumber)
    if (!Number.isSafeInteger(n) || n < 1) {
      rows.push({ type: q.type, questions: [q], sourceIndex: q.chunkIndex, refs: [], issues: ['缺原题号', ...q.warnings] })
      continue
    }
    const row = get(q.type, n)
    row.questions.push(q)
    row.sourceIndex = q.chunkIndex
    const kinds = typesAt.get(n) ?? new Set<Kind>()
    typesAt.set(n, kinds.add(q.type))
  }
  for (const block of paper.blocks) {
    for (const item of block.items) {
      const n = Number(item.sourceNumber)
      if (!Number.isSafeInteger(n) || n < 1) continue
      const target = block.targetType
      let kind: Kind
      if (target === 'choice' || target === 'any') {
        const fits = [...(typesAt.get(n) ?? [])].filter(t => target === 'any' || isChoice(t))
        const available = [...buckets.keys()].filter(t => target === 'any' || isChoice(t))
        kind = fits.at(-1) ?? (available.length === 1 ? available[0] : 'single')
        if (fits.length > 1) for (const t of fits) get(t, n).issues.push('答案题型不明确')
      } else if (target === 'short' && !typesAt.get(n)?.has('short') && typesAt.get(n)?.has('fill')) kind = 'fill'
      else kind = target
      get(kind, n).refs.push({ answer: normalizeAnswers(kind, item.answer), index: block.chunkIndex! })
    }
  }
  for (const [kind, bucket] of buckets) {
    const numbers = [...bucket.keys()].sort((a,b) => a - b)
    let prior: AuditRow | undefined
    for (const n of numbers) {
      const row = bucket.get(n)!
      if (prior && n - prior.number! > 1) {
        // 不从第 1 题强行外推。异常大号只标断点，避免展开数万条空记录。
        if (n - prior.number! > 101) row.issues.push('题号跳跃')
        else for (let k = prior.number! + 1; k < n; k++) {
          if (typesAt.has(k)) continue
          const gap = get(kind, k)
          gap.sourceIndex = prior.sourceIndex ?? row.sourceIndex
        }
      }
      prior = row
    }
    if (!selfGraded(kind)) detectShift(bucket)
    let lastChunk: number | undefined
    const suspects = new Map<number, SuspectRow>()
    if (isChoice(kind)) for (const range of paper.rows) {
      for (let i = range.start; i <= Math.min(range.start + 100, range.end); i++) suspects.set(i, range)
    }
    for (const row of [...bucket.values()].sort((a,b) => a.number! - b.number!)) {
      const [q] = row.questions
      if (!q) row.issues.push(row.refs.length ? '有答案无题目' : '疑似缺题')
      if (row.questions.length > 1) row.issues.push('题号重复')
      if (row.refs.length > 1) row.issues.push('多条参考答案')
      if (q && row.refs.length === 1 && q.answer.length && !(kind === 'fill'
        ? JSON.stringify(q.answer) === JSON.stringify(row.refs[0].answer)
        : sameAnswers(q.answer, row.refs[0].answer))) {
        row.issues.push('与原答案不同')
      }
      row.suspect = suspects.get(row.number!)
      if (row.suspect) row.issues.push('答案行长度异常')
      row.issues = [...new Set([...row.issues, ...row.questions.flatMap(d => d.warnings)])]
      row.sourceIndex ??= lastChunk
      lastChunk = row.sourceIndex
      rows.push(row)
    }
  }
  return rows
}

export function insertMissing(drafts: Draft[], paper: Paper, row: AuditRow) {
  if (!row.number || row.questions.length) throw new Error('请先核对原题号。')
  const same = (q: Draft) => q.paperIndex === paper.index && q.type === row.type
  let index = drafts.findIndex(q => same(q) && Number(q.sourceNumber) > row.number!)
  if (index === -1) {
    for (let i = drafts.length - 1; i >= 0; i--) if (same(drafts[i])) { index = i + 1; break }
  }
  if (index === -1) index = drafts.findIndex(q => q.paperIndex! > paper.index)
  if (index === -1) index = drafts.length
  const draft = normalizeDraft({ type: row.type, sourceNumber: row.number, stem: '',
    answer: row.refs.length === 1 && !row.suspect ? row.refs[0].answer : [] })
  draft.paperIndex = paper.index
  if (draft.answer.length) draft.answerSource = 'auto_matched'
  draft.chunkIndex = row.sourceIndex ?? paper.chunks[0]
  const neighbor = [drafts[index - 1], drafts[index]].find(q => {
    if (!q || !same(q) || !q.groupId) return false
    const range = q.groupLabel?.match(/(\d+)\s*[-~～—至]\s*(\d+)/)
    return range && Number(range[1]) <= row.number! && row.number! <= Number(range[2])
  })
  if (neighbor) {
    draft.groupId = neighbor.groupId
    draft.groupLabel = neighbor.groupLabel
    draft.options = neighbor.options.map(o => ({ ...o }))
  }
  const next = [...drafts]
  next.splice(index, 0, checkDraft(draft))
  return { next, id: draft.tempId }
}

// 以原题号槽位对齐。缺题、重号和无效答案都会阻止整笔应用，避免压缩空位后继续串题。
export function planAlignment(rows: AuditRow[], type: Kind, from: number, to: number, raw?: string) {
  const empty = { changes: [] as Draft[], sequence: '', error: '' }
  if (selfGraded(type) || !Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 1 || to < from || to - from >= 200) {
    return { ...empty, error: '请选择连续的客观题范围，每次最多 200 题。' }
  }
  const byNumber = new Map(rows.filter(r => r.type === type).map(r => [r.number, r]))
  const selected: Draft[] = []
  for (let i = from; i <= to; i++) {
    const row = byNumber.get(i)
    if (row?.questions.length !== 1) return { ...empty, error: '第 ' + i + ' 题缺失或重号，请先核对或缩小范围。' }
    selected.push(row.questions[0])
  }
  const initial = selected.map(q => q.answer.join('') || '-').join(' ')
  const cleaned = (raw ?? initial).normalize('NFKC').trim().toUpperCase()
  const values = type !== 'multiple' && /^[A-Z对错√×-]+$/.test(cleaned) && !/^(TRUE|FALSE)$/.test(cleaned)
    ? [...cleaned] : cleaned.split(/[\s,;；]+/).filter(Boolean)
  if (values.length !== selected.length) return { ...empty, sequence: initial, error: '范围内共 ' + selected.length + ' 题，当前输入 ' + values.length + ' 组。空答案请用 - 占位。' }
  const changes: Draft[] = []
  for (const [i, q] of selected.entries()) {
    const answer = values[i] === '-' ? [] : normalizeAnswers(type, values[i])
    const next = checkDraft({ ...q, answer, answerSource: 'original', autoMatchedAnswer: false })
    if (values[i] !== '-' && (!answer.length || next.warnings.some(w => w.includes('答案')))) {
      return { ...empty, sequence: initial, error: '第 ' + q.sourceNumber + ' 题答案无效，请核对选项和题型。' }
    }
    if (!sameAnswers(answer, q.answer)) changes.push(next)
  }
  return { changes, sequence: initial, error: '' }
}
