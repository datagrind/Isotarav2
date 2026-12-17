// The check suite. Expects the app and the local Supabase stack to be running and configured
// through the environment (NEXT_PUBLIC_SITE_URL, NEXT_PUBLIC_SUPABASE_URL, the two keys,
// LISTINGS_DB_URL; optionally GOOGLE_SITE_VERIFICATION). Usable by hand against a dev server:
//
//   node tests/e2e/run.mjs --phase A [--only ssr,jsonld]
//
// Phase A is the default environment; phase B expects LISTINGS_INDEX_SAMPLE=1 and
// LISTINGS_DEV_AUTO_VERIFY=1 on the server. Exits 1 when any expectation failed.

import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { ARTIFACTS, createContext, createReporter } from './harness.mjs'
import { checks } from './checks/index.mjs'

const args = process.argv.slice(2)
const option = (name) => {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : undefined
}
const phase = (option('--phase') ?? 'A').toUpperCase()
if (!['A', 'B'].includes(phase)) {
  console.error('e2e: --phase must be A or B')
  process.exit(2)
}
const only = option('--only')?.split(',').filter(Boolean)
const known = new Set(checks.map((check) => check.name))
for (const name of only ?? []) {
  if (!known.has(name)) {
    console.error(`e2e: unknown check "${name}". Known: ${checks.map((check) => `${check.name} (${check.phase})`).join(', ')}`)
    process.exit(2)
  }
}

const selected = checks.filter((check) => check.phase === phase && (!only || only.includes(check.name)))
if (selected.length === 0) {
  console.error(`e2e: no checks selected for phase ${phase}`)
  process.exit(2)
}

let ctx
try {
  ctx = createContext(phase)
} catch (error) {
  console.error(`e2e: ${error.message}`)
  process.exit(2)
}
if (phase === 'B' && !(ctx.indexSample && ctx.autoVerify)) {
  console.error('e2e: phase B needs LISTINGS_INDEX_SAMPLE=1 and LISTINGS_DEV_AUTO_VERIFY=1 in the environment')
  process.exit(2)
}
if (phase === 'A' && (ctx.indexSample || ctx.autoVerify)) {
  console.error('e2e: phase A needs LISTINGS_INDEX_SAMPLE and LISTINGS_DEV_AUTO_VERIFY to be empty')
  process.exit(2)
}

console.log(`e2e phase ${phase} against ${ctx.base} (Supabase ${ctx.supabaseUrl})`)
const summary = []
for (const check of selected) {
  console.log(`\n== ${check.name}: ${check.proves}`)
  const reporter = createReporter(check.name)
  const started = Date.now()
  try {
    await check.run(ctx, reporter)
  } catch (error) {
    reporter.check(`${check.name} ran to the end`, false, String(error?.stack ?? error).split('\n').slice(0, 3).join(' | '))
  } finally {
    await ctx.runCleanups()
    ctx.clearPageCache()
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(1)
  console.log(`-- ${check.name}: ${reporter.passed} passed, ${reporter.failed} failed (${seconds}s)`)
  summary.push({ name: check.name, passed: reporter.passed, failed: reporter.failed, seconds, failures: reporter.results.filter((entry) => !entry.ok) })
}

console.log(`\nSummary, phase ${phase}`)
for (const item of summary) {
  console.log(`  ${item.failed === 0 ? 'PASS' : 'FAIL'}  ${item.name.padEnd(18)} ${String(item.passed).padStart(4)} passed ${String(item.failed).padStart(3)} failed  ${item.seconds}s`)
}
mkdirSync(ARTIFACTS, { recursive: true })
writeFileSync(path.join(ARTIFACTS, `e2e-phase-${phase}.json`), JSON.stringify(summary, null, 2))
const failed = summary.reduce((sum, item) => sum + item.failed, 0)
console.log(failed === 0 ? `\nALL CHECKS PASSED (phase ${phase})` : `\n${failed} EXPECTATION(S) FAILED (phase ${phase})`)
process.exit(failed === 0 ? 0 : 1)
