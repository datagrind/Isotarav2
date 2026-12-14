import { useState, type ReactNode } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  BadgeDollarSign,
  Building2,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  FileClock,
  FileText,
  House,
  MessagesSquare,
  Plus,
  ReceiptText,
  Wrench,
  type LucideIcon,
} from 'lucide-react'
import type { Data, Page, ViewProps } from './model.ts'
import { today, money, Empty, Modal } from './ui.tsx'
import { journal, totals } from './ledger.ts'
import Neighborhood from './Neighborhood.tsx'
import './overview.css'

type Notice = { title: string; detail: string; icon: LucideIcon; target: Page; focus?: string; color: string }
function monthOf(offset: number) {
  const d = new Date(today().slice(0, 7) + '-01')
  d.setUTCMonth(d.getUTCMonth() + offset)
  return d.toISOString().slice(0, 7)
}
const localDate = (day: string, opts: Intl.DateTimeFormatOptions) =>
  new Date(day).toLocaleDateString('en-US', { ...opts, timeZone: 'UTC' })
const pct = (a: number, b: number) => (b ? Math.round((100 * a) / b) : 0)
function summary(data: Data) {
  const month = monthOf(0)
  const leased = data.units.filter(
    (u) => u.start && u.start.slice(0, 7) <= month && u.end.slice(0, 7) >= month,
  )
  const outstanding = leased.map((u) => {
    const paid = data.payments
      .filter((p) => p.unitId === u.id && !p.voidReason && p.month === month)
      .reduce((sum, p) => sum + p.amount, 0)
    return { ...u, paid }
  })
  const paid = outstanding.reduce((sum, u) => sum + u.paid, 0)
  const expected = leased.reduce((sum, u) => sum + u.rent, 0)
  return { paid, expected, pending: outstanding.filter((u) => u.paid < u.rent) }
}

export function alerts(data: Data) {
  const list: Notice[] = []
  const { pending, paid, expected } = summary(data)
  const owner = data.user.role === 'owner'
  const unseen = data.messages.filter((m) => !m.read && m.role !== data.user.role)
  const lease = data.units
    .filter((u) => u.end >= today() && Date.parse(u.end) - Date.parse(today()) <= 45 * 86400000)
    .sort((a, b) => a.end.localeCompare(b.end))[0]
  const dispute = data.disputes.find((d) => !d.resolved)
  const repairs = data.tickets.filter((t) => t.status !== 'Completed')
  const repair = repairs.find((t) => t.priority === 'Urgent') || repairs.find((t) => t.status === 'Open')
  if (repair)
    list.push({
      title: repair.title,
      detail: [
        data.properties.find((p) => p.id === repair.propertyId)?.name,
        data.units.find((u) => u.id === repair.unitId)?.name,
        repair.priority === 'Urgent' ? 'Urgent' : 'Open',
      ]
        .filter(Boolean)
        .join(' · '),
      icon: Wrench,
      target: 'Maintenance',
      color: 'clay',
      focus: repair.id,
    })
  if (dispute)
    list.push({
      title: owner ? 'Rent dispute to review' : 'Dispute awaiting response',
      detail: localDate(dispute.month + '-01', { month: 'long', year: 'numeric' }),
      icon: ClipboardCheck,
      target: owner ? 'Rent roll' : 'Rent history',
      color: 'clay',
      focus: 'disputes',
    })
  if (pending.length)
    list.push({
      title: owner
        ? pending.length + ' rent payment' + (pending.length === 1 ? '' : 's') + ' pending'
        : 'Review your rent record',
      detail: money(expected - paid) + ' remaining for ' + localDate(today(), { month: 'long' }),
      icon: BadgeDollarSign,
      target: owner ? 'Rent roll' : 'Rent history',
      color: 'gold',
    })
  if (lease)
    list.push({
      title: 'Lease ending soon',
      detail:
        (owner ? lease.tenant + ' · ' : '') +
        localDate(lease.end, { month: 'short', day: 'numeric', year: 'numeric' }),
      icon: FileClock,
      target: owner ? 'Tenants' : 'My home',
      focus: lease.id,
      color: 'violet',
    })
  if (unseen.length)
    list.push({
      title: unseen.length + ' unread message' + (unseen.length === 1 ? '' : 's'),
      detail: [...new Set(unseen.map((m) => m.author))].join(', '),
      icon: MessagesSquare,
      target: 'Messages',
      focus: unseen.at(-1)?.unitId,
      color: 'sky',
    })
  return list
}

