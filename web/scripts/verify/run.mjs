#!/usr/bin/env node
// npm run verify: proves the whole Listings site works against a throw-away LOCAL Supabase stack.
//
//   node scripts/verify/run.mjs [--slot N] [--port P] [--only a,b] [--skip a,b] [--keep] [--verbose]
//
//   --slot N     local Supabase stack slot (default 0; slot N uses API port 54321 + N*100)
//   --port P     port for the production server `next start` (default 3100)
//   --only a,b   run only these steps        --skip a,b   skip these steps (shown as SKIPPED)
//   --keep       leave the stack running when the run ends (the app server is always stopped)
//   --verbose    also print every step's full output (it is always written to the step's log)
//
// Steps, in order: typecheck unit addresses stack rls data build app e2e phase-b legacy-scan legacy-app.
// Full output of each step: tests/e2e/.artifacts/{step}.log. Exit code 1 if any step failed.
// The runner never reads or writes web/.env.local: every child gets its environment explicitly.
//
// The address files: `addresses` runs the reader tests on the files in web/.data/addresses/bucket
// (build them once with `npm run addresses:build -- --states CA` and `npm run addresses:acs`). The
// steps build, app, e2e and phase-b also need them: this process starts the local stand-in server
// (scripts/addresses/serve.ts, read only, any free port) once and hands its address to those steps
// as R2_ENDPOINT; it is closed when the run ends. Every inherited R2_* and ADDRESSES_* variable is
// dropped first, so a real bucket can never be reached from the suite.

import { spawn, spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const REPO = path.resolve(WEB, '..')
const ARTIFACTS = path.join(WEB, 'tests/e2e/.artifacts')
const STEPS = ['typecheck', 'unit', 'addresses', 'stack', 'rls', 'data', 'build', 'app', 'e2e', 'phase-b', 'legacy-scan', 'legacy-app']
const PORTED_CSS = new Set(['style.css', 'motion.css', 'shell.css', 'property.css', 'overview.css', 'neighborhood.css'])
const TEST_TOKEN = 'verify-token-123'
const ADDRESS_BUCKET_DIR = path.join(WEB, '.data/addresses/bucket')
const BUILD_COMMANDS = 'npm run addresses:build -- --states CA   and   npm run addresses:acs'

// --- Arguments ----------------------------------------------------------------------------

const args = process.argv.slice(2)
const flag = (name) => args.includes(name)
const value = (name, fallback) => {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : fallback
}
const list = (name) => (value(name, '') ?? '').split(',').map((item) => item.trim()).filter(Boolean)

for (const known of ['--slot', '--port', '--only', '--skip']) {
  if (args.includes(known) && (args[args.indexOf(known) + 1] ?? '--').startsWith('--')) usage(`${known} needs a value`)
}
for (const arg of args) {
  if (arg.startsWith('--') && !['--slot', '--port', '--only', '--skip', '--keep', '--verbose', '--help'].includes(arg)) usage(`unknown option ${arg}`)
}
if (flag('--help')) usage()

const slot = Number(value('--slot', '0'))
const port = Number(value('--port', '3100'))
const only = list('--only')
const skip = list('--skip')
const keep = flag('--keep')
const verbose = flag('--verbose')

function usage(problem) {
  if (problem) console.error(`verify: ${problem}`)
  console.error(`usage: node scripts/verify/run.mjs [--slot N] [--port P] [--only a,b] [--skip a,b] [--keep] [--verbose]\nsteps: ${STEPS.join(', ')}`)
  process.exit(problem ? 2 : 0)
}
if (!Number.isInteger(slot) || slot < 0 || slot > 9) usage('--slot must be an integer from 0 to 9')
if (!Number.isInteger(port) || port < 1024 || port > 65535) usage('--port must be a port number from 1024 to 65535')
for (const name of [...only, ...skip]) if (!STEPS.includes(name)) usage(`unknown step "${name}"`)
if (only.length && skip.length) usage('use --only or --skip, not both')

// --- Environment --------------------------------------------------------------------------

const nodeBin = path.dirname(process.execPath)
const BASE_URL = `http://localhost:${port}`

/** The environment every child gets. Nothing is inherited that could point at another database or site. */
function childEnv(stackEnv, { indexSample = false, autoVerify = false } = {}) {
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (/^(NEXT_PUBLIC_|SUPABASE_|LISTINGS_|GOOGLE_SITE_|E2E_|R2_|ADDRESSES_|NEXT_TELEMETRY|CHROMIUM_PATH$|NODE_ENV$)/.test(key)) delete env[key]
  }
  // `next build` runs an upgrade-advisory check against registry.npmjs.org when it detects a coding
  // agent (AI_AGENT, CLAUDECODE). The suite must touch nothing outside localhost, so hide those.
  delete env.AI_AGENT
  delete env.CLAUDECODE
  return {
    ...env,
    PATH: `${nodeBin}${path.delimiter}${process.env.PATH ?? ''}`,
    NEXT_TELEMETRY_DISABLED: '1',
    DO_NOT_TRACK: '1',
    NPM_CONFIG_UPDATE_NOTIFIER: 'false',
    ...stackEnv,
    NEXT_PUBLIC_SITE_URL: BASE_URL,
    GOOGLE_SITE_VERIFICATION: TEST_TOKEN,
    LISTINGS_INDEX_SAMPLE: indexSample ? '1' : '',
    LISTINGS_DEV_AUTO_VERIFY: autoVerify ? '1' : '',
  }
}

