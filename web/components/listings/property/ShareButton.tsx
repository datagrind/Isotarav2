'use client'
// Share control. Uses the native share sheet when the browser has one, otherwise copies the
// share URL and says so with the ported Toast. Without JavaScript the URL is a plain link.
import { useState } from 'react'
import { Link2, Share2 } from 'lucide-react'
import { Toast } from '@/components/ui/Toast'

export function ShareButton({ url, title }: { url: string; title: string }) {
  const [note, setNote] = useState<{ message: string; tone: 'status' | 'error' } | null>(null)

  async function share() {
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ title, url })
        return
      }
      await navigator.clipboard.writeText(url)
      setNote({ message: 'Link copied', tone: 'status' })
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
      setNote({ message: 'Could not copy the link. Copy it from the address shown.', tone: 'error' })
    }
  }

  return (
    <div className="ls-share">
      <button type="button" className="btn" onClick={share}>
        <Share2 />
        Share
      </button>
      <a className="ls-share-url" href={url}>
        <Link2 size={14} aria-hidden="true" />
        {url}
      </a>
      {note && <Toast message={note.message} tone={note.tone} autoDismissMs={4000} onDone={() => setNote(null)} />}
    </div>
  )
}
