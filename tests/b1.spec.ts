import { test, expect, type Page } from '@playwright/test'
import { assembleImport, syncGroupOptions } from '../src/services/answerBackfill'
import { importPrompt, safeParseQuestionsJson } from '../src/services/importParser'

const options = [...'ABCDE'].map(key => ({ key, text: '备选项' + key }))
const group = { rangeStart:'128', rangeEnd:'130', options }
const label = 'B1型 · 128~130 题共用备选答案'
const question = (n: number) => ({ sourceNumber:String(n), stem:'配伍子题 ' + n, type:'single', options:[], answer:[] })
const questions = [128,129,130].map(question)
const answerBlocks = [{ targetType:'choice', items:questions.map((q,i)=>({ sourceNumber:q.sourceNumber, answer:['DAE'[i]] })) }]
const sharedOptionGroups = [group]
const chunk = (chunkIndex: number, data: object) =>
  ({ chunkIndex, ...safeParseQuestionsJson(JSON.stringify(data)) })

test('B1 分片排序、跨页绑定、独立拷贝与分离答案复检', () => {
  expect(importPrompt).toContain('sharedOptionGroups')
  const first = chunk(0,{ sharedOptionGroups })
  const second = chunk(1,{ questions,answerBlocks })
  const result = assembleImport([second,first])
  expect(result.boundCount).toBe(3)
  expect(result.matchedCount).toBe(3)
  expect(result.questions.every(q=>q.groupId && q.groupLabel===label && !q.warnings.length)).toBe(true)
  expect(new Set(result.questions.map(q=>q.groupId)).size).toBe(1)
  expect(result.questions.map(q=>q.answer)).toEqual([['D'],['A'],['E']])
  result.questions[0].options[0].text = '修正'
  expect(result.questions[1].options[0].text).toBe('备选项A')
  expect(first.sharedOptionGroups![0].options[0].text).toBe('备选项A')
  expect(second.questions[0].options).toEqual([])
  const synced = syncGroupOptions(result.questions,result.questions[0])
  expect(synced[1].options[0].text).toBe('修正')
  expect(synced[2].answer).toEqual(['E'])
  synced[0].options[0].text = '再改'
  expect(synced[2].options[0].text).toBe('修正')
  expect(assembleImport([first,second]).questions[0].groupId).not.toBe(synced[0].groupId)
})

test('B1 只补缺失或不完整选项，排除跳页、其他题型、新卷和已分组题', () => {
  const own = options.map(o=>({...o,text:'原文' + o.key}))
  const data = assembleImport([chunk(0,{
    sharedOptionGroups, questions:[
      {...question(128), type:'judge'}, {...question(129),type:'short'},
      {...question(128), type:'multiple',options:options.slice(0,2),answer:['D','E']},
      {...question(129), options:own}, {...question(130), groupId:'old', groupLabel:'保留'},
    ],
  }),chunk(1,{questions:[{...question(130),startsPaper:true}]})])
  expect(data.questions.map(q=>!!q.groupId)).toEqual([false,false,true,true,true,false])
  expect(data.questions[2].warnings).toEqual([])
  expect(data.questions[3].options).toEqual(own)
  expect(data.questions[4].groupId).toBe('old')
  expect(assembleImport([chunk(0,{sharedOptionGroups}),chunk(2,{questions})]).boundCount).toBe(0)
  expect(assembleImport([chunk(0,{questions}),chunk(1,{sharedOptionGroups})]).boundCount).toBe(0)
  const repeated = assembleImport([chunk(0,{sharedOptionGroups,questions,answerBlocks}),
    chunk(1,{sharedOptionGroups,questions,answerBlocks})])
  expect(repeated.boundCount).toBe(6)
  expect(repeated.questions[0].groupId).not.toBe(repeated.questions[3].groupId)
})