/** Finds the `chrome` binary under /opt/pw-browsers/chromium at run time (CHROMIUM_PATH wins). */
function findChrome() {
  if (process.env.CHROMIUM_PATH && existsSync(process.env.CHROMIUM_PATH)) return process.env.CHROMIUM_PATH
  const root = '/opt/pw-browsers/chromium'
  if (existsSync(root) && statSync(root).isFile()) return root
  const found = []
  const walk = (dir, depth) => {
    if (depth > 5 || !existsSync(dir)) return
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full, depth + 1)
      else if (entry.name === 'chrome') found.push(full)
    }
  }
  walk(root, 0)
  return found.sort()[0]
}

// --- Process handling -----------------------------------------------------------------------

const children = new Set()
let app = null
let standIn = null
let stackStarted = false
let currentLog = null

function killGroup(child, signal) {
  try {
    process.kill(-child.pid, signal)
  } catch {
    // already gone
  }
}

function portOpen(candidate) {
  return new Promise((resolve) => {
    const socket = net.connect({ port: candidate, host: '127.0.0.1' })
    socket.once('connect', () => (socket.destroy(), resolve(true)))
    socket.once('error', () => resolve(false))
  })
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function log(line) {
  if (currentLog) appendFileSync(currentLog, `${line}\n`)
  if (verbose) console.log(`    | ${line}`)
}

/** Runs a command, appends its output to the step log, returns { code, output }. */
function run(command, commandArgs, { cwd = WEB, env, timeoutMs = 20 * 60_000 } = {}) {
  log(`$ ${[command, ...commandArgs].join(' ')}   (in ${path.relative(REPO, cwd) || '.'})`)
  return new Promise((resolve) => {
    const child = spawn(command, commandArgs, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    children.add(child)
    let output = ''
    let buffer = ''
    const take = (chunk) => {
      const text = chunk.toString()
      output += text
      buffer += text
      let index
      while ((index = buffer.indexOf('\n')) >= 0) {
        log(buffer.slice(0, index))
        buffer = buffer.slice(index + 1)
      }
    }
    child.stdout.on('data', take)
    child.stderr.on('data', take)
    const timer = setTimeout(() => {
      log(`!! timed out after ${timeoutMs / 1000}s; stopping it`)
      killGroup(child, 'SIGTERM')
      setTimeout(() => killGroup(child, 'SIGKILL'), 5000).unref()
    }, timeoutMs)
    child.on('error', (error) => {
      log(`!! could not start: ${error.message}`)
      clearTimeout(timer)
      children.delete(child)
      resolve({ code: 127, output })
    })
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      children.delete(child)
      if (buffer) log(buffer)
      log(`-- exit ${code ?? signal}`)
      resolve({ code: code ?? 1, output })
    })
  })
}

