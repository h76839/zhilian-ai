import { memo, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointer } from 'react'
import { getStroke } from 'perfect-freehand'
import type { Stroke } from '../types/quiz'

export type InkTool = Stroke['tool'] | 'eraser'
type Point = Stroke['points'][number]
type Size = { width: number; height: number }
type Anchor = NonNullable<Stroke['anchor']>
type Layout = Size & { anchors: Anchor[] }

function layout(canvas: SVGSVGElement, blocks: Element[]): Layout {
  const rect = canvas.getBoundingClientRect()
  const anchors: Anchor[] = []
  if (rect.width && rect.height) {
    for (const block of blocks) {
      const r = block.getBoundingClientRect()
      if (r.width && r.height) anchors.push({
        key: block.getAttribute('data-ink-anchor')!,
        x: clamp((r.left - rect.left) / rect.width), y: clamp((r.top - rect.top) / rect.height),
        width: clamp(r.width / rect.width), height: clamp(r.height / rect.height),
      })
    }
  }
  // 字母按钮优先于整个选项，跨多个区域的笔画仍按整张画布缩放。
  anchors.sort((a,b) => a.width*a.height - b.width*b.height)
  return { width: rect.width, height: rect.height, anchors }
}

function anchorFor(points: Point[], bounds: Layout) {
  return bounds.anchors.find(a => {
    const margin = a.key.startsWith('letter-') ? 12 : 3
    const dx = margin / bounds.width, dy = margin / bounds.height
    return points.every(([x,y]) => x >= a.x-dx && x <= a.x+a.width+dx && y >= a.y-dy && y <= a.y+a.height+dy)
  })
}

function project(stroke: Stroke, bounds: Layout): Stroke {
  const from = stroke.anchor
  if (!from) return stroke
  const to = bounds.anchors.find(a => a.key === from.key)
  if (!to) return stroke
  return { ...stroke, points: stroke.points.map(([x,y,p]) => [
    clamp(to.x + (x-from.x)*to.width/from.width),
    clamp(to.y + (y-from.y)*to.height/from.height), p,
  ]) }
}

type Props = {
  label: string
  strokes: Stroke[]
  onChange: (next: Stroke[]) => void
  active: boolean
  penOnly: boolean
  tool: InkTool
  color: string
  size: number
}

function outline(stroke: Stroke, { width, height }: Size, last: boolean) {
  const pen = stroke.tool === 'pen'
  const points = stroke.points.map(([x,y,p]) => [x * width, y * height, p])
  const path = getStroke(points, {
    size: stroke.size, last, thinning: pen ? 0.65 : 0, streamline: 0.35, smoothing: 0.55,
    // 无压感时 Pointer Events 固定返回 0.5，模拟参数也能在重载时复现。
    simulatePressure: pen && stroke.points.every(p => p[2] === 0.5),
  })
  if (path.length < 3) return ''
  const mid = (a: number, b: number) => ((a + b) / 2).toFixed(2)
  const first = path[0], end = path[path.length - 1]
  let d = 'M' + mid(end[0], first[0]) + ' ' + mid(end[1], first[1]) + ' Q'
  for (let i = 0; i < path.length; i++) {
    const [x,y] = path[i], [nx,ny] = path[(i+1) % path.length]
    d += x.toFixed(2) + ' ' + y.toFixed(2) + ' ' + mid(x,nx) + ' ' + mid(y,ny) + ' '
  }
  return d + 'Z'
}

function ink(color: string) {
  return color === '#000000' ? 'var(--pen-black)' : color
}

const InkPath = memo(function InkPath({ stroke, bounds }: { stroke: Stroke; bounds: Layout }) {
  return <path d={outline(project(stroke, bounds), bounds, true)} fill={ink(stroke.color)}
    opacity={stroke.tool === 'highlighter' ? 0.36 : 1}/>
})

const clamp = (value: number) => Math.max(0, Math.min(1, value))

// 计算笔画线段和橡皮轨迹的距离，快速横扫也能擦掉两次采样之间的细线。
function hits(stroke: Stroke, a: Point, b: Point, bounds: Size) {
  const { width: w, height: h } = bounds
  const r = 7 + stroke.size / 2
  const ax = a[0]*w, ay = a[1]*h, bx = b[0]*w, by = b[1]*h
  function near(x: number, y: number, x0: number, y0: number, x1: number, y1: number) {
    const dx = x1-x0, dy = y1-y0
    const t = clamp(((x-x0)*dx + (y-y0)*dy) / (dx*dx + dy*dy || 1))
    return (x-x0-t*dx)**2 + (y-y0-t*dy)**2 <= r*r
  }
  let cx = stroke.points[0][0]*w, cy = stroke.points[0][1]*h
  for (const point of stroke.points) {
    const dx = point[0]*w, dy = point[1]*h
    if (Math.max(cx,dx)+r >= Math.min(ax,bx) && Math.max(ax,bx)+r >= Math.min(cx,dx) &&
        Math.max(cy,dy)+r >= Math.min(ay,by) && Math.max(ay,by)+r >= Math.min(cy,dy)) {
      const cross = (bx-ax)*(dy-cy)-(by-ay)*(dx-cx)
      if (cross) {
        const t = ((cx-ax)*(dy-cy)-(cy-ay)*(dx-cx))/cross
        const u = ((cx-ax)*(by-ay)-(cy-ay)*(bx-ax))/cross
        if (t>=0 && t<=1 && u>=0 && u<=1) return true
      }
      if (near(cx,cy,ax,ay,bx,by) || near(dx,dy,ax,ay,bx,by) ||
          near(ax,ay,cx,cy,dx,dy) || near(bx,by,cx,cy,dx,dy)) return true
    }
    cx = dx
    cy = dy
  }
  return false
}

