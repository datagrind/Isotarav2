// Ported from src/ui.tsx (today, money, Header, Empty, Avatar), unchanged.
// A server-component module: no hooks, no client-only imports. Modal lives in ./Modal.tsx.
import type { ReactNode } from 'react'
import { Inbox } from 'lucide-react'

export const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date())
export const money = (cents: number, decimal = false) =>
  (cents / 100).toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: decimal || cents % 100 ? 2 : 0,
  })

export function Header({
  title,
  subtitle,
  children,
}: {
  title: string
  subtitle?: string
  children?: ReactNode
}) {
  return (
    <div className="page-heading">
      <div>
        <h1>{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
      </div>
      <div className="actions">{children}</div>
    </div>
  )
}
export function Empty({ title, detail }: { title: string; detail?: string }) {
  return (
    <div className="empty">
      <Inbox size={26} />
      <h3>{title}</h3>
      {detail && <p>{detail}</p>}
    </div>
  )
}
export function Avatar({ name }: { name: string }) {
  const letters = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((n) => n[0])
    .join('')
    .toUpperCase()
  return (
    <span
      className="avatar"
      aria-hidden="true"
      style={{ background: ['#e6e8fa', '#fae8d3', '#e7edce', '#d8ece7', '#f8dfda'][name.charCodeAt(0) % 5] }}
    >
      {letters}
    </span>
  )
}
