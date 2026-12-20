import { test, expect, type Page } from '@playwright/test'
import { safeParseQuestionsJson } from '../src/services/importParser'
import { assembleImport, stitchCrossChunkFragments } from '../src/services/answerBackfill'
import { splitTextIntoChunks, stripPageNumbers } from '../src/services/fileExtractors'
import { prepareJobs, type PdfSource } from '../src/services/importJobs'
import { defaults } from '../src/services/settings'

const options = (letters: string) => [...letters].map(key => ({ key, text: '选项' + key }))
const q41 = { sourceNumber: '41', type: 'single', stem: '请选择下列说法中', options: options('AB'), answer: [] }
const fragment = {
  stemContinuation: '正确的一项。',
  options: [...options('EC'), { key: 'ｄ、', text: '选项D' }, { key: 'b', text: '重复的 B' }],
  explanationContinuation: '解析第二段。',
}
const answers = [{ targetType: 'choice', items: [{ sourceNumber: '41', answer: ['D'] }] }]
function chunk(chunkIndex: number, value: object) {
  return { chunkIndex, ...safeParseQuestionsJson(JSON.stringify(value)) }
}

test('跨页残片先补题干、选项和解析，再回填 D，原分片可重复使用', () => {
  const first = chunk(0,{questions:[{ ...q41, officialExplanation:'解析第一段。' }]})
  const second = chunk(1,{leadingFragment:fragment, answerBlocks:answers})
  expect(second.questions).toEqual([])
  const result = assembleImport([second,first])
  expect(result).toMatchObject({ matchedCount:1, stitchedCount:1, duplicates:0, remainingNoAnswerCount:0 })
  expect(result.questions).toHaveLength(1)
  expect(result.questions[0]).toMatchObject({
    stem:'请选择下列说法中正确的一项。', officialExplanation:'解析第一段。解析第二段。',
    options:options('ABCDE'), answer:['D'], autoMatchedAnswer:true, warnings:[],
  })
  expect(assembleImport([first,second])).toEqual(result)
  expect(first.questions[0].options).toEqual(options('AB'))
  expect(safeParseQuestionsJson('{"leadingFragment":{},"questions":[]}').leadingFragment).toBeUndefined()
  expect(() => safeParseQuestionsJson('{"leadingFragment":{"options":[{"text":"没有编号"}]}}')).toThrow(/编号/)
})

test('跨页修复已有答案 D 的警告，补齐后不再误报，孤立残片不跨缺页', () => {
  const first = chunk(0,[{...q41,answer:['D']}])
  expect(first.questions[0].warnings).toContain('答案与选项不匹配')
  const next = chunk(1,{ leadingFragment:fragment })
  expect(assembleImport([first,next]).questions[0].warnings).toEqual([])
  const missing = assembleImport([first,{ ...next,chunkIndex:2 }])
  expect(missing.unattached).toHaveLength(1)
  expect(missing.questions[0].options).toEqual(options('AB'))
  expect(assembleImport([first,chunk(1,{ answerBlocks:answers }),{...next,chunkIndex:2}]).unattached).toHaveLength(1)
  expect(assembleImport([next]).unattached).toHaveLength(1)
})

test('相邻同号题互补融合，保留长题干、有效答案、原解析和选项并集', () => {
  const long = q41.stem + '符合材料的两项。'
  const first = chunk(0,[{...q41,stem:long,answer:['D']}])
  const next = chunk(1,[{...q41,options:options('EDC'),officialExplanation:'原文解析'}])
  const result = assembleImport([first,{...next,overlapText:'B.选项B'}])
  expect(result.duplicates).toBe(1)
  expect(result.questions[0]).toMatchObject({stem:long,options:options('ABCDE'),answer:['D'],officialExplanation:'原文解析',warnings:[]})
  const extra = chunk(2,{ leadingFragment:{options:options('F')} })
  const { timeline } = stitchCrossChunkFragments([first,next,extra])
  expect(timeline).toHaveLength(1)
  expect(timeline[0]).toMatchObject({options:options('ABCDEF')})
  expect(assembleImport([first,chunk(1,[{...q41, options:options('ABCDE'), startsPaper:true}])]).questions).toHaveLength(2)
  expect(assembleImport([first,chunk(1,[{...q41, options:options('ABCDE'),type:'multiple'}])]).questions).toHaveLength(2)
  expect(assembleImport([first,{...next,overlapChars:0}]).questions[0].options).toHaveLength(5)
})

