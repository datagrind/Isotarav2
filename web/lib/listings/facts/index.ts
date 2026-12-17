// The five computed fact slots of the property page. In Phase 1 every slot is "planned": it
// shows a label and one line on what it will show, and never a number or an estimate.
//
// To add a real provider later: set its `status` to 'available' and implement `load(property)`
// so it returns a FactValue ({ text, detail?, source, asOf }) built from the named public data,
// or null when it has nothing for that home. `loadFactSlots` then returns the value, and
// components/listings/property/FactSlots.tsx renders it with its source; no page change is
// needed. A provider must only return values it computed from real data.
import type { FactKey, FactValue, Property } from '../types.ts'
import type { FactProvider } from './provider.ts'

export type { FactProvider } from './provider.ts'

const planned = (key: FactKey, label: string, summary: string): FactProvider => ({
  key,
  label,
  status: 'planned',
  summary,
  async load() {
    return null
  },
})

export const factProviders: FactProvider[] = [
  planned(
    'rent_estimate',
    'Rent estimate',
    'What homes like this rent for, worked out from public rent data for the area.',
  ),
  planned(
    'price_estimate',
    'Price estimate',
    'A value range for this home, worked out from its public sale record and nearby recorded sales.',
  ),
  planned(
    'school_district',
    'School district',
    'The school district this address belongs to, from public school district boundary maps.',
  ),
  planned('flood_zone', 'Flood zone', 'The flood zone of this address, from FEMA flood maps.'),
  planned(
    'nearby_sales',
    'Nearby sales',
    'Recent sales close to this home, from county public records.',
  ),
]

export type FactSlot = {
  key: FactKey
  label: string
  summary: string
  status: 'planned' | 'available'
  value: FactValue | null
}

export async function loadFactSlots(property: Property): Promise<FactSlot[]> {
  return Promise.all(
    factProviders.map(async (provider) => ({
      key: provider.key,
      label: provider.label,
      summary: provider.summary,
      status: provider.status,
      value: provider.status === 'available' ? await provider.load(property) : null,
    })),
  )
}
