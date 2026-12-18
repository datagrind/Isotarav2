// Reading an address file (ADDRESS_FILES.md section 5.6) by range requests: the footer once (kept
// in memory), then one row group per read. Parquet is decoded with `hyparquet`; zstd comes from
// `node:zlib`. Nothing here imports Next.js.

import { zstdDecompressSync } from 'node:zlib'
import { parquetMetadata, parquetReadObjects } from 'hyparquet'
import type { AsyncBuffer, FileMetaData } from 'hyparquet'
import type { S3Client } from './s3.ts'
import { storeClient } from './store.ts'

/** One address row as stored in the file. */
export interface FileRow {
  k: string
  number: string
  street: string
  zip: string
  lat_e6: number
  lon_e6: number
  units: number
  tract6: string
  src: string
}

const COLUMNS = ['k', 'number', 'street', 'zip', 'lat_e6', 'lon_e6', 'units', 'tract6', 'src']
const FOOTER_READ = 64 * 1024
export const MAX_CACHED_FOOTERS = 600

export interface RowGroupInfo {
  index: number
  /** Index of the group's first row in the file. */
  firstRow: number
  rows: number
  min: string
  max: string
  /** Byte range of the whole group, end exclusive. */
  start: number
  end: number
}

export interface Footer {
  key: string
  size: number
  metadata: FileMetaData
  groups: RowGroupInfo[]
  /** The whole file, kept only when it fitted in the footer read. */
  whole: Uint8Array | null
}

const footers = new Map<string, Promise<Footer | null>>()
let rowGroupReads = 0

export function resetFooters(): void {
  footers.clear()
}

/** Row groups fetched or served from a kept small file since the last call of resetRowGroupReads. */
export function rowGroupReadCount(): number {
  return rowGroupReads
}

export function resetRowGroupReads(): void {
  rowGroupReads = 0
}

function toBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer
}

function text(value: unknown): string {
  if (typeof value === 'string') return value
  if (value instanceof Uint8Array) return new TextDecoder().decode(value)
  return ''
}

function groupInfos(metadata: FileMetaData): RowGroupInfo[] {
  const out: RowGroupInfo[] = []
  let firstRow = 0
  metadata.row_groups.forEach((group, index) => {
    const rows = Number(group.num_rows)
    let start = Number.POSITIVE_INFINITY
    let end = 0
    let min = ''
    let max = ''
    for (const column of group.columns) {
      const meta = column.meta_data
      if (!meta) throw new Error('column without metadata')
      const first = Number(meta.dictionary_page_offset || meta.data_page_offset)
      start = Math.min(start, first)
      end = Math.max(end, first + Number(meta.total_compressed_size))
      if (meta.path_in_schema[0] === 'k') {
        min = text(meta.statistics?.min_value ?? meta.statistics?.min)
        max = text(meta.statistics?.max_value ?? meta.statistics?.max)
      }
    }
    if (rows > 0 && (min === '' || max === '')) throw new Error('row group without key range')
    out.push({ index, firstRow, rows, min, max, start, end })
    firstRow += rows
  })
  return out
}

async function readFooter(client: S3Client, key: string): Promise<Footer | null> {
  const tail = await client.get(key, { range: { suffix: FOOTER_READ } })
  if (tail === null) return null
  let bytes = tail.bytes
  const size = tail.size ?? bytes.length
  if (bytes.length < 12) throw new Error('file too short')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const magic = view.getUint32(bytes.length - 4, false)
  if (magic !== 0x50415231) throw new Error('not a parquet file')
  const need = view.getUint32(bytes.length - 8, true) + 8
  if (need > size) throw new Error('bad footer length')
  if (bytes.length < need) {
    const head = await client.get(key, { range: { start: size - need, end: size - bytes.length } })
    if (head === null) return null
    const joined = new Uint8Array(need)
    joined.set(head.bytes, 0)
    joined.set(bytes, head.bytes.length)
    bytes = joined
  }
  const metadata = parquetMetadata(toBuffer(bytes))
  return {
    key,
    size,
    metadata,
    groups: groupInfos(metadata),
    whole: size <= FOOTER_READ && tail.bytes.length === size ? tail.bytes : null,
  }
}

/** The footer of an address file, or null when the file does not exist. Cached (600 files, least recently used out). */
export async function openFile(key: string): Promise<Footer | null> {
  const client = storeClient()
  if (!client) return null
  const found = footers.get(key)
  if (found) {
    footers.delete(key)
    footers.set(key, found)
    return found
  }
  const promise = readFooter(client, key)
  footers.set(key, promise)
  promise.then(
    (footer) => {
      // A file that does not exist is not remembered: it may be uploaded later.
      if (footer === null && footers.get(key) === promise) footers.delete(key)
    },
    () => {
      if (footers.get(key) === promise) footers.delete(key)
    },
  )
  while (footers.size > MAX_CACHED_FOOTERS) {
    const oldest = footers.keys().next().value
    if (oldest === undefined) break
    footers.delete(oldest)
  }
  return promise
}

const compressors = {
  ZSTD: (input: Uint8Array): Uint8Array => new Uint8Array(zstdDecompressSync(input)),
}

/** Reads one row group with one range request (none when the file was kept whole). */
export async function readRowGroup(footer: Footer, group: RowGroupInfo, signal?: AbortSignal): Promise<FileRow[]> {
  const client = storeClient()
  if (!client) return []
  rowGroupReads++
  let bytes: Uint8Array
  if (footer.whole) {
    bytes = footer.whole.subarray(group.start, group.end)
  } else {
    const object = await client.get(footer.key, { range: { start: group.start, end: group.end }, signal })
    if (object === null) return []
    if (object.bytes.length !== group.end - group.start) throw new Error('short read')
    bytes = object.bytes
  }
  const file: AsyncBuffer = {
    byteLength: footer.size,
    slice(from, to) {
      const end = to ?? footer.size
      if (from < group.start || end > group.end) throw new Error('read outside the fetched row group')
      return toBuffer(bytes.subarray(from - group.start, end - group.start))
    },
  }
  const rows = await parquetReadObjects({
    file,
    metadata: footer.metadata,
    columns: COLUMNS,
    rowStart: group.firstRow,
    rowEnd: group.firstRow + group.rows,
    compressors,
  })
  return rows.map((row) => ({
    k: String(row.k),
    number: String(row.number),
    street: String(row.street),
    zip: String(row.zip),
    lat_e6: Number(row.lat_e6),
    lon_e6: Number(row.lon_e6),
    units: Number(row.units),
    tract6: String(row.tract6),
    src: String(row.src),
  }))
}

/** Index of the first row whose k is not less than `key` (rows are sorted by k, byte order). */
export function lowerBound(rows: readonly FileRow[], key: string): number {
  let low = 0
  let high = rows.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (rows[mid].k < key) low = mid + 1
    else high = mid
  }
  return low
}

/** The row group whose key range contains `key`, or null. */
export function groupFor(footer: Footer, key: string): RowGroupInfo | null {
  for (const group of footer.groups) {
    if (group.min <= key && key <= group.max) return group
  }
  return null
}

/** The row groups that may hold keys in [from, to), first `limit` in key order. */
export function groupsFor(footer: Footer, from: string, to: string, limit: number): RowGroupInfo[] {
  const out: RowGroupInfo[] = []
  for (const group of footer.groups) {
    if (group.max >= from && group.min < to) {
      out.push(group)
      if (out.length >= limit) break
    }
  }
  return out
}
