import { createServer, type ServerResponse } from 'node:http'
import { test as base, expect, type Page } from '@playwright/test'
import type { ChatMessage } from '../src/services/aiClient'
import type { AppSettings } from '../src/services/settings'

interface Call {
  res: ServerResponse
  accept?: string
  auth?: string
  body: { model: string; stream: boolean; messages: ChatMessage[] }
}

const test = base.extend<{ api: { calls: Call[]; url: string } }>({
  api: async ({}, use) => {
    const calls: Call[] = []
    const server = createServer(async (req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*')
      res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type')
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
      if (req.method === 'OPTIONS') return res.writeHead(204).end()
      if (req.url !== '/v1/chat/completions' || req.method !== 'POST') return res.writeHead(404).end()
      let raw = ''
      for await (const chunk of req) raw += chunk
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Cache-Control', 'no-cache, no-transform')
      calls.push({ res, accept: req.headers.accept, body: JSON.parse(raw), auth: req.headers.authorization })
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('SSE 模拟服务启动失败')
    try { await use({ calls, url: 'http://127.0.0.1:' + address.port + '/v1///chat/completions/' }) }
    finally {
      server.closeAllConnections()
      server.close()
    }
  },
})

function event(content: string, reasoning_content?: string) {
  const delta = { content, reasoning_content }
  return 'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\r\n\r\n'
}

function finish(call: Call, text: string) {
  call.res.end(event(text) + 'data: [DONE]')
}

async function request(calls: Call[], n: number) {
  await expect.poll(() => calls.length).toBe(n)
  return calls[n - 1]
}

async function setup(page: Page, url: string, mode: AppSettings['aiExplainTrigger'], recite = false) {
  await page.goto('/')
  await expect(page.locator('.bank')).toBeVisible()
  await page.evaluate(({ url, mode }) => {
    localStorage.setItem('ai_quiz_settings', JSON.stringify({
      apiBaseUrl: url, apiKey: 'fake-test-key', chatModel: 'mock-model', aiExplainTrigger: mode,
    }))
  }, { url, mode })
  await page.getByText(recite ? '背题模式' : '顺序刷题').click()
  await expect(page.getByLabel('练习进度')).toHaveText('1 / 6')
}

async function stored(page: Page, id = 1) {
  return page.evaluate(async questionId => {
    const path = '/src/db/database.ts'
    const { db }: typeof import('../src/db/database') = await import(path)
    const q = await db.questions.get(questionId)
    const chat = await db.aiChats.where('questionId').equals(questionId).first()
    return { explanation: q?.aiExplanation ?? '', messages: chat?.messages ?? [] }
  }, id)
}

test('手动流式解析、UTF-8 分包、公式、缓存及重新生成', async ({ api, page }, info) => {
  await setup(page, api.url, 'manual')
  await page.keyboard.press('1')
  await page.getByText('AI 解析此题').click()
  const call = await request(api.calls, 1)
  expect(call.accept).toBe('text/event-stream')
  expect(call.auth).toBe('Bearer fake-test-key')
  expect(Object.keys(call.body).sort()).toEqual(['messages', 'model', 'stream'])
  expect(call.body.model).toBe('mock-model')
  expect(call.body.stream).toBe(true)
  const [system, user] = call.body.messages
  expect(system.content).toContain('干扰项分析 / 易错点')
  for (const text of ['单选题', '定积分', 'D.', '标准答案：B', '题库原解析', '用户作答：A', '判分结果：答错']) {
    expect(user.content).toContain(text)
  }

  const panel = page.locator('.ai-panel')
  call.res.write(': heartbeat\nevent: message\n\ndata: {"choices":[]}\n' + event('', '分析已知条件'))
  await expect(panel.locator('summary')).toHaveText('查看 AI 思考过程')
  await expect(panel.locator('details')).not.toHaveAttribute('open', '')
  await panel.locator('summary').click()
  const first = '## 核心考点\n换元积分'
  const bytes = Buffer.from(event(first, '，核对上下限'))
  const split = bytes.indexOf('换') + 1
  call.res.write(bytes.subarray(0, split))
  await expect(panel.locator('details')).toContainText('分析已知条件')
  call.res.write(bytes.subarray(split))
  await expect(panel).toContainText('换元积分')
  await expect(panel.locator('details')).toContainText('核对上下限')
  expect((await stored(page)).explanation).toBe('')
  const last = '。\n\n## 解题思路与推导\n令 $u=1+x^2$，得到 $\\ln 2$。\n\n## 干扰项分析 / 易错点\n注意同步替换积分上下限。'
  finish(call, last)
  await expect(panel.getByText('本地已缓存')).toBeVisible()
  await expect(panel.locator('.katex')).toHaveCount(2)
  expect((await stored(page)).explanation).toBe(first + last)
  await panel.screenshot({ path: info.outputPath('explain.png') })
  await page.goto('/practice/1?mode=recite')
  await expect(panel.getByText('本地已缓存')).toBeVisible()
  expect(api.calls).toHaveLength(1)
  await panel.getByText('重新生成').click()
  const stopped = await request(api.calls, 2)
  stopped.res.write(event('未完成的新解析'))
  await expect(panel).toContainText('未完成的新解析')
  await page.getByText('停止生成').click()
  await expect.poll(() => stopped.res.destroyed).toBe(true)
  await expect(panel).toContainText('换元积分')
  await expect(panel.getByRole('alert')).toHaveCount(0)
  await panel.getByText('重新生成').click()
  finish(await request(api.calls, 3), '完整的新解析')
  await expect(panel).toContainText('完整的新解析')
  await expect.poll(async () => (await stored(page)).explanation).toBe('完整的新解析')
})

test('按错题触发，切题撤销，回看不重复请求，背题始终手动', async ({ api, page }) => {
  await setup(page, api.url, 'on_wrong')
  await page.keyboard.press('b')
  await expect(page.getByText('AI 解析此题')).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.getByText('多选题')).toBeVisible()
  expect(api.calls).toHaveLength(0)
  await page.keyboard.press('a')
  await page.keyboard.press('Enter')
  const call = await request(api.calls, 1)
  call.res.write(event('矩阵题的流式草稿'))
  await expect(page.locator('.ai-panel')).toContainText('矩阵题的流式草稿')
  await page.keyboard.press('ArrowRight')
  await expect(page.getByText('判断题')).toBeVisible()
  await expect.poll(() => call.res.destroyed).toBe(true)
  await page.keyboard.press('ArrowLeft')
  await expect(page.getByText('AI 解析此题')).toBeVisible()
  expect((await stored(page, 2)).explanation).toBe('')
  await page.evaluate(() => {
    const key = 'ai_quiz_settings'
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)!), aiExplainTrigger: 'always' }))
  })
  await page.goto('/practice/1?mode=recite')
  await expect(page.getByText('AI 解析此题')).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByText('多选题')).toBeVisible()
  expect(api.calls).toHaveLength(1)
  await page.getByText('AI 解析此题').click()
  const manual = await request(api.calls, 2)
  expect(manual.body.messages[1].content).toContain('未作答')
  manual.res.write(event('离开前的草稿'))
  await page.getByLabel('返回列表').click()
  await expect.poll(() => manual.res.destroyed).toBe(true)
})

