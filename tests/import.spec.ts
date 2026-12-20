import { test, expect, type Page } from '@playwright/test'
import * as xlsx from 'xlsx'
import JSZip from 'jszip'
import { defaults, getEndpoint } from '../src/services/settings'
import { safeParseQuestionsJson } from '../src/services/importParser'
import { splitTextIntoChunks, parsePageRange } from '../src/services/fileExtractors'

const settings = {
  apiBaseUrl: 'https://chat.test/v1', apiKey: 'fake-text', chatModel: 'text-model',
  visionBaseUrl: 'https://image.test/v1/', visionApiKey: 'fake-image', visionModel: 'image-model',
}
const start = (page: Page) => page.getByRole('button', { name: '开始解析' }).click()
const picker = (page: Page) => page.getByLabel('选择导入文件')
const data = (stem: string) => ({ choices: [{ message: { content: JSON.stringify([
  { type: 'short', stem, answer: ['测试答案'] },
]) } }] })

async function open(page: Page) {
  await page.goto('/')
  await expect(page.locator('.bank')).toBeVisible()
  await page.evaluate(s => localStorage.setItem('ai_quiz_settings', JSON.stringify(s)), settings)
  await page.goto('/import')
  await expect(page.getByText('文件导入', { exact: true })).toBeVisible()
}

test('JSON 容错与切片边界', () => {
  const raw = String.raw`说明
[{"stem":"$\frac{1}{2} + \int_0^1 \sqrt{x} \cdot \theta$","answer":["$\\sin x$"],"officialExplanation":"行一\n行二 \"文字\""}]
结束`
  const [q] = safeParseQuestionsJson(raw).questions
  expect(safeParseQuestionsJson('字段 {题目}：\n```json\n[{"stem":"测试"}]\n```').questions[0].stem).toBe('测试')
  expect(getEndpoint({ ...defaults, ...settings, visionApiKey: '', visionBaseUrl: '', visionModel: '' }, 'vision'))
    .toEqual({ base: settings.apiBaseUrl, key: settings.apiKey, model: settings.chatModel })
  expect(q.stem).toBe(String.raw`$\frac{1}{2} + \int_0^1 \sqrt{x} \cdot \theta$`)
  expect(q.answer).toEqual(['$\\sin x$'])
  expect(q.officialExplanation).toBe('行一\n行二 "文字"')
  expect(safeParseQuestionsJson(String.raw`{"stem":"$\frac{1}{2}$"}`).questions[0].stem).toBe('$\\frac{1}{2}$')
  expect(splitTextIntoChunks('1.abc\n第2题def\n3、xyz', 10, 0)).toEqual(['1.abc', '第2题def', '3、xyz'])
  expect(parsePageRange('2, 1-3', 4)).toEqual([1,2,3])
  expect(() => parsePageRange('1-8', 4)).toThrow()
})

