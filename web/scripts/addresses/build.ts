// Builds the address files of one Overture release (docs/listings/ADDRESS_FILES.md sections 4 to 8).
//
//   node scripts/addresses/build.ts --states CA,NV | ALL
//        [--release 2026-12-16.0 | latest] [--work DIR] [--out DIR] [--memory 4GB] [--threads 3]
//        [--only extract] [--force-extract] [--set-current]

import { BUILD_USAGE, parseBuildArgs, runBuild } from './build-lib.ts'
import { isEntryPoint, useEnvProxy } from './common.ts'

async function main(): Promise<void> {
  useEnvProxy()
  let options
  try {
    options = parseBuildArgs(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    console.error(BUILD_USAGE)
    process.exit(1)
  }
  const result = await runBuild(options)
  if (!options.onlyExtract) {
    console.log(`peak memory ${result.maxRssMb} MB (process maxRSS), wall ${result.seconds.toFixed(0)}s`)
  }
}

if (isEntryPoint(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
