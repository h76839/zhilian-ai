import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Check, Grid2X2, Layers3, Star, Type, X } from 'lucide-react'
import { AnnotatedQuestion, AnnotationTools, PencilSwitches, Scratchpad, useBrush } from '../components/Pencil'
import { useHandwriting } from '../services/useHandwriting'
import { ReadingControls } from '../components/ReadingControls'
import { db, questionTypeIndex, wrongQuestions } from '../db/database'
import { TypeFilterBar } from '../components/TypeFilterBar'
import { loadSettings } from '../services/settings'
import { blankCount, countTypes, readType, selfGraded, typeColors, type TypeCounts } from '../services/questionTypes'
import { resetProgress, restoreProgress, saveProgress, type Attempt, type PracticeProgress, type PracticeScope } from '../services/practiceProgress'
import { MathMarkdown } from '../components/MathMarkdown'
import { Modal } from '../components/Modal'
import { AiExplainPanel } from '../components/AiExplainPanel'
import { AnswerPanel } from '../components/AnswerPanel'
import { AnswerCard, ShortcutBar, usePracticeControls } from '../components/PracticeControls'
import {
  answersMatch, loadQuestionIds, modes, optionsFor, questionTypes, recordAnswer, toggleFavorite, type Mode,
} from '../services/practice'

export default function PracticePage() {
  const { bankId } = useParams()
  const [params] = useSearchParams()
  const location = useLocation()
  const [round, setRound] = useState(0)
  const review = location.pathname.replace(/\/$/, '') === '/practice/wrong'
  const selected = params.get('mode')
  const mode: Mode = review ? (params.get('source') === 'favorite' ? 'favorite' : 'wrong')
    : selected === 'random' || selected === 'recite' ? selected : 'sequential'
  const id = review ? (params.has('bankId') ? Number(params.get('bankId')) : undefined) : Number(bankId)
  const backParams = new URLSearchParams(params)
  backParams.delete('wrongOnly')
  const back = review ? '/wrong' + (backParams.size ? '?' + backParams : '') : '/'
  const type = readType(params.get('type'))
  const wrongOnly = mode !== 'wrong' && params.get('wrongOnly') === '1'
  const scope = useMemo(() => ({ mode, bankId: id, type, wrongOnly }), [mode, id, type, wrongOnly])
  return <Session key={location.key + ':' + round} scope={scope} back={back}
    restart={() => { resetProgress(scope); setRound(old => old + 1) }}/>
}

function GroupStrip({ bankId, groupId, label, ids, index, attempts, jump }: {
  bankId: number; groupId: string; label?: string; ids: number[]; index: number
  attempts: Record<number, Attempt>; jump: (to: number) => void
}) {
  const members = useLiveQuery(async () => {
    const positions = new Map(ids.map((id, i) => [id, i]))
    const group = await db.questions.where('[bankId+groupId]').equals([bankId, groupId]).toArray()
    return group.flatMap(q => {
      const position = positions.get(q.id!)
      return position === undefined ? [] : [{ id: q.id!, position, number: q.sourceNumber || String(position + 1) }]
    }).sort((a, b) => Number(a.number) - Number(b.number))
  }, [bankId, groupId, ids])
  if (!members || members.length < 2) return null
  return <nav aria-label="同组配伍题" className="mb-5 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-cyan-100 bg-cyan-50/70 px-3 py-2.5">
    <div className="flex min-w-0 items-center gap-2 text-[13px] font-semibold text-cyan-800">
      <Layers3 size={16}/><span className="min-w-0 break-words">{label || 'B1型 · 共用备选答案'}</span>
    </div>
    <div className="flex flex-wrap gap-2">
      {members.map(({ id, number, position }) => {
        const correct = attempts[id]?.correct
        const status = correct === undefined ? '未答' : correct ? '答对' : '答错'
        const color = correct === undefined ? 'border-cyan-200 text-cyan-800' :
          correct ? 'border-emerald-200 text-emerald-700' : 'border-rose-200 text-rose-700'
        return <button key={id} aria-current={position === index ? 'step' : undefined}
          aria-label={'原题号 ' + number + '，' + status}
          className={'inline-flex min-h-9 min-w-11 items-center justify-center gap-1 rounded-full border bg-paper px-2.5 text-[13px] font-semibold tabular-nums transition hover:shadow-sm aria-[current=step]:ring-2 aria-[current=step]:ring-cyan-600 aria-[current=step]:ring-offset-1 ' + color}
          onKeyDown={e => { if (e.key === 'Enter') e.stopPropagation() }}
          onClick={() => jump(position)}>
          {number}{correct === undefined ? null : correct ? <Check size={14}/> : <X size={14}/>}
        </button>
      })}
    </div>
  </nav>
}

