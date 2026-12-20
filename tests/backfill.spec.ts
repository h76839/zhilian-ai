import { expect, test, type Page } from '@playwright/test'
import { assembleImport, autoBackfillAnswers, buildTimeline } from '../src/services/answerBackfill'
import { detectAnswerLines, maskOverlapAnswers, parseAnswerKeyText, supplementAnswerBlocks } from '../src/services/answerMatcher'
import { safeParseQuestionsJson, type TargetType } from '../src/services/importParser'
import { prepareJobs, runQueue } from '../src/services/importJobs'
import { defaults } from '../src/services/settings'

const question = (stem: string, type = 'single', sourceNumber = '1') =>
  ({ type, sourceNumber, stem, options: ['single', 'multiple'].includes(type) ? ['甲','乙','丙','丁','戊'] : [] })
const block = (targetType: TargetType, answer: string, afterQuestion?: number, sourceNumber = '1') =>
  ({ targetType, afterQuestion, items: [{ sourceNumber, answer: [answer], explanation: '原解析' + answer }] })
const chunk = (chunkIndex: number, questions: unknown[], answerBlocks: unknown[] = []) =>
  ({ chunkIndex, ...safeParseQuestionsJson(JSON.stringify({ questions, answerBlocks })) })

test('紧凑答案、无空格范围和判断连写按起始号展开', () => {
  for (const [start, letters] of [[1,'ABACDBBCEC'], [11,'CBCACBDACA'], [131,'ABADACBBCDE']] as const) {
    expect(parseAnswerKeyText(start + letters)).toEqual(Object.fromEntries([...letters].map((s,i) => [start+i,[s]])))
  }
  expect(parseAnswerKeyText('选择 1ABACDBBCEC 11CBCACBDACA')[20]).toEqual(['A'])
  expect(parseAnswerKeyText('1-5ACDBD\n6-10EABCD\n136-140CABED')).toMatchObject({
    1:['A'], 5:['D'], 6:['E'], 10:['D'], 136:['C'], 140:['D'],
  })
  expect(parseAnswerKeyText('1-5 对对对错对 6-10 对对错对错')).toEqual(
    Object.fromEntries([...'1110111010'].map((v,i) => [i+1, [String(v === '1')]])))
  expect(parseAnswerKeyText('1-5 √√√×√')).toEqual(parseAnswerKeyText('1-5 对对对错对'))
  expect(parseAnswerKeyText('1-5ACD\n6-9 √√×')).toEqual({})
  expect(parseAnswerKeyText('1. ABC')).toEqual({ 1:['A','B','C'] })
})

test('同号多套卷按块位置回填，旧数组和纯答案对象均兼容', () => {
  expect(safeParseQuestionsJson('[{"stem":"旧题"}]').answerBlocks).toEqual([])
  expect(safeParseQuestionsJson(JSON.stringify({answerBlocks:[block('any','A')]})).questions).toEqual([])
  const mixed = chunk(1, [{ ...question('第二套第一题'), startsPaper:true }, question('第二套判断','judge')],
    [block('choice','B',0), block('judge','false',2), block('single','C',2)])
  const first = chunk(0, [question('第一套第一题')])
  const {timeline} = buildTimeline([mixed, first])
  expect(timeline.map(item => item.docOrder)).toEqual([0,1,2,3,4,5])
  expect(timeline.map(item => item.chunkIndex)).toEqual([0,1,1,1,1,1])
  expect(autoBackfillAnswers(timeline.reverse())).toEqual({ matchedCount:3, unmatchedAnswerCount:0, remainingNoAnswerCount:0 })
  const result = assembleImport([mixed, first])
  expect(result.questions.map(q => q.answer)).toEqual([['B'],['C'],['B']])
  expect(result.questions.every(q => q.autoMatchedAnswer && !q.warnings.length)).toBe(true)
  expect(result.questions[1].officialExplanation).toBe('原解析C')
  expect(first.questions[0].answer).toEqual([])
})

