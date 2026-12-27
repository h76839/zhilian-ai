import { TypeFilterBar } from './TypeFilterBar'
import { countTypes, typeColors, type TypeFilter, selfGraded } from '../services/questionTypes'
import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, Check, ChevronDown, CopyCheck, Database, FileSearch, ListChecks, PencilLine, Plus, Sparkles, Trash2, X } from 'lucide-react'
import { PaperAudit } from './PaperAudit'
import { needsAnswer } from '../services/answerAiSolver'
import type { PdfSource } from '../services/importJobs'
import { syncGroupOptions, type ImportPreview } from '../services/answerBackfill'
import { AnswerMatcher } from './AnswerMatcher'
import { db, importQuestions } from '../db/database'
import { checkDraft, judgeOptions, normalizeAnswers, type DraftQuestion } from '../services/importParser'
import { questionTypes } from '../services/practice'
import { MathMarkdown } from './MathMarkdown'
import { Modal } from './Modal'

type Draft = DraftQuestion

function Photo({ blob }: { blob: Blob }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    const src = URL.createObjectURL(blob)
    setUrl(src)
    return () => URL.revokeObjectURL(src)
  }, [blob])
  return url && <img className="mt-3 max-h-60 max-w-full rounded-lg object-contain" alt="待导入配图" src={url}/>
}

function Editor({ q, update, sync }: { q: Draft; update: (next: Draft) => void; sync: () => number }) {
  const [synced, setSynced] = useState<number>()
  const [answer, setAnswer] = useState(q.answer.join(selfGraded(q.type) ? '\n' : '、'))
  const [tags, setTags] = useState(q.tags.join('、'))
  const patch = (change: Partial<Draft>) => {
    if (change.options) setSynced(undefined)
    update(checkDraft({
      ...q, ...change, autoMatchedAnswer: 'answer' in change || 'sourceNumber' in change ? false : q.autoMatchedAnswer,
      ...('answer' in change && { answerSource: 'original', rejectedOptionKeys: undefined }),
    }))
  }
  function changeType(type: Draft['type']) {
    const options = type === 'judge' ? judgeOptions() : selfGraded(type) ? [] : q.options
    const detach = type === 'judge' || selfGraded(type)
    patch({ type, options, answer: normalizeAnswers(type, answer),
      ...(detach && { groupId: undefined, groupLabel: undefined }) })
  }
  function option(i: number, key: string, text: string) {
    patch({ options: q.options.map((o, n) => n === i ? { key, text } : o) })
  }

  return <div className="mt-4 grid min-w-0 items-start gap-5 border-t border-line pt-4 xl:grid-cols-2">
    <div className="grid min-w-0 gap-4">
      <label>原题号<input className="mt-1 w-full" inputMode="numeric" placeholder="可选，仅填写数字"
        value={q.sourceNumber ?? ''} onChange={e => patch({ sourceNumber: e.target.value.normalize('NFKC').replace(/\D/g, '') || undefined })}/></label>
      <label>题型
        <select aria-label="题型" value={q.type} onChange={e => changeType(e.target.value as Draft['type'])}>
          {Object.entries(questionTypes).map(([key, title]) => <option value={key} key={key}>{title}</option>)}
        </select>
      </label>
      <label>题干<textarea aria-label="题干" rows={4} value={q.stem} onChange={e => patch({ stem: e.target.value })}/></label>
      {!selfGraded(q.type) && <div className="grid min-w-0 gap-2">
        <span className="text-sm font-medium">选项</span>
        {q.options.map((o, i) => <div className="flex min-w-0 items-center gap-2" key={i}>
          <input className="w-14 shrink-0 text-center" aria-label={'选项编号 ' + (i + 1)} value={o.key}
            onChange={e => option(i, e.target.value.trim().toUpperCase(), o.text)}/>
          <textarea rows={1} className="min-w-0 flex-1" aria-label={'选项 ' + o.key} value={o.text}
            onChange={e => option(i, o.key, e.target.value)}/>
          <button className="icon-btn" aria-label={'删除选项 ' + o.key}
            onClick={() => patch({ options: q.options.filter((_, n) => n !== i) })}><X size={16}/></button>
        </div>)}
        <button className="btn secondary compact justify-self-start" onClick={() => {
          const key = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].find(k => !q.options.some(o => o.key === k))
          patch({ options: [...q.options, { key: key ?? String(q.options.length + 1), text: '' }] })
        }}><Plus size={15}/>添加选项</button>
        {q.groupId && q.type !== 'judge' && <div className="mt-1 flex flex-wrap items-center gap-2">
          <button className="btn compact gap-1.5 bg-cyan-50 text-cyan-800 hover:bg-cyan-100"
            onClick={() => setSynced(sync())}><CopyCheck size={16}/>同步当前选项到本组全部题</button>
          {synced !== undefined && <span className="text-xs text-brand" role="status">
            {synced ? '已同步至同组另外 ' + synced + ' 题' : '当前列表没有其他同组题目'}
          </span>}
        </div>}
      </div>}
      <label>答案<textarea aria-label="答案" rows={selfGraded(q.type) ? 3 : 1} value={answer}
        placeholder={q.type === 'fill' ? '每空一行，按顺序填写' : selfGraded(q.type) ? '输入参考答案' : '如 A 或 A、C'} onChange={e => {
          setAnswer(e.target.value)
          patch({ answer: normalizeAnswers(q.type, e.target.value) })
        }}/></label>
      <label>解析<textarea aria-label="解析" rows={3} value={q.officialExplanation} onChange={e => patch({ officialExplanation: e.target.value })}/></label>
      <label>标签<input className="mt-1 w-full" value={tags} placeholder="用逗号分隔" onChange={e => {
        setTags(e.target.value)
        patch({ tags: e.target.value.split(/[,，、;；]/).map(t => t.trim()).filter(Boolean) })
      }}/></label>
    </div>
    <section className="min-w-0 rounded-xl bg-canvas p-4 xl:sticky xl:top-5" aria-label="实时预览">
      <h3 className="mb-3 text-base text-brand">实时预览</h3>
      <MathMarkdown content={q.stem || '尚未填写题干'}/>
      {q.imageBlobs?.map((blob, i) => <Photo key={i} blob={blob}/>)}
      {!selfGraded(q.type) && q.options.map((o, i) => <div key={i} className="mt-2 flex gap-2 rounded-lg bg-paper p-3">
        <b className="text-brand">{o.key}</b><MathMarkdown content={o.text}/>
      </div>)}
      <p className="mt-4 mb-1 font-semibold text-brand">答案</p>
      <MathMarkdown content={q.answer.join('、') || '待补充'}/>
      {q.officialExplanation && <><p className="mt-4 mb-1 font-semibold text-brand">解析</p>
        <MathMarkdown content={q.officialExplanation}/></>}
    </section>
  </div>
}

