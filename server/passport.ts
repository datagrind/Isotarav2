import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Data } from '../src/model.ts'
import type { Passport } from '../src/passport.ts'

const calendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})
const month = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/

function buildPayload(data: Data, from: string, to: string): Passport {
  const now = new Date()
  const unit = data.units[0]
  if (data.user.role !== 'tenant' || data.units.length !== 1 || !unit?.linked || !unit.tenant)
    throw new Error('Only tenants with a linked lease can create a passport.')
  const property = data.properties.find((p) => p.id === unit.propertyId)
  if (!property || !unit.start || !unit.end || !Number.isSafeInteger(unit.rent) || unit.rent <= 0)
    throw new Error('A complete lease is required.')
  if (typeof from !== 'string' || typeof to !== 'string' || !month.test(from) || !month.test(to) || from > to)
    throw new Error('Choose a valid range of months.')
  if (from < unit.start.slice(0, 7) || to > unit.end.slice(0, 7) || to > calendar.format(now).slice(0, 7))
    throw new Error('Choose months within your lease up to the current month.')

  const covered = (row: { unitId: string; month: string }) =>
    row.unitId === unit.id && row.month >= from && row.month <= to
  // Select each public field explicitly, even when the tenant view already hides notes.
  return {
    version: 1,
    issued: now.toISOString(),
    demo: data.user.demo,
    tenant: unit.tenant,
    address: property.address,
    property: property.name,
    unit: unit.name,
    monthlyRent: unit.rent,
    from,
    to,
    payments: data.payments
      .filter(covered)
      .sort(
        (a, b) =>
          a.month.localeCompare(b.month) ||
          a.date.localeCompare(b.date) ||
          a.created.localeCompare(b.created),
      )
      .map(({ month, date, amount, method, voidReason }) => ({
        month,
        date,
        amount,
        method,
        ...(voidReason !== undefined && { voidReason }),
      })),
    disputes: data.disputes
      .filter(covered)
      .sort((a, b) => a.month.localeCompare(b.month) || a.created.localeCompare(b.created))
      .map(({ month, reason, created, response, resolved }) => ({
        month,
        reason,
        created,
        ...(response !== undefined && { response }),
        ...(resolved !== undefined && { resolved }),
      })),
  }
}

export function createSigner(db: DatabaseSync) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS passport_keys (id INTEGER PRIMARY KEY CHECK(id=1), private_key BLOB NOT NULL)',
  )
  const query = db.prepare('SELECT private_key FROM passport_keys WHERE id=1')
  if (!query.get()) {
    const { privateKey } = generateKeyPairSync('ed25519')
    // If two server processes initialize concurrently, both use the first committed key.
    db.prepare('INSERT OR IGNORE INTO passport_keys VALUES (1,?)').run(
      privateKey.export({ type: 'pkcs8', format: 'der' }),
    )
  }
  const privateKey = createPrivateKey({
    key: Buffer.from(query.get()!.private_key as Uint8Array),
    type: 'pkcs8',
    format: 'der',
  })
  const spki = createPublicKey(privateKey).export({ type: 'spki', format: 'der' }).toString('base64')
  return {
    publicKey: () => spki,
    sign(data: Data, from: string, to: string) {
      const payload = buildPayload(data, from, to)
      const signature = sign(null, Buffer.from(JSON.stringify(payload)), privateKey).toString('base64')
      return { payload, signature }
    },
  }
}
