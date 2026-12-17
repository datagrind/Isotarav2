// Idempotent fixtures for local development and browser tests.
//
//   node scripts/seed-dev.ts
//
// Refuses to run unless NEXT_PUBLIC_SUPABASE_URL is a local stack. Needs at least 12 homes in
// ZIP 95610 (the import task provides them). Everything it creates has a fixed id, and it only
// inserts what is missing, so running it again changes nothing (a seeded active listing that has
// expired is renewed, which is the one exception).

import { deflateSync, crc32 } from 'node:zlib'
import { isLocalSupabase, PHOTO_BUCKET } from '../lib/listings/config.ts'
import { createServiceClient } from '../lib/supabase/service-core.ts'

try {
  process.loadEnvFile(new URL('../.env.local', import.meta.url))
} catch {
  // No .env.local: rely on the environment.
}

if (!isLocalSupabase()) {
  console.error(
    'seed-dev: refusing to run. NEXT_PUBLIC_SUPABASE_URL is not a local Supabase stack ' +
      `(got ${process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'nothing'}). This script only seeds a local database.`,
  )
  process.exit(1)
}

const db = createServiceClient()
const DAY = 86_400_000
const created: string[] = []
const present: string[] = []

/** Fixed, recognisable ids: 5eed0000-0000-4000-8000-0000000000NN. */
function seedId(n: number): string {
  return `5eed0000-0000-4000-8000-${String(n).padStart(12, '0')}`
}

function fail(message: string): never {
  console.error(`seed-dev: ${message}`)
  process.exit(1)
}

function must<T>(result: { data: T; error: { message: string } | null }, what: string): T {
  if (result.error) fail(`${what}: ${result.error.message}`)
  return result.data
}

/** Insert rows that do not exist yet (by the given conflict column); never updates an existing row. */
async function insertMissing(table: string, rows: Record<string, unknown>[], onConflict: string, label: string) {
  const keys = rows.map((row) => String(row[onConflict]))
  const existing = must(await db.from(table).select(onConflict).in(onConflict, keys), `read ${table}`) as unknown as Record<string, string>[]
  const have = new Set(existing.map((row) => String(row[onConflict])))
  const missing = rows.filter((row) => !have.has(String(row[onConflict])))
  if (missing.length) must(await db.from(table).insert(missing), `insert ${table}`)
  if (missing.length) created.push(`${missing.length} ${label}`)
  if (have.size) present.push(`${have.size} ${label}`)
}

// --- users ----------------------------------------------------------------------------------

async function ensureUser(email: string, name: string): Promise<string> {
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 })
    if (error) fail(`list users: ${error.message}`)
    const found = data.users.find((user) => user.email === email)
    if (found) {
      present.push(`user ${email}`)
      return found.id
    }
    if (data.users.length < 200) break
  }
  const { data, error } = await db.auth.admin.createUser({
    email,
    password: 'listings-dev-1',
    email_confirm: true,
    user_metadata: { name },
  })
  if (error || !data.user) fail(`create user ${email}: ${error?.message}`)
  created.push(`user ${email}`)
  return data.user.id
}

// --- a small PNG encoder (no dependencies) ----------------------------------------------------

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length, 0)
  head.write(type, 4, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0)
  return Buffer.concat([head, data, crc])
}

const GREENS = [
  [0x10, 0x3d, 0x32],
  [0x16, 0x62, 0x48],
  [0xf4, 0xf6, 0xf2],
]

