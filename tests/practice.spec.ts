import { test, expect, type Page } from '@playwright/test'

async function start(page: Page, mode = '顺序刷题') {
  await page.goto('/')
  await page.getByText(mode, { exact: true }).click()
  await expect(page.getByLabel('练习进度')).toHaveText('1 / 6')
}

async function records(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/db/database.ts'
    const { db }: typeof import('../src/db/database') = await import(path)
    return (await db.answerRecords.toArray()).map(r => [r.userAnswer, r.isCorrect])
  })
}

test('公式、键盘、四种题型、答题卡与已刷进度', async ({ page }, info) => {
  await start(page)
  await expect(page.locator('.stem .katex-display')).toHaveCount(1)
  await expect(page.locator('.option .katex')).toHaveCount(4)
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: info.outputPath('practice.png') })
  await page.keyboard.press('s')
  await expect(page.getByLabel('取消收藏')).toBeVisible()
  await page.keyboard.press('1')
  await expect(page.getByText('回答错误')).toBeVisible()
  await page.getByText('AI 解析此题').click()
  await expect(page.getByRole('alert')).toContainText('请先填写 API Key')
  await expect(page.getByText('前往设置')).toHaveAttribute('href', '/settings')
  await page.keyboard.press('Enter')
  await expect(page.getByText('多选题')).toBeVisible()
  await expect(page.locator('.stem .katex')).toHaveCount(1)
  for (const key of ['d', '1', '3', '3', 'b', 'Enter']) await page.keyboard.press(key)
  await expect(page.getByText('回答正确')).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByText('判断题')).toBeVisible()
  await page.keyboard.press('a')
  await expect(page.getByText('回答正确')).toBeVisible()
  await page.keyboard.press('Enter')
  const answer = page.getByLabel('你的答案')
  await answer.fill('5、7、3')
  await answer.press('s')
  await answer.press('ArrowLeft')
  await expect(answer).toHaveValue('5、7、3s')
  await page.getByText('核对参考答案').click()
  expect(await records(page)).toHaveLength(3)
  await page.getByText('我答错了').click()
  await expect(page.getByText('回答错误')).toBeVisible()
  await page.getByLabel('答题卡').click()
  await expect(page.locator('.number-cell.failure')).toHaveCount(2)
  await expect(page.locator('.number-cell.success')).toHaveCount(2)
  await expect(page.locator('.number-cell[aria-current]')).toHaveText('4')
  await page.keyboard.press('ArrowRight')
  await page.getByRole('dialog').getByText('1', { exact: true }).click()
  await expect(page.getByText('回答错误')).toBeVisible()
  await page.keyboard.press('2')
  const results = await records(page)
  expect(results).toEqual([[['A'], false], [['D', 'A', 'B'], true], [['A'], true], [['5、7、3s'], false]])
  await page.getByLabel('返回列表').click()
  await expect(page.locator('.bank-stats')).toContainText('已刷 4 / 6')
  await expect(page.locator('.bank-stats')).toContainText('错题 2 道')
})

test('错题、收藏、连续正确阈值及手动移除', async ({ page }, info) => {
  await start(page)
  await page.getByLabel('收藏', { exact: true }).click()
  await page.locator('.option').first().click()
  await expect(page.getByText('回答错误')).toBeVisible()
  await page.getByRole('link', { name: '错题本' }).click()
  await page.getByLabel('按题库筛选').selectOption('1')
  await expect(page.getByText('当前共有 1 道错题')).toBeVisible()
  await expect(page.locator('article .katex-display')).toHaveCount(1)
  await page.screenshot({ path: info.outputPath('review.png') })
  for (let i = 1; i <= 3; i++) {
    await page.getByText('一键开始错题重做').click()
    await expect(page).toHaveURL(/practice\/wrong\?bankId=1/)
    await expect(page.getByLabel('练习进度')).toHaveText('1 / 1')
    await page.keyboard.press('b')
    await expect(page.getByText('回答正确')).toBeVisible()
    if (i === 3) await expect(page.getByRole('status')).toContainText('已连续答对 3 次')
    await page.getByLabel('返回列表').click()
  }
  await expect(page.getByText('当前共有 0 道错题')).toBeVisible()
  await page.getByText('我的收藏').click()
  await page.getByText('专练收藏题').click()
  await expect(page.getByText('收藏专练')).toBeVisible()
  await page.keyboard.press('d')
  await expect(page.getByText('回答错误')).toBeVisible()
  await page.getByLabel('返回列表').click()
  await page.getByText('取消收藏').click()
  await expect(page.getByText('当前共有 0 道收藏题')).toBeVisible()
  await page.getByRole('button', { name: '错题本' }).click()
  await page.getByText('移出错题本').click()
  await expect(page.getByText('当前共有 0 道错题')).toBeVisible()
  expect(await records(page)).toHaveLength(5)
})

