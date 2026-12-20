import { useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/database'

export function StudyCalendar({ today }: { today: Date }) {
  const [selection, select] = useState<Date>()
  const date = selection ?? today
  const y = date.getFullYear(), m = date.getMonth(), d = date.getDate()
  const first = new Date(y, m, 1)
  const end = new Date(y, m + 1, 1)
  const current = y === today.getFullYear() && m === today.getMonth()
  const days = new Date(y, m + 1, 0).getDate()
  const records = useLiveQuery(async () => {
    const counts = new Map<number, { total: number; correct: number }>()
    await db.answerRecords.where('answeredAt').between(+first, +end, true, false).each(record => {
      const day = new Date(record.answeredAt).getDate()
      const value = counts.get(day) ?? { total: 0, correct: 0 }
      value.total++
      if (record.isCorrect) value.correct++
      counts.set(day, value)
    })
    return counts
  }, [y, m])
  const stats = records?.get(d)
  const isToday = current && d === today.getDate()
  return <section className="calendar panel" aria-label="学习日历">
    <div className="flex items-center justify-between gap-2">
      <h2><CalendarDays size={19}/>学习日历</h2>
      <button className="date-today" onClick={() => select(undefined)} disabled={isToday}>今天</button>
    </div>
    <div className="month-picker">
      <button aria-label="上个月" onClick={() => select(new Date(y, m - 1, 1))}><ChevronLeft size={17}/></button>
      <strong>{y} 年 {m + 1} 月</strong>
      <button aria-label="下个月" disabled={current} onClick={() => select(new Date(y, m + 1, 1))}><ChevronRight size={17}/></button>
    </div>
    <div className="days-grid">
      {[...'一二三四五六日'].map(name => <span key={name}>{name}</span>)}
      {Array.from({ length: days }, (_, i) => {
        const n = i + 1
        const answered = records?.get(n)?.total ?? 0
        return <button key={n} className={answered ? 'studied' : ''} aria-pressed={d === n}
          style={i === 0 ? { gridColumnStart: (first.getDay() + 6) % 7 + 1 } : undefined}
          aria-label={m + 1 + '月' + n + '日，答题 ' + answered + ' 次'}
          disabled={current && n > today.getDate()} onClick={() => select(new Date(y, m, n))}>{n}</button>
      })}
    </div>
    <div className="calendar-result" aria-live="polite">
      <div>{isToday ? '今日' : m + 1 + ' 月 ' + d + ' 日'}答题 <b>{stats?.total ?? 0}</b> 次</div>
      <div>正确率 <b>{stats ? Math.round(stats.correct / stats.total * 100) + '%' : '—'}</b></div>
    </div>
  </section>
}