function Session({ scope, back, restart }: {
  scope: PracticeScope; back: string; restart: () => void
}) {
  const { mode, bankId, type, wrongOnly } = scope
  const [params, setParams] = useSearchParams()
  const [pool, setPool] = useState<{ ids: number[]; counts: TypeCounts }>()
  const wrong = useLiveQuery(async () => new Set(await wrongQuestions().primaryKeys())) ?? new Set<number>()
  const wrongCount = useMemo(() => pool?.ids.filter(key => wrong.has(key)).length ?? 0, [pool, wrong])
  const [storageError, setStorageError] = useState(false)
  const progress = useRef<PracticeProgress | null>(null)
  // 仅固定本轮的主键与顺序。移出错题或取消收藏时，当前题与答题卡仍保持稳定。
  const [session, setSession] = useState<PracticeProgress>()
  const ids = session?.questionOrderIds
  const index = session ? session.questionOrderIds.indexOf(session.lastQuestionId) : 0
  const [justGraded, setJustGraded] = useState(false)
  const attempts = session?.sessionResults ?? {}
  const [modal, setModal] = useState<'card' | 'summary' | 'reading' | 'reset'>()
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const lock = useRef(false)
  const recite = mode === 'recite'
  const id = ids?.[index]
  const item = useLiveQuery(async () => {
    if (!id) return
    const question = await db.questions.get(id)
    const bank = question && await db.banks.get(question.bankId)
    const mastered = question && !question.wrongCount && question.consecutiveCorrect > 0 &&
      await db.answerRecords.where('questionId').equals(id).filter(record => !record.isCorrect).first()
    return { id, question, bank, mastered: !!mastered }
  }, [id])
  const q = item?.id === id ? item?.question : undefined
  const attempt: Attempt = (id ? attempts[id] : undefined) ?? { answer: [] }
  const revealed = recite || !!attempt.revealed
  const options = q ? optionsFor(q) : []
  const last = index + 1 === ids?.length

  // 操作发生时就同步保存。即使判分事务结束前离开，也能写回最后一次判分。
  function persist(next: PracticeProgress) {
    progress.current = next
    setSession(next)
    setStorageError(!saveProgress(next))
  }

  useEffect(() => {
    let active = true
    Promise.all([loadQuestionIds(mode, bankId), questionTypeIndex(),
      wrongOnly ? wrongQuestions().primaryKeys() : undefined]).then(([all, types, wrongIds]) => {
      if (!active) return
      const filtered = all.filter(key => type === 'all' || types.get(key) === type)
      const wrongSet = wrongIds && new Set(wrongIds)
      const available = wrongSet ? filtered.filter(key => wrongSet.has(key)) : filtered
      setPool({ ids: filtered, counts: countTypes(all.map(key => types.get(key)!)) })
      const saved = restoreProgress(scope, available)
      const order = saved?.ids ?? available
      const current = order[saved?.index ?? 0]
      if (!current) return
      const results = saved?.results ?? {}
      if (mode === 'recite') results[current] = { answer: [], revealed: true }
      persist({ ...scope, lastQuestionId: current, questionOrderIds: order, sessionResults: results, updatedAt: Date.now() })
      if (saved) setMessage('已为你恢复到上次进度：第 ' + (saved.index + 1) + ' 题')
    }).catch(() => { if (active) setError('题目加载失败，请返回重试。') })
    return () => { active = false }
  }, [scope, mode, bankId, type, wrongOnly])

  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(''), 2600)
    return () => clearTimeout(timer)
  }, [message])
  useEffect(() => { window.scrollTo(0, 0) }, [index])

  function jump(target: number) {
    if (!ids || lock.current || target < 0 || target >= ids.length) return
    setModal(undefined)
    if (target !== index) setJustGraded(false)
    const current = progress.current!
    const key = ids[target]
    persist({ ...current, lastQuestionId: key, updatedAt: Date.now(),
      sessionResults: recite ? { ...current.sessionResults, [key]: { answer: [], revealed: true } } : current.sessionResults })
    setError('')
  }

  function next() {
    if (lock.current) return
    if (last) setModal('summary')
    else jump(index + 1)
  }

  function update(value: Attempt) {
    const current = progress.current
    if (id && current) persist({ ...current, updatedAt: Date.now(), sessionResults: { ...current.sessionResults, [id]: value } })
  }

  async function grade(answer: string[], correct: boolean) {
    if (!id || !q || recite || attempt.correct !== undefined || lock.current) return
    lock.current = true
    setSaving(true)
    setError('')
    try {
      const streak = await recordAnswer(id, answer, correct)
      update({ answer, correct, revealed: true })
      setJustGraded(true)
      if (streak) setMessage(`已连续答对 ${streak} 次，自动移出错题本`)
    } catch {
      setError('答题记录保存失败，请检查本地存储后重试。')
    } finally {
      lock.current = false
      setSaving(false)
    }
  }

  function choose(i: number) {
    const option = options[i]
    if (!q || !option || revealed || lock.current || selfGraded(q.type)) return
    const key = option.key
    if (q.type === 'multiple') {
      const current = attempt.answer
      update({ answer: current.includes(key) ? current.filter(k => k !== key) : [...current, key] })
    } else void grade([key], answersMatch([key], q.answer))
  }

  function submit() {
    if (!q || revealed || lock.current) return
    if (selfGraded(q.type)) update({ ...attempt, revealed: true })
    else if (q.type === 'multiple') {
      if (attempt.answer.length) void grade(attempt.answer, answersMatch(attempt.answer, q.answer))
      else setMessage('请先选择答案')
    }
  }

  async function star() {
    if (!id || !q) return
    try { setMessage(await toggleFavorite(id) ? '已收藏' : '已取消收藏') }
    catch { setError('收藏更新失败，请重试。') }
  }

  const desk = useRef<HTMLDivElement>(null)
  const ink = useHandwriting(id)
  const brush = useBrush()
  useEffect(() => {
    // 展开抽屉或切题时，把题干移到可见区域，避免窄屏只剩标题和筛选栏。
    if (ink.scratch && q?.id) desk.current?.scrollIntoView({ block: 'start' })
  }, [ink.scratch, q?.id])
  const surface = usePracticeControls({
    annotating: ink.overlay,
    choose, star, move: delta => jump(index + delta),
    enter: () => {
      if (recite || attempt.correct !== undefined) next()
      else if (q?.type === 'multiple') submit()
      else if (q && selfGraded(q.type) && revealed) setMessage('请先选择自评结果')
    },
  })

  if (!pool) return <p role="status">{error || '正在准备题目…'}</p>
  function filter(key: string, value?: string) {
    if (lock.current) return
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
  }
  const filters = <TypeFilterBar counts={pool.counts} value={type} availableOnly disabled={saving}
    onChange={value => { if (type !== value) filter('type', value === 'all' ? undefined : value) }}>
    {mode !== 'wrong' && <button className="type-chip only-wrong" aria-pressed={wrongOnly}
      disabled={saving || (!wrongOnly && !wrongCount)}
      onClick={() => filter('wrongOnly', wrongOnly ? undefined : '1')}>仅看错题 ({wrongCount})</button>}
  </TypeFilterBar>
  if (!ids || (item?.id === id && !q)) return <div className="panel text-center">
    {filters}
    <h2 className="mt-6">{ids ? '该题已被移除，请重新开始练习' : '暂无可练习的题目'}</h2>
    <Link to={back} className="btn secondary mt-5">返回列表</Link>
  </div>
  if (!q) return <p role="status">正在读取题目…</p>
  const fields = q.type === 'fill'
    ? Array.from({ length: Math.max(1, blankCount(q.stem), q.answer.length) }, (_, i) => attempt.answer[i] ?? '')
    : [attempt.answer[0] ?? '']
  const graded = Object.values(attempts).filter(a => a.correct !== undefined)
  const correctCount = graded.filter(a => a.correct).length
  const firstBlank = ids.findIndex(key => attempts[key]?.correct === undefined)

  return <div ref={surface} className={'practice' + (ink.scratch ? ' with-paper' : '')}>
    <div className="practice-toolbar mb-5 flex items-center gap-2 sm:gap-4">
      <Link to={back} className="icon-btn" aria-label="返回列表"><ArrowLeft size={20}/></Link>
      <div className="min-w-0 flex-1">
        <h1 className="line-clamp-2 break-all text-sm sm:text-base md:text-xl" title={item?.bank?.name}>{item?.bank?.name}</h1>
        <div className="mt-1 flex items-center gap-2 text-sm text-muted">
          <span className="badge">{modes[mode]}</span>
          <span aria-label="练习进度" className="font-medium tabular-nums">{index + 1} / {ids.length}</span>
          <span className="practice-progress" aria-hidden="true">
            <span style={{ width: (index + 1) / ids.length * 100 + '%' }}/>
          </span>
        </div>
      </div>
      <PencilSwitches ink={ink}/>
      <button className="icon-btn" aria-label="外观与阅读" title="字号和主题" onClick={() => setModal('reading')}><Type size={19}/></button>
      <button className="icon-btn" aria-label={q.isFavorite ? '取消收藏' : '收藏'}
        aria-pressed={q.isFavorite} onClick={star}>
        <Star size={21} className={q.isFavorite ? 'fill-amber-400 text-amber-500' : ''}/>
      </button>
      <button className="btn secondary px-3" onClick={() => setModal('card')} aria-label="答题卡">
        <Grid2X2 size={18}/><span className="hidden sm:inline">答题卡</span>
      </button>
    </div>
    <div className="mb-4">{filters}</div>
    {storageError && <p role="alert" className="feedback failure mb-4">本机存储空间不足或不可用，当前练习进度无法保存。</p>}
    {ink.error && <p role="alert" className="feedback failure mb-4">{ink.error}
      {ink.ready && <button className="ml-3 underline" onClick={ink.retry}>重试保存</button>}</p>}
    <div ref={desk} className="practice-desk">
    <div className="min-w-0">
    <AnnotationTools ink={ink} brush={brush}/>
    <article className="panel question-panel">
      <div className="mb-3 flex flex-wrap items-center gap-2 sm:mb-5 sm:gap-2.5">
        <b className="text-lg">第 {index + 1} 题</b>
        <span className={'badge ' + typeColors[q.type]}>{questionTypes[q.type]}</span>
        {q.wrongCount > 0 && <span className="history-badge">
          历史错题 · 曾错 {q.wrongCount} 次{q.consecutiveCorrect > 0 && ' · 已连对 ' + q.consecutiveCorrect + '/' + loadSettings().removeWrongAfterCorrect}
        </span>}
        {item?.mastered && <span className="badge">已掌握</span>}
        {q.sourceNumber && <span className="text-xs text-muted">原题号 {q.sourceNumber}</span>}
        <span className="text-xs text-muted">{recite ? '背题不计入答题记录' :
          q.type === 'multiple' ? '可选择多个答案' : selfGraded(q.type) ? '核对后自评' : '选择后自动判分'}</span>
      </div>
      {q.groupId && <GroupStrip key={q.groupId} bankId={q.bankId} groupId={q.groupId} label={q.groupLabel}
        ids={ids} index={index} attempts={attempts} jump={jump}/>}
      <AnnotatedQuestion key={id} ink={ink} brush={brush}>
      <div data-ink-anchor="stem" className="stem text-[17px] font-medium sm:text-lg" key={id}>
        <MathMarkdown content={q.stem} imageIds={q.imageIds}/>
      </div>
      {q.type === 'fill' ? !recite &&
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          {fields.map((value, i) =>
            <label key={i} className="grid gap-1.5 text-sm font-medium text-muted">
              第 {i + 1} 空
              <input className="w-full" autoComplete="off" placeholder="填写答案" value={value}
                readOnly={revealed} onChange={e => {
                  const answer = [...fields]
                  answer[i] = e.target.value
                  update({ answer })
                }}/>
            </label>)}
        </div>
        : q.type === 'short' ? !recite &&
        <textarea aria-label="你的答案" placeholder="写下你的答案…" className="mt-5 min-h-36 w-full resize-y rounded-xl border border-line p-4"
          value={attempt.answer[0] ?? ''} readOnly={revealed} onChange={e => update({ answer: [e.target.value] })}/>
        : <div className="mt-4 grid gap-2 sm:mt-6 sm:gap-3">
          {options.map(({ key, text }, i) => {
            const selected = attempt.answer.includes(key)
            const right = revealed && q.answer.includes(key)
            const wrong = revealed && selected && !right
            const state = right ? 'right' : wrong ? 'wrong' : selected ? 'selected' : ''
            return <button key={key} data-ink-anchor={'option-' + key} className={'option ' + state} aria-pressed={selected}
              disabled={revealed || saving} onClick={() => choose(i)}>
              <span data-ink-anchor={'letter-' + key} className={'option-key ' + (q.type === 'multiple' ? 'rounded-lg' : 'rounded-full')}>{key}</span>
              <MathMarkdown content={text}/>
              {right && <Check size={20} className="ml-auto text-positive"/>}
              {wrong && <X size={20} className="ml-auto text-rose-600"/>}
            </button>
          })}
        </div>}
      </AnnotatedQuestion>
      {!revealed && (q.type === 'multiple' || selfGraded(q.type)) &&
        <button className="btn primary mt-5 w-full sm:w-auto" onClick={submit}
          disabled={saving || (q.type === 'multiple' && !attempt.answer.length)}>
          {selfGraded(q.type) ? '核对参考答案' : '提交答案'}
        </button>}
      {revealed && <AnswerPanel question={q} correct={attempt.correct} recite={recite} saving={saving}
        grade={right => grade(fields, right)}/>}
      {revealed && (recite || attempt.correct !== undefined || q.aiExplanation) &&
        <AiExplainPanel question={q} userAnswer={recite ? undefined : attempt.answer}
          correct={attempt.correct} recite={recite} justGraded={justGraded}/>}
      {error && <p role="alert" className="feedback failure mt-4">{error}</p>}
    </article>
    <div className="mt-3 flex items-center justify-between gap-3 sm:mt-5">
      <button className="btn secondary" disabled={!index || saving} onClick={() => jump(index - 1)}>
        <ArrowLeft size={17}/>上一题
      </button>
      <button className="btn primary" disabled={saving} onClick={next}>
        {last ? '结束练习' : '下一题'}<ArrowRight size={17}/>
      </button>
    </div>
    <ShortcutBar optionCount={recite ? 0 : options.length}/>
    </div>
    <Scratchpad key={id} ink={ink} brush={brush}/>
    </div>
    {message && <div role="status" className="toast">{message}</div>}
    {modal === 'card' && <AnswerCard ids={ids} current={index} attempts={attempts} recite={recite}
      jump={jump} close={() => setModal(undefined)} wrong={wrong} reset={() => setModal('reset')}/>}
    {modal === 'reset' && <Modal title="重置本轮进度？" onClose={() => setModal(undefined)}>
      <p className="leading-7 text-muted">仅清空当前模式和筛选条件下的答题卡，从头开始练习。保留历史记录、错题、收藏和 AI 解析。</p>
      <div className="mt-6 flex justify-end gap-3">
        <button className="btn secondary" onClick={() => setModal(undefined)}>取消</button>
        <button className="btn primary" disabled={saving} onClick={restart}>确认重置</button>
      </div>
    </Modal>}
    {modal === 'reading' && <Modal title="外观与阅读" onClose={() => setModal(undefined)}>
      <ReadingControls/>
      <div className="reading-example mt-4 rounded-xl bg-soft p-4">预览 · 选择一个正确答案</div>
    </Modal>}
    {modal === 'summary' && <Modal title="本轮练习" onClose={() => setModal(undefined)}>
      <p className="mb-6 text-muted">{recite ? `背题模式 · 共 ${ids.length} 道题，不计分` :
        `答对 ${correctCount} 道 · 答错 ${graded.length - correctCount} 道 · 未答 ${ids.length - graded.length} 道`}</p>
      <div className="flex flex-wrap gap-3">
        <Link className="btn secondary" to={back}>返回列表</Link>
        <button className="btn secondary" onClick={() => setModal('reset')}>再练一轮</button>
        {!recite && firstBlank !== -1 && <button className="btn primary" onClick={() => jump(firstBlank)}>继续未答题</button>}
      </div>
    </Modal>}
  </div>
}
