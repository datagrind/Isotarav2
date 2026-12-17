// Shared helpers for the browser and HTTP checks: configuration from the environment, raw page
// fetches (no JavaScript), a service-role client for test setup, throw-away users, Chromium,
// and a small reporter so every expectation is listed as PASS or FAIL and nothing stops at the
// first failure.

import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'
import { createClient } from '@supabase/supabase-js'
import { chromium } from 'playwright-core'
import { isLocalSupabase } from '../../lib/listings/config.ts'
import { cleanupUser } from './data.mjs'

export const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const ARTIFACTS = path.join(WEB_DIR, 'tests/e2e/.artifacts')
export const SCREENS = path.join(ARTIFACTS, 'screens')

export const PASSWORD = 'verify-pass-1'

// --- Reporter -------------------------------------------------------------------------------

/** One reporter per check. `check` records and prints a single expectation. */
export function createReporter(name, write = (line) => console.log(line)) {
  const results = []
  const reporter = {
    name,
    results,
    check(label, ok, detail = '') {
      const entry = { label, ok: Boolean(ok), detail: ok ? '' : String(detail ?? '') }
      results.push(entry)
      write(`  ${entry.ok ? 'PASS' : 'FAIL'}  ${label}${entry.detail ? `  -> ${entry.detail}` : ''}`)
      return entry.ok
    },
    /** Records the results of a pure checker (`{ code, ok, label, detail }`), optionally prefixed. */
    results_(list, prefix = '') {
      for (const item of list) reporter.check(`${prefix}${item.label}`, item.ok, item.detail)
    },
    note(text) {
      write(`  note  ${text}`)
    },
    /** Runs one step of a flow; a thrown error becomes a FAIL line and the flow carries on. */
    async step(label, fn) {
      try {
        return await fn()
      } catch (error) {
        reporter.check(`${label}: completed without an error`, false, String(error?.message ?? error).split('\n')[0])
        return undefined
      }
    },
    get failed() {
      return results.filter((entry) => !entry.ok).length
    },
    get passed() {
      return results.filter((entry) => entry.ok).length
    },
  }
  return reporter
}

// --- Configuration ----------------------------------------------------------------------------

const REQUIRED_ENV = [
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
  'SUPABASE_SECRET_KEY',
  'LISTINGS_DB_URL',
  'NEXT_PUBLIC_SITE_URL',
]

export function readConfig(env = process.env) {
  const missing = REQUIRED_ENV.filter((name) => !env[name])
  if (missing.length) throw new Error(`The checks need these environment variables: ${missing.join(', ')}`)
  if (!isLocalSupabase(env.NEXT_PUBLIC_SUPABASE_URL)) {
    throw new Error(`Refusing to run: NEXT_PUBLIC_SUPABASE_URL (${env.NEXT_PUBLIC_SUPABASE_URL}) is not a local Supabase stack.`)
  }
  const siteUrl = env.NEXT_PUBLIC_SITE_URL.replace(/\/+$/, '')
  return {
    siteUrl,
    base: (env.E2E_BASE_URL || siteUrl).replace(/\/+$/, ''),
    supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL.replace(/\/+$/, ''),
    publishableKey: env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    secretKey: env.SUPABASE_SECRET_KEY,
    dbUrl: env.LISTINGS_DB_URL,
    verificationToken: env.GOOGLE_SITE_VERIFICATION || undefined,
    indexSample: env.LISTINGS_INDEX_SAMPLE === '1',
    autoVerify: env.LISTINGS_DEV_AUTO_VERIFY === '1',
  }
}

// --- Utilities --------------------------------------------------------------------------------

export function randomId(length = 8) {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789'
  let out = ''
  for (let index = 0; index < length; index += 1) out += alphabet[Math.floor(Math.random() * alphabet.length)]
  return out
}

/** The `chrome` binary: CHROMIUM_PATH, else found under /opt/pw-browsers/chromium at run time. */
export function chromiumPath() {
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
  if (!found.length) throw new Error(`No chrome binary found under ${root}`)
  return found.sort()[0]
}

/** A real PNG (solid colour) of the given size. */
export function png(width, height, [red, green, blue]) {
  const row = Buffer.alloc(1 + width * 3)
  for (let x = 0; x < width; x += 1) row.set([red, green, blue], 1 + x * 3)
  const raw = Buffer.concat(Array.from({ length: height }, () => row))
  const chunk = (type, data) => {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(type), data])))
    return Buffer.concat([length, Buffer.from(type), data, crc])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 2
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

