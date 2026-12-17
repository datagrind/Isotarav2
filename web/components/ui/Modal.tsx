'use client'
// Ported from src/ui.tsx: native <dialog>, showModal(), portal to document.body.
// The portal target only exists in the browser, so the dialog is rendered after mount; the
// server render and the first client render are both empty, which keeps hydration clean.
import { useEffect, useId, useRef, useSyncExternalStore, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'

const subscribe = () => () => {}

export function Modal({
  title,
  onClose,
  children,
  wide,
}: {
  title: string
  onClose: () => void
  children: ReactNode
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const label = useId()
  const mounted = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  )
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.showModal()
    return () => el.close()
  }, [mounted])
  if (!mounted) return null
  return createPortal(
    <dialog
      ref={ref}
      aria-labelledby={label}
      className={'modal' + (wide ? ' wide' : '')}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="modal-inner">
        <div className="modal-heading">
          <h2 id={label}>{title}</h2>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>,
    document.body,
  )
}
