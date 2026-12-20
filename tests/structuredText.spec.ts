import { expect, test } from '@playwright/test'
import JSZip from 'jszip'
import { assembleImport } from '../src/services/answerBackfill'
import { detectAnswerLines, parseAnswerKeyText } from '../src/services/answerMatcher'
import { splitTextIntoChunks } from '../src/services/fileExtractors'
import { prepareJobs, runQueue } from '../src/services/importJobs'
import { normalizeDraft, safeParseQuestionsJson } from '../src/services/importParser'
import { defaults } from '../src/services/settings'
import { partitionExamText } from '../src/services/structuredText'

const options = 'A.甲 B.乙 C.丙 D.丁 E.戊'
const source = [
  'B型题（请选最佳答案）', '1~2题共用各选答案', options, '1．第一题', '2，第二题',
  'A.一 B.二 C.三 D.四 E.五', '3~5 题共用备选答案', '3．第三题', '4第四题', '5．第五题',
  '参考答案（仅供参考）', '1−5', '', 'CABED', '6-10 BCDAA', '11-15 AABCDE',
]

test('两个独立卷的完整 B1 题和换行答案表无需模型，选项倒置且原题号相同', async () => {
  const text = source.join('\n')
  const file = new File([text, '\n', text.replace('CABED', 'ABCDE')], '试卷.txt')
  const signal = new AbortController().signal
  const jobs = await prepareJobs({ files: [file], range: '', keep: false, vision: false, settings: defaults }, signal, () => {})
  await runQueue(jobs, 3, signal, () => {})
  expect(jobs.every(j => j.result && !j.error)).toBe(true)
  const result = assembleImport(jobs.map(j => ({ chunkIndex: j.chunkIndex, ...j.result! })))
  expect(result.boundCount).toBe(10)
  expect(new Set(result.questions.map(q => q.groupId)).size).toBe(4)
  expect(result.questions.every(q => !q.warnings.length && q.options.length === 5)).toBe(true)
  expect(result.questions.map(q => q.answer[0]).join('')).toBe('CABEDABCDE')
  expect(result.questions[1].options[0].text).toBe('甲')
  expect(result.questions[2].options[0].text).toBe('一')
  expect(result.sourceNotes).toHaveLength(2)
})

test('分离答案保留换行位置、跳过错误范围，简答题按边界转录', () => {
  const t = '说明\r\n116−120\r\n\r\nABCED\n121-125\nABCD\n126-130\nEDCBA'
  expect(parseAnswerKeyText(t)).toMatchObject({116:['A'],120:['D'],126:['E']})
  expect(parseAnswerKeyText(t)[121]).toBeUndefined()
  expect(detectAnswerLines(t).blocks[1].offset).toBe(t.indexOf('126'))
  const parts = partitionExamText('答案\n简答题\n1①首题。2(1）次题\n（2）续文\n3.\n第三题\n选择\n1ABCDA\n6ABCD\n11ABCDAC')
  expect(parts).toHaveLength(2)
  expect(parts[0]).toMatchObject({result:{answerBlocks:[{targetType:'short',items:[
    {answer:['①首题。']},{answer:['(1）次题\n（2）续文']},{answer:['第三题']},
  ]}]}})
  expect('result' in parts[1] && parts[1].result.sourceNotes).toHaveLength(2)
})

test('缺选项、缺子题或疑似带答案的题保留在原文，切片遇到下卷低题号恢复', () => {
  for (const text of ['1~2题共用备选答案\nA.甲 B.乙\n1.第一题\n2.第二题',
    '1~2题共用备选答案\n' + options + '\n1.第一题',
    '1~2题共用备选答案\n' + options + '\n1.第一题【答案】C\n2.第二题']) {
    expect(partitionExamText(text)).toEqual([{text,followsAnswerTable:false}])
  }
  const head = '139~140题共用备选答案\n139.第一题\n140.第二题\n'
  const text = head + '1.新卷第一题\nA.甲 B.乙\n2.新卷第二题\nA.一 B.二'
  expect(splitTextIntoChunks(text, head.length + 10, 0)[1]).toMatch(/^1\.新卷第一题/)
})

test('后卷已填题不将多余答案错配给上一卷', () => {
  const q = normalizeDraft({ sourceNumber:'1', type:'single', options:['甲','乙'], stem:'上一卷' })
  const result = assembleImport([{ chunkIndex:0, questions:[q, { ...q, stem:'下一卷', startsPaper:true, answer:['A'] }],
    answerBlocks:[{targetType:'choice',items:[{sourceNumber:'1',answer:['B']}]}] }])
  expect(result.questions[0].answer).toEqual([])
  expect(result.remainingNoAnswerCount).toBe(1)
})

test('模型错把原题号当偏移时，使用完整子题补足缺失的共享选项', () => {
  const data = safeParseQuestionsJson(JSON.stringify({
    sharedOptionGroups:[{rangeStart:'121',rangeEnd:'122',afterQuestion:120,options:[]}],
    questions:[{type:'single',sourceNumber:'121',stem:'第一题',options:['甲','乙','丙','丁','戊'],answer:['A']},
      {type:'single',sourceNumber:'122',stem:'第二题',options:[],answer:['E']}],
  }))
  const {questions, unresolved} = assembleImport([{chunkIndex:0,...data}])
  expect(questions[1].warnings).toEqual([])
  expect(questions[1].options).toEqual(questions[0].options)
  expect(questions[1].options[0]).not.toBe(questions[0].options[0])
  expect(unresolved).toEqual([])
})

test('Word 数学对象题号范围和多行表格在预览中正确还原', async ({page}) => {
  const zip = new JSZip()
  const body = source.map((s,i) => '<w:p><w:r>' + (i === 11 ? '<m:oMath><m:r><m:t>1−5</m:t></m:r></m:oMath>' :
    '<w:t>' + s + '</w:t>') + '</w:r></w:p>').join('')
  zip.file('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><w:body>'+body+'</w:body></w:document>')
  await page.goto('/import')
  await page.getByLabel('选择导入文件').setInputFiles({name:'配伍.docx',mimeType:'application/octet-stream',
    buffer:await zip.generateAsync({type:'nodebuffer'})})
  await page.getByRole('button',{name:'开始解析'}).click()
  await page.getByRole('button',{name:'预览纠错'}).click()
  await expect(page.getByText('已为 5 道 B1 配伍题绑定共用选项。')).toBeVisible()
  await expect(page.getByText('其中异常 0 题')).toBeVisible()
  await expect(page.getByText(/11–15 的答案数与题号范围不符/)).toBeVisible()
})
