'use client'
// The toast from src/main.tsx: role="alert" for errors, role="status" for confirmations,
// a dismiss button, the .toast classes and motion from shell.css and motion.css.
import { useEffect, useState } from 'react'
import { X } from 'lucide-react'

export function Toast({
  message,
  tone = 'status',
  onDone,
  autoDismissMs,
}: {
  message: string
  /** `status` is a polite confirmation; `error` is announced at once. */
  tone?: 'status' | 'error'
  /** Called when the toast is dismissed, by the button or by the timer. */
  onDone?: () => void
  /** Dismiss itself after this many milliseconds. Off by default. */
  autoDismissMs?: number
}) {
  const [dismissed, setDismissed] = useState<string | null>(null)
  const dismiss = () => {
    setDismissed(message)
    onDone?.()
  }
  useEffect(() => {
    if (!autoDismissMs) return
    const timer = setTimeout(() => {
      setDismissed(message)
      onDone?.()
    }, autoDismissMs)
    return () => clearTimeout(timer)
  }, [autoDismissMs, onDone, message])
  if (!message || dismissed === message) return null
  return (
    <div className="toast" role={tone === 'error' ? 'alert' : 'status'} key={message}>
      {message}
      <button type="button" aria-label="Dismiss" onClick={dismiss}>
        <X size={16} />
      </button>
    </div>
  )
}
