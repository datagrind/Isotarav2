// Uploads a built release to the address bucket (the R2_* environment variables).
//
//   node scripts/addresses/upload.ts [--from DIR] [--release R] [--concurrency 8] [--dry-run] [--set-current]
//
// Objects already in the bucket with the same size are skipped, so the command can be run again.
// index.json goes last. current.json is only touched with --set-current.

import { isEntryPoint, useEnvProxy } from './common.ts'
import { UPLOAD_USAGE, clientFromEnv, parseUploadArgs, uploadRelease } from './upload-lib.ts'

async function main(): Promise<void> {
  useEnvProxy()
  try {
    process.loadEnvFile(new URL('../../.env.local', import.meta.url))
  } catch {
    // No .env.local: the environment may already be set.
  }
  let options
  try {
    options = parseUploadArgs(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    console.error(UPLOAD_USAGE)
    process.exit(1)
  }
  await uploadRelease(clientFromEnv(), options)
}

if (isEntryPoint(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
