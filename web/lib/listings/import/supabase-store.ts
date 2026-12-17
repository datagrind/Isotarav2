// ImportStore backed by Postgres through the service-role Supabase client (RLS bypassed).
// Tables and columns: docs/listings/DATA_MODEL.md sections 1.1 to 1.4. The client's default
// schema is `listings`, so `client.from('properties')` is the right call. Every Supabase error
// is rethrown as an Error that names the operation.

import type { ListingsClient } from '../../supabase/service-core.ts'
import type { Market, ParcelSale } from '../types.ts'
import type { ImportStore, PropertyUpsert } from './store.ts'

function fail(operation: string, error: { message: string }): never {
  throw new Error(`${operation} failed: ${error.message}`)
}

export class SupabaseImportStore implements ImportStore {
  private readonly client: ListingsClient

  constructor(client: ListingsClient) {
    this.client = client
  }

  async getMarket(zip: string): Promise<Market | null> {
    const { data, error } = await this.client.from('markets').select('*').eq('zip', zip).maybeSingle()
    if (error) fail('getMarket', error)
    return (data as Market | null) ?? null
  }

  async startRun(adapter: string, zip: string): Promise<string> {
    const { data, error } = await this.client
      .from('import_runs')
      .insert({ adapter, zip, status: 'running' })
      .select('id')
      .single()
    if (error) fail('startRun', error)
    return (data as { id: string }).id
  }

  async finishRun(
    runId: string,
    status: 'succeeded' | 'failed',
    counts: Record<string, number>,
    error?: string,
  ): Promise<void> {
    const result = await this.client
      .from('import_runs')
      .update({ status, counts, error: error ?? null, finished_at: new Date().toISOString() })
      .eq('id', runId)
    if (result.error) fail('finishRun', result.error)
  }

  async findBySource(source: string, sourceRef: string) {
    const { data, error } = await this.client
      .from('properties')
      .select('id, address_slug')
      .eq('source', source)
      .eq('source_ref', sourceRef)
      .maybeSingle()
    if (error) fail('findBySource', error)
    return (data as { id: string; address_slug: string } | null) ?? null
  }

  async findBySlug(state: string, citySlug: string, addressSlug: string) {
    const { data, error } = await this.client
      .from('properties')
      .select('id, source')
      .eq('state', state)
      .eq('city_slug', citySlug)
      .eq('address_slug', addressSlug)
      .maybeSingle()
    if (error) fail('findBySlug', error)
    return (data as { id: string; source: string } | null) ?? null
  }

  async insertProperty(row: PropertyUpsert): Promise<string> {
    const { data, error } = await this.client.from('properties').insert(row).select('id').single()
    if (error) fail('insertProperty', error)
    return (data as { id: string }).id
  }

  async updateProperty(id: string, row: Partial<PropertyUpsert>): Promise<void> {
    const { error } = await this.client.from('properties').update(row).eq('id', id)
    if (error) fail('updateProperty', error)
  }

  async replaceSales(propertyId: string, source: string, sales: ParcelSale[]): Promise<void> {
    const removed = await this.client.from('property_sales').delete().eq('property_id', propertyId).eq('source', source)
    if (removed.error) fail('replaceSales (delete)', removed.error)
    if (sales.length === 0) return
    const rows = sales.map((sale) => ({
      property_id: propertyId,
      sale_date: sale.saleDate,
      price_cents: sale.priceCents,
      doc_type: sale.docType,
      source,
    }))
    const added = await this.client.from('property_sales').insert(rows)
    if (added.error) fail('replaceSales (insert)', added.error)
  }
}
