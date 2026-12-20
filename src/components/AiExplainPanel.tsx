import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Link } from 'react-router-dom'
import { Check, LoaderCircle, MessageCircle, RefreshCw, Send, Sparkles, Square, Trash2 } from 'lucide-react'
import { db } from '../db/database'
import { streamChatCompletion } from '../services/aiClient'
import { buildExplainMessages, buildFollowUpMessages } from '../services/quizPrompts'
import { loadSettings } from '../services/settings'
import type { AIChat, AiChatMessage, Question } from '../types/quiz'
import { MathMarkdown } from './MathMarkdown'
import { Modal } from './Modal'

const suggestions = ['用更通俗的例子讲一下', '为什么不选其他选项？', '基于这道题出一道类似变式题']

interface Props {
  question: Question
  userAnswer?: string[]
  correct?: boolean
  recite: boolean
  justGraded: boolean
}

interface Draft {
  query?: string
  text: string
  reasoning: string
  saving?: boolean
}

function Reasoning({ text }: { text?: string }) {
  if (!text) return null
  return <details className="ai-reasoning">
    <summary>查看 AI 思考过程</summary>
    <MathMarkdown content={text}/>
  </details>
}

async function savePair(questionId: number, history: AIChat | null, pair: AiChatMessage[]) {
  await db.transaction('rw', db.aiChats, db.questions, async () => {
    const current = await db.aiChats.where('questionId').equals(questionId).first()
    if (current?.id !== history?.id || current?.updatedAt !== history?.updatedAt) {
      throw new Error('本题的对话已发生变化，请重新发送。')
    }
    if (!await db.questions.get(questionId)) throw new Error('题目已移除。')
    await db.aiChats.put({
      ...current, questionId, messages: [...(current?.messages ?? []), ...pair], updatedAt: Date.now(),
    })
  })
}

// 每道题独立挂载，输入、流式草稿、思考过程和错误提示不跨题共享。
export function AiExplainPanel(props: Props) {
  const id = props.question.id
  return id === undefined ? null : <QuestionAI key={id} {...props} id={id}/>
}

