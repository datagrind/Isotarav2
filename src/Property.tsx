import { useEffect, useState, type FormEvent } from 'react'
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  Copy,
  Download,
  House,
  KeyRound,
  MailPlus,
  MapPin,
  MessageSquare,
  Plus,
  ReceiptText,
  Search,
  Wrench,
} from 'lucide-react'
import type { Action, Data, Page, Property, Unit, ViewProps } from './model.ts'
import { Avatar, Empty, Header, Modal, money, today } from './ui.tsx'
import './property.css'

type Props = ViewProps & { page: Page }
type Form = 'property' | 'unit' | 'lease' | 'invite'
const titles = { property: 'Add property', unit: 'Add unit', lease: 'Add lease', invite: 'Invite tenant' }
const usd = (amount: number) => money(amount, amount % 100 !== 0)
const day = (value: string) =>
  value.length === 10
    ? value
    : new Date(value).toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' })
const date = (value: string) =>
  new Date(day(value)).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
const status = (u: Unit) =>
  !u.tenant ? 'Vacant' : today() < u.start ? 'Upcoming' : today() > u.end ? 'Ended' : 'Active'
const unitsAt = (data: Data, p: Property) => data.units.filter((u) => u.propertyId === p.id)
const vacant = (data: Data) => data.units.filter((u) => !u.tenant)

function LeaseStatus({ unit }: { unit: Unit }) {
  const label = status(unit)
  return (
    <span className={'pill ' + (label === 'Active' ? 'green' : label === 'Upcoming' ? 'amber' : '')}>
      {label}
    </span>
  )
}

function PropertyStats({ units }: { units: Unit[] }) {
  const active = units.filter((u) => status(u) === 'Active')
  return (
    <div className="pr-stats">
      <div>
        Units<strong>{units.length}</strong>
      </div>
      <div>
        Occupied<strong>{active.length}</strong>
      </div>
      <div>
        Monthly rent<strong>{usd(active.reduce((sum, u) => sum + u.rent, 0))}</strong>
      </div>
    </div>
  )
}

type HistoryEntry = { when: string; unitName?: string; label: string; detail: string; open?: () => void }