test('PDF 两种模式与真实 Worker、独立接口、页码范围', async ({ page }, info) => {
  const doc = await page.context().newPage()
  await doc.setContent('<p style="break-after:page">1. First marker 第一页</p><p>2. Second marker 第二页</p>')
  const buffer = await doc.pdf({ width: '400px', height: '500px' })
  await doc.close()
  const file = { name: '试卷.pdf', buffer, mimeType: 'application/pdf' }
  const workers: string[] = []
  page.on('worker', w => workers.push(w.url()))
  page.on('pageerror', err => console.log(err.message))
  const calls: { model: string; payload: string; auth: string; endpoint: string }[] = []
  await page.route('**/chat/completions', async route => {
    const body = route.request().postDataJSON()
    expect(body.stream).toBe(false)
    const content = body.messages[1].content
    calls.push({ model: body.model, payload: Array.isArray(content) ? content[1].image_url.url : content,
      auth: route.request().headers().authorization, endpoint: route.request().url() })
    await route.fulfill({ json: data('识别正确') })
  })
  await open(page)
  await picker(page).setInputFiles(file)
  const range = page.getByLabel(/页码范围/)
  await expect(range).toBeVisible({ timeout: 12000 })
  await range.fill('2')
  await start(page)
  await expect(page.getByText('解析完成', { exact: true })).toBeVisible()
  expect(calls[0]).toMatchObject({ model: 'text-model', auth: 'Bearer fake-text', endpoint: 'https://chat.test/v1/chat/completions' })
  expect(calls[0].payload).toContain('Second marker')
  expect(calls[0].payload).not.toContain('First marker')
  await page.getByText('返回配置').click()
  await page.getByText(/视觉识图模式/).click()
  await range.fill('1-2')
  await page.screenshot({ path: info.outputPath('pdf.png'), fullPage: true })
  await start(page)
  await expect(page.getByText('已成功解析 2 题')).toBeVisible({ timeout: 12000 })
  expect(workers.some(url => url.includes('pdf.worker'))).toBeTruthy()
  expect(calls).toHaveLength(3)
  for (const call of calls.slice(1)) {
    expect(call).toMatchObject({ model: 'image-model', auth: 'Bearer fake-image', endpoint: 'https://image.test/v1/chat/completions' })
    expect(call.payload).toMatch(/^data:image\/jpeg;base64,/)
    const width = await page.evaluate(async url => {
      const img = new Image()
      img.src = url
      await img.decode()
      return img.width
    }, call.payload)
    expect(width).toBeGreaterThanOrEqual(450)
  }
  await page.getByText('预览纠错').click()
  await expect(page.locator('.draft-row')).toHaveCount(2)
})

test('Word 纯文本、TXT、Markdown 读取', async ({ page }) => {
  const archive = new JSZip()
  archive.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Word 题目内容</w:t></w:r></w:p></w:body></w:document>')
  const docx = await archive.generateAsync({ type: 'nodebuffer' })
  const texts: string[] = []
  await page.route('**/chat/completions', async route => {
    texts.push(route.request().postDataJSON().messages[1].content)
    await route.fulfill({ json: data('文字题目') })
  })
  await open(page)
  for (const ext of ['docx', 'txt', 'md']) {
    await picker(page).setInputFiles({ name: 'sample.' + ext, mimeType: 'application/octet-stream',
      buffer: ext === 'docx' ? docx : Buffer.from(ext + ' 题目内容') })
    await start(page)
    await expect(page.getByText('已成功解析 1 题')).toBeVisible()
    await page.getByText('返回配置').click()
  }
  expect(texts).toEqual(['Word 题目内容', 'txt 题目内容', 'md 题目内容'])
})

test('Excel 三千题与 CSV 手动映射、离线入库及追加', async ({ page }, info) => {
  const book = xlsx.utils.book_new()
  const rows = [['问题', '题型', '选项A', '选项B', '正确答案', '知识点', '题号'],
    ...Array.from({ length: 3000 }, (_, i) => ['题目' + (i + 1), '单选', '甲', '乙', 'B', '示例', i + 137])]
  xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet(rows), '题目')
  xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet([['忽略']]), '其他')
  const buffer = xlsx.write(book, { type: 'buffer', bookType: 'xlsx' })
  let requests = 0
  await page.route('**/chat/completions', r => { requests++; return r.abort() })
  await open(page)
  await page.screenshot({ path: info.outputPath('import.png') })
  await picker(page).setInputFiles({ name: '批量.xlsx', mimeType: 'application/octet-stream', buffer })
  await expect(page.getByText('确认列映射')).toBeVisible()
  await start(page)
  await expect(page.getByText(/共解析 3000 题/)).toContainText('异常 0 题')
  await expect(page.locator('.draft-row').first()).toContainText('原题号 137')
  await page.getByText('确认入库').click()
  await expect(page.getByText(/成功导入 3000 道题/)).toBeVisible({ timeout: 10000 })
  await page.goto('/import')
  await picker(page).setInputFiles({ name: '追加.csv', mimeType: 'text/csv', buffer: Buffer.from('自定义列,答案\n这是一道判断题,正确') })
  await page.getByLabel('题干', { exact: true }).selectOption('0')
  await start(page)
  await expect(page.getByText('判断题', { exact: true })).toBeVisible()
  await page.getByText('追加到已有题库').click()
  await page.getByLabel(/选择题库/).selectOption({ label: '批量' })
  await page.getByText('确认入库').click()
  await expect(page.locator('.bank').filter({ hasText: '批量' })).toContainText('共 3001 题')
  expect(requests).toBe(0)
})

