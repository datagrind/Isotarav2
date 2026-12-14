import { useState, type FormEvent } from 'react'
import { ArrowDownLeft, ArrowUpRight, ChevronRight, BookOpen, Download, Plus, Wallet } from 'lucide-react'
import type { ViewProps } from './model.ts'
import { journal, journalCsv, totals, type Entry } from './ledger.ts'
import { Empty, Header, Modal, money, today } from './ui.tsx'
import Statement from './Statement.tsx'
import './books.css'

function dateLabel(value: string) {
  const month = value.length === 7
  return new Date(month ? value + '-01' : value).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: month ? 'long' : 'short',
    year: 'numeric',
    day: month ? undefined : 'numeric',
  })
}

function exportRows(rows: Entry[], period: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob(['\uFEFF', journalCsv(rows)], { type: 'text/csv;charset=utf-8' }))
  link.download = 'isotara-' + (period || 'all') + '.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 10000)
}

function Amount({ row }: { row: Entry }) {
  const formatted = money(row.amount, true)
  return row.kind === 'Reversed' ? (
    <s className="muted">{formatted}</s>
  ) : row.kind === 'Expense' ? (
    <>−{formatted}</>
  ) : (
    <span className="books-credit">+{formatted}</span>
  )
}

function Details({ row, close }: { row: Entry; close: () => void }) {
  const receipt = row.receipt
  return (
    <Modal title={receipt ? 'Rent receipt' : 'Expense details'} onClose={close}>
      <div className="stack">
        <div className="books-amount">
          <Amount row={row} />
        </div>
        {receipt?.voidReason && (
          <div className="error">Reversed and excluded from totals. {receipt.voidReason}</div>
        )}
        <dl className="books-detail">
          <dt>{receipt ? 'Received' : 'Paid'}</dt>
          <dd>{dateLabel(row.date)}</dd>
          <dt>Property</dt>
          <dd>{row.property}</dd>
          <dt>Category</dt>
          <dd>{row.category}</dd>
          {receipt && (
            <>
              <dt>Unit</dt>
              <dd>{row.unit?.name}</dd>
              <dt>Tenant</dt>
              <dd>{row.unit?.tenant}</dd>
              <dt>Rent month</dt>
              <dd>{dateLabel(receipt.month)}</dd>
              <dt>Method</dt>
              <dd>{receipt.method}</dd>
              <dt>Recorded</dt>
              <dd>
                {new Date(receipt.created).toLocaleString('en-US', {
                  timeZone: 'America/Los_Angeles',
                  dateStyle: 'medium',
                  timeStyle: 'short',
                })}{' '}
                PT
              </dd>
            </>
          )}
          {row.note && (
            <>
              <dt>Note</dt>
              <dd>{row.note}</dd>
            </>
          )}
          <dt>Reference</dt>
          <dd>{row.id}</dd>
        </dl>
      </div>
    </Modal>
  )
}

