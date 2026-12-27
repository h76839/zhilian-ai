import { useState, type ReactNode } from 'react'
import { Check, Eraser, Grid2X2, Highlighter, NotebookPen, PenLine, Redo2, Square, Trash2, Undo2, X } from 'lucide-react'
import type { Handwriting } from '../services/useHandwriting'
import { StylusCanvas, type InkTool } from './StylusCanvas'
import './pencil.css'

const colors = {
  pen: [['黑', '#000000'], ['红', '#ef4444'], ['蓝', '#3986ff']],
  highlighter: [['黄', '#ffcc00'], ['绿', '#30d585'], ['粉', '#ff70b5']],
}
const tools = [['pen', '钢笔', PenLine], ['highlighter', '荧光笔', Highlighter], ['eraser', '整笔橡皮擦', Eraser]] as const

export function useBrush() {
  const [tool, setTool] = useState<InkTool>('pen')
  const [pen, setPen] = useState(0)
  const [marker, setMarker] = useState(0)
  const [width, setWidth] = useState(1)
  const highlight = tool === 'highlighter'
  const palette = highlight ? colors.highlighter : colors.pen
  const selected = highlight ? marker : pen
  const color = palette[selected][1]
  const size = highlight ? 19 : [2, 3.8, 6.5][width]
  return { tool, setTool, palette, selected, setColor: highlight ? setMarker : setPen, color, size, width, setWidth }
}

type Props = { ink: Handwriting; brush: ReturnType<typeof useBrush> }

export function PencilSwitches({ ink }: Pick<Props, 'ink'>) {
  return <div className="pencil-switches" data-pencil="">
    <button title="原位批注" aria-label="原位批注" aria-pressed={ink.overlay}
      onClick={() => ink.setOverlay(!ink.overlay)}><PenLine size={18}/><span>批注</span></button>
    <button title="草稿纸" aria-label="草稿纸" aria-pressed={ink.scratch}
      onClick={() => ink.setScratch(!ink.scratch)}><NotebookPen size={18}/><span>草稿纸</span></button>
  </div>
}

function Toolbar({ ink, brush, pad = false }: Props & { pad?: boolean }) {
  const layer = pad ? ink.paper : ink.notes
  const name = pad ? '草稿' : '批注'
  return <div className="ink-tools" data-pencil="" role="group" aria-label={name + '工具栏'}>
    <div className="ink-row">
      {tools.map(([key,label,Icon]) =>
        <button key={key} title={label} aria-label={label} aria-pressed={brush.tool === key}
          onClick={() => brush.setTool(key)}><Icon size={18}/></button>)}
    </div>
    <div className="ink-row">
      <button aria-label="撤销" title="撤销" disabled={!layer.undo} onClick={() => layer.change('undo')}><Undo2 size={17}/></button>
      <button aria-label="重做" title="重做" disabled={!layer.redo} onClick={() => layer.change('redo')}><Redo2 size={17}/></button>
      <button aria-label={'清空' + name} title={'清空' + name + '（可撤销）'} disabled={!layer.strokes.length}
        onClick={() => layer.change([])}><Trash2 size={17}/></button>
    </div>
    {brush.tool !== 'eraser' && <div className="ink-row">
      {brush.palette.map(([label,color], i) =>
        <button key={color} aria-label={label + '色'} title={label + '色'} aria-pressed={brush.selected === i}
          onClick={() => brush.setColor(i)}>
          <i className="ink-color" style={{ background: color === '#000000' ? 'var(--pen-black)' : color }}/>
        </button>)}
    </div>}
    {brush.tool === 'pen' && <div className="ink-row">
      {['细','中','粗'].map((label,i) =>
        <button key={label} aria-label={label + '笔宽'} title={label + '笔宽'} aria-pressed={i === brush.width}
          onClick={() => brush.setWidth(i)}>
          <i className="rounded-full bg-current" style={{ width: 4+i*3, height: 4+i*3 }}/>
        </button>)}
    </div>}
    <button className="pen-only" aria-label="仅笔写防误触" aria-pressed={ink.penOnly} title="开启后只接受触控笔，关闭可用手指或鼠标"
      onClick={() => ink.setPenOnly(!ink.penOnly)}>{ink.penOnly && <Check size={14}/>}仅笔写</button>
    {!pad && <button className="ink-done" aria-label="完成批注" onClick={() => ink.setOverlay(false)}>完成</button>}
  </div>
}

export function AnnotationTools(props: Props) {
  return props.ink.overlay && <div className="ink-sticky"><Toolbar {...props}/></div>
}

export function AnnotatedQuestion({ ink, brush, children }: Props & { children: ReactNode }) {
  return <div className="relative">
    <div inert={ink.overlay} className="flow-root">{children}</div>
    {(ink.overlay || ink.notes.strokes.length > 0) &&
      <StylusCanvas label="原位批注画布" strokes={ink.notes.strokes} onChange={ink.notes.change}
        active={ink.ready && ink.overlay} penOnly={ink.penOnly} tool={brush.tool} size={brush.size} color={brush.color}/>}
  </div>
}

export function Scratchpad({ ink, brush }: Props) {
  if (!ink.scratch) return null
  return <aside className="scratchpad" data-pencil="" aria-label="草稿纸">
    <div className="paper-heading flex items-center gap-2 px-3 text-sm">
      <strong className="mr-auto">草稿纸</strong>
      <button className="flex min-h-9 items-center gap-1 text-xs text-brand" aria-pressed={ink.grid}
        onClick={() => ink.setGrid(!ink.grid)} title="切换方格纸与空白纸">
        {ink.grid ? <Grid2X2 size={15}/> : <Square size={15}/>}{ink.grid ? '方格纸' : '空白纸'}
      </button>
      <button aria-label="关闭草稿纸" className="grid size-9 place-items-center text-muted" onClick={() => ink.setScratch(false)}><X size={18}/></button>
    </div>
    <Toolbar ink={ink} brush={brush} pad/>
    <div className={'paper-area' + (ink.grid ? ' squared' : '')}>
      <StylusCanvas key={String(ink.temporary)} label="草稿画布" strokes={ink.paper.strokes} onChange={ink.paper.change}
        active={ink.ready} penOnly={ink.penOnly} tool={brush.tool} size={brush.size} color={brush.color}/>
    </div>
    <label className="flex min-h-10 cursor-pointer flex-wrap items-center gap-2 px-3 py-1 text-xs text-muted">
      <input type="checkbox" className="size-4 accent-brand" checked={ink.temporary} onChange={e => ink.setTemporary(e.target.checked)}/>
      切题时自动清空草稿
      <span className="ml-auto text-brand">{ink.temporary ? '临时纸，不覆盖原稿' : '按题保留'}</span>
    </label>
  </aside>
}
