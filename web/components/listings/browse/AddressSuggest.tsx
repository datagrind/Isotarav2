'use client'
// A street-address box that suggests addresses while someone types: a native <input list> with a
// <datalist>, so the browser draws and positions the options. The place to search in comes from
// another field of the same form (a ZIP or `City, ST`) or from a fixed ZIP. Without JavaScript it
// is a plain text input; it never blocks typing or submitting.
import { useEffect, useId, useRef, useState, type InputHTMLAttributes } from 'react'

type Hit = { line: string; city: string; state: string; zip: string }

export type AddressSuggestProps = Pick<
  InputHTMLAttributes<HTMLInputElement>,
  'id' | 'name' | 'defaultValue' | 'placeholder' | 'maxLength' | 'autoComplete' | 'required' | 'aria-invalid' | 'aria-describedby' | 'autoFocus' | 'className'
> & {
  type?: 'text' | 'search'
  /** The `name` of another input of the same form whose value is the place, or a ZIP. */
  placeFrom: { field: string } | { zip: string }
}

const WAIT_MS = 150
const MIN_CHARS = 3

function describe(count: number): string {
  return count === 0 ? 'No suggestions' : count === 1 ? '1 suggestion' : `${count} suggestions`
}

export function AddressSuggest({ type = 'text', placeFrom, ...input }: AddressSuggestProps) {
  const listId = useId()
  const field = useRef<HTMLInputElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const request = useRef<AbortController | undefined>(undefined)
  const [hits, setHits] = useState<Hit[]>([])
  const [status, setStatus] = useState('')

  // Leaving the page cancels what is waiting or in flight.
  useEffect(
    () => () => {
      clearTimeout(timer.current)
      request.current?.abort()
    },
    [],
  )

  const placeNow = (): string => {
    if ('zip' in placeFrom) return placeFrom.zip.trim()
    const other = field.current?.form?.elements.namedItem(placeFrom.field)
    return other instanceof HTMLInputElement || other instanceof HTMLSelectElement ? other.value.trim() : ''
  }

  const clear = () => {
    setHits([])
    setStatus('')
  }

  const ask = async (text: string) => {
    const place = placeNow()
    if (!place) return clear()
    const controller = new AbortController()
    request.current = controller
    const query = new URLSearchParams({ q: text })
    query.set(/^[0-9]{5}$/.test(place) ? 'zip' : 'place', place)
    try {
      const response = await fetch(`/api/addresses?${query}`, { signal: controller.signal })
      if (!response.ok) return clear()
      const body: unknown = await response.json()
      const list = Array.isArray((body as { hits?: unknown })?.hits) ? ((body as { hits: Hit[] }).hits ?? []) : []
      if (controller.signal.aborted) return
      const clean = list.filter((hit) => typeof hit?.line === 'string')
      setHits(clean)
      setStatus(describe(clean.length))
    } catch {
      // A newer keystroke cancelled this one, or the network failed: no options, nothing said.
      if (!controller.signal.aborted) clear()
    }
  }

  const onInput = (text: string) => {
    clearTimeout(timer.current)
    request.current?.abort()
    if (!/^[0-9]/.test(text) || text.trim().length < MIN_CHARS) return clear()
    timer.current = setTimeout(() => void ask(text.trim()), WAIT_MS)
  }

  return (
    <>
      <input
        {...input}
        ref={field}
        type={type}
        list={listId}
        onInput={(event) => onInput(event.currentTarget.value)}
      />
      <datalist id={listId}>
        {hits.map((hit, index) => (
          <option key={`${hit.line}-${index}`} value={hit.line} label={`${hit.city}, ${hit.state}${hit.zip ? ` ${hit.zip}` : ''}`} />
        ))}
      </datalist>
      <span className="ls-sr-only" role="status" aria-live="polite">
        {status}
      </span>
    </>
  )
}
