import { expect, test, type Page } from '@playwright/test'
import { assembleImport } from '../src/services/answerBackfill'
import { safeParseQuestionsJson } from '../src/services/importParser'
import { answerFocus, auditPaper, insertMissing, planAlignment } from '../src/services/paperAudit'
import { partitionExamText } from '../src/services/structuredText'

const q = (n: number, stem: string, startsPaper = false) => ({
  sourceNumber:String(n), type:'single', options:['甲','乙','丙','丁','戊'], stem, startsPaper,
})
const keys = (afterQuestion:number, letters:string) => ({
  targetType:'choice', afterQuestion, items:[...letters].map((s,i)=>({sourceNumber:String(i+1),answer:[s]})),
})
const data = {
  questions:[q(1,'甲卷一'), q(3,'甲卷三'), {...q(1,'乙卷一',true),paperTitle:'对照卷'}, q(2,'乙卷二'), q(3,'乙卷三')],
  answerBlocks:[keys(2,'ABC'),keys(5,'EDA')],
}
function review(input: object) {
  return assembleImport([{chunkIndex:0, ...safeParseQuestionsJson(JSON.stringify(input))}])
}

test('按卷核对同题号、缺题、重号及数量异常的原表，不污染原题', () => {
  const result = review(data)
  const [first,second] = result.papers
  expect(result.papers.length).toBe(2)
  expect(second.title).toContain('对照卷')
  const a = auditPaper(first,result.questions)
  expect(a[1].issues).toContain('有答案无题目')
  expect(a[1].refs[0].answer).toEqual(['B'])
  expect(auditPaper(second,result.questions).every(row=>!row.issues.length)).toBeTruthy()
  expect(planAlignment(a,'single',1,3,'ABC').error).toContain('第 2 题')
  const inserted = insertMissing(result.questions,first,a[1])
  expect(inserted.next[1].answer).toEqual(['B'])
  expect(inserted.next[1].warnings).toContain('题干为空')
  expect(result.questions).toHaveLength(5)
  const dup = review([q(1,'同卷一'),q(1,'同卷一重'),q(3,'同卷三'),{...q(2,'其他组'),type:'judge'}])
  expect(auditPaper(dup.papers[0],dup.questions)[0].issues).toContain('题号重复')
  const text='参考答案\n1-5ABCDA\n6-10\nABCDEE\n11-15ACDBD'
  const section=partitionExamText(text)[0]
  if (!('result' in section)) throw new Error('未能读取原表')
  const gaps = assembleImport([{chunkIndex:0,...safeParseQuestionsJson(JSON.stringify([q(5,'第5题'),q(11,'第11题')]))},
    {chunkIndex:1,...section.result}])
  const rows = auditPaper(gaps.papers[0],gaps.questions)
  expect(rows.find(r=>r.number===6)?.suspect?.raw).toContain('ABCDEE')
  expect(rows.find(r=>r.number===6)?.issues).toContain('疑似缺题')
  expect(gaps.sources[0].text).toBe(text)
})

test('同卷不同题型分别核对，范围平移保留空位，异常序列不写入', () => {
  const result=review({...data,questions:[...data.questions,{...q(1,'同号判断'),type:'judge',answer:['true']}]})
  const rows=auditPaper(result.papers[1],result.questions)
  const changes=planAlignment(rows,'single',1,3,'DAC').changes
  expect(changes.map(q=>q.answer)).toEqual([['D'],['A'],['C']])
  expect(changes.every(q=>q.paperIndex===1 && q.type==='single')).toBeTruthy()
  expect(planAlignment(rows,'single',1,3,'D A -').changes[2].warnings).toContain('缺答案')
  for (const s of ['A B','A B CD','FFF']) expect(planAlignment(rows,'single',1,3,s).error).toBeTruthy()
  expect(planAlignment(rows,'judge',1,1,'错').changes[0].answer).toEqual(['B'])
  expect(result.questions[2].answer).toEqual(['E'])
})

