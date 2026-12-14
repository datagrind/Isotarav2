import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import {
  ArrowLeft,
  CheckCheck,
  ChevronRight,
  CircleCheck,
  CircleDashed,
  Clock3,
  MessageCircle,
  Plus,
  Search,
  Send,
} from 'lucide-react'
import { Avatar, Empty, Header, Modal } from './ui.tsx'
import type { Data, Message, Page, Ticket, TicketStatus, Unit, ViewProps } from './model.ts'
import './service.css'

const statuses: TicketStatus[] = ['Open', 'In progress', 'Completed']
const statusIcons = { Open: CircleDashed, 'In progress': Clock3, Completed: CircleCheck }
const day = (date: string) =>
  new Date(date).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'America/Los_Angeles',
  })
const time = (date: string) =>
  new Date(date).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'America/Los_Angeles',
  })
const address = (data: Data, record: Ticket | Unit) =>
  [
    data.properties.find((p) => p.id === record.propertyId)?.name,
    'unitId' in record
      ? data.units.find((u) => u.id === record.unitId)?.name || 'Entire property'
      : record.name,
  ].join(' · ')

function Priority({ priority }: { priority: Ticket['priority'] }) {
  return (
    <span className={'svc-priority ' + priority}>
      <i />
      {priority}
    </span>
  )
}

