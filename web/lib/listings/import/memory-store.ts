// In-memory ImportStore: unit tests and `import.ts --dry-run`. It enforces the same two unique
// keys as the database so a runner bug that would collide in Postgres collides here too.

import { randomUUID } from 'node:crypto'
import type { Market, ParcelSale } from '../types.ts'
import type { ImportStore, PropertyUpsert } from './store.ts'

export type MemoryProperty = PropertyUpsert & { id: string }
export type MemorySale = ParcelSale & { source: string }
export type MemoryRun = {
  id: string
  adapter: string
  zip: string
  status: 'running' | 'succeeded' | 'failed'
  counts: Record<string, number>
  error: string | null
}

export class MemoryImportStore implements ImportStore {
  private readonly markets: Map<string, Market>
  private readonly rows = new Map<string, MemoryProperty>()
  private readonly saleRows = new Map<string, MemorySale[]>()
  private readonly runRows = new Map<string, MemoryRun>()

  constructor(markets: Array<Omit<Market, 'created_at'> & { created_at?: string }> = []) {
    this.markets = new Map(
      markets.map((market) => [market.zip, { ...market, created_at: market.created_at ?? '2026-12-01T00:00:00Z' }]),
    )
  }

  // --- reads for tests ---------------------------------------------------------

  properties(): MemoryProperty[] {
    return [...this.rows.values()]
  }

  property(id: string): MemoryProperty | undefined {
    return this.rows.get(id)
  }

  sales(propertyId: string): MemorySale[] {
    return this.saleRows.get(propertyId) ?? []
  }

  runs(): MemoryRun[] {
    return [...this.runRows.values()]
  }

  // --- ImportStore ---------------------------------------------------------------

  async getMarket(zip: string): Promise<Market | null> {
    return this.markets.get(zip) ?? null
  }

  async startRun(adapter: string, zip: string): Promise<string> {
    const id = randomUUID()
    this.runRows.set(id, { id, adapter, zip, status: 'running', counts: {}, error: null })
    return id
  }

  async finishRun(
    runId: string,
    status: 'succeeded' | 'failed',
    counts: Record<string, number>,
    error?: string,
  ): Promise<void> {
    const run = this.runRows.get(runId)
    if (!run) throw new Error(`finishRun: no run ${runId}`)
    run.status = status
    run.counts = { ...counts }
    run.error = error ?? null
  }

  async findBySource(source: string, sourceRef: string) {
    for (const row of this.rows.values()) {
      if (row.source === source && row.source_ref === sourceRef) return { id: row.id, address_slug: row.address_slug }
    }
    return null
  }

  async findBySlug(state: string, citySlug: string, addressSlug: string) {
    for (const row of this.rows.values()) {
      if (row.state === state && row.city_slug === citySlug && row.address_slug === addressSlug) {
        return { id: row.id, source: row.source }
      }
    }
    return null
  }

  async insertProperty(row: PropertyUpsert): Promise<string> {
    this.assertUnique(row, null)
    const id = randomUUID()
    this.rows.set(id, { ...row, id })
    return id
  }

  async updateProperty(id: string, row: Partial<PropertyUpsert>): Promise<void> {
    const current = this.rows.get(id)
    if (!current) throw new Error(`updateProperty: no property ${id}`)
    const next = { ...current, ...row }
    this.assertUnique(next, id)
    this.rows.set(id, next)
  }

  async replaceSales(propertyId: string, source: string, sales: ParcelSale[]): Promise<void> {
    const kept = this.sales(propertyId).filter((sale) => sale.source !== source)
    this.saleRows.set(propertyId, [...kept, ...sales.map((sale) => ({ ...sale, source }))])
  }

  private assertUnique(row: PropertyUpsert, selfId: string | null): void {
    for (const other of this.rows.values()) {
      if (other.id === selfId) continue
      if (other.state === row.state && other.city_slug === row.city_slug && other.address_slug === row.address_slug) {
        throw new Error(`unique violation: address slug ${row.address_slug} is taken`)
      }
      if (row.source_ref !== null && other.source === row.source && other.source_ref === row.source_ref) {
        throw new Error(`unique violation: (${row.source}, ${row.source_ref}) already exists`)
      }
    }
  }
}