export function savePng(name, width, height, color) {
  mkdirSync(path.join(ARTIFACTS, 'tmp'), { recursive: true })
  const file = path.join(ARTIFACTS, 'tmp', name)
  writeFileSync(file, png(width, height, color))
  return file
}

// --- The context every check receives -----------------------------------------------------------

export function createContext(phase, env = process.env) {
  const config = readConfig(env)
  const db = createClient(config.supabaseUrl, config.secretKey, {
    db: { schema: 'listings' },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const cleanups = []
  const pageCache = new Map()

  const ctx = {
    phase,
    ...config,
    db,
    admin: db.auth.admin,

    /** Runs a SQL statement on the local database (psql) and returns the trimmed output. */
    sql(query) {
      return execFileSync('psql', [config.dbUrl, '-Atc', query], { encoding: 'utf8' }).trim()
    },

    /** GET a page of the site as a crawler would: raw HTML, no JavaScript, redirects not followed. */
    async fetchPage(pathname, init = {}) {
      const response = await fetch(`${config.base}${pathname}`, { redirect: 'manual', ...init })
      return { status: response.status, headers: response.headers, html: await response.text(), url: `${config.base}${pathname}` }
    },
    /** Same, cached for the length of the run (pages that no check changes). */
    async cachedPage(pathname) {
      if (!pageCache.has(pathname)) pageCache.set(pathname, await ctx.fetchPage(pathname))
      return pageCache.get(pathname)
    },
    clearPageCache() {
      pageCache.clear()
    },

    /** PostgREST read with the publishable key (an anonymous visitor), or with a user's token. */
    async dataApi(pathAndQuery, { token, key = config.publishableKey } = {}) {
      const response = await fetch(`${config.supabaseUrl}/rest/v1/${pathAndQuery}`, {
        headers: { apikey: key, Authorization: `Bearer ${token ?? key}`, 'Accept-Profile': 'listings' },
      })
      return { status: response.status, body: await response.json().catch(() => null) }
    },

    /** Creates a confirmed user (service role) and signs it in over the API. */
    async newUser(label = 'user') {
      const email = `verify-${label}-${randomId(10)}@example.test`
      const { data, error } = await ctx.admin.createUser({ email, password: PASSWORD, email_confirm: true, user_metadata: { name: `Verify ${label}` } })
      if (error || !data.user) throw new Error(`createUser: ${error?.message}`)
      const client = createClient(config.supabaseUrl, config.publishableKey, {
        db: { schema: 'listings' },
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      })
      const signedIn = await client.auth.signInWithPassword({ email, password: PASSWORD })
      if (signedIn.error) throw new Error(`signIn: ${signedIn.error.message}`)
      cleanupUser(ctx, data.user.id)
      return { id: data.user.id, email, password: PASSWORD, client, token: signedIn.data.session.access_token }
    },

    /** Sample homes with no listing and no claim, in address order. */
    async freeHomes() {
      const [homes, listings, claims] = await Promise.all([
        db.from('properties').select('id,address_line,unit,address_slug,city_slug,state,zip,beds,baths,sqft').eq('is_sample', true).order('address_slug'),
        db.from('listings').select('property_id'),
        db.from('owner_claims').select('property_id'),
      ])
      for (const result of [homes, listings, claims]) if (result.error) throw new Error(result.error.message)
      const taken = new Set([...listings.data, ...claims.data].map((row) => row.property_id))
      return homes.data.filter((home) => !taken.has(home.id))
    },

    /**
     * A random sample home that is still free, from the middle of the list. The first and last homes are
     * used by other checks; a random one keeps a stale cached page of an earlier run from being reused.
     */
    async pickFreeHome() {
      const homes = await ctx.freeHomes()
      const middle = homes.slice(2, Math.max(3, homes.length - 2))
      return middle[Math.floor(Math.random() * middle.length)]
    },

    /** Registers something to undo when the check ends (runs last-in first-out, errors ignored). */
    onCleanup(fn) {
      cleanups.push(fn)
    },
    async runCleanups() {
      while (cleanups.length) {
        try {
          await cleanups.pop()()
        } catch {
          // best effort
        }
      }
    },

    /** Starts Chromium. `problems` collects console errors/warnings, page errors and failed same-origin requests. */
    async launch({ javaScriptEnabled = true, width = 1440, height = 900 } = {}) {
      const browser = await chromium.launch({ executablePath: chromiumPath(), args: ['--no-sandbox'] })
      const context = await browser.newContext({ javaScriptEnabled, viewport: { width, height } })
      const page = await context.newPage()
      const problems = watch(page, config.base, { javaScriptEnabled })
      ctx.onCleanup(() => browser.close())
      return { browser, context, page, problems }
    },

    async signIn(page, email, password, next = '/account') {
      await page.goto(`${config.base}/sign-in?next=${encodeURIComponent(next)}`)
      await page.getByLabel('Email').fill(email)
      await page.getByLabel('Password').fill(password)
      await page.getByRole('button', { name: /Sign in/ }).click()
    },
    async signUp(page, name, email, password, next = '/account') {
      await page.goto(`${config.base}/sign-up?next=${encodeURIComponent(next)}`)
      await page.getByLabel('Full name').fill(name)
      await page.getByLabel('Email').fill(email)
      await page.getByLabel('Password').fill(password)
      await page.getByRole('button', { name: /Create account/ }).click()
    },
  }
  return ctx
}

/** Collects what a visitor would see go wrong on a page. */
export function watch(page, base, { javaScriptEnabled = true } = {}) {
  const problems = []
  const origin = new URL(base).origin
  page.on('console', (message) => {
    if (['error', 'warning'].includes(message.type())) problems.push(`${message.type()}: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => {
    // Aborted navigations and prefetches are not failures of the site.
    const text = request.failure()?.errorText ?? ''
    // With JavaScript turned off the browser itself refuses to load scripts; that is not a site fault.
    if (!javaScriptEnabled && request.resourceType() === 'script') return
    if (new URL(request.url()).origin === origin && !/ERR_ABORTED/.test(text)) {
      problems.push(`request failed: ${request.url()} (${request.failure()?.errorText})`)
    }
  })
  page.on('response', (response) => {
    if (response.status() >= 400 && new URL(response.url()).origin === origin) {
      problems.push(`HTTP ${response.status()}: ${response.url()}`)
    }
  })
  return problems
}

export async function horizontalOverflow(page) {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
}

/**
 * Controls smaller than 44 x 44 CSS px on the current page: links, buttons, form fields, and the
 * labels that wrap a radio or checkbox. A link inside a sentence of running text is exempt.
 */
export async function smallTouchTargets(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('a,button,input:not([type=hidden]),select,textarea,summary,label')]
      .filter((element) => {
        if (element.tagName === 'LABEL' && !element.querySelector('input[type=radio],input[type=checkbox]')) return false
        if (element.tagName === 'INPUT' && ['radio', 'checkbox'].includes(element.type) && element.closest('label')) return false
        if (!element.getClientRects().length || getComputedStyle(element).visibility === 'hidden' || element.closest('[hidden]')) return false
        const inSentence =
          element.tagName === 'A' &&
          getComputedStyle(element).display === 'inline' &&
          [...element.parentElement.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim())
        return !inSentence
      })
      .map((element) => {
        const box = element.getBoundingClientRect()
        const name = (element.innerText || element.getAttribute('aria-label') || element.name || element.id || '').trim().replace(/\s+/g, ' ').slice(0, 30)
        return { name: `${element.tagName.toLowerCase()} "${name}"`, width: Math.round(box.width * 10) / 10, height: Math.round(box.height * 10) / 10 }
      })
      .filter((target) => target.width < 43.5 || target.height < 43.5)
      .map((target) => `${target.name} ${target.width}x${target.height}`),
  )
}

/**
 * Takes an exclusive lock on a table from its own psql session and holds it until `release()`.
 * While it is held, every read of that table waits. A check uses it to keep a page render
 * running across a write. `ready` resolves once the lock is held.
 */
export function holdTableLock(dbUrl, table) {
  const child = spawn('psql', [dbUrl, '-Atq'], { stdio: ['pipe', 'pipe', 'ignore'] })
  let output = ''
  let released = false
  const closed = new Promise((resolve) => child.on('close', resolve))
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`holdTableLock: no lock on ${table} after 10 s`)), 10_000)
    child.stdout.on('data', (chunk) => {
      output += chunk
      if (output.includes('locked')) {
        clearTimeout(timer)
        resolve()
      }
    })
    child.on('error', reject)
  })
  child.stdin.write(`begin;\nlock table ${table} in access exclusive mode;\nselect 'locked';\n`)
  return {
    ready,
    async release() {
      if (!released) {
        released = true
        child.stdin.end('commit;\n\\q\n')
      }
      await closed
    },
  }
}