const size = 12
export function ImportReview({ review, suggestedName, pdf, back, fill, fillNotice }: {
  review: ImportPreview; suggestedName: string; pdf?: PdfSource; back: () => void
  fill: (questions: Draft[]) => Promise<void>; fillNotice: string
}) {
  const [drafts, setDrafts] = useState<Draft[]>(review.questions)
  const missing = drafts.filter(q => !q.answer.length).length
  const [matching, setMatching] = useState(false)
  const [scope, setScope] = useState(-1)
  const [audit, setAudit] = useState<{ index: number; id?: string }>()
  const [notice, setNotice] = useState('')
  const [type, setType] = useState<TypeFilter>('all')
  const [onlyIssues, setOnlyIssues] = useState(false)
  const [onlyAi, setOnlyAi] = useState(false)
  const [page, setPage] = useState(0)
  const [open, setOpen] = useState('')
  const [append, setAppend] = useState(false)
  const [name, setName] = useState(suggestedName)
  const [description, setDescription] = useState('')
  const [bank, setBank] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState<'back' | 'issues'>()
  const banks = useLiveQuery(() => db.banks.toArray())
  const navigate = useNavigate()
  const issues = drafts.filter(q => q.warnings.length).length
  const inScope = (q: Draft) => scope < 0 || q.paperIndex === scope
  const inferred = drafts.filter(q => q.answerSource === 'ai_inferred').length
  const pending = drafts.filter(q => inScope(q) && needsAnswer(q))
  const counts = countTypes(drafts.filter(inScope).map(q => q.type))
  const visible = drafts.map((q, i) => ({ q, i })).filter(({ q }) => inScope(q) &&
    (q.tempId === open || ((type === 'all' || q.type === type) && (!onlyIssues || q.warnings.length) && (!onlyAi || q.answerSource === 'ai_inferred'))))
  const pages = Math.max(1, Math.ceil(visible.length / size))
  const current = Math.min(page, pages - 1)
  const dest = append ? banks?.find(b => b.id === Number(bank))?.name : name.trim()
  function turn(n: number) { setOpen(''); setPage(n) }
  function editFromAudit(id: string, next: Draft[]) {
    setAudit(undefined)
    setDrafts(next)
    const index = next.findIndex(q => q.tempId === id)
    setType('all')
    setOnlyIssues(false)
    setOnlyAi(false)
    setScope(-1)
    setPage(Math.floor(index / size))
    setOpen(id)
    requestAnimationFrame(() => document.getElementById('draft-' + id)?.scrollIntoView({ block: 'start' }))
  }
  function sync(source: Draft) {
    const updated = syncGroupOptions(drafts, source)
    setDrafts(updated)
    return updated.filter((q, i) => q !== drafts[i]).length
  }

  async function completeAnswers() {
    // 编辑器和核对台使用同一份草稿。请求期间仅修改副本，中止后一起应用已完成的题目。
    const copies = pending.map(q => ({ ...q }))
    await fill(copies)
    const updates = new Map(copies.map(q => [q.tempId, q]))
    setDrafts(old => old.map(q => needsAnswer(q) ? updates.get(q.tempId) ?? q : q))
    setNotice('')
    turn(0)
  }

  async function save() {
    if (busy || !dest || !drafts.length) return
    setConfirm(undefined)
    setBusy(true)
    setError('')
    try {
      await importQuestions(append ? { bankId: Number(bank) } : { name, description }, drafts)
      navigate('/', { replace: true, state: { importNotice: '成功导入 ' + drafts.length + ' 道题至「' + dest + '」。' } })
    } catch (e) {
      setError('入库失败，已回滚本次写入。' + (e instanceof Error ? e.message : '请检查浏览器存储空间。'))
      setBusy(false)
    }
  }

  return <div className="grid min-w-0 gap-4">
    <section className="feedback border-line bg-soft flex items-start gap-3" aria-label="自动匹配汇总">
      <ListChecks size={21} className="mt-0.5 text-ai-text"/>
      <div>
        <strong>已自动识别 {review.blockCount} 个独立答案区，就近回填 {review.matchedCount} 题答案，仍有 {missing} 题未匹配到答案</strong>
        <p className="text-ai-text">AI 补全答案 {inferred} 题{inferred > 0 && '，请对照原文复核后入库。'}</p>
        {review.stitchedCount > 0 && <p>已将 {review.stitchedCount} 处页首续文接回对应题目或共用选项。</p>}
        {review.boundCount > 0 && <p>已为 {review.boundCount} 道 B1 配伍题绑定共用选项。</p>}
        {review.unmatchedAnswerCount > 0 && <p>另有 {review.unmatchedAnswerCount} 条答案未找到上方同号、题型相符且缺答案的题目。</p>}
      </div>
    </section>
    {fillNotice && missing > 0 && <p role="status" className="break-words rounded-xl bg-amber-50 p-4 text-sm text-amber-900">{fillNotice}</p>}
      {review.sourceNotes.length > 0 && <section className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
        <strong>原文答案表有疑点，请核对</strong>
        {review.sourceNotes.map((note, i) => <p className="mt-1" key={i}>{note}</p>)}
      </section>}
      {review.unresolved.length > 0 && <details className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
      <summary className="cursor-pointer font-medium">{review.unresolved.length} 组共用选项未匹配到全部子题，展开核对</summary>
      {review.unresolved.map((group, i) => <div key={i} className="mt-3 break-words whitespace-pre-wrap">
        <b>第 {group.chunkIndex + 1} 页或分片 · {group.label || group.rangeStart + '~' + group.rangeEnd + ' 题'}</b>
        {group.options.map((o, n) => <p key={n}>{o.key}. {o.text}</p>)}
      </div>)}
    </details>}
    {review.unattached.length > 0 && <details className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
      <summary className="cursor-pointer font-medium">{review.unattached.length} 处续文缺少相邻的上一题，未自动合并。展开核对</summary>
      {review.unattached.map(({ chunkIndex, fragment }) => <div key={chunkIndex} className="mt-3 break-words whitespace-pre-wrap">
        <b>第 {chunkIndex + 1} 页或分片</b>
        <p>{fragment.stemContinuation}</p>
        {fragment.options?.map((o, i) => <p key={i}>{o.key}. {o.text}</p>)}
        <p>{fragment.explanationContinuation}</p>
      </div>)}
    </details>}
    <section className="panel min-w-0">
      <div className="mb-4 flex flex-wrap items-center gap-3 border-b border-line pb-4">
        <button className="btn secondary compact" disabled={busy} onClick={() => setAudit({ index: Math.max(0, scope) })}>
          <FileSearch size={17}/>分卷核对</button>
        {review.papers.length > 1 && <select aria-label="预览试卷" className="!mt-0 !w-auto max-w-full sm:max-w-xs"
          value={scope} onChange={e => { setScope(Number(e.target.value)); turn(0) }}>
          <option value={-1}>全部 {review.papers.length} 套试卷</option>
          {review.papers.map(p => <option key={p.index} value={p.index}>{p.title}</option>)}
        </select>}
        <p className="text-xs leading-5 text-muted">{scope < 0 ? '检查缺题、重号和答案错位，查看原文。' :
          '当前显示本卷 ' + drafts.filter(inScope).length + ' 题，匹配仅限本卷。确认入库会保存全部试卷。'}</p>
      </div>
      <div className="review-actions flex flex-wrap items-center gap-3">
        <h2 className="mr-auto">共解析 {drafts.length} 题，<span className={issues ? 'text-amber-700' : 'text-brand'}>其中异常 {issues} 题</span></h2>
        {pending.length > 0 && <button className="btn compact bg-ai-bg text-ai-text" disabled={busy}
          onClick={completeAnswers}><Sparkles size={16}/>AI 补全剩余无答案题</button>}
        <button className="btn primary compact" disabled={busy || !drafts.length}
          onClick={() => setMatching(true)}><ListChecks size={17}/>匹配分离答案</button>
        <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" checked={onlyAi}
          onChange={e => { setOnlyAi(e.target.checked); turn(0) }}/>仅看 AI 补全题</label>
        <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" checked={onlyIssues}
          onChange={e => { setOnlyIssues(e.target.checked); turn(0) }}/>仅看异常题</label>
      </div>
      <div className="mt-4"><TypeFilterBar counts={counts} value={type}
        onChange={next => { setType(next); turn(0) }}/></div>
      {review.duplicates > 0 && <p className="mt-3 text-sm text-muted">已合并 {review.duplicates} 条相邻分片的重复或互补题目。</p>}
      {notice && <p role="status" className="mt-3 text-sm text-brand">{notice}</p>}
      <div className="mt-4 divide-y divide-line">
        {!visible.length && <p className="py-5 text-sm text-muted">{drafts.length ? '当前没有符合筛选条件的题目。' : '没有剩余题目，请返回重新选择来源。'}</p>}
        {visible.slice(current * size, (current + 1) * size).map(({ q, i }) => {
          const expanded = open === q.tempId
          return <article key={q.tempId} id={'draft-' + q.tempId} className="draft-row scroll-mt-20 py-4">
            <div className="flex items-start gap-2 sm:gap-4">
              <button className="min-w-0 flex-1 text-left" aria-expanded={expanded}
                onClick={() => setOpen(expanded ? '' : q.tempId)}>
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <span className="text-sm text-muted">第 {i + 1} 题</span>
                  {review.papers.length > 1 && <span className="badge bg-slate-100 text-slate-600">试卷 {(q.paperIndex ?? 0) + 1}</span>}
                  {q.sourceNumber && <span className="text-sm text-brand">原题号 {q.sourceNumber}</span>}
                  <span className={'badge ' + typeColors[q.type]}>{questionTypes[q.type]}</span>
                  {q.groupLabel && <span className="badge max-w-full break-words bg-cyan-50 text-cyan-800">{q.groupLabel}</span>}
                  {q.autoMatchedAnswer && <span className="badge items-center gap-1 bg-emerald-50 text-emerald-700"><Check size={13}/>已自动匹配答案</span>}
                  {q.answerSource === 'ai_inferred' && <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-2 py-1 text-xs font-medium text-amber-900"><Sparkles size={13}/>AI 补全答案</span>}
                  {q.imageBlobs?.length ? <span className="text-xs text-muted">含配图</span> : null}
                  {q.warnings.map(w => <span key={w} className="inline-flex items-center gap-1 text-xs text-amber-700">
                    <AlertTriangle size={13}/>{w}</span>)}
                </div>
                <div className="line-clamp-2 break-words text-[15px]">{q.stem || '未填写题干'}</div>
                <div className="mt-1 truncate text-[13px] text-muted">答案　{q.answer.join('、') || '待补充'}</div>
              </button>
              <button className="icon-btn" aria-label={expanded ? '收起编辑' : '编辑第 ' + (i + 1) + ' 题'}
                onClick={() => setOpen(expanded ? '' : q.tempId)}>{expanded ? <ChevronDown size={17}/> : <PencilLine size={17}/>}</button>
              <button className="icon-btn hover:text-rose-600" aria-label={'删除第 ' + (i + 1) + ' 题'}
                onClick={() => { if (expanded) setOpen(''); setDrafts(drafts.filter(d => d !== q)) }}><Trash2 size={17}/></button>
            </div>
            {expanded && <>
              <button className="btn secondary compact mt-3" onClick={() => setAudit({ index: q.paperIndex ?? 0, id: q.tempId })}>
                <FileSearch size={16}/>对照原文</button>
              <Editor q={q} sync={() => sync(q)} update={next => setDrafts(old => old.map(d => d.tempId === q.tempId ? next : d))}/>
            </>}
          </article>
        })}
      </div>
      {pages > 1 && <div className="mt-3 flex flex-wrap items-center justify-center gap-3 text-sm">
        <button className="btn secondary compact" disabled={!current} onClick={() => turn(current - 1)}>上一页</button>
        <select aria-label="预览页码" className="max-w-28" value={current} onChange={e => turn(Number(e.target.value))}>
          {Array.from({ length: pages }, (_, i) => <option key={i} value={i}>{i + 1} / {pages}</option>)}
        </select>
        <button className="btn secondary compact" disabled={current + 1 >= pages} onClick={() => turn(current + 1)}>下一页</button>
      </div>}
    </section>
    <section className="panel">
      <h2 className="section-heading"><Database/>入库位置</h2>
      <div className="mb-4 flex flex-wrap gap-3">
        <label className="mode"><input type="radio" name="destination" checked={!append} onChange={() => setAppend(false)}/>新建题库</label>
        <label className="mode"><input type="radio" name="destination" checked={append} onChange={() => setAppend(true)}/>追加到已有题库</label>
      </div>
      {append ? <label>选择题库<select value={bank} onChange={e => setBank(e.target.value)}>
        <option value="">请选择</option>{banks?.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
      </select></label> : <div className="grid gap-4 lg:grid-cols-2">
        <label>题库名称<input className="mt-1 w-full" value={name} onChange={e => setName(e.target.value)} placeholder="给题库起个名字"/></label>
        <label>题库简介<input className="mt-1 w-full" value={description} onChange={e => setDescription(e.target.value)} placeholder="可选"/></label>
      </div>}
      {error && <p role="alert" className="feedback failure mt-4">{error}</p>}
      <div className="mt-6 flex flex-wrap justify-between gap-3">
        <button className="btn secondary" disabled={busy} onClick={() => setConfirm('back')}>重新选择来源</button>
        <button className="btn primary" disabled={busy || !drafts.length || !dest}
          onClick={() => issues ? setConfirm('issues') : save()}><Check size={17}/>{busy ? '入库中…' : '确认入库'}</button>
      </div>
    </section>
    {audit && <PaperAudit review={review} drafts={drafts} pdf={pdf} initial={audit.index} startId={audit.id}
      onClose={() => setAudit(undefined)} edit={editFromAudit} update={next => { setDrafts(next); turn(0); setNotice('') }}/> }
    {matching && <AnswerMatcher drafts={drafts.filter(inScope)} pdf={pdf} onClose={() => setMatching(false)} onApply={(rows, count) => {
      const matched = new Map(rows.map(q => [q.tempId,q]))
      setDrafts(drafts.map(q => matched.get(q.tempId) ?? q))
      turn(0)
      setOnlyIssues(false)
      setOnlyAi(false)
      setMatching(false)
      setNotice('已回填 ' + count + ' 题，请核对后确认入库。')
    }}/>}
    {confirm && <Modal title={confirm === 'back' ? '放弃本次草稿？' : '仍有 ' + issues + ' 道异常题'} onClose={() => setConfirm(undefined)}>
      <p className="text-sm leading-6 text-muted">{confirm === 'back' ? '重新选择来源将清除本次编辑，尚未写入题库。' :
        '缺少答案或选项可能导致无法正常判分。建议先修正，也可以保留全部草稿入库。'}</p>
      <div className="mt-5 flex justify-end gap-3">
        <button className="btn secondary" onClick={() => setConfirm(undefined)}>继续编辑</button>
        <button className="btn primary" onClick={confirm === 'back' ? back : save}>{confirm === 'back' ? '放弃草稿' : '仍然入库'}</button>
      </div>
    </Modal>}
  </div>
}
