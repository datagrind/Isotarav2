import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { createApi } from '../server/api.ts'

async function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'isotara-'))
  const file = join(dir, 'app.db')
  let api = createApi(file)
  const server = createServer((req, res) => api(req, res))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.close()
    await once(server, 'close')
    api.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const address = server.address()
  assert(address && typeof address === 'object')
  const base = 'http://127.0.0.1:' + address.port
  function browser(jar = new Map<string, string>()) {
    async function request(path: string, body?: object, expected = 200, origin = base) {
      const response = await fetch(base + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers: { origin, cookie: [...jar.values()].join('; '), 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      for (const cookie of response.headers.getSetCookie()) {
        assert.match(cookie, /HttpOnly/)
        assert.match(cookie, /SameSite=/)
        jar.set(cookie.split('=')[0]!, cookie.split(';')[0]!)
      }
      const result = await response.json()
      assert.equal(response.status, expected, JSON.stringify(result))
      if (expected >= 400) assert(result.error)
      return result
    }
    return {
      request,
      jar,
      state: async () => (await request('state')).data,
      action: (action: object, status = 200) => request('action', action, status),
    }
  }
  return {
    browser,
    restart() {
      api.close()
      api = createApi(file)
    },
  }
}

const account = { name: 'Taylor', email: 'Taylor@example.com', password: 'testing long password' }
const property = { type: 'property', name: 'Elm Court', address: '9 Elm Street', image: 0 }

test('owner workspaces are isolated and sessions survive restart but end at logout', async (t) => {
  const { browser, restart } = await setup(t)
  const a = browser(),
    b = browser()
  assert.equal(await a.state(), null)
  await a.action(property, 401)
  await a.request('register', account, 403, 'https://other.example')
  await a.request('register', account)
  await a.action(property)
  restart()
  assert.equal((await a.state()).properties[0].name, property.name)
  await b.request('register', { ...account, email: 'taylor@example.com' }, 409)
  await b.request('register', { ...account, email: 'other@example.com' })
  assert.deepEqual((await b.state()).properties, [])
  const stale = browser(new Map(a.jar))
  await a.request('logout', {})
  assert.equal(await stale.state(), null)
  await a.request('login', { ...account, password: 'wrong password' }, 401)
  await a.request('login', account)
  assert.equal((await a.state()).properties.length, 1)
})

test('only the latest invitation can be redeemed, once, for the correct unit', async (t) => {
  const { browser } = await setup(t)
  const owner = browser(),
    tenant = browser(),
    other = browser()
  await owner.request('register', account)
  const propertyId = (await owner.action(property)).data.properties[0].id
  const unitId = (await owner.action({ type: 'unit', propertyId, name: '1A' })).data.units[0].id
  await owner.action({ type: 'unit', propertyId, name: '1B' })
  const issue = { type: 'invite', unitId }
  await owner.action(issue, 400)
  await owner.action({
    type: 'lease',
    unitId,
    tenant: 'Ali',
    start: '2026-01-01',
    end: '2026-12-31',
    rent: 120000,
  })
  const replaced = (await owner.action(issue)).invite
  const invite = (await owner.action(issue)).invite
  assert.match(invite, /^[a-f0-9]{64}$/)
  const registration = { ...account, name: 'Ali', email: 'ali@example.com', invite }
  await tenant.request('register', { ...registration, invite: replaced }, 400)
  await tenant.request('register', registration)
  await other.request('register', { ...registration, email: 'other@example.com' }, 400)
  await owner.action(issue, 400)
  assert.equal((await owner.state()).units[0].linked, true)
  await tenant.request('logout', {})
  await tenant.request('login', registration)
  const data = await tenant.state()
  assert.equal(data.user.role, 'tenant')
  assert.equal(data.units.length, 1)
  assert.equal(data.units[0].id, unitId)
  await tenant.action(issue, 403)
  await tenant.action(property, 400)
  await tenant.action({ type: 'message', unitId, text: 'Hello' })
  assert.equal((await owner.state()).messages[0].text, 'Hello')
})

test('demo role switching shares one browser workspace across logout', async (t) => {
  const { browser } = await setup(t)
  const a = browser(),
    b = browser()
  const demo = { role: 'owner' }
  const original = (await a.request('demo', demo)).data
  const unitId = original.units[0].id
  await a.action({ type: 'invite', unitId }, 403)
  await a.action({ type: 'message', unitId, text: 'Demo note' })
  await a.request('logout', {})
  assert.equal(await a.state(), null)
  const tenant = (await a.request('demo', { role: 'tenant' })).data
  assert.equal(tenant.user.name, original.units[0].tenant)
  assert.equal(tenant.units.length, 1)
  assert(tenant.messages.some((m: { text: string }) => m.text === 'Demo note'))
  assert.equal((await a.request('demo', demo)).data.messages.length, original.messages.length + 1)
  assert.equal((await b.request('demo', demo)).data.messages.length, original.messages.length)
})
