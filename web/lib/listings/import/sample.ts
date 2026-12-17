// The `sample` adapter: fictional homes from data/sample/95610-parcels.json, for local development.
// Invented streets, invented sales, no people. Rows are stored with is_sample = true.

import { readFileSync } from 'node:fs'
import type { ParcelRecord } from '../types.ts'
import type { ParcelSourceAdapter } from './adapter.ts'

const SAMPLE_FILE = new URL('../../../data/sample/95610-parcels.json', import.meta.url)

type SampleFile = { notice?: string; zip: string; parcels: ParcelRecord[] }

function readSample(): SampleFile {
  return JSON.parse(readFileSync(SAMPLE_FILE, 'utf8')) as SampleFile
}

export const sampleAdapter: ParcelSourceAdapter = {
  id: 'sample',
  label: 'Fictional sample homes (local development only)',
  sample: true,
  async *fetch(opts: { zip: string }): AsyncIterable<ParcelRecord> {
    const file = readSample()
    if (file.zip !== opts.zip) return
    for (const parcel of file.parcels) yield parcel
  },
}
