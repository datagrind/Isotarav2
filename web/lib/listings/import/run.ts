// The import runner. Reads parcels from an adapter and writes them through an ImportStore.
//
// Identity is (source = adapter.id, source_ref). A parcel seen before is updated in place and keeps
// its address slug, so URLs never change on re-import. A new parcel whose slug is already held by a
// home that someone created by posting a listing (source `user`) ADOPTS that row, keeping its id so
// the listings attached to it stay attached. Any other slug clash gets -2, -3, … Running the same
// import twice therefore inserts nothing the second time.

import { addressSlug, uniqueSlug } from '../slug.ts'
import type { ParcelSourceAdapter } from './adapter.ts'
import { normaliseParcel } from './normalise.ts'
import type { ImportStore, PropertyUpsert } from './store.ts'

export type ImportCounts = {
  seen: number
  inserted: number
  updated: number
  adopted: number
  skipped: number
  sales: number
}

export type ImportOptions = {
  adapter: ParcelSourceAdapter
  zip: string
  store: ImportStore
  log?: (line: string) => void
}

export async function runImport(opts: ImportOptions): Promise<{ runId: string; counts: ImportCounts }> {
  const { adapter, zip, store } = opts
  const log = opts.log ?? (() => {})

  const market = await store.getMarket(zip)
  if (!market) throw new Error(`No market for ZIP ${zip}. Add it to listings.markets first.`)
  if (!market.active) throw new Error(`The market for ZIP ${zip} is not active.`)

  const runId = await store.startRun(adapter.id, zip)
  const counts: ImportCounts = { seen: 0, inserted: 0, updated: 0, adopted: 0, skipped: 0, sales: 0 }
  const isSample = adapter.sample === true

  try {
    for await (const raw of adapter.fetch({ zip })) {
      counts.seen += 1
      const parsed = normaliseParcel(raw, zip)
      if (!parsed.ok) {
        counts.skipped += 1
        log(`skipped: ${parsed.reason}`)
        continue
      }
      const parcel = parsed.value

      // City, state, city slug and county come from the market, never from the record.
      const facts: Omit<PropertyUpsert, 'address_slug'> = {
        zip,
        state: market.state,
        city: market.city,
        city_slug: market.city_slug,
        address_line: parcel.addressLine,
        unit: parcel.unit,
        county: market.county,
        apn: parcel.apn,
        lat: parcel.lat,
        lng: parcel.lng,
        property_type: parcel.propertyType,
        beds: parcel.beds,
        baths: parcel.baths,
        sqft: parcel.sqft,
        lot_sqft: parcel.lotSqft,
        year_built: parcel.yearBuilt,
        source: adapter.id,
        source_ref: parcel.sourceRef,
        source_updated_at: parcel.sourceUpdatedAt,
        is_sample: isSample,
      }

      let propertyId: string
      const existing = await store.findBySource(adapter.id, parcel.sourceRef)
      if (existing) {
        // address_slug is deliberately not part of the update.
        await store.updateProperty(existing.id, facts)
        propertyId = existing.id
        counts.updated += 1
      } else {
        let base: string
        try {
          base = addressSlug(parcel.addressLine, parcel.unit)
        } catch (error) {
          counts.skipped += 1
          log(`skipped: ${parcel.sourceRef}: ${error instanceof Error ? error.message : String(error)}`)
          continue
        }
        const holder = await store.findBySlug(market.state, market.city_slug, base)
        if (holder && holder.source === 'user') {
          await store.updateProperty(holder.id, facts)
          propertyId = holder.id
          counts.adopted += 1
        } else {
          const taken = new Set<string>()
          let slug = base
          if (holder) {
            taken.add(base)
            for (;;) {
              slug = uniqueSlug(base, taken)
              if (!(await store.findBySlug(market.state, market.city_slug, slug))) break
              taken.add(slug)
            }
          }
          propertyId = await store.insertProperty({ ...facts, address_slug: slug })
          counts.inserted += 1
        }
      }

      await store.replaceSales(propertyId, adapter.id, parcel.sales)
      counts.sales += parcel.sales.length
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    try {
      await store.finishRun(runId, 'failed', { ...counts }, message)
    } catch (finishError) {
      log(`could not record the failure: ${finishError instanceof Error ? finishError.message : String(finishError)}`)
    }
    throw error
  }

  await store.finishRun(runId, 'succeeded', { ...counts })
  return { runId, counts }
}
