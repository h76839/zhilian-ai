import { expect, test } from '@playwright/test'

test('首页搜索快捷键、日历练习统计与收藏夹入口', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.bank')).toBeVisible()
  const search = page.getByRole('textbox', {name: '搜索题库'})
  await page.keyboard.press('Control+k')
  await expect(search).toBeFocused()
  await search.fill('不匹配的关键词')
  await expect(page.locator('.bank')).toHaveCount(0)
  await search.press('Escape')
  await expect(search).not.toBeFocused()
  await expect(page.locator('.bank')).toHaveCount(1)
  await page.getByText('顺序刷题').click()
  await page.getByLabel('收藏', {exact: true}).click()
  await page.locator('.option').first().click()
  await expect(page.getByText('回答错误')).toBeVisible()
  await page.getByRole('link', {name: '题库首页'}).click()
  const calendar = page.getByLabel('学习日历')
  await expect(calendar).toContainText('今日答题 1 次')
  await expect(calendar.locator('.studied')).toHaveCount(1)
  await calendar.getByLabel('上个月').click()
  await expect(calendar.locator('.studied')).toHaveCount(0)
  await calendar.getByText('今天').click()
  await expect(calendar).toContainText('今日答题 1 次')
  await page.getByRole('link', {name: '收藏夹'}).click()
  await expect(page.getByText('当前共有 1 道收藏题')).toBeVisible()
})

test('窄屏与平板的练习栏、导入页和空列表没有横向溢出', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.bank')).toBeVisible()
  for (const route of ['/practice/1', '/wrong', '/wrong?source=favorite', '/import']) {
    await page.goto(route)
    await expect(page.locator('.panel').first()).toBeVisible()
    for (const width of [320, 375, 768, 1088]) {
      await page.setViewportSize({ width, height: 812 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
      if (route.startsWith('/practice')) {
        expect(await page.getByLabel('练习进度').evaluate(el => el.clientHeight)).toBeLessThan(25)
      }
    }
  }
})

test('检索简介和题目标签，跨月查看时保留今日统计', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.bank')).toHaveCount(1)
  await expect(page.locator('footer a')).toHaveAttribute('href', 'https://github.com/h76839/zhilian-ai')
  await expect(page.locator('footer')).not.toContainText('@')
  await page.evaluate(async () => {
    const path = '/src/db/database.ts'
    const { db }: typeof import('../src/db/database') = await import(path)
    const now = new Date()
    const previous = new Date(now.getFullYear(), now.getMonth() - 1, 14, 12)
    const bankId = await db.banks.add({ name: '核对样卷', description: '仅作测试', createdAt: +now, updatedAt: +now })
    const questionId = await db.questions.add({
      bankId, tags: ['Chapter-24'], type: 'single', stem: '标签测试题', answer: ['B'],
      createdAt: +now, isFavorite: false, consecutiveCorrect: 0, wrongCount: 0
    })
    const record = { bankId, questionId, userAnswer: ['B'], isCorrect: true, answeredAt: +now }
    await db.answerRecords.bulkAdd([record, { ...record, isCorrect: false }, { ...record, answeredAt: +previous }])
  })
  const search = page.getByRole('textbox', { name: '搜索题库' })
  await page.keyboard.press('Meta+k')
  await expect(search).toBeFocused()
  for (const query of ['样卷', '仅作测试', ' chapter-2 ']) {
    await search.fill(query)
    await expect(page.locator('.bank')).toHaveCount(1)
    await expect(page.locator('.bank h3')).toContainText('核对样卷')
  }
  await search.press('Escape')
  await expect(search).not.toBeFocused()
  await expect(page.locator('.bank')).toHaveCount(2)
  const calendar = page.getByLabel('学习日历')
  await expect(calendar.locator('[aria-current=date].studied')).toHaveCount(1)
  await calendar.getByLabel('上个月').click()
  await expect(calendar.locator('.studied')).toHaveText('14')
  await calendar.locator('.studied').click()
  await expect(calendar).toContainText('14 日答题 1 次')
  await expect(calendar).toContainText('今日答题 2 次')
  await expect(calendar).toContainText('今日正确率 50%')
  await calendar.getByLabel('下个月').click()
  await expect(calendar.locator('[aria-current=date].studied')).toHaveCount(1)
  await calendar.getByLabel('下个月').click()
  await calendar.getByRole('button', { name: '今天' }).click()
  await expect(calendar.locator('[aria-current=date]')).toHaveAttribute('aria-pressed', 'true')
})

test('不同分屏宽度下的三个笔具无溢出，按钮完整可点', async ({ page }) => {
  await page.goto('/')
  await page.getByText('顺序刷题').click()
  await page.getByRole('button', { name: '草稿纸', exact: true }).click()
  const pad = page.locator('.scratchpad')
  for (const tool of ['钢笔', '荧光笔', '整笔橡皮擦']) {
    await pad.getByRole('button', { name: tool, exact: true }).click()
    for (const [width, height] of [[320,568], [390,844], [768,1024], [844,390], [960,640], [1024,768], [1280,800], [1440,900]]) {
      await page.setViewportSize({ width, height })
      const problems = await pad.evaluate(panel => {
        const errors = []
        const bounds = panel.getBoundingClientRect()
        for (const node of panel.querySelectorAll('button')) {
          const rect = node.getBoundingClientRect()
          if (rect.width < 44 || rect.height < 44 || rect.left < bounds.left || rect.right > bounds.right ||
            rect.top < bounds.top || rect.bottom > bounds.bottom) errors.push(node.title || node.ariaLabel)
        }
        for (const node of [panel, ...panel.querySelectorAll('.ink-tools, .paper-heading, .ink-row'), document.documentElement]) {
          if (node.scrollWidth > node.clientWidth) errors.push(node.className)
        }
        return errors
      })
      expect(problems, tool + ' ' + width).toEqual([])
    }
  }
})