test('手动导入、异常筛选、公式预览、修正与删除', async ({ page }, info) => {
  await open(page)
  await page.getByText('手动粘贴 JSON').click()
  await page.getByText('一键复制标准拆题 Prompt').click()
  await expect(page.getByText('已复制标准拆题 Prompt')).toBeVisible()
  const rows = [
    { type: 'short', stem: '第一题', answer: ['完整答案'] },
    { type: 'single', stem: '', options: [{ key: 'A', text: '甲' }] },
    { type: 'short', stem: '待删除', answer: ['乙'] },
  ]
  await page.getByLabel('题目 JSON').fill('说明\n```json\n' + JSON.stringify(rows) + '\n```\n结束')
  await start(page)
  await expect(page.getByText(/共解析 3 题/)).toContainText('异常 1 题')
  await page.getByLabel('仅看异常题').check()
  await expect(page.locator('.draft-row')).toHaveCount(1)
  await page.getByLabel('编辑第 2 题').click()
  await page.getByLabel('题干', { exact: true }).fill('计算 $\\frac{1}{2}$')
  await page.getByText('添加选项').click()
  await page.getByLabel('选项 B', { exact: true }).fill('$0.5$')
  await page.getByLabel('答案', { exact: true }).fill('B')
  await page.getByLabel('解析', { exact: true }).fill('分数化为小数。')
  await expect(page.getByLabel('实时预览').locator('.katex')).toHaveCount(2)
  await expect(page.getByText(/共解析 3 题/)).toContainText('异常 0 题')
  await page.evaluate(() => window.scrollTo(0, 160))
  await page.screenshot({ path: info.outputPath('review-import.png') })
  await page.getByLabel('仅看异常题').uncheck()
  await page.getByLabel('删除第 3 题').click()
  await page.getByLabel('题库名称').fill('纠错测试')
  await page.getByLabel('题库简介').fill('示例简介')
  await page.getByText('确认入库').click()
  await expect(page.getByText(/成功导入 2 道题/)).toBeVisible()
  await page.locator('.bank').filter({ hasText: '纠错测试' }).getByText('背题模式').click()
  await page.getByRole('button', { name: '下一题' }).click()
  await expect(page.getByText('分数化为小数。')).toBeVisible()
})

test('并发数限制、失败重试、乱序结果按原始顺序入库前预览', async ({ page }) => {
  await open(page)
  const calls: number[] = []
  let live = 0, peak = 0
  await page.route('**/chat/completions', async route => {
    const n = Number(route.request().postDataJSON().messages[1].content.match(/^(\d+)\./m)?.[1])
    calls.push(n)
    peak = Math.max(++live, peak)
    await new Promise(resolve => setTimeout(resolve, n === 1 ? 350 : 60))
    live--
    if (n === 2 && calls.filter(x => x === 2).length === 1) {
      await route.fulfill({ status: 429, json: { error: { message: '限流测试' } } })
    } else await route.fulfill({ json: data('原题' + n) })
  })
  const text = [1,2,3,4].map(n => n + '. ' + '文字'.repeat(900)).join('\n')
  await picker(page).setInputFiles({ name: '题库.txt', mimeType: 'text/plain', buffer: Buffer.from(text) })
  await expect(page.getByLabel(/并发数/)).toHaveValue('3')
  await page.getByLabel(/并发数/).selectOption('2')
  await start(page)
  await expect(page.getByText('已成功解析 3 题')).toBeVisible()
  await expect(page.getByText(/HTTP 429/)).toBeVisible()
  await page.getByText('重试失败分片').click()
  await expect(page.getByText('已成功解析 4 题')).toBeVisible()
  await page.getByText('预览纠错').click()
  expect(peak).toBe(2)
  expect(calls).toEqual([1,2,3,4,2])
  for (let i = 0; i < 4; i++) await expect(page.locator('.draft-row').nth(i)).toContainText('原题' + (i + 1))
})

