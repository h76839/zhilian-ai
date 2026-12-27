import { clearProgress } from './practiceProgress'
import { typeOrder } from './questionTypes'
import { Capacitor, registerPlugin } from '@capacitor/core'
import { z } from 'zod'
import { db } from '../db/database'
import type { QuizImage, Question } from '../types/quiz'
import { loadSettings, saveSettings } from './settings'
import { normalizeBaseUrl } from './aiClient'

const id = z.number().int().positive()
const count = z.number().int().nonnegative()
const time = count.max(8640000000000000)
const text = z.string()
const strings = z.array(text)
const settingsSchema = z.object({
  theme: z.enum(['light','dark','system']).default('system'),
  fontSize: z.enum(['sm','md','lg']).default('md'),
  apiBaseUrl: text, apiKey: text, chatModel: text.trim().min(1), visionModel: text,
  visionBaseUrl: text.optional(), visionApiKey: text.optional(),
  aiExplainTrigger: z.enum(['manual','on_wrong','always']), removeWrongAfterCorrect: id,
})
const unit = z.number().min(0).max(1)
const strokes = z.array(z.object({
  id: text.min(1), tool: z.enum(['pen', 'highlighter']),
  color: text.regex(/^#[0-9a-f]{6}$/i), size: z.number().positive().max(100),
  points: z.array(z.tuple([unit, unit, unit])).min(1),
  anchor: z.object({ key: text, x: unit, y: unit, width: unit.positive(), height: unit.positive() }).optional(),
}))
const schema = z.object({
  format: z.literal('AIQuizDB'), version: z.literal(1), kind: z.enum(['full','bank']), exportedAt: time,
  settings: settingsSchema.optional(),
  banks: z.array(z.object({ id, name: text.trim().min(1), description: text.optional(), createdAt: time, updatedAt: time })),
  questions: z.array(z.object({
    id, bankId: id, sourceNumber: text.optional(), groupId: text.optional(), groupLabel: text.optional(),
    type: z.enum(typeOrder), stem: text, answer: strings,
    answerSource: z.enum(['original','auto_matched','ai_inferred']).optional(),
    options: z.array(z.object({ key: text, text })).optional(),
    officialExplanation: text.optional(), aiExplanation: text.optional(), tags: strings.optional(),
    imageIds: z.array(id).optional(), isFavorite: z.boolean(), wrongCount: count,
    consecutiveCorrect: count, lastAnsweredAt: time.optional(), createdAt: time,
  })),
  images: z.array(z.object({ id, bankId: id, createdAt: time, mimeType: text, base64: text })),
  answerRecords: z.array(z.object({
    id, bankId: id, questionId: id, userAnswer: strings, isCorrect: z.boolean(), answeredAt: time,
  })),
  annotations: z.array(z.object({
    id, questionId: id, updatedAt: time, overlayStrokes: strokes, scratchpadStrokes: strokes,
  })).default([]),
  aiChats: z.array(z.object({
    id, questionId: id, updatedAt: time,
    messages: z.array(z.object({ role: z.enum(['user','assistant']), content: text, createdAt: time })),
  })),
})
type Backup = z.infer<typeof schema>
export type RestoreMode = 'merge' | 'overwrite'
export type PreparedBackup = Omit<Backup, 'images'> & { images: (QuizImage & { id: number })[] }
export type ExportOptions = { bankId?: number; keepProgress?: boolean; includeAnnotations?: boolean; includeSettings?: boolean }

function blobData(blob: Blob) {
  return new Promise<string>((resolve,reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = () => reject(new Error('无法读取题目配图。'))
    reader.readAsDataURL(blob)
  })
}

function resetProgress(q: Question) {
  const { lastAnsweredAt: _last, ...rest } = q
  return { ...rest, wrongCount: 0, consecutiveCorrect: 0, isFavorite: false }
}

export async function exportBackupJson(options: ExportOptions = {}) {
  const { bankId, includeSettings, keepProgress } = options
  const full = bankId === undefined
  // 在同一个只读事务中固定快照。Blob 编码放在事务外，避免 IndexedDB 自动提交。
  const snapshot = await db.transaction('r', db.tables, async () => {
    const banks = full ? await db.banks.toArray() : await db.banks.where('id').equals(bankId).toArray()
    if (!full && !banks.length) throw new Error('题库已删除，请刷新页面。')
    const questions = full ? await db.questions.toArray() : await db.questions.where('bankId').equals(bankId).toArray()
    const images = full ? await db.images.toArray() : await db.images.where('bankId').equals(bankId).toArray()
    const answerRecords = full ? await db.answerRecords.toArray()
      : keepProgress ? await db.answerRecords.where('bankId').equals(bankId).toArray() : []
    const aiChats = full ? await db.aiChats.toArray() : []
    const annotations = full ? await db.annotations.toArray()
      : (options.includeAnnotations ?? keepProgress)
        ? await db.annotations.where('questionId').anyOf(questions.map(q => q.id!)).toArray() : []
    return { banks, annotations, questions: full || keepProgress ? questions : questions.map(resetProgress), images, answerRecords, aiChats }
  })
  const images = []
  for (const { blob, ...rest } of snapshot.images) images.push({ ...rest, base64: await blobData(blob) })
  const data = schema.parse({
    ...snapshot, images, format: 'AIQuizDB', kind: full ? 'full' : 'bank', version: 1, exportedAt: Date.now(),
    ...(full && includeSettings && { settings: loadSettings() }),
  })
  validateRelations(data)
  return JSON.stringify(data)
}

function validateRelations(data: Backup) {
  if (data.kind === 'bank' && (data.banks.length !== 1 || data.settings || data.aiChats.length)) {
    throw new Error('单题库文件应只包含一套题库，不能携带配置或私人追问。')
  }
  for (const rows of [data.banks, data.questions, data.images, data.answerRecords, data.aiChats, data.annotations]) {
    if (new Set(rows.map(r => r.id)).size !== rows.length) throw new Error('备份中有重复的记录 ID。')
  }
  const banks = new Set(data.banks.map(b => b.id))
  const imageBanks = new Map(data.images.map(i => [i.id, i.bankId]))
  const questionBanks = new Map(data.questions.map(q => [q.id, q.bankId]))
  if (data.images.some(i => !banks.has(i.bankId)) || data.questions.some(q => !banks.has(q.bankId))) {
    throw new Error('题目或图片关联了不存在的题库。')
  }
  if (data.questions.some(q => q.imageIds?.some(i => imageBanks.get(i) !== q.bankId))) {
    throw new Error('配图缺失或属于其他题库。')
  }
  if (data.answerRecords.some(r => questionBanks.get(r.questionId) !== r.bankId)) {
    throw new Error('答题记录与题库或题目不匹配。')
  }
  if (new Set(data.annotations.map(a => a.questionId)).size !== data.annotations.length ||
      data.annotations.some(a => !questionBanks.has(a.questionId))) throw new Error('手写记录重复或缺少对应题目。')
  if (new Set(data.aiChats.map(c => c.questionId)).size !== data.aiChats.length ||
      data.aiChats.some(c => !questionBanks.has(c.questionId))) throw new Error('追问记录重复或缺少对应题目。')
  if (data.settings) {
    normalizeBaseUrl(data.settings.apiBaseUrl)
    if (data.settings.visionBaseUrl) normalizeBaseUrl(data.settings.visionBaseUrl)
  }
}

export function parseBackupJson(json: string): PreparedBackup {
  let parsed
  try { parsed = JSON.parse(json.replace(/^\uFEFF/, '')) } catch { throw new Error('无法读取 JSON，请选择完整的备份文件。') }
  if (parsed?.format !== 'AIQuizDB') throw new Error('请选择知练 AI 导出的备份。普通题目 JSON 请使用「导入题库」。')
  if (parsed.version !== 1) throw new Error('不支持此备份版本，请检查应用版本。')
  const result = schema.safeParse(parsed)
  if (!result.success) throw new Error('备份结构不完整或字段类型错误，位置为 ' + result.error.issues[0].path.join('.'))
  const data = result.data
  validateRelations(data)
  const images = data.images.map(({base64, ...image}) => {
    try {
      const bytes = atob(base64)
      if (btoa(bytes) !== base64) throw new Error()
      const buffer = new Uint8Array(bytes.length)
      for (let i = 0; i < bytes.length; i++) buffer[i] = bytes.charCodeAt(i)
      return { ...image, blob: new Blob([buffer], { type: image.mimeType }) }
    } catch { throw new Error('配图 ' + image.id + ' 的 Base64 数据损坏。') }
  })
  return { ...data, images }
}

function uniqueName(names: Set<string>, original: string) {
  let name = original
  let n = 1
  while (names.has(name)) {
    name = original + (n === 1 ? '（导入）' : '（导入 ' + n + '）')
    n++
  }
  names.add(name)
  return name
}

function withoutId<T extends { id: number }>({ id: _id, ...value }: T) {
  return value
}

export async function restoreBackup(data: PreparedBackup, mode: RestoreMode, restoreSettings = false) {
  if (mode !== 'merge' && mode !== 'overwrite') throw new Error('未知的导入方式。')
  const { banks, questions, images, answerRecords, aiChats, annotations } = data
  await db.transaction('rw', db.tables, async () => {
    if (mode === 'overwrite') {
      // 清空与全部写入位于同一事务，任何失败均回滚到恢复前的状态。
      for (const table of db.tables) await table.clear()
      await db.banks.bulkAdd(banks)
      await db.images.bulkAdd(images)
      await db.questions.bulkAdd(questions)
      await db.answerRecords.bulkAdd(answerRecords)
      await db.aiChats.bulkAdd(aiChats)
      await db.annotations.bulkAdd(annotations)
      return
    }
    const names = new Set((await db.banks.toArray()).map(b => b.name))
    const bankIds = await db.banks.bulkAdd(banks.map(b => ({ ...withoutId(b), name: uniqueName(names,b.name) })), { allKeys: true })
    const bankMap = new Map(banks.map((b,i) => [b.id,bankIds[i]]))
    const mapBank = <T extends {id: number; bankId: number}>(row: T) =>
      ({...withoutId(row),bankId:bankMap.get(row.bankId)!})
    const imageIds = await db.images.bulkAdd(images.map(mapBank), { allKeys: true })
    const imageMap = new Map(images.map((image,i) => [image.id,imageIds[i]]))
    const questionIds = await db.questions.bulkAdd(questions.map(q => ({
      ...mapBank(q), imageIds: q.imageIds?.map(id => imageMap.get(id)!),
    })), { allKeys: true })
    const questionMap = new Map(questions.map((q,i) => [q.id,questionIds[i]]))
    await db.answerRecords.bulkAdd(answerRecords.map(r => ({...mapBank(r),questionId:questionMap.get(r.questionId)!})))
    await db.annotations.bulkAdd(annotations.map(a => ({ ...withoutId(a), questionId: questionMap.get(a.questionId)! })))
    await db.aiChats.bulkAdd(aiChats.map(c => ({...withoutId(c),questionId:questionMap.get(c.questionId)!})))
  })
  if (mode === 'overwrite') clearProgress()
  let warning = ''
  if (restoreSettings && data.settings) {
    try { saveSettings(data.settings) } catch { warning = '数据已导入，但设置保存失败，请检查本地存储权限。' }
  }
  if (mode === 'overwrite' && !banks.length) {
    try { localStorage.setItem('ai_quiz_sample_initialized','1') } catch { /* 空库已恢复 */ }
  }
  return { banks: banks.length, questions: questions.length, images: images.length, warning }
}

export async function importBackupJson(json: string, mode: RestoreMode = 'merge', restoreSettings = false) {
  return restoreBackup(parseBackupJson(json), mode, restoreSettings)
}

const documents = registerPlugin<{ save(options: { name: string; json: string }): Promise<void> }>('BackupDocument')

export async function downloadBackup(name: string, options: ExportOptions) {
  const json = await exportBackupJson(options)
  const filename = '知练AI-' + name.replace(/[\\/:*?"<>|]/g,'_').slice(0,55) + '-' + new Date().toISOString().slice(0,10) + '.json'
  if (Capacitor.getPlatform() === 'android') return documents.save({name:filename,json})
  const href = URL.createObjectURL(new Blob([json], {type:'application/json'}))
  const link = document.createElement('a')
  link.download = filename
  link.href = href
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(href), 30000)
}