test('每题自动只触发一次，简答等待自评，异常流不写入缓存', async ({ api, page }) => {
  await setup(page, api.url, 'always')
  await page.keyboard.press('b')
  const first = await request(api.calls, 1)
  first.res.end(event('不完整解析'))
  await expect(page.getByRole('alert')).toContainText('结束标记')
  expect((await stored(page)).explanation).toBe('')
  await page.getByText('AI 解析此题').click()
  const bad = await request(api.calls, 2)
  bad.res.writeHead(401).end(JSON.stringify({ error: { message: 'invalid fake-test-key' } }))
  await expect(page.getByRole('alert')).toContainText('401')
  await expect(page.getByRole('alert')).not.toContainText('fake-test-key')
  await page.getByLabel('答题卡').click()
  await page.getByRole('dialog').getByText('4', { exact: true }).click()
  await page.getByLabel('你的答案').fill('栈顶优先')
  await page.getByText('核对参考答案').click()
  await expect(page.getByText('我答对了')).toBeVisible()
  expect(api.calls).toHaveLength(2)
  await page.getByText('我答对了').click()
  const short = await request(api.calls, 3)
  expect(short.body.messages[1].content).toContain('栈顶优先')
  short.res.end(event('简答解析') + 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}')
  await expect(page.getByText('本地已缓存')).toBeVisible()
  await page.getByLabel('收藏', { exact: true }).click()
  await expect(page.getByLabel('取消收藏')).toBeVisible()
  expect(api.calls).toHaveLength(3)
})

