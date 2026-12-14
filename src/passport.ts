// Only these fields leave the projected tenant record in a signed copy.
export type Passport = {
  version: 1
  issued: string
  demo: boolean
  tenant: string
  address: string
  property: string
  unit: string
  monthlyRent: number
  from: string
  to: string
  payments: { month: string; date: string; amount: number; method: string; voidReason?: string }[]
  disputes: { month: string; reason: string; created: string; response?: string; resolved?: string }[]
}
