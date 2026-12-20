import { db, wrongQuestions } from '../db/database'
import type { Question } from '../types/quiz'
import { loadSettings } from './settings'

export const questionTypes = { single: '单选题', multiple: '多选题', judge: '判断题', short: '简答题' }
export const modes = {
  sequential: '顺序练习', random: '随机刷题', recite: '背题模式', wrong: '错题重做', favorite: '收藏专练',
}
export type Mode = keyof typeof modes
export type Source = 'wrong' | 'favorite'

export function optionsFor(question: Question) {
  if (question.options?.length) return question.options
  if (question.type !== 'judge') return []
  return [{ key: 'A', text: '正确' }, { key: 'B', text: '错误' }]
}

export function answersMatch(selected: string[], expected: string[]) {
  return selected.length === expected.length && expected.every(key => selected.includes(key))
}

export function loadQuestionIds(mode: Mode, bankId?: number) {
  return db.transaction('r', db.questions, async () => {
    if (bankId !== undefined && (!Number.isSafeInteger(bankId) || bankId < 1)) return []
    const bank = bankId === undefined ? undefined :
      await db.questions.where('bankId').equals(bankId).primaryKeys()
    if (mode === 'wrong' || mode === 'favorite') {
      const query = mode === 'wrong' ? wrongQuestions() : db.questions.where('isFavorite').equals(1)
      const ids = await query.reverse().primaryKeys()
      if (!bank) return ids
      const allowed = new Set(bank)
      return ids.filter(id => allowed.has(id))
    }
    const ids = bank ?? []
    if (mode === 'random') {
      for (let i = ids.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[ids[i], ids[j]] = [ids[j], ids[i]]
      }
    }
    return ids
  })
}

// 一次判分对应一次事务，连续正确次数以数据库中的最新值为准。
export function recordAnswer(id: number, userAnswer: string[], isCorrect: boolean) {
  const threshold = loadSettings().removeWrongAfterCorrect
  return db.transaction('rw', db.questions, db.answerRecords, async () => {
    const question = await db.questions.get(id)
    if (!question) throw new Error('题目已被移除')
    const answeredAt = Date.now()
    const streak = isCorrect ? question.consecutiveCorrect + 1 : 0
    const removed = question.wrongCount > 0 && streak >= threshold
    await db.answerRecords.add({ bankId: question.bankId, questionId: id, userAnswer, isCorrect, answeredAt })
    await db.questions.update(id, {
      lastAnsweredAt: answeredAt,
      consecutiveCorrect: streak,
      wrongCount: isCorrect ? (removed ? 0 : question.wrongCount) : question.wrongCount + 1,
    })
    return removed ? streak : 0
  })
}

export function toggleFavorite(id: number) {
  return db.transaction('rw', db.questions, async () => {
    const question = await db.questions.get(id)
    if (!question) throw new Error('题目已被移除')
    await db.questions.update(id, { isFavorite: !question.isFavorite })
    return !question.isFavorite
  })
}

export function removeFromList(id: number, source: Source) {
  return db.questions.update(id, source === 'favorite'
    ? { isFavorite: false } : { wrongCount: 0, consecutiveCorrect: 0 })
}
