import { test, expect, type Locator, type Page } from '@playwright/test'

async function start(page: Page) {
  await page.goto('/')
  await page.getByText('顺序刷题').click()
  await expect(page.locator('.stem')).toBeVisible()
}

async function draw(page: Page, canvas: Locator, reverse = false) {
  await expect(canvas).toHaveAttribute('data-active','true')
  await canvas.scrollIntoViewIfNeeded()
  const box = (await canvas.boundingBox())!
  await page.mouse.move(box.x + box.width*.25, box.y + box.height*(reverse ? .7 : .3))
  await page.mouse.down()
  await page.mouse.move(box.x + box.width*.75, box.y + box.height*(reverse ? .3 : .7), { steps: 9 })
  await page.mouse.up()
}

test('双画布、独立历史、整笔擦除、切题保存和只读批注', async ({page}, info) => {
  await start(page)
  const overlay = page.getByLabel('原位批注画布')
  const paper = page.getByLabel('草稿画布')
  const bar = page.getByRole('group',{ name: '批注工具栏' })
  await page.getByLabel('原位批注',{exact:true}).click()
  await draw(page,overlay)
  await expect(overlay.locator('path[d]')).toHaveCount(1)
  await bar.getByLabel('整笔橡皮擦').click()
  await draw(page,overlay,true)
  await expect(overlay.locator('path[d]')).toHaveCount(0)
  await bar.getByLabel('撤销').click()
  await expect(overlay.locator('path[d]')).toHaveCount(1)
  await bar.getByLabel('荧光笔').click()
  await bar.getByLabel('粉色').click()
  await page.getByRole('button',{ name:'草稿纸',exact:true }).click()
  await draw(page,paper)
  await expect(paper.locator('path[d]')).toHaveAttribute('opacity','0.36')
  await page.screenshot({path:info.outputPath('desk.png')})
  await page.getByLabel('清空草稿',{exact:true}).click()
  const pad = page.getByRole('group',{ name:'草稿工具栏' })
  await pad.getByLabel('撤销').click()
  await pad.getByLabel('重做').click()
  await expect(paper.locator('path[d]')).toHaveCount(0)
  await pad.getByLabel('撤销').click()
  await page.getByRole('button',{name:'下一题',exact:true}).click()
  await expect(page.getByText('第 2 题',{ exact:true })).toBeVisible()
  await expect(paper.locator('path[d]')).toHaveCount(0)
  await expect(overlay.locator('path[d]')).toHaveCount(0)
  await page.getByRole('button',{name:'上一题',exact:true}).click()
  await expect(paper.locator('path[d]')).toHaveCount(1)
  await expect(overlay.locator('path[d]')).toHaveCount(1)
  await page.getByLabel('切题时自动清空草稿').check()
  await draw(page,paper)
  await page.getByRole('button',{name:'下一题',exact:true}).click()
  await expect(page.getByText('第 2 题',{ exact:true })).toBeVisible()
  await expect(paper.locator('path[d]')).toHaveCount(0)
  await page.getByRole('button',{name:'上一题',exact:true}).click()
  await expect(page.getByText('第 1 题',{ exact:true })).toBeVisible()
  await page.getByLabel('切题时自动清空草稿').uncheck()
  await expect(paper.locator('path[d]')).toHaveCount(1)
  await page.reload()
  await expect(overlay.locator('path[d]')).toHaveCount(1)
  await expect(overlay).toHaveCSS('pointer-events','none')
  await page.locator('.option').first().click()
  await expect(page.locator('.answer-panel')).toBeVisible()
})