interface Gesture {
  pointer: number
  stroke: Stroke
  erasing: boolean
  remaining: Stroke[]
  projected?: Map<Stroke, Stroke>
  frame: number
}

export function StylusCanvas({ label, strokes, onChange, active, penOnly, tool, color, size }: Props) {
  const svg = useRef<SVGSVGElement>(null)
  const preview = useRef<SVGPathElement>(null)
  const drawing = useRef<Gesture | null>(null)
  const [bounds, setBounds] = useState<Layout>({ width: 1, height: 1, anchors: [] })
  const [remaining, setRemaining] = useState<Stroke[]>()
  useLayoutEffect(() => {
    const canvas = svg.current!
    const blocks = Array.from(canvas.parentElement!.querySelectorAll('[data-ink-anchor]'))
    const measure = () => setBounds(layout(canvas, blocks))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(canvas)
    blocks.forEach(block => observer.observe(block))
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    if (!active) {
      setRemaining(undefined)
      preview.current?.removeAttribute('d')
    }
    return () => {
      if (drawing.current) cancelAnimationFrame(drawing.current.frame)
      drawing.current = null
    }
  }, [active])

  function sample(g: Gesture, events: PointerEvent[]) {
    const rect = svg.current!.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const points = g.stroke.points
    for (const e of events) {
      const p: Point = [clamp((e.clientX-rect.left)/rect.width), clamp((e.clientY-rect.top)/rect.height),
        e.pointerType === 'mouse' ? 0.5 : clamp(e.pressure || 0.5)]
      const last = points.at(-1)
      if (last && last[0] === p[0] && last[1] === p[1]) continue
      if (g.erasing) {
        const next = g.remaining.filter(s => !hits(g.projected?.get(s) ?? s, last ?? p, p, rect))
        if (next.length < g.remaining.length) {
          g.remaining = next
          setRemaining(next)
        }
      }
      points.push(p)
    }
    if (!g.erasing && !g.frame) {
      g.frame = requestAnimationFrame(() => {
        g.frame = 0
        preview.current?.setAttribute('d', outline(g.stroke, rect, false))
      })
    }
  }

  function down(e: ReactPointer<SVGSVGElement>) {
    if (!active || drawing.current || (penOnly && e.pointerType !== 'pen')) return
    const erasing = tool === 'eraser' || (e.buttons & 32) !== 0 || e.button === 5
    if (e.pointerType === 'mouse' && e.button !== 0 && !erasing) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    const g: Gesture = {
      pointer: e.pointerId, erasing, remaining: strokes, frame: 0,
      stroke: { id: crypto.randomUUID?.() ?? Date.now() + '-' + Math.random(),
        tool: tool === 'highlighter' ? tool : 'pen', color, size, points: [] },
    }
    if (erasing) g.projected = new Map(strokes.map(s => [s, project(s, bounds)]))
    drawing.current = g
    sample(g, [e.nativeEvent])
  }

  function move(e: ReactPointer<SVGSVGElement>) {
    const g = drawing.current
    if (!g || g.pointer !== e.pointerId) return
    // 部分侧键只在移动事件里更新 buttons。仅影响当前这次接触，不改工具栏。
    if (!g.erasing && ((e.buttons & 32) !== 0 || e.button === 5)) {
      cancelAnimationFrame(g.frame)
      preview.current?.removeAttribute('d')
      g.erasing = true
      g.stroke.points = []
      g.projected = new Map(strokes.map(s => [s, project(s, bounds)]))
    }
    const samples = e.nativeEvent.getCoalescedEvents?.()
    sample(g, samples?.length ? samples : [e.nativeEvent])
  }

  function finish(e: ReactPointer<SVGSVGElement>) {
    const g = drawing.current
    if (!g || g.pointer !== e.pointerId) return
    const commit = e.type === 'pointerup'
    if (commit) sample(g, [e.nativeEvent])
    cancelAnimationFrame(g.frame)
    drawing.current = null
    preview.current?.removeAttribute('d')
    setRemaining(undefined)
    if (commit && g.stroke.points.length) {
      if (!g.erasing) {
        const anchor = anchorFor(g.stroke.points, bounds)
        if (anchor) g.stroke.anchor = anchor
        onChange([...strokes, g.stroke])
      } else if (g.remaining !== strokes) onChange(g.remaining)
    }
  }

  return <svg ref={svg} aria-label={label} className="stylus-canvas" data-active={active}
    onPointerDown={down} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish}
    onLostPointerCapture={finish} onContextMenu={e => { if (active) e.preventDefault() }}>
    {(remaining ?? strokes).map(s => <InkPath key={s.id} stroke={s} bounds={bounds}/>)}
    <path ref={preview} fill={ink(color)} opacity={tool === 'highlighter' ? 0.36 : 1}/>
  </svg>
}
