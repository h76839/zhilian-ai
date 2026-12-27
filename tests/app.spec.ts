import { test, expect } from '@playwright/test'

const sample = '示例题库：数学与计算机基础'

test('题库初始化、收藏、Blob、错题统计和路由', async ({ page }, info) => {
  await page.goto('/')
  await expect(page.getByText(sample)).toBeVisible()
  await page.screenshot({ path: info.outputPath('desktop.png') })
  const data = await page.evaluate(async () => {
    const path = '/src/db/database.ts'
    const { db, seedSampleBank }: typeof import('../src/db/database') = await import(path)
    await Promise.all([seedSampleBank(), seedSampleBank()])
    const questions = await db.questions.toArray()
    const q = questions[0]
    await db.questions.update(q.id!, { isFavorite: true, wrongCount: 2 })
    const favorites = await db.questions.where('isFavorite').equals(1).toArray()
    const imageId = await db.images.add({
      bankId: q.bankId, createdAt: Date.now(), mimeType: 'image/png',
      blob: new Blob([Uint8Array.of(137, 80, 78, 71)], { type: 'image/png' }),
    })
    const blob = (await db.images.get(imageId))!.blob
    const chat = { questionId: q.id!, messages: [], updatedAt: Date.now() }
    await db.aiChats.add(chat)
    const rejectedDuplicate = await db.aiChats.add(chat).then(() => false, () => true)
    return {
      tables: db.tables.map(t => t.name).sort(), count: await db.banks.count(),
      types: questions.map(q => q.type), formula: q.stem.includes('\\int'),
      favorites: favorites.map(x => x.isFavorite), rejectedDuplicate,
      image: [blob.type, blob.size],
    }
  })
  expect(data).toEqual({
    tables: ['aiChats', 'annotations', 'answerRecords', 'banks', 'images', 'questions'], count: 1,
    types: ['single', 'multiple', 'judge', 'short', 'single', 'multiple'], formula: true, favorites: [true],
    image: ['image/png', 4], rejectedDuplicate: true,
  })
  await expect(page.locator('.bank-stats')).toContainText('错题 1 道')
  await page.getByText('顺序刷题').click()
  await expect(page).toHaveURL(/practice\/1\?mode=sequential$/)
  await page.getByRole('link', { name: '错题本' }).click()
  await expect(page.getByText('当前共有 1 道错题')).toBeVisible()
  await page.getByRole('link', { name: '导入题库' }).click()
  await expect(page.getByText(/Word、PDF、Excel、TXT/)).toBeVisible()
  await page.getByRole('link', { name: '题库首页' }).click()
  await expect(page.getByText(sample)).toBeVisible()
  await page.evaluate(async () => {
    const path = '/src/db/database.ts'
    const { db }: typeof import('../src/db/database') = await import(path)
    await db.questions.clear()
    await db.banks.clear()
  })
  await page.getByRole('button', { name: '生成示例题库' }).click()
  await expect(page.getByText(sample)).toBeVisible()
})

test('API 配置、保存、成功和错误提示', async ({ page }, info) => {
  await page.goto('/settings')
  await page.screenshot({ path: info.outputPath('settings.png') })
  const url = page.getByLabel('Base URL', { exact: true })
  const key = page.getByLabel('API Key', { exact: true })
  await expect(url).toHaveValue('https://api.openai.com/v1')
  await expect(page.getByLabel(/解析模型 Chat/)).toHaveValue('gpt-4o-mini')
  await expect(page.getByLabel('手动点击解析')).toBeChecked()
  await url.fill('https://quiz.test/v1///chat/completions///')
  await key.fill('test-only-token')
  await expect(key).toHaveAttribute('type', 'password')
  await page.getByLabel('显示密钥').click()
  await expect(key).toHaveAttribute('type', 'text')
  await page.getByLabel('隐藏密钥').click()
  await page.getByLabel(/解析模型 Chat/).fill('my-chat')
  await page.getByLabel('仅答错自动解析').check()
  await page.getByLabel('错题自动移出阈值').fill('5')
  const testButton = page.getByRole('button', { name: '测试 API 连通性' })
  const endpoint = 'https://quiz.test/v1/chat/completions'
  let status = 200
  await page.route(endpoint, async route => {
    expect(route.request().method()).toBe('POST')
    expect(route.request().headers()['authorization']).toBe('Bearer test-only-token')
    expect(route.request().postDataJSON()).toMatchObject({ model: 'my-chat', max_tokens: 16 })
    if (status === 0) return route.abort()
    if (status === 200) await expect(page.getByText('正在测试…')).toBeVisible()
    await route.fulfill({ status, json: status === 200
      ? { choices: [{ message: { content: 'OK' } }] }
      : { error: { message: '模拟服务错误' } } })
  })
  await testButton.click()
  await expect(page.getByRole('status')).toHaveText(/连接成功.*\d+ ms.*OK/)
  await page.getByText('保存设置').click()
  await expect(page.getByText('设置已保存')).toBeVisible()
  await page.reload()
  await expect(url).toHaveValue('https://quiz.test/v1')
  await expect(page.getByLabel('仅答错自动解析')).toBeChecked()
  await expect(page.getByLabel('错题自动移出阈值')).toHaveValue('5')
  await expect(page.getByLabel(/Vision Model/)).toHaveAttribute('placeholder', '留空使用 my-chat')
  for (status of [401, 404, 0]) {
    await testButton.click()
    await expect(page.getByRole('status')).toContainText(status ? 'HTTP ' + status : 'CORS')
  }
})

