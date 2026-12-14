export type Role = 'owner' | 'tenant'
export type Property = { id: string; name: string; address: string; image: number }
export type Unit = {
  id: string
  propertyId: string
  name: string
  tenant: string
  rent: number
  start: string
  end: string
  linked: boolean
}
export type Payment = {
  id: string
  unitId: string
  month: string
  amount: number
  date: string
  method: string
  note: string
  created: string
  voidReason?: string
}
export type Expense = {
  id: string
  propertyId: string
  date: string
  amount: number
  category: string
  note: string
}
export type Dispute = {
  id: string
  unitId: string
  month: string
  reason: string
  created: string
  response?: string
  resolved?: string
}
export type TicketStatus = 'Open' | 'In progress' | 'Completed'
export type Ticket = {
  ownerOnly?: boolean
  id: string
  propertyId: string
  unitId: string
  title: string
  description: string
  priority: 'Normal' | 'High' | 'Urgent'
  status: TicketStatus
  created: string
  author: string
  updates: { author: string; text: string; date: string }[]
}
export type Message = {
  id: string
  unitId: string
  text: string
  created: string
  author: string
  role: Role
  read: boolean
}
export type Data = {
  user: { name: string; email: string; role: Role; demo: boolean }
  properties: Property[]
  units: Unit[]
  payments: Payment[]
  expenses: Expense[]
  disputes: Dispute[]
  tickets: Ticket[]
  messages: Message[]
}
export type Action =
  | { type: 'property'; name: string; address: string; image: number }
  | { type: 'unit'; propertyId: string; name: string }
  | { type: 'lease'; unitId: string; tenant: string; rent: number; start: string; end: string }
  | { type: 'invite'; unitId: string }
  | {
      type: 'payment'
      unitId: string
      month: string
      amount: number
      date: string
      method: string
      note: string
    }
  | { type: 'void'; paymentId: string; reason: string }
  | { type: 'expense'; propertyId: string; date: string; amount: number; category: string; note: string }
  | { type: 'dispute'; unitId: string; month: string; reason: string }
  | { type: 'resolve'; disputeId: string; response: string }
  | {
      type: 'ticket'
      propertyId: string
      unitId: string
      title: string
      description: string
      priority: Ticket['priority']
    }
  | { type: 'updateTicket'; ticketId: string; text: string; status: TicketStatus }
  | { type: 'message'; unitId: string; text: string }
  | { type: 'read'; unitId: string }
export type Page =
  | 'Overview'
  | 'Properties'
  | 'Tenants'
  | 'Rent roll'
  | 'Maintenance'
  | 'Messages'
  | 'Accounting'
  | 'Rent history'
  | 'My home'
export type ViewProps = {
  data: Data
  go: (page: Page, id?: string) => void
  focus: string
  act: (action: Action, success?: string) => Promise<{ invite?: string }>
  toast: (text: string) => void
}
