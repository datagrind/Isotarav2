#!/usr/bin/env node
// Local Supabase stack for development and verification. Never touches a hosted project.
//
//   node scripts/stack.mjs start  [--slot N]   start the stack (applies migrations on first start)
//   node scripts/stack.mjs reset  [--slot N]   drop the local database, re-apply migrations + seed
//   node scripts/stack.mjs stop   [--slot N]   stop and delete the stack's data
//   node scripts/stack.mjs status [--slot N]
//   node scripts/stack.mjs env    [--slot N]   print the env lines the app and tests need
//
// A slot is an isolated copy of the stack on its own ports (slot N adds N*100 to every port),
// so several git worktrees can each run their own. Slot 0 uses the standard ports (API 54321,
// Postgres 54322). The slot's working copy lives in web/.stack/slot-N/ and is rebuilt from
// web/supabase/ on every start and reset; edit web/supabase/, never the copy.

import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sourceDir = path.join(webDir, 'supabase')
// Services the Listings app does not use; leaving them out makes the stack start faster.
const SKIP = 'realtime,imgproxy,postgres-meta,studio,edge-runtime,logflare,vector,supavisor'
const ENV_NAMES = {
  'api.url': 'NEXT_PUBLIC_SUPABASE_URL',
  'auth.publishable_key': 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
  'auth.secret_key': 'SUPABASE_SECRET_KEY',
  'db.url': 'LISTINGS_DB_URL',
}

const [command, ...rest] = process.argv.slice(2)
const slotArg = rest.indexOf('--slot')
const slot = Number(slotArg >= 0 ? rest[slotArg + 1] : (process.env.LISTINGS_STACK_SLOT ?? '0'))
if (!Number.isInteger(slot) || slot < 0 || slot > 9) fail('--slot must be an integer from 0 to 9')

const workdir = path.join(webDir, '.stack', `slot-${slot}`)

function fail(message) {
  console.error(`stack: ${message}`)
  process.exit(1)
}

/** Rebuild the slot's working copy of supabase/ with its own project id and ports. */
function sync() {
  const target = path.join(workdir, 'supabase')
  mkdirSync(target, { recursive: true })
  for (const name of readdirSync(target)) {
    if (name !== '.temp' && name !== '.branches') rmSync(path.join(target, name), { recursive: true, force: true })
  }
  for (const name of readdirSync(sourceDir)) {
    if (name === '.temp' || name === '.branches' || name === 'config.jsonc') continue
    cpSync(path.join(sourceDir, name), path.join(target, name), { recursive: true })
  }
  const config = readFileSync(path.join(sourceDir, 'config.jsonc'), 'utf8')
    .replace(/"project_id":\s*"[^"]*"/, `"project_id": "isotara-listings-s${slot}"`)
    .replace(/\b543\d\d\b/g, (port) => String(Number(port) + slot * 100))
  writeFileSync(path.join(target, 'config.jsonc'), config)
}

function supabase(args, capture = false) {
  const result = spawnSync('npx', ['--no-install', 'supabase', ...args, '--workdir', workdir], {
    cwd: webDir,
    env: { ...process.env, DO_NOT_TRACK: '1' },
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    encoding: 'utf8',
  })
  if (result.error) fail(result.error.message)
  if (result.status !== 0) process.exit(result.status ?? 1)
  return result.stdout ?? ''
}

switch (command) {
  case 'start':
    sync()
    supabase(['start', '-x', SKIP])
    break
  case 'reset':
    sync()
    supabase(['db', 'reset'])
    break
  case 'stop':
    supabase(['stop', '--no-backup'])
    break
  case 'status':
    supabase(['status'])
    break
  case 'env': {
    const overrides = Object.entries(ENV_NAMES).flatMap(([key, name]) => ['--override-name', `${key}=${name}`])
    const wanted = new Set(Object.values(ENV_NAMES))
    const lines = supabase(['status', '-o', 'env', ...overrides], true)
      .split('\n')
      .filter((line) => wanted.has(line.split('=')[0]))
      // The CLI quotes values; .env files and shells both accept the unquoted form.
      .map((line) => line.replace(/^([A-Z_]+)="(.*)"$/, '$1=$2'))
    if (lines.length !== wanted.size) fail('could not read the stack status; is it started?')
    console.log(lines.join('\n'))
    break
  }
  default:
    fail('usage: node scripts/stack.mjs <start|reset|stop|status|env> [--slot N]')
}
