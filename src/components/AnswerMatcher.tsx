import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, FileText, Sparkles } from 'lucide-react'
import { extractAnswerKeyWithAI, matchAnswers, parseAnswerKeyDetails, type AnswerKey } from '../services/answerMatcher'
import { parsePageRange } from '../services/fileExtractors'
import type { PdfSource } from '../services/importJobs'
import type { DraftQuestion } from '../services/importParser'
import { loadSettings } from '../services/settings'
import { Modal } from './Modal'

export function AnswerMatcher({ drafts, pdf, onClose, onApply }: {
  drafts: DraftQuestion[]
  pdf?: PdfSource
  onClose: () => void
  onApply: (rows: DraftQuestion[], count: number) => void
}) {
  const [text, setText] = useState('')
  const [range, setRange] = useState('')
  const [ai, setAi] = useState<AnswerKey>()
  const [overwrite, setOverwrite] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [limit, setLimit] = useState(30)
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])
  const key = useMemo(() => ai ?? parseAnswerKeyDetails(text), [ai, text])
  const result = useMemo(() => matchAnswers(drafts, key, overwrite), [drafts, key, overwrite])
  const existing = result.changes.filter(c => c.before.answer.length).length
  function change(value: string) {
    setText(value)
    setAi(undefined)
    setLimit(30)
    setError('')
  }
  async function run(action: 'pdf' | 'ai') {
    if (active.current) return
    const controller = new AbortController()
    const { signal } = controller
    active.current = controller
    setError('')
    setBusy(action === 'pdf' ? '正在读取答案页…' : '正在用 AI 提取答案…')
    try {
      if (action === 'pdf' && pdf) {
        const pages = parsePageRange(range, pdf.total)
        const lines = []
        for (const n of pages) {
          signal.throwIfAborted()
          lines.push(await pdf.text(n, signal))
        }
        signal.throwIfAborted()
        const raw = lines.join('\n').trim()
        if (!raw) throw new Error('这些页面没有可提取的文字。扫描版请先识别文字，再粘贴答案。')
        change(raw)
      } else if (action === 'ai') {
        const data = await extractAnswerKeyWithAI(loadSettings(), text, signal)
        signal.throwIfAborted()
        setAi(data)
        setLimit(30)
      }
    } catch (e) {
      if (!signal.aborted) setError(e instanceof Error ? e.message : '提取失败，请检查输入后重试。')
    } finally {
      active.current = null
      setBusy('')
    }
  }
  return <Modal title="匹配分离答案" onClose={onClose} wide>
    <div className="grid min-w-0 gap-3 text-sm sm:gap-4">
      {pdf && <div className="flex flex-wrap items-end gap-2 rounded-xl bg-[#f5faf9] p-3">
        <label className="min-w-32 flex-1">答案页码范围（共 {pdf.total} 页）
          <input aria-label="答案页码范围" className="mt-1 w-full" value={range} placeholder="例如 50-57"
            disabled={!!busy} onChange={e => setRange(e.target.value)}/>
        </label>
        <button className="btn secondary" disabled={!!busy || !range.trim()} onClick={() => run('pdf')}>
          <FileText size={16}/>提取答案页
        </button>
        {text && <p className="w-full text-xs text-muted">提取成功后将替换下方文本。</p>}
      </div>}
      <label>答案文本
        <textarea aria-label="答案文本" rows={4} disabled={!!busy} value={text} onChange={e => change(e.target.value)}
          placeholder={'粘贴答案区，按原题号自动匹配\n1-5 ABCDE\n137. 【答案】A 【解析】…\n138、BD   139 √'}/>
      </label>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="badge">{ai ? 'AI 提取结果' : '本地解析 · 0 Token'}</span>
        {busy ? <button className="btn secondary compact" onClick={() => active.current?.abort()}>{busy} 取消</button>
          : ai ? <button className="btn secondary compact" onClick={() => setAi(undefined)}>切回本地解析</button>
          : <button className="btn secondary compact" disabled={!text.trim()} onClick={() => run('ai')}>
            <Sparkles size={15}/>用 AI 提取答案字典
          </button>}
        <p className="w-full text-xs text-muted">仅点击 AI 提取时，才会将文本发给解析模型。</p>
      </div>
      {error && <p role="alert" className="feedback failure">{error}</p>}
      <section className="grid min-w-0 gap-3 rounded-xl border border-line p-3">
        <p className="font-semibold leading-6 text-brand" aria-live="polite">解析出答案 {result.parsed} 条，成功匹配当前列表 {result.changes.length} 题，仍有 {result.missing} 题缺答案</p>
        <label className="flex items-center gap-2"><input type="checkbox" checked={overwrite}
          onChange={e => setOverwrite(e.target.checked)}/>覆盖已有答案{existing > 0 && '（' + existing + ' 题）'}</label>
        {!!result.unnumbered && <p className="text-amber-700">{result.unnumbered} 题没有原题号。可先返回编辑补录，不会按列表顺序猜配。</p>}
        {!!result.unused.length && <details className="break-all text-muted"><summary className="cursor-pointer">未找到对应题目的答案（{result.unused.length} 条）</summary>{result.unused.join('、')}</details>}
        {!!result.issues.length && <div className="max-h-28 overflow-auto break-words text-amber-700">
          {result.issues.map((issue, i) => <p key={i}>{issue}</p>)}</div>}
        {text.trim() && !result.parsed && !busy && <p className="text-amber-700">未识别到有效答案，请检查题号、分隔符或切换提取方式。</p>}
        {!!result.changes.length && <div className="max-h-56 overflow-auto">
          <table className="w-full table-fixed text-left text-xs leading-5">
            <thead className="sticky top-0 bg-[#f5faf9]"><tr>
              <th className="w-1/5 p-1">原题号</th><th className="w-1/5">原答案</th><th className="w-1/5">回填</th><th>新解析与提醒</th>
            </tr></thead>
            <tbody>{result.changes.slice(0, limit).map(({ before, after }) => <tr key={before.tempId} className="break-words border-b border-line align-top">
              <td className="p-1">{before.sourceNumber}</td><td>{before.answer.join('、') || '—'}</td>
              <td className="font-semibold text-brand">{after.answer.join('、')}</td>
              <td>{after.officialExplanation !== before.officialExplanation ? after.officialExplanation : '—'}
                {!!after.warnings.length && <div className="text-amber-700">{after.warnings.join('、')}</div>}</td>
            </tr>)}</tbody>
          </table>
          {limit < result.changes.length && <button className="btn secondary compact mt-2" onClick={() => setLimit(limit + 50)}>显示更多</button>}
        </div>}
      </section>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <p className="mr-auto text-xs text-muted">仅修改草稿</p>
        <button className="btn secondary" onClick={onClose}>取消</button>
        <button className="btn primary" disabled={!!busy || !result.changes.length}
          onClick={() => onApply(result.updated, result.changes.length)}><Check size={16}/>确认回填</button>
      </div>
    </div>
  </Modal>
}