function Figure({ value }: { value: string }) {
  return (
    <span className="stat-figure" key={value}>
      {Array.from(value, (char, i) => (
        <span key={i} style={{ animationDelay: i * 32 + 'ms' }}>{char}</span>
      ))}
    </span>
  )
}

function Stat({
  label,
  icon: Icon,
  color,
  value,
  children,
  open,
}: {
  label: string
  icon: LucideIcon
  color: string
  value: ReactNode
  children: ReactNode
  open: () => void
}) {
  return (
    <button className="card stat" onClick={open}>
      <span className="stat-label">
        <span className={'tile-icon ' + color}>
          <Icon size={19} />
        </span>
        {label}
        <ArrowUpRight size={17} />
      </span>
      <span className="stat-value">{value}</span>
      <span className="stat-foot">{children}</span>
    </button>
  )
}
function Inbox({ data, go }: ViewProps) {
  const list = alerts(data)
  return (
    <section className="card attention">
      <h2>Needs attention {list.length > 0 && <span>{list.length}</span>}</h2>
      {list.map(({ icon: Icon, color, target, focus, title, detail }, i) => (
        <button key={i} onClick={() => go(target, focus)}>
          <span className={'tile-icon ' + color}>
            <Icon size={18} />
          </span>
          <span>
            <b>{title}</b>
            <small>{detail}</small>
          </span>
          <ChevronRight size={16} />
        </button>
      ))}
      {data.user.role === 'tenant' && (
        <div className="actions tenant-actions">
          <button className="btn" onClick={() => go('Maintenance', 'new')}>
            <Plus />
            New request
          </button>
          <button className="btn" onClick={() => go('Messages')}>
            <MessagesSquare />
            Message owner
          </button>
        </div>
      )}
      {!list.length && <Empty title="You're all caught up" detail="New items will appear here." />}
    </section>
  )
}
function MonthlyActivity({ data, month, close }: { data: Data; month: string; close: () => void }) {
  const entries = journal(data, month)
  const { income, expenses, net } = totals(entries)
  return (
    <Modal title={localDate(month + '-01', { month: 'long', year: 'numeric' }) + ' cash flow'} onClose={close}>
      <div className="flow-summary">
        <span>Income<b>{money(income)}</b></span>
        <span>Expenses<b>{money(expenses)}</b></span>
        <span>Net<b>{money(net)}</b></span>
      </div>
      {entries.length ? entries.map((row) => (
        <div key={row.id} className="flow-row">
          <time dateTime={row.date}>{localDate(row.date, { month: 'short', day: 'numeric' })}</time>
          <div>
            <b>{row.unit?.tenant || row.category}</b>
            <small>{row.property}{row.unit && ' · ' + row.unit.name}</small>
            {row.receipt?.voidReason && <small>Reversed · {row.receipt.voidReason}</small>}
          </div>
          {row.kind === 'Reversed' ? <s>{money(row.amount, true)}</s> :
            <strong>{row.kind === 'Income' ? '+' : '−'}{money(row.amount, true)}</strong>}
        </div>
      )) : <Empty title="No transactions this month" />}
    </Modal>
  )
}

