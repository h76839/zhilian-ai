import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowRight, BookX, CircleMinus, Star } from 'lucide-react'
import { TypeFilterBar } from '../components/TypeFilterBar'
import { countTypes, readType, typeColors, type TypeFilter } from '../services/questionTypes'
import { db, questionTypeIndex } from '../db/database'
import { MathMarkdown } from '../components/MathMarkdown'
import { loadQuestionIds, questionTypes, removeFromList, type Source } from '../services/practice'

const pageSize = 15

export default function WrongBook() {
  const [params, setParams] = useSearchParams()
  const source: Source = params.get('source') === 'favorite' ? 'favorite' : 'wrong'
  const favorite = source === 'favorite'
  const type = readType(params.get('type'))
  const filter = params.get('bankId') || ''
  const [page, setPage] = useState(0)
  const [error, setError] = useState('')
  const banks = useLiveQuery(() => db.banks.toArray())
  const names = new Map(banks?.map(b => [b.id, b.name]))
  const data = useLiveQuery(async () => {
    const types = await questionTypeIndex()
    const pool = await loadQuestionIds(source, filter ? Number(filter) : undefined)
    const counts = countTypes(pool.map(id => types.get(id)!))
    const ids = pool.filter(id => type === 'all' || types.get(id) === type)
    const index = Math.min(page, Math.max(0, Math.ceil(ids.length / pageSize) - 1))
    const items = await db.questions.bulkGet(ids.slice(index * pageSize, (index + 1) * pageSize))
    return { counts, items, count: ids.length, index }
  }, [source, filter, page, type])

  function change(tab: Source, bankId: string, kind: TypeFilter = 'all') {
    setParams({ ...(tab === 'favorite' && { source: tab }), ...(bankId && { bankId }), ...(kind !== 'all' && { type: kind }) }, { replace: true })
    setPage(0)
    setError('')
  }

  const action = favorite ? '专练收藏题' : '一键开始错题重做'
  const label = favorite ? '收藏题' : '错题'
  return <div className="grid grid-cols-1 gap-4">
    <section className="panel review-filters">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="segmented">
          {(['wrong', 'favorite'] as const).map(tab => <button key={tab}
            className="tab" aria-pressed={source === tab} onClick={() => change(tab, filter)}>
            {tab === 'wrong' ? <BookX size={17}/> : <Star size={17}/>}
            {tab === 'wrong' ? '错题本' : '我的收藏'}
          </button>)}
        </div>
        <select className="h-11 w-full min-w-0 rounded-xl border border-line bg-white px-3 text-sm sm:w-64"
          aria-label="按题库筛选" value={filter} onChange={e => change(source, e.target.value)}>
          <option value="">全部题库</option>
          {banks?.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
      </div>
      {data && <div className="mt-4"><TypeFilterBar counts={data.counts} value={type}
        onChange={kind => change(source, filter, kind)}/></div>}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-line pt-5">
        <h2 className="text-base font-medium">{data ? <>当前共有 <b className="text-xl font-bold text-brand">{data.count}</b> 道{label}</> : '正在统计…'}</h2>
        {data?.count ? <Link className="btn primary w-full sm:w-auto" to={'/practice/wrong?' + params}>
          {action}<ArrowRight size={17}/>
        </Link> : <button className="btn primary w-full opacity-50 sm:w-auto" disabled>{action}</button>}
      </div>
    </section>
    {error && <p className="feedback failure" role="alert">{error}</p>}
    {data?.count === 0 && <div className="panel py-10 text-center sm:py-14">
      <img src={import.meta.env.BASE_URL + 'study.svg'} alt="" className="mx-auto mb-4 w-48"/>
      <h3>{favorite ? '暂无收藏题' : '暂无错题'}</h3>
      <p className="mt-2 text-sm text-muted">{favorite ? '练习时点击星标即可收藏。' : '答错的题目会自动加入这里。'}</p>
      <Link className="btn secondary mt-6" to="/">去题库练习 <ArrowRight size={16}/></Link>
    </div>}
    {data?.items.map(q => q && <article className="panel min-w-0" key={q.id}>
      <div className="mb-4 flex flex-wrap items-center gap-3 text-[13px] text-muted">
        <span className={'badge ' + typeColors[q.type]}>{questionTypes[q.type]}</span>
        {q.sourceNumber && <span>原题号 {q.sourceNumber}</span>}
        <span className="min-w-0 flex-1 truncate">{names.get(q.bankId)}</span>
        <span className={q.wrongCount ? 'text-rose-600' : ''}>答错 {q.wrongCount} 次</span>
      </div>
      <div className="max-h-44 overflow-auto"><MathMarkdown content={q.stem}/></div>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button className="btn secondary compact" onClick={async () => {
          try { await removeFromList(q.id!, source) } catch { setError('更新失败，请重试。') }
        }}>{favorite ? <Star className="fill-amber-400 text-amber-400" size={16}/> : <CircleMinus size={16}/>}
          {favorite ? '取消收藏' : '移出错题本'}
        </button>
      </div>
    </article>)}
    {data && data.count > pageSize && <div className="flex items-center justify-center gap-4 text-sm">
      <button className="btn secondary" disabled={!data.index} onClick={() => setPage(data.index - 1)}>上一页</button>
      {data.index + 1} / {Math.ceil(data.count / pageSize)}
      <button className="btn secondary" disabled={(data.index + 1) * pageSize >= data.count} onClick={() => setPage(data.index + 1)}>下一页</button>
    </div>}
  </div>
}
