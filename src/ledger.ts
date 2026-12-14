import type { Data, Payment, Unit } from './model.ts'

export type Entry = {
  id: string
  date: string
  propertyId: string
  property: string
  kind: 'Income' | 'Expense' | 'Reversed'
  category: string
  amount: number
  note: string
  receipt?: Payment
  unit?: Unit
}

type Records = Pick<Data, 'properties' | 'units' | 'payments' | 'expenses'>

// The posting date is the cash date, even for rent covering a different month.
export function journal(data: Records, period = '', propertyId = '') {
  const names = new Map(data.properties.map((p) => [p.id, p.name]))
  const units = new Map(data.units.map((u) => [u.id, u]))
  const rows: Entry[] = []
  for (const receipt of data.payments) {
    const unit = units.get(receipt.unitId)
    if (!unit) continue
    const { id, date, amount, note } = receipt
    rows.push({
      id,
      date,
      amount,
      note,
      unit,
      receipt,
      propertyId: unit.propertyId,
      property: names.get(unit.propertyId) ?? 'Unknown property',
      category: 'Rent',
      kind: receipt.voidReason ? 'Reversed' : 'Income',
    })
  }
  for (const expense of data.expenses) {
    rows.push({ ...expense, kind: 'Expense', property: names.get(expense.propertyId) ?? 'Unknown property' })
  }
  return rows
    .reverse()
    .filter((row) => row.date.startsWith(period) && (!propertyId || row.propertyId === propertyId))
    .sort((a, b) => b.date.localeCompare(a.date))
}

export function totals(rows: Entry[]) {
  let income = 0
  let expenses = 0
  for (const row of rows) {
    if (row.kind === 'Income') income += row.amount
    if (row.kind === 'Expense') expenses += row.amount
  }
  return { income, expenses, net: income - expenses }
}

function cell(value: string | undefined) {
  const text = value ?? ''
  const prefix = /^\s*[=+@-]|^[\t\r\n]/.test(text) ? "'" : ''
  return '"' + prefix + text.replaceAll('"', '""') + '"'
}

export function journalCsv(rows: Entry[]) {
  const header =
    'Date,Type,Property,Unit,Tenant,Category,Rent month,Method,Original USD,Net USD,Note,Reversal reason,ID'
  return [
    header,
    ...rows.map((row) => {
      const net = row.kind === 'Reversed' ? 0 : row.kind === 'Expense' ? -row.amount : row.amount
      return [
        cell(row.date),
        cell(row.kind),
        cell(row.property),
        cell(row.unit?.name),
        cell(row.unit?.tenant),
        cell(row.category),
        cell(row.receipt?.month),
        cell(row.receipt?.method),
        (row.amount / 100).toFixed(2),
        (net / 100).toFixed(2),
        cell(row.note),
        cell(row.receipt?.voidReason),
        cell(row.id),
      ].join(',')
    }),
  ].join('\r\n')
}
