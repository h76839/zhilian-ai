import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'

async function home(page: Page) {
  await page.goto('/')
  await expect(page.locator('.bank')).toHaveCount(1)
}
async function download(page: Page) {
  const [file] = await Promise.all([page.waitForEvent('download'),page.getByText('保存 JSON').click()])
  expect(file.suggestedFilename()).toMatch(/\.json$/)
  return JSON.parse(await readFile(await file.path(),'utf8'))
}
async function pick(page: Page, value: unknown) {
  await page.getByLabel('选择备份 JSON').setInputFiles({
    name:'backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(value)),
  })
}
const bank = { id:1, name:'示例题库：数学与计算机基础',createdAt:1,updatedAt:2 }
const question = {id:1, bankId:1, sourceNumber:'139', groupId:'b1', groupLabel:'B1 型', type:'single',
  stem:'带图题', options:[{ key:'A',text:'甲' },{ key:'B',text:'乙' }], answer:['A'], imageIds:[1],
  officialExplanation:'原解析',aiExplanation:'缓存局部解析',isFavorite:true,wrongCount:2,consecutiveCorrect:1,lastAnsweredAt:7, createdAt:1}
const fixture = {
  format:'AIQuizDB',version:1,kind:'full',exportedAt:1, banks:[bank],
  questions:[question,{...question,id:2,sourceNumber:'140'}],
  images:[{id:1,bankId:1,mimeType:'image/png',base64:'AAEC/w==',createdAt:1}],
  aiChats:[{id:1,questionId:2,messages:[{role:'user',createdAt:1,content:'私人问题'}],updatedAt:1}],
  answerRecords:[{id:1,bankId:1,questionId:1,userAnswer:['B'],isCorrect:false,answeredAt:2}],
}

test('首页引导进入 AI 设置，更新前可直接导出不含密钥的全量备份', async ({page}) => {
  await home(page)
  const guides = page.getByRole('region', { name: 'AI 设置与更新提醒' })
  await guides.getByRole('link', { name: /配置 AI 解析与追问/ }).click()
  await expect(page).toHaveURL(/\/settings$/)
  await expect(page.getByRole('button', { name: 'DeepSeek 新手教程' })).toBeVisible()
  await page.locator('#api-key').fill('demo-only')
  await page.getByRole('button', { name: '保存设置' }).click()
  await page.getByRole('link', { name: '题库首页' }).click()
  await expect(guides.getByRole('link', { name: /管理 AI 设置/ })).toBeVisible()
  await page.setViewportSize({width:390,height:844})
  const backup = guides.getByRole('button', { name: /更新软件前/ })
  await expect(backup).toBeInViewport({ratio:1})
  await backup.click()
  await expect(page.getByLabel('同时导出设置与 API 配置')).not.toBeChecked()
  const data = await download(page)
  expect(data.kind).toBe('full')
  expect(data.questions).toHaveLength(6)
  expect(data.settings).toBeUndefined()
  expect(JSON.stringify(data)).not.toContain('demo-only')
})

