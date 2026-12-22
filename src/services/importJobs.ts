import { imageMessage, requestChatCompletion } from './aiClient'
import { asDataUrl, documentText, type openPdf, parsePageRange, splitTextIntoChunks } from './fileExtractors'
import { fragmentPrompt, importPrompt, safeParseQuestionsJson, type ImportResult } from './importParser'
import { detectAnswerLines, maskOverlapAnswers, supplementAnswerBlocks } from './answerMatcher'
import { partitionExamText } from './structuredText'
import type { AppSettings } from './settings'

export type PdfSource = Awaited<ReturnType<typeof openPdf>>
export interface ImportJob {
  name: string
  chunkIndex: number
  overlapText: string
  source?: ImportResult['source']
  run: (signal: AbortSignal) => Promise<ImportResult>
  result?: ImportResult
  error?: string
}

export interface Source {
  files: File[]
  pdf?: PdfSource
  range: string
  vision: boolean
  keep: boolean
  settings: AppSettings
}

export async function prepareJobs(source: Source, signal: AbortSignal, report: (status: string) => void) {
  const { pdf, range, files, vision, keep, settings } = source
  const pages = pdf ? parsePageRange(range, pdf.total) : []
  const jobs: ImportJob[] = []
  const system = { role: 'system' as const, content: importPrompt }
  if (vision) {
    for (let i = 0; i < (pdf ? pages.length : files.length); i++) {
      const page = pages[i], file = files[i]
      jobs.push({
        chunkIndex: pdf ? page - 1 : i,
        overlapText: '',
        source: pdf ? { label: 'PDF 第 ' + page + ' 页', pdfPage: page } : { label: file.name, image: file },
        name: pdf ? '第 ' + page + ' 页' : (i + 1) + ' · ' + file.name,
        async run(cancel) {
          const url = pdf ? await pdf.jpeg(page, cancel) : await asDataUrl(file, cancel)
          const raw = await requestChatCompletion(settings, [system, imageMessage(url,
            '按原序提取全部题目和参考答案块，纯答案页也要转录。注意扫描图中的空括号和横线，填空题用 fill，保留空位；选择题和 B1 子题按原题型保留。' + fragmentPrompt +
            '\nB1 型共用选项优先归入 sharedOptionGroups。选项在题号范围上方、整页只有选项或子题在下一页时，也要保留该组。')], 'vision', cancel)
          const result = safeParseQuestionsJson(raw)
          if (!pdf && keep) for (const q of result.questions) q.imageBlobs = [file]
          return result
        },
      })
    }
  } else {
    const groups: string[][] = [[]]
    if (pdf) {
      for (const [i, page] of pages.entries()) {
        if (i && page !== pages[i - 1] + 1) groups.push([])
        report('正在提取 PDF 文字 · 第 ' + page + ' 页')
        groups.at(-1)!.push(await pdf.text(page, signal))
      }
    } else {
      groups[0].push(await documentText(files[0]))
    }
    signal.throwIfAborted()
    const overlap = 400
    // 非连续页码之间跳过一个序号，避免把第 5 页开头误接到第 1 页。
    for (const [gap, sections] of groups.entries()) for (const part of partitionExamText(sections.join('\n'))) {
      if ('result' in part) {
        const { result } = part
        jobs.push({ chunkIndex: jobs.length + gap, overlapText: '',
          name: result.questions.length ? '本地识别 · B1 配伍题' : '本地识别 · 参考答案',
          async run() { return result },
        })
        continue
      }
      for (const [i, chunk] of splitTextIntoChunks(part.text, 2800, overlap).entries()) {
        const overlapChars = i ? overlap : 0
        const overlapText = chunk.slice(0, overlapChars)
        jobs.push({
          chunkIndex: jobs.length + gap,
          overlapText,
          source: { label: pdf ? 'PDF 提取文字' : files[0].name, text: chunk },
          name: '分片 ' + (jobs.length + 1) + ' · ' + chunk.slice(0, 35),
          async run(cancel) {
            const fresh = chunk.slice(overlapChars)
            const local = detectAnswerLines(fresh)
            if (local.pure && (!i || detectAnswerLines(chunk).pure)) {
              return { questions: [], answerBlocks: local.blocks }
            }
            const context = i ? '\n开头约 400 字是上一片的上下文。不要再次输出完全位于重叠区内的题目或答案，跨界续文若缺题干请返回 leadingFragment。'
              : part.followsAnswerTable ? '\n前文为已单独提取的选择题答案表。如开头继续列出简答等参考答案，归入 answerBlocks。出现新卷后恢复提取题目。' : ''
            const instructions = { ...system, content: importPrompt + context }
            const content = maskOverlapAnswers(overlapText) + fresh
            const raw = await requestChatCompletion(settings, [instructions, { role: 'user', content }], 'chat', cancel)
            const result = safeParseQuestionsJson(raw)
            return supplementAnswerBlocks(chunk, result, local.blocks.map(b => ({ ...b, offset: b.offset + overlapChars })))
          },
        })
      }
    }
    if (!jobs.length) throw new Error(pdf ? '所选页面没有可提取文字，请改用视觉识图。' : '没有可提取的文本。')
  }
  return jobs
}

// 按原始序号存储结果；重试复用已完成项，无论响应顺序如何都不会重复追加。
export async function runQueue(jobs: ImportJob[], concurrency: number, signal: AbortSignal, report: () => void) {
  const pending = jobs.filter(job => !job.result)
  for (const job of pending) job.error = undefined
  let index = 0
  async function worker() {
    while (!signal.aborted && index < pending.length) {
      const job = pending[index++]
      try {
        const result = await job.run(signal)
        signal.throwIfAborted()
        if (!result.questions.length && !result.answerBlocks.length && !result.leadingFragment && !result.sharedOptionGroups?.length) {
          throw new Error('未识别到题目、共用选项、答案或续文，请检查原文件或改用其他模式。')
        }
        job.result = job.source ? { ...result, source: job.source } : result
      } catch (error) {
        job.error = signal.aborted ? '已中止' : error instanceof Error ? error.message : '解析失败'
      }
      report()
    }
  }
  const count = Math.max(1, Math.min(pending.length, Math.floor(concurrency) || 3))
  await Promise.all(Array.from({ length: count }, worker))
  if (signal.aborted) for (const job of pending) if (!job.result && !job.error) job.error = '未执行'
  report()
}
