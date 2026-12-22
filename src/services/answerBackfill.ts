import {
  checkDraft, declaredGroupSize, normalizeAnswers,
  type AnswerBlock, type DraftQuestion, type ImportResult, type LeadingFragment, type SharedOptionGroup, type TargetType,
} from './importParser'
import { indexPapers } from './paperAudit'

type Event = DraftQuestion | AnswerBlock
export type TimelineEvent = Event & { docOrder: number }
export type ImportChunk = ImportResult & { chunkIndex: number; overlapChars?: number; overlapText?: string }

function inDocumentOrder({ questions, answerBlocks }: ImportResult): Event[] {
  const all = [...questions, ...answerBlocks]
  if (all.every(item => item.docOrder !== undefined)) {
    return all.sort((a, b) => a.docOrder! - b.docOrder!)
  }
  // 位置表示该答案区前面的题数。用 0 表示上一卷的答案出现在本片开头。
  const ordered: Event[] = []
  let cursor = 0, boundary = questions.length
  const ends = answerBlocks.map(b => b.afterQuestion)
  for (let i = ends.length - 1; i >= 0; i--) {
    boundary = ends[i] ?? boundary
    ends[i] = boundary
  }
  for (const [i, block] of answerBlocks.entries()) {
    const end = ends[i]!
    while (cursor < end) ordered.push(questions[cursor++])
    ordered.push(block)
  }
  return ordered.concat(questions.slice(cursor))
}

const compact = (s: string) => s.normalize('NFKC').replace(/\s+/g, '')
type Options = DraftQuestion['options']

function mergeOptions(first: Options, rest: Options) {
  const options = new Map<string, string>()
  for (const { key, text } of [...first, ...rest]) {
    const letter = key.trim().normalize('NFKC').toUpperCase()
    if (!options.get(letter)?.trim()) options.set(letter, text)
  }
  return Array.from(options, ([key, text]) => ({ key, text })).sort((a, b) => a.key.localeCompare(b.key, 'en'))
}

function appendContinuation(original: string, continuation?: string) {
  const extra = continuation?.trim()
  if (!extra || original.endsWith(extra)) return original
  if (!original || extra.startsWith(original)) return extra
  // 拼回重叠的句尾，避免重复追加模型带回的上下文。单字重复可能是原文的一部分。
  for (let n = Math.min(400, original.length, extra.length); n >= 3; n--) {
    if (original.endsWith(extra.slice(0, n))) return original + extra.slice(n)
  }
  const space = /[a-zA-Z]$/.test(original) && /^[a-zA-Z]/.test(extra) ? ' ' : ''
  return original + space + extra
}

function attach(q: DraftQuestion, fragment: LeadingFragment) {
  return checkDraft({
    ...q,
    stem: appendContinuation(q.stem, fragment.stemContinuation),
    options: fragment.options?.length ? mergeOptions(q.options, fragment.options) : q.options,
    officialExplanation: appendContinuation(q.officialExplanation, fragment.explanationContinuation),
  })
}

function mergeQuestion(first: DraftQuestion, next: DraftQuestion) {
  return checkDraft({
    ...first,
    groupId: first.groupId || next.groupId,
    groupLabel: first.groupLabel || next.groupLabel,
    stem: next.stem.trim().length > first.stem.trim().length ? next.stem : first.stem,
    options: mergeOptions(first.options, next.options),
    answer: first.answer.length ? first.answer : next.answer,
    answerSource: first.answer.length ? first.answerSource : next.answerSource,
    officialExplanation: first.officialExplanation.trim() || next.officialExplanation,
    tags: [...new Set([...first.tags, ...next.tags])],
    imageBlobs: [...new Set([...(first.imageBlobs ?? []), ...(next.imageBlobs ?? [])])],
  })
}

function continuedOptions(a: DraftQuestion, b: DraftQuestion) {
  if (!a.sourceNumber || a.sourceNumber !== b.sourceNumber || a.type !== b.type) return false
  if (!a.options.length || !b.options.length) return false
  const letters = new Set(a.options.map(o => o.key))
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
  return b.options.some(({ key }) => {
    const index = alphabet.indexOf(key)
    return index > 0 && letters.has(alphabet[index - 1]) && !letters.has(key)
  })
}