test('全量迁移重映射五表、保留共享图片，分享去掉个人数据和双密钥',async ({page})=>{
  await home(page)
  await page.evaluate(()=>localStorage.setItem('ai_quiz_settings',JSON.stringify({apiKey:'secret-chat',visionApiKey:'secret-vision'})))
  await pick(page,fixture)
  await expect(page.getByLabel(/合并导入 ·/)).toBeChecked()
  await page.getByText('确认合并导入').click()
  await expect(page.getByText('已导入 1 个题库、2 道题、1 张图片。')).toBeVisible()
  await page.getByText('关闭窗口').click()
  const copy = page.locator('.bank').filter({hasText:'（导入）'})
  await copy.getByRole('button',{name:'导出'}).click()
  const sharing=await download(page)
  expect(sharing.questions).toHaveLength(2)
  expect(sharing.images[0].base64).toBe(fixture.images[0].base64)
  expect(sharing.questions[0]).toMatchObject({wrongCount:0,consecutiveCorrect:0,isFavorite:false,aiExplanation:'缓存局部解析',groupId:'b1'})
  expect(sharing.questions[0].lastAnsweredAt).toBeUndefined()
  expect(sharing.answerRecords).toEqual([])
  expect(sharing.aiChats).toEqual([])
  expect(sharing.settings).toBeUndefined()
  await copy.getByRole('button',{name:'导出'}).click()
  await page.getByLabel(/保留刷题进度/).check()
  const kept=await download(page)
  expect(kept.answerRecords).toHaveLength(1)
  expect(kept.questions[0].isFavorite).toBe(true)
  expect(kept.aiChats).toEqual([])
  await page.goto('/settings')
  await page.getByText('导出全量备份').click()
  const full=await download(page)
  expect(JSON.stringify(full)).not.toContain('secret-')
  expect(full.banks).toHaveLength(2)
  expect(full.questions).toHaveLength(8)
  const added=full.questions.slice(-2)
  expect(added[0].id).not.toBe(1)
  expect(added[0].bankId).not.toBe(1)
  expect(added[1].imageIds).toEqual([full.images[0].id])
  expect(added[0].imageIds).toEqual(added[1].imageIds)
  expect(full.images[0].bankId).toBe(added[0].bankId)
  expect(full.answerRecords[0]).toMatchObject({questionId:added[0].id,bankId:added[0].bankId})
  expect(full.aiChats[0].questionId).toBe(added[1].id)
  await page.getByText('导出全量备份').click()
  await page.getByLabel('同时导出设置与 API 配置').check()
  const configured=await download(page)
  expect(configured.settings).toMatchObject({apiKey:'secret-chat', visionApiKey:'secret-vision'})
  await pick(page,sharing)
  await page.getByText('确认合并导入').click()
  await expect(page.getByText('导入完成')).toBeVisible()
  await page.goto('/')
  await expect(page.locator('.bank')).toHaveCount(3)
})

test('覆盖需要二次确认，坏文件保持原库，恢复设置需主动勾选',async ({page})=>{
  await home(page)
  for(const bad of [{...fixture,version:9},{...fixture,images:[]},{...fixture,images:[{...fixture.images[0],base64:'!'}]},
    {...fixture, questions:[question,question]},{...fixture,aiChats:[{...fixture.aiChats[0],questionId:9}]}]){
    await pick(page,bad)
    await expect(page.getByRole('alert')).toBeVisible()
    await page.getByText('关闭窗口').click()
    await expect(page.locator('.bank')).toContainText('共 6 题')
  }
  await page.goto('/settings')
  const saved={...fixture,settings:{theme:'dark',fontSize:'lg',apiBaseUrl:'https://example.org/v1',apiKey:'copied',
    chatModel:'chat',visionModel:'',aiExplainTrigger:'manual',removeWrongAfterCorrect:3}}
  await pick(page,saved)
  await expect(page.getByLabel('同时恢复设置与 API 配置')).not.toBeChecked()
  await page.getByLabel(/覆盖恢复 ·/).check()
  await page.getByText('继续覆盖').click()
  await page.getByText('取消',{exact:true}).click()
  await page.goto('/')
  await expect(page.locator('.bank')).toContainText('共 6 题')
  await page.goto('/settings')
  await pick(page,saved)
  await page.getByLabel('同时恢复设置与 API 配置').check()
  await page.getByLabel(/覆盖恢复 ·/).check()
  await page.getByText('继续覆盖').click()
  await page.getByText('确认清空并恢复').click()
  await expect(page.getByText('导入完成')).toBeVisible()
  await page.getByText('关闭窗口').click()
  await expect(page.getByLabel('API Key',{exact:true})).toHaveValue('copied')
  await expect(page.locator('html')).toHaveClass(/dark/)
  await page.getByText('导出全量备份').click()
  const result=await download(page)
  for(const table of ['banks','images','aiChats','answerRecords'] as const) expect(result[table]).toEqual(fixture[table])
  expect(result.questions).toEqual(fixture.questions.map(q=>({...q,answerSource:'original'})))
})

