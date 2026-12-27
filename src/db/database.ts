import { clearProgress, latestProgress } from '../services/practiceProgress'
import { countTypes, typeOrder, selfGraded } from '../services/questionTypes'
import type { DraftQuestion } from '../services/importParser'
import { isSample, sampleDescription, sampleName, sampleQuestions } from './sample'
import Dexie, { type Table } from 'dexie'
import type { AIChat, AnswerRecord, Bank, Question, QuestionAnnotation, QuizImage } from '../types/quiz'

class QuizDatabase extends Dexie {
  banks!: Table<Bank, number>
  questions!: Table<Question, number>
  images!: Table<QuizImage, number>
  answerRecords!: Table<AnswerRecord, number>
  annotations!: Table<QuestionAnnotation, number>
  aiChats!: Table<AIChat, number>

  constructor() {
    super('AIQuizDB')
    const questionIndexes = '++id, bankId, type, isFavorite, wrongCount, lastAnsweredAt'
    this.version(1).stores({
      banks: '++id, name, createdAt, updatedAt',
      questions: questionIndexes,
      images: '++id, bankId, createdAt',
      answerRecords: '++id, bankId, questionId, answeredAt',
      aiChats: '++id, &questionId, updatedAt',
    })
    // 只增加同题库内的分组索引，旧记录没有 groupId 时不会进入该索引。
    this.version(2).stores({ questions: questionIndexes + ', [bankId+groupId]' })

    this.version(3).stores({ annotations: '++id, &questionId, updatedAt' })

    // IndexedDB 不接受布尔索引键。仅在持久化时编码，业务层仍使用 boolean。
    this.use({
      stack: 'dbcore',
      name: 'FavoriteIndex',
      create: (core) => ({
        ...core,
        table(name) {
          const table = core.table(name)
          if (name !== 'questions') return table
          return {
            ...table,
            mutate(request) {
              if (request.type !== 'add' && request.type !== 'put') return table.mutate(request)
              return table.mutate({
                ...request,
                values: request.values.map((q: Question) => ({ ...q, isFavorite: Number(q.isFavorite) })),
              })
            },
          }
        },
      }),
    })
    this.questions.hook('reading', q => q && ({ ...q, answerSource: q.answerSource ?? 'original', isFavorite: Boolean(q.isFavorite) }))
  }
}

export const db = new QuizDatabase()

export function seedSampleBank(action: 'initial' | 'create' | 'reset' = 'initial') {
  return db.transaction('rw', db.tables, async () => {
    if (action === 'initial' && await db.banks.count()) return false
    const existing = (await db.banks.where('name').equals(sampleName).toArray()).find(isSample)
    if (existing && action !== 'reset') return false
    const now = Date.now()
    const bankId = existing?.id ?? await db.banks.add({
      name: sampleName, description: sampleDescription, createdAt: now, updatedAt: now,
    })
    if (existing) {
      await clearBankData(bankId)
      await db.banks.update(bankId, { updatedAt: now })
    }
    await db.questions.bulkAdd(sampleQuestions(bankId, now))
    return true
  })
}

export const wrongQuestions = () => db.questions.where('wrongCount').above(0)

// 利用现有 type 索引按主键统计，首页和答题卡无需加载所有题干和解析。
export async function questionTypeIndex() {
  const types = new Map<number, Question['type']>()
  await Promise.all(typeOrder.map(async type => {
    const ids = await db.questions.where('type').equals(type).primaryKeys()
    for (const id of ids) types.set(id, type)
  }))
  return types
}

export function getBankSummaries() {
  return db.transaction('r', db.banks, db.questions, async () => {
    const banks = await db.banks.orderBy('createdAt').reverse().toArray()
    // 只读取主键，无需加载题干、解析或图片。
    const types = await questionTypeIndex()
    const favorites = new Set(await db.questions.where('isFavorite').equals(1).primaryKeys())
    const wrong = new Set(await wrongQuestions().primaryKeys())
    const done = new Set(await db.questions.orderBy('lastAnsweredAt').primaryKeys())
    return Promise.all(banks.map(async bank => {
      const ids = await db.questions.where('bankId').equals(bank.id!).primaryKeys()
      return {
        ...bank, id: bank.id!, total: ids.length,
        counts: countTypes(ids.map(id => types.get(id)!)),
        resume: latestProgress(bank.id!, ids, types, wrong, favorites),
        done: ids.filter(id => done.has(id)).length,
        wrong: ids.reduce((count, id) => count + Number(wrong.has(id)), 0),
      }
    }))
  })
}

async function clearBankData(bankId: number) {
  Dexie.currentTransaction?.on('complete', () => clearProgress(bankId))
  const ids = await db.questions.where('bankId').equals(bankId).primaryKeys()
  await db.annotations.where('questionId').anyOf(ids).delete()
  await db.aiChats.where('questionId').anyOf(ids).delete()
  await db.answerRecords.where('bankId').equals(bankId).delete()
  await db.questions.bulkDelete(ids)
  await db.images.where('bankId').equals(bankId).delete()
}

export function deleteBank(bankId: number) {
  return db.transaction('rw', db.tables, async () => {
    await clearBankData(bankId)
    await db.banks.delete(bankId)
  })
}

export type Destination = { bankId: number } | { name: string; description: string }

export function importQuestions(target: Destination, drafts: DraftQuestion[]) {
  return db.transaction('rw', db.banks, db.images, db.questions, async () => {
    if (!drafts.length) throw new Error('请先准备题目。')
    const now = Date.now()
    let bankId: number
    if ('bankId' in target) {
      bankId = target.bankId
      if (!await db.banks.update(bankId, { updatedAt: now })) throw new Error('目标题库已被删除，请重新选择。')
    } else {
      if (!target.name.trim()) throw new Error('请填写题库名称。')
      bankId = await db.banks.add({
        name: target.name.trim(), description: target.description.trim(), createdAt: now, updatedAt: now,
      })
    }
    const blobs = [...new Set(drafts.flatMap(q => q.imageBlobs ?? []))]
    const imageIds = new Map<Blob, number>()
    if (blobs.length) {
      const keys = await db.images.bulkAdd(blobs.map(blob => ({
        bankId, mimeType: blob.type, blob, createdAt: now,
      })), { allKeys: true })
      blobs.forEach((blob, i) => imageIds.set(blob, keys[i]))
    }
    const questions = drafts.map(({ sourceNumber, groupId, groupLabel, type, stem, options, answer, answerSource, officialExplanation, tags, imageBlobs }) => ({
      bankId, sourceNumber, groupId, groupLabel, type, stem: stem.trim(), options: selfGraded(type) ? undefined : options, answer,
      answerSource: answerSource ?? 'original', officialExplanation, tags, imageIds: imageBlobs?.map(blob => imageIds.get(blob)!),
      isFavorite: false, wrongCount: 0, consecutiveCorrect: 0, createdAt: now,
    }))
    await db.questions.bulkAdd(questions)
    return bankId
  })
}
