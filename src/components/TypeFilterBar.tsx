import type { ReactNode } from 'react'
import { questionTypes, typeColors, typeOrder, type TypeCounts, type TypeFilter } from '../services/questionTypes'

export function TypeFilterBar({ counts, value, onChange, availableOnly, children, disabled }: {
  counts: TypeCounts; value: TypeFilter; onChange: (value: TypeFilter) => void
  availableOnly?: boolean; children?: ReactNode; disabled?: boolean
}) {
  return <div role="group" aria-label="按题型筛选" className="type-filters">
    {(['all', ...typeOrder] as const).map(type => {
      if (availableOnly && type !== 'all' && !counts[type] && type !== value) return null
      return <button key={type} className={'type-chip ' + (type === 'all' ? 'tone-green' : typeColors[type])}
        disabled={disabled || (!counts[type] && type !== 'all' && value !== type)}
        aria-pressed={value === type} onClick={() => onChange(type)}>
        {type === 'all' ? '全部' : questionTypes[type].slice(0, -1)} ({counts[type]})
      </button>
    })}
    {children}
  </div>
}
