// Provider for `flood_zone`: FEMA National Flood Hazard Layer, asked live by coordinate. Best effort:
// when FEMA does not answer in time, there is no value.
import type { FactValue, Property } from '../types.ts'
import type { FactProvider } from './provider.ts'

const ENDPOINT = 'https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28/query'

export interface FloodOptions {
  fetch?: typeof fetch
  now?: () => Date
  timeoutMs?: number
}

type Attributes = { FLD_ZONE?: unknown; ZONE_SUBTY?: unknown; SFHA_TF?: unknown }

export function floodUrl(lat: number, lng: number): string {
  const query = [
    'f=json',
    `geometry=${lng.toFixed(5)},${lat.toFixed(5)}`,
    'geometryType=esriGeometryPoint',
    'inSR=4326',
    'spatialRel=esriSpatialRelIntersects',
    'outFields=FLD_ZONE,ZONE_SUBTY,SFHA_TF',
    'returnGeometry=false',
  ]
  return `${ENDPOINT}?${query.join('&')}`
}

/** The text and detail for one mapped zone; null when there is nothing to say. */
export function describeZone(attributes: Attributes): { text: string; detail?: string } | null {
  const zone = typeof attributes.FLD_ZONE === 'string' ? attributes.FLD_ZONE.trim() : ''
  const sub = typeof attributes.ZONE_SUBTY === 'string' ? attributes.ZONE_SUBTY.toUpperCase() : ''
  if (zone === '' || zone === 'AREA NOT INCLUDED' || zone === 'OPEN WATER') return null
  if (attributes.SFHA_TF === 'T') {
    return {
      text: `Zone ${zone}, special flood hazard area`,
      detail: 'FEMA maps this location inside a special flood hazard area: a 1% or greater chance of flooding in any year.',
    }
  }
  if (zone === 'X') {
    if (sub.includes('0.2 PCT')) {
      return {
        text: 'Zone X, moderate flood hazard',
        detail: 'Outside the special flood hazard area; a 0.2% chance of flooding in any year.',
      }
    }
    if (sub.includes('LEVEE')) return { text: 'Zone X, reduced flood risk due to a levee' }
    return { text: 'Zone X, minimal flood hazard', detail: 'Outside the special flood hazard area.' }
  }
  if (zone === 'D') return { text: 'Zone D, flood hazard not determined' }
  return { text: `Zone ${zone}` }
}

function validPoint(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= 17 &&
    lat <= 72 &&
    lng >= -180 &&
    lng <= -64
  )
}

export function createFloodProvider(options: FloodOptions = {}): FactProvider {
  const timeoutMs = options.timeoutMs ?? 1500
  return {
    key: 'flood_zone',
    label: 'Flood zone',
    status: 'available',
    summary: 'The flood zone of this address, from FEMA flood maps.',
    async load(property: Property): Promise<FactValue | null> {
      try {
        if (process.env.LISTINGS_FLOOD_ZONE === '0') return null
        const { lat, lng } = property
        if (!validPoint(lat, lng)) return null
        const doFetch = options.fetch ?? fetch
        const response = await doFetch(floodUrl(lat as number, lng as number), {
          signal: AbortSignal.timeout(timeoutMs),
          next: { revalidate: 2592000 },
        } as RequestInit)
        if (response.status !== 200) return null
        const body = (await response.json()) as { error?: unknown; features?: unknown } | null
        if (!body || typeof body !== 'object' || body.error !== undefined || !Array.isArray(body.features)) return null
        const all: Attributes[] = []
        for (const feature of body.features as ({ attributes?: unknown } | null)[]) {
          const attributes = feature?.attributes
          if (attributes && typeof attributes === 'object') all.push(attributes as Attributes)
        }
        const chosen = all.find((a) => a.SFHA_TF === 'T') ?? all[0]
        if (!chosen) return null
        const described = describeZone(chosen)
        if (!described) return null
        const now = options.now ? options.now() : new Date()
        return { ...described, source: 'FEMA National Flood Hazard Layer', asOf: now.toISOString().slice(0, 10) }
      } catch {
        return null
      }
    },
  }
}

export const floodProvider = createFloodProvider()