test('笔压、高频采样、防误触、临时硬件橡皮和窄屏布局', async ({page}, info) => {
  await page.setViewportSize({width:820,height:1100})
  await page.emulateMedia({colorScheme:'dark'})
  await start(page)
  await page.getByLabel('原位批注',{exact:true}).click()
  const overlay = page.getByLabel('原位批注画布')
  await expect(overlay).toHaveAttribute('data-active','true')
  await page.getByLabel('仅笔写防误触').click()
  await draw(page,overlay)
  await expect(overlay.locator('path[d]')).toHaveCount(0)
  async function gesture(type:string,erase=false,cancel=false) {
    await overlay.evaluate((el, opts) => {
      const box = el.getBoundingClientRect()
      const target = el as SVGSVGElement
      // Synthetic pointers aren't registered in the browser capture map.
      target.setPointerCapture = () => {}
      const event = (kind:string,x:number) => new PointerEvent(kind,{
        pointerType:opts.type,pointerId:42,bubbles:true,buttons:opts.erase ? 32 : 1,button:opts.erase ? 5 : 0,
        clientX:box.left+x*box.width,clientY:box.top+.5*box.height,pressure:x,
      })
      target.dispatchEvent(event('pointerdown',.2))
      const move = event('pointermove',.7)
      Object.defineProperty(move,'getCoalescedEvents',{value:()=>[event('pointermove',.4),move]})
      target.dispatchEvent(move)
      target.dispatchEvent(event(opts.cancel?'pointercancel':'pointerup',.8))
      const point = new Touch({identifier:1,target,clientX:250,clientY:250})
      const end = new Touch({identifier:1,target,clientX:60,clientY:250})
      target.dispatchEvent(new TouchEvent('touchstart',{touches:[point],bubbles:true}))
      target.dispatchEvent(new TouchEvent('touchend',{changedTouches:[end],bubbles:true}))
    },{ type,erase,cancel })
  }
  await gesture('touch')
  await gesture('pen',false,true)
  await expect(overlay.locator('path[d]')).toHaveCount(0)
  await gesture('pen')
  await expect(overlay.locator('path[d]')).toHaveCount(1)
  await expect(overlay.locator('path[d]')).toHaveCSS('fill','rgb(245, 250, 248)')
  await expect.poll(() => page.evaluate(async()=>{
    const dbPath='/src/db/database.ts'
    const {db}:typeof import('../src/db/database') = await import(dbPath)
    const stroke = (await db.annotations.toArray())[0]?.overlayStrokes[0]
    return stroke?.points.map(([x,y,p])=>[x,y,p].map(v=>Math.round(10*v)))
  })).toEqual([[2,5,2],[4,5,4],[7,5,7],[8,5,8]])
  await gesture('pen',true)
  await expect(overlay.locator('path[d]')).toHaveCount(0)
  await gesture('pen')
  await expect(overlay.locator('path[d]')).toHaveCount(1)
  await expect(page.getByText('第 1 题',{exact:true})).toBeVisible()
  await page.getByRole('button',{name:'草稿纸',exact:true}).click()
  await page.screenshot({path:info.outputPath('portrait.png')})
  for (const width of [320,390,768,1024,1280]) {
    await page.setViewportSize({width,height:850})
    await expect(page.getByLabel('草稿画布')).toBeVisible()
    await expect(page.locator('.scratchpad')).toHaveCSS('position',width>=1024?'sticky':'fixed')
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width)
    if(width===390) await page.screenshot({path:info.outputPath('phone.png')})
  }
})

test('笔迹随单库和全量备份迁移，兼容旧备份，删除及重置无残留',async({page})=>{
  await start(page)
  const result = await page.evaluate(async()=>{
    const dbPath='/src/db/database.ts', service='/src/services/backupService.ts'
    const {db,deleteBank,seedSampleBank}:typeof import('../src/db/database') = await import(dbPath)
    const {exportBackupJson,importBackupJson,parseBackupJson}:typeof import('../src/services/backupService')=await import(service)
    const q=(await db.questions.toArray())[0]
    const stroke:import('../src/types/quiz').Stroke={id:'test',tool:'pen',color:'#000000',size:2,points:[[0,1,.5]]}
    await db.annotations.add({questionId:q.id!,overlayStrokes:[stroke],scratchpadStrokes:[stroke],updatedAt:1})
    const full=await exportBackupJson()
    const share=JSON.parse(await exportBackupJson({bankId:q.bankId})).annotations.length
    const bank=await exportBackupJson({bankId:q.bankId,includeAnnotations:true})
    await importBackupJson(bank)
    const merged=await db.annotations.toArray()
    const copy=(await db.questions.get(merged[1].questionId))!
    const remapped=copy.bankId!==q.bankId && merged[0].questionId!==merged[1].questionId
    await deleteBank(copy.bankId)
    const deleted=await db.annotations.count()
    await seedSampleBank('reset')
    const reset=await db.annotations.count()
    await importBackupJson(full,'overwrite')
    const restored=(await db.annotations.toArray())[0]
    const old=JSON.parse(full)
    old.annotations[0].overlayStrokes[0].points[0][0] = 2
    let invalid=false
    try {parseBackupJson(JSON.stringify(old))} catch { invalid=true }
    delete old.annotations
    await importBackupJson(JSON.stringify(old),'overwrite')
    return {share,remapped,deleted,reset,restored,invalid,old:await db.annotations.count()}
  })
  expect(result).toMatchObject({share:0,remapped:true,deleted:1,reset:0,invalid:true,old:0,
    restored:{overlayStrokes:[{id:'test'}],scratchpadStrokes:[{points:[[0,1,.5]]}]}})
})

