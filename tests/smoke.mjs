// One isolated demo workspace, shared between the owner's and tenant's views.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const baseURL = process.env.BASE_URL || 'http://127.0.0.1:3000'
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' })
const page = await browser.newPage({ baseURL })
page.setDefaultTimeout(10000)
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
const dialog = page.getByRole('dialog')
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const navigate = (name) => button(page.getByRole('navigation', { name: 'Workspace' }), name).click()
async function submit(name) {
  await button(dialog, name).click()
  await dialog.waitFor({ state: 'hidden' })
}

async function switchRole(role) {
  await page.locator('.role-picker').click()
  await dialog.getByRole('button', { name: new RegExp('^' + role + ' workspace') }).click()
  await button(page, role + ' workspace').waitFor()
}

async function verifyPayment() {
  const row = page.getByRole('row').filter({ hasText: 'Avery Brooks' })
  const cells = row.getByRole('cell')
  assert.equal(await cells.nth(3).innerText(), '$500.25')
  assert.equal(await cells.nth(4).innerText(), '$1,249.75')
  assert.equal(await cells.nth(5).innerText(), 'Partial')
}

try {
  await page.goto('/')
  await button(page, 'Quick add').click()
  await button(dialog, 'Record payment').click()
  await dialog.getByLabel('Tenant & unit').selectOption('u3')
  await dialog.locator('[name=amount]').fill('500.25')
  await dialog.locator('[name=method]').selectOption('Check')
  await submit('Record payment')
  await verifyPayment()
  await page.reload()
  await verifyPayment()

  const title = 'Bathroom fan rattles'
  const description = 'The fan rattles whenever the light is on.'
  await switchRole('Tenant')
  await navigate('Maintenance')
  await button(page, 'New request').click()
  await dialog.locator('[name=title]').fill(title)
  await dialog.locator('[name=description]').fill(description)
  await submit('Create request')
  await page.getByText(title, { exact: true }).waitFor()

  const reason = 'Please confirm the transfer date.'
  const response = 'I confirmed the receipt date with the bank.'
  await navigate('Rent history')
  await button(page, 'Dispute month').first().click()
  await dialog.locator('[name=reason]').fill(reason)
  await submit('Send dispute')

  await switchRole('Owner')
  await navigate('Maintenance')
  await page.getByText(title, { exact: true }).click()
  await dialog.getByText(description, { exact: true }).waitFor()
  await dialog.getByText('Maya Bennett', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await navigate('Rent roll')
  await page.getByRole('button', { name: /^Disputes/ }).click()
  await button(page.locator('.rent-case').filter({ hasText: reason }), 'Respond').click()
  await dialog.locator('[name=response]').fill(response)
  await submit('Send response')

  await switchRole('Tenant')
  await navigate('Rent history')
  await page.getByText(response, { exact: true }).waitFor()
  await button(page, 'Rent passport').click()
  const month = await dialog.getByLabel('Through').inputValue()
  await dialog.getByLabel('From').selectOption(month)
  const print = page.locator('.rent-print')
  await print.waitFor({ state: 'attached' })
  assert.equal(await print.isVisible(), false)
  await page.emulateMedia({ media: 'print' })
  await print.waitFor()
  assert.equal(await dialog.isVisible(), false)
  const printed = await print.innerText()
  await page.emulateMedia({ media: 'screen' })
  const download = page.waitForEvent('download')
  await button(dialog, 'Download CSV').click()
  const csv = await download
  assert.equal(csv.suggestedFilename(), 'Isotara-rent-' + month + '-to-' + month + '.csv')
  const content = await readFile(await csv.path(), 'utf8')
  assert.equal(content.split('Monthly summary').length - 1, 1)
  assert.ok(content.includes('Owner-recorded payment'))
  for (const output of [content, printed]) {
    for (const expected of ['Maya Bennett', reason, response]) assert.ok(output.includes(expected), expected)
    assert.ok(!output.includes('Avery Brooks'))
  }
  assert.deepEqual(errors, [])
  console.log('Demo payment persistence, maintenance, dispute resolution, passport CSV and print passed.')
} finally {
  await browser.close()
}