function QuestionAI({ id, question, userAnswer, correct, recite, justGraded }: Props & { id: number }) {
  const cache = question.aiExplanation?.trim() ? question.aiExplanation : ''
  const chat = useLiveQuery(async () =>
    (await db.aiChats.where('questionId').equals(id).first()) ?? null, [id])
  const [input, setInput] = useState('')
  const [draft, setDraft] = useState<Draft>()
  const [error, setError] = useState('')
  const [confirmClear, setConfirmClear] = useState(false)
  const [explainReasoning, setExplainReasoning] = useState('')
  const [thoughts, setThoughts] = useState<Record<number, string>>({})
  const active = useRef<AbortController | null>(null)
  const tried = useRef(false)
  const explaining = draft && !draft.query
  const messages = chat?.messages ?? []

  useLayoutEffect(() => () => {
    active.current?.abort()
    active.current = null
  }, [])

  function stop() {
    active.current?.abort()
    active.current = null
    setDraft(undefined)
  }

  const run = useCallback(async (query?: string, fromInput = false) => {
    if (active.current || (query && (!cache || chat === undefined))) return
    tried.current = true
    const settings = loadSettings()
    if (!settings.apiKey.trim()) {
      setError('请先填写 API Key，再使用 AI 解析与追问。')
      return
    }
    const controller = new AbortController()
    active.current = controller
    const current = () => active.current === controller && !controller.signal.aborted
    const startedAt = Date.now()
    const prompt = query
      ? buildFollowUpMessages(question, cache, chat?.messages ?? [], query)
      : buildExplainMessages(question, userAnswer, correct)
    setError('')
    let text = ''
    let reasoning = ''
    let complete = false
    let frame = 0
    setDraft({ query, text, reasoning })
    try {
      await streamChatCompletion(settings, prompt, {
        onChunk(delta, thought) {
          if (!current()) return
          text += delta
          reasoning += thought ?? ''
          // 合并同一帧内的增量，避免每个 token 都重排公式。
          if (!frame) frame = requestAnimationFrame(() => {
            frame = 0
            if (current()) setDraft({ query, text, reasoning })
          })
        },
        onDone(full, thought) {
          text = full
          reasoning = thought ?? ''
          complete = true
        },
        onError(err) {
          if (current()) setError(err.message)
        },
      }, controller.signal)
      cancelAnimationFrame(frame)
      if (!complete || !current()) return
      setDraft({ query, text, reasoning, saving: true })
      if (query) {
        const answeredAt = Date.now()
        await savePair(id, chat ?? null, [
          { role: 'user', content: query, createdAt: startedAt },
          { role: 'assistant', content: text, createdAt: answeredAt },
        ])
        if (!current()) return
        if (fromInput) setInput('')
        if (reasoning) setThoughts(old => ({ ...old, [answeredAt]: reasoning }))
      } else {
        const updated = await db.questions.update(id, { aiExplanation: text })
        if (!updated) throw new Error('题目已移除。')
        if (current()) setExplainReasoning(reasoning)
      }
    } catch (cause) {
      if (current()) setError('未能保存本次回复。' + (cause instanceof Error ? cause.message : '请检查本地存储。'))
    } finally {
      cancelAnimationFrame(frame)
      if (current()) {
        active.current = null
        setDraft(undefined)
      }
    }
  }, [id, question, userAnswer, correct, cache, chat])

  useEffect(() => {
    if (recite || !justGraded || correct === undefined || cache || tried.current) return
    const mode = loadSettings().aiExplainTrigger
    if (mode === 'always' || (mode === 'on_wrong' && !correct)) {
      // 严格模式首次试挂载和快速切题都可在请求发出前撤销。
      const timer = setTimeout(() => { if (!tried.current) void run() }, 0)
      return () => clearTimeout(timer)
    }
  }, [recite, justGraded, correct, cache, run])

  async function clear() {
    setConfirmClear(false)
    if (active.current) return
    try {
      await db.aiChats.where('questionId').equals(id).delete()
      setThoughts({})
      setError('')
    } catch { setError('清空失败，请检查本地存储后重试。') }
  }

  function send() {
    const query = input.trim()
    if (query) void run(query, true)
  }

  const progress = draft && <div className="my-3 flex flex-wrap items-center justify-between gap-2">
    <span role="status" className="inline-flex items-center gap-2 text-sm text-brand">
      <LoaderCircle size={16} className="animate-spin"/>
      {draft.saving ? '正在保存…' : draft.text ? '正在生成…' : '正在思考…'}
    </span>
    {!draft.saving && <button className="btn secondary compact" onClick={stop}>
      <Square size={12} fill="currentColor"/>停止生成
    </button>}
  </div>

  return <section className="ai-panel" aria-label="AI 解析">
    <div className="flex flex-wrap items-center gap-2">
      <h3 className="flex items-center gap-2 text-base text-brand"><Sparkles size={19}/>AI 解析</h3>
      {cache && !explaining && <>
        <span className="badge gap-1"><Check size={13}/>本地已缓存</span>
        <button className="ai-action ml-auto" disabled={!!draft} onClick={() => run()}>
          <RefreshCw size={14}/>重新生成
        </button>
      </>}
      {!cache && !draft && <button className="btn primary ml-auto" onClick={() => run()}>
        <Sparkles size={17}/>AI 解析此题
      </button>}
    </div>
    {explaining && progress}
    {(cache || explaining) && <div className="ai-content">
      <Reasoning text={explaining ? draft.reasoning : explainReasoning}/>
      <MathMarkdown content={explaining ? draft.text : cache}/>
    </div>}

    {cache && !explaining && <div className="mt-5 border-t border-[#d6ece6] pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-base"><MessageCircle size={17} className="text-brand"/>继续追问 AI</h3>
        {messages.length > 0 && <button className="ai-action hover:text-rose-600" disabled={!!draft}
          onClick={() => setConfirmClear(true)}><Trash2 size={14}/>清空本题追问</button>}
      </div>
      {messages.map((message, i) => message.role === 'user'
        ? <p className="ai-question" key={i}>{message.content}</p>
        : <div className="ai-reply" key={i}>
            <Reasoning text={thoughts[message.createdAt]}/>
            <MathMarkdown content={message.content}/>
          </div>)}
      {draft?.query && <>
        <p className="ai-question">{draft.query}</p>
        {progress}
        <div className="ai-reply"><Reasoning text={draft.reasoning}/><MathMarkdown content={draft.text}/></div>
      </>}
      <div className="mt-4 flex flex-wrap gap-2">
        {suggestions.map(text => <button className="ai-suggestion" key={text}
          disabled={!!draft || chat === undefined} onClick={() => run(text)}>{text}</button>)}
      </div>
      <div className="ai-compose">
        <textarea aria-label="追问内容" placeholder="还有哪里不明白？" rows={2}
          value={input} onChange={e => setInput(e.target.value)} readOnly={!!draft}
          onKeyDown={e => {
            e.stopPropagation()
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
              e.preventDefault()
              if (!e.repeat) send()
            }
          }}/>
        <button className="btn primary px-3.5" disabled={!!draft || chat === undefined || !input.trim()}
          onClick={send}><Send size={16}/>发送</button>
      </div>
      <p className="mt-2 hidden text-xs text-muted md:block">Enter 发送 · Shift + Enter 换行</p>
    </div>}
    {error && <div role="alert" className="feedback failure mt-4 [overflow-wrap:anywhere]">
      {error} <Link className="font-semibold underline underline-offset-2" to="/settings">前往设置</Link>
    </div>}
    {confirmClear && <Modal title="清空本题追问？" onClose={() => setConfirmClear(false)}>
      <p className="text-sm text-muted">将删除这道题的全部追问记录，保留 AI 解析和其他题目的对话。</p>
      <div className="mt-6 flex justify-end gap-3">
        <button className="btn secondary" onClick={() => setConfirmClear(false)}>取消</button>
        <button className="btn primary" onClick={clear}>确认清空</button>
      </div>
    </Modal>}
  </section>
}
