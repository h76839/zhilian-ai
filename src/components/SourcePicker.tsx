import { useEffect, useRef, useState } from 'react'
import { CloudUpload, FileSpreadsheet, FileText, ImagePlus } from 'lucide-react'
import { columns, type Column, type Sheet } from '../services/fileExtractors'

const allowed = '.xlsx,.xls,.csv,.txt,.md,.markdown,.docx,.pdf,.png,.jpg,.jpeg,.webp,.gif,.bmp'
export const isImage = (file: File) => /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name) || /^image\/(png|jpeg|webp|gif|bmp)$/.test(file.type)

export function SourcePicker({ select, sheet, change, empty, images }: {
  select: (list: File[]) => void; sheet?: Sheet; change: (sheet: Sheet) => void; empty: boolean; images: boolean
}) {
  const [drag, setDrag] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      const list = Array.from(e.clipboardData?.files ?? []).filter(isImage)
      if (list.length) { e.preventDefault(); select(list) }
    }
    document.addEventListener('paste', paste)
    return () => document.removeEventListener('paste', paste)
  }, [select])

  return <>
    <input hidden ref={picker} aria-label="选择导入文件" type="file" multiple accept={allowed}
      onChange={e => { select(Array.from(e.target.files ?? [])); e.target.value = '' }}/>
    <button className={'dropzone ' + (drag ? 'drag' : '')} onClick={() => picker.current?.click()}
      onDragOver={e => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)}
      onDrop={e => { e.preventDefault(); setDrag(false); select(Array.from(e.dataTransfer.files)) }}>
      <span className="drop-icon"><CloudUpload size={32}/></span>
      <strong>{images ? '继续添加图片' : '选择文件或拖拽到此处'}</strong>
      <span className="text-sm text-muted">支持 Word、PDF、Excel、TXT、Markdown、CSV 和图片</span>
      <span className="flex flex-wrap items-center justify-center gap-1 text-[13px] text-muted">也可以按 <kbd>Ctrl</kbd> + <kbd>V</kbd> 粘贴截图</span>
    </button>
    {empty && <div className="mt-5 grid gap-3 lg:grid-cols-3">
      <div className="channel"><FileSpreadsheet/><div><b>Excel / CSV</b><p>首表映射 · 本地解析</p></div></div>
      <div className="channel"><FileText/><div><b>DOCX / TXT / MD</b><p>提取纯文本 · AI 拆题</p></div></div>
      <div className="channel"><ImagePlus/><div><b>PDF / 批量图片</b><p>文本提取或视觉识图</p></div></div>
    </div>}
    {sheet && <div className="mt-5">
      <h3 className="mb-1 text-base">确认列映射</h3>
      <p className="mb-3 text-sm text-muted">首个工作表共 {sheet.rows.length} 行数据，按表头匹配，可手动调整。</p>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        {(Object.keys(columns) as Column[]).map(key => <label key={key}>{columns[key]}
          <select aria-label={columns[key]} value={sheet.mapping[key]} onChange={e => change({
            ...sheet, mapping: { ...sheet.mapping, [key]: Number(e.target.value) },
          })}>
            <option value={-1}>未映射</option>
            {sheet.headers.map((h, i) => <option key={i} value={i}>{i + 1} · {h || '无表头'}</option>)}
          </select>
        </label>)}
      </div>
    </div>}
  </>
}