function NewRequest({ data, act, focus, close }: ViewProps & { close: () => void }) {
  const tenant = data.user.role === 'tenant'
  const initial = data.units.find((u) => u.id === focus) || (tenant ? data.units[0] : undefined)
  const [property, setProperty] = useState(initial?.propertyId || data.properties[0]?.id || '')
  const [unit, setUnit] = useState(initial?.id || '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const title = String(form.get('title')).trim()
    const description = String(form.get('description')).trim()
    if (!title || !description) return setError('Enter a title and description.')
    setBusy(true)
    try {
      await act(
        {
          type: 'ticket',
          propertyId: property,
          unitId: unit,
          title,
          description,
          priority: form.get('priority') as Ticket['priority'],
        },
        'Maintenance request created',
      )
      close()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title="New maintenance request" onClose={close}>
      {!property || (tenant && !unit) ? (
        <Empty
          title="No location available"
          detail={tenant ? 'Link your lease to send a request.' : 'Add a property to create a request.'}
        />
      ) : (
        <form className="stack" onSubmit={submit}>
          {tenant ? (
            <label className="field">
              Location
              <select
                value={unit}
                onChange={(e) => {
                  setUnit(e.target.value)
                  setProperty(data.units.find((u) => u.id === e.target.value)!.propertyId)
                }}
              >
                {data.units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {address(data, u)}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <div className="fields">
              <label className="field">
                Property
                <select
                  value={property}
                  onChange={(e) => {
                    setProperty(e.target.value)
                    setUnit('')
                  }}
                >
                  {data.properties.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Unit
                <select value={unit} onChange={(e) => setUnit(e.target.value)}>
                  <option value="">Entire property</option>
                  {data.units
                    .filter((u) => u.propertyId === property)
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                </select>
              </label>
            </div>
          )}
          <label className="field">
            Title
            <input name="title" placeholder="e.g. Leaking kitchen faucet" required maxLength={160} />
          </label>
          <label className="field">
            Priority
            <select name="priority">
              <option>Normal</option>
              <option>High</option>
              <option>Urgent</option>
            </select>
          </label>
          <label className="field">
            Description
            <textarea
              name="description"
              rows={4}
              required
              placeholder="Describe the issue and where it’s happening"
              maxLength={2000}
            />
          </label>
          {error && (
            <div role="alert" className="error">
              {error}
            </div>
          )}
          <button disabled={busy} className="btn primary">
            {busy ? 'Creating…' : 'Create request'}
          </button>
        </form>
      )}
    </Modal>
  )
}

function RequestThread({ data, act, ticket, close }: ViewProps & { ticket: Ticket; close: () => void }) {
  const [status, setStatus] = useState<TicketStatus>()
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const posts = useRef<HTMLDivElement>(null)
  const previousCount = useRef(ticket.updates.length)
  useEffect(() => {
    if (posts.current && ticket.updates.length > previousCount.current) {
      posts.current.scrollTop = posts.current.scrollHeight
    }
    previousCount.current = ticket.updates.length
  }, [ticket.updates.length])
  const changed = status && status !== ticket.status
  async function post(event: FormEvent) {
    event.preventDefault()
    if (!changed && !text.trim()) return
    setBusy(true)
    setError('')
    try {
      await act(
        { type: 'updateTicket', ticketId: ticket.id, text: text.trim(), status: status || ticket.status },
        'Request updated',
      )
      setText('')
      setStatus(undefined)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title="Request details" onClose={close}>
      <div className="svc-detail stack">
        <div>
          <h3>{ticket.title}</h3>
          <small>{address(data, ticket)}</small>
        </div>
        <div className="actions">
          <span className="pill">{ticket.status}</span>
          <Priority priority={ticket.priority} />
          {ticket.ownerOnly && <span className="pill">Owner only</span>}
        </div>
        <div className="svc-posts" ref={posts}>
          {[{ author: ticket.author, date: ticket.created, text: ticket.description }, ...ticket.updates].map(
            (u, i) => (
              <article key={i}>
                <strong>{u.author}</strong>{' '}
                <small>
                  {day(u.date)} · {time(u.date)}
                </small>
                <p>{u.text}</p>
              </article>
            ),
          )}
        </div>
        <form onSubmit={post} className="stack">
          {data.user.role === 'owner' && (
            <label className="field">
              Status
              <select
                value={status || ticket.status}
                onChange={(e) => setStatus(e.target.value as TicketStatus)}
              >
                {statuses.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
          )}
          <label className="field">
            Comment
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={2}
              maxLength={2000}
              placeholder="Write an update…"
            />
          </label>
          {error && (
            <div role="alert" className="error">
              {error}
            </div>
          )}
          <button className="btn primary" disabled={busy || (!changed && !text.trim())}>
            {changed ? 'Save update' : 'Post comment'}
          </button>
        </form>
      </div>
    </Modal>
  )
}

function Maintenance(props: ViewProps) {
  const { data, focus, go } = props
  const [selected, setSelected] = useState(data.units.some((u) => u.id === focus) ? 'new' : focus)
  const [filter, setFilter] = useState('All')
  const [query, setQuery] = useState('')
  const [property, setProperty] = useState('')
  const ticket = data.tickets.find((t) => t.id === selected)
  const matches = data.tickets.filter(
    (t) =>
      (!property || t.propertyId === property) &&
      [t.title, t.description, address(data, t), t.author, t.priority]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  )
  const subset = (s: string) => matches.filter((t) => s === 'All' || t.status === s)
  const visible = subset(filter).sort((a, b) => b.created.localeCompare(a.created))
  const close = () => setSelected('')
  return (
    <>
      <Header title="Maintenance" subtitle="Track repair requests and share updates.">
        <button
          className="btn primary"
          onClick={() =>
            data.user.role === 'owner' && !data.properties.length
              ? go('Properties', 'new')
              : setSelected('new')
          }
        >
          <Plus size={17} />
          {data.user.role === 'owner' && !data.properties.length ? 'Add property' : 'New request'}
        </button>
      </Header>
      <section className="card svc-requests">
        <div className="svc-controls">
          <label className="svc-search">
            <Search size={17} />
            <input
              type="search"
              aria-label="Search requests"
              placeholder="Search requests"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          {data.properties.length > 1 && (
            <select
              aria-label="Filter by property"
              value={property}
              onChange={(e) => setProperty(e.target.value)}
            >
              <option value="">All properties</option>
              {data.properties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
        </div>
        <nav className="svc-tabs" aria-label="Request status">
          {['All', ...statuses].map((s) => (
            <button key={s} aria-pressed={filter === s} onClick={() => setFilter(s)}>
              {s} <span>{subset(s).length}</span>
            </button>
          ))}
        </nav>
        {!visible.length && (
          <Empty
            title={data.tickets.length ? 'No matching requests' : 'No maintenance requests yet'}
            detail={
              data.tickets.length
                ? 'Try a different filter or search.'
                : 'Create a request to start tracking repairs.'
            }
          />
        )}
        {visible.map((t) => {
          const Icon = statusIcons[t.status]
          return (
            <button key={t.id} className="svc-row" onClick={() => setSelected(t.id)}>
              <span className={'svc-icon svc-s' + statuses.indexOf(t.status)}>
                <Icon size={20} />
              </span>
              <span className="svc-summary">
                <strong>{t.title}</strong>
                <small>{address(data, t)}</small>
              </span>
              <Priority priority={t.priority} />
              <span
                className={
                  'pill ' + (t.status === 'Completed' ? 'green' : t.status === 'In progress' ? 'amber' : '')
                }
              >
                {t.status}
              </span>
              <small>{day(t.created)}</small>
              <span className="svc-count">
                <MessageCircle size={15} />
                {t.updates.length}
              </span>
              <ChevronRight className="svc-next" size={17} />
            </button>
          )
        })}
      </section>
      {selected === 'new' && <NewRequest {...props} close={close} />}
      {ticket && <RequestThread key={ticket.id} {...props} ticket={ticket} close={close} />}
    </>
  )
}

type Conversation = { unit: Unit; name: string; messages: Message[]; unread: number; last?: Message }

function Messages({ data, act, focus }: ViewProps) {
  const { role } = data.user
  const threads: Conversation[] = data.units
    .filter((u) => u.tenant)
    .map((unit) => {
      const messages = data.messages
        .filter((m) => m.unitId === unit.id)
        .sort((a, b) => a.created.localeCompare(b.created))
      const name =
        role === 'owner' ? unit.tenant : messages.find((m) => m.role === 'owner')?.author || 'Property owner'
      return {
        unit,
        name,
        messages,
        last: messages[messages.length - 1],
        unread: messages.filter((m) => m.role !== role && !m.read).length,
      }
    })
    .sort((a, b) => (b.last?.created || '').localeCompare(a.last?.created || ''))
  const [selected, setSelected] = useState(focus || threads[0]?.unit.id)
  const [open, setOpen] = useState(!!focus)
  const [query, setQuery] = useState('')
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const log = useRef<HTMLDivElement>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const current = threads.find((t) => t.unit.id === selected) || threads[0]
  const unitId = current?.unit.id
  const [compact] = useState(() => matchMedia('(max-width: 740px)'))
  const [mobile, setMobile] = useState(compact.matches)
  const [visible, setVisible] = useState(!document.hidden)
  const single = threads.length === 1
  const reading = visible && (single || open || !mobile)
  const pending = useRef('')
  const unread = current?.messages
    .filter((m) => m.role !== role && !m.read)
    .map((m) => m.id)
    .join(',')
  useEffect(() => {
    const resize = () => setMobile(compact.matches)
    const visibility = () => setVisible(!document.hidden)
    compact.addEventListener('change', resize)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      compact.removeEventListener('change', resize)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [])
  useEffect(() => {
    if (!reading || !unitId || !unread || pending.current === unread) return
    pending.current = unread
    act({ type: 'read', unitId }).catch((e) => {
      setError(e.message)
      pending.current = ''
    })
  }, [reading, unitId, unread])
  useEffect(() => {
    if (reading && log.current) log.current.scrollTop = log.current.scrollHeight
  }, [unitId, current?.last?.id, reading])
  const draft = drafts[unitId] || ''
  async function send(event: FormEvent) {
    event.preventDefault()
    if (sending || !draft.trim()) return
    setSending(true)
    setError('')
    try {
      await act({ type: 'message', unitId, text: draft.trim() })
      setDrafts((old) => ({ ...old, [unitId]: '' }))
      composer.current?.focus()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSending(false)
    }
  }
  const results = threads.filter((t) =>
    [t.name, address(data, t.unit)].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  )
  return (
    <>
      <Header
        title="Messages"
        subtitle={role === 'owner' ? 'Conversations with your tenants.' : 'Chat with your property owner.'}
      />
      {!current ? (
        <div className="card">
          <Empty title="No conversations yet" detail="Conversations appear here once a lease is added." />
        </div>
      ) : (
        <section className={'card svc-inbox' + (single ? ' svc-single' : '') + (open ? ' svc-open' : '')}>
          {!single && (
            <aside className="svc-list">
              <label className="svc-search">
                <Search size={16} />
                <input
                  type="search"
                  aria-label="Search conversations"
                  placeholder="Search conversations"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              {!results.length && <Empty title="No matches" />}
              {results.map((t) => (
                <button
                  key={t.unit.id}
                  className="svc-contact"
                  aria-pressed={t === current}
                  onClick={() => {
                    setSelected(t.unit.id)
                    setOpen(true)
                    setError('')
                  }}
                >
                  <Avatar name={t.name} />
                  <span className="svc-summary">
                    <strong>{t.name}</strong>
                    <small>{address(data, t.unit)}</small>
                    <span>
                      {t.last ? (role === t.last.role ? 'You: ' : '') + t.last.text : 'Start a conversation'}
                    </span>
                  </span>
                  {t.unread > 0 && <b aria-label={t.unread + ' unread messages'}>{t.unread}</b>}
                </button>
              ))}
            </aside>
          )}
          <div className="svc-chat">
            <div className="svc-party">
              {!single && mobile && (
                <button className="icon-btn" aria-label="All conversations" onClick={() => setOpen(false)}>
                  <ArrowLeft size={18} />
                </button>
              )}
              <Avatar name={current.name} />
              <span className="svc-summary">
                <strong>{current.name}</strong>
                <small>{address(data, current.unit)}</small>
              </span>
            </div>
            <div ref={log} className="svc-log" role="log" aria-label="Conversation">
              {!current.messages.length && (
                <Empty title="Start the conversation" detail={'Send a message to ' + current.name + '.'} />
              )}
              {current.messages.map((m, i) => (
                <div key={m.id}>
                  {(!i || day(m.created) !== day(current.messages[i - 1].created)) && (
                    <div className="svc-day">{day(m.created)}</div>
                  )}
                  <div className={'svc-msg' + (m.role === role ? ' svc-me' : '')}>
                    <p>{m.text}</p>
                    <small>
                      {time(m.created)}
                      {m.role === role && m.read && <CheckCheck aria-label="Read" size={15} />}
                    </small>
                  </div>
                </div>
              ))}
            </div>
            <form className="svc-compose" onSubmit={send}>
              {role === 'owner' && !current.unit.linked && (
                <small>This tenant can see your messages once they link their account.</small>
              )}
              {error && (
                <div className="error" role="alert">
                  {error}
                </div>
              )}
              <div className="actions">
                <textarea
                  ref={composer}
                  aria-label="Message"
                  rows={2}
                  placeholder="Write a message…"
                  maxLength={2000}
                  readOnly={sending}
                  value={draft}
                  onChange={(e) => setDrafts({ ...drafts, [unitId]: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      e.currentTarget.form?.requestSubmit()
                    }
                  }}
                />
                <button className="btn primary" disabled={!draft.trim() || sending} aria-label="Send message">
                  <Send size={18} />
                </button>
              </div>
            </form>
          </div>
        </section>
      )}
    </>
  )
}

export default function Service(props: ViewProps & { page: Page }) {
  return props.page === 'Maintenance' ? <Maintenance {...props} /> : <Messages {...props} />
}