test('仅向上查找最近未答同号题，choice、any、精确题型和原答案互不覆盖', () => {
  const q = [question('先单选'), question('后多选','multiple'), question('判断','judge'),
    { ...question('已有答案'), answer:['D'] }, question('论述题','论述')]
  const result = assembleImport([chunk(0,q), chunk(1,[],[
    block('choice','AC'), block('any','完整论述'), block('single','B'), block('choice','A'),
    block('judge','true'), block('short','无上方对应题',undefined,'2'),
  ]), chunk(2,[question('下方题目','填空','2')])])
  expect(result.questions.map(q => q.answer)).toEqual([['B'],['A','C'],['A'],['D'],['完整论述'],[]])
  expect(result.questions[3].autoMatchedAnswer).toBeUndefined()
  expect(result).toMatchObject({matchedCount:4,unmatchedAnswerCount:2,remainingNoAnswerCount:1})
})

test('跨卷保护与重叠边界，非相邻、窗口外、异题型、不同题干不合并', () => {
  const same = question('重复题干')
  for (const parts of [
    [chunk(0,[same]),chunk(2,[same])],
    [chunk(0,[same]),chunk(1,[{...same, startsPaper:true}])],
    [chunk(0,[same], [block('choice','A')]),chunk(1,[same])],
    [chunk(0,[same]),chunk(1,[question('不同题干')])],
    [chunk(0,[same]),chunk(1,[question('重复题干','judge')])],
    [chunk(0,[same,question('长'.repeat(500),'short','2')]),chunk(1,[same])],
    [chunk(0,[same]),chunk(1,[question('长'.repeat(500),'short','2'),same])],
    [chunk(0,[same]),{ ...chunk(1,[same]), overlapChars:0 }],
    [chunk(0,[same]),{ ...chunk(1,[same]), overlapText:'重叠区没有这道题' }],
  ]) expect(assembleImport(parts).duplicates).toBe(0)
  const big = chunk(0,Array.from({length:5000},(_,i) => question('题'+i,'single',String(i+1))),
    [{targetType:'choice',items:Array.from({length:5000},(_,i)=>({sourceNumber:String(i+1), answer:['A']}))}])
  expect(assembleImport([big]).matchedCount).toBe(5000)
})

test('纯答案分片本地提取，混合片按位置补漏，不重复回填', async () => {
  expect(maskOverlapAnswers('前文\n1-5ABCDE\n卷二')).not.toContain('ABCDE')
  const file = new File(['参考答案\n二、单选题答案\n1ABACDBBCEC\n11CBCACBDACA\n判断题答案\n1-5 对对对错对'], 'keys.txt')
  const signal = new AbortController().signal
  const jobs = await prepareJobs({files:[file],range:'',vision:false,keep:false,settings:defaults},signal,()=>{})
  await runQueue(jobs,3,signal,()=>{})
  expect(jobs[0].error).toBeUndefined()
  const result = jobs[0].result!
  expect(result.questions).toHaveLength(0)
  expect(result.answerBlocks.map(b=> [b.targetType,b.items.length])).toEqual([['single',20],['judge',5]])
  const raw = '1. 第一题\n参考答案\n1-3ABC\n下一套\n1. 另一题\n参考答案\n1-3DCB'
  const local = detectAnswerLines(raw)
  expect(local.pure).toBe(false)
  const part = chunk(0,[question('第一题'),question('另一题')],[block('choice','A',1)])
  supplementAnswerBlocks(raw,part,local.blocks)
  expect(part.answerBlocks).toHaveLength(2)
  expect(assembleImport([part]).questions.map(q=>q.answer)).toEqual([['A'],['D']])
  const mixed = chunk(0, [question('首卷'),question('次卷')],[block('choice','C',2)])
  const source = '首卷\n次卷\n单选题答案\n1-3CDB'
  supplementAnswerBlocks(source,mixed,detectAnswerLines(source).blocks)
  expect(assembleImport([mixed]).questions.map(q=>q.answer)).toEqual([[],['C']])
})