function similar(a: DraftQuestion, b: DraftQuestion) {
  if (!a.sourceNumber || a.sourceNumber !== b.sourceNumber || a.type !== b.type) return false
  const x = compact(a.stem), y = compact(b.stem)
  if (!x || !y) return continuedOptions(a, b)
  if (x === y) return true
  const length = Math.min(x.length, y.length)
  if ((x.includes(y) || y.includes(x)) && continuedOptions(a, b)) return true
  if (length < 8) return false
  if (x.includes(y) || y.includes(x)) return true
  // 长题干允许少量识别差异，短题干保守地要求完全相同。
  if (length < 20 || length < 0.85 * Math.max(x.length, y.length)) return false
  const pairs = new Map<string, number>()
  for (let i = 1; i < x.length; i++) {
    const pair = x.slice(i - 1, i + 1)
    pairs.set(pair, (pairs.get(pair) ?? 0) + 1)
  }
  let common = 0
  for (let i = 1; i < y.length; i++) {
    const pair = y.slice(i - 1, i + 1)
    const n = pairs.get(pair) ?? 0
    if (n) { common++; pairs.set(pair, n - 1) }
  }
  return 2 * common / (x.length + y.length - 2) >= 0.92
}

function sizeOf(q: DraftQuestion) {
  return Math.max(1, q.stem.length + q.options.reduce((sum, o) => sum + o.text.length + 2, 0))
}

function presentInOverlap(q: DraftQuestion, overlap: string) {
  const stem = compact(q.stem.replace(/^(?:第)?\d+(?:[.、．)题]|\s+)/, ''))
  if (!stem) return false
  if (overlap.includes(stem)) return true
  return stem.length >= 12 && (overlap.includes(stem.slice(0, 12)) || overlap.includes(stem.slice(-12)))
}

function optionsInOverlap(q: DraftQuestion, overlap: string) {
  const option = q.options.at(-1)
  if (!option?.text) return false
  const line = compact(option.text)
  return ['', '.', '、', ')', ':'].some(separator => overlap.includes(option.key + separator + line))
}

export function stitchCrossChunkFragments(chunks: ImportChunk[]) {
  const timeline: TimelineEvent[] = []
  const groupsByChunk = new Map<number, SharedOptionGroup[]>()
  const unattached: { chunkIndex: number; fragment: LeadingFragment }[] = []
  let duplicates = 0, stitchedCount = 0
  let lastQuestion = -1, lastChunk = -2
  for (const chunk of [...chunks].sort((a, b) => a.chunkIndex - b.chunkIndex)) {
    const { chunkIndex, overlapChars = 400, leadingFragment } = chunk
    if (chunk.sharedOptionGroups?.length) {
      groupsByChunk.set(chunkIndex, chunk.sharedOptionGroups.map(group => ({ ...group })))
    }
    // 只接到紧邻前片的最后一道题，不跨过空页、失败分片或未选择的 PDF 页。
    const previousLast = lastChunk === chunkIndex - 1 ? lastQuestion : -1
    if (leadingFragment) {
      const prev = timeline[previousLast]
      const previousGroup = groupsByChunk.get(chunkIndex - 1)?.at(-1)
      // 上一页只有 B1 选项 A/B，下一页以 C/D/E 开头时，先补齐整组再复制给子题。
      if (!prev && previousGroup && leadingFragment.options?.length &&
          !leadingFragment.stemContinuation && !leadingFragment.explanationContinuation) {
        previousGroup.options = mergeOptions(previousGroup.options, leadingFragment.options)
        stitchedCount++
      } else if (prev && !('items' in prev)) {
        timeline[previousLast] = { ...attach(prev, leadingFragment), docOrder: prev.docOrder }
        stitchedCount++
      } else unattached.push({ chunkIndex, fragment: leadingFragment })
    }
    lastChunk = chunkIndex
    lastQuestion = -1
    const overlap = chunk.overlapText === undefined ? undefined : compact(chunk.overlapText)
    // 仅比较上一片尾部与这一片开头。答案区、明确新卷或分片缺口都会终止查找。
    let prefix = overlapChars
    const previous: number[] = []
    let tail = overlapChars
    for (let i = timeline.length - 1; i >= 0 && tail > 0; i--) {
      const q = timeline[i]
      if ('items' in q || q.chunkIndex !== chunkIndex - 1) break
      previous.push(i)
      tail -= sizeOf(q)
      if (q.startsPaper) break
    }
    for (const item of inDocumentOrder(chunk)) {
      // 视觉页没有文字重叠区。仅在页尾/页首同号同型且选项明确接续时融合。
      if (overlapChars === 0 && previousLast === timeline.length - 1 && previousLast >= 0 &&
        !('items' in item) && !item.startsPaper && lastQuestion < 0) {
        const q = timeline[previousLast]
        if (!('items' in q) && continuedOptions(q, item) && similar(q, item)) {
          timeline[previousLast] = { ...mergeQuestion(q, item), docOrder: q.docOrder }
          lastQuestion = previousLast
          duplicates++
          continue
        }
      }
      if ('items' in item || item.startsPaper) prefix = 0
      if (prefix > 0 && !('items' in item)) {
        prefix -= sizeOf(item)
        const match = previous.findIndex(i => {
          const q = timeline[i]
          if ('items' in q || !similar(q, item)) return false
          return overlap === undefined || presentInOverlap(q, overlap) || presentInOverlap(item, overlap) ||
            (i === previousLast && continuedOptions(q, item) && optionsInOverlap(q, overlap))
        })
        if (match >= 0) {
          const [i] = previous.splice(match, 1)
          const old = timeline[i] as DraftQuestion
          timeline[i] = { ...mergeQuestion(old, item), docOrder: i }
          lastQuestion = i
          duplicates++
          continue
        }
      }
      if (!('items' in item)) lastQuestion = timeline.length
      timeline.push({ ...item, chunkIndex, docOrder: timeline.length })
    }
  }
  return { timeline, duplicates, stitchedCount, unattached, groupsByChunk }
}

