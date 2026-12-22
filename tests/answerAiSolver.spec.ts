import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { fillMissingAnswersWithAI, type AnswerProgress } from '../src/services/answerAiSolver'
import { normalizeDraft, type DraftQuestion } from '../src/services/importParser'
import { defaults } from '../src/services/settings'

const settings = { ...defaults, apiKey: 'fake', chatModel: 'text-test', apiBaseUrl: 'https://model.test/v1' }
const reply = (content: string) => ({ choices: [{ message: { content } }] })
const choice = (stem: string) => ({ stem, type: 'single', options: ['甲','乙'] })

test('补全服务按 8 / 5 题打包、并发 3，隔离错号、异常批次与无效答案', async () => {
  const rows = Array.from({length: 24}, (_,i) => normalizeDraft(choice('题' + i)))
  rows.push(...Array.from({length: 6}, () => normalizeDraft({ type:'short', stem:'论述' + '材料'.repeat(80) })))
  const original = normalizeDraft({ ...choice('已有答案'), answer:['A'] })
  rows.push(original, normalizeDraft(choice(' ')))
  const sizes: number[] = []
  const progress: AnswerProgress[] = []
  const fetch = globalThis.fetch
  let active = 0, peak = 0
  globalThis.fetch = async (_,init) => {
    const body = JSON.parse(String(init?.body))
    const input: DraftQuestion[] = JSON.parse(body.messages[1].content)
    sizes.push(input.length)
    peak = Math.max(peak, ++active)
    await new Promise(resolve => setTimeout(resolve, 20))
    active--
    if (input[0].stem === '题8') return Response.json(reply('损坏的 JSON'))
    const items = input.map(q => ({
      tempId:q.tempId, answer:[q.type === 'short' ? '精炼要点' : q.stem === '题0' ? 'Z' : 'B'],
      officialExplanation:'忽略此字段', aiExplanation:'忽略此字段',
    }))
    if (input[0].stem === '题0') items.push(items[1],{...items[2],tempId:rows[8].tempId})
    return Response.json(reply(JSON.stringify(items.reverse())))
  }
  try {
    const result = await fillMissingAnswersWithAI(rows, settings, { onProgress:p => progress.push(p) })
    expect(result).toMatchObject({completed:30,total:30,failedCount:10,filledCount:20})
    expect(progress[0].completed).toBe(0)
    expect(progress.at(-1)?.completed).toBe(30)
    expect(peak).toBe(3)
    expect(sizes).toEqual([8,8,8,5,1])
    expect(rows[0].warnings).toContain('答案与选项不匹配')
    expect(rows[0].answer).toEqual([])
    expect(rows[1].answer).toEqual([])
    expect(rows[8].answer).toEqual([])
    expect(rows[2]).toMatchObject({answer:['B'],answerSource:'ai_inferred',officialExplanation:'',warnings:[]})
    expect(rows[2]).not.toHaveProperty('aiExplanation')
    expect(original.answer).toEqual(['A'])
  } finally { globalThis.fetch = fetch }
})

async function open(page: Page) {
  await page.goto('/')
  await expect(page.locator('.bank')).toBeVisible()
  await page.evaluate(value => localStorage.setItem('ai_quiz_settings',JSON.stringify(value)), settings)
  await page.goto('/import')
  await expect(page.getByLabel(/无答案题自动用 AI/)).toBeChecked()
}

