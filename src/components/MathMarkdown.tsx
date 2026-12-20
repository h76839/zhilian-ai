import { memo, useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import { db } from '../db/database'
import { Modal } from './Modal'

// 先匹配完整的代码围栏、缩进代码和行内代码，避免替换示例代码中的定界符。
const segments = /^(?: {0,3})(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[`~]*[ \t]*$|(?![\s\S]))|^(?:(?: {4}|\t).*\n?)+|(`+)[\s\S]*?\2|\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)/gm

export function normalizeMath(text: string) {
  return text.replace(segments, (raw, _fence, _ticks, block, inline) => {
    if (block !== undefined) return '\n\n$$\n' + block.trim() + '\n$$\n\n'
    if (inline !== undefined) return '$' + inline.trim() + '$'
    return raw
  })
}

function QuestionImages({ ids }: { ids: number[] }) {
  const images = useLiveQuery(() => db.images.bulkGet(ids), [ids.join(',')])
  const [urls, setUrls] = useState<(string | undefined)[]>([])
  const [zoom, setZoom] = useState<number>()
  useEffect(() => {
    const next = images?.map(image => image && URL.createObjectURL(image.blob)) ?? []
    setUrls(next)
    return () => next.forEach(url => { if (url) URL.revokeObjectURL(url) })
  }, [images])
  return <div className="mt-4 flex flex-wrap gap-3">
    {urls.map((url, i) => url
      ? <button className="cursor-zoom-in" key={i} onClick={() => setZoom(i)} aria-label={`放大配图 ${i + 1}`}>
          <img src={url} alt={`题目配图 ${i + 1}`} className="max-h-60 rounded-xl border border-line"/>
        </button>
      : <span key={i} className="text-sm text-muted">配图 {i + 1} 不可用</span>)}
    {zoom !== undefined && urls[zoom] && <Modal title="配图预览" wide onClose={() => setZoom(undefined)}>
      <img src={urls[zoom]} alt="放大配图" className="mx-auto max-h-[72dvh] object-contain"/>
    </Modal>}
  </div>
}

export const MathMarkdown = memo(function MathMarkdown({ content, imageIds }: {
  content: string; imageIds?: number[]
}) {
  return <div className="markdown">
    <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]}>
      {normalizeMath(content)}
    </ReactMarkdown>
    {!!imageIds?.length && <QuestionImages ids={imageIds}/>}
  </div>
})