test.describe('触屏布局', () => {
  test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } })
  test('手机导航和表单', async ({ page }, info) => {
    await page.goto('/')
    await expect(page.getByText(sample)).toBeVisible()
    await page.screenshot({ path: info.outputPath('mobile.png') })
    await expect(page.locator('.mobile-header')).toBeVisible()
    await page.getByRole('link', { name: 'AI 与系统设置' }).tap()
    await page.screenshot({ path: info.outputPath('mobile-settings.png'), fullPage: true })
    await page.getByLabel(/Vision Model/).fill('vision-model')
    await page.getByText('保存设置').tap()
    await expect(page.getByText('设置已保存')).toBeVisible()
    await page.reload()
    await expect(page.getByLabel(/Vision Model/)).toHaveValue('vision-model')
    for (const width of [320, 360, 390, 768, 1024]) {
      await page.setViewportSize({ width, height: 800 })
      for (const path of ['/', '/settings']) {
        await page.goto(path)
        await expect(page.locator(path === '/' ? '.bank' : 'form')).toBeVisible()
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
      }
    }
  })
})

test('DeepSeek 教程可在手机上阅读，查看后可测试及保存', async ({ page }, info) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.route('https://api.deepseek.com/**', async route => {
    expect(route.request().url()).toBe('https://api.deepseek.com/chat/completions')
    expect(route.request().postDataJSON()).toMatchObject({ model: 'deepseek-flash', thinking: { type: 'disabled' } })
    await route.fulfill({ json: { choices: [{ message: { content: 'OK' } }] } })
  })
  await page.goto('/settings')
  await page.setViewportSize({ width: 360, height: 740 })
  await page.getByRole('button', { name: 'DeepSeek 新手教程' }).click()
  const guide = page.getByRole('dialog', { name: 'DeepSeek 新手教程' })
  await expect(guide.getByRole('link', { name: /sign_in/ })).toHaveAttribute('href', 'https://platform.deepseek.com/sign_in')
  await expect(guide.getByRole('link', { name: /API keys/ }).first()).toHaveAttribute('href', 'https://platform.deepseek.com/api_keys')
  await expect(guide).toContainText('deepseek-flash')
  await expect.poll(() => guide.locator('img').evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  expect(await guide.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await guide.getByRole('button', { name: '关闭' }).click()
  await expect(page.getByLabel('Base URL', { exact: true })).toHaveValue('https://api.openai.com/v1')
  await page.getByLabel('Base URL', { exact: true }).fill('https://api.deepseek.com')
  await page.getByLabel('API Key', { exact: true }).fill('masked-example-for-this-guide-only')
  await page.getByLabel(/解析模型 Chat/).fill('deepseek-flash')
  await page.setViewportSize({ width: 1360, height: 1000 })
  await page.locator('.settings-form').screenshot({ path: info.outputPath('deepseek-settings.png') })
  await page.getByRole('button', { name: '测试 API 连通性' }).click()
  await expect(page.getByText(/连接成功/)).toBeVisible()
  await page.getByRole('button', { name: '保存设置' }).click()
  await expect(page.getByText('设置已保存')).toBeVisible()
  await page.reload()
  await expect(page.getByLabel(/解析模型 Chat/)).toHaveValue('deepseek-flash')
})

test('五千道题的索引统计与持久化', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText(sample)).toBeVisible()
  await page.evaluate(async () => {
    const path = '/src/db/database.ts'
    const { db }: typeof import('../src/db/database') = await import(path)
    const bankId = await db.banks.add({ name: '批量测试', createdAt: Date.now(), updatedAt: Date.now() })
    await db.questions.bulkAdd(Array.from({ length: 5000 }, (_, i) => ({
      bankId, type: 'short' as const, stem: '测试题 ' + i, answer: [String(i)],
      isFavorite: i % 2 === 0, wrongCount: i % 10 === 0 ? 3 : 0,
      consecutiveCorrect: 0, createdAt: Date.now(),
    })))
  })
  await page.reload()
  await expect(page.locator('.bank').filter({ hasText: '批量测试' })).toContainText('共 5000 题错题 500 道')
  await expect(page.locator('.metrics')).toContainText('5006')
  await page.getByRole('link', { name: '错题本' }).click()
  await expect(page.getByText('当前共有 500 道错题')).toBeVisible()
})
