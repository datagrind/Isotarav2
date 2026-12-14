import { randomUUID } from 'node:crypto'
import type { Action, Data, Unit } from '../src/model.ts'

type User = Data['user']
const localDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

function field(value: string, label: string, max = 2000, optional = false) {
  if (typeof value !== 'string' || (!optional && !value.trim())) throw new Error(`Enter ${label}.`)
  if (value.length > max) throw new Error(`Shorten ${label} to ${max} characters or fewer.`)
  return value.trim()
}

function amount(value: number) {
  if (!Number.isSafeInteger(value) || value <= 0 || value > 99_999_999_999) {
    throw new Error('Enter a positive amount below $1 billion with up to two decimal places.')
  }
  return value
}

function date(value: string, today?: string) {
  if (
    typeof value !== 'string' ||
    !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value
  ) {
    throw new Error('Enter a valid date.')
  }
  if (today && value > today) throw new Error('Choose today or an earlier date.')
  return value
}

function period(unit: Unit, month: string, today: string) {
  if (
    !unit.start ||
    !unit.end ||
    typeof month !== 'string' ||
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
    month < unit.start.slice(0, 7) ||
    month > unit.end.slice(0, 7) ||
    month > today.slice(0, 7)
  ) {
    throw new Error('Choose a lease month up to and including this month.')
  }
  return month
}

function find<T extends { id: string }>(rows: T[], id: string, name: string) {
  const record = rows.find((row) => row.id === id)
  if (!record) throw new Error(`Select an existing ${name}.`)
  return record
}

function checkAccess(data: Data, user: User, tenantUnitId: string) {
  if (user.role === 'owner') return
  if (user.role !== 'tenant' || !tenantUnitId || !data.units.some((unit) => unit.id === tenantUnitId)) {
    throw new Error('No linked unit found. Contact the property owner.')
  }
}

export function project(data: Data, user: User, tenantUnitId: string): Data {
  checkAccess(data, user, tenantUnitId)
  if (user.role === 'owner') return { ...data, user }
  const unit = find(data.units, tenantUnitId, 'unit')
  const own = (row: { unitId: string }) => row.unitId === unit.id
  return {
    user,
    units: [unit],
    properties: data.properties.filter((p) => p.id === unit.propertyId),
    payments: data.payments.filter(own).map((p) => ({ ...p, note: '' })),
    expenses: [],
    disputes: data.disputes.filter(own),
    tickets: data.tickets.filter((t) => own(t) && !t.ownerOnly),
    messages: data.messages.filter(own),
  }
}

