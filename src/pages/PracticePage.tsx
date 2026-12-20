import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Check, Grid2X2, Layers3, Star, Type, X } from 'lucide-react'
import { ReadingControls } from '../components/ReadingControls'
import { db } from '../db/database'
import { MathMarkdown } from '../components/MathMarkdown'
import { Modal } from '../components/Modal'
import { AiExplainPanel } from '../components/AiExplainPanel'
import { AnswerPanel } from '../components/AnswerPanel'
import { AnswerCard, ShortcutBar, usePracticeControls, type Attempt } from '../components/PracticeControls'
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
  const back = review ? '/wrong' + location.search : '/'
  return <Session key={location.key + ':' + round} mode={mode} bankId={id} back={back}
    restart={() => setRound(old => old + 1)}/>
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
          className={'inline-flex min-h-9 min-w-11 items-center justify-center gap-1 rounded-full border bg-white px-2.5 text-[13px] font-semibold tabular-nums transition hover:shadow-sm aria-[current=step]:ring-2 aria-[current=step]:ring-cyan-600 aria-[current=step]:ring-offset-1 ' + color}
          onKeyDown={e => { if (e.key === 'Enter') e.stopPropagation() }}
          onClick={() => jump(position)}>
          {number}{correct === undefined ? null : correct ? <Check size={14}/> : <X size={14}/>}
        </button>
      })}
    </div>
  </nav>
}