/** A soft diagonal gradient through the brand greens. `phase` shifts it so two photos differ. */
function gradientPng(width: number, height: number, phase: number): Buffer {
  const stride = width * 3 + 1
  const raw = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0 // filter type: none
    for (let x = 0; x < width; x++) {
      const t = Math.min(1, Math.max(0, (x / width) * 0.6 + (y / height) * 0.4 + phase))
      const scaled = t * (GREENS.length - 1)
      const index = Math.min(GREENS.length - 2, Math.floor(scaled))
      const mix = scaled - index
      const offset = y * stride + 1 + x * 3
      for (let channel = 0; channel < 3; channel++) {
        raw[offset + channel] = Math.round(GREENS[index][channel] * (1 - mix) + GREENS[index + 1][channel] * mix)
      }
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bit depth
  header[9] = 2 // colour type: RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

// --- seed -----------------------------------------------------------------------------------

const ownerId = await ensureUser('owner@example.test', 'Olive Owner')
const renterId = await ensureUser('renter@example.test', 'Remy Renter')

const homes = must(
  await db.from('properties').select('id, address_line, address_slug').eq('zip', '95610').order('address_slug').limit(40),
  'read properties',
) as { id: string; address_line: string; address_slug: string }[]
if (homes.length < 12) {
  fail(`needs at least 12 homes in ZIP 95610 (found ${homes.length}). Run the import first, or insert fixture homes.`)
}

type Fixture = { n: number; short: string; kind: 'rent' | 'sale'; price: number; beds: number; baths: number; sqft: number; title: string }
const active: Fixture[] = [
  { n: 1, short: 'seedr001', kind: 'rent', price: 1450, beds: 1, baths: 1, sqft: 640, title: 'Sunny one bedroom near the park' },
  { n: 2, short: 'seedr002', kind: 'rent', price: 1895, beds: 2, baths: 1, sqft: 900, title: 'Two bedroom with a fenced yard' },
  { n: 3, short: 'seedr003', kind: 'rent', price: 2400, beds: 3, baths: 2, sqft: 1320, title: 'Three bedroom family home' },
  { n: 4, short: 'seedr004', kind: 'rent', price: 3200, beds: 4, baths: 2.5, sqft: 1880, title: 'Four bedroom with a double garage' },
  { n: 5, short: 'seeds005', kind: 'sale', price: 289000, beds: 2, baths: 1, sqft: 980, title: 'Starter home, owner selling' },
  { n: 6, short: 'seeds006', kind: 'sale', price: 465000, beds: 3, baths: 2, sqft: 1500, title: 'Updated three bedroom, no agent fees' },
  { n: 7, short: 'seeds007', kind: 'sale', price: 749000, beds: 4, baths: 3, sqft: 2300, title: 'Four bedroom on a quiet cul-de-sac' },
]

const now = Date.now()
const listingRows: Record<string, unknown>[] = active.map((f, i) => ({
  id: seedId(100 + f.n),
  short_id: f.short,
  property_id: homes[i].id,
  kind: f.kind,
  status: 'active',
  price_cents: f.price * 100,
  beds: f.beds,
  baths: f.baths,
  sqft: f.sqft,
  title: f.title,
  description: `${f.title}. Seed data for local development.`,
  available_on: new Date(now + 14 * DAY).toISOString().slice(0, 10),
  posted_by: ownerId,
  source: 'user',
  published_at: new Date(now - (8 - f.n) * DAY).toISOString(),
  expires_at: new Date(now + 60 * DAY).toISOString(),
}))
listingRows.push(
  {
    id: seedId(108), short_id: 'seedp008', property_id: homes[7].id, kind: 'rent', status: 'paused', price_cents: 175000,
    beds: 2, baths: 1, title: 'Paused two bedroom', description: 'Paused: must not be public.', posted_by: ownerId,
    source: 'user', published_at: new Date(now - 10 * DAY).toISOString(), expires_at: new Date(now + 50 * DAY).toISOString(),
  },
  {
    id: seedId(109), short_id: 'seedx009', property_id: homes[8].id, kind: 'rent', status: 'active', price_cents: 165000,
    beds: 2, baths: 1, title: 'Expired two bedroom', description: 'Expired: must not be public.', posted_by: ownerId,
    source: 'user', published_at: new Date(now - 70 * DAY).toISOString(), expires_at: new Date(now - 10 * DAY).toISOString(),
  },
)
await insertMissing('listings', listingRows, 'id', 'listings')

// Keep the seeded active listings public: renew one that has run out.
const renewal = must(
  await db
    .from('listings')
    .update({ expires_at: new Date(now + 60 * DAY).toISOString() })
    .in('id', active.map((f) => seedId(100 + f.n)))
    .lt('expires_at', new Date(now + DAY).toISOString())
    .select('id'),
  'renew listings',
) as { id: string }[]
if (renewal.length) created.push(`${renewal.length} listings renewed`)

await insertMissing(
  'listing_contacts',
  listingRows.map((row, i) => ({
    listing_id: row.id,
    name: i % 2 ? 'Olive Owner' : 'Olive (owner)',
    email: 'owner@example.test',
    phone: '555-0100',
  })),
  'listing_id',
  'listing contacts',
)

// Two photos on each of two listings (the first rental and the first home for sale).
const photoRows: Record<string, unknown>[] = []
const uploads: { path: string; png: Buffer }[] = []
for (const [index, f] of [active[0], active[4]].entries()) {
  for (const sort of [1, 2]) {
    const path = `${ownerId}/seed-${f.short}-${sort}.png`
    uploads.push({ path, png: gradientPng(1200, 800, (index * 2 + sort) * 0.07 - 0.14) })
    photoRows.push({
      id: seedId(200 + index * 2 + sort),
      listing_id: seedId(100 + f.n),
      storage_path: path,
      width: 1200,
      height: 800,
      alt: sort === 1 ? 'Front of the home' : 'Living room',
      sort,
      uploaded_by: ownerId,
    })
  }
}
const stored = must(await db.storage.from(PHOTO_BUCKET).list(ownerId, { limit: 100 }), 'list storage') as { name: string }[]
const storedNames = new Set(stored.map((file) => file.name))
let uploaded = 0
for (const { path, png } of uploads) {
  if (storedNames.has(path.slice(ownerId.length + 1))) continue
  const { error } = await db.storage.from(PHOTO_BUCKET).upload(path, png, { contentType: 'image/png' })
  if (error) fail(`upload ${path}: ${error.message}`)
  uploaded++
}
if (uploaded) created.push(`${uploaded} photo files`)
else present.push(`${uploads.length} photo files`)
await insertMissing('listing_photos', photoRows, 'id', 'photo rows')

// Managed rentals for owner@example.test: not yet published.
await insertMissing(
  'managed_rentals',
  [
    {
      id: seedId(301), owner_user_id: ownerId, source_ref: 'isotara-demo-1', property_name: 'Demo Duplex', address_line: '1 Demo Lane',
      unit_label: 'A', city: 'Citrus Heights', state: 'CA', zip: '95610', monthly_rent_cents: 210000, beds: 2, baths: 1, sqft: 850,
      available_on: new Date(now + 30 * DAY).toISOString().slice(0, 10),
    },
    {
      id: seedId(302), owner_user_id: ownerId, source_ref: 'isotara-demo-2', property_name: 'Demo Duplex', address_line: '1 Demo Lane',
      unit_label: 'B', city: 'Citrus Heights', state: 'CA', zip: '95610', monthly_rent_cents: 225000, beds: 3, baths: 2, sqft: 1100,
      available_on: new Date(now + 45 * DAY).toISOString().slice(0, 10),
    },
  ],
  'source_ref',
  'managed rentals',
)

// A pending claim by renter@example.test on a home with no listing, with owner details filled in.
const claimHome = homes[9]
await insertMissing(
  'owner_claims',
  [{ id: seedId(401), property_id: claimHome.id, user_id: renterId, status: 'pending', method: 'postcard' }],
  'id',
  'pending claims',
)
await insertMissing(
  'property_owner_details',
  [
    {
      claim_id: seedId(401), description: 'Re-roofed in 2022, new water heater. Details are shown only after the claim is verified.',
      beds: 3, baths: 2, sqft: 1450, features: ['Fenced yard', 'Solar panels', 'Covered patio'],
    },
  ],
  'claim_id',
  'owner details',
)

// --- summary --------------------------------------------------------------------------------

const publicNow = must(
  await db.from('public_listings').select('short_id').like('short_id', 'seed%'),
  'read public listings',
) as { short_id: string }[]
const hidden = must(await db.from('listings').select('short_id, status, expires_at').in('short_id', ['seedp008', 'seedx009']), 'read hidden') as {
  short_id: string
}[]
console.log(`created: ${created.length ? created.join(', ') : 'nothing (already seeded)'}`)
if (present.length) console.log(`already present: ${present.join(', ')}`)
console.log(`users:   owner@example.test, renter@example.test (password listings-dev-1)`)
console.log(`public:  ${publicNow.length} seeded listings are publicly visible (${publicNow.map((row) => row.short_id).sort().join(' ')})`)
console.log(`hidden:  ${hidden.length} seeded listings are paused or expired (${hidden.map((row) => row.short_id).sort().join(' ')})`)
console.log(`claim:   pending claim by renter@example.test on ${claimHome.address_line}, details not visible`)