test('连续位移只标疑点，原文定位到对应的答案行', () => {
  const changed = review({ questions: [...'BCDA'].map((s,i)=>({...q(i+1,'题'+i),answer:[s]})), answerBlocks:[keys(4,'ABCD')] })
  const rows = auditPaper(changed.papers[0],changed.questions)
  expect(rows[0].shift).toEqual({start:1,end:3,distance:1})
  expect(rows[2].issues).toContain('疑似答案错位')
  expect(changed.questions[0].answer).toEqual(['B'])
  expect(answerFocus('原文 ABC\n1-2 AB\n3-4\nCD', rows[2])).toBe('3-4\nCD')
})

async function open(page: Page){
  await page.goto('/import')
  await page.getByText('手动粘贴 JSON').click()
  await page.getByLabel('题目 JSON').fill(JSON.stringify(data,null,2))
  await page.getByRole('button',{name:'开始解析'}).click()
  await page.getByRole('button',{name:'分卷核对'}).click()
}
test('分卷核对原文、补录断号、预览修改、撤销和跨卷保护',async({page},info)=>{
  await open(page)
  const dialog=page.getByRole('dialog')
  await dialog.getByRole('button',{name:'缺题 1'}).click()
  await dialog.getByRole('button',{name:'补录第 2 题'}).click()
  await expect(page.getByLabel('原题号',{exact:true})).toHaveValue('2')
  await expect(page.getByLabel('答案',{exact:true})).toHaveValue('B')
  await page.getByLabel('题干',{exact:true}).fill('甲卷补题')
  await page.getByRole('button',{name:'对照原文'}).click()
  await dialog.getByLabel('核对试卷').selectOption('1')
  await dialog.getByRole('button',{name:'核对单选题 1',exact:true}).click()
  await expect(dialog.locator('mark')).toHaveText('乙卷一')
  await dialog.getByRole('button',{name:'调整答案'}).click()
  await dialog.getByLabel('结束题号').fill('3')
  await dialog.getByRole('button',{name:'前移一题'}).click()
  await expect(dialog.getByLabel('答案序列')).toHaveValue('D A -')
  await dialog.getByRole('button',{name:'确认修改 3 题'}).click()
  await expect(dialog.getByRole('button',{name:'缺答案 1'})).toBeVisible()
  await dialog.getByRole('button',{name:'撤销调整'}).click()
  await expect(dialog.getByRole('button',{name:'缺答案 0'})).toBeVisible()
  await dialog.getByRole('button',{name:'调整答案'}).click()
  await dialog.getByLabel('答案序列').fill('C')
  await dialog.getByRole('button',{name:'确认修改 1 题'}).click()
  await expect(dialog.getByText('与原答案不同').first()).toBeVisible()
  await page.screenshot({path:info.outputPath('audit.png')})
  await dialog.getByLabel('关闭').click()
  await page.getByLabel('预览试卷').selectOption('1')
  await expect(page.locator('.draft-row').first()).toContainText('答案　C')
  await page.getByLabel('预览试卷').selectOption('0')
  await expect(page.locator('.draft-row').first()).toContainText('答案　A')
})
test('窄屏核对原文和仅在本卷匹配',async({page},info)=>{
  await page.setViewportSize({width:360,height:790})
  await open(page)
  const dialog=page.getByRole('dialog')
  await dialog.getByLabel('核对试卷').selectOption('1')
  await dialog.getByLabel('核对题号或题干').fill('2')
  await expect(dialog.locator('mark')).toHaveText('乙卷二')
  expect(await dialog.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  await page.screenshot({path:info.outputPath('audit-mobile.png')})
  await dialog.getByLabel('关闭').click()
  await page.getByLabel('预览试卷').selectOption('1')
  await page.getByRole('button',{name:'匹配分离答案'}).click()
  await page.getByLabel('答案文本').fill('1.B')
  await page.getByRole('button',{name:'确认回填'}).click()
  await expect(page.locator('.draft-row').first()).toContainText('答案　B')
  await page.getByLabel('预览试卷').selectOption('0')
  await expect(page.locator('.draft-row').first()).toContainText('答案　A')
})