async function must(command, commandArgs, options) {
  const result = await run(command, commandArgs, options)
  if (result.code !== 0) throw new Error(`${[command, ...commandArgs].join(' ')} exited with ${result.code}`)
  return result
}

async function stopApp() {
  if (!app) return
  const child = app
  app = null
  killGroup(child, 'SIGTERM')
  for (let wait = 0; wait < 50 && (await portOpen(port)); wait += 1) await sleep(200)
  if (await portOpen(port)) {
    killGroup(child, 'SIGKILL')
    for (let wait = 0; wait < 25 && (await portOpen(port)); wait += 1) await sleep(200)
  }
  children.delete(child)
  log(`-- app server stopped (process group ${child.pid})`)
}

async function startApp(env, name) {
  if (await portOpen(port)) throw new Error(`port ${port} is already in use; refusing to test (or stop) a server this run did not start`)
  log(`$ npx next start -p ${port}`)
  const child = spawn('npx', ['next', 'start', '-p', String(port)], { cwd: WEB, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
  app = child
  children.add(child)
  let exited = false
  child.on('close', () => (exited = true))
  const appLog = path.join(ARTIFACTS, `${name}-server.log`)
  writeFileSync(appLog, '')
  const tee = (chunk) => appendFileSync(appLog, chunk)
  child.stdout.on('data', tee)
  child.stderr.on('data', tee)
  log(`   server output: ${path.relative(WEB, appLog)}`)
  for (let wait = 0; wait < 240; wait += 1) {
    if (exited) throw new Error(`next start exited before answering; see ${path.relative(WEB, appLog)}`)
    try {
      const response = await fetch(`${BASE_URL}/`, { redirect: 'manual' })
      if (response.status === 200) {
        log(`-- GET / answered 200 after ${(wait / 2).toFixed(1)}s`)
        return
      }
    } catch {
      // not up yet
    }
    await sleep(500)
  }
  throw new Error('next start did not answer 200 on / within 120 seconds')
}

let cleaningUp = false
function cleanupSync() {
  if (cleaningUp) return
  cleaningUp = true
  for (const child of children) killGroup(child, 'SIGTERM')
  if (standIn) {
    standIn.close().catch(() => {})
    standIn = null
  }
  if (app) {
    killGroup(app, 'SIGTERM')
    // give next-server a moment, then make sure
    spawnSync('sleep', ['1'])
    killGroup(app, 'SIGKILL')
    app = null
  }
  if (stackStarted && !keep) {
    console.log(`\nstopping the local Supabase stack (slot ${slot}) …`)
    const result = spawnSync(process.execPath, ['scripts/stack.mjs', 'stop', '--slot', String(slot)], { cwd: WEB, env: childEnv({}), stdio: 'ignore' })
    console.log(result.status === 0 ? `stack slot ${slot} stopped` : `could not stop the stack: run "node scripts/stack.mjs stop --slot ${slot}"`)
  } else if (stackStarted) {
    console.log(`\n--keep: the local Supabase stack (slot ${slot}) is still running; stop it with: node scripts/stack.mjs stop --slot ${slot}`)
  }
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    console.log(`\n${signal}: stopping what this run started`)
    cleanupSync()
    process.exit(130)
  })
}
process.on('exit', cleanupSync)

// --- Steps ---------------------------------------------------------------------------------

let stackEnv = null

