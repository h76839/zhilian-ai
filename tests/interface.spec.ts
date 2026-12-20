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
