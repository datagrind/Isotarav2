import { createPortal } from 'react-dom'
import { useId, useState, type CSSProperties, type FormEvent } from 'react'
import { ChevronLeft, ChevronRight, Download, Plus, Search, CircleAlert } from 'lucide-react'
import type { Action, Data, Dispute, Payment, Unit, ViewProps } from './model.ts'
import { Header, Empty, Avatar, Modal, money, today } from './ui.tsx'
import Integrity, { savePassport } from './Integrity.tsx'
import './rent.css'

function shift(month: string, delta: number) {
  const [year, m] = month.split('-').map(Number)
  return new Date(Date.UTC(year, m - 1 + delta)).toISOString().slice(0, 7)
}
function label(value: string) {
  if (!value) return ''
  const isMonth = value.length === 7
  const date = new Date(isMonth ? value + '-01' : value)
  return date.toLocaleDateString('en-US', {
    timeZone: value.length > 10 ? 'America/Los_Angeles' : 'UTC',
    month: isMonth ? 'long' : 'short',
    day: isMonth ? undefined : 'numeric',
    year: 'numeric',
  })
}
function covers(unit: Unit, month: string) {
  return !!unit.start && unit.start.slice(0, 7) <= month && (!unit.end || unit.end.slice(0, 7) >= month)
}
function months(unit: Unit, current: string) {
  const result: string[] = []
  for (
    let month = unit.end && unit.end.slice(0, 7) < current ? unit.end.slice(0, 7) : current;
    covers(unit, month);
    month = shift(month, -1)
  )
    result.push(month)
  return result
}
function ledger(data: Data, unit: Unit, month: string) {
  const matches = (row: Payment | Dispute) => row.unitId === unit.id && row.month === month
  const payments = data.payments.filter(matches)
  const disputes = data.disputes.filter(matches)
  const received = payments.reduce((n, p) => (p.voidReason ? n : n + p.amount), 0)
  const balance = unit.rent - received
  const status = balance <= 0 ? 'Paid' : received ? 'Partial' : 'Unrecorded'
  const open = disputes.some((d) => !d.response)
  return { unit, month, payments, disputes, received, balance, status, open }
}
type Row = ReturnType<typeof ledger>
const dollars = (n: number) => money(n, n % 100 !== 0)
function Status({ row }: { row: Row }) {
  return (
    <span className={'pill ' + (row.balance <= 0 ? 'green' : row.received ? 'amber' : '')}>{row.status}</span>
  )
}

const recordStatus = (row: Row) => (row.received ? row.status : 'No payment recorded')

function download(data: Data, rows: Row[]) {
  const csv: (string | number)[][] = [
    [
      'Tenant',
      'Property',
      'Address',
      'Unit',
      'Rent month',
      'Entry',
      'Rent USD',
      'Received USD',
      'Balance USD',
      'Status',
      'Entry ID',
      'Payment date',
      'Payment USD',
      'Method',
      'Void reason',
      'Tenant dispute',
      'Owner response',
      'Created',
      'Answered',
    ],
  ]
  const usd = (n: number) => (n / 100).toFixed(2)
  for (const row of rows) {
    const { unit, month } = row
    const property = data.properties.find((p) => p.id === unit.propertyId)
    const base = [unit.tenant, property?.name || '', property?.address || '', unit.name, month]
    csv.push([
      ...base,
      'Monthly summary',
      usd(unit.rent),
      usd(row.received),
      usd(row.balance),
      recordStatus(row) + (row.open ? ' · Disputed' : ''),
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
    ])
    for (const p of row.payments)
      csv.push([
        ...base,
        'Owner-recorded payment',
        '',
        '',
        '',
        p.voidReason ? 'Voided' : 'Recorded',
        p.id,
        p.date,
        usd(p.amount),
        p.method,
        p.voidReason || '',
        '',
        '',
        p.created,
        '',
      ])
    for (const d of row.disputes)
      csv.push([
        ...base,
        'Dispute',
        '',
        '',
        '',
        d.response ? 'Answered' : 'Open',
        d.id,
        '',
        '',
        '',
        '',
        d.reason,
        d.response || '',
        d.created,
        d.resolved || '',
      ])
  }
  const cell = (v: string | number) => {
    const text = String(v).replaceAll('"', '""')
    return '"' + (/^\s*[=+@-]|^[\t\r\n]/.test(text) ? "'" : '') + text + '"'
  }
  const blob = new Blob(
    [
      '\ufeff',
      csv
        .map((r, i) =>
          [...r, i === 0 ? 'Source' : data.user.demo ? 'Fictional demo' : 'Owner records']
            .map(cell)
            .join(','),
        )
        .join('\r\n'),
    ],
    { type: 'text/csv;charset=utf-8' },
  )
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = 'Isotara-rent-' + rows[rows.length - 1].month + '-to-' + rows[0].month + '.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10000)
}

