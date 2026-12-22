import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Check, CodeXml, Copy, FileText, FileUp, LoaderCircle, RefreshCw, X } from 'lucide-react'
import { ImportReview } from '../components/ImportReview'
import { Modal } from '../components/Modal'
import { fillMissingAnswersWithAI, needsAnswer, type AnswerProgress } from '../services/answerAiSolver'
import { SourcePicker, isImage } from '../components/SourcePicker'
import { openPdf, parsePageRange, readSheet, sheetDrafts, type Sheet } from '../services/fileExtractors'
import { importPrompt, safeParseQuestionsJson, type DraftQuestion } from '../services/importParser'
import { assembleImport, type ImportChunk, type ImportPreview } from '../services/answerBackfill'
import { prepareJobs, runQueue, type ImportJob, type PdfSource } from '../services/importJobs'
import { defaults, getEndpoint, loadSettings } from '../services/settings'

const message = (e: unknown) => e instanceof Error ? e.message : '解析失败，请检查文件。'

export default function ImportPage() {
  const [step, setStep] = useState(1)
  const [manual, setManual] = useState(false)
  const [json, setJson] = useState('')
  const [copied, setCopied] = useState(false)
  const [files, setFiles] = useState<File[]>([])
  const [sheet, setSheet] = useState<Sheet>()
  const [range, setRange] = useState('')
  const [scan, setScan] = useState(false)
  const [keep, setKeep] = useState(false)
  const [limit, setLimit] = useState(3)
  const [autoFill, setAutoFill] = useState(true)
  const [progress, setProgress] = useState<AnswerProgress>()
  const [fillNotice, setFillNotice] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [jobs, setJobs] = useState<ImportJob[]>([])
  const [review, setReview] = useState<ImportPreview>()
  const [busy, setBusy] = useState(false)
  const [settings] = useState(loadSettings)
  const pdf = useRef<PdfSource | undefined>(undefined)
  const active = useRef<AbortController | null>(null)
  const images = files.length > 0 && isImage(files[0])
  const vision = images || (!!pdf.current && scan)
  const endpoint = getEndpoint(settings, vision ? 'vision' : 'chat')
  const name = manual ? '' : files[0]?.name.replace(/\.[^.]+$/, '') ?? ''
  const failures = jobs.filter(j => j.error)
  const count = jobs.reduce((n, job) => n + (job.result?.questions.length ?? 0), 0)
  const blockCount = jobs.reduce((n, job) => n + (job.result?.answerBlocks.length ?? 0), 0)
  const fragmentCount = jobs.filter(job => job.result?.leadingFragment).length
  const groupCount = jobs.reduce((n, job) => n + (job.result?.sharedOptionGroups?.length ?? 0), 0)
  const completed = jobs.filter(j => j.result || (j.error && !['已中止', '未执行'].includes(j.error))).length

  useEffect(() => () => {
    active.current?.abort()
    active.current = null
    pdf.current?.close()
  }, [])
  useEffect(() => { window.scrollTo(0, 0) }, [step])

  function resetFile() {
    active.current?.abort()
    active.current = null
    pdf.current?.close()
    pdf.current = undefined
    setRange('')
    setScan(false)
    setFiles([])
    setSheet(undefined)
    setLoading(false)
    setError('')
  }

  async function select(incoming: File[]) {
    if (!incoming.length) return
    const first = incoming[0]
    if (incoming.every(isImage)) {
      const list = images ? files.concat(incoming) : incoming
      resetFile()
      setFiles(list)
      return
    }
    if (incoming.length !== 1 || !/\.(xlsx?|csv|docx|md|markdown|txt|pdf)$/i.test(first.name)) {
      setError('请选择一个支持的文档或表格，或一次选择多张图片。')
      return
    }
    resetFile()
    const controller = new AbortController()
    active.current = controller
    setLoading(true)
    setFiles([first])
    try {
      if (/\.(xlsx?|csv)$/i.test(first.name)) {
        const table = await readSheet(first)
        if (!controller.signal.aborted) setSheet(table)
      } else if (/\.pdf$/i.test(first.name)) {
        const source = await openPdf(first, controller.signal)
        if (controller.signal.aborted) source.close()
        else pdf.current = source
      }
    } catch (e) {
      if (!controller.signal.aborted) { setFiles([]); setError('读取失败。' + message(e)) }
    } finally {
      if (active.current === controller) {
        setLoading(false)
        active.current = null
      }
    }
  }

  async function copy() {
    setError('')
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(importPrompt)
      else {
        const field = document.createElement('textarea')
        field.value = importPrompt
        document.body.append(field)
        field.select()
        try { if (!document.execCommand('copy')) throw new Error() } finally { field.remove() }
      }
      setCopied(true)
    } catch { setError('无法访问剪贴板，请展开下方提示词手动复制。') }
  }

  const needsKey = !settings.apiKey.trim() && settings.apiBaseUrl.replace(/\/+$/, '') === defaults.apiBaseUrl
  async function fillAnswers(rows: DraftQuestion[], controller: AbortController) {
    if (needsKey) return '未配置文本模型的 API Key，已保留空答案。可手动填写或在设置中配置后重试。'
    const result = await fillMissingAnswersWithAI(rows, settings, {
      concurrency: limit, signal: controller.signal,
      onProgress: value => { if (active.current === controller) setProgress(value) },
    })
    const messages = []
    if (result.aborted) messages.push('已中止，保留本次已补全的 ' + result.filledCount + ' 题。')
    if (result.failedCount) messages.push(result.failedCount + ' 题未取得有效答案，可修正或重试。')
    if (result.firstError) messages.push(result.firstError)
    return messages.join(' ')
  }

  async function manualFill(rows: DraftQuestion[]) {
    const controller = new AbortController()
    active.current = controller
    try {
      setFillNotice(await fillAnswers(rows, controller))
    } finally {
      if (active.current === controller) { active.current = null; setProgress(undefined) }
    }
  }

  function assemble(chunks: ImportChunk[]) {
    const result = assembleImport(chunks)
    if (!result.questions.length) throw new Error(result.unresolved.length ? '仅识别到共用备选答案，请同时提供对应的子题。' :
      result.blockCount ? '仅识别到答案，请同时提供题目。' : '没有可导入的题目。')
    return result
  }

  function fromJobs(list: ImportJob[]) {
    return assemble(list.map(j => ({
      ...(j.result ?? { questions: [], answerBlocks: [], source: j.source && { ...j.source, failed: true } }),
      chunkIndex: j.chunkIndex, overlapChars: j.overlapText.length, overlapText: j.overlapText,
    })))
  }

  async function preview(result: ImportPreview, controller: AbortController, allowFill = autoFill) {
    const note = allowFill && result.questions.some(needsAnswer)
      ? await fillAnswers(result.questions, controller) : ''
    if (active.current !== controller) return
    setFillNotice(note)
    setProgress(undefined)
    setReview(result)
    setStep(3)
    setJobs([])
    setError('')
  }

  async function start(action: 'parse' | 'retry' | 'review' = 'parse') {
    if (active.current || busy) return
    const controller = new AbortController()
    const { signal } = controller
    active.current = controller
    setBusy(true)
    setError('')
    try {
      if (action === 'review') {
        const stopped = jobs.some(j => j.error === '已中止' || j.error === '未执行')
        await preview(review ?? fromJobs(jobs), controller, autoFill && !stopped)
        return
      }
      if (pdf.current && !manual) parsePageRange(range, pdf.current.total)
      if (action === 'parse') setJobs([])
      setStep(2)
      setStatus('正在读取材料…')
      if (manual || sheet) {
        await new Promise(resolve => setTimeout(resolve, 0))
        signal.throwIfAborted()
        const data = manual ? safeParseQuestionsJson(json) : { questions: sheetDrafts(sheet!), answerBlocks: [] }
        const source = manual ? { label: '手动 JSON', text: json } :
          { label: files[0].name, text: [sheet!.headers, ...sheet!.rows].map(row => row.join('\t')).join('\n') }
        await preview(assemble([{ ...data, chunkIndex: 0, overlapChars: 0, source }]), controller)
        return
      }
      const list = action === 'retry' ? jobs : await prepareJobs({
        files, pdf: pdf.current, range, vision, keep, settings,
      }, signal, setStatus)
      signal.throwIfAborted()
      setStatus(vision ? '正在识图拆题' : '正在分片拆题')
      const report = () => { if (active.current === controller) setJobs([...list]) }
      await runQueue(list, limit, signal, report)
      if (active.current === controller) {
        // 留给失败分片重试的机会，避免用 AI 抢先填上尚未读到的卷末答案。
        if (autoFill && !signal.aborted && list.every(j => j.result) && list.some(j => j.result?.questions.some(needsAnswer))) {
          const result = fromJobs(list)
          if (result.questions.some(needsAnswer)) {
            await preview(result, controller)
            return
          }
          setReview(result)
        }
        setStatus(signal.aborted ? '解析已中止' : list.some(j => j.error) ? '部分分片未完成' : '解析完成')
      }
    } catch (e) {
      if (active.current !== controller) return
      if (signal.aborted) setStatus('解析已中止')
      else { setStep(1); setError(message(e)) }
    } finally {
      if (active.current === controller) {
        active.current = null
        setProgress(undefined)
        setBusy(false)
      }
    }
  }

  const filling = progress && <div aria-live="polite" className="grid min-w-0 gap-3">
    <p className="font-semibold">正在用 AI 补全无答案题参考答案（已完成 {progress.completed} / {progress.total} 题）</p>
    <progress className="h-2 w-full rounded-full accent-brand" max={progress.total} value={progress.completed}/>
    <p className="text-sm text-muted">已补全 {progress.filledCount} 题 · 失败 {progress.failedCount} 题。中止会保留已补全的答案。</p>
    <button className="btn secondary justify-self-end text-rose-600" onClick={() => active.current?.abort()}>中止补全</button>
  </div>
  return <div className="import-flow">
    <ol className="steps" aria-label="导入步骤">
      {['选择来源', '解析进度', '预览入库'].map((label, i) =>
        <li key={label} className={i + 1 <= step ? 'reached' : ''} aria-current={i + 1 === step ? 'step' : undefined}>
          <span>{i + 1 < step ? <Check size={16}/> : i + 1}</span>{label}
        </li>)}
    </ol>
    {step === 1 && <section className="panel min-w-0">
      <div className="mb-5 flex flex-wrap items-center gap-2 border-b border-line pb-4">
        <div className="segmented">
          <button className="tab" aria-pressed={!manual} onClick={() => { setManual(false); setError('') }}><FileUp size={17}/>文件导入</button>
          <button className="tab" aria-pressed={manual} onClick={() => { setManual(true); setError('') }}><CodeXml size={17}/>手动粘贴 JSON</button>
        </div>
      </div>
      {manual ? <>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base">粘贴题目 JSON</h2>
          <button className="btn secondary compact" onClick={copy}><Copy size={15}/>{copied ? '已复制标准拆题 Prompt' : '一键复制标准拆题 Prompt'}</button>
        </div>
        <textarea aria-label="题目 JSON" className="font-mono" rows={10} spellCheck={false} value={json} onChange={e => setJson(e.target.value)}
          placeholder={'{"questions":[{"sourceNumber":"1","type":"fill","stem":"一加一是____。","answer":[]}],"answerBlocks":[{"targetType":"fill","items":[{"sourceNumber":"1","answer":["2"]}]}]}'}/>
        <p className="mt-2 text-xs text-muted">支持旧版题目数组和 B1 共用选项 sharedOptionGroups。多套卷混排时，请用 afterQuestion 标明每个答案区前有几道题。</p>
        <details className="mt-3 text-sm text-muted"><summary className="cursor-pointer">查看标准拆题 Prompt</summary>
          <p className="mt-3 break-words whitespace-pre-wrap">{importPrompt}</p>
        </details>
      </> : <>
        <SourcePicker select={select} sheet={sheet} change={setSheet} empty={!files.length} images={images}/>
        {files.length > 0 && <div className="mt-4 max-h-52 overflow-auto rounded-xl border border-line">
          {files.map((file, i) => <div key={i} className="flex items-center gap-3 border-b border-line px-3 py-1 text-sm last:border-0">
            {loading ? <LoaderCircle className="animate-spin text-brand" size={18}/> : <FileText size={18} className="text-brand"/>}
            <span className="min-w-0 flex-1 truncate">{i + 1}. {file.name}</span>
            <span className="text-xs text-muted">{Math.ceil(file.size / 1024)} KB</span>
            <button aria-label={'移除文件 ' + (i + 1)} className="p-3 text-muted hover:text-rose-600"
              onClick={() => files.length === 1 ? resetFile() : setFiles(files.filter((_, n) => i !== n))}><X size={16}/></button>
          </div>)}
        </div>}
        {pdf.current && <div className="mt-5 grid gap-4">
          <h3 className="text-base">PDF 解析方式</h3>
          <div className="grid gap-3 lg:grid-cols-2">
            <label className="mode"><input type="radio" name="pdf" checked={!scan} onChange={() => setScan(false)}/>文本提取模式 · 纯文字 PDF</label>
            <label className="mode"><input type="radio" name="pdf" checked={scan} onChange={() => setScan(true)}/>视觉识图模式 · 公式或扫描件</label>
          </div>
          <label>页码范围（共 {pdf.current.total} 页）<input value={range} className="mt-2 w-full" placeholder="留空为全部页，例如 1-20 或 1,3-5"
            onChange={e => setRange(e.target.value)}/></label>
        </div>}
        {images && <label className="mt-4 flex items-center gap-2"><input type="checkbox" checked={keep}
          onChange={e => setKeep(e.target.checked)}/>保留原图作为题目配图</label>}
        {files.length > 0 && !sheet && !loading && <div className="mt-5 grid items-end gap-3 rounded-xl bg-slate-50 p-4 sm:grid-cols-[1fr_120px]">
          <div className="min-w-0 break-words text-sm">
            <b>{vision ? '视觉模型' : '文本模型'} · {endpoint.model}</b>
            <p className="mt-1 leading-6 text-muted">可同时导入试题和卷末参考答案，系统将按原文顺序自动匹配。</p>
            <p className="mt-1 leading-6 text-muted">将向 {endpoint.base} 发送{vision ? '图片' : '提取的文字'}，可能产生费用。
              <Link to="/settings" className="text-brand underline">配置接口</Link></p>
            {vision && !settings.visionApiKey?.trim() && settings.visionBaseUrl && <p className="mt-1 text-amber-700">将复用主接口密钥。</p>}
          </div>
          <label>并发数<select value={limit} onChange={e => setLimit(Number(e.target.value))}>
            {[1,2,3,4,5,6,7,8].map(n => <option key={n}>{n}</option>)}
          </select></label>
        </div>}
      </>}
      <div className="mt-5 rounded-xl bg-slate-50 p-4 text-sm">
        <label className="flex cursor-pointer items-start gap-2 leading-6">
          <input type="checkbox" className="mt-1 shrink-0 accent-brand" checked={autoFill} onChange={e => setAutoFill(e.target.checked)}/>
          无答案题自动用 AI 补全参考答案（仅录答案，解析留到刷题时按需生成）
        </label>
        {autoFill && <p className="mt-2 break-all text-xs leading-5 text-muted">
          {needsKey ? '未填写文本模型 API Key，将跳过补全。' :
            '匹配卷末答案后，仅将剩余缺答案题的题干和选项发送至 ' + settings.apiBaseUrl + '（' + settings.chatModel + '），可能产生费用。'}
          <Link to="/settings" className="text-brand underline">配置接口</Link>
        </p>}
      </div>
      {error && <p role="alert" className="feedback failure mt-4 break-words">{error}</p>}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13px] text-muted">{(manual || sheet) && (!autoFill || needsKey) ? '仅在本地解析，不消耗 API 额度' : '确认入库前，题目不会写入数据库'}</p>
        <button className="btn primary w-full sm:w-auto" disabled={busy || loading || (manual ? !json.trim() : !files.length)}
          onClick={() => start()}>{loading ? '读取中…' : '开始解析'}<ArrowRight size={17}/></button>
      </div>
    </section>}
    {step === 2 && progress && <section className="panel min-w-0">{filling}</section>}
    {step === 2 && !progress && <section className="panel min-w-0">
      <h2 className="flex items-center gap-2">{busy && <LoaderCircle size={20} className="animate-spin text-brand"/>}{status}</h2>
      <div aria-live="polite" className="mt-5 flex flex-wrap justify-between gap-2 text-sm">
        <span>已处理 {completed} / {jobs.length} 个分片</span>
        <span>已识别 {blockCount} 个独立答案区</span>
        {fragmentCount > 0 && <span>检测到 {fragmentCount} 处页首续文</span>}
        {groupCount > 0 && <span>识别到 {groupCount} 组 B1 共用选项</span>}
        <span className="font-semibold text-brand">已成功解析 {count} 题</span>
      </div>
      <progress className="mt-3 h-2 w-full overflow-hidden rounded-full accent-brand" max={jobs.length || 1}
        value={jobs.length ? completed : undefined}/>
      {!busy && !count && (blockCount > 0 || fragmentCount > 0 || groupCount > 0) && <p className="feedback mt-4">未检测到完整题目，请在导入范围内同时包含题目页。</p>}
      {failures.length > 0 && <div className="feedback failure mt-5">
        <strong>失败或未完成的分片（{failures.length}）</strong>
        <ul className="mt-2 max-h-56 space-y-2 overflow-auto break-words">
          {failures.map((j, i) => <li key={i}>{j.name} · {j.error}</li>)}
        </ul>
      </div>}
      <div className="mt-6 flex flex-wrap justify-end gap-3">
        {busy ? <button className="btn secondary text-rose-600" onClick={() => active.current?.abort()}>中止解析</button> : <>
          <button className="btn secondary" onClick={() => { setStep(1); setJobs([]); setReview(undefined) }}>返回配置</button>
          {failures.length > 0 && <button className="btn secondary" onClick={() => start('retry')}><RefreshCw size={16}/>重试失败分片</button>}
          {count > 0 && <button className="btn primary" onClick={() => start('review')}>
            {failures.length ? '仅预览成功题目' : '预览纠错'}<ArrowRight size={16}/></button>}
        </>}
      </div>
    </section>}
    {step === 3 && progress && <Modal title="AI 补全参考答案" onClose={() => active.current?.abort()}>{filling}</Modal>}
    {step === 3 && review && <ImportReview review={review} suggestedName={name} fill={manualFill} fillNotice={fillNotice}
      pdf={manual ? undefined : pdf.current} back={() => { setStep(1); setReview(undefined) }}/>}
  </div>
}