test('截图粘贴、拖放、去重配图与题库级联删除', async ({ page }) => {
  await open(page)
  let images = 0
  await page.route('**/chat/completions', async route => {
    const url = route.request().postDataJSON().messages[1].content[1].image_url.url
    expect(url).toMatch(/^data:image\/png;base64,/)
    images++
    const content = JSON.stringify([1,2].map(n => ({ type: 'short', stem: '图题' + n, answer: ['甲'] })))
    await route.fulfill({ json: { choices: [{ message: { content } }] } })
  })
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    const png = await new Promise<Blob>(resolve => canvas.toBlob(b => resolve(b!)))
    const dt = new DataTransfer()
    dt.items.add(new File([png], '截图.png', { type: 'image/png' }))
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }))
  })
  await expect(page.getByText('1. 截图.png')).toBeVisible()
  await page.evaluate(async () => {
    const png = await new Promise<Blob>(resolve => document.createElement('canvas').toBlob(b => resolve(b!)))
    const dt = new DataTransfer()
    dt.items.add(new File([png], '拖入.png', { type: 'image/png' }))
    document.querySelector('.dropzone')!.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true }))
  })
  await page.getByLabel('保留原图作为题目配图').check()
  await start(page)
  await expect(page.getByText('已成功解析 4 题')).toBeVisible()
  await page.getByText('预览纠错').click()
  await page.getByLabel('编辑第 1 题').click()
  await expect(page.getByAltText('待导入配图')).toBeVisible()
  await page.getByText('确认入库').click()
  await expect(page.getByText(/成功导入 4 道题/)).toBeVisible()
  expect(images).toBe(2)
  const bank = page.locator('.bank').filter({ hasText: '截图' })
  await bank.getByText('背题模式').click()
  await expect(page.getByAltText('题目配图 1')).toBeVisible()
  await page.getByLabel('返回列表').click()
  const count = await page.evaluate(async () => {
    const path = '/src/db/database.ts'
    const { db }: typeof import('../src/db/database') = await import(path)
    const q = (await db.questions.where('bankId').equals(2).first())!
    await db.answerRecords.add({ questionId: q.id!, bankId: 2, answeredAt: Date.now(), userAnswer: [], isCorrect: false })
    await db.aiChats.add({ questionId: q.id!, messages: [], updatedAt: Date.now() })
    return db.images.count()
  })
  expect(count).toBe(2)
  await bank.getByLabel('删除题库').click()
  await page.getByText('取消', { exact: true }).click()
  await expect(bank).toBeVisible()
  await bank.getByLabel('删除题库').click()
  await page.getByText('确认删除', { exact: true }).click()
  await expect(bank).toHaveCount(0)
  const counts = await page.evaluate(async () => {
    const path = '/src/db/database.ts'
    const { db }: typeof import('../src/db/database') = await import(path)
    return Promise.all([db.banks.count(), db.questions.count(), db.images.count(), db.answerRecords.count(), db.aiChats.count()])
  })
  expect(counts).toEqual([1, 6, 0, 0, 0])
})

test('中止请求，停止派发后续分片', async ({ page }) => {
  await open(page)
  let calls = 0
  await page.route('**/chat/completions', async route => {
    calls++
    await new Promise(resolve => setTimeout(resolve, 900))
    await route.fulfill({ json: data('延迟响应') }).catch(() => {})
  })
  const text = [1,2,3].map(n => n + '. ' + '内容'.repeat(900)).join('\n')
  await picker(page).setInputFiles({ name: '批次.txt', mimeType: 'text/plain', buffer: Buffer.from(text) })
  await page.getByLabel(/并发数/).selectOption('1')
  await start(page)
  await expect.poll(() => calls).toBe(1)
  await page.getByText('中止解析').click()
  await expect(page.getByText('解析已中止')).toBeVisible()
  await expect(page.locator('.failure li')).toHaveCount(3)
  expect(calls).toBe(1)
})