test('背题不写记录，随机练习题目不重复，重置隔离其他题库', async ({ page }) => {
  await start(page, '背题模式')
  for (let i = 1; i <= 6; i++) {
    await expect(page.getByLabel('练习进度')).toHaveText(i + ' / 6')
    await expect(page.getByText('题库解析')).toBeVisible()
    await expect(page.locator('.katex-error')).toHaveCount(0)
    await page.keyboard.press('1')
    await page.keyboard.press('Enter')
  }
  await expect(page.getByText('本轮练习')).toBeVisible()
  expect(await records(page)).toEqual([])
  await page.getByRole('dialog').getByText('返回列表').click()
  await page.getByText('随机刷题').click()
  const stems = new Set()
  for (let i = 1; i <= 6; i++) {
    await expect(page.getByLabel('练习进度')).toHaveText(i + ' / 6')
    stems.add(await page.locator('.stem').textContent())
    if (i !== 6) await page.keyboard.press('ArrowRight')
  }
  expect(stems.size).toBe(6)
  await page.goto('/practice/1')
  await page.locator('.option').first().click()
  await expect(page.getByText('回答错误')).toBeVisible()
  await page.evaluate(async () => {
    const path = '/src/db/database.ts'
    const { db }: typeof import('../src/db/database') = await import(path)
    const bankId = await db.banks.add({ name: '其他题库', createdAt: Date.now(), updatedAt: Date.now() })
    const questionId = await db.questions.add({ type: 'judge', bankId, stem: '保留题', answer: ['A'],
      isFavorite: true, wrongCount: 1, consecutiveCorrect: 0, createdAt: Date.now() })
    await db.answerRecords.add({ bankId, questionId, userAnswer: ['B'], isCorrect: false, answeredAt: Date.now() })
  })
  await page.getByLabel('返回列表').click()
  await page.getByText('重置示例题库').click()
  await page.getByText('确认重置').click()
  await expect(page.getByText('已加载 6 道示例题。')).toBeVisible()
  await expect(page.locator('.bank').filter({ hasText: '其他题库' })).toContainText('错题 1 道')
  expect(await records(page)).toEqual([[['B'], false]])
})

test('代码块保留原文，配图预览和释放，显示缓存解析', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.bank')).toBeVisible()
  await page.evaluate(async () => {
    const path = '/src/db/database.ts'
    const { db }: typeof import('../src/db/database') = await import(path)
    const url = URL.revokeObjectURL
    URL.revokeObjectURL = value => {
      document.body.dataset.released = value
      url(value)
    }
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><circle cx="50" cy="50" r="40" fill="green"/></svg>'
    const blob = new Blob([svg], { type: 'image/svg+xml' })
    const imageId = await db.images.add({ bankId: 1, mimeType: blob.type, blob, createdAt: Date.now() })
    await db.questions.update(1, {
      imageIds: [imageId],
      stem: '行内公式 \\( x^2 \\) 和代码 `\\(x\\)`。\n\n```text\n\\[y\\]\n```\n\n\\[z^2\\]',
      aiExplanation: '**缓存解析**\n\n|变量|值|\n|---|---|\n|$x$|1|',
    })
  })
  await page.getByText('背题模式').click()
  await expect(page.locator('.stem .katex')).toHaveCount(2)
  await expect(page.locator('pre code')).toContainText('\\[y\\]')
  await expect(page.locator('p code')).toContainText('\\(x\\)')
  await expect(page.locator('.ai-panel table .katex')).toHaveCount(1)
  const src = await page.getByAltText('题目配图 1').getAttribute('src')
  await page.getByLabel('放大配图 1').click()
  await expect(page.getByRole('dialog').getByRole('img')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByText('下一题', { exact: true }).click()
  await expect(page.locator('body')).toHaveAttribute('data-released', src!)
})

test.describe('移动端练习', () => {
  test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } })
  test('左右滑动、手势阈值、触控多选、答题卡与窄屏公式', async ({ page }, info) => {
    await start(page)
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: info.outputPath('phone.png') })
    page.setDefaultTimeout(4000)
    const touch = await page.context().newCDPSession(page)
    async function swipe(x: number, dx: number, dy: number) {
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: 230 }] })
      for (let i = 1; i <= 8; i++) {
        await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx * i / 8, y: 230 + dy * i / 8 }] })
      }
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    }
    const progress = page.getByLabel('练习进度')
    await swipe(300, -50, 5)
    await expect(progress).toHaveText('1 / 6')
    await swipe(300, -180, 10)
    await expect(progress).toHaveText('2 / 6')
    await swipe(70, 150, -10)
    await expect(progress).toHaveText('1 / 6')
    await page.getByLabel('答题卡').tap()
    await page.getByRole('dialog').getByText('2', { exact: true }).tap()
    for (const i of [0, 1, 3]) await page.locator('.option').nth(i).tap()
    await page.getByText('提交答案').tap()
    await expect(page.getByText('回答正确')).toBeVisible()
    for (const width of [320, 360, 390, 768]) {
      await page.setViewportSize({ width, height: 800 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    }
  })
})