test('覆盖恢复中途写入失败时五表一起回滚',async ({page})=>{
  test.skip(process.env.QUIZ_PREVIEW==='1','开发环境注入 Dexie 故障')
  await home(page)
  const result=await page.evaluate(async data=>{
    const servicePath='/src/services/backupService.ts'
    const dbPath='/src/db/database.ts'
    const { importBackupJson,exportBackupJson }:typeof import('../src/services/backupService')=await import(servicePath)
    const { db }:typeof import('../src/db/database')=await import(dbPath)
    const json=JSON.stringify(data)
    await importBackupJson(json)
    const snapshot=async()=>({...JSON.parse(await exportBackupJson()),exportedAt:0})
    const before=await snapshot()
    const fail=()=>{ throw new Error('模拟写入失败') }
    db.questions.hook('creating',fail)
    const message=await importBackupJson(json,'overwrite').then(()=>'未失败',err=>err.message)
    db.questions.hook('creating').unsubscribe(fail)
    return {message, unchanged:JSON.stringify(before)===JSON.stringify(await snapshot())}
  },fixture)
  expect(result).toEqual({message:'模拟写入失败',unchanged:true})
})

test('外观跟随系统、刷题快捷调节和移动端安全区',async ({page},info)=>{
  await page.emulateMedia({colorScheme:'dark'})
  await home(page)
  const html=page.locator('html')
  await expect(html).toHaveClass(/dark/)
  await page.screenshot({path:info.outputPath('home-dark.png')})
  await page.emulateMedia({colorScheme:'light'})
  await expect(html).not.toHaveClass(/dark/)
  await page.goto('/settings')
  await page.getByRole('button',{name:'深色',exact:true}).click()
  await page.getByRole('button',{name:'小',exact:true}).click()
  await page.screenshot({path:info.outputPath('settings-dark.png'),fullPage:true})
  await page.goto('/practice/1?mode=recite')
  await expect(html).toHaveClass(/dark/)
  await expect(page.locator('.option').first()).toHaveCSS('font-size','14px')
  await page.getByLabel('外观与阅读').click()
  await page.getByRole('button',{name:'大',exact:true}).click()
  await page.getByLabel('关闭',{exact:true}).click()
  await expect(page.locator('.stem')).toHaveCSS('font-size','22px')
  await expect(page.locator('.answer-panel .markdown').first()).toHaveCSS('font-size','20px')
  await page.setViewportSize({width:390,height:844})
  await page.screenshot({path:info.outputPath('practice-dark.png'),fullPage:true})
  await page.evaluate(()=>{document.documentElement.style.setProperty('--safe-area-inset-top','25px')
    document.documentElement.style.setProperty('--safe-area-inset-bottom','18px')})
  await expect(page.locator('.sidebar')).toHaveCSS('padding-bottom','18px')
  await expect(page.locator('.mobile-header')).toHaveCSS('padding-top','37px')
  for(const route of ['/','/practice/1','/settings','/wrong','/import']){
    await page.goto(route)
    await expect(page.locator('.panel').first()).toBeVisible()
    await expect(html).toHaveAttribute('data-font-size','lg')
    for(const width of [320,390,768,1088]){
      await page.setViewportSize({width,height:820})
      expect(await html.evaluate(el=>el.scrollWidth)).toBe(width)
    }
  }
})

test('生产 PWA 缓存离线首页、PDF Worker 和刷题页面',async ({page,context})=>{
  test.skip(process.env.QUIZ_PREVIEW !== '1','仅生产预览生成 Service Worker')
  test.setTimeout(60000)
  await home(page)
  const result=await page.evaluate(async()=>{
    const registration=await navigator.serviceWorker.ready
    const manifest=await fetch('/manifest.webmanifest').then(r=>r.json())
    const files=await Promise.all((await caches.keys()).map(async k=> (await (await caches.open(k)).keys()).map(r=>r.url)))
    return {scope:registration.scope,manifest,worker:files.flat().some(s=>s.includes('pdf.worker.min'))}
  })
  expect(result.worker).toBe(true)
  expect(result.manifest).toMatchObject({name:'知练 AI',short_name:'知练AI',display:'standalone'})
  await page.reload()
  await context.setOffline(true)
  try{
    await page.goto('/practice/1')
    await expect(page.locator('.option').first()).toBeVisible()
    await page.goto('/import')
    await expect(page.getByText('文件导入',{exact:true})).toBeVisible()
  }finally{await context.setOffline(false)}
})