export const buildTimeline = stitchCrossChunkFragments

type PositionedGroup = SharedOptionGroup & { chunkIndex: number; docOrder: number }
const isChoice = (q: DraftQuestion) => q.type === 'single' || q.type === 'multiple'

// 输入为缝合后的草稿，所有更新只写入本次预览。相同卷号和题号再次追加时也要生成独立 ID。
export function bindSharedOptionGroups(chunkResults: ImportChunk[]) {
  const byChunk = new Map<number, DraftQuestion[]>()
  const groups: PositionedGroup[] = []
  let docOrder = 0
  for (const { chunkIndex, questions, sharedOptionGroups } of [...chunkResults].sort((a,b) => a.chunkIndex - b.chunkIndex)) {
    byChunk.set(chunkIndex, questions)
    for (const group of sharedOptionGroups ?? []) {
      groups.push({ ...group, chunkIndex, docOrder: docOrder + (group.afterQuestion ?? 0) })
    }
    docOrder += questions.length + 1
  }
  const unresolved: PositionedGroup[] = []
  let boundCount = 0
  for (const group of groups.sort((a,b) => a.docOrder - b.docOrder)) {
    const { chunkIndex, rangeStart, rangeEnd } = group
    const current = byChunk.get(chunkIndex) ?? []
    const next = byChunk.get(chunkIndex + 1) ?? []
    const numbered = !!rangeStart && !!rangeEnd
    const size = numbered ? Number(rangeEnd) - Number(rangeStart) + 1 : declaredGroupSize(group.label)
    const members: DraftQuestion[] = []
    const seen = new Set<number>()
    // 没有可见范围时只能依据“以下 N 题”和声明位置，不能编造子题号。
    for (const [page, list] of [current, next].entries()) {
      let boundary = false
      for (let i = page ? 0 : group.afterQuestion ?? 0; i < list.length; i++) {
        const q = list[i]
        if (q.startsPaper && (page > 0 || members.length)) { boundary = true; break }
        if (!isChoice(q) || q.groupId) continue
        const n = Number(q.sourceNumber)
        if (numbered && (!Number.isSafeInteger(n) || n < Number(rangeStart) || n > Number(rangeEnd))) continue
        if (Number.isFinite(n) && seen.has(n)) { boundary = true; break }
        seen.add(n)
        members.push(q)
        if (members.length === size) break
      }
      if (boundary || members.length === size) break
    }
    if (!members.length) { unresolved.push(group); continue }
    // 旧协议可能只在某个子题保留了完整选项。选择无空项、无重号的最完整副本，
    // 不能让模型生成的残缺或重复选项覆盖本来可用的子题。
    const usable = (options: Options) => options.every(o => o.key.trim() && o.text.trim()) &&
      new Set(options.map(o => o.key)).size === options.length
    const shared = [group.options, ...members.map(q => q.options)]
      .filter(opts => opts.length && usable(opts)).sort((a, b) => b.length - a.length)[0] ?? group.options
    if (members.length < size || shared.length < 2 || !usable(shared)) unresolved.push(group)
    const suffix = crypto.getRandomValues(new Uint32Array(3)).join('_')
    const groupId = 'b1_chunk' + chunkIndex + '_' + rangeStart + '_' + rangeEnd + '_' + suffix
    const label = group.label || rangeStart + '~' + rangeEnd + ' 题共用备选答案'
    const groupLabel = /^B1\s*型/i.test(label) ? label : 'B1型 · ' + label
    for (const q of members) {
      if ((!q.options.length || usable(shared)) &&
          (shared.length > q.options.length || (!usable(q.options) && shared.length >= 2))) {
        q.options = shared.map(o => ({ ...o }))
      }
      q.groupId = groupId
      q.groupLabel = groupLabel
      q.warnings = checkDraft(q).warnings
      boundCount++
    }
  }
  return { boundCount, unresolved }
}

