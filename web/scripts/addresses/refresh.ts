// The monthly refresh of the address files.
//
//   node scripts/addresses/refresh.ts [--states ALL] [--release latest] [--work DIR] [--out DIR]
//                                     [--keep 2] [--dry-run] [--force]
//
// 1. newest Overture release vs the release in current.json (stop when equal, unless --force)
// 2. build it  3. check it against the live release  4. upload it  5. switch current.json
// 6. delete every release but the newest --keep (never the release that was live until this run:
// running sites read it until their copy of the pointer expires). A failed check exits with code
// 1 before anything is uploaded. The bucket is the one of the R2_* environment variables.

import { isEntryPoint, useEnvProxy } from './common.ts'
import { REFRESH_USAGE, parseRefreshArgs, runRefresh } from './refresh-lib.ts'
import { clientFromEnv } from './upload-lib.ts'

async function main(): Promise<void> {
  useEnvProxy()
  try {
    process.loadEnvFile(new URL('../../.env.local', import.meta.url))
  } catch {
    // No .env.local: the environment may already be set.
  }
  let options
  try {
    options = parseRefreshArgs(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    console.error(REFRESH_USAGE)
    process.exit(1)
  }
  await runRefresh(clientFromEnv(), options)
}

if (isEntryPoint(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
