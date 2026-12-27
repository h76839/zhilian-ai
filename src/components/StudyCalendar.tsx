import { useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/database'

const dayStart = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()

export function StudyCalendar({ today }: { today: Date }) {
  const [selection, select] = useState<Date>()
  const date = selection ?? today
  const y = date.getFullYear(), m = date.getMonth(), d = date.getDate()
  const first = new Date(y, m, 1)
  const end = new Date(y, m + 1, 1)
  const current = y === today.getFullYear() && m === today.getMonth()
  const todayStart = dayStart(today)
  const tomorrowStart = +new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1)
  const days = new Date(y, m + 1, 0).getDate()
  const records = useLiveQuery(async () => {
    const counts = new Map<number, { total: number; correct: number }>()
    // Fetch today's totals even when the calendar shows a different month.
    const ranges: [number, number][] = [[+first, +end]]
    if (!current) ranges.push([todayStart, tomorrowStart])
    await db.answerRecords.where('answeredAt').inAnyRange(ranges, { includeUppers: false }).each(record => {
      const day = dayStart(new Date(record.answeredAt))
      const value = counts.get(day) ?? { total: 0, correct: 0 }
      value.total++
      if (record.isCorrect) value.correct++
      counts.set(day, value)
    })
    return counts
  }, [y, m, todayStart, tomorrowStart])
  const stats = records?.get(todayStart)
  const selected = records?.get(dayStart(date))
  const isToday = current && d === today.getDate()
  return <section className="calendar panel" aria-label="学习日历">
    <div className="flex items-center justify-between gap-2">
      <h2><CalendarDays size={19}/>学习日历</h2>
      <button className="date-today" onClick={() => select(undefined)} disabled={isToday}>今天</button>
    </div>
    <div className="month-picker">
      <button aria-label="上个月" onClick={() => select(new Date(y, m - 1, 1))}><ChevronLeft size={17}/></button>
      <strong>{y} 年 {m + 1} 月</strong>
      <button aria-label="下个月" onClick={() => select(new Date(y, m + 1, 1))}><ChevronRight size={17}/></button>
    </div>
    <div className="days-grid">
      {[...'一二三四五六日'].map(name => <span key={name}>{name}</span>)}
      {Array.from({ length: days }, (_, i) => {
        const n = i + 1
        const when = new Date(y, m, n)
        const answered = records?.get(+when)?.total ?? 0
        return <button key={n} className={answered ? 'studied' : ''} aria-pressed={d === n && +when <= todayStart}
          aria-current={+when === todayStart ? 'date' : undefined}
          style={i === 0 ? { gridColumnStart: (first.getDay() + 6) % 7 + 1 } : undefined}
          aria-label={m + 1 + '月' + n + '日，答题 ' + answered + ' 次'}
          disabled={+when > todayStart} onClick={() => select(n === today.getDate() && current ? undefined : when)}>{n}</button>
      })}
    </div>
    <div className="calendar-result" aria-live="polite">
      {!isToday && +date < todayStart && <div className="flex w-full justify-between text-xs">
        <span>{m + 1} 月 {d} 日答题 {selected?.total ?? 0} 次</span>
        <span>正确率 {selected ? Math.round(selected.correct / selected.total * 100) + '%' : '—'}</span>
      </div>}
      <div>今日答题 <b>{stats?.total ?? 0}</b> 次</div>
      <div>今日正确率 <b>{stats ? Math.round(stats.correct / stats.total * 100) + '%' : '—'}</b></div>
    </div>
  </section>
}
