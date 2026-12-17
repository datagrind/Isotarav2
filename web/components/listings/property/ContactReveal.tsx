'use client'
// "Show contact": a form posting to the revealContact server action, so it also works without
// JavaScript. The details exist only in the action's response, never in the page's HTML.
import { useActionState } from 'react'
import { Mail, Phone } from 'lucide-react'
import { revealContact, type ContactState } from '@/lib/listings/actions/contact'

const INITIAL: ContactState = { ok: false }

export function ContactReveal({ shortId }: { shortId: string }) {
  const [state, action, pending] = useActionState(revealContact, INITIAL)
  const contact = state.ok && state.shortId === shortId ? state.contact : undefined
  const message = !state.ok && state.shortId === shortId ? state.message : undefined
  if (contact) {
    return (
      <div className="ls-contact stack" aria-live="polite">
        <strong>{contact.name}</strong>
        {contact.phone && (
          <a href={`tel:${contact.phone.replace(/[^\d+]/g, '')}`}>
            <Phone size={15} aria-hidden="true" />
            {contact.phone}
          </a>
        )}
        {contact.email && (
          <a href={`mailto:${contact.email}`}>
            <Mail size={15} aria-hidden="true" />
            {contact.email}
          </a>
        )}
      </div>
    )
  }
  return (
    <form action={action} className="ls-contact-form">
      <input type="hidden" name="short_id" value={shortId} />
      <button type="submit" className="btn primary" disabled={pending}>
        {pending ? 'Loading…' : 'Show contact'}
      </button>
      {message && (
        <p className="error" role="alert">
          {message}
        </p>
      )}
    </form>
  )
}
