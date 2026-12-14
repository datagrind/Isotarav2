import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Printer } from 'lucide-react'
import type { Data } from './model.ts'
import { journal, totals } from './ledger.ts'
import { Modal, money, today } from './ui.tsx'

function Skyline() {
  return (
    <svg aria-hidden="true" width="260" height="115" viewBox="0 0 260 115">
      <circle fill="#f6d390" cx="191" cy="50" r="28" />
      <path fill="#76a58c" d="M0 115Q58 99 118 67T260 45V115Z" />
      <path fill="#478166" d="M0 115Q50 45 145 78T260 65V115Z" />
      <g fill="#eae8c8">
        <path d="M136 87V58L151 45L166 58V94Z" />
        <path d="M166 58H197V92H166" fill="#bbccb0" />
        <path d="M151 45H182L197 58H166Z" fill="#d79860" />
        <path fill="#184837" d="M148 72H155V89H148ZM173 64H178V71H173ZM184 64H189V71H184Z" />
      </g>
      <path fill="#1b543f" d="M27 115Q83 61 160 86T260 83V115Z" />
      <path
        fill="#0c342a"
        d="M84 115L212 80Q210 37 219 34Q228 37 226 76L232 74Q230 48 237 46Q245 48 243 71L260 65V115Z"
      />
    </svg>
  )
}

type Props = { data: Data; initialMonth: string; initialProperty: string; close: () => void }

export default function Statement({ data, initialMonth, initialProperty, close }: Props) {
  const [month, setMonth] = useState(initialMonth)
  const [property, setProperty] = useState(initialProperty)
  const day = today()
  const valid = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month) && month <= day.slice(0, 7)
  const title = valid
    ? new Date(month + '-01').toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    : ''
  const rows = journal(data, month, property)
  const { income, expenses, net } = totals(rows)
  const categories = new Map<string, number>()
  for (const row of rows) {
    if (row.kind === 'Expense') categories.set(row.category, (categories.get(row.category) ?? 0) + row.amount)
  }
  const payments = new Map<string, number>()
  for (const p of data.payments) {
    if (!p.voidReason && p.month === month) payments.set(p.unitId, (payments.get(p.unitId) ?? 0) + p.amount)
  }
  const properties = data.properties.filter((p) => !property || p.id === property)
  const leases = properties.flatMap((p) =>
    data.units
      .filter(
        (u) =>
          u.propertyId === p.id &&
          u.start &&
          u.start.slice(0, 7) <= month &&
          (!u.end || u.end.slice(0, 7) >= month),
      )
      .map((u) => ({ ...u, property: p.name, paid: payments.get(u.id) ?? 0 })),
  )
  const expected = leases.reduce((sum, u) => sum + u.rent, 0)
  const recorded = leases.reduce((sum, u) => sum + u.paid, 0)
  const report = (
    <article className="statement">
      <header>
        <Skyline />
        <div>
          <b>Isotara · Month in review</b>
          <h2>{title}</h2>
          {property ? properties[0]?.name : 'All properties'}
          {data.user.demo && <small>Fictional demo</small>}
        </div>
      </header>
      <div className="statement-cash">
        <div>
          Cash received<strong>{money(income, true)}</strong>
        </div>
        <div>
          Expenses paid<strong>{money(expenses, true)}</strong>
        </div>
        <div>
          Net cash flow<strong>{money(net, true)}</strong>
        </div>
      </div>
      <h3>Expenses by category</h3>
      {!expenses && <p>No expenses recorded.</p>}
      {[...categories]
        .sort((a, b) => b[1] - a[1])
        .map(([name, value]) => (
          <div key={name} className="statement-category">
            {name}
            <div>
              <span style={{ width: (value / expenses) * 100 + '%' }} />
            </div>
            <strong>{money(value, true)}</strong>
          </div>
        ))}
      <h3>Rent roll</h3>
      {leases.length ? (
        <>
          <p>
            {money(recorded)} of {money(expected)} recorded for {title}, regardless of payment date.
          </p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Property / Unit</th>
                  <th>Expected</th>
                  <th>Recorded</th>
                  <th>Balance</th>
                </tr>
              </thead>
              <tbody>
                {leases.map((u) => (
                  <tr key={u.id}>
                    <td>
                      {u.property} · {u.name}
                      <span>{u.tenant}</span>
                    </td>
                    <td>{money(u.rent)}</td>
                    <td>{money(u.paid)}</td>
                    <td>{money(u.rent - u.paid)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td>Total</td>
                  <td>{money(expected)}</td>
                  <td>{money(recorded)}</td>
                  <td>{money(expected - recorded)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      ) : (
        <p>No active leases this month.</p>
      )}
      <footer>
        Prepared {day} · USD · Cash flow uses transaction dates. All totals exclude reversed receipts.
      </footer>
    </article>
  )

  return (
    <Modal title="Month in review" onClose={close} wide>
      <div className="statement-options">
        <input
          type="month"
          aria-label="Statement month"
          min="1000-01"
          max={day.slice(0, 7)}
          value={month}
          onChange={(e) => setMonth(e.target.value)}
        />
        <select
          aria-label="Statement property"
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
        <button className="btn primary" disabled={!valid} onClick={() => window.print()}>
          <Printer />
          Print / Save PDF
        </button>
      </div>
      {valid ? (
        <>
          {report}
          {createPortal(<div className="statement-print">{report}</div>, document.body)}
        </>
      ) : (
        <p role="alert" className="error">
          Choose the current month or an earlier month.
        </p>
      )}
    </Modal>
  )
}
