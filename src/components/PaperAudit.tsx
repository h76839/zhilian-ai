import { selfGraded } from '../services/questionTypes'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, FileSearch, PencilLine, Plus, Rows3, Undo2 } from 'lucide-react'
import type { ImportPreview } from '../services/answerBackfill'
import type { DraftQuestion as Draft } from '../services/importParser'
import type { PdfSource } from '../services/importJobs'
import { answerFocus, auditPaper, insertMissing, planAlignment, type AuditRow, type Paper, type SourcePart } from '../services/paperAudit'
import { questionTypes } from '../services/practice'
import { Modal } from './Modal'

function Original({ sources, initial, focus, pdf }: {
  sources: SourcePart[]; initial?: number; focus: string; pdf?: PdfSource
}) {
  const [index, setIndex] = useState(initial ?? sources[0]?.index)
  const [search, setSearch] = useState('')
  const [url, setUrl] = useState('')
  const [error, setError] = useState('')
  const mark = useRef<HTMLElement>(null)
  const source = sources.find(s => s.index === index) ?? sources[0]
  const text = source?.text ?? ''
  const needle = search || focus
  const position = needle ? text.indexOf(needle) : -1
  useEffect(() => {
    const hit = mark.current
    if (hit?.parentElement) hit.parentElement.scrollTop = Math.max(0, hit.offsetTop - 50)
  }, [source, position])
  useEffect(() => {
    const controller = new AbortController()
    setError('')
    setUrl('')
    const objectUrl = source?.image && URL.createObjectURL(source.image)
    if (objectUrl) setUrl(objectUrl)
    if (pdf && source?.pdfPage) {
      pdf.jpeg(source.pdfPage, controller.signal)
        .then(data => { if (!controller.signal.aborted) setUrl(data) })
        .catch(() => { if (!controller.signal.aborted) setError('无法读取原页，请重新选择文件。') })
    }
    return () => {
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [pdf, source])
  if (!source) return <p className="text-sm text-muted">此题没有可用的原文。</p>
  return <div className="grid min-w-0 gap-2">
    <select aria-label="原文位置" value={source.index} onChange={e => setIndex(Number(e.target.value))}>
      {sources.map(s => <option key={s.index} value={s.index}>{s.failed ? '解析失败 · ' : ''}分片 {s.index + 1} · {s.label}</option>)}
    </select>
    {text ? <>
      <input className="w-full" aria-label="搜索当前原文" placeholder="搜索当前分片" value={search} onChange={e => setSearch(e.target.value)}/>
      {search && position < 0 && <span className="text-xs text-amber-700">当前分片未找到这段文字</span>}
      <div className="relative max-h-64 overflow-auto overscroll-contain rounded-xl bg-white p-3 text-sm leading-6 break-all whitespace-pre-wrap" tabIndex={0}>
        {position < 0 ? text : <>{text.slice(0,position)}<mark className="bg-amber-200" ref={mark}>{needle}</mark>{text.slice(position + needle.length)}</>}
      </div>
    </> : url ? <div className="max-h-80 overflow-auto rounded-xl"><img alt="导入原图" src={url} className="w-full"/></div>
      : <p className="text-sm text-muted">{error || '正在读取原图…'}</p>}
  </div>
}

function Alignment({ rows, row, onApply, close }: {
  rows: AuditRow[]; row: AuditRow; onApply: (changes: Draft[]) => void; close: () => void
}) {
  const [from, setFrom] = useState(String(row.suspect?.start ?? row.shift?.start ?? row.number))
  const [to, setTo] = useState(String(row.suspect?.end ?? row.shift?.end ?? row.number))
  const [raw, setRaw] = useState<string>()
  const plan = planAlignment(rows, row.type, Number(from), Number(to), raw)
  const value = raw ?? plan.sequence
  const old = new Map(rows.flatMap(r => r.questions).map(q => [q.tempId, q.answer.join('、')]))
  const candidates = rows.filter(r => r.type === row.type && r.number && r.number >= Number(from) && r.number <= Number(to))
  const canUseKey = candidates.length === Number(to) - Number(from) + 1 && candidates.length <= 200 &&
    candidates.every(r => r.refs.length === 1 && r.refs[0].answer.length && !r.suspect && !r.issues.includes('答案题型不明确'))
  function move(forward: boolean) {
    const values = value.trim().toUpperCase().split(/[\s,，;；]+/)
    const items = row.type !== 'multiple' && values.length === 1 && Number(to) > Number(from) ? [...values[0]] : values
    setRaw((forward ? [...items.slice(1), '-'] : ['-', ...items.slice(0, -1)]).join(' '))
  }
  return <div className="grid min-w-0 gap-3 text-sm">
    <div className="flex items-center justify-between"><h3>{questionTypes[row.type]} · 调整答案</h3>
      <button className="text-brand" onClick={close}>返回核对</button></div>
    <div className="grid grid-cols-2 gap-3">
      <label>起始题号<input inputMode="numeric" className="mt-1 w-full" value={from} onChange={e => { setFrom(e.target.value); setRaw(undefined) }}/></label>
      <label>结束题号<input inputMode="numeric" className="mt-1 w-full" value={to} onChange={e => { setTo(e.target.value); setRaw(undefined) }}/></label>
    </div>
    <label>答案序列<textarea rows={2} value={value} onChange={e => setRaw(e.target.value)} placeholder="A C B - D"/></label>
    <p className="text-xs leading-5 text-muted">每题用空格隔开，多选写成 AC，空答案用 - 。平移后移出范围的答案会被舍弃，请先核对下方差异。</p>
    <div className="flex flex-wrap items-center gap-2">
      <button className="btn secondary compact" disabled={!!plan.error || from === to} onClick={() => move(true)}><ArrowLeft size={15}/>前移一题</button>
      <button className="btn secondary compact" disabled={!!plan.error || from === to} onClick={() => move(false)}>后移一题<ArrowRight size={15}/></button>
      {canUseKey && <button className="text-brand" onClick={() => setRaw(candidates.map(r => r.refs[0].answer.join('')).join(' '))}>载入原答案</button>}
      <button className="text-brand" onClick={() => setRaw(undefined)}>重置</button>
    </div>
    {plan.error ? <p role="alert" className="text-amber-800">{plan.error}</p> : !!plan.changes.length &&
      <div className="max-h-44 overflow-auto rounded-xl border border-line bg-white">
        {plan.changes.map(q => <div key={q.tempId} className="flex items-center gap-3 border-b border-line px-3 py-2 last:border-0">
          <span className="w-16">第 {q.sourceNumber} 题</span><span className="text-muted">{old.get(q.tempId) || '空'}</span>
          <ArrowRight size={14}/><b className="text-brand">{q.answer.join('、') || '清空'}</b>
        </div>)}
      </div>}
    <button className="btn primary" disabled={!plan.changes.length || !!plan.error} onClick={() => onApply(plan.changes)}>
      <Check size={16}/>确认修改 {plan.changes.length} 题</button>
  </div>
}

function PaperCheck({ paper, drafts, review, pdf, apply, edit, startId }: {
  paper: Paper; drafts: Draft[]; review: ImportPreview; pdf?: PdfSource
  apply: (changes: Draft[]) => void; edit: (id: string, next: Draft[]) => void; startId?: string
}) {
  const rows = useMemo(() => auditPaper(paper, drafts), [paper, drafts])
  const [kind, setKind] = useState('')
  const [filter, setFilter] = useState('')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(() => rows.find(r => r.questions.some(q => q.tempId === startId)) ?? rows.find(r => r.issues.length) ?? rows[0])
  const [keyView, setKeyView] = useState(false)
  const [align, setAlign] = useState(false)
  const [limit, setLimit] = useState(40)
  const current = rows.find(r => r.type === selected?.type && r.number === selected.number &&
    (r.number || r.questions[0]?.tempId === selected.questions[0]?.tempId)) ?? rows[0]
  const typed = rows.filter(r => !kind || r.type === kind)
  const filters = [
    { label: '全部', match: () => true },
    { label: '缺题', match: (r: AuditRow) => !r.questions.length },
    { label: '重号', match: (r: AuditRow) => r.questions.length > 1 },
    { label: '缺答案', match: (r: AuditRow) => r.questions.some(q => !q.answer.length) },
    { label: '答案疑点', match: (r: AuditRow) => r.suspect || r.issues.some(s => s.includes('答案') && s !== '缺答案' && s !== '有答案无题目') },
  ]
  const visible = typed.filter(r => (!filter || filters.find(f => f.label === filter)?.match(r)) &&
    (!query || String(r.number) === query || r.questions.some(q => q.stem.includes(query))))
  const active = visible.includes(current) || align ? current : visible[0]
  const answerChunk = active?.suspect?.index ?? active?.refs[0]?.index
  const showKey = keyView && answerChunk !== undefined
  const index = showKey ? answerChunk : active?.sourceIndex ?? answerChunk ?? paper.chunks[0]
  const focus = useMemo(() => showKey && active ? answerFocus(review.sources.find(s => s.index === index)?.text ?? '',active)
    : active?.questions[0]?.stem.slice(0, 16) || '', [showKey, active, review.sources, index])
  const shown = Math.max(limit,visible.indexOf(active) + 1)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const box = list.current
    const button = box?.querySelector<HTMLElement>('[aria-pressed=true]')
    if (box && button && (button.offsetTop < box.scrollTop || button.offsetTop + button.offsetHeight > box.scrollTop + box.clientHeight)) {
      box.scrollTop = Math.max(0,button.offsetTop - 30)
    }
  }, [active, filter, query, kind])
  const clear = () => { setAlign(false); setLimit(40); setKeyView(false) }
  return <>
    <div className="mt-4 grid min-w-0 gap-4 lg:grid-cols-[1.08fr_1fr]">
      <section className="min-w-0">
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] items-end gap-2">
          <select aria-label="核对题型" className="!mt-0" value={kind} onChange={e => { setKind(e.target.value); clear() }}>
            <option value="">全部题型</option>
            {Object.entries(questionTypes).map(([k,v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <input aria-label="核对题号或题干" className="w-full" placeholder="输入题号或关键词" value={query}
            onChange={e => { setQuery(e.target.value.trim()); clear() }}/>
        </div>
        <div className="my-3 flex flex-wrap gap-1.5">
          {filters.map(({ label, match }) => <button key={label} aria-pressed={(filter || '全部') === label}
            className="rounded-lg bg-slate-50 px-2 py-2 text-xs font-medium text-muted aria-pressed:bg-brand aria-pressed:text-white"
            onClick={() => { setFilter(label === '全部' ? '' : label); setQuery(''); clear() }}>
            {label} {typed.filter(match).length}</button>)}
        </div>
        <div className="grid grid-cols-[3.3rem_minmax(0,1fr)_3.5rem_3.5rem] rounded-t-xl bg-[#f1f6f5] px-3 py-2 text-xs text-muted">
          <span>原题号</span><span>题干 / 检查结果</span><span className="text-center">原答案</span><span className="text-center">草稿</span>
        </div>
        <div ref={list} className="relative max-h-52 overflow-auto overscroll-contain rounded-b-xl border border-line lg:max-h-[46dvh]">
          {visible.slice(0,shown).map(r => <button key={r.type + '/' + (r.number ?? r.questions[0].tempId)}
            className="grid w-full grid-cols-[3.3rem_minmax(0,1fr)_3.5rem_3.5rem] items-center border-b border-line px-3 py-2.5 text-left text-sm last:border-b-0 hover:bg-slate-50 aria-pressed:bg-mint aria-pressed:shadow-[inset_3px_0_var(--color-brand)]"
            aria-pressed={active === r} aria-label={'核对' + questionTypes[r.type] + ' ' + (r.number ?? '未编号')}
            onClick={() => { setSelected(r); setKeyView(!!r.suspect || !r.questions.length); setAlign(false) }}>
            <b className="truncate">{r.number ?? '—'}</b>
            <span className="min-w-0">
              <span className="block truncate">{r.questions[0]?.stem || '未识别到题干'}</span>
              <span className={'block truncate text-xs ' + (r.issues.length ? 'text-amber-700' : 'text-muted')}>{r.issues.join(' · ') || questionTypes[r.type]}</span>
            </span>
            <span className="truncate text-center text-muted">{r.refs[0]?.answer.join('') || '—'}</span>
            <b className="truncate text-center text-brand">{r.questions[0]?.answer.join('') || '—'}</b>
          </button>)}
          {!visible.length && <p className="p-5 text-sm text-muted">没有符合条件的题目</p>}
          {visible.length > shown && <button className="w-full p-3 text-sm text-brand" onClick={() => setLimit(shown + 80)}>显示更多</button>}
        </div>
        {active && <div className="mt-3 flex flex-wrap gap-2">
          {active.questions.map((q,i) => <button key={q.tempId} className="btn secondary compact" onClick={() => edit(q.tempId,drafts)}>
            <PencilLine size={15}/>编辑题目{active.questions.length > 1 ? ' ' + (i + 1) : ''}</button>)}
          {!active.questions.length && <button className="btn primary compact" onClick={() => {
            const { next, id } = insertMissing(drafts,paper,active)
            edit(id,next)
          }}><Plus size={16}/>补录第 {active.number} 题</button>}
          {!selfGraded(active.type) && !!active.number && <button className="btn secondary compact" onClick={() => {
            setSelected(active); setKeyView(true); setAlign(!align)
          }}><Rows3 size={15}/>{align ? '返回原文' : '调整答案'}</button>}
        </div>}
      </section>
      <section className="min-w-0 rounded-2xl bg-[#f3f8f7] p-3 sm:p-4">
        {active && <div className="mb-3 grid gap-1.5 text-sm">
          <b className="text-brand">{questionTypes[active.type]} · {active.number ? '原题号 ' + active.number : '缺原题号'}</b>
          {active.issues.length > 0 && <p className="text-amber-800">{active.issues.join(' · ')}</p>}
          {active.suspect && <p className="rounded-lg bg-amber-100 px-2 py-1 break-all text-amber-950">原文「{active.suspect.raw}」· 请核对 {active.suspect.start}～{active.suspect.end} 题</p>}
          {active.shift && <p className="text-amber-800">第 {active.shift.start}～{active.shift.end} 题的草稿答案连续对应{active.shift.distance === 1 ? '下一题' : '上一题'}的原答案。请核对后再调整。</p>}
          {active.refs.map((ref,i) => <p key={i} className="max-h-24 overflow-auto break-all">原答案　{ref.answer.join('、') || '空'}</p>)}
          {active.questions.map(q => <p key={q.tempId} className="max-h-24 overflow-auto break-all">草稿　{q.answer.join('、') || '待补充'} · {q.stem}</p>)}
        </div>}
        {align && active ? <Alignment row={active} rows={rows} close={() => setAlign(false)}
          onApply={changes => { apply(changes); setAlign(false) }}/> : <>
          <div className="mb-1 flex flex-wrap gap-2 text-sm">
            <button className="rounded-lg px-2 py-1 text-muted aria-pressed:bg-white aria-pressed:text-brand" aria-pressed={!showKey} onClick={() => setKeyView(false)}>题目原文</button>
            {answerChunk !== undefined && <button className="rounded-lg px-2 py-1 text-muted aria-pressed:bg-white aria-pressed:text-brand" aria-pressed={showKey} onClick={() => setKeyView(true)}>答案原文</button>}
          </div>
          <Original key={String(index) + showKey} sources={review.sources} initial={index} focus={focus} pdf={pdf}/>
        </>}
      </section>
    </div>
  </>
}

export function PaperAudit({ review, drafts, pdf, initial, startId, onClose, edit, update }: {
  review: ImportPreview; drafts: Draft[]; pdf?: PdfSource; initial: number; startId?: string
  onClose: () => void; edit: (id: string, next: Draft[]) => void; update: (next: Draft[]) => void
}) {
  const [index, setIndex] = useState(initial)
  const [undo, setUndo] = useState<Draft[]>()
  const [notice, setNotice] = useState('')
  return <Modal wide title="分卷核对" onClose={onClose}>
    <div className="flex flex-wrap items-center gap-2">
      <FileSearch size={20} className="text-brand"/>
      <select aria-label="核对试卷" className="!mt-0 !w-0 min-w-0 flex-1" value={index}
        onChange={e => { setIndex(Number(e.target.value)); setNotice(''); setUndo(undefined) }}>
        {review.papers.map(p => <option key={p.index} value={p.index}>{p.title}</option>)}
      </select>
      {undo && <button className="btn secondary compact" onClick={() => { update(undo); setNotice('已撤销上次调整'); setUndo(undefined) }}>
        <Undo2 size={16}/>撤销调整</button>}
    </div>
    <p className="mt-2 text-xs leading-5 text-muted">按题型和原题号检查。缺题根据中间断号或多出的答案提示，原答案来自导入时的答案区。修改只作用于草稿。</p>
    {review.sources.some(s => s.failed) && <p className="mt-2 text-xs text-amber-800">部分分片未解析，缺题统计可能包含这些分片的题目。可从原文位置下拉框查看。</p>}
    {notice && <p role="status" className="mt-2 text-sm font-semibold text-brand">{notice}</p>}
    <PaperCheck key={index} paper={review.papers[index]} drafts={drafts} review={review} pdf={pdf} startId={startId} edit={edit}
      apply={changes => {
        const byId = new Map(changes.map(q => [q.tempId,q]))
        setUndo(drafts)
        update(drafts.map(q => byId.get(q.tempId) ?? q))
        setNotice('已修改本卷 ' + changes.length + ' 题，可撤销本次调整。')
      }}/>
  </Modal>
}