test('第 2 版数据库升级保留旧题、配伍题索引和答题历史', async ({page}) => {
  await page.route('**/legacy-db', route=>route.fulfill({contentType:'text/html',body:'<html></html>'}))
  await page.goto('/legacy-db')
  await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
    // Dexie v2 的原生 IDB 版本号为 20。
    const req = indexedDB.open('AIQuizDB',20)
    req.onupgradeneeded=()=>{
      const db=req.result
      const table=(name:string, keys:string[])=>{
        const t=db.createObjectStore(name,{keyPath:'id',autoIncrement:true})
        for (const key of keys) t.createIndex(key,key,{unique:name==='aiChats' && key==='questionId'})
        return t
      }
      table('banks',['name','createdAt','updatedAt']).add({id:8,name:'历史题库',createdAt:1,updatedAt:1})
      const qs=table('questions',['bankId','type','isFavorite','wrongCount','lastAnsweredAt'])
      qs.createIndex('[bankId+groupId]',['bankId','groupId'])
      qs.add({id:10,bankId:8,type:'single',stem:'旧题',answer:['A'],groupId:'b1',
        options:[{key:'A',text:'甲'},{key:'B',text:'乙'}],isFavorite:1,wrongCount:1,consecutiveCorrect:0,createdAt:1})
      table('answerRecords',['bankId','questionId','answeredAt']).add({bankId:8,questionId:10,answeredAt:1,userAnswer:['B'],isCorrect:false})
      table('images',['bankId','createdAt'])
      table('aiChats',['questionId','updatedAt'])
    }
    req.onsuccess=()=>{req.result.close(); resolve()}
    req.onerror=()=>reject(req.error)
  }))
  await page.goto('/practice/8')
  await expect(page.locator('.stem')).toHaveText('旧题')
  const result=await page.evaluate(async()=>{
    const path='/src/db/database.ts'
    const {db}:typeof import('../src/db/database')=await import(path)
    return [db.verno,await db.annotations.count(),await db.answerRecords.count(),
      (await db.questions.where('[bankId+groupId]').equals([8,'b1']).first())?.isFavorite]
  })
  expect(result).toEqual([3,0,1,true])
})

test('题干换行、旋转和重载后批注仍在选项字母上，橡皮按新布局命中',async({page})=>{
  await start(page)
  await page.evaluate(async()=>{
    const path='/src/db/database.ts'
    const {db}:typeof import('../src/db/database')=await import(path)
    await db.questions.update(1,{stem:'长题干自动换行测试。'.repeat(16)})
  })
  await expect(page.locator('.stem')).toContainText('长题干')
  await page.getByLabel('原位批注',{exact:true}).click()
  const overlay=page.getByLabel('原位批注画布')
  await expect(overlay).toHaveAttribute('data-active','true')
  const letter=page.locator('[data-ink-anchor="letter-B"]')
  async function mark() {
    await letter.scrollIntoViewIfNeeded()
    const box=(await letter.boundingBox())!
    await page.mouse.click(box.x+box.width/2,box.y+box.height/2)
  }
  await mark()
  await expect(overlay.locator('path[d]')).toHaveCount(1)
  await page.setViewportSize({width:390,height:860})
  await expect.poll(async()=>{
    const b=(await letter.boundingBox())!
    const p=(await overlay.locator('path[d]').boundingBox())!
    return Math.hypot(b.x+b.width/2-p.x-p.width/2,b.y+b.height/2-p.y-p.height/2)
  }).toBeLessThan(5)
  await expect.poll(()=>page.evaluate(async()=>{
    const path='/src/db/database.ts'
    const {db}:typeof import('../src/db/database')=await import(path)
    return (await db.annotations.toArray())[0]?.overlayStrokes[0]?.anchor?.key
  })).toBe('letter-B')
  await page.reload()
  await page.getByLabel('原位批注',{exact:true}).click()
  await expect(overlay.locator('path[d]')).toHaveCount(1)
  await page.getByLabel('整笔橡皮擦').click()
  await mark()
  await expect(overlay.locator('path[d]')).toHaveCount(0)
})

test.describe('平板手写输入', () => {
  test.use({hasTouch:true,viewport:{width:820,height:1100}})
  test('触屏默认仅笔写，草稿纸横滑不翻页，笔尖可连续画线',async({page},info)=>{
    await start(page)
    await page.getByRole('button',{name:'草稿纸',exact:true}).tap()
    const canvas=page.getByLabel('草稿画布')
    await expect(canvas).toHaveAttribute('data-active','true')
    const penOnly=page.getByLabel('仅笔写防误触')
    await expect(penOnly).toHaveAttribute('aria-pressed','true')
    const input=await page.context().newCDPSession(page)
    const box=(await canvas.boundingBox())!
    const y=box.y+100
    async function swipe() {
      await input.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:box.x+240,y}]})
      await input.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:box.x+80,y}]})
      await input.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
    }
    await swipe()
    await expect(canvas.locator('path[d]')).toHaveCount(0)
    await expect(page.getByText('第 1 题',{exact:true})).toBeVisible()
    await penOnly.tap()
    await expect(penOnly).toHaveAttribute('aria-pressed','false')
    await swipe()
    await expect(canvas.locator('path[d]')).toHaveCount(1)
    await expect(page.getByText('第 1 题',{exact:true})).toBeVisible()
    await penOnly.tap()
    await expect(penOnly).toHaveAttribute('aria-pressed','true')
    for(let i=0;i<=30;i++) {
      await input.send('Input.dispatchMouseEvent',{
        type:i===0?'mousePressed':i===30?'mouseReleased':'mouseMoved',
        x:box.x+50+i*7,y:y+25*Math.sin(i*.25),pointerType:'pen',
        button:'left',buttons:i===30?0:1,clickCount:1,force:i===30?0:(i+1)/32,
      })
    }
    await expect(canvas.locator('path[d]')).toHaveCount(2)
    await page.screenshot({path:info.outputPath('tablet-pen.png')})
    await expect(page.getByText('第 1 题',{exact:true})).toBeVisible()
  })
})