export default function Books({ data, focus, act, go }: ViewProps) {
  const day = today()
  const current = day.slice(0, 7)
  const [period, setPeriod] = useState(current)
  const [property, setProperty] = useState(data.properties.some((p) => p.id === focus) ? focus : '')
  const [kind, setKind] = useState('All')
  const [selected, setSelected] = useState('')
  const [review, setReview] = useState(false)
  const [adding, setAdding] = useState(focus === 'new')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const rows = journal(data, period, property)
  const { income, expenses, net } = totals(rows)
  const visible = rows.filter((r) => kind === 'All' || kind === r.kind)
  const detail = rows.find((r) => r.id === selected)
  const months = new Set([
    current,
    ...data.payments.map((r) => r.date.slice(0, 7)),
    ...data.expenses.map((r) => r.date.slice(0, 7)),
  ])
  const years = new Set([...months].map((m) => m.slice(0, 4)))
  const propertyOptions = data.properties.map((p) => (
    <option key={p.id} value={p.id}>
      {p.name}
    </option>
  ))

  function close() {
    if (!busy) {
      setAdding(false)
      setError('')
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = new FormData(event.currentTarget)
    const date = String(form.get('date'))
    const propertyId = String(form.get('property'))
    setBusy(true)
    setError('')
    try {
      await act(
        {
          type: 'expense',
          propertyId,
          date,
          amount: Math.round(Number(form.get('amount')) * 100),
          category: String(form.get('category')),
          note: String(form.get('note')),
        },
        'Expense recorded',
      )
      if (!date.startsWith(period)) setPeriod(date.slice(0, 7))
      if (property && property !== propertyId) setProperty(propertyId)
      setKind('All')
      setAdding(false)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save expense.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Header title="Accounting" subtitle="Track cash received and expenses paid.">
        <button className="btn" onClick={() => setReview(true)}>
          <BookOpen />
          Month in review
        </button>
        <button className="btn" disabled={!visible.length} onClick={() => exportRows(visible, period)}>
          <Download size={16} />
          Export CSV
        </button>
        <button className="btn primary" onClick={() => setAdding(true)}>
          <Plus size={17} />
          Add expense
        </button>
      </Header>
      <div className="stack books">
        <div className="books-controls">
          <select aria-label="Property" value={property} onChange={(e) => setProperty(e.target.value)}>
            <option value="">All properties</option>
            {propertyOptions}
          </select>
          <select aria-label="Reporting period" value={period} onChange={(e) => setPeriod(e.target.value)}>
            <option value="">All time</option>
            {[...years]
              .sort()
              .reverse()
              .map((y) => (
                <option key={y}>{y}</option>
              ))}
            {[...months]
              .sort()
              .reverse()
              .map((m) => (
                <option key={m} value={m}>
                  {dateLabel(m)}
                </option>
              ))}
          </select>
        </div>
        <section className="books-summary" aria-label="Cash basis summary">
          {(
            [
              ['Income', income, ArrowDownLeft, 'Income'],
              ['Expenses', expenses, ArrowUpRight, 'Expense'],
              ['Net cash flow', net, Wallet, 'All'],
            ] as const
          ).map(([label, amount, Icon, filter]) => (
            <button key={label} className="card" onClick={() => setKind(filter)}>
              <span>
                <Icon size={18} />
                {label}
              </span>
              <strong>{money(amount, true)}</strong>
            </button>
          ))}
        </section>
        <section className="card books-journal">
          <div className="books-heading">
            <h2>
              Transactions <span className="muted">({visible.length})</span>
            </h2>
            <select aria-label="Transaction type" value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="All">All types</option>
              <option>Income</option>
              <option value="Expense">Expenses</option>
              <option>Reversed</option>
            </select>
          </div>
          {visible.length === 0 ? (
            <Empty
              title="No matching transactions"
              detail="Try another period, property or transaction type."
            />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Description</th>
                    <th>Property</th>
                    <th>Type</th>
                    <th>Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((row) => (
                    <tr key={row.id} onClick={() => setSelected(row.id)}>
                      <td>{dateLabel(row.date)}</td>
                      <td>
                        <button className="books-link" onClick={() => setSelected(row.id)}>
                          {row.unit?.tenant || row.category}
                          <span className="muted">
                            {row.receipt ? 'Rent · ' + row.receipt.method : row.note}
                          </span>
                        </button>
                      </td>
                      <td>
                        {row.property}
                        {row.unit && <span className="muted">{row.unit.name}</span>}
                      </td>
                      <td>
                        <span
                          className={
                            'pill ' +
                            (row.kind === 'Income' ? 'green' : row.kind === 'Expense' ? 'amber' : '')
                          }
                        >
                          {row.kind}
                        </span>
                      </td>
                      <td>
                        <Amount row={row} />
                        <ChevronRight size={15} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
      {review && (
        <Statement
          data={data}
          initialMonth={period.length === 7 ? period : current}
          initialProperty={property}
          close={() => setReview(false)}
        />
      )}
      {detail && <Details row={detail} close={() => setSelected('')} />}
      {adding && (
        <Modal title="Add expense" onClose={close}>
          {!data.properties.length ? (
            <div className="stack">
              <p>Add a property before recording expenses.</p>
              <button className="btn primary" onClick={() => go('Properties', 'new')}>
                Add property
              </button>
            </div>
          ) : (
            <form className="stack" onSubmit={save}>
              <label className="field">
                Property
                <select required name="property" defaultValue={property || data.properties[0].id}>
                  {propertyOptions}
                </select>
              </label>
              <div className="fields">
                <label className="field">
                  Amount ($)
                  <input
                    required
                    name="amount"
                    type="number"
                    min="0.01"
                    max="999999999.99"
                    step="0.01"
                    placeholder="0.00"
                    inputMode="decimal"
                  />
                </label>
                <label className="field">
                  Date paid
                  <input required name="date" type="date" defaultValue={day} max={day} />
                </label>
              </div>
              <label className="field">
                Category
                <input
                  required
                  name="category"
                  list="books-categories"
                  maxLength={60}
                  placeholder="Choose or type a category"
                />
              </label>
              <datalist id="books-categories">
                {[
                  ...new Set([
                    'Maintenance',
                    'Utilities',
                    'Insurance',
                    'Taxes',
                    'Management',
                    'Supplies',
                    'Other',
                    ...data.expenses.map((r) => r.category),
                  ]),
                ].map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
              <label className="field">
                Note (optional)
                <textarea
                  name="note"
                  rows={3}
                  maxLength={2000}
                  placeholder="Vendor, invoice number or other details"
                />
              </label>
              {error && (
                <div role="alert" className="error">
                  {error}
                </div>
              )}
              <div className="actions">
                <button type="button" className="btn" disabled={busy} onClick={close}>
                  Cancel
                </button>
                <button className="btn primary" disabled={busy}>
                  {busy ? 'Saving…' : 'Save expense'}
                </button>
              </div>
            </form>
          )}
        </Modal>
      )}
    </>
  )
}
