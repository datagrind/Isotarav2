// The contract of one computed public-data fact (docs/listings/SPEC.md section 4.6).
import type { FactKey, FactValue, Property } from '../types.ts'

export interface FactProvider {
  key: FactKey
  label: string
  /** Phase 1: every provider is 'planned'. */
  status: 'planned' | 'available'
  /** One line on what the slot will show, and the public data it is expected to use. */
  summary: string
  load(property: Property): Promise<FactValue | null>
}