type Dialog = 'Record payment' | 'Void payment' | 'Dispute month' | 'Respond to dispute' | 'Rent passport'
export default function Rent({ data, focus, go, act }: ViewProps) {
  const owner = data.user.role === 'owner'
  const date = today()
  const current = date.slice(0, 7)
  const units = data.units.filter((u) => u.start && u.start.slice(0, 7) <= current)
  const initial = units.find((u) => u.id === focus)
  const first =
    units.find((u) => covers(u, current) && ledger(data, u, current).balance) ||
    units.find((u) => covers(u, current)) ||
    units[0]
  const [history, setHistory] = useState(owner ? initial?.id : undefined)
  const [dialog, setDialog] = useState<Dialog | null>(
    owner && first && focus === 'new'
      ? 'Record payment'
      : !owner && first && focus === 'passport'
        ? 'Rent passport'
        : null,
  )
  const [disputes, setDisputes] = useState(focus === 'disputes')
  const [month, setMonth] = useState(current)
  const [search, setSearch] = useState('')
  const [unitId, setUnitId] = useState(first?.id || '')
  const [period, setPeriod] = useState(first ? months(first, current)[0] : current)
  const [entry, setEntry] = useState('')
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(false)
  const [busy, setBusy] = useState(false)
  const unit = units.find((u) => u.id === unitId) || first
  const periods = unit ? months(unit, current) : []
  const [from, setFrom] = useState(periods.at(-1) || '')
  const [to, setTo] = useState(periods[0] || '')
  const selected = unit && ledger(data, unit, period)
  const active = units.filter((u) => covers(u, month)).map((u) => ledger(data, u, month))
  const rent = active.reduce((n, r) => n + r.unit.rent, 0)
  const paid = active.reduce((n, r) => n + r.received, 0)
  const open = data.disputes.filter((d) => !d.response).length
  const property = (u: Unit) => data.properties.find((p) => p.id === u.propertyId)?.name
  const address = (u: Unit) => [property(u), u.name].join(' · ')
  const matches = (u: Unit) =>
    (u.tenant + ' ' + address(u)).toLowerCase().includes(search.trim().toLowerCase())
  const rows = active.filter((r) => matches(r.unit))
  const cases = data.disputes
    .filter((d) => units.some((u) => u.id === d.unitId && matches(u)))
    .sort((a, b) => Number(!!a.response) - Number(!!b.response) || b.created.localeCompare(a.created))
  const viewing = owner ? units.find((u) => u.id === history) : unit
  const records = viewing ? months(viewing, current).map((m) => ledger(data, viewing, m)) : []
  const exporting = records.filter((r) => r.month >= from && r.month <= to)
  const show = (name: Dialog, u: Unit, m: string, id = '') => {
    setError('')
    setEntry(id)
    setUnitId(u.id)
    setPeriod(m)
    setDialog(name)
  }
  const payment = (u: Unit, m: string) => show('Record payment', u, m)
  const close = () => {
    if (!busy) setDialog(null)
  }
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (busy) return
    const form = new FormData(e.currentTarget)
    const field = (name: string) => String(form.get(name) || '').trim()
    let action: Action
    let message: string
    switch (dialog) {
      case 'Record payment':
        action = {
          type: 'payment',
          unitId: unit.id,
          month: period,
          amount: Math.round(Number(field('amount')) * 100),
          date: field('date'),
          method: field('method'),
          note: field('note'),
        }
        message = 'Payment recorded'
        break
      case 'Void payment':
        action = { type: 'void', paymentId: entry, reason: field('reason') }
        message = 'Payment voided'
        break
      case 'Dispute month':
        action = { type: 'dispute', unitId: unit.id, month: period, reason: field('reason') }
        message = 'Dispute sent to owner'
        break
      case 'Respond to dispute':
        action = { type: 'resolve', disputeId: entry, response: field('response') }
        message = 'Response sent'
        break
      case 'Rent passport':
        if (exporting.length) {
          download(data, exporting)
          close()
        }
        return
      default:
        return
    }
    setBusy(true)
    setError('')
    try {
      await act(action, message)
      if (action.type === 'payment') setMonth(period)
      setDialog(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save. Try again.')
    } finally {
      setBusy(false)
    }
  }
  const dispute = (d: Dispute, u: Unit) => (
    <div key={d.id} className="rent-case">
      <div className="rent-between">
        <strong>
          <CircleAlert size={16} /> {d.response ? 'Dispute answered' : 'Open dispute'}
        </strong>
        <span className="muted">{label(d.created)}</span>
      </div>
      <p>{d.reason}</p>
      {d.response ? (
        <>
          <div className="rent-between">
            <strong>Owner response</strong>
            <span className="muted">{label(d.resolved || '')}</span>
          </div>
          <p>{d.response}</p>
        </>
      ) : (
        owner && (
          <button className="btn" onClick={() => show('Respond to dispute', u, d.month, d.id)}>
            Respond
          </button>
        )
      )}
    </div>
  )
  const details = records.map((row) => (
    <section
      key={row.month}
      id={owner ? undefined : 'rent-' + row.month}
      tabIndex={owner ? undefined : -1}
      aria-label={label(row.month)}
      className="card rent-record"
    >
      <div className="rent-between">
        <div className="actions">
          <strong>{label(row.month)}</strong>
          <Status row={row} />
        </div>
        {owner
          ? row.balance > 0 && (
              <button className="btn" onClick={() => payment(row.unit, row.month)}>
                Record payment
              </button>
            )
          : !row.open && (
              <button className="rent-link" onClick={() => show('Dispute month', row.unit, row.month)}>
                Dispute month
              </button>
            )}
      </div>
      <div className="rent-totals">
        <span>
          Rent <b>{dollars(row.unit.rent)}</b>
        </span>
        <span>
          Recorded <b>{dollars(row.received)}</b>
        </span>
        <span>
          Balance <b>{dollars(row.balance)}</b>
        </span>
      </div>
      {row.payments.map((p) => (
        <div className="rent-item" key={p.id}>
          <div className="rent-between">
            <span>
              {label(p.date)} · {p.method}
            </span>
            <div className="actions">
              {p.voidReason ? (
                <>
                  <s>{money(p.amount, true)}</s>
                  <span className="pill red">Voided</span>
                </>
              ) : (
                <>
                  <b>{money(p.amount, true)}</b>
                  {owner && (
                    <button
                      className="rent-link"
                      onClick={() => show('Void payment', row.unit, row.month, p.id)}
                    >
                      Void
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
          {owner && p.note && <p className="muted">{p.note}</p>}
          {p.voidReason && <p>Void reason · {p.voidReason}</p>}
        </div>
      ))}
      {!row.payments.length && <div className="rent-item muted">No payment recorded.</div>}
      {row.disputes.map((d) => dispute(d, row.unit))}
    </section>
  ))

  const startPayment = rows.find((r) => r.balance) || active.find((r) => r.balance)
  const earliest = units.reduce((m, u) => (m < u.start.slice(0, 7) ? m : u.start.slice(0, 7)), current)
  const monthOptions = periods.map((m) => (
    <option key={m} value={m}>
      {label(m)}
    </option>
  ))
  const passport = !!exporting.length && <Passport data={data} rows={exporting} />
  async function signedCopy() {
    setBusy(true)
    setError('')
    try {
      await savePassport(from, to)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const voiding = selected?.payments.find((p) => p.id === entry)
  return (
    <>
      {owner ? (
        <>
          <Header title="Rent roll" subtitle="Track rent by lease month and review tenant disputes.">
            {first && (
              <button
                className="btn primary"
                onClick={() =>
                  startPayment ? payment(startPayment.unit, month) : payment(first, months(first, current)[0])
                }
              >
                <Plus size={17} />
                Record payment
              </button>
            )}
          </Header>
          {!first ? (
            <div className="card rent-blank">
              <Empty title="No rent due yet" detail="Leases appear here from their first rent month." />
              <button className="btn" onClick={() => go('Properties')}>
                View properties
              </button>
            </div>
          ) : (
            <div className="stack">
              <div className="rent-between">
                <div className="rent-switch">
                  <button aria-pressed={!disputes} onClick={() => setDisputes(false)}>
                    Rent roll
                  </button>
                  <button aria-pressed={disputes} onClick={() => setDisputes(true)}>
                    Disputes {open > 0 && <b>{open}</b>}
                  </button>
                </div>
                <label className="rent-search">
                  <Search size={16} />
                  <input
                    type="search"
                    placeholder="Search tenants or units"
                    aria-label="Search tenants or units"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </label>
              </div>
              {disputes ? (
                <>
                  {!cases.length && (
                    <div className="card">
                      <Empty title={search ? 'No matches' : 'No disputes'} />
                    </div>
                  )}
                  {cases.map((d) => {
                    const u = units.find((v) => v.id === d.unitId)!
                    return (
                      <div className="card rent-record" key={d.id}>
                        <div className="rent-between">
                          <div>
                            <strong>
                              {u.tenant} · {label(d.month)}
                            </strong>
                            <div className="muted">{address(u)}</div>
                          </div>
                          <button className="btn" onClick={() => setHistory(u.id)}>
                            View history
                          </button>
                        </div>
                        {dispute(d, u)}
                      </div>
                    )
                  })}
                </>
              ) : (
                <>
                  <section className="card rent-summary">
                    <div className="rent-between">
                      <div className="actions">
                        <button
                          className="icon-btn"
                          aria-label="Previous month"
                          disabled={month <= earliest}
                          onClick={() => setMonth(shift(month, -1))}
                        >
                          <ChevronLeft size={17} />
                        </button>
                        <select
                          aria-label="Rent month"
                          value={month}
                          onChange={(e) => setMonth(e.target.value)}
                        >
                          {months({ ...first, start: earliest, end: current }, current).map((m) => (
                            <option key={m} value={m}>
                              {label(m)}
                            </option>
                          ))}
                        </select>
                        <button
                          className="icon-btn"
                          aria-label="Next month"
                          disabled={month === current}
                          onClick={() => setMonth(shift(month, 1))}
                        >
                          <ChevronRight size={17} />
                        </button>
                      </div>
                      <span className="muted">
                        {active.length} {active.length === 1 ? 'lease' : 'leases'} ·{' '}
                        {rent ? Math.round((paid / rent) * 100) : 0}% collected
                      </span>
                    </div>
                    <div className="rent-track">
                      <div style={{ width: (rent ? (paid / rent) * 100 : 0) + '%' }} />
                    </div>
                    <div className="rent-totals">
                      <span>
                        Expected <b>{dollars(rent)}</b>
                      </span>
                      <span>
                        Collected <b>{dollars(paid)}</b>
                      </span>
                      <span>
                        Outstanding <b>{dollars(rent - paid)}</b>
                      </span>
                    </div>
                  </section>
                  <div className="card table-wrap rent-list">
                    {!rows.length ? (
                      <Empty title={search ? 'No matching leases' : 'No leases this month'} />
                    ) : (
                      <table>
                        <thead>
                          <tr>
                            {['Tenant', 'Property & unit', 'Rent', 'Collected', 'Balance', 'Status', ''].map(
                              (h) => (
                                <th key={h}>{h}</th>
                              ),
                            )}
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((r) => (
                            <tr key={r.unit.id}>
                              <td>
                                <button className="rent-person" onClick={() => setHistory(r.unit.id)}>
                                  <Avatar name={r.unit.tenant} />
                                  {r.unit.tenant}
                                </button>
                              </td>
                              <td>
                                {property(r.unit)}
                                <div className="muted">{r.unit.name}</div>
                              </td>
                              <td>{dollars(r.unit.rent)}</td>
                              <td>{dollars(r.received)}</td>
                              <td>
                                <b>{dollars(r.balance)}</b>
                              </td>
                              <td>
                                <Status row={r} />
                                {r.open && (
                                  <div>
                                    <span className="pill amber">Disputed</span>
                                  </div>
                                )}
                              </td>
                              <td>
                                <button className="rent-link" onClick={() => setHistory(r.unit.id)}>
                                  History <ChevronRight size={15} />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </>
      ) : (
        <>
          <Header title="Rent history" subtitle="Review payments recorded by your property owner.">
            <button className="btn" onClick={() => setChecking(true)}>
              Check a signed copy
            </button>
            {records.length > 0 && (
              <button className="btn primary" onClick={() => show('Rent passport', unit, period)}>
                <Download size={17} />
                Rent passport
              </button>
            )}
          </Header>
          {unit ? (
            <div className="stack">
              <div className="rent-between">
                <strong>{address(unit)}</strong>
                <span className="muted">
                  {label(unit.start)} – {label(unit.end)}
                </span>
              </div>
              {records.length > 0 && <Timeline rows={records} />}
              {details}
            </div>
          ) : (
            <div className="card">
              <Empty
                title="No rent history yet"
                detail="Your records appear from the first month of your lease."
              />
            </div>
          )}
        </>
      )}

      {checking && <Integrity close={() => setChecking(false)} />}
      {owner && viewing && !dialog && (
        <Modal wide title="Rent history" onClose={() => setHistory(undefined)}>
          <div className="stack">
            <strong>
              {viewing.tenant} · {address(viewing)}
            </strong>
            {details}
          </div>
        </Modal>
      )}
      {dialog && selected && (
        <Modal title={dialog} wide={dialog === 'Rent passport'} onClose={close}>
          <form className="stack" onSubmit={submit}>
            {dialog === 'Record payment' ? (
              <>
                <div className="muted">Log money already received. No funds will be transferred.</div>
                <label className="field">
                  Tenant & unit
                  <select
                    value={unit.id}
                    onChange={(e) => {
                      const next = units.find((u) => u.id === e.target.value)!
                      payment(next, covers(next, period) ? period : months(next, current)[0])
                    }}
                  >
                    {units.map((u) => (
                      <option value={u.id} key={u.id}>
                        {u.tenant} · {address(u)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Rent month
                  <select value={period} onChange={(e) => payment(unit, e.target.value)}>
                    {monthOptions}
                  </select>
                </label>
                <div className="rent-between">
                  <span>Remaining balance</span>
                  <strong>{money(selected.balance, true)}</strong>
                </div>
                {selected.balance > 0 ? (
                  <>
                    <div className="fields">
                      <label className="field">
                        Amount ($)
                        <input
                          key={unit.id + period}
                          type="number"
                          name="amount"
                          required
                          min="0.01"
                          step="0.01"
                          max={selected.balance / 100}
                          defaultValue={(selected.balance / 100).toFixed(2)}
                        />
                      </label>
                      <label className="field">
                        Date received
                        <input type="date" name="date" required max={date} defaultValue={date} />
                      </label>
                    </div>
                    <label className="field">
                      Payment method
                      <select name="method" defaultValue="" required>
                        <option disabled value="">
                          Choose a method
                        </option>
                        {[
                          'Bank transfer',
                          'Cash',
                          'Check',
                          'Money order',
                          'Card',
                          'Zelle',
                          'Venmo',
                          'Other',
                        ].map((m) => (
                          <option key={m}>{m}</option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      Private note (optional)
                      <textarea name="note" maxLength={2000} />
                    </label>
                  </>
                ) : (
                  <div className="muted">Paid in full. Choose another month or tenant.</div>
                )}
              </>
            ) : dialog === 'Rent passport' ? (
              <>
                <div className="fields">
                  <label className="field">
                    From
                    <select value={from} onChange={(e) => setFrom(e.target.value)}>
                      {monthOptions}
                    </select>
                  </label>
                  <label className="field">
                    Through
                    <select value={to} onChange={(e) => setTo(e.target.value)}>
                      {monthOptions}
                    </select>
                  </label>
                </div>
                {passport || <div className="error">Choose an end month on or after the start month.</div>}
                <div className="muted">
                  Keep this copy private. Signed JSON lets you check for changes later in Rent history.
                  Downloaded copies cannot be recalled.
                </div>
              </>
            ) : (
              <>
                <strong>
                  {unit.tenant} · {label(period)} · {address(unit)}
                </strong>
                {dialog === 'Respond to dispute' ? (
                  <>
                    <div className="rent-case">{selected.disputes.find((d) => d.id === entry)?.reason}</div>
                    <p>
                      Sending a response closes this dispute. Make any payment corrections separately in rent
                      history.
                    </p>
                    <label className="field">
                      Response to tenant
                      <textarea name="response" required maxLength={2000} />
                    </label>
                  </>
                ) : (
                  <>
                    {voiding && (
                      <div>
                        Voiding {money(voiding.amount, true)} received on {label(voiding.date)} will remove it
                        from totals and keep the original entry. Your reason will be visible to the tenant.
                      </div>
                    )}
                    <label className="field">
                      {voiding ? 'Reason for voiding' : 'What should the owner review?'}
                      <textarea name="reason" required maxLength={2000} />
                    </label>
                  </>
                )}
              </>
            )}
            {error && (
              <div role="alert" className="error">
                {error}
              </div>
            )}
            <div className={'actions rent-footer' + (dialog === 'Rent passport' ? ' passport-actions' : '')}>
              <button type="button" className="btn" disabled={busy} onClick={close}>
                Cancel
              </button>
              {dialog === 'Rent passport' ? (
                <>
                  <button className="btn" disabled={!passport || busy}>
                    Download CSV
                  </button>
                  <button className="btn" type="button" onClick={signedCopy} disabled={!passport || busy}>
                    Signed JSON
                  </button>
                  <button
                    className="btn primary"
                    type="button"
                    disabled={!passport}
                    onClick={() => window.print()}
                  >
                    Print / Save PDF
                  </button>
                </>
              ) : (
                <button
                  className={'btn ' + (voiding ? 'danger' : 'primary')}
                  disabled={busy || (dialog === 'Record payment' && selected.balance <= 0)}
                >
                  {busy
                    ? 'Saving…'
                    : dialog === 'Dispute month'
                      ? 'Send dispute'
                      : dialog === 'Respond to dispute'
                        ? 'Send response'
                        : dialog}
                </button>
              )}
            </div>
          </form>
          {dialog === 'Rent passport' &&
            passport &&
            createPortal(<div className="rent-print">{passport}</div>, document.body)}
        </Modal>
      )}
    </>
  )
}

function Passport({ data, rows }: { data: Data; rows: Row[] }) {
  const { unit } = rows[0]
  const property = data.properties.find((p) => p.id === unit.propertyId)
  const total = rows.reduce((n, r) => n + r.received, 0)
  const range =
    rows.length === 1
      ? label(rows[0].month)
      : label(rows[rows.length - 1].month) + ' – ' + label(rows[0].month)
  return (
    <article className="rent-pass">
      <div className="rent-passhead">
        <div className="rent-between">
          <b>ISOTARA{data.user.demo ? ' · FICTIONAL DEMO' : ''}</b>
          <span>Prepared {label(today())}</span>
        </div>
        <h2>Rent passport</h2>
        <div>{range}</div>
        <Foil />
      </div>
      <div className="rent-passbody">
        <strong>{unit.tenant}</strong>
        <div>
          {property?.name} · {unit.name}
        </div>
        <div>{property?.address}</div>
        <div className="rent-totals">
          <span>
            Rent <b>{dollars(rows.length * unit.rent)}</b>
          </span>
          <span>
            Recorded <b>{dollars(total)}</b>
          </span>
          <span>
            Balance <b>{dollars(rows.length * unit.rent - total)}</b>
          </span>
        </div>
        <p>
          Tenant-selected period · USD · Payments entered by the property owner. Isotara has not independently
          verified these entries. Missing records alone do not establish nonpayment. Totals exclude voids.
        </p>
        {rows
          .slice()
          .reverse()
          .map((r) => (
            <section key={r.month}>
              <div className="rent-between">
                <b>{label(r.month)}</b>
                <b>
                  {recordStatus(r)} · {money(r.received, true)} of {money(unit.rent, true)}
                </b>
              </div>
              {r.payments.map((p) => (
                <p key={p.id}>
                  {label(p.date)} · {p.method} · {money(p.amount, true)}{' '}
                  {p.voidReason && <b> · Voided — {p.voidReason}</b>}
                </p>
              ))}
              {r.disputes.map((d) => (
                <div key={d.id}>
                  <p>
                    <b>
                      {d.response ? 'Tenant dispute' : 'Open dispute'} · {label(d.created)}
                    </b>{' '}
                    — {d.reason}
                  </p>
                  {d.response && (
                    <p>
                      <b>Owner response · {label(d.resolved || '')}</b> — {d.response}
                    </p>
                  )}
                </div>
              ))}
            </section>
          ))}
      </div>
    </article>
  )
}

function Timeline({ rows }: { rows: Row[] }) {
  const recent = rows.slice(0, 12).reverse()
  const [preview, setPreview] = useState('')
  const active = recent.find((r) => r.month === preview) ?? rows[0]
  const monthTitle = (row: Row) =>
    label(row.month) + ' · ' + recordStatus(row) + (row.open ? ' · Open dispute' : '')
  const jump = (month: string) => {
    const section = document.getElementById('rent-' + month)
    section?.focus({ preventScroll: true })
    section?.scrollIntoView({
      block: 'center',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    })
  }
  return (
    <section className="card rent-timeline" aria-label="Payment timeline">
      <div className="rent-between">
        <h2>Payment timeline</h2>
        <span className="muted">
          {recent.length > 1 && label(recent[0].month) + ' – '}{label(rows[0].month)}
        </span>
      </div>
      <div
        className="rent-stops"
        style={{ '--count': recent.length } as CSSProperties}
        onMouseLeave={() => setPreview('')}
        onBlur={() => setPreview('')}
      >
        {recent.map((r, index) => (
          <button
            key={r.month}
            className={'rent-stop ' + r.status}
            style={{ '--delay': index * 55 + 'ms' } as CSSProperties}
            aria-label={'View ' + monthTitle(r) + ', ' + money(r.received, true) + ' recorded'}
            aria-controls={'rent-' + r.month}
            onFocus={() => setPreview(r.month)}
            onMouseEnter={() => setPreview(r.month)}
            onClick={() => jump(r.month)}
          >
            <svg aria-hidden="true" viewBox="0 0 48 48" fill="none" strokeLinecap="round">
              <circle cx="24" cy="24" r="20" stroke="currentColor" strokeOpacity=".24" strokeWidth="3" />
              {r.received > 0 ? (
                <>
                  <circle
                    cx="24" cy="24" r="20" stroke="currentColor" strokeWidth="3" pathLength="1"
                    transform="rotate(-90 24 24)" strokeDasharray={r.received / r.unit.rent + ' 1'}
                    className="rent-arc"
                  />
                  <circle cx="24" cy="24" r="16" fill="currentColor" />
                  <path
                    d={r.balance ? 'M18 24h12' : 'm17 24 5 5 10-11'}
                    stroke="white" strokeWidth="2.8" strokeLinejoin="round"
                  />
                </>
              ) : <circle cx="24" cy="24" r="11" stroke="currentColor" strokeDasharray="1 4" strokeWidth="2" />}
              {r.open && <g>
                <circle cx="40" cy="9" r="8" stroke="white" strokeWidth="2" fill="#794676" />
                <path d="M40 6v3m0 2.6v.1" stroke="white" strokeWidth="1.6" />
              </g>}
            </svg>
            {label(r.month).slice(0, 3)}
          </button>
        ))}
      </div>
      <div className="rent-between rent-readout">
        <span><b>{label(active.month)}</b> · {dollars(active.received)} of {dollars(active.unit.rent)} recorded</span>
        <div>
          {['Paid', 'Partial', 'Unrecorded'].map(status =>
            recent.some(r => r.status === status) && <span className={status} key={status}>{status}</span>
          )}
          {recent.some(r => r.open) && <span>Open dispute</span>}
        </div>
      </div>
    </section>
  )
}

function Foil() {
  const id = useId()
  const gold = 'url(#' + id + ')'
  return (
    <svg viewBox="0 0 150 150" aria-hidden="true" fill="none">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2=".55">
          {['#c69658', '#fff4bf', '#c79350', '#fffbd7', '#f0c472'].map((color, i) => (
            <stop key={color} offset={i / 4} stopColor={color} />
          ))}
        </linearGradient>
      </defs>
      <g stroke={gold} strokeWidth=".7" className="rent-rosette">
        {Array.from({ length: 36 }, (_, i) => (
          <ellipse key={i} cx="75" cy="75" rx="41" ry="65" transform={'rotate(' + i * 5 + ' 75 75)'} />
        ))}
      </g>
      <circle cx="75" cy="75" r="36" stroke={gold} strokeDasharray="1 3" strokeWidth="3" />
      <circle cx="75" cy="75" r="32" stroke={gold} />
      <path fill={gold} d="M75 49Q78 72 99 75Q78 78 75 101Q72 78 51 75Q72 72 75 49Z" />
    </svg>
  )
}
