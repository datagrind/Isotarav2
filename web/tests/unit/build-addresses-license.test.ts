import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DuckDBInstance } from '@duckdb/node-api'
import { LEFT_OUT_REASON_SQL, OPEN_LICENSES, leftOutSql } from '../../scripts/addresses/build-lib.ts'

// One row per kind of record the build can meet: [label, dataset, licence tag, number of sources].
const RECORDS: [string, string | null, string | null, number | null][] = [
  ['open tag', 'NAD', 'LicenseRef-Public-Domain-US', 1],
  ['attribution tag', 'us/ca/city_of_x', 'CC-BY-4.0', 1],
  ['custom terms', 'us/ca/los_angeles', 'LicenseRef-Proprietary', 1],
  ['custom terms, approved dataset', 'us/ca/santa_cruz', 'LicenseRef-Proprietary', 1],
  ['a tag no release has used yet', 'us/xx/new', 'ODbL-1.0', 1],
  ['no licence tag', 'us/xx/untagged', null, 1],
  ['two sources', 'NAD', 'LicenseRef-Public-Domain-US', 2],
  ['no source at all', null, null, null],
]

async function run(allowed: string[]): Promise<{ kept: string[]; out: Record<string, string> }> {
  const instance = await DuckDBInstance.create(':memory:')
  const conn = await instance.connect()
  try {
    const sqlText = (value: string | null) => (value === null ? 'NULL' : `'${value.replaceAll("'", "''")}'`)
    const values = RECORDS.map(([label, dataset, license, nsrc]) => `(${sqlText(label)}, ${sqlText(dataset)}, ${sqlText(license)}, ${nsrc ?? 'NULL'})`).join(', ')
    await conn.run(`CREATE TABLE raw_st AS SELECT * FROM (VALUES ${values}) t(label, src_dataset, src_license, nsrc)`)
    const kept = await conn.runAndReadAll(`SELECT label FROM raw_st WHERE NOT ${leftOutSql(allowed)} ORDER BY label`)
    const out = await conn.runAndReadAll(`SELECT label, ${LEFT_OUT_REASON_SQL} FROM raw_st WHERE ${leftOutSql(allowed)} ORDER BY label`)
    return {
      kept: kept.getRows().map((row) => String(row[0])),
      out: Object.fromEntries(out.getRows().map((row) => [String(row[0]), String(row[1])])),
    }
  } finally {
    conn.closeSync()
  }
}

test('the build keeps only records with one source and an open licence tag', async () => {
  const { kept, out } = await run([])
  assert.deepEqual(kept, ['attribution tag', 'open tag'])
  assert.deepEqual(out, {
    'a tag no release has used yet': 'ODbL-1.0',
    'custom terms': 'LicenseRef-Proprietary',
    'custom terms, approved dataset': 'LicenseRef-Proprietary',
    'no licence tag': 'no licence',
    'no source at all': 'more than one source',
    'two sources': 'more than one source',
  })
})

test('a dataset named in sources-allowed.json is kept whatever its tag; nothing else changes', async () => {
  const { kept, out } = await run(['us/ca/santa_cruz'])
  assert.deepEqual(kept, ['attribution tag', 'custom terms, approved dataset', 'open tag'])
  assert.equal(out['custom terms'], 'LicenseRef-Proprietary')
  assert.equal(out['no source at all'], 'more than one source')
  assert.equal(Object.keys(out).length, 5)
})

test('every record is either kept or left out, never both and never neither', async () => {
  for (const allowed of [[], ['NAD'], ['us/xx/new', "o'hare"]]) {
    const { kept, out } = await run(allowed)
    assert.equal(kept.length + Object.keys(out).length, RECORDS.length)
  }
})

test('the open tags are the six of release 2026-12-16.0; the custom-terms tag is not among them', () => {
  assert.equal(OPEN_LICENSES.length, 6)
  assert.ok(!OPEN_LICENSES.includes('LicenseRef-Proprietary'))
})
