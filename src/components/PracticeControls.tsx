import { useLayoutEffect, useRef } from 'react'
import { Keyboard } from 'lucide-react'
import { Modal } from './Modal'
import type { Attempt } from '../services/practiceProgress'

export function usePracticeControls(actions: {
  annotating: boolean
  choose: (index: number) => void
  enter: () => void
  star: () => void
  move: (direction: number) => void
}) {
  const touch = useRef<{ x: number; y: number; pencilButton: HTMLButtonElement | null } | null>(null)
  useLayoutEffect(() => {
    function keydown(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.isComposing ||
        document.querySelector('dialog[open]') ||
        (e.target instanceof HTMLElement && e.target.closest('input,textarea,select,[contenteditable]'))) return
      const key = e.key.toLowerCase()
      if (key === 'enter' && e.target instanceof Element && e.target.closest('.type-filters,[data-pencil]')) return
      if (/^[1-6a-f]$/.test(key)) actions.choose('123456abcdef'.indexOf(key) % 6)
      else if (key === 's') actions.star()
      else if (key === 'arrowleft') actions.move(-1)
      else if (key === 'arrowright') actions.move(1)
      else if (key === 'enter') actions.enter()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [actions])

  const surface = useRef<HTMLDivElement>(null)
  const swipeAt = useRef(-Infinity)
  useLayoutEffect(() => {
    const element = surface.current
    if (!element) return

    function startTouch(e: TouchEvent) {
      touch.current = null
      if (e.touches.length !== 1 || !(e.target instanceof Element) ||
        e.target.closest('dialog,textarea,input,pre,table')) return
      const pencilButton = e.target.closest<HTMLButtonElement>('[data-pencil] button')
      if (!pencilButton && (actions.annotating || e.target.closest('[data-pencil]'))) return
      const formula = e.target.closest('.katex-display')
      if (formula && formula.scrollWidth > formula.clientWidth) return
      touch.current = { pencilButton, x: e.touches[0].clientX, y: e.touches[0].clientY }
    }
    function cancelTouch() { touch.current = null }
    function endTouch(e: TouchEvent) {
      const start = touch.current
      touch.current = null
      if (!start || e.touches.length || !e.changedTouches.length || document.querySelector('dialog[open]')) return
      const dx = e.changedTouches[0].clientX - start.x
      const dy = e.changedTouches[0].clientY - start.y
      // 连续书写之后 Chrome 可能不再合成下一次工具短按的 click。
      // 仅接管可取消的工具短按，不把工具栏内的滑动交给翻页逻辑。
      if (start.pencilButton) {
        if (e.cancelable && !start.pencilButton.disabled && Math.hypot(dx,dy) < 10) {
          e.preventDefault()
          start.pencilButton.click()
        }
        return
      }
      if (actions.annotating) return
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) {
        swipeAt.current = performance.now()
        actions.move(dx < 0 ? 1 : -1)
      } else if (performance.now() - swipeAt.current < 350 && Math.hypot(dx, dy) < 10 &&
        e.cancelable && e.target instanceof Element) {
        // 快速滑动后 Chrome 可能吞掉紧随的点击。仅接管按钮短按，并取消合成点击以免重复触发。
        const button = e.target.closest('button')
        if (button && !button.disabled) {
          e.preventDefault()
          button.click()
        }
      }
    }
    element.addEventListener('touchstart', startTouch, { passive: true })
    element.addEventListener('touchcancel', cancelTouch)
    element.addEventListener('touchend', endTouch, { passive: false })
    return () => {
      element.removeEventListener('touchstart', startTouch)
      element.removeEventListener('touchcancel', cancelTouch)
      element.removeEventListener('touchend', endTouch)
    }
  }, [actions])
  return surface
}

export function ShortcutBar({ optionCount }: { optionCount: number }) {
  const count = Math.min(6, optionCount)
  return <div className="shortcuts">
    <Keyboard size={17}/>{count > 0 && <span><kbd>1–{count}</kbd> / <kbd>A–{'ABCDEF'[count - 1]}</kbd> 选择</span>}
    <span><kbd>Enter</kbd> 提交或下一题</span>
    <span><kbd>←</kbd> <kbd>→</kbd> 切题</span><span><kbd>S</kbd> 收藏</span>
  </div>
}

export function AnswerCard({ ids, attempts, current, jump, close, recite, wrong, reset }: {
  wrong: Set<number>; reset: () => void
  ids: number[]; attempts: Record<number, Attempt>; current: number
  jump: (index: number) => void; close: () => void; recite: boolean
}) {
  return <Modal title="答题卡" onClose={close}>
    <div className="mb-5 flex flex-wrap gap-4 text-xs text-muted">
      {!recite && <><span>○ 未答</span><span className="text-positive">● 答对</span>
        <span className="text-rose-600">● 答错</span></>}
      <span className="font-semibold text-brand">▣ 当前题</span>
      <span className="text-rose-600">● 历史错题</span>
    </div>
    <div className="grid max-h-[60dvh] grid-cols-5 gap-2 overflow-auto p-1 sm:grid-cols-8">
      {ids.map((id, i) => {
        const correct = attempts[id]?.correct
        const state = correct === undefined ? '' : correct ? 'success' : 'failure'
        return <button key={id} aria-current={i === current ? 'step' : undefined}
          title={wrong.has(id) ? '历史错题' : undefined}
          className={'number-cell ' + state + (wrong.has(id) ? ' past-wrong' : '')} onClick={() => jump(i)}>{i + 1}</button>
      })}
    </div>
    <button className="btn secondary compact mt-5 w-full" onClick={reset}>重置进度</button>
  </Modal>
}