function downloadHistory(data: Data, property: Property, events: HistoryEntry[]) {
  if (data.user.role !== 'owner') return
  const exported = today()
  const label = data.user.demo ? 'DEMO · Private owner copy' : 'Private owner copy'
  const rows = [
    [
      'Copy type',
      'Export date (Pacific)',
      'Property',
      'Address',
      'Unit',
      'Event date (Pacific)',
      'Activity (USD)',
      'Details',
    ],
    ...events.map((event) => [
      label,
      exported,
      property.name,
      property.address,
      event.unitName || '',
      day(event.when),
      event.label,
      event.detail,
    ]),
  ]
  function quote(value: string) {
    const prefix = /^[\p{C}\s]*[=+@＝＋＠－-]|^[\t\r\n]/u.test(value) ? "'" : ''
    return '"' + prefix + value.replaceAll('"', '""') + '"'
  }
  const csv = rows.map((row) => row.map(quote).join(',')).join('\r\n')
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
  link.download =
    (data.user.demo ? 'demo-' : '') + 'private-property-history-' + property.id + '-' + exported + '.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}

function History({
  data,
  go,
  property,
  unit,
}: {
  data: Data
  go: ViewProps['go']
  property: Property
  unit?: Unit
}) {
  const [limit, setLimit] = useState(10)
  const [query, setQuery] = useState('')
  const units = unit ? [unit] : unitsAt(data, property)
  const events: HistoryEntry[] = []
  for (const u of units) {
    const unitName = u.name
    const open = () => (data.user.role === 'owner' ? go('Rent roll', u.id) : go('Rent history'))
    if (u.tenant) {
      events.push({
        when: u.start,
        unitName,
        label: 'Lease start',
        detail: u.tenant + ' · ' + usd(u.rent) + '/mo',
      })
      if (u.end < today()) events.push({ when: u.end, unitName, label: 'Lease end', detail: u.tenant })
    }
    for (const p of data.payments.filter((p) => p.unitId === u.id)) {
      events.push({
        when: p.date,
        unitName,
        label: (p.voidReason ? 'Payment voided' : 'Rent payment') + ' · ' + usd(p.amount),
        detail:
          p.voidReason ||
          p.method +
            ' · ' +
            new Date(p.month + '-01').toLocaleDateString('en-US', {
              month: 'long',
              year: 'numeric',
              timeZone: 'UTC',
            }),
        open,
      })
    }
    for (const d of data.disputes.filter((d) => d.unitId === u.id)) {
      events.push({ when: d.created, unitName, label: 'Rent dispute', detail: d.reason, open })
      if (d.resolved)
        events.push({ when: d.resolved, unitName, label: 'Dispute resolved', detail: d.response || '', open })
    }
  }
  for (const t of data.tickets.filter(
    (t) => t.propertyId === property.id && (!unit || t.unitId === unit.id),
  )) {
    const unitName = units.find((u) => u.id === t.unitId)?.name
    const label = t.title
    const open = () => go('Maintenance', t.id)
    events.push({ when: t.created, unitName, label, detail: 'Maintenance request by ' + t.author, open })
    for (const update of t.updates)
      events.push({ when: update.date, unitName, label, detail: update.author + ' · ' + update.text, open })
  }
  if (!unit)
    for (const e of data.expenses.filter((e) => e.propertyId === property.id)) {
      events.push({
        when: e.date,
        label: 'Expense · ' + usd(e.amount),
        detail: e.category + (e.note ? ' · ' + e.note : ''),
        open: () => go('Accounting', property.id),
      })
    }
  events.sort((a, b) => day(b.when).localeCompare(day(a.when)) || b.when.localeCompare(a.when))
  const filtered = events.filter((e) =>
    [e.unitName, e.label, e.detail].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  )
  return (
    <section className="pr-history">
      <div className="pr-split">
        <h3>{unit ? 'Unit' : 'Property'} history</h3>
        {events.length > 10 && (
          <input
            aria-label="Search history"
            placeholder="Search history"
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setLimit(10)
            }}
          />
        )}
      </div>
      {!unit && data.user.role === 'owner' && events.length > 0 && (
        <aside className="pr-download">
          <small>
            {data.user.demo ? 'Demo · ' : ''}Private owner copy · All {events.length}{' '}
            {events.length === 1 ? 'event' : 'events'}
          </small>
          <button type="button" className="btn" onClick={() => downloadHistory(data, property, events)}>
            <Download size={15} />
            Export CSV
          </button>
        </aside>
      )}
      {!!events.length && !filtered.length && <p className="muted">No matching activity.</p>}
      {!events.length && <p className="muted">No activity yet.</p>}
      {filtered.slice(0, limit).map(({ when, unitName, label, detail, open }, i) => {
        const line = (
          <>
            <time>{date(when)}</time>
            <span>
              <b>
                {!unit && unitName && unitName + ' · '}
                {label}
              </b>
              <small>{detail}</small>
            </span>
            {open && <ChevronRight size={16} />}
          </>
        )
        return open ? (
          <button key={i} type="button" onClick={open}>
            {line}
          </button>
        ) : (
          <div key={i}>{line}</div>
        )
      })}
      {filtered.length > limit && (
        <button type="button" className="pr-more" onClick={() => setLimit((n) => n + 20)}>
          Show more history
        </button>
      )}
    </section>
  )
}

