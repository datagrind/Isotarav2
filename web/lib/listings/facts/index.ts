// The computed public-data slots of the property page, in display order.
//
// Two are real: `tract_stats` (Census tract statistics from the American Community Survey, read
// from per-county files in the object store) and `flood_zone` (FEMA flood zone, asked live by
// coordinate). The others are "planned": a label and one line on what they will show, never a number.
//
// A provider returns a FactValue ({ text, detail?, items?, source, asOf }) built only from the named
// public data, or null when it has nothing for that home; a slot with no value shows nothing.
// `loadFactSlots` loads the available providers in parallel; a provider that throws gives no value.
// components/listings/property/FactSlots.tsx renders the result with its source.
import type { FactKey, FactValue, Property } from '../types.ts'
import { acsProvider } from './acs.ts'
import { floodProvider } from './flood.ts'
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
  acsProvider,
  floodProvider,
  planned('nearby_places', 'Nearby places', 'The nearest schools, grocery stores and parks, from open map data.'),
  planned('building_size', 'Building size', 'The approximate ground area of the building, from open map data.'),
  planned(
    'school_district',
    'School district',
    'The school district this address belongs to, from public school district boundary maps.',
  ),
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
    factProviders.map(async (provider) => {
      let value: FactValue | null = null
      if (provider.status === 'available') {
        try {
          value = await provider.load(property)
        } catch {
          value = null
        }
      }
      return { key: provider.key, label: provider.label, summary: provider.summary, status: provider.status, value }
    }),
  )
}