export function syncGroupOptions(drafts: DraftQuestion[], source: DraftQuestion) {
  if (!source.groupId || !isChoice(source)) return drafts
  return drafts.map(q => q.groupId === source.groupId && q.tempId !== source.tempId && isChoice(q)
    ? checkDraft({ ...q, options: source.options.map(o => ({ ...o })) }) : q)
}

// 各题号按题型分栈。只维护未回答题，每个块只需比较兼容栈顶的位置。
const compatible: Record<TargetType, DraftQuestion['type'][]> = {
  single: ['single'], multiple: ['multiple'], judge: ['judge'], fill: ['fill'], short: ['short'],
  choice: ['single', 'multiple'], any: ['single', 'multiple', 'judge', 'fill', 'short'],
}

export function autoBackfillAnswers(timeline: TimelineEvent[]) {
  type Pending = DraftQuestion & { docOrder: number }
  const pending = new Map<string, Map<DraftQuestion['type'], Pending[]>>()
  let matchedCount = 0, unmatchedAnswerCount = 0, remainingNoAnswerCount = 0
  // 同位置时答案排在问题之前，确保只会匹配 docOrder 严格更小的题。
  const ordered = [...timeline].sort((a, b) => a.docOrder - b.docOrder || Number('items' in b) - Number('items' in a))
  for (const event of ordered) {
    if (!('items' in event)) {
      if (event.startsPaper) pending.clear()
      if (event.answer.length) continue
      remainingNoAnswerCount++
      if (!event.sourceNumber) continue
      const bucket = pending.get(event.sourceNumber) ?? new Map<DraftQuestion['type'], Pending[]>()
      const stack = bucket.get(event.type) ?? []
      stack.push(event)
      bucket.set(event.type, stack)
      pending.set(event.sourceNumber, bucket)
      continue
    }
    for (const item of event.items) {
      const bucket = pending.get(item.sourceNumber)
      let nearest: Pending | undefined
      for (const type of compatible[event.targetType]) {
        const candidate = bucket?.get(type)?.at(-1)
        if (candidate && (!nearest || candidate.docOrder > nearest.docOrder)) nearest = candidate
      }
      // 旧协议把填空也归入 short，仅在没有同号简答时兼容。
      if (!nearest && event.targetType === 'short') nearest = bucket?.get('fill')?.at(-1)
      const answer = nearest ? normalizeAnswers(nearest.type, item.answer) : []
      if (!nearest || !answer.length) { unmatchedAnswerCount++; continue }
      bucket!.get(nearest.type)!.pop()
      nearest.answer = answer
      if (item.explanation?.trim()) nearest.officialExplanation = item.explanation.trim()
      nearest.autoMatchedAnswer = true
      nearest.answerSource = 'auto_matched'
      nearest.warnings = checkDraft(nearest).warnings
      matchedCount++
      remainingNoAnswerCount--
    }
  }
  return { matchedCount, unmatchedAnswerCount, remainingNoAnswerCount }
}

export function assembleImport(chunks: ImportChunk[]) {
  const { timeline, duplicates, stitchedCount, unattached, groupsByChunk } = stitchCrossChunkFragments(chunks)
  const audit = indexPapers(timeline, chunks)
  const questions = timeline.filter((item): item is DraftQuestion & { docOrder: number } => !('items' in item))
  const byChunk = new Map<number, DraftQuestion[]>()
  for (const q of questions) {
    const list = byChunk.get(q.chunkIndex!) ?? []
    list.push(q)
    byChunk.set(q.chunkIndex!, list)
  }
  const binding = bindSharedOptionGroups(chunks.map(chunk =>
    ({ ...chunk, sharedOptionGroups: groupsByChunk.get(chunk.chunkIndex), questions: byChunk.get(chunk.chunkIndex) ?? [] })))
  const stats = autoBackfillAnswers(timeline)
  const sourceNotes = chunks.flatMap(c => (c.sourceNotes ?? []).map(note => '分片 ' + (c.chunkIndex + 1) + ' · ' + note))
  return { questions, duplicates, stitchedCount, unattached, sourceNotes, ...audit, ...binding, blockCount: timeline.length - questions.length, ...stats }
}

export type ImportPreview = ReturnType<typeof assembleImport>
