import { useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'

export function Modal({ title, onClose, children, wide = false }: {
  title: string; onClose: () => void; children: ReactNode; wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])

  return <dialog ref={ref} className={'modal' + (wide ? ' wide' : '')} aria-label={title}
    onCancel={e => { e.preventDefault(); onClose() }} onClick={e => { if (e.target === e.currentTarget) onClose() }}>
    <div className="p-5 sm:p-7">
      <div className="mb-5 flex items-center justify-between gap-2">
        <h2>{title}</h2>
        <button className="icon-btn" aria-label="关闭" onClick={onClose}><X size={20}/></button>
      </div>
      {children}
    </div>
  </dialog>
}
