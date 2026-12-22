import { z } from 'zod'
import type { Mode } from './practice'
import { typeOrder, type TypeFilter } from './questionTypes'

const prefix = 'ai_quiz_progress:'
const entry = z.object({
  answer: z.array(z.string()), revealed: z.boolean().optional(), correct: z.boolean().optional(),
})
const id = z.number().int().positive()
const schema = z.object({
  bankId: id.optional(), mode: z.enum(['sequential', 'random', 'recite', 'wrong', 'favorite']),
  type: z.enum(['all', ...typeOrder]), wrongOnly: z.boolean(),
  lastQuestionId: id, questionOrderIds: z.array(id),
  sessionResults: z.record(z.string(), entry), updatedAt: z.number(),
})
export type Attempt = z.infer<typeof entry>
export type PracticeProgress = z.infer<typeof schema>
export type PracticeScope = { bankId?: number; mode: Mode; type: TypeFilter; wrongOnly: boolean }

function keyOf(scope: PracticeScope) {
  return prefix + [scope.bankId ?? 'all', scope.mode, scope.type, Number(scope.wrongOnly)].join(':')
}

function read(key: string) {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return
    const saved = schema.parse(JSON.parse(raw))
    if (keyOf(saved) === key) return saved
  } catch { /* 单条记录损坏时仍可开始练习。 */ }
}

export function saveProgress(progress: PracticeProgress) {
  try {
    localStorage.setItem(keyOf(progress), JSON.stringify(progress))
    return true
  } catch { return false }
}

export function resetProgress(scope: PracticeScope) {
  try { localStorage.removeItem(keyOf(scope)) } catch { /* 存储被禁用时仍可在内存中重练。 */ }
}

function keysFor(bankId?: number) {
  const start = bankId === undefined ? prefix : prefix + bankId + ':'
  try { return Object.keys(localStorage).filter(key => key.startsWith(start)) }
  catch { return [] }
}

export function clearProgress(bankId?: number) {
  for (const key of keysFor(bankId)) {
    try { localStorage.removeItem(key) } catch { return }
  }
}

// 以当前有效 ID 为准。保留随机轮次的相对顺序，新加入的题排在原序列末尾。
function reconcile(saved: PracticeProgress, available: number[]) {
  const remaining = new Set(available)
  const retained = saved.questionOrderIds.filter(id => remaining.delete(id))
  if (!retained.length) return
  const ids = ['random', 'wrong', 'favorite'].includes(saved.mode) ? retained.concat([...remaining]) : available
  const results: Record<number, Attempt> = {}
  for (const id of retained) {
    const result = saved.sessionResults[id]
    if (result) results[id] = result
  }
  let index = ids.indexOf(saved.lastQuestionId)
  if (index < 0) index = Math.max(0, ids.findIndex(id => results[id]?.correct === undefined))
  const complete = saved.mode === 'recite'
    ? ids.every(id => results[id]?.revealed)
    : ids.every(id => results[id]?.correct !== undefined)
  return { ids, results, index, complete }
}

export function restoreProgress(scope: PracticeScope, available: number[]) {
  const saved = read(keyOf(scope))
  if (!saved) return
  const session = reconcile(saved, available)
  // 错题和收藏练完后再次进入即为新一轮，允许连续复习同一道题。
  if (session?.complete && (scope.mode === 'wrong' || scope.mode === 'favorite' || scope.wrongOnly)) return
  return session
}

export function latestProgress(bankId: number, ids: number[], types: Map<number, string>,
  wrong: Set<number>, favorites: Set<number>) {
  const saved = keysFor(bankId).map(read).filter((s): s is PracticeProgress => !!s)
    .sort((a, b) => b.updatedAt - a.updatedAt)
  for (const s of saved) {
    const review = s.mode === 'wrong' || s.mode === 'favorite'
    const eligible = ids.filter(id => (s.type === 'all' || types.get(id) === s.type) &&
      (!(s.wrongOnly || s.mode === 'wrong') || wrong.has(id)) &&
      (s.mode !== 'favorite' || favorites.has(id)))
    const session = reconcile(s, eligible)
    if (!session || session.complete) continue
    const params = new URLSearchParams(review ? { bankId: String(bankId) } : { mode: s.mode })
    if (s.mode === 'favorite') params.set('source', 'favorite')
    if (s.type !== 'all') params.set('type', s.type)
    if (s.wrongOnly) params.set('wrongOnly', '1')
    return {
      url: '/practice/' + (review ? 'wrong' : bankId) + '?' + params,
      position: session.index + 1, total: session.ids.length, mode: s.mode, type: s.type, wrongOnly: s.wrongOnly,
    }
  }
}