test('B1 倒置排版、仅声明以下两题、片内位置和跨页缝合后绑定', () => {
  const a = assembleImport([chunk(0,{questions, sharedOptionGroups:[
    {label:'以下 2 题共用备选答案', options, afterQuestion:1},
  ]})])
  expect(a.questions.map(q=>!!q.groupId)).toEqual([false,true,true])
  const b = assembleImport([chunk(0,{questions:[question(128)],sharedOptionGroups:[
    {options, label:'128～130 题共用备选答案'},
  ]}),chunk(1,{questions:questions.slice(1),leadingFragment:{stemContinuation:'接续文字'},answerBlocks})])
  expect(b.questions[0].stem).toContain('接续文字')
  expect(b.boundCount).toBe(3)
  expect(b.questions.every(q=>!q.warnings.length)).toBe(true)
  const top = chunk(0,{sharedOptionGroups:[{...group,options:options.slice(0,2)}]})
  const bottom = chunk(1,{leadingFragment:{options:options.slice(2)},questions,answerBlocks})
  const split = assembleImport([top,bottom])
  expect(split.stitchedCount).toBe(1)
  expect(split.questions.every(q=>q.options.length===5 && !q.warnings.length)).toBe(true)
  expect(top.sharedOptionGroups![0].options).toHaveLength(2)
  expect(()=>chunk(0,{sharedOptionGroups:[{...group,rangeEnd:'120'}]})).toThrow(/范围/)
})

async function open(page: Page) {
  await page.goto('/')
  await expect(page.locator('.bank')).toBeVisible()
  await page.evaluate(()=>localStorage.setItem('ai_quiz_settings', JSON.stringify({
    apiBaseUrl:'https://chat.test/v1',apiKey:'mock',chatModel:'mock',visionModel:'mock-vision',
  })))
  await page.goto('/import')
}

test('B1 手机端同步、入库、组内跳转、AI 提示和独立专练', async ({page}, info) => {
  await page.setViewportSize({width:375,height:812})
  await open(page)
  let system = '', user = ''
  await page.route('**/chat/completions', async route=>{
    const body = route.request().postDataJSON()
    system = body.messages[0].content
    user = body.messages[1].content
    await route.fulfill({ contentType:'text/event-stream', body:'data: {"choices":[{"delta":{"content":"配伍解析示例"}}]}\n\ndata: [DONE]\n\n' })
  })
  await page.getByText('手动粘贴 JSON').click()
  await page.getByLabel('题目 JSON').fill(JSON.stringify({questions,sharedOptionGroups,answerBlocks}))
  await page.getByText('开始解析').click()
  await expect(page.getByText(label,{exact:true})).toHaveCount(3)
  await expect(page.getByText('其中异常 0 题')).toBeVisible()
  await page.getByLabel('编辑第 1 题').click()
  await page.getByLabel('选项 D',{exact:true}).fill('修正后的 D')
  await page.getByText('同步当前选项到本组全部题').click()
  await expect(page.getByText('已同步至同组另外 2 题')).toBeVisible()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(375)
  await page.getByLabel('编辑第 2 题').click()
  await expect(page.getByLabel('选项 D',{exact:true})).toHaveValue('修正后的 D')
  await page.getByLabel('题库名称').fill('配伍演示')
  await page.getByRole('button',{name:'确认入库'}).click()
  const bank = page.locator('.bank').filter({hasText:'配伍演示'})
  await bank.getByText('顺序刷题').click()
  await page.reload()
  const nav = page.getByRole('navigation',{name:'同组配伍题'})
  await expect(nav).toContainText(label)
  await expect(nav.locator('[aria-current=step]')).toHaveText('128')
  await expect(page.locator('.option')).toHaveCount(5)
  await page.locator('.option').nth(3).click()
  await expect(nav.getByLabel('原题号 128，答对')).toBeVisible()
  await nav.getByLabel('原题号 130，未答').click()
  await expect(page.locator('.stem')).toContainText('130')
  await page.getByLabel('收藏',{exact:true}).click()
  await expect(page.getByLabel('取消收藏')).toBeVisible()
  await page.locator('.option').first().click()
  await expect(nav.getByLabel('原题号 130，答错')).toBeVisible()
  await nav.getByText('129').click()
  await expect(nav.locator('[aria-current=step]')).toHaveText('129')
  await expect(page.getByText('已收藏',{exact:true})).toHaveCount(0)
  await page.screenshot({path:info.outputPath('b1-mobile.png')})
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(375)
  await nav.getByLabel('原题号 128，答对').click()
  await expect(page.getByText('回答正确')).toBeVisible()
  await page.getByText('AI 解析此题').click()
  await expect(page.getByText('配伍解析示例')).toBeVisible()
  expect(system).toContain('典型适应证或机制')
  expect(user).toContain(label)
  expect(user).toContain('修正后的 D')
  for (const path of ['/practice/wrong','/practice/wrong?source=favorite']) {
    await page.goto(path)
    await expect(page.locator('.stem')).toContainText('130')
    await expect(page.locator('.option')).toHaveCount(5)
    await expect(nav).toHaveCount(0)
    await expect(page.getByLabel('练习进度')).toHaveText('1 / 1')
  }
  await page.goto('/')
  await bank.getByText('随机刷题').click()
  await nav.getByText('129').click()
  await expect(page.locator('.stem')).toContainText('129')
  await expect(page.locator('.option')).toHaveCount(5)
  await nav.getByLabel('原题号 130，未答').click()
  await expect(page.locator('.stem')).toContainText('130')
  await page.keyboard.press('e')
  await expect(page.getByText('回答正确')).toBeVisible()
})

