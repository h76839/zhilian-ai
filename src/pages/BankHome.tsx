import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Trash2, BookOpenCheck, ListOrdered, RotateCcw, Shuffle, BookOpen, CalendarDays, Search, Plus, WandSparkles, X, FolderPlus, ArrowUpRight, Sparkles, ShieldCheck, ChevronRight } from 'lucide-react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { db, deleteBank, getBankSummaries, seedSampleBank } from '../db/database'

import { questionTypes, typeOrder, typeColors } from '../services/questionTypes'
import { modes } from '../services/practice'
import { isSample } from '../db/sample'
import { studyLandscape } from '../components/StudyLandscape'
import { StudyCalendar } from '../components/StudyCalendar'
import { Modal } from '../components/Modal'
import { loadSettings } from '../services/settings'
import { BackupImport, BankExport, ExportDialog } from '../components/BackupControls'

const date = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' })
const sampleFlag = 'ai_quiz_sample_initialized'

function HomeGuides() {
  const [exportOpen, setExportOpen] = useState(false)
  const hasKey = Boolean(loadSettings().apiKey.trim())
  return <section className="home-guides" aria-label="AI 设置与更新提醒">
    <Link to="/settings" className="home-guide">
      <span className="guide-icon bg-ai-bg text-ai-text"><Sparkles size={20}/></span>
      <span className="flex-1">
        <strong>{hasKey ? '管理 AI 设置' : '配置 AI 解析与追问'}</strong>
        <span>{hasKey ? '切换解析模型，测试接口连接。' : '前往设置，查看 DeepSeek 新手教程。'}</span>
      </span>
      <span className="guide-action text-ai-text"><span>去设置</span><ChevronRight size={16}/></span>
    </Link>
    <button type="button" className="home-guide" onClick={() => setExportOpen(true)} aria-haspopup="dialog">
      <span className="guide-icon bg-amber-50 text-amber-700"><ShieldCheck size={21}/></span>
      <span className="flex-1">
        <strong>更新软件前，请先导出题库</strong>
        <span>题库仅存本机，请备份到应用外。</span>
      </span>
      <span className="guide-action text-amber-700"><span>立即备份</span><ChevronRight size={16}/></span>
    </button>
    {exportOpen && <ExportDialog close={() => setExportOpen(false)}/>}
  </section>
}

