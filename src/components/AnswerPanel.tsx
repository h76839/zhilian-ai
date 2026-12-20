import { CheckCircle2, XCircle } from 'lucide-react'
import type { Question } from '../types/quiz'
import { optionsFor } from '../services/practice'
import { MathMarkdown } from './MathMarkdown'

export function AnswerPanel({ question, correct, recite, grade, saving }: {
  question: Question; correct?: boolean; recite: boolean; grade: (right: boolean) => void
  saving: boolean
}) {
  const short = question.type === 'short'
  const answers = question.type === 'judge' ? question.answer.map(key =>
    optionsFor(question).find(o => o.key === key)?.text ?? key) : question.answer

  return <section className="answer-panel">
    <div className="mb-3 flex flex-wrap items-center gap-3">
      {correct !== undefined && <span className={'inline-flex items-center gap-1 font-semibold ' +
        (correct ? 'text-brand' : 'text-rose-600')}>
        {correct ? <CheckCircle2 size={19}/> : <XCircle size={19}/>}
        {correct ? '回答正确' : '回答错误'}
      </span>}
      <span className="font-semibold">{short ? '参考答案' : '标准答案'}</span>
      {!short && <strong className="text-brand">{answers.join('、')}</strong>}
      {question.answerSource === 'ai_inferred' && <span className="rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-800">AI 补全参考答案</span>}
    </div>
    {short && <MathMarkdown content={answers.join('\n\n')}/>}
    {short && correct === undefined && !recite && <div className="mt-4 flex flex-wrap gap-3">
      <button className="btn primary" disabled={saving} onClick={() => grade(true)}>我答对了</button>
      <button className="btn secondary text-rose-600" disabled={saving} onClick={() => grade(false)}>我答错了</button>
    </div>}
    {question.officialExplanation && <div className="mt-5">
      <h3 className="mb-2 text-base">题库解析</h3>
      <MathMarkdown content={question.officialExplanation}/>
    </div>}
  </section>
}
