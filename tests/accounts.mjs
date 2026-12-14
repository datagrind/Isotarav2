// Run against a disposable database. Each run creates two linked accounts.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium } from 'playwright-core'

const baseURL = process.env.BASE_URL || 'http://127.0.0.1:3000'
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' })
const errors = []
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const state = async (page) => (await (await page.request.get('/api/state')).json()).data

async function register(name, invite = '') {
  const page = await browser.newPage({ baseURL })
  page.setDefaultTimeout(10000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto('/#register')
  await page.locator('input[name=name]').fill(name)
  await page.locator('input[name=email]').fill(randomUUID() + '@example.com')
  const password = page.locator('input[name=password]')
  await password.fill(randomUUID())
  if (invite) await page.locator('input[name=invite]').fill(invite)
  const registration = page.waitForResponse((r) => r.url().endsWith('/api/register'))
  await password.press('Enter')
  const response = await registration
  assert.equal(response.status(), 200, await response.text())
  await password.waitFor({ state: 'hidden' })
  return page
}

async function send(page, text) {
  await page.getByLabel('Message', { exact: true }).fill(text)
  await button(page, 'Send message').click()
  await page.getByRole('log').getByText(text, { exact: true }).waitFor()
}

try {
  const owner = await register('Sam Owner')
  await owner.getByText('Properties', { exact: true }).first().click()
  const dialog = owner.getByRole('dialog')
  async function add(kind, fields) {
    const label = 'Add ' + kind
    await button(owner, label).click()
    for (const [name, value] of Object.entries(fields)) {
      await dialog.locator('input[name=' + name + ']').fill(value)
    }
    await button(dialog, label).click()
    await owner.getByRole('dialog', { name: label, exact: true }).waitFor({ state: 'hidden' })
  }
  await add('property', { name: 'Cedar Park', address: '45 Cedar St, Oakland, CA 94601' })
  await owner.getByRole('heading', { name: 'Cedar Park' }).click()
  await add('unit', { name: 'Suite 12' })
  await dialog.getByText('Suite 12', { exact: true }).click()
  await add('lease', { name: 'Jamie Tenant', rent: '1750', end: new Date().getFullYear() + 1 + '-12-31' })
  await button(dialog, 'Invite tenant').click()
  await button(dialog, 'Create invitation').click()
  const invitation = await dialog.getByLabel('Invitation', { exact: true }).inputValue()
  const code = invitation.trim().split(/\s+/).at(-1)
  assert.match(code, /^[a-f0-9]{64}$/)
  await button(dialog, 'Done').click()

  const tenant = await register('Jamie Tenant', code)
  const tenantData = await state(tenant)
  assert.equal(tenantData.user.role, 'tenant')
  assert.deepEqual(
    tenantData.units.map((u) => u.name),
    ['Suite 12'],
  )
  assert.equal((await state(owner)).units[0].linked, true)
  await tenant.getByText('Messages', { exact: true }).first().click()
  const question = 'Is there a package room?'
  await send(tenant, question)
  await owner.reload()
  await owner.getByText('Messages', { exact: true }).first().click()
  await owner.getByRole('log').getByText(question, { exact: true }).waitFor()
  const reply = 'Yes, next to the lobby.'
  await send(owner, reply)
  await tenant.reload()
  await tenant.getByText('Messages', { exact: true }).first().click()
  await tenant.getByRole('log').getByText(reply, { exact: true }).waitFor()

  const denied = await tenant.request.post('/api/action', {
    data: { type: 'property', name: 'Unauthorized', address: '1 Main Street', image: 0 },
  })
  assert.ok([400, 403].includes(denied.status()))
  assert.equal((await state(owner)).properties.length, 1)
  await tenant.locator('.account').click()
  const logout = tenant.waitForResponse((r) => r.url().endsWith('/api/logout'))
  await tenant.getByRole('button', { name: /sign out|log out/i }).click()
  assert.ok((await logout).ok())
  assert.equal(await state(tenant), null)
  assert.equal((await state(owner)).user.role, 'owner')
  assert.deepEqual(errors, [])
  console.log('Owner and tenant registration, invitation, messaging, permissions and logout passed.')
} finally {
  await browser.close()
}