test('补全流程先拼接 B1 和匹配原文，保留来源到备份，刷题仅手动触发解析', async ({page}) => {
  const source = {
    questions: [
      {type:'single',sourceNumber:'1',stem:'共用甲'},
      {type:'single',sourceNumber:'2',stem:'共用乙'},
      {...choice('已知'),answer:['B']},
      {type:'judge',stem:'判断',officialExplanation:'原有内容'},
      {type:'multiple',stem:'多选',options:['甲','乙','丙']},
      {type:'short',stem:'简答'},
    ],
    sharedOptionGroups:[{rangeStart:'1',rangeEnd:'2', options:['甲','乙','丙'].map((text,i)=>({key:'ABC'[i],text}))}],
    answerBlocks:[{targetType:'single',items:[{sourceNumber:'2',answer:['A']}]}],
  }
  const calls: boolean[] = []
  let sent: DraftQuestion[] = []
  await page.route('**/chat/completions',async route=>{
    const body=route.request().postDataJSON()
    calls.push(body.stream)
    if (body.stream) {
      await route.fulfill({contentType:'text/event-stream',body:'data: {"choices":[{"delta":{"content":"刷题时详细解析"}}]}\n\ndata: [DONE]\n\n'})
      return
    }
    if (calls.length===1) {
      await route.fulfill({json:reply(JSON.stringify(source))})
      return
    }
    expect(body.model).toBe('text-test')
    expect(body.messages[0].content).toContain('不要输出详细解析')
    sent=JSON.parse(body.messages[1].content)
    const answers={single:['C'],judge:['false'],multiple:['A','C'],fill:['第一空','第二空'],short:['得分要点']}
    const rows=sent.map(q=>({tempId:q.tempId,answer:answers[q.type],officialExplanation:'不可保存'})).reverse()
    await route.fulfill({json:reply('说明\n~~~json\n'+JSON.stringify(rows)+'\n~~~')})
  })
  await open(page)
  await page.getByLabel('选择导入文件').setInputFiles({name:'新卷.txt',mimeType:'text/plain',buffer:Buffer.from('模拟拆题文本')})
  await page.getByText('开始解析').click()
  await expect(page.getByLabel('自动匹配汇总')).toContainText('AI 补全答案 4 题')
  expect(sent.map(q=>q.stem)).toEqual(['共用甲','判断','多选','简答'])
  expect(sent[0].options.map(o=>o.key)).toEqual(['A','B','C'])
  expect(sent[1]).not.toHaveProperty('officialExplanation')
  await page.getByLabel('仅看 AI 补全题').check()
  await expect(page.locator('.draft-row')).toHaveCount(4)
  await expect(page.getByText('AI 补全答案',{exact:true})).toHaveCount(4)
  await expect(page.getByText('其中异常 0 题')).toBeVisible()
  await page.getByText('确认入库').click()
  const bank=page.locator('.bank').filter({hasText:'新卷'})
  await bank.getByRole('button',{name:'导出'}).click()
  const [file]=await Promise.all([page.waitForEvent('download'),page.getByText('保存 JSON').click()])
  const {questions}=JSON.parse(await readFile(await file.path(),'utf8'))
  expect(questions.map((q:DraftQuestion)=>q.answerSource)).toEqual(['ai_inferred','auto_matched','original','ai_inferred','ai_inferred','ai_inferred'])
  expect(questions.map((q:DraftQuestion)=>q.answer)).toEqual([['C'],['A'],['B'],['B'],['A','C'],['得分要点']])
  expect(questions[3].officialExplanation).toBe('原有内容')
  expect(questions[0].aiExplanation).toBeUndefined()
  expect(questions[0].officialExplanation).toBe('')
  await bank.getByText('顺序刷题').click()
  await expect(page.getByText('AI 补全参考答案')).toHaveCount(0)
  await page.locator('.option').last().click()
  await expect(page.getByText('AI 补全参考答案')).toBeVisible()
  expect(calls).toEqual([false,false])
  await page.getByText('AI 解析此题').click()
  await expect(page.getByText('刷题时详细解析')).toBeVisible()
  expect(calls).toEqual([false,false,true])
})

test('补全流程中止保留完成批次，手动重试只提交剩余题，人工修正清除标记', async ({page})=>{
  let requests=0
  const sizes:number[]=[]
  let release!:()=>void
  const wait=new Promise<void>(resolve=>{release=resolve})
  await page.route('**/chat/completions',async route=>{
    const rows:DraftQuestion[]=JSON.parse(route.request().postDataJSON().messages[1].content)
    sizes.push(rows.length)
    if (++requests===2) await wait
    await route.fulfill({json:reply(JSON.stringify(rows.map(q=>({tempId:q.tempId,answer:['A']}))))})
  })
  await open(page)
  await page.setViewportSize({width:320,height:820})
  await page.getByText('手动粘贴 JSON').click()
  await page.getByLabel('题目 JSON').fill(JSON.stringify(Array.from({length:9},(_,i)=>choice('测试题'+i))))
  await page.getByText('开始解析').click()
  await expect(page.getByText(/已完成 8 \/ 9 题/)).toBeVisible()
  await page.getByText('中止补全').click()
  await expect(page.getByLabel('自动匹配汇总')).toContainText('AI 补全答案 8 题')
  release()
  await page.getByLabel('题库名称').fill('保留名称')
  await page.getByText('AI 补全剩余无答案题').click()
  await expect(page.getByLabel('自动匹配汇总')).toContainText('AI 补全答案 9 题')
  await expect(page.getByLabel('题库名称')).toHaveValue('保留名称')
  expect(sizes.sort()).toEqual([1,1,8])
  await page.getByLabel('编辑第 1 题').click()
  await page.getByLabel('答案',{exact:true}).fill('B')
  await expect(page.getByLabel('自动匹配汇总')).toContainText('AI 补全答案 8 题')
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320)
})

test('补全流程可关闭自动请求，空题干跳过，错误选项可重试',async ({page})=>{
  let count=0
  await page.route('**/chat/completions',async route=>{
    const rows=JSON.parse(route.request().postDataJSON().messages[1].content)
    expect(rows).toHaveLength(1)
    await route.fulfill({json:reply(JSON.stringify([{tempId:rows[0].tempId,answer:[++count===1?'F':'B']}]))})
  })
  await open(page)
  await page.getByLabel(/无答案题自动用 AI/).uncheck()
  await page.getByText('手动粘贴 JSON').click()
  await page.getByLabel('题目 JSON').fill(JSON.stringify([choice('需要答案'),choice(' ')]))
  await page.getByText('开始解析').click()
  const button=page.getByText('AI 补全剩余无答案题')
  await expect(button).toBeVisible()
  expect(count).toBe(0)
  await button.click()
  await expect(page.getByText('答案与选项不匹配')).toBeVisible()
  await button.click()
  await expect(button).toHaveCount(0)
  await expect(page.getByText('答案与选项不匹配')).toHaveCount(0)
  await expect(page.getByText('缺答案')).toHaveCount(1)
})