test('B1 PDF 视觉模式纯选项页成功，下一页子题正常入组', async ({page})=>{
  await open(page)
  const doc=await page.context().newPage()
  await doc.setContent('<div style="break-after:page">A B C D E<br>128~130</div><div>128<br>129<br>130</div>')
  const buffer=await doc.pdf({width:'400px',height:'500px'})
  await doc.close()
  let calls = 0
  await page.route('**/chat/completions',async route=>{
    const body=route.request().postDataJSON()
    expect(body.messages[0].content).toContain('sharedOptionGroups')
    expect(body.messages[1].content[0].text).toContain('sharedOptionGroups')
    const payload = calls++ ? { questions,answerBlocks } : {sharedOptionGroups}
    await route.fulfill({json:{choices:[{message:{content:JSON.stringify(payload)}}]}})
  })
  await page.getByLabel('选择导入文件').setInputFiles({name:'B1.pdf',mimeType:'application/pdf',buffer})
  await page.getByText(/视觉识图模式/).click()
  await page.getByLabel(/并发数/).selectOption('1')
  await page.getByText('开始解析').click()
  await page.getByText('预览纠错').click()
  await expect(page.getByText(label,{exact:true})).toHaveCount(3)
  await expect(page.getByText('其中异常 0 题')).toBeVisible()
  expect(calls).toBe(2)
})

test('B1 本地旧库从版本 1 升级后保留原有五表、索引并新增笔迹表', async ({page}) => {
  await page.goto('/logo.svg')
  await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
    const r=indexedDB.open('AIQuizDB',10)
    r.onupgradeneeded=()=>{
      const database=r.result
      for (const [name,fields] of Object.entries({
        banks:['name','createdAt','updatedAt'], questions:['bankId','type','isFavorite','wrongCount','lastAnsweredAt'],
        images:['bankId','createdAt'],answerRecords:['bankId','questionId','answeredAt'],aiChats:['questionId','updatedAt'],
      })) {
        const store=database.createObjectStore(name,{keyPath:'id',autoIncrement:true})
        for(const key of fields) store.createIndex(key,key,{ unique:name==='aiChats' && key==='questionId' })
        store.add({id:1,bankId:1,questionId:1,name:'既有题库',stem:'旧题',type:'judge',answer:['A'],
          createdAt:1,updatedAt:1,answeredAt:1,wrongCount:1,isFavorite:1})
      }
    }
    r.onerror=()=>reject(r.error)
    r.onsuccess=()=>{r.result.close();resolve()}
  }))
  await page.goto('/')
  await expect(page.getByText('既有题库')).toBeVisible()
  await expect(page.locator('.bank-stats')).toContainText('错题 1 道')
  const state = await page.evaluate(()=>new Promise((resolve,reject)=>{
    const r=indexedDB.open('AIQuizDB')
    r.onerror=()=>reject(r.error)
    r.onsuccess=()=>{
      const database=r.result
      const names=Array.from(database.objectStoreNames)
      const tx=database.transaction(names)
      const counts=names.map(n=>tx.objectStore(n).count())
      const keys=Array.from(tx.objectStore('questions').indexNames)
      const unique=['aiChats','annotations'].every(n=>tx.objectStore(n).index('questionId').unique)
      tx.oncomplete=()=>{resolve({version:database.version,counts:counts.map(c=>c.result),keys,unique});database.close()}
    }
  }))
  expect(state).toEqual({version:30,counts:[1,0,1,1,1,1],keys:['[bankId+groupId]','bankId','isFavorite','lastAnsweredAt','type','wrongCount'],unique:true})
  await page.getByText('顺序刷题').click()
  await expect(page.locator('.stem')).toContainText('旧题')
  await expect(page.getByLabel('取消收藏')).toBeVisible()
})
