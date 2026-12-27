import { useLayoutEffect, useReducer, useRef, useState } from 'react'
import { db } from '../db/database'
import type { Stroke } from '../types/quiz'

type Layer = 'overlayStrokes' | 'scratchpadStrokes' | 'temporary'
interface History {
  past: Stroke[][]
  current: Stroke[]
  future: Stroke[][]
}
function history(current: Stroke[] = []): History {
  return { current, past: [], future: [] }
}

function openNotebook(questionId: number, refresh: () => void) {
  const layers = { overlayStrokes: history(), scratchpadStrokes: history(), temporary: history() }
  let timer = 0
  let dirty = new Set<Exclude<Layer,'temporary'>>()
  let closed = false
  let revision = 0
  const notebook = { questionId, ready: false, error: '', layers, change, flush, close }

  db.annotations.where('questionId').equals(questionId).first().then(row => {
    if (closed) return
    layers.overlayStrokes = history(row?.overlayStrokes)
    layers.scratchpadStrokes = history(row?.scratchpadStrokes)
    notebook.ready = true
    refresh()
  }).catch(() => {
    if (!closed) {
      notebook.error = '笔迹读取失败，请重新进入练习。'
      refresh()
    }
  })

  function change(layer: Layer, action: Stroke[] | 'undo' | 'redo') {
    if (closed || !notebook.ready) return
    const h = layers[layer]
    if (action === 'undo') {
      if (!h.past.length) return
      h.future.push(h.current)
      h.current = h.past.pop()!
    } else if (action === 'redo') {
      if (!h.future.length) return
      h.past.push(h.current)
      h.current = h.future.pop()!
    } else {
      h.past.push(h.current)
      if (h.past.length > 50) h.past.shift()
      h.current = action
      h.future = []
    }
    if (layer !== 'temporary') {
      dirty.add(layer)
      clearTimeout(timer)
      timer = window.setTimeout(flush, 220)
    }
    refresh()
  }

  function flush() {
    clearTimeout(timer)
    if (!dirty.size) return
    const fields = dirty
    dirty = new Set()
    const version = ++revision
    const patch = Object.fromEntries([...fields].map(k => [k, layers[k].current]))
    // 在切题前启动事务，始终使用创建本页时的题目 ID。只改写有变化的图层。
    void db.transaction('rw', db.annotations, db.questions, async () => {
      if (!await db.questions.where('id').equals(questionId).count()) return
      const old = await db.annotations.where('questionId').equals(questionId).first()
      const row = { questionId, overlayStrokes: [], scratchpadStrokes: [], ...old, ...patch, updatedAt: Date.now() }
      if (row.overlayStrokes.length || row.scratchpadStrokes.length) await db.annotations.put(row)
      else if (old?.id) await db.annotations.delete(old.id)
    }).then(() => {
      if (!closed && version === revision && notebook.error && !dirty.size) {
        notebook.error = ''
        refresh()
      }
    }).catch(() => {
      for (const key of fields) dirty.add(key)
      notebook.error = '笔迹未保存，请检查设备存储空间。'
      if (!closed) refresh()
    })
  }

  function close() {
    closed = true
    flush()
  }
  return notebook
}

export function useHandwriting(id?: number) {
  const [overlay, setOverlay] = useState(false)
  const [scratch, setScratch] = useState(false)
  const [grid, setGrid] = useState(true)
  const [temporary, setTemporary] = useState(false)
  const [penOnly, setPenOnly] = useState(() => navigator.maxTouchPoints > 0)
  const [, refresh] = useReducer(x => x+1, 0)
  const ref = useRef<ReturnType<typeof openNotebook> | null>(null)

  useLayoutEffect(() => {
    if (!id) return
    const book = openNotebook(id, refresh)
    ref.current = book
    const onVisibility = () => { if (document.hidden) book.flush() }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', book.flush)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', book.flush)
      book.close()
      ref.current = null
    }
  }, [id])

  const book = ref.current?.questionId === id ? ref.current : null
  function layer(key: Layer) {
    const h = book?.layers[key]
    return {
      strokes: h?.current ?? [], undo: !!h?.past.length, redo: !!h?.future.length,
      change: (action: Stroke[] | 'undo' | 'redo') => book?.change(key, action),
    }
  }
  return {
    overlay, setOverlay, scratch, setScratch, grid, setGrid, temporary, setTemporary,
    penOnly, setPenOnly, ready: !!book?.ready, error: book?.error, retry: book?.flush,
    notes: layer('overlayStrokes'), paper: layer(temporary ? 'temporary' : 'scratchpadStrokes'),
  }
}
export type Handwriting = ReturnType<typeof useHandwriting>