test('本题追问携带上下文、快捷键隔离、持久化与按题清空', async ({ api, page }, info) => {
  await setup(page, api.url, 'always')
  await page.evaluate(async () => {
    const path = '/src/db/database.ts'
    const { db }: typeof import('../src/db/database') = await import(path)
    await db.questions.update(1, { aiExplanation: '第一题解析：换元积分。' })
    await db.questions.update(2, { aiExplanation: '第二题解析：矩阵。' })
  })
  await page.keyboard.press('b')
  const panel = page.locator('.ai-panel')
  const input = panel.getByLabel('追问内容')
  await expect(input).toBeVisible()
  await input.pressSequentially('Abcd1234s')
  await input.press('ArrowLeft')
  await input.press('ArrowRight')
  await input.press('Shift+Enter')
  await input.pressSequentially('next')
  await expect(input).toHaveValue('Abcd1234s\nnext')
  await expect(page.getByLabel('练习进度')).toHaveText('1 / 6')
  await expect(page.getByLabel('收藏', { exact: true })).toHaveAttribute('aria-pressed', 'false')
  expect(api.calls).toHaveLength(0)
  await input.press('Enter')
  const call = await request(api.calls, 1)
  const prompt = call.body.messages
  expect(prompt[1].content).toContain('定积分')
  expect(prompt[2]).toEqual({ role: 'assistant', content: '第一题解析：换元积分。' })
  expect(prompt[3]).toEqual({ role: 'user', content: 'Abcd1234s\nnext' })
  call.res.write(event('换元后', '检查符号'))
  await expect(panel.locator('.ai-reply')).toContainText('换元后')
  expect((await stored(page)).messages).toHaveLength(0)
  finish(call, '的上限为 $2$。')
  await expect(input).toHaveValue('')
  await expect(panel.locator('.ai-reply .katex')).toHaveCount(1)
  await panel.getByText('用更通俗的例子讲一下').click()
  const second = await request(api.calls, 2)
  expect(second.body.messages.slice(-3)).toEqual([
    { role: 'user', content: 'Abcd1234s\nnext' },
    { role: 'assistant', content: '换元后的上限为 $2$。' },
    { role: 'user', content: '用更通俗的例子讲一下' },
  ])
  finish(second, '比如把一段路换成另一把尺子来量。')
  await expect(panel.locator('.ai-reply')).toHaveCount(2)
  await expect.poll(async () => (await stored(page)).messages.length).toBe(4)
  await panel.screenshot({ path: info.outputPath('follow.png') })
  await page.goto('/practice/1?mode=recite')
  await expect(panel.locator('.ai-reply')).toHaveCount(2)
  await panel.getByText('为什么不选其他选项？').click()
  const unfinished = await request(api.calls, 3)
  unfinished.res.write(event('即将取消的追问'))
  await expect(panel).toContainText('即将取消的追问')
  await page.getByRole('button', { name: '下一题', exact: true }).click()
  await expect.poll(() => unfinished.res.destroyed).toBe(true)
  await expect(panel).toContainText('第二题解析')
  await expect(panel.locator('.ai-reply')).toHaveCount(0)
  await expect(input).toHaveValue('')
  await panel.getByText('基于这道题出一道类似变式题').click()
  const third = await request(api.calls, 4)
  expect(third.body.messages).toHaveLength(4)
  expect(third.body.messages[2].content).toContain('第二题解析')
  finish(third, '新的矩阵练习')
  await expect(panel.getByText('清空本题追问')).toBeVisible()
  await page.getByRole('button', { name: '上一题' }).click()
  await expect(panel.locator('.ai-reply')).toHaveCount(2)
  await panel.getByText('清空本题追问').click()
  await page.getByText('确认清空').click()
  await expect(panel.locator('.ai-reply')).toHaveCount(0)
  expect(await stored(page)).toEqual({ explanation: '第一题解析：换元积分。', messages: [] })
  expect((await stored(page, 2)).messages).toHaveLength(2)
})

test('自动模式缺少密钥时可直接前往设置', async ({ api, page }) => {
  await setup(page, api.url, 'always')
  await page.evaluate(() => {
    localStorage.setItem('ai_quiz_settings', JSON.stringify({ aiExplainTrigger: 'always', apiKey: '' }))
  })
  await page.keyboard.press('b')
  await expect(page.getByRole('alert')).toContainText('请先填写 API Key')
  await page.getByRole('link', { name: '前往设置' }).click()
  await expect(page).toHaveURL(/settings$/)
  expect(api.calls).toHaveLength(0)
})

test.describe('手机追问', () => {
  test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } })
  test('窄屏触控发送、多行回复、停止追问', async ({ api, page }, info) => {
    await setup(page, api.url, 'manual', true)
    await page.getByText('AI 解析此题').tap()
    finish(await request(api.calls, 1), '## 核心考点\n换元积分。')
    const panel = page.locator('.ai-panel')
    const input = panel.getByLabel('追问内容')
    await input.fill('为什么上限要改变？')
    await panel.getByText('发送', { exact: true }).tap()
    const reply = await request(api.calls, 2)
    reply.res.write(event('代入上限 $x=1$。'))
    await expect(panel.locator('.ai-reply .katex')).toHaveCount(1)
    await page.getByText('停止生成').tap()
    await expect.poll(() => reply.res.destroyed).toBe(true)
    await expect(input).toHaveValue('为什么上限要改变？')
    await panel.getByText('发送', { exact: true }).tap()
    finish(await request(api.calls, 3), '因为 $u=1+x^2$。\n\n代入 $x=1$，得到 $u=2$。')
    await expect(input).toHaveValue('')
    await expect(panel.locator('.ai-reply .katex')).toHaveCount(3)
    await panel.evaluate(el => el.scrollIntoView({ block: 'center' }))
    await panel.screenshot({ path: info.outputPath('phone-ai.png') })
    for (const width of [320, 360, 390, 768]) {
      await page.setViewportSize({ width, height: 844 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    }
  })
})
