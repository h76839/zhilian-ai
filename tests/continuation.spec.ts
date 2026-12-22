import { expect, test } from '@playwright/test'
import { detectAnswerLines, parseAnswerKeyText } from '../src/services/answerMatcher'
import { assembleImport } from '../src/services/answerBackfill'
import { safeParseQuestionsJson, normalizeDraft } from '../src/services/importParser'
import { detectColumns, sheetDrafts } from '../src/services/fileExtractors'
import { fillMissingAnswersWithAI } from '../src/services/answerAiSolver'
import { defaults } from '../src/services/settings'

test('表格和 JSON 保留多空顺序、题型和名词标签，分离答案按题型回填', async () => {
  const headers = ['题型','题干','答案','标签']
  const rows = [['填空','甲（ ）乙___','a；a',''],['填空题','原样','DNA',''],
    ['名词解释','名词','解释','术语'], ['论述题','材料','要点','论述题']]
  expect(parseAnswerKeyText('填空题答案\n1. RNA；pH\n2. 水')).toEqual({'1':['RNA','pH'],'2':['水']})
  expect(detectAnswerLines('填空题\n1. 这是___。').blocks).toHaveLength(0)
  const drafts = sheetDrafts({headers, mapping:detectColumns(headers), rows})
  expect(drafts.map(q=>q.type)).toEqual(['fill','fill','short','short'])
  expect(drafts[0].answer).toEqual(['a','a'])
  expect(drafts[1].answer).toEqual(['DNA'])
  expect(drafts[2].tags).toEqual(['术语','名词解释'])
  expect(drafts[3].tags).toEqual(['论述题'])
  expect(normalizeDraft({stem:'选出（ ）', options:['甲','乙'], answer:'A'}).type).toBe('single')
  expect(normalizeDraft({stem:'甲是____'}).type).toBe('fill')
  const result = safeParseQuestionsJson(JSON.stringify({
    questions:['short','fill','fill','fill'].map((type,i)=>({stem:'题'+i,sourceNumber:String(i||1),type})),
    answerBlocks:['short','fill','short','any'].map((targetType,i)=>({targetType,
      items:[{sourceNumber:String(i||1),answer:['text'+i]}]})),
  }))
  const review = assembleImport([{chunkIndex:0,...result}])
  expect(review.questions.map(q=>q.answer)).toEqual([['text0'],['text1'],['text2'],['text3']])
  expect(review.questions.flatMap(q=>q.warnings)).toEqual([])
  const q = normalizeDraft({type:'fill',stem:'____ 与 ____'})
  const original = globalThis.fetch
  try {
    globalThis.fetch = async () => Response.json({choices:[{message:{content:JSON.stringify([
      {tempId:q.tempId,answer:['pH','pH'],officialExplanation:'ignore'},
    ])}}]})
    await fillMissingAnswersWithAI([q],{...defaults,apiKey:'fake'})
    expect(q).toMatchObject({answer:['pH','pH'],warnings:[],answerSource:'ai_inferred',officialExplanation:''})
  } finally {globalThis.fetch=original}
})

