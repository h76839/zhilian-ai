import type { QuestionType } from '../types/quiz'

export const typeOrder = ['single', 'multiple', 'judge', 'fill', 'short'] as const
export const questionTypes: Record<QuestionType, string> = {
  single: '单选题', multiple: '多选题', judge: '判断题', fill: '填空题', short: '简答题',
}
export const typeColors: Record<QuestionType, string> = {
  single: 'tone-single', multiple: 'tone-multiple', judge: 'tone-judge', fill: 'tone-fill', short: 'tone-short',
}
export type TypeFilter = QuestionType | 'all'
export type TypeCounts = Record<TypeFilter, number>
export const readType = (value: string | null): TypeFilter =>
  typeOrder.find(type => type === value) ?? 'all'
export const selfGraded = (type: QuestionType) => type === 'short' || type === 'fill'
export function countTypes(types: Iterable<QuestionType>): TypeCounts {
  const counts = { all: 0, single: 0, multiple: 0, judge: 0, fill: 0, short: 0 }
  for (const t of types) { counts[t]++; counts.all++ }
  return counts
}

export function blankCount(stem: string) {
  return stem.match(/[（(][\s_＿]*[)）]|[_＿]{2,}|\\underline\{\s*(?:\\quad\s*)*\}/g)?.length ?? 0
}
