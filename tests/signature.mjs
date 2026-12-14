import { chromium } from 'playwright-core'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' })
try {
  const page = await browser.newPage({ baseURL: process.env.BASE_URL || 'http://127.0.0.1:3000' })
  page.setDefaultTimeout(8000)
  await page.goto('/')
  await page.locator('.role-picker').waitFor()
  const blocked = await page.request.post('/api/passport', { data: { from: '2026-01', to: '2026-02' } })
  assert.equal(blocked.status(), 403)
  await page.locator('.role-picker').click()
  await page.getByRole('dialog').getByText('Tenant workspace').click()
  await page.getByRole('button', { name: 'Create passport' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('From').selectOption({ index: 1 })
  const dl = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Signed JSON' }).click()
  const bytes = await readFile(await (await dl).path())
  const signed = JSON.parse(bytes)
  assert.equal(signed.payload.payments.length, 2)
  assert.equal(signed.payload.demo, true)
  assert.ok(!Object.hasOwn(signed.payload.payments[0], 'note'))
  await dialog.getByText('Cancel').click()
  await page.getByText('Check a signed copy').click()
  const input = dialog.locator('input[type=file]')
  const check = (buffer) => input.setInputFiles({ name: 'copy.json', mimeType: 'application/json', buffer })
  await check(bytes)
  await dialog.getByText('Signature matches').waitFor()
  signed.payload.payments[0].amount++
  await check(Buffer.from(JSON.stringify(signed)))
  await dialog.getByText(/Signature does not match/).waitFor()
  console.log('Signed passport role, period, signature and tampering checks passed.')
} finally {
  await browser.close()
}