test('文本页码清理、纯空格题号边界和长题选项保护', () => {
  const source = '41 苯二氮䓬类题目\nA. 甲\nB. 乙\n— 21 —\n\n 22 \nC. 丙\nD. 丁\nE. 戊\n- 23 -\n42、下一题'
  expect(stripPageNumbers(source)).toBe('41 苯二氮䓬类题目\nA. 甲\nB. 乙\nC. 丙\nD. 丁\nE. 戊\n42、下一题')
  const numeric = '年份\n2025\n分数\n123\nA.\n10\nB. 20'
  expect(stripPageNumbers(numeric)).toBe(numeric)
  for (const sep of [' ', '  ', '\t', '、', '.', '．']) {
    const text = '40. ' + '甲'.repeat(22) + '\n41' + sep + '内容\nA. 乙\nB. 丙'
    expect(splitTextIntoChunks(text,32,0)[1]).toBe('41' + sep + '内容\nA. 乙\nB. 丙')
  }
  const longText = '41. ' + '题'.repeat(30) + '\nA. 甲\nB. 乙\nC. 丙\nD. 丁\nE. 戊'
  expect(splitTextIntoChunks(longText,48,0)[1]).toBe('A. 甲\nB. 乙\nC. 丙\nD. 丁\nE. 戊')
})

test('跳页 PDF 视觉和文本任务都保留文档缺口', async () => {
  const pdf: PdfSource = { total:3,close(){},async text(page){return '第' + page + '题'},async jpeg(){return ''} }
  for (const vision of [true,false]) {
    const jobs = await prepareJobs({pdf,files:[],range:'1,3',vision,keep:false,settings:defaults},new AbortController().signal,()=>{})
    expect(jobs.map(j=>j.chunkIndex)).toEqual([0,2])
  }
})

async function open(page: Page) {
  await page.goto('/')
  await expect(page.locator('.bank')).toBeVisible()
  await page.evaluate(()=>localStorage.setItem('ai_quiz_settings',JSON.stringify({
    apiKey:'mock',apiBaseUrl:'https://chat.test/v1',chatModel:'mock',visionModel:'vision-mock',
  })))
  await page.goto('/import')
}

for (const mode of ['视觉', '文本']) {
  test('真实 PDF ' + mode + '跨页缝合并刷新预览警告', async ({page}) => {
    const doc = await page.context().newPage()
    await doc.setContent('<div style="break-after:page">41 Example<br>A. first<br>B. second<br>— 21 —</div><div>C. third<br>D. fourth<br>E. fifth</div>')
    const buffer = await doc.pdf({width:'400px',height:'500px'})
    await doc.close()
    await open(page)
    let calls = 0
    const inputs: string[] = []
    await page.route('**/chat/completions',async route=>{
      const body = route.request().postDataJSON()
      const index = calls++
      expect(body.messages[0].content).toContain('leadingFragment')
      let payload
      if (mode === '视觉') {
        expect(body.messages[1].content[0].text).toContain('leadingFragment')
        payload = index === 0 ? {questions:[{ ...q41,answer:['D'] }]} : { leadingFragment:fragment }
      } else {
        inputs.push(body.messages[1].content)
        payload = {questions:[{...q41,options:options('ABCDE'),answer:['D']}]}
      }
      await route.fulfill({json:{choices:[{message:{content:JSON.stringify(payload)}}]}})
    })
    await page.getByLabel('选择导入文件').setInputFiles({name:'pages.pdf',mimeType:'application/pdf',buffer})
    await expect(page.getByLabel(/页码范围/)).toBeVisible()
    if (mode === '视觉') await page.getByText(/视觉识图模式/).click()
    await page.getByLabel(/并发数/).selectOption('1')
    await page.getByText('开始解析').click()
    await page.getByText('预览纠错').click()
    if (mode === '视觉') {
      expect(calls).toBe(2)
      await expect(page.getByText(/已将 1 处页首续文/)).toBeVisible()
    } else {
      expect(inputs).toHaveLength(1)
      expect(inputs[0]).toMatch(/B\. second\s+C\. third/)
      expect(inputs[0]).not.toContain('21')
    }
    await expect(page.locator('.draft-row')).toHaveCount(1)
    await expect(page.getByText('其中异常 0 题')).toBeVisible()
    await page.getByLabel('编辑第 1 题').click()
    await expect(page.getByLabel('选项 D',{exact:true})).toHaveValue('选项D')
    await expect(page.getByLabel('选项 E',{exact:true})).toHaveValue('选项E')
  })
}

test('超长 TXT 跨片续文和分离答案一同处理', async ({page})=>{
  await open(page)
  let calls = 0
  await page.route('**/chat/completions',async route=>{
    const body = route.request().postDataJSON()
    const text = body.messages[1].content
    expect(body.messages[0].content).toContain('leadingFragment')
    const payload = text.startsWith('41 ') ? { questions:[q41] } : { leadingFragment:fragment,answerBlocks:answers }
    calls++
    await route.fulfill({json:{choices:[{message:{content:JSON.stringify(payload)}}]}})
  })
  const source = '41 ' + '材料'.repeat(1250) + '\nA. 甲\nB. 乙\nC. 丙\nD. 丁\nE. ' + '续文'.repeat(350)
  await page.getByLabel('选择导入文件').setInputFiles({ name:'pages.txt',mimeType:'text/plain',buffer:Buffer.from(source) })
  await page.getByText('开始解析').click()
  await page.getByText('预览纠错').click()
  expect(calls).toBe(2)
  await expect(page.getByText('其中异常 0 题')).toBeVisible()
  await expect(page.getByText('已自动匹配答案')).toBeVisible()
  await expect(page.locator('.draft-row')).toContainText('答案　D')
})
