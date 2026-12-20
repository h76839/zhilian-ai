import { useState } from 'react'
import { Monitor, Moon, Sun } from 'lucide-react'
import { loadSettings, saveSettings, type Appearance } from '../services/settings'

const themes = [['light', '浅色', Sun], ['dark', '深色', Moon], ['system', '跟随系统', Monitor]] as const
const sizes = [['sm','小'], ['md','中'], ['lg','大']] as const

export function ReadingControls({ onChange }: { onChange?: (next: Appearance) => void }) {
  const [current, setCurrent] = useState<Appearance>(() => {
    const { theme, fontSize } = loadSettings()
    return { theme, fontSize }
  })
  const [error, setError] = useState('')
  function change(update: Partial<Appearance>) {
    const next = { ...current, ...update }
    try {
      saveSettings({ ...loadSettings(), ...next })
      setError('')
      setCurrent(next)
      onChange?.(next)
    } catch { setError('无法保存阅读偏好，请检查本地存储权限。') }
  }
  return <div className="grid gap-4">
    <fieldset className="min-w-0">
      <legend className="mb-2 text-sm font-medium">显示主题</legend>
      <div className="reading-switch">
        {themes.map(([theme, title, Icon]) => <button type="button" key={theme}
          aria-pressed={current.theme === theme} onClick={() => change({ theme })}><Icon size={17}/>{title}</button>)}
      </div>
    </fieldset>
    <fieldset className="min-w-0">
      <legend className="mb-2 text-sm font-medium">刷题字号</legend>
      <div className="reading-switch">
        {sizes.map(([fontSize, title], i) => <button type="button" key={fontSize}
          style={{ fontSize: 14 + i * 3 }} aria-pressed={current.fontSize === fontSize}
          onClick={() => change({ fontSize })}>{title}</button>)}
      </div>
    </fieldset>
    <p className="text-xs leading-5 text-muted">选择后立即保存，字号应用于题干、选项和解析。</p>
    {error && <p role="alert" className="feedback failure">{error}</p>}
  </div>
}