async function loadStackEnv() {
  if (stackEnv) return stackEnv
  const result = await run(process.execPath, ['scripts/stack.mjs', 'env', '--slot', String(slot)], { env: childEnv({}) })
  const lines = result.output.split('\n').filter((line) => /^(NEXT_PUBLIC_SUPABASE_URL|NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY|SUPABASE_SECRET_KEY|LISTINGS_DB_URL)=/.test(line))
  const env = Object.fromEntries(lines.map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
  if (result.code !== 0 || Object.keys(env).length !== 4) throw new Error(`could not read the stack's settings; is the stack for slot ${slot} running? (node scripts/stack.mjs start --slot ${slot})`)
  const { isLocalSupabase } = await import('../../lib/listings/config.ts')
  if (!isLocalSupabase(env.NEXT_PUBLIC_SUPABASE_URL)) {
    throw new Error(`refusing to run: the Supabase URL (${env.NEXT_PUBLIC_SUPABASE_URL}) is not a local stack`)
  }
  stackEnv = env
  return env
}

/** True when the bucket folder holds address files and Census tract files (current.json names both). */
function addressFilesReady() {
  try {
    const current = JSON.parse(readFileSync(path.join(ADDRESS_BUCKET_DIR, 'current.json'), 'utf8'))
    return Boolean(current.addresses) && Boolean(current.acs)
  } catch {
    return false
  }
}

function requireAddressFiles() {
  if (!addressFilesReady()) {
    throw new Error(`no address files in ${path.relative(REPO, ADDRESS_BUCKET_DIR)} (current.json needs "addresses" and "acs"); build them with: ${BUILD_COMMANDS}`)
  }
}

/** Starts the read-only stand-in once in this process. Returns the variables that point a child at it. */
async function storeEnv() {
  requireAddressFiles()
  if (!standIn) {
    const { startStandIn } = await import('../addresses/serve.ts')
    standIn = await startStandIn({ root: ADDRESS_BUCKET_DIR, port: 0, readOnly: true })
    log(`-- address stand-in listening at ${standIn.url} (serving ${path.relative(REPO, ADDRESS_BUCKET_DIR)}, read only)`)
  }
  return { R2_ENDPOINT: standIn.url, R2_BUCKET: 'isotara-addresses', LISTINGS_FLOOD_ZONE: '0', ADDRESSES_FIXTURE_ROOT: ADDRESS_BUCKET_DIR }
}

const phaseA = async ({ store = false } = {}) => childEnv({ ...(await loadStackEnv()), ...(store ? await storeEnv() : {}) }, { indexSample: false, autoVerify: false })
const phaseB = async ({ store = false } = {}) => childEnv({ ...(await loadStackEnv()), ...(store ? await storeEnv() : {}) }, { indexSample: true, autoVerify: true })

/**
 * `next build` on a clean data cache. Next.js keeps the answers of the pages' database reads in
 * .next/cache/fetch-cache for an hour and reuses them in the next build; this run has just reset
 * the database, so answers kept from an earlier run would be about rows that no longer exist.
 * The compiler cache beside it is kept, so the build stays fast.
 */
async function buildApp(env) {
  rmSync(path.join(WEB, '.next/cache/fetch-cache'), { recursive: true, force: true })
  await must('npm', ['run', 'build'], { env })
}

async function runE2e(env, phase) {
  const result = await run(process.execPath, ['tests/e2e/run.mjs', '--phase', phase], { env })
  if (result.code !== 0) {
    const failed = /(\d+) EXPECTATION\(S\) FAILED/.exec(result.output)?.[1]
    throw new Error(failed ? `phase ${phase}: ${failed} expectation(s) failed (see tests/e2e/.artifacts/${phase === 'A' ? 'e2e' : 'phase-b'}.log)` : `phase ${phase}: the checks did not run to the end`)
  }
}

/** Which earlier step each step cannot run without (when that earlier step ran and failed). */
const NEEDS = {
  rls: ['stack'],
  data: ['stack'],
  build: ['addresses', 'data', 'stack'],
  app: ['addresses', 'build', 'data', 'stack'],
  e2e: ['addresses', 'app'],
  'phase-b': ['addresses', 'data', 'stack'],
}

const steps = {
  async typecheck() {
    await must('npm', ['run', 'typecheck'], { env: childEnv({}) })
  },
  async unit() {
    await must('npm', ['test'], { env: childEnv({}) })
  },
  async addresses() {
    requireAddressFiles()
    await must('npm', ['run', 'test:addresses'], { env: childEnv({ ADDRESSES_FIXTURE_ROOT: ADDRESS_BUCKET_DIR }) })
  },
  async stack() {
    const env = childEnv({})
    stackStarted = true
    await must(process.execPath, ['scripts/stack.mjs', 'start', '--slot', String(slot)], { env })
    await must(process.execPath, ['scripts/stack.mjs', 'reset', '--slot', String(slot)], { env })
    await loadStackEnv()
    log('-- the migrations applied to a clean database (db reset)')
  },
  async rls() {
    const result = await must('npm', ['run', 'test:rls'], { env: await phaseA() })
    const tests = /ℹ tests (\d+)/.exec(result.output)?.[1]
    const passed = /ℹ pass (\d+)/.exec(result.output)?.[1]
    log(`-- database tests: ${passed} of ${tests} passed`)
  },
  async data() {
    const env = await phaseA()
    const first = await must('npm', ['run', 'import', '--', '--adapter', 'sample', '--zip', '95610'], { env })
    log(`-- first import: ${/seen .*/.exec(first.output)?.[0]}`)
    const second = await must('npm', ['run', 'import', '--', '--adapter', 'sample', '--zip', '95610'], { env })
    const summary = /seen \d+, inserted (\d+)/.exec(second.output)
    if (!summary || summary[1] !== '0') throw new Error(`the second import must report 0 inserted, got: ${/seen .*/.exec(second.output)?.[0] ?? 'no summary line'}`)
    log('-- second import inserted 0 rows (idempotent)')
    await must(process.execPath, ['scripts/seed-dev.ts'], { env })
  },
  async build() {
    await buildApp(await phaseA({ store: true }))
  },
  async app() {
    await startApp(await phaseA({ store: true }), 'app-a')
  },
  async e2e() {
    if (!app) {
      try {
        const response = await fetch(`${BASE_URL}/`)
        if (response.status !== 200) throw new Error(`GET / answered ${response.status}`)
      } catch (error) {
        throw new Error(`no app is answering on ${BASE_URL} (${error.message}); run the "app" step first`, { cause: error })
      }
    }
    await runE2e(await phaseA({ store: true }), 'A')
  },
  async 'phase-b'() {
    await stopApp()
    const env = await phaseB({ store: true })
    log('-- phase B: LISTINGS_INDEX_SAMPLE=1 and LISTINGS_DEV_AUTO_VERIFY=1; rebuilding')
    await buildApp(env)
    try {
      await startApp(env, 'app-b')
      await runE2e(env, 'B')
    } finally {
      await stopApp()
    }
  },
  async 'legacy-scan'() {
    await stopApp()
    const result = await run('npx', ['--yes', 'modern-web-guidance@latest', 'legacy-scan', '.', '--json', '--telemetry=false'], { env: childEnv({}), timeoutMs: 5 * 60_000 })
    if (result.code !== 0) throw new Error(`legacy-scan exited with ${result.code}`)
    const start = result.output.indexOf('{')
    let report
    try {
      report = JSON.parse(result.output.slice(start, result.output.lastIndexOf('}') + 1))
    } catch (error) {
      throw new Error(`could not read the legacy-scan report: ${error.message}`, { cause: error })
    }
    const findings = (report.guides ?? []).flatMap((guide) => (guide.rules ?? []).flatMap((rule) => (rule.findings ?? []).map((finding) => ({ ...finding, rule: rule.ruleId }))))
    const file = (finding) => finding.file.replace(/^\.\//, '')
    const failing = findings.filter((finding) => /^(app|components|lib)\//.test(file(finding)) || /^styles\/listings-[^/]+\.css$/.test(file(finding)))
    const ported = findings.filter((finding) => /^styles\/[^/]+\.css$/.test(file(finding)) && PORTED_CSS.has(path.basename(file(finding))))
    const other = findings.filter((finding) => !failing.includes(finding) && !ported.includes(finding))
    const show = (title, items) => {
      log(`-- ${title}: ${items.length}`)
      for (const item of items) log(`   ${file(item)}:${item.line}  [${item.rule}]  ${item.message ?? ''}`)
    }
    show('findings in web/app, web/components, web/lib or styles/listings-*.css (these fail the step)', failing)
    show('findings in the ported legacy CSS (listed, do not fail: an unchanged copy of the existing design system)', ported)
    show('findings elsewhere (listed, do not fail)', other)
    console.log(`    legacy-scan: ${findings.length} finding(s): ${failing.length} failing, ${ported.length} in ported CSS, ${other.length} elsewhere`)
    for (const item of failing) console.log(`      ${file(item)}:${item.line}  ${item.rule}`)
    if (failing.length) throw new Error(`${failing.length} legacy pattern(s) in the Listings code: ${failing.map((item) => `${file(item)}:${item.line}`).join(', ')}`)
  },
  async 'legacy-app'() {
    await stopApp()
    const chrome = findChrome()
    if (!chrome) throw new Error('no chrome binary found under /opt/pw-browsers/chromium; set CHROMIUM_PATH')
    const env = { ...childEnv({}), CHROMIUM_PATH: chrome }
    if (!existsSync(path.join(REPO, 'node_modules'))) await must('npm', ['ci'], { cwd: REPO, env })
    else log('-- node_modules exists in the repository root; skipping npm ci')
    await must('npm', ['run', 'verify'], { cwd: REPO, env, timeoutMs: 15 * 60_000 })
  },
}

// --- Main ----------------------------------------------------------------------------------

mkdirSync(ARTIFACTS, { recursive: true })
const results = []
const selected = only.length ? STEPS.filter((name) => only.includes(name)) : STEPS
console.log(`Isotara Listings verify: slot ${slot}, app port ${port}${keep ? ', --keep' : ''}`)
console.log(`logs: ${path.relative(process.cwd(), ARTIFACTS) || ARTIFACTS}/{step}.log\n`)

for (const [index, name] of STEPS.entries()) {
  const label = `[${String(index + 1).padStart(2)}/${STEPS.length}] ${name.padEnd(11)}`
  if (!selected.includes(name) || skip.includes(name)) {
    if (skip.includes(name)) {
      console.log(`${label} SKIPPED (--skip)`)
      results.push({ name, status: 'SKIPPED', seconds: 0 })
    } else {
      console.log(`${label} SKIPPED (not in --only)`)
      results.push({ name, status: 'SKIPPED', seconds: 0, note: 'not in --only' })
    }
    continue
  }
  currentLog = path.join(ARTIFACTS, `${name}.log`)
  writeFileSync(currentLog, `# ${name}  ${new Date().toISOString()}\n`)
  const need = NEEDS[name]
  const blocked = need && results.find((result) => result.status === 'FAIL' && need.includes(result.name))
  const started = Date.now()
  process.stdout.write(`${label} running …\n`)
  let status = 'PASS'
  let note = ''
  try {
    if (blocked) throw new Error(`not run: the "${blocked.name}" step failed`)
    await steps[name]()
  } catch (error) {
    status = 'FAIL'
    note = String(error?.message ?? error).split('\n')[0]
    log(`!! ${note}`)
  }
  if (name === 'app' && status === 'FAIL') await stopApp()
  const seconds = (Date.now() - started) / 1000
  results.push({ name, status, seconds, note })
  console.log(`${label} ${status}  ${seconds.toFixed(1)}s${note ? `  ${note}` : ''}`)
}
currentLog = null
cleanupSync()

console.log('\nResult')
console.log('step         status    seconds')
for (const result of results) {
  console.log(`${result.name.padEnd(12)} ${result.status.padEnd(9)} ${result.seconds.toFixed(1).padStart(7)}${result.note && result.status === 'FAIL' ? `   ${result.note}` : ''}`)
}
const failed = results.filter((result) => result.status === 'FAIL')
const skipped = results.filter((result) => result.status === 'SKIPPED' && !result.note)
if (skipped.length) console.log(`\nSKIPPED by request: ${skipped.map((result) => result.name).join(', ')}`)
console.log(failed.length ? `\nVERIFY FAILED: ${failed.map((result) => result.name).join(', ')}  (see ${path.relative(process.cwd(), ARTIFACTS) || ARTIFACTS}/<step>.log)` : '\nVERIFY PASSED')
process.exitCode = failed.length ? 1 : 0