type FormProps = Props & {
  kind: Form
  property?: Property
  unit?: Unit
  close: () => void
  showUnit: (id: string) => void
}
function Editor({ data, kind, property, unit, act, close, go, showUnit }: FormProps) {
  const [image, setImage] = useState(data.properties.length % 6)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [code, setCode] = useState('')
  const [copied, setCopied] = useState(false)
  const [start, setStart] = useState(today())
  const available = vacant(data)
  const invitation =
    'Open ' +
    location.origin +
    '/#register and paste this invitation code when creating your account. Valid for 7 days.\n\n' +
    code
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fields = new FormData(e.currentTarget)
    const get = (name: string) => String(fields.get(name) ?? '').trim()
    const name = get('name')
    let action: Action
    switch (kind) {
      case 'property':
        action = { type: kind, name, address: get('address'), image }
        break
      case 'unit':
        action = { type: kind, name, propertyId: property!.id }
        break
      case 'lease':
        action = {
          type: kind,
          tenant: name,
          unitId: get('unit'),
          start,
          end: get('end'),
          rent: Math.round(Number(get('rent')) * 100),
        }
        break
      case 'invite':
        action = { type: kind, unitId: unit!.id }
        break
    }
    setBusy(true)
    setError('')
    try {
      const result = await act(
        action,
        kind === 'invite'
          ? undefined
          : kind === 'lease'
            ? 'Lease added'
            : kind === 'unit'
              ? 'Unit added'
              : 'Property added',
      )
      if (result.invite) setCode(result.invite)
      else if (action.type === 'lease') showUnit(action.unitId)
      else close()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      title={titles[kind]}
      onClose={() => {
        if (!busy) close()
      }}
    >
      {kind === 'lease' && !available.length ? (
        <div className="stack">
          <p>Add a vacant unit to a property before assigning a lease. Existing leases will stay on file.</p>
          <button
            className="btn primary"
            onClick={() => go('Properties', data.properties.length ? undefined : 'new')}
          >
            {data.properties.length ? 'View properties' : 'Add property'}
          </button>
        </div>
      ) : code ? (
        <div className="stack">
          <p>
            Share this single-use invitation privately with {unit?.tenant}. Anyone with the code can access
            this tenancy.
          </p>
          <textarea
            aria-label="Invitation"
            readOnly
            rows={5}
            value={invitation}
            onFocus={(e) => e.target.select()}
          />
          {error && <div className="error">{error}</div>}
          <div className="actions">
            <button className="btn" onClick={close}>
              Done
            </button>
            <button
              className="btn primary"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(invitation)
                  setCopied(true)
                  setError('')
                } catch {
                  setError('Select the invitation above and copy it manually.')
                }
              }}
            >
              {copied ? <Check size={16} /> : <Copy size={16} />}
              {copied ? 'Copied' : 'Copy invitation'}
            </button>
          </div>
        </div>
      ) : (
        <form className="stack" onSubmit={submit}>
          {kind === 'property' && (
            <>
              <label className="field">
                Property name
                <input name="name" required maxLength={120} placeholder="Maple Court" />
              </label>
              <label className="field">
                Street address, city and ZIP
                <input name="address" required maxLength={300} placeholder="18 Maple St, Oakland, CA 94612" />
              </label>
              <div className="field">
                Cover illustration
                <div className="pr-covers">
                  {[0, 1, 2, 3, 4, 5].map((i) => (
                    <button
                      type="button"
                      key={i}
                      aria-label={'Cover ' + (i + 1)}
                      aria-pressed={i === image}
                      onClick={() => setImage(i)}
                    >
                      <img src={'/home' + i + '.webp'} alt="" />
                      {i === image && <Check size={20} />}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
          {kind === 'unit' && (
            <>
              <p className="muted">
                {property?.name} · {property?.address}
              </p>
              <label className="field">
                Unit name or number
                <input name="name" required maxLength={100} placeholder="Unit 2A or Main house" />
              </label>
            </>
          )}
          {kind === 'lease' && (
            <>
              <label className="field">
                Vacant unit
                <select name="unit" defaultValue={unit?.id || ''} required>
                  <option value="" disabled>
                    Select a unit
                  </option>
                  {available.map((u) => (
                    <option value={u.id} key={u.id}>
                      {data.properties.find((p) => p.id === u.propertyId)?.name} · {u.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Tenant name
                <input name="name" required maxLength={120} />
              </label>
              <label className="field">
                Monthly rent ($)
                <input name="rent" required type="number" step="0.01" min="0.01" max="999999999.99" />
              </label>
              <div className="fields">
                <label className="field">
                  Start date
                  <input type="date" required value={start} onChange={(e) => setStart(e.target.value)} />
                </label>
                <label className="field">
                  End date
                  <input type="date" min={start} name="end" required />
                </label>
              </div>
              <small className="muted">
                Rent applies to the full start and end months. Check the details before saving. You can’t
                overwrite a lease.
              </small>
            </>
          )}
          {kind === 'invite' && (
            <p>
              Create a private invitation for {unit?.tenant} at {property?.name}, {unit?.name}. It expires
              after 7 days and replaces any previous code.
            </p>
          )}
          {error && (
            <div className="error" role="alert">
              {error}
            </div>
          )}
          <div className="actions pr-end">
            <button className="btn" type="button" disabled={busy} onClick={close}>
              Cancel
            </button>
            <button className="btn primary" disabled={busy}>
              {busy ? 'Saving…' : kind === 'invite' ? 'Create invitation' : titles[kind]}
            </button>
          </div>
        </form>
      )}
    </Modal>
  )
}

function UnitDetail({
  data,
  go,
  unit: u,
  property: p,
  edit,
}: {
  data: Data
  go: ViewProps['go']
  unit: Unit
  property: Property
  edit: (kind: Form) => void
}) {
  const owner = data.user.role === 'owner'
  return (
    <div className="stack">
      <div className="pr-row">
        <img className="pr-thumb" src={'/home' + p.image + '.webp'} alt="" />
        <div>
          <b>
            {p.name} · {u.name}
          </b>
          <small>{p.address}</small>
        </div>
        <LeaseStatus unit={u} />
      </div>
      {u.tenant && (
        <>
          <div className="pr-row">
            <Avatar name={u.tenant} />
            <div>
              <b>{u.tenant}</b>
              <small>{owner ? (u.linked ? 'Account linked' : 'No account linked') : 'Tenant'}</small>
            </div>
            {owner && !u.linked && !data.user.demo && (
              <button className="btn" onClick={() => edit('invite')}>
                <MailPlus size={16} />
                Invite tenant
              </button>
            )}
          </div>
          <div className="pr-stats">
            <div>
              Monthly rent<strong>{usd(u.rent)}</strong>
            </div>
            <div>
              Lease start<strong>{date(u.start)}</strong>
            </div>
            <div>
              Lease end<strong>{date(u.end)}</strong>
            </div>
          </div>
        </>
      )}
      <div className="actions pr-wrap">
        {!u.tenant && owner && (
          <button className="btn primary" onClick={() => edit('lease')}>
            <KeyRound size={16} />
            Add lease
          </button>
        )}
        {u.tenant && (
          <>
            <button className="btn" onClick={() => (owner ? go('Rent roll', u.id) : go('Rent history'))}>
              <ReceiptText size={16} />
              Rent history
            </button>
            <button className="btn" onClick={() => go('Messages', u.id)}>
              <MessageSquare size={16} />
              Messages
            </button>
          </>
        )}
        <button className="btn" onClick={() => go('Maintenance', u.id)}>
          <Wrench size={16} />
          New request
        </button>
      </div>
      <History data={data} go={go} property={p} unit={u} />
    </div>
  )
}

export default function PropertyView(props: Props) {
  const { page, data, go, focus } = props
  const { properties, units } = data
  const listing = page === 'Properties'
  const [propertyId, setProperty] = useState('')
  const [unitId, setUnit] = useState('')
  const [form, edit] = useState<Form>()
  const [query, search] = useState('')
  const [filter, setFilter] = useState('')
  useEffect(() => {
    setProperty(listing ? focus : '')
    setUnit(listing ? '' : focus)
    edit(focus === 'new' ? (listing ? 'property' : 'lease') : undefined)
    search('')
    setFilter('')
  }, [page, focus, listing])
  if (page === 'My home') {
    return (
      <>
        <Header title="My home" subtitle="Your lease, rent and maintenance records." />
        {units.map((u) => {
          const home = properties.find((p) => p.id === u.propertyId)!
          return (
            <div className="card pr-home" key={u.id}>
              <img className="pr-hero" src={'/home' + home.image + '.webp'} alt="" />
              <UnitDetail data={data} go={go} property={home} unit={u} edit={edit} />
            </div>
          )
        })}
        {!units.length && <Empty title="No home linked" />}
      </>
    )
  }
  const unit = units.find((u) => u.id === unitId)
  const property = properties.find((p) => p.id === (unit?.propertyId || propertyId))
  const tenants = units.filter((u) => u.tenant)
  const matches = (text: string) => text.toLowerCase().includes(query.trim().toLowerCase())
  const results = tenants.filter(
    (u) =>
      (!filter || filter === u.propertyId) &&
      matches([u.name, u.tenant, properties.find((p) => p.id === u.propertyId)?.name].join(' ')),
  )
  const homes = properties.filter((p) => matches(p.name + ' ' + p.address))
  const add = listing ? 'property' : 'lease'
  const closeDetail = () => (unit ? setUnit('') : setProperty(''))
  const find = (
    <label className="pr-search">
      <Search size={17} />
      <input
        type="search"
        placeholder={listing ? 'Search properties' : 'Search tenants or units'}
        value={query}
        onChange={(e) => search(e.target.value)}
      />
    </label>
  )
  return (
    <>
      <Header
        title={page}
        subtitle={
          listing
            ? 'Manage your homes, units and property history.'
            : 'Manage leases and connect with tenants.'
        }
      >
        <button className="btn primary" onClick={() => edit(add)}>
          <Plus size={17} />
          {titles[add]}
        </button>
      </Header>
      {listing ? (
        <>
          {properties.length > 3 && <div className="pr-controls">{find}</div>}
          <div className="pr-grid">
            {homes.map((p) => (
              <button className="card pr-tile" key={p.id} onClick={() => setProperty(p.id)}>
                <img src={'/home' + p.image + '.webp'} alt="" />
                <div className="pr-info">
                  <div className="pr-split">
                    <h3>{p.name}</h3>
                    <ArrowUpRight size={19} />
                  </div>
                  <div className="pr-address">
                    <MapPin size={15} />
                    {p.address}
                  </div>
                  <PropertyStats units={unitsAt(data, p)} />
                </div>
              </button>
            ))}
          </div>
          {!homes.length && (
            <Empty
              title={properties.length ? 'No matching properties' : 'Add your first property'}
              detail={
                properties.length
                  ? 'Try a different address or name.'
                  : 'Start tracking expenses and repairs, even without a lease.'
              }
            />
          )}
        </>
      ) : (
        <section className="card pr-tenants">
          <div className="pr-controls">
            {find}
            <select
              aria-label="Filter by property"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="">All properties</option>
              {properties.map((p) => (
                <option value={p.id} key={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          {results.length ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Tenant</th>
                    <th>Property</th>
                    <th>Monthly rent</th>
                    <th>Lease ends</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {results.map((u) => (
                    <tr key={u.id} onClick={() => setUnit(u.id)}>
                      <td>
                        <button className="pr-person">
                          <Avatar name={u.tenant} />
                          {u.tenant}
                        </button>
                      </td>
                      <td>
                        {properties.find((p) => p.id === u.propertyId)?.name}
                        <small>{u.name}</small>
                      </td>
                      <td>{usd(u.rent)}</td>
                      <td>{date(u.end)}</td>
                      <td>
                        <LeaseStatus unit={u} />
                      </td>
                      <td>
                        <ChevronRight size={16} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty
              title={tenants.length ? 'No matching tenants' : 'No tenants yet'}
              detail={
                tenants.length
                  ? 'Try adjusting your filters.'
                  : 'Add a lease to a vacant unit to get started.'
              }
            />
          )}
        </section>
      )}
      {form ? (
        <Editor
          {...props}
          kind={form}
          property={property}
          unit={unit}
          close={() => edit(undefined)}
          showUnit={(id) => {
            edit(undefined)
            setUnit(id)
          }}
        />
      ) : (
        property && (
          <Modal
            key={unit?.id || property.id}
            wide
            title={unit ? unit.name : property.name}
            onClose={closeDetail}
          >
            {unit ? (
              <UnitDetail data={data} go={go} property={property} unit={unit} edit={edit} />
            ) : (
              <div className="stack">
                <img className="pr-hero" src={'/home' + property.image + '.webp'} alt="" />
                <div className="pr-address">
                  <MapPin size={16} />
                  {property.address}
                </div>
                <PropertyStats units={unitsAt(data, property)} />
                <div className="actions pr-wrap">
                  <button className="btn" onClick={() => go('Maintenance')}>
                    <Wrench size={16} />
                    Maintenance
                  </button>
                  <button className="btn" onClick={() => go('Accounting', property.id)}>
                    <ReceiptText size={16} />
                    Accounting
                  </button>
                </div>
                <section className="pr-units">
                  <div className="pr-split">
                    <h3>Units</h3>
                    <button className="btn primary" onClick={() => edit('unit')}>
                      <Plus size={16} />
                      Add unit
                    </button>
                  </div>
                  {!unitsAt(data, property).length && (
                    <p className="muted">Add a unit when you’re ready to record a lease.</p>
                  )}
                  {unitsAt(data, property).map((u) => (
                    <button key={u.id} className="pr-row" onClick={() => setUnit(u.id)}>
                      <House size={18} />
                      <div>
                        <b>{u.name}</b>
                        {u.tenant && (
                          <small>
                            {u.tenant} · {usd(u.rent)}/mo
                          </small>
                        )}
                      </div>
                      <LeaseStatus unit={u} />
                      <ChevronRight size={16} />
                    </button>
                  ))}
                </section>
                <History data={data} go={go} property={property} />
              </div>
            )}
          </Modal>
        )
      )}
    </>
  )
}