function CashFlow({ data }: ViewProps) {
  const [selected, setSelected] = useState('')
  const [range, setRange] = useState(6)
  const [hover, setHover] = useState(-1)
  const points = Array.from({ length: range }, (_, i) => {
    const m = monthOf(i - range + 1)
    return { month: m, label: localDate(m + '-01', { month: 'short' }), ...totals(journal(data, m)) }
  })
  const max = Math.max(...points.flatMap((p) => [p.income, p.expenses]), 400)
  const digits = 10 ** Math.floor(Math.log10(max / 4))
  const step = Math.ceil(max / 4 / digits) * digits
  const x = (i: number) => (i * 500) / (range - 1)
  const y = (v: number) => 180 - (180 * v) / (4 * step)
  function line(key: 'income' | 'expenses') {
    return points
      .map((p, i) => {
        if (i === 0) return 'M0 ' + y(p[key])
        const mid = (x(i) + x(i - 1)) / 2
        return (
          'C' + mid + ' ' + y(points[i - 1][key]) + ' ' + mid + ' ' + y(p[key]) + ' ' + x(i) + ' ' + y(p[key])
        )
      })
      .join(' ')
  }
  const focus = points[hover]
  return (
    <section className="card cash">
      <div className="section-title">
        <h2>Cash flow</h2>
        <select
          aria-label="Cash flow period"
          value={range}
          onChange={(e) => {
            setHover(-1)
            setRange(Number(e.target.value))
          }}
        >
          {[3, 6, 12].map((n) => (
            <option key={n} value={n}>
              Last {n} months
            </option>
          ))}
        </select>
      </div>
      <div className="chart-key">
        <span>
          <i />
          Income
        </span>
        <span>
          <i />
          Expenses
        </span>
      </div>
      <div
        className="plot"
        key={range}
        role="group"
        aria-label="Open monthly transactions"
        onPointerLeave={e => { if (e.pointerType === 'mouse') setHover(-1) }}
        onPointerMove={e => {
          if (e.pointerType !== 'touch') return
          const rect = e.currentTarget.getBoundingClientRect()
          const i = Math.round((e.clientX - rect.left) / rect.width * (range - 1))
          setHover(Math.max(0, Math.min(range - 1, i)))
        }}
        onPointerCancel={() => setHover(-1)}
      >
        {[0, 1, 2, 3, 4].map((n) => (
          <div key={n} className="tick" style={{ bottom: n * 25 + '%' }}>
            <span>{n * step >= 100000 ? '$' + (n * step) / 100000 + 'k' : money(n * step)}</span>
          </div>
        ))}
        <svg aria-hidden="true" viewBox="0 0 500 180" preserveAspectRatio="none">
          <defs>
            <linearGradient id="income" x2="0" y2="1">
              <stop stopColor="#459d7a" stopOpacity=".24" />
              <stop offset="1" stopColor="#92d4a5" stopOpacity=".02" />
            </linearGradient>
          </defs>
          <path className="flow-area" d={line('income') + ' L500 180H0Z'} fill="url(#income)" />
          {(['income', 'expenses'] as const).map((key) => (
            <path
              key={key}
              className="flow-line"
              pathLength={1}
              d={line(key)}
              vectorEffect="non-scaling-stroke"
              stroke={key === 'income' ? '#228562' : '#e9a04b'}
              fill="none"
              strokeWidth={2.6}
              strokeLinecap="round"
            />
          ))}
        </svg>
        {points.map((p, i) => (
          <button
            key={p.month}
            className={'chart-point' + (hover === i ? ' active' : '')}
            style={{ left: x(i) / 5 + '%', width: 100 / (range - 1) + '%', animationDelay: (500 * i) / (range - 1) + 'ms' }}
            aria-haspopup="dialog"
            aria-label={p.month + ' transactions, income ' + money(p.income) + ', expenses ' + money(p.expenses) + ', net ' + money(p.net)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setHover(-1)
              const target = e.key === 'ArrowLeft' ? i - 1 : e.key === 'ArrowRight' ? i + 1 :
                e.key === 'Home' ? 0 : e.key === 'End' ? range - 1 : -1
              if (target >= 0 && target < range) {
                e.preventDefault()
                e.currentTarget.parentElement?.querySelectorAll('button')[target].focus()
              }
            }}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(-1)}
            onPointerEnter={() => setHover(i)}
            onClick={() => setSelected(p.month)}
          >
            <i style={{ top: y(p.income) / 1.8 + '%' }} />
            <i style={{ top: y(p.expenses) / 1.8 + '%' }} />
            <span>{p.label}</span>
          </button>
        ))}
        {focus && (
          <div aria-hidden="true" className="chart-tip"
            style={{ left: `clamp(64px, ${x(hover)/5}% ${hover < range/2 ? '+' : '-'} 98px, 100% - 74px)` }}>
            <b>{localDate(focus.month + '-01', { month: 'long', year: 'numeric' })}<ArrowUpRight size={14}/></b>
            <span>Income <strong>{money(focus.income)}</strong></span>
            <span>Expenses <strong>{money(focus.expenses)}</strong></span>
            <span>Net <strong>{money(focus.net)}</strong></span>
          </div>
        )}
      </div>
      {selected && <MonthlyActivity data={data} month={selected} close={() => setSelected('')} />}
    </section>
  )
}
function Portfolio({ data, go }: ViewProps) {
  return (
    <section className="card portfolio">
      <div className="section-title">
        <h2>Properties</h2>
        <button onClick={() => go('Properties')}>
          View all <ArrowRight size={15} />
        </button>
      </div>
      <div className="portfolio-grid">
        {data.properties.slice(0, 4).map((p) => {
          const units = data.units.filter((u) => u.propertyId === p.id)
          return (
            <button key={p.id} onClick={() => go('Properties', p.id)}>
              <img src={'/home' + p.image + '.webp'} alt="" />
              <b>{p.name}</b>
              <small>
                {units.length} unit{units.length !== 1 ? 's' : ''} ·{' '}
                {units.filter((u) => u.start && u.start <= today() && u.end >= today()).length} occupied
              </small>
            </button>
          )
        })}
      </div>
    </section>
  )
}
function TenantHome(props: ViewProps) {
  const { data, go } = props
  const { paid, expected } = summary(data)
  const unit = data.units[0]
  const property = data.properties[0]
  const periods = new Set(data.payments.filter((p) => !p.voidReason).map((p) => p.month))
  return (
    <>
      <div className="tenant-grid">
        <section className="card tenant-record">
          <span className="muted">
            {localDate(today(), { month: 'long' })} rent · {unit.name}
          </span>
          <div className="stat-value">
            <Figure value={money(paid)} /> <small>of {money(expected)} recorded</small>
          </div>
          <div className="progress">
            <i style={{ width: pct(paid, expected) + '%' }} />
          </div>
          <button className="btn" onClick={() => go('Rent history')}>
            <ReceiptText />
            Review rent history
          </button>
        </section>
        <section className="card tenant-record passport-tile">
          <svg className="passport-seal" viewBox="0 0 200 200" aria-hidden="true">
            {Array.from({ length: 32 }, (_, i) => (
              <rect
                key={i}
                x="32"
                y="32"
                width="136"
                height="136"
                rx="30"
                fill="none"
                stroke="currentColor"
                transform={'rotate(' + i * 2.8125 + ' 100 100)'}
              />
            ))}
          </svg>
          <FileText size={25} />
          <h2>Rent passport</h2>
          <p>
            {periods.size} month{periods.size !== 1 ? 's' : ''} with recorded payments. Select a date range
            and export a signed copy.
          </p>
          <button className="btn" onClick={() => go('Rent history', 'passport')}>
            Create passport <ArrowRight />
          </button>
        </section>
        <button className="card my-property" onClick={() => go('My home')}>
          <img src={'/home' + property.image + '.webp'} alt="" />
          <b>{property.name}</b>
          <p>{property.address}</p>
        </button>
        <Inbox {...props} />
      </div>
    </>
  )
}
export default function Overview(props: ViewProps) {
  const { go, data } = props
  const owner = data.user.role === 'owner'
  const { paid, expected } = summary(data)
  const occupancy = data.units.filter((u) => u.start && u.start <= today() && u.end >= today()).length
  const count = data.units.length
  const tickets = data.tickets.filter((t) => t.status !== 'Completed')
  const urgent = tickets.filter((t) => t.priority === 'Urgent').length
  const hour = Number(
    new Intl.DateTimeFormat('en-US', {
      hourCycle: 'h23',
      hour: '2-digit',
      timeZone: 'America/Los_Angeles',
    }).format(new Date()),
  )
  const firstName = data.user.name.split(' ')[0]
  const name = firstName.length > 14 ? '' : ', ' + firstName
  return (
    <div className="overview">
      <section className="welcome">
        <Neighborhood />
        <div>
          <div className="date">
            <CalendarDays size={15} />
            {localDate(today(), { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}
          </div>
          <h1>
            Good {hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}
            {name}.
          </h1>
          <p>
            {owner
              ? 'Here’s your portfolio at a glance.'
              : 'Here’s the latest from ' + data.properties[0].name + '.'}
          </p>
        </div>
      </section>
      {!owner ? (
        <TenantHome {...props} />
      ) : !data.properties.length ? (
        <section className="card first-home">
          <House />
          <h2>Start with your first property</h2>
          <p className="muted">
            Track home repairs right away, or add a unit and lease to start recording rent.
          </p>
          <button className="btn primary" onClick={() => go('Properties', 'new')}>
            <Plus />
            Add property
          </button>
        </section>
      ) : (
        <>
          <div className="stat-grid">
            <Stat
              label="Rent collected"
              icon={BadgeDollarSign}
              color="mint"
              open={() => go('Rent roll')}
              value={
                <>
                  <Figure value={money(paid)} /> <small>of {money(expected)}</small>
                </>
              }
            >
              <span className="progress">
                <i style={{ width: pct(paid, expected) + '%' }} />
              </span>
              <b>{pct(paid, expected)}%</b>
            </Stat>
            <Stat
              label="Occupancy"
              icon={Building2}
              color="sky"
              open={() => go('Properties')}
              value={
                <>
                  <Figure value={pct(occupancy, count) + '%'} />{' '}
                  <small>
                    {occupancy} of {count} units
                  </small>
                </>
              }
            >
              <span className="unit-bar">
                {count > 0 && count <= 32 ? (
                  data.units.map((u, i) => <i key={u.id} style={{ animationDelay: i * 18 + 'ms' }} className={i < occupancy ? 'filled' : ''} />)
                ) : (
                  <span className="progress">
                    <i style={{ width: pct(occupancy, count) + '%' }} />
                  </span>
                )}
              </span>
            </Stat>
            <Stat
              label="Maintenance"
              icon={Wrench}
              color="gold"
              open={() => go('Maintenance')}
              value={
                <>
                  <Figure value={String(tickets.length)} /> <small>open request{tickets.length !== 1 ? 's' : ''}</small>
                </>
              }
            >
              {urgent > 0 ? (
                <span className="urgency">
                  <i />
                  {urgent} urgent
                </span>
              ) : (
                <span className="no-urgent">
                  <CheckCircle2 size={14} />
                  None urgent
                </span>
              )}
              <span className="work-count">
                {tickets.filter((t) => t.status === 'In progress').length} in progress
              </span>
            </Stat>
          </div>
          <div className="detail-grid">
            <CashFlow {...props} />
            <Inbox {...props} />
          </div>
          <Portfolio {...props} />
        </>
      )}
    </div>
  )
}