async function open(page: Page) {
  await page.goto('/')
  await expect(page.locator('.bank')).toBeVisible()
  await page.evaluate(()=>localStorage.setItem('ai_quiz_settings',JSON.stringify({
    apiKey:'mock',apiBaseUrl:'https://chat.test/v1',chatModel:'mock',visionModel:'vision-mock',
  })))
  await page.goto('/import')
}

test('分离答案预览、手动修正、警告和入库后判分', async ({page}) => {
  await page.setViewportSize({width:375,height:812})
  await open(page)
  await page.getByText('手动粘贴 JSON').click()
  await page.getByLabel('题目 JSON').fill(JSON.stringify({
    questions:[question('首卷判断','judge'),question('次卷判断','judge'),question('解释','名词解释')],
    answerBlocks:[block('judge','true',1),block('judge','false',3),block('short','原文内容',3)],
  }))
  await page.getByText('开始解析').click()
  await expect(page.getByLabel('自动匹配汇总')).toContainText('已自动识别 3 个独立答案区，就近回填 3 题答案，仍有 0 题')
  await expect(page.getByText('已自动匹配答案')).toHaveCount(3)
  await expect(page.getByText('匹配分离答案',{exact:true})).toBeVisible()
  await page.getByLabel('编辑第 3 题').click()
  await page.getByLabel('答案',{exact:true}).fill('')
  await expect(page.getByText('已自动匹配答案')).toHaveCount(2)
  await expect(page.getByLabel('自动匹配汇总')).toContainText('仍有 1 题')
  await page.getByLabel('答案',{exact:true}).fill('已核对')
  await page.getByLabel('题库名称').fill('多卷测试')
  await page.getByRole('button',{name:'确认入库'}).click()
  await page.locator('.bank').filter({hasText:'多卷测试'}).getByText('顺序刷题').click()
  await page.locator('.option').first().click()
  await expect(page.getByText('回答正确')).toBeVisible()
  await page.getByText('下一题',{exact:true}).click()
  await page.locator('.option').last().click()
  await expect(page.getByText('回答正确')).toBeVisible()
})

test('PDF 视觉模型乱序返回，纯答案页成功，失败重试后按卷回填', async ({page}) => {
  const doc = await page.context().newPage()
  await doc.setContent('<p style="break-after:page">paper A</p><p style="break-after:page">answers</p><p>paper B</p>')
  const buffer = await doc.pdf({ width:'400px',height:'500px' })
  await doc.close()
  await open(page)
  const parts = [{questions:[question('首卷')],answerBlocks:[]},
    {questions:[],answerBlocks:[block('choice','B')]},
    {questions:[question('次卷')],answerBlocks:[block('choice','C')]}]
  let calls = 0
  await page.route('**/chat/completions',async route=>{
    const body = route.request().postDataJSON()
    expect(body.messages[0].content).toContain('answerBlocks')
    const i = calls++
    if(i === 0) return route.fulfill({status:500,body:'retry'})
    const content = JSON.stringify(parts[i === 3 ? 0 : i])
    await route.fulfill({json:{choices:[{message:{content}}]}})
  })
  await page.getByLabel('选择导入文件').setInputFiles({name:'papers.pdf',mimeType:'application/pdf',buffer})
  await page.getByText(/视觉识图模式/).click()
  await page.getByLabel(/并发数/).selectOption('1')
  await page.getByText('开始解析').click()
  await page.getByText('重试失败分片').click()
  await page.getByText('预览纠错').click()
  await expect(page.getByLabel('自动匹配汇总')).toContainText('就近回填 2 题答案')
  await expect(page.locator('.draft-row').first()).toContainText('答案　B')
  await expect(page.locator('.draft-row').last()).toContainText('答案　C')
  expect(calls).toBe(4)
})
