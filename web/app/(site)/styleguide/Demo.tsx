'use client'
// The only interactive parts of the style guide: a button that opens the Modal, and buttons
// that show the Toast. Everything else on the page is server-rendered.
import { useState } from 'react'
import { Check, Plus } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { Toast } from '@/components/ui/Toast'

export function ModalDemo() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="btn" onClick={() => setOpen(true)}>
        <Plus />
        Open a modal
      </button>
      {open && (
        <Modal title="Modal title" onClose={() => setOpen(false)}>
          <div className="stack">
            <p className="muted">The native dialog: Escape and the Close button dismiss it, focus returns here.</p>
            <label className="field">
              Your email
              <input type="email" autoComplete="email" />
            </label>
            <div className="actions">
              <button type="button" className="btn primary" onClick={() => setOpen(false)}>
                <Check />
                Done
              </button>
              <button type="button" className="btn" onClick={() => setOpen(false)}>
                Cancel
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}

export function ToastDemo() {
  const [toast, setToast] = useState<{ message: string; tone: 'status' | 'error' } | null>(null)
  return (
    <>
      <button type="button" className="btn" onClick={() => setToast({ message: 'Link copied', tone: 'status' })}>
        Show a confirmation
      </button>
      <button
        type="button"
        className="btn danger"
        onClick={() => setToast({ message: 'Could not save. Try again.', tone: 'error' })}
      >
        Show an error
      </button>
      {toast && (
        <Toast message={toast.message} tone={toast.tone} autoDismissMs={5000} onDone={() => setToast(null)} />
      )}
    </>
  )
}
