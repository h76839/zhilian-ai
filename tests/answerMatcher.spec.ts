import { test, expect, type Page } from '@playwright/test'
import { parseAnswerKeyText, parseAnswerKeyDetails, matchAnswers } from '../src/services/answerMatcher'
import { splitTextIntoChunks } from '../src/services/fileExtractors'
import { normalizeDraft } from '../src/services/importParser'
import { assembleImport } from '../src/services/answerBackfill'

const choices = ['甲', '乙', '丙', '丁', '戊']
const single = (sourceNumber: string) => ({ type: 'single', sourceNumber, options: choices, stem: '子题' + sourceNumber })
const response = (content: unknown) => ({ choices: [{ message: { content: JSON.stringify(content) } }] })

async function open(page: Page) {
  await page.goto('/')
  await expect(page.locator('.bank')).toBeVisible()
  await page.evaluate(() => localStorage.setItem('ai_quiz_settings', JSON.stringify({
    apiBaseUrl: 'https://chat.test/v1', apiKey: 'mock-key', chatModel: 'model-text', visionModel: 'model-image',
  })))
  await page.goto('/import')
  // 本组测试单独检查分离答案匹配，保留缺答案的草稿给匹配器。
  await page.getByLabel(/无答案题自动用 AI/).uncheck()
}
async function manual(page: Page, rows: unknown[]) {
  await open(page)
  await page.getByText('手动粘贴 JSON').click()
  await page.getByLabel('题目 JSON').fill(JSON.stringify(rows))
  await page.getByText('开始解析').click()
}
function readStored(page: Page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('AIQuizDB')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const query = db.transaction('questions').objectStore('questions').getAll()
      query.onerror = () => reject(query.error)
      query.onsuccess = () => resolve(query.result.filter(q => q.sourceNumber).map(q =>
        [q.sourceNumber, q.answer, q.officialExplanation || '']))
      db.close()
    }
  }))
}
test('本地答案支持逐题、全角、判断、多选、连号和连续解析块', () => {
  for (const [raw, answer] of [
    ['137.A', 'A'], ['137、B', 'B'], ['137) C', 'C'], ['137. ABD', 'ABD'],
    ['137 正确', 'A'], ['137 √', 'A'], ['137 ×', 'B'], ['１３７．ｂ', 'B'],
  ]) expect(parseAnswerKeyText(raw)).toEqual({ 137: [...answer] })
  for (const raw of ['1-5 ABCDE', '1~5 A B C D E']) {
    expect(parseAnswerKeyText(raw)).toEqual({ 1: ['A'], 2: ['B'], 3: ['C'], 4: ['D'], 5: ['E'] })
  }
  expect(parseAnswerKeyText('136～140 ABECD 141) B 142 正确')).toEqual({
    136: ['A'], 137: ['B'], 138: ['E'], 139: ['C'], 140: ['D'], 141: ['B'], 142: ['A'],
  })
  expect(parseAnswerKeyDetails('137. 【答案】A 【解析】原文。\n第二行\n138、【答案】BD【解析】下一题').entries)
    .toEqual({ 137: { answer: ['A'], explanation: '原文。\n第二行' }, 138: { answer: ['B','D'], explanation: '下一题' } })
  expect(parseAnswerKeyDetails('137. 【答案】A 【解析】题中说明 2 g，24 h 后复查。').entries)
    .toEqual({ 137: { answer: ['A'], explanation: '题中说明 2 g，24 h 后复查。' } })
})
test('答案冲突、连号数量错误、重号和无编号均不猜配', () => {
  const key = parseAnswerKeyDetails('1-4 ABC 5.A 5.B 6.A 7.C 8.D')
  const rows = [single('6'), single('006'), single('7'), { stem: '3.5 mg' }].map(normalizeDraft)
  const result = matchAnswers(rows, key)
  expect(result.issues).toHaveLength(3)
  expect(result.unnumbered).toBe(1)
  expect(result.unused).toEqual(['8'])
  expect(result.updated.map(q => q.answer)).toEqual([[], [], ['C'], []])
  expect(rows[2].answer).toEqual([])
})
test('跨页重叠保留 400 字符，保持文档顺序并选用完整版本', () => {
  const text = '1. ' + '病例'.repeat(1100) + '\n（139～140 题共用备选答案）\nA.甲 B.乙 C.丙 D.丁\nE.戊\n139. ' + '题'.repeat(650) + '\n140. 下一题'
  const chunks = splitTextIntoChunks(text)
  expect(chunks).toHaveLength(2)
  expect(chunks[1].slice(0,400)).toBe(chunks[0].slice(-400))
  expect(chunks[0] + chunks[1].slice(400)).toBe(text)
  expect(chunks[1]).toContain('共用备选答案')
  const { questions: rows } = assembleImport([
    { chunkIndex: 0, questions: [{ stem: '【共用题干】病例\n\n10. 子题' },
      { ...single('139'), options: choices.slice(0,4) }].map(normalizeDraft), answerBlocks: [] },
    { chunkIndex: 1, questions: [single('139'), single('2'), { ...single('139'), stem: '另一个题干' },
      { stem: '无编号' }, { stem: '无编号' }].map(normalizeDraft), answerBlocks: [] },
  ])
  expect(rows.map(q => q.sourceNumber)).toEqual(['10','139','2','139',undefined,undefined])
  expect(rows[1].options).toHaveLength(5)
})
test('手机端匹配分离答案只回填草稿，补题号、复检、入库及解析持久化', async ({ page }, info) => {
  await page.setViewportSize({ width: 375, height: 800 })
  await manual(page, [single('137'), { ...single('138'), type: 'multiple' }, { stem: '判断', type: 'judge' }])
  await page.getByLabel('编辑第 3 题').click()
  await page.getByLabel('原题号').fill('139')
  await page.getByText('匹配分离答案').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('答案文本').fill('137. 【答案】A 【解析】第一条解析\n138、BD 139 × 140.E')
  await expect(dialog).toContainText('解析出答案 4 条，成功匹配当前列表 3 题，仍有 0 题缺答案')
  expect(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth)).toBeTruthy()
  await page.screenshot({ path: info.outputPath('matching-mobile.png') })
  await dialog.getByText('确认回填').click()
  await expect(page.getByText('其中异常 0 题')).toBeVisible()
  expect(await readStored(page)).toEqual([])
  await page.getByLabel('题库名称').fill('答案核对')
  await page.getByRole('button', { name: '确认入库' }).click()
  await expect(page.getByText('答案核对', { exact: true })).toBeVisible()
  expect(await readStored(page)).toEqual([['137',['A'],'第一条解析'], ['138',['B','D'],''], ['139',['B'],'']])
})
test('答案页复用已上传 PDF，在本地提取指定范围', async ({ page }) => {
  const doc = await page.context().newPage()
  await doc.setContent('<p style="break-after:page">137. First question</p><p>137.A 138.B</p>')
  const buffer = await doc.pdf({ width: '400px', height: '500px' })
  await doc.close()
  let requests = 0
  await page.route('**/chat/completions', async route => {
    requests++
    const messages = route.request().postDataJSON().messages
    expect(messages[1].content).not.toContain('138.B')
    await route.fulfill({ json: response([single('137'), single('138')]) })
  })
  await open(page)
  await page.getByLabel('选择导入文件').setInputFiles({ name: 'exam.pdf', mimeType: 'application/pdf', buffer })
  await page.getByLabel(/页码范围/).fill('1')
  await page.getByText('开始解析').click()
  await page.getByText('预览纠错').click()
  await page.getByText('匹配分离答案').click()
  const range = page.getByLabel('答案页码范围')
  await range.fill('2-3')
  await page.getByText('提取答案页').click()
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('页码应在')
  await range.fill('2')
  await page.getByText('提取答案页').click()
  await expect(page.getByLabel('答案文本')).toHaveValue('137.A 138.B')
  await expect(page.getByRole('dialog')).toContainText('成功匹配当前列表 2 题')
  expect(requests).toBe(1)
})
test('AI 提取答案字典使用文本模型，可保护已有答案并恢复本地解析', async ({ page }) => {
  await page.route('**/chat/completions', async route => {
    const body = route.request().postDataJSON()
    expect(body.model).toBe('model-text')
    expect(body.messages[1].content).toBe('乱序答案区域')
    await route.fulfill({ json: response({137: {answer:['A']},138:{answer:['B'], explanation:'转录的解析'}}) })
  })
  await manual(page, [{ ...single('137'), answer: ['D'] }, single('138')])
  await page.getByText('匹配分离答案').click()
  await page.getByLabel('答案文本').fill('乱序答案区域')
  await page.getByText('用 AI 提取答案字典').click()
  await expect(page.getByRole('dialog')).toContainText('转录的解析')
  await page.getByText('切回本地解析').click()
  await expect(page.getByText('确认回填')).toBeDisabled()
  await page.getByText('用 AI 提取答案字典').click()
  await page.getByLabel(/覆盖已有答案/).uncheck()
  await page.getByText('确认回填').click()
  await expect(page.locator('.draft-row').first()).toContainText('答案　D')
  await expect(page.locator('.draft-row').last()).toContainText('答案　B')
})
test('拆题请求包含共享材料和禁止猜答案规则，分片预览去重', async ({ page }) => {
  await page.route('**/chat/completions', async route => {
    const [system, user] = route.request().postDataJSON().messages
    for (const word of ['B1', 'A3/A4', 'sourceNumber', '严禁', 'answer 必须为 []']) expect(system.content).toContain(word)
    const rows = user.content.startsWith('137.') ? [single('137'), { ...single('139'), options: choices.slice(0,4) }]
      : [single('139'), single('140')]
    await route.fulfill({ json: response(rows) })
  })
  await open(page)
  await page.getByLabel('选择导入文件').setInputFiles({ name: 'B1.txt', mimeType: 'text/plain',
    buffer: Buffer.from('137. ' + '甲'.repeat(1800) + '\n139. 子题139\n140. ' + '乙'.repeat(1800)) })
  await page.getByText('开始解析').click()
  await page.getByText('预览纠错').click()
  await expect(page.getByText(/已合并 1 条/)).toBeVisible()
  await expect(page.locator('.draft-row')).toHaveCount(3)
  await page.getByLabel('编辑第 2 题').click()
  await expect(page.getByLabel('选项 E', {exact:true})).toHaveValue('戊')
})
