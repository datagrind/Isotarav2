// The narrow persistence interface the import runner uses, so the same runner works against
// Postgres (SupabaseImportStore) and against memory (MemoryImportStore: tests and --dry-run).

import type { Market, ParcelSale, PropertyType } from '../types.ts'

/** The `listings.properties` columns an import sets (snake_case, as in the table). */
export type PropertyUpsert = {
  zip: string
  state: string
  city: string
  city_slug: string
  address_line: string
  unit: string | null
  address_slug: string
  county: string | null
  apn: string | null
  lat: number | null
  lng: number | null
  property_type: PropertyType
  beds: number | null
  baths: number | null
  sqft: number | null
  lot_sqft: number | null
  year_built: number | null
  source: string
  source_ref: string | null
  source_updated_at: string | null
  is_sample: boolean
}

export interface ImportStore {
  getMarket(zip: string): Promise<Market | null>
  /** Opens an `import_runs` row with status `running` and returns its id. */
  startRun(adapter: string, zip: string): Promise<string>
  finishRun(
    runId: string,
    status: 'succeeded' | 'failed',
    counts: Record<string, number>,
    error?: string,
  ): Promise<void>
  findBySource(source: string, sourceRef: string): Promise<{ id: string; address_slug: string } | null>
  findBySlug(state: string, citySlug: string, addressSlug: string): Promise<{ id: string; source: string } | null>
  /** Returns the new property id. */
  insertProperty(row: PropertyUpsert): Promise<string>
  updateProperty(id: string, row: Partial<PropertyUpsert>): Promise<void>
  /** Replaces the property's sales that carry `source` with `sales`. */
  replaceSales(propertyId: string, source: string, sales: ParcelSale[]): Promise<void>
}
