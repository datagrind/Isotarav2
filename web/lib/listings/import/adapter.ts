// Parcel source adapters: how public parcel data gets into Listings.
//
// An adapter is the ONLY place a new county data source is added. It reads one source (a county
// assessor export, an open-data API, a sample file) and yields `ParcelRecord`s for one ZIP.
//
// Rules for every adapter:
//   - Drop owner names, mailing addresses and every other person-identifying field BEFORE yielding.
//     `ParcelRecord` has no owner field by design (decision D7), and `normaliseParcel` rebuilds each
//     record from an allow-list, but the adapter is the first line of defence: never carry the data.
//   - Give every parcel a stable `sourceRef` (the source's own id). Re-imports match on
//     (adapter id, sourceRef), so the same parcel must always get the same one.
//   - Do not use MLS/IDX data or anything scraped from other listing sites.
//   - Set `sample: true` only for fictional data. The import CLI refuses to load a sample adapter
//     into a database that is not the local development stack.
//
// To register an adapter: write `lib/listings/import/<id>.ts` exporting a `ParcelSourceAdapter`,
// import it below and add it to `ADAPTERS`. Then run `npm run import -- --adapter <id> --zip <zip>`.

import type { ParcelRecord } from '../types.ts'
import { sampleAdapter } from './sample.ts'

export interface ParcelSourceAdapter {
  /** Stable id. Stored as `properties.source`, so it must never change once data is imported. */
  id: string
  label: string
  /** True for fictional data. Rows are stored with `is_sample = true`. */
  sample?: boolean
  fetch(opts: { zip: string }): AsyncIterable<ParcelRecord>
}

const ADAPTERS: readonly ParcelSourceAdapter[] = [sampleAdapter]

export function listAdapterIds(): string[] {
  return ADAPTERS.map((adapter) => adapter.id)
}

export function getAdapter(id: string): ParcelSourceAdapter {
  const adapter = ADAPTERS.find((candidate) => candidate.id === id)
  if (!adapter) {
    throw new Error(`Unknown import adapter "${id}". Known adapters: ${listAdapterIds().join(', ')}.`)
  }
  return adapter
}