test('视觉配置保存与独立图片接口测试', async ({ page }) => {
  await page.goto('/settings')
  await page.getByText(/独立视觉接口/).click()
  await page.getByLabel('视觉 Base URL').fill(settings.visionBaseUrl)
  await page.getByLabel('视觉 API Key').fill(settings.visionApiKey)
  await page.getByLabel(/Vision Model/).fill(settings.visionModel)
  const calls: string[] = []
  await page.route('**/chat/completions', async route => {
    const request = route.request()
    const payload = request.postDataJSON()
    calls.push(request.url())
    expect(request.headers().authorization).toBe('Bearer fake-image')
    expect(payload.model).toBe('image-model')
    const color = await page.evaluate(async url => {
      const img = new Image()
      img.src = url
      await img.decode()
      const ctx = document.createElement('canvas').getContext('2d')!
      ctx.drawImage(img, 0, 0)
      return ctx.getImageData(0,0,1,1).data[0] ? '红色' : '蓝色'
    }, payload.messages[0].content[1].image_url.url)
    await route.fulfill({ json: { choices: [{ message: { content: color } }] } })
  })
  await page.getByText('测试视觉接口').click()
  await expect(page.getByRole('status')).toContainText('连接成功')
  expect(calls).toEqual(['https://image.test/v1/chat/completions'])
  await page.getByText('保存设置').click()
  await page.reload()
  await page.getByText(/独立视觉接口/).click()
  await expect(page.getByLabel('视觉 Base URL')).toHaveValue('https://image.test/v1')
  await expect(page.getByLabel('视觉 API Key')).toHaveValue('fake-image')
})

test.describe('移动端导入', () => {
  test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } })
  test('手机选择文件、预览纠错与窄屏输入', async ({ page }, info) => {
    await open(page)
    page.setDefaultTimeout(5000)
    await page.screenshot({ path: info.outputPath('import-phone.png') })
    const sizes = async () => {
      for (const width of [768,320,360,390]) {
        await page.setViewportSize({ width, height: 844 })
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
      }
    }
    await sizes()
    await picker(page).setInputFiles({ name: '测试.csv', mimeType: 'text/csv', buffer: Buffer.from('问题,题型,选项A,选项B,答案\n计算,单选,甲,乙,B') })
    await expect(page.getByText('确认列映射')).toBeVisible()
    await sizes()
    await page.getByText('开始解析').tap()
    await page.getByLabel('编辑第 1 题').tap()
    await page.getByLabel('题干', { exact: true }).fill('表达式 $x^2$')
    await expect(page.getByLabel('实时预览').locator('.katex')).toHaveCount(1)
    await sizes()
  })
})

test('追加到不存在的题库时不写入，写入失败时回滚图片和题库', async ({ page }) => {
  await open(page)
  const result = await page.evaluate(async () => {
    const path = '/src/db/database.ts'
    const { db, importQuestions }: typeof import('../src/db/database') = await import(path)
    const draft = { type: 'short' as const, tempId: '1', options: [], stem: '回滚测试', answer: ['x'], warnings: [], tags: [], officialExplanation: '', imageBlobs: [new Blob(['x'])] }
    const before = await Promise.all([db.banks.count(), db.questions.count(), db.images.count()])
    const missing = await importQuestions({ bankId: -1 }, [draft]).then(() => false, () => true)
    const failing = () => { throw new Error('模拟批量写入失败') }
    db.questions.hook('creating', failing)
    const rollback = await importQuestions({ name: '回滚', description: '' }, [draft]).then(() => false, () => true)
    db.questions.hook('creating').unsubscribe(failing)
    const after = await Promise.all([db.banks.count(), db.questions.count(), db.images.count()])
    return { before, after, rollback, missing }
  })
  expect(result.after).toEqual(result.before)
  expect(result.rollback && result.missing).toBeTruthy()
})