test('移动深色模式下多空导入、自评、历史错题、收藏、仅看错题和单轮重置', async ({page})=>{
  await page.setViewportSize({width:360,height:780})
  await page.emulateMedia({colorScheme:'dark'})
  await page.goto('/import')
  await page.getByText('手动粘贴 JSON').click()
  await page.getByLabel('题目 JSON').fill(JSON.stringify([
    {type:'fill',stem:'一加一是（ ），二加二是____。',answer:['2','4']},
    {type:'填空题',stem:'二加一是___。',answer:['3']},
    {type:'论述题',stem:'论述题：试述',answer:['内容']},
  ]))
  await page.getByText('开始解析').click()
  const filter = page.getByRole('group',{name:'按题型筛选'})
  await filter.getByText('填空 (2)').click()
  await expect(page.locator('.draft-row')).toHaveCount(2)
  await page.getByLabel('编辑第 1 题').click()
  await expect(page.getByLabel('题型',{exact:true})).toHaveValue('fill')
  await expect(page.getByLabel('答案',{exact:true})).toHaveValue('2\n4')
  await page.getByLabel('题库名称').fill('多空题库')
  await page.getByRole('button',{name:'确认入库'}).click()
  const bank = page.locator('.bank').filter({hasText:'多空题库'})
  await bank.getByText('填空 (2)').click()
  await expect(page).toHaveURL(/type=fill/)
  await page.getByLabel('第 1 空').fill('2')
  await page.getByLabel('第 2 空').fill('5')
  await page.reload()
  await expect(page.getByLabel('第 2 空')).toHaveValue('5')
  await page.getByLabel('收藏',{exact:true}).click()
  await page.getByText('核对参考答案').click()
  await page.getByText('我答错了').click()
  await expect(page.getByText('历史错题 · 曾错 1 次')).toBeVisible()
  await page.getByText('下一题',{exact:true}).click()
  await page.getByLabel('返回列表').click()
  await bank.getByRole('link',{name:/继续刷题.*2 \/ 2/}).click()
  await expect(page.getByLabel('练习进度')).toHaveText('2 / 2')
  await page.getByLabel('答题卡').click()
  await expect(page.locator('.number-cell.past-wrong.failure')).toHaveCount(1)
  await page.getByText('重置进度').click()
  await page.getByText('确认重置').click()
  await expect(page.getByLabel('练习进度')).toHaveText('1 / 2')
  await expect(page.getByLabel('第 1 空')).toHaveValue('')
  await page.getByLabel('答题卡').click()
  await expect(page.locator('.number-cell.past-wrong:not(.failure)')).toHaveCount(1)
  await page.getByRole('dialog').getByLabel('关闭').click()
  await filter.getByText('仅看错题 (1)').click()
  await expect(page.getByLabel('练习进度')).toHaveText('1 / 1')
  await filter.getByText('仅看错题 (1)').click()
  await expect(page.getByLabel('练习进度')).toHaveText('1 / 2')
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
  const data=await page.evaluate(async()=>{
    const path='/src/db/database.ts'
    const {db}: typeof import('../src/db/database') = await import(path)
    return (await db.answerRecords.toArray()).map(r=>r.userAnswer)
  })
  expect(data).toEqual([['2','5']])
  const restored = await page.evaluate(async () => {
    const path = '/src/services/backupService.ts'
    const backup: typeof import('../src/services/backupService') = await import(path)
    return backup.parseBackupJson(await backup.exportBackupJson()).questions.map(q=>[q.type,q.answer,q.tags])
  })
  expect(restored).toContainEqual(['fill',['2','4'],[]])
  expect(restored).toContainEqual(['short',['内容'],['论述题']])
  await page.getByRole('link',{name:'错题本'}).click()
  await filter.getByText('填空 (1)').click()
  await page.getByText('一键开始错题重做').click()
  await expect(page).toHaveURL(/practice\/wrong\?type=fill/)
  await page.getByLabel('返回列表').click()
  await page.getByText('我的收藏').click()
  await filter.getByText('填空 (1)').click()
  await page.getByText('专练收藏题').click()
  await expect(page).toHaveURL(/source=favorite&type=fill/)
  await expect(page.getByLabel('第 2 空')).toBeVisible()
})

test('随机序列按 ID 恢复，增删题不串位，筛选进度独立', async ({page})=>{
  await page.goto('/')
  await page.getByText('随机刷题').click()
  await expect(page.getByLabel('练习进度')).toHaveText('1 / 6')
  const card=page.getByLabel('答题卡')
  await card.click()
  await page.locator('.number-cell').nth(3).click()
  await expect(page.getByLabel('练习进度')).toHaveText('4 / 6')
  const stem=await page.locator('.stem').innerText()
  const order=()=>page.evaluate(()=>{
    const key=Object.keys(localStorage).find(k=>k.includes(':random:all:'))!
    return JSON.parse(localStorage.getItem(key)!).questionOrderIds as number[]
  })
  const previous=await order()
  await page.getByRole('group',{name:'按题型筛选'}).getByText(/单选/).click()
  await expect(page.getByLabel('练习进度')).toHaveText(/^1 \//)
  await page.getByRole('group',{name:'按题型筛选'}).getByText(/全部/).click()
  await expect(page.getByLabel('练习进度')).toHaveText('4 / 6')
  await page.reload()
  await expect(page.locator('.stem')).toHaveText(stem,{useInnerText:true})
  expect(await order()).toEqual(previous)
  const added=await page.evaluate(async id=>{
    const path='/src/db/database.ts'
    const {db}: typeof import('../src/db/database')=await import(path)
    const q=await db.questions.get(id)
    await db.questions.delete(id)
    return db.questions.add({...q!,id:undefined,stem:'新增'})
  }, previous[0])
  await page.reload()
  await expect(page.getByLabel('练习进度')).toHaveText('3 / 6')
  await expect(page.locator('.stem')).toHaveText(stem,{useInnerText:true})
  expect(await order()).toEqual([...previous.slice(1),added])
})