export function mutate(data: Data, user: User, tenantUnitId: string, action: Action): void {
  checkAccess(data, user, tenantUnitId)
  if (!action || typeof action !== 'object') throw new Error('Choose a valid action.')
  const tenant = user.role === 'tenant'
  if (tenant && !['dispute', 'ticket', 'updateTicket', 'message', 'read'].includes(action.type)) {
    throw new Error('Only the property owner can do that.')
  }
  function unitFor(id: string) {
    if (tenant && id !== tenantUnitId) throw new Error('Select your linked unit.')
    return find(data.units, id, 'unit')
  }

  const now = new Date()
  const created = now.toISOString()
  const today = localDay.format(now)
  const author = user.name
  const id = randomUUID()
  switch (action.type) {
    case 'property': {
      const { image } = action
      if (!Number.isInteger(image) || image < 0 || image > 5) throw new Error('Choose a property photo.')
      data.properties.push({
        id,
        name: field(action.name, 'a property name', 120),
        address: field(action.address, 'an address', 300),
        image,
      })
      break
    }
    case 'unit': {
      const propertyId = find(data.properties, action.propertyId, 'property').id
      const name = field(action.name, 'a unit name', 100)
      if (
        data.units.some((u) => u.propertyId === propertyId && u.name.toLowerCase() === name.toLowerCase())
      ) {
        throw new Error('This property already has a unit with that name.')
      }
      data.units.push({ id, propertyId, name, tenant: '', rent: 0, start: '', end: '', linked: false })
      break
    }
    case 'lease': {
      const unit = unitFor(action.unitId)
      if (unit.start || unit.tenant || unit.linked) throw new Error('This unit already has a lease.')
      const start = date(action.start)
      const end = date(action.end)
      if (end < start) throw new Error('The lease end must be on or after its start.')
      Object.assign(unit, {
        start,
        end,
        tenant: field(action.tenant, 'a tenant name', 120),
        rent: amount(action.rent),
      })
      break
    }
    case 'payment': {
      const unit = unitFor(action.unitId)
      const month = period(unit, action.month, today)
      const paid = data.payments.reduce(
        (total, p) => (p.unitId === unit.id && p.month === month && !p.voidReason ? total + p.amount : total),
        0,
      )
      const cents = amount(action.amount)
      if (cents > unit.rent - paid) throw new Error('Payment exceeds the remaining rent for this month.')
      data.payments.push({
        id,
        unitId: unit.id,
        month,
        amount: cents,
        date: date(action.date, today),
        created,
        method: field(action.method, 'a payment method', 60),
        note: field(action.note, 'a note', 2000, true),
      })
      break
    }
    case 'void': {
      const payment = find(data.payments, action.paymentId, 'payment')
      if (payment.voidReason) throw new Error('This payment is already void.')
      payment.voidReason = field(action.reason, 'a reason for voiding the payment')
      break
    }
    case 'expense': {
      const propertyId = find(data.properties, action.propertyId, 'property').id
      data.expenses.push({
        id,
        propertyId,
        date: date(action.date, today),
        amount: amount(action.amount),
        category: field(action.category, 'a category', 60),
        note: field(action.note, 'a note', 2000, true),
      })
      break
    }
    case 'dispute': {
      if (!tenant) throw new Error('Only a tenant can open a dispute.')
      const unit = unitFor(action.unitId)
      const month = period(unit, action.month, today)
      if (data.disputes.some((d) => d.unitId === unit.id && d.month === month && !d.resolved)) {
        throw new Error('A dispute is already open for this month.')
      }
      data.disputes.push({
        id,
        unitId: unit.id,
        month,
        reason: field(action.reason, 'a reason for the dispute'),
        created,
      })
      break
    }
    case 'resolve': {
      const dispute = find(data.disputes, action.disputeId, 'dispute')
      if (dispute.resolved) throw new Error('This dispute has already been resolved.')
      dispute.response = field(action.response, 'a response')
      dispute.resolved = created
      break
    }
    case 'ticket': {
      const { unitId, priority } = action
      if (tenant || unitId !== '') {
        if (unitFor(unitId).propertyId !== action.propertyId)
          throw new Error('Choose a unit at this property.')
      }
      const propertyId = find(data.properties, action.propertyId, 'property').id
      if (!['Normal', 'High', 'Urgent'].includes(priority)) throw new Error('Choose a priority.')
      // A vacant unit's repair notes must stay private if the unit is rented later.
      const ownerOnly = !unitId || !unitFor(unitId).tenant
      data.tickets.push({
        ownerOnly,
        id,
        propertyId,
        unitId,
        priority,
        created,
        author,
        status: 'Open',
        updates: [],
        title: field(action.title, 'a title', 160),
        description: field(action.description, 'a description'),
      })
      break
    }
    case 'updateTicket': {
      const ticket = find(
        data.tickets.filter((t) => !tenant || (!t.ownerOnly && t.unitId === tenantUnitId)),
        action.ticketId,
        'request',
      )
      const { status } = action
      if (!['Open', 'In progress', 'Completed'].includes(status)) throw new Error('Choose a valid status.')
      if (tenant && status !== ticket.status) throw new Error('Only the owner can change request status.')
      const text = field(action.text, 'an update', 2000, status !== ticket.status)
      ticket.status = status
      ticket.updates.push({ author, date: created, text: text || `Changed status to ${status}.` })
      break
    }
    case 'message': {
      const unit = unitFor(action.unitId)
      if (!unit.tenant) throw new Error('Add a lease before sending a message.')
      const unitId = unit.id
      data.messages.push({
        id,
        unitId,
        text: field(action.text, 'a message'),
        created,
        author,
        role: user.role,
        read: false,
      })
      break
    }
    case 'read': {
      const unitId = unitFor(action.unitId).id
      for (const message of data.messages) {
        if (message.unitId === unitId && message.role !== user.role) message.read = true
      }
      break
    }
    default:
      throw new Error('Choose a valid action.')
  }
}
