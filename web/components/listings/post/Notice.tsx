// A one-line outcome after a small POST form: the action redirects back with `?notice=` or
// `?error=` (a short code, never a message), and this turns the code into a sentence.
import { CircleAlert, CircleCheck } from 'lucide-react'

const NOTICES: Record<string, string> = {
  renewed: 'Renewed. Your listing stays up for 60 more days.',
  paused: 'Paused. It is hidden from the public until you resume it.',
  resumed: 'Resumed. Your listing is public again.',
  closed: 'Closed. It is no longer public.',
  published: 'Published. Your rental is public now.',
  unpublished: 'Unpublished. The rental is no longer public.',
}

const ERRORS: Record<string, string> = {
  cap: 'You have 10 active listings, the most an account can have. Pause or close one first.',
  notfound: 'We could not find that. It may belong to another account, or it may already be gone.',
  invalid: 'We could not read that request. Reload the page and try again.',
  home: 'We could not publish that rental because we could not place its address. Check the rental\'s street address, city, state and ZIP code in Isotara.',
  contact: 'We could not add contact details to the listing because your account has no email address.',
  failed: 'We could not do that. Try again in a moment.',
}

export function Notice({ notice, error }: { notice?: string; error?: string }) {
  const text = error ? ERRORS[error] : notice ? NOTICES[notice] : undefined
  if (!text) return null
  const failed = Boolean(error)
  return (
    <div className={failed ? 'ls-status ls-status-error' : 'ls-status'} role={failed ? 'alert' : 'status'}>
      {failed ? <CircleAlert size={20} aria-hidden="true" /> : <CircleCheck size={20} aria-hidden="true" />}
      <p>{text}</p>
    </div>
  )
}
