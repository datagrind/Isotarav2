import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' })
try {
  const page = await browser.newPage({ baseURL: process.env.BASE_URL || 'http://127.0.0.1:3000' })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(6000)
  await page.goto('/')
  await page.locator('.welcome').waitFor()
  await page.keyboard.press('Control+k')
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('searchbox').fill('kitchen sink')
  await dialog.getByRole('searchbox').press('Enter')
  await dialog.getByText('Kitchen sink leaking').waitFor()
  await page.keyboard.press('Escape')
  for (const width of [1440, 768, 390, 360]) {
    await page.setViewportSize({ width, height: 840 })
    for (const title of [
      'Overview',
      'Properties',
      'Tenants',
      'Rent roll',
      'Maintenance',
      'Messages',
      'Accounting',
    ]) {
      if (width <= 960) await page.getByLabel('Open navigation').click()
      await page.locator('nav button[title="' + title + '"]').click()
      await page.locator('main h1').waitFor()
      await page.evaluate(() => document.fonts.ready)
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth),
        width,
        title + ' overflow at ' + width,
      )
      if (title === 'Rent roll' && width < 700) {
        assert(await page.locator('.rent-list').evaluate((el) => el.scrollWidth <= el.clientWidth))
      }
    }
  }
  await page.getByText('Month in review').click()
  await dialog.getByLabel('Statement property').selectOption('p0')
  await dialog.getByText('Maya Bennett').waitFor()
  assert.equal(await dialog.getByText('Avery Brooks').count(), 0)
  await page.emulateMedia({ media: 'print' })
  await page.locator('.statement-print').waitFor()
  assert.equal(await dialog.isVisible(), false)
  assert.deepEqual(errors, [])
  console.log('Workspace search, seven pages at four widths, filtered monthly report and print passed.')
} finally {
  await browser.close()
}
