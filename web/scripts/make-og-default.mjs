// Renders public/og-default.png (1200x630): the default Open Graph / Twitter share image.
// Composition: public/neighborhood.webp as the background, public/mark.svg and the word
// "Isotara" in the Newsreader display face, and the site tagline. Uses only art in public/.
// Run once: node scripts/make-og-default.mjs
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { SITE_DESCRIPTION } from '../lib/listings/config.ts'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const dataUri = (file, type) => `data:${type};base64,${readFileSync(path.join(root, file)).toString('base64')}`

const background = dataUri('public/neighborhood.webp', 'image/webp')
const mark = dataUri('public/mark.svg', 'image/svg+xml')
const font = dataUri('node_modules/@fontsource-variable/newsreader/files/newsreader-latin-opsz-normal.woff2', 'font/woff2')

const html = `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: 'Newsreader Variable'; src: url(${font}) format('woff2'); font-weight: 200 800; }
* { box-sizing: border-box; margin: 0; }
body { width: 1200px; height: 630px; position: relative; overflow: hidden; background: #153e34; font-family: 'Newsreader Variable', Georgia, serif; }
.bg { position: absolute; inset: 0; background: url(${background}) 72% 100% / auto 100% no-repeat; }
.shade { position: absolute; inset: 0; background: linear-gradient(180deg, #153e34f2 0%, #153e34d9 38%, #153e3400 78%); }
.copy { position: absolute; left: 72px; top: 64px; right: 72px; color: white; }
.brand { display: flex; align-items: center; gap: 22px; }
.brand img { width: 84px; height: 84px; background: #194537; padding: 8px; border-radius: 20px; }
.brand span { font-size: 92px; font-weight: 520; letter-spacing: -0.044em; line-height: 1; }
p { margin-top: 26px; max-width: 760px; font-size: 38px; line-height: 1.25; letter-spacing: -0.02em; color: #e7f2c9; }
</style></head><body><div class="bg"></div><div class="shade"></div>
<div class="copy"><div class="brand"><img src="${mark}" alt=""><span>Isotara</span></div><p>${SITE_DESCRIPTION}</p></div>
</body></html>`

const chromeDir = '/opt/pw-browsers/chromium'
const executablePath = existsSync(path.join(chromeDir, 'chrome')) ? path.join(chromeDir, 'chrome') : chromeDir
const browser = await chromium.launch({ executablePath })
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 })
  await page.setContent(html, { waitUntil: 'load' })
  await page.evaluate(() => document.fonts.ready)
  const out = path.join(root, 'public/og-default.png')
  let png = await page.screenshot({ type: 'png' })
  try {
    // sharp ships with Next.js as an optional dependency. A 64-colour palette keeps the
    // painted background under about 400 KB; without sharp the full-colour PNG is written.
    const { default: sharp } = await import('sharp')
    png = await sharp(png).png({ palette: true, colours: 64, effort: 10, dither: 0.3 }).toBuffer()
  } catch {
    console.warn('sharp not available: writing the unquantised PNG')
  }
  writeFileSync(out, png)
  console.log(`wrote ${out} (${Math.round(statSync(out).size / 1024)} KB)`)
} finally {
  await browser.close()
}