function Session({ mode, bankId, back, restart }: {
  mode: Mode; bankId?: number; back: string; restart: () => void
}) {
  // 仅固定本轮的主键与顺序。移出错题或取消收藏时，当前题与答题卡仍保持稳定。
  const [ids, setIds] = useState<number[]>()
  const [index, setIndex] = useState(0)
  const [justGraded, setJustGraded] = useState(false)
  const [attempts, setAttempts] = useState<Record<number, Attempt>>({})
  const [modal, setModal] = useState<'card' | 'summary' | 'reading'>()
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
    return { id, question, bank }
  }, [id])
  const q = item?.id === id ? item?.question : undefined
  const attempt: Attempt = (id ? attempts[id] : undefined) ?? { answer: [] }
  const revealed = recite || !!attempt.revealed
  const options = q ? optionsFor(q) : []
  const last = index + 1 === ids?.length

  useEffect(() => {
    let active = true
    loadQuestionIds(mode, bankId).then(result => {
      if (active) setIds(result)
    }).catch(() => { if (active) setError('题目加载失败，请返回重试。') })
    return () => { active = false }
  }, [mode, bankId])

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
    setIndex(target)
    setError('')
  }

  function next() {
    if (lock.current) return
    if (last) setModal('summary')
    else jump(index + 1)
  }

  function update(value: Attempt) {
    if (id) setAttempts(previous => ({ ...previous, [id]: value }))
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
    if (!q || !option || revealed || lock.current || q.type === 'short') return
    const key = option.key
    if (q.type === 'multiple') {
      const current = attempt.answer
      update({ answer: current.includes(key) ? current.filter(k => k !== key) : [...current, key] })
    } else void grade([key], answersMatch([key], q.answer))
  }

  function submit() {
    if (!q || revealed || lock.current) return
    if (q.type === 'short') update({ ...attempt, revealed: true })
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

  const surface = usePracticeControls({
    choose, star, move: delta => jump(index + delta),
    enter: () => {
      if (recite || attempt.correct !== undefined) next()
      else if (q?.type === 'multiple') submit()
      else if (q?.type === 'short' && revealed) setMessage('请先选择自评结果')
    },
  })

  if (!ids) return <p role="status">{error || '正在准备题目…'}</p>
  if (!ids.length || (item?.id === id && !q)) return <div className="panel text-center">
    <h2>{ids.length ? '该题已被移除，请重新开始练习' : '暂无可练习的题目'}</h2>
    <Link to={back} className="btn secondary mt-5">返回列表</Link>
  </div>
  if (!q) return <p role="status">正在读取题目…</p>
  const graded = Object.values(attempts).filter(a => a.correct !== undefined)
  const correctCount = graded.filter(a => a.correct).length
  const firstBlank = ids.findIndex(key => attempts[key]?.correct === undefined)

  return <div ref={surface} className="practice">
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
      <button className="icon-btn" aria-label="外观与阅读" title="字号和主题" onClick={() => setModal('reading')}><Type size={19}/></button>
      <button className="icon-btn" aria-label={q.isFavorite ? '取消收藏' : '收藏'}
        aria-pressed={q.isFavorite} onClick={star}>
        <Star size={21} className={q.isFavorite ? 'fill-amber-400 text-amber-500' : ''}/>
      </button>
      <button className="btn secondary px-3" onClick={() => setModal('card')} aria-label="答题卡">
        <Grid2X2 size={18}/><span className="hidden sm:inline">答题卡</span>
      </button>
    </div>
    <article className="panel question-panel">
      <div className="mb-5 flex flex-wrap items-center gap-2.5">
        <b className="text-lg">第 {index + 1} 题</b>
        <span className="badge">{questionTypes[q.type]}</span>
        {q.sourceNumber && <span className="text-xs text-muted">原题号 {q.sourceNumber}</span>}
        <span className="text-xs text-muted">{recite ? '背题不计入答题记录' :
          q.type === 'multiple' ? '可选择多个答案' : q.type === 'short' ? '核对后自评' : '选择后自动判分'}</span>
      </div>
      {q.groupId && <GroupStrip key={q.groupId} bankId={q.bankId} groupId={q.groupId} label={q.groupLabel}
        ids={ids} index={index} attempts={attempts} jump={jump}/>}
      <div className="stem text-[17px] font-medium sm:text-lg" key={id}>
        <MathMarkdown content={q.stem} imageIds={q.imageIds}/>
      </div>
      {q.type === 'short' ? !recite &&
        <textarea aria-label="你的答案" placeholder="写下你的答案…" className="mt-5 min-h-36 w-full resize-y rounded-xl border border-line p-4"
          value={attempt.answer[0] ?? ''} readOnly={revealed} onChange={e => update({ answer: [e.target.value] })}/>
        : <div className="mt-6 grid gap-3">
          {options.map(({ key, text }, i) => {
            const selected = attempt.answer.includes(key)
            const right = revealed && q.answer.includes(key)
            const wrong = revealed && selected && !right
            const state = right ? 'right' : wrong ? 'wrong' : selected ? 'selected' : ''
            return <button key={key} className={'option ' + state} aria-pressed={selected}
              disabled={revealed || saving} onClick={() => choose(i)}>
              <span className={'option-key ' + (q.type === 'multiple' ? 'rounded-lg' : 'rounded-full')}>{key}</span>
              <MathMarkdown content={text}/>
              {right && <Check size={20} className="ml-auto text-brand"/>}
              {wrong && <X size={20} className="ml-auto text-rose-600"/>}
            </button>
          })}
        </div>}
      {!revealed && (q.type === 'multiple' || q.type === 'short') &&
        <button className="btn primary mt-5 w-full sm:w-auto" onClick={submit}
          disabled={saving || (q.type === 'multiple' && !attempt.answer.length)}>
          {q.type === 'short' ? '核对参考答案' : '提交答案'}
        </button>}
      {revealed && <AnswerPanel question={q} correct={attempt.correct} recite={recite} saving={saving}
        grade={right => grade([attempt.answer[0] ?? ''], right)}/>}
      {revealed && (recite || attempt.correct !== undefined || q.aiExplanation) &&
        <AiExplainPanel question={q} userAnswer={recite ? undefined : attempt.answer}
          correct={attempt.correct} recite={recite} justGraded={justGraded}/>}
      {error && <p role="alert" className="feedback failure mt-4">{error}</p>}
    </article>
    <div className="mt-5 flex items-center justify-between gap-3">
      <button className="btn secondary" disabled={!index || saving} onClick={() => jump(index - 1)}>
        <ArrowLeft size={17}/>上一题
      </button>
      <button className="btn primary" disabled={saving} onClick={next}>
        {last ? '结束练习' : '下一题'}<ArrowRight size={17}/>
      </button>
    </div>
    <ShortcutBar optionCount={recite ? 0 : options.length}/>
    {message && <div role="status" className="toast">{message}</div>}
    {modal === 'card' && <AnswerCard ids={ids} current={index} attempts={attempts} recite={recite}
      jump={jump} close={() => setModal(undefined)}/>}
    {modal === 'reading' && <Modal title="外观与阅读" onClose={() => setModal(undefined)}>
      <ReadingControls/>
      <div className="reading-example mt-4 rounded-xl bg-mint p-4">预览 · 选择一个正确答案</div>
    </Modal>}
    {modal === 'summary' && <Modal title="本轮练习" onClose={() => setModal(undefined)}>
      <p className="mb-6 text-muted">{recite ? `背题模式 · 共 ${ids.length} 道题，不计分` :
        `答对 ${correctCount} 道 · 答错 ${graded.length - correctCount} 道 · 未答 ${ids.length - graded.length} 道`}</p>
      <div className="flex flex-wrap gap-3">
        <Link className="btn secondary" to={back}>返回列表</Link>
        <button className="btn secondary" onClick={restart}>再练一轮</button>
        {!recite && firstBlank !== -1 && <button className="btn primary" onClick={() => jump(firstBlank)}>继续未答题</button>}
      </div>
    </Modal>}
  </div>
}
