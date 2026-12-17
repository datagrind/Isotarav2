// Import public parcel data into Listings.
//
//   node scripts/import.ts --adapter sample --zip 95610 [--dry-run]
//
// --dry-run runs the whole pipeline against an in-memory store seeded with the 95610 market and
// needs no database. Without it the import writes through the service-role Supabase client
// (NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY; read from web/.env.local when present).
// A sample (fictional) adapter is refused unless the Supabase URL is a local development stack.

import { parseArgs } from 'node:util'
import { isLocalSupabase } from '../lib/listings/config.ts'
import { getAdapter, listAdapterIds } from '../lib/listings/import/adapter.ts'
import { MemoryImportStore } from '../lib/listings/import/memory-store.ts'
import { runImport } from '../lib/listings/import/run.ts'
import type { ImportStore } from '../lib/listings/import/store.ts'

const USAGE = 'Usage: node scripts/import.ts --adapter <id> --zip <zip> [--dry-run]'

function fail(message: string, usage = false): never {
  console.error(message)
  if (usage) console.error(USAGE)
  process.exit(1)
}

try {
  process.loadEnvFile(new URL('../.env.local', import.meta.url))
} catch {
  // No .env.local: the environment may already be set, or --dry-run needs none.
}

let args
try {
  args = parseArgs({
    options: {
      adapter: { type: 'string' },
      zip: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
    },
    strict: true,
    allowPositionals: false,
  }).values
} catch (error) {
  fail(error instanceof Error ? error.message : String(error), true)
}

if (!args.adapter || !args.zip) fail('Both --adapter and --zip are required.', true)
if (!/^\d{5}$/.test(args.zip)) fail(`--zip must be 5 digits, got "${args.zip}".`, true)

let adapter
try {
  adapter = getAdapter(args.adapter)
} catch {
  fail(`Unknown adapter "${args.adapter}". Known adapters: ${listAdapterIds().join(', ')}.`, true)
}

const dryRun = args['dry-run']
if (adapter.sample && !dryRun && !isLocalSupabase()) {
  fail(
    `Refusing to import: "${adapter.id}" is a sample adapter (fictional homes) and NEXT_PUBLIC_SUPABASE_URL is not a local Supabase. ` +
      'Fictional homes must never be loaded into a hosted project. Start the local stack (npm run db:start) and point the URL at it, or use --dry-run.',
  )
}

try {
  let store: ImportStore
  if (dryRun) {
    store = new MemoryImportStore([
      { zip: '95610', city: 'Citrus Heights', city_slug: 'citrus-heights', state: 'CA', county: 'Sacramento', active: true },
    ])
  } else {
    const { createServiceClient } = await import('../lib/supabase/service-core.ts')
    const { SupabaseImportStore } = await import('../lib/listings/import/supabase-store.ts')
    store = new SupabaseImportStore(createServiceClient())
  }
  const { runId, counts } = await runImport({ adapter, zip: args.zip, store, log: (line) => console.error(line) })
  console.log(
    `${dryRun ? 'Dry run (memory store, nothing written)' : 'Import finished'}: adapter ${adapter.id}, ZIP ${args.zip}, run ${runId}`,
  )
  console.log(
    `seen ${counts.seen}, inserted ${counts.inserted}, updated ${counts.updated}, adopted ${counts.adopted}, skipped ${counts.skipped}, sales ${counts.sales}`,
  )
} catch (error) {
  fail(`Import failed: ${error instanceof Error ? error.message : String(error)}`)
}