export function BankHome() {
  const [query, setQuery] = useState('')
  const [today, setToday] = useState(() => new Date())
  const search = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !document.querySelector('dialog[open]')) {
        event.preventDefault()
        search.current?.focus()
        search.current?.select()
      }
    }
    const timer = window.setInterval(() => {
      const now = new Date()
      setToday(day => day.toDateString() === now.toDateString() ? day : now)
    }, 60000)
    window.addEventListener('keydown', focusSearch)
    return () => {
      window.removeEventListener('keydown', focusSearch)
      window.clearInterval(timer)
    }
  }, [])
  const [error, setError] = useState('')
  const [seeding, setSeeding] = useState(false)
  const [confirmReset, setConfirmReset] = useState(false)
  const location = useLocation()
  const navigate = useNavigate()
  const [notice, setNotice] = useState<string>(location.state?.importNotice ?? '')
  const [removing, setRemoving] = useState<{ id: number; name: string }>()
  useEffect(() => {
    if (location.state?.importNotice) navigate('/', { replace: true, state: null })
  }, [location.state, navigate])

  async function remove() {
    if (!removing) return
    setRemoving(undefined)
    setError('')
    setNotice('')
    try {
      await deleteBank(removing.id)
      setQuery('')
      setNotice('已删除题库「' + removing.name + '」及其关联数据。')
    } catch { setError('删除失败，原题库仍保留。') }
  }
  const data = useLiveQuery(async () => {
    try { return { banks: await getBankSummaries() } }
    catch { return { error: '无法读取本地题库，请检查浏览器是否允许使用 IndexedDB。' } }
  })
  const banks = data?.banks
  const keyword = query.trim().toLowerCase()
  // Read question tags only while searching. Reuse this index between keystrokes.
  const searching = Boolean(keyword)
  const tagIndex = useLiveQuery(async () => {
    if (!searching) return null
    const index = new Map<number, Set<string>>()
    await db.questions.each(({ bankId, tags }) => {
      if (!tags?.length) return
      const values = index.get(bankId) ?? new Set<string>()
      for (const tag of tags) values.add(tag.toLowerCase())
      index.set(bankId, values)
    })
    return index
  }, [searching])
  const sample = banks?.find(isSample)
  const empty = banks?.length === 0

  useEffect(() => {
    if (!empty) return
    try {
      if (!localStorage.getItem(sampleFlag)) void generate()
    } catch { /* 无法访问 localStorage 时仍允许手动生成。 */ }
  }, [empty])

  async function generate(action: Parameters<typeof seedSampleBank>[0] = 'initial') {
    setConfirmReset(false)
    setQuery('')
    setNotice('')
    setSeeding(true)
    setError('')
    try {
      if (await seedSampleBank(action) && action !== 'initial') setNotice('已加载 6 道示例题。')
      try { localStorage.setItem(sampleFlag, '1') } catch { /* 题库已写入 IndexedDB。 */ }
    } catch {
      setError('生成失败，请检查本地存储权限与剩余空间后重试。')
    } finally { setSeeding(false) }
  }

  if (data?.error) return <p role="alert" className="feedback failure">{data.error}</p>
  if (!banks) return <p role="status">正在读取本地题库…</p>
  const metrics = [
    { label: '题库总数', value: banks.length },
    { label: '题目总数', value: banks.reduce((sum, b) => sum + b.total, 0) },
    { label: '已刷题目', value: banks.reduce((sum, b) => sum + b.done, 0) },
    { label: '错题总数', value: banks.reduce((sum, b) => sum + b.wrong, 0) },
  ]
  const visible = banks.filter(bank =>
    !keyword || (bank.name + ' ' + (bank.description ?? '')).toLowerCase().includes(keyword)
    || Array.from(tagIndex?.get(bank.id) ?? []).some(tag => tag.includes(keyword)))
  const searchBox = <div className="bank-search">
    <Search size={17}/>
    <input ref={search} placeholder="搜索题库" aria-label="搜索题库" value={query}
      onKeyDown={e => {
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
          setQuery('')
          e.currentTarget.blur()
        }
      }} onChange={e => setQuery(e.target.value)}/>
    {query ? <button aria-label="清空搜索" onClick={() => setQuery('')}><X size={16}/></button> : <kbd>Ctrl K</kbd>}
  </div>
  return <>
    <div className="home-heading">
      <h1>题库首页</h1>
      {searchBox}
      <Link className="btn primary" to="/import" aria-label="导入新题库"><Plus size={18}/>导入题库</Link>
    </div>
    <section className="overview">
      {studyLandscape}
      <div className="overview-title">
        <h2>学习概览</h2>
        <span>{today.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })}　{today.toLocaleDateString('zh-CN', { weekday: 'long' })}</span>
      </div>
      <dl className="metrics">
        {metrics.map(({ label, value }) =>
          <div key={label}>
            <dt>{label}</dt>
            <dd className={value >= 10000 ? 'long-count' : undefined}>{value}</dd>
          </div>
        )}
      </dl>
    </section>
    <HomeGuides/>
    <div className="home-grid">
    <section className="min-w-0">
      <div className="bank-heading">
        <h2>我的题库<span className="count">{visible.length}</span></h2>
        <BackupImport compact onImported={() => { setQuery(''); setNotice('') }}/>
        <button className="sample-button" disabled={seeding}
          onClick={() => sample ? setConfirmReset(true) : generate('create')}>
          {sample ? <RotateCcw size={15}/> : <WandSparkles size={15}/>}
          {seeding ? '加载中…' : sample ? '重置示例题库' : '生成示例题库'}
        </button>
      </div>
      {error && <p role="alert" className="feedback failure mb-4">{error}</p>}
      {notice && <p className="feedback success mb-4" role="status">{notice}</p>}
      {removing && <Modal title="确认删除题库？" onClose={() => setRemoving(undefined)}>
        <p className="break-words leading-7 text-muted">将永久删除「{removing.name}」及其全部题目、配图、答题记录和 AI 对话。此操作无法撤销。</p>
        <div className="mt-6 flex justify-end gap-3">
          <button className="btn secondary" onClick={() => setRemoving(undefined)}>取消</button>
          <button className="btn bg-rose-600 text-on-action hover:bg-rose-700" onClick={remove}>确认删除</button>
        </div>
      </Modal>}
      {confirmReset && <Modal title="重置示例题库？" onClose={() => setConfirmReset(false)}>
        <p className="leading-7 text-muted">将用新版 6 道示例题替换示例题库，清空该库的练习记录、错题、收藏、配图和对话。其他题库不受影响。</p>
        <div className="mt-6 flex justify-end gap-3">
          <button className="btn secondary" onClick={() => setConfirmReset(false)}>取消</button>
          <button className="btn primary" onClick={() => generate('reset')}>确认重置</button>
        </div>
      </Modal>}
      {empty && <div className="panel text-center text-muted">
        <BookOpen className="mx-auto mb-3 text-brand" size={32}/> {seeding ? '正在准备示例题库…' : '暂无题库，点击上方按钮生成示例题库。'}
      </div>}
      {!empty && !visible.length && !tagIndex && <p role="status" className="text-sm text-muted">正在检索题目标签…</p>}
      {!empty && !visible.length && tagIndex && <div className="panel text-center text-sm text-muted">
        没有找到匹配的题库。<button className="ml-2 font-semibold text-brand" onClick={() => setQuery('')}>清空搜索</button>
      </div>}
      <div className="grid gap-4">
        {visible.map(bank => {
          const percent = Math.round(100 * bank.done / (bank.total || 1))
          return <article className="bank panel" key={bank.id}>
          <div className="flex items-center gap-3 sm:gap-4">
            <div className="cover" data-color={isSample(bank) ? 'math' : bank.id % 3} aria-hidden="true">{isSample(bank) ? '∑' : <BookOpen/>}</div>
            <div className="min-w-0 flex-1">
              <h3 className="break-words">{bank.name}</h3>
              <p className="mt-1.5 flex items-center gap-1.5 text-xs text-muted"><CalendarDays size={14} />创建于 {date.format(bank.createdAt)}</p>
            </div>
            <BankExport bank={bank}/>
            <button className="delete-bank" aria-label="删除题库"
              title="删除题库" onClick={() => setRemoving(bank)}><Trash2 size={17}/></button>
          </div>
          <div className="type-filters mt-4" aria-label="按题型练习">
            {typeOrder.map(type => bank.counts[type] > 0 && <Link key={type}
              to={`/practice/${bank.id}?type=${type}`} className={'type-chip ' + typeColors[type]}>
              {questionTypes[type].slice(0, -1)} ({bank.counts[type]})
            </Link>)}
          </div>
          <div className="bank-stats">
            <span>共 <b>{bank.total}</b> 题</span><span>错题 <b>{bank.wrong}</b> 道</span>
            <span>已刷 <b>{bank.done}</b> / {bank.total}</span><strong>{percent}%</strong>
          </div>
          <div className="bank-progress">
            <div className="h-full rounded-full bg-brand" style={{width: 100 * bank.done / (bank.total || 1) + '%'}}/>
          </div>
          {bank.resume && <Link className="btn primary mt-4 w-full flex-wrap" to={bank.resume.url}>
            继续刷题 (第 {bank.resume.position} / {bank.resume.total} 题)
            <span className="text-xs opacity-90">{modes[bank.resume.mode]}{bank.resume.wrongOnly && ' · 仅错题'}{bank.resume.type !== 'all' && ' · ' + questionTypes[bank.resume.type]}</span>
          </Link>}
          <div className="bank-actions">
            <Link className={bank.resume ? 'btn secondary' : 'btn primary'} to={`/practice/${bank.id}?mode=sequential`}><ListOrdered size={17}/>顺序刷题</Link>
            <Link className="btn secondary" to={`/practice/${bank.id}?mode=random`}><Shuffle size={17}/>随机刷题</Link>
            <Link className="btn secondary" to={`/practice/${bank.id}?mode=recite`}><BookOpenCheck size={17}/>背题模式</Link>
          </div>
        </article>})}
      </div>
      <Link className="new-bank" to="/import">
        <span><FolderPlus size={22}/></span>
        <div><b>导入新题库</b><p>支持 PDF、Word、Excel、图片等格式</p></div>
        <ArrowUpRight size={18}/>
      </Link>
    </section>
    <div className="min-w-0">
      <StudyCalendar today={today}/>
      <footer className="mt-3 flex flex-wrap items-center justify-center gap-x-2 text-xs text-muted md:justify-end">
        <span>作者 <b className="font-medium">h76839</b></span>
        <span aria-hidden="true">·</span>
        <a className="min-w-11 justify-center py-2 hover:text-brand hover:underline" href="https://github.com/h76839/zhilian-ai" target="_blank" rel="noopener noreferrer">GitHub</a>
      </footer>
    </div>
    </div>
  </>
}
