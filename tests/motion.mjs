import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const baseURL = process.env.BASE_URL || 'http://127.0.0.1:3000'
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' })
const page = await browser.newPage({ baseURL, viewport: { width: 1440, height: 950 }, reducedMotion: 'no-preference' })
page.setDefaultTimeout(10000)
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
const button = (name) => page.getByRole('button', { name, exact: true })
const dialog = page.getByRole('dialog')
const evening = button('Evening lights')
const pause = button('Pause neighborhood animation')
const play = button('Play neighborhood animation')
const scene = page.locator('.neighborhood')

async function checkScene(dusk, paused) {
  await (paused ? play : pause).waitFor()
  assert.equal(await evening.getAttribute('aria-pressed'), String(dusk))
  await page.waitForFunction((isDusk) => {
    const day = document.querySelector('.nh-day')
    const night = document.querySelector('.nh-dusk')
    return day && night && getComputedStyle(day).opacity === (isDusk ? '0' : '1') &&
      getComputedStyle(night).opacity === (isDusk ? '1' : '0')
  }, dusk)
  const running = await scene.evaluate((svg) => svg.getAnimations({ subtree: true })
    .some((a) => a instanceof CSSAnimation && a.playState === 'running'))
  assert.equal(running, !paused, 'Neighborhood animation state')
}

try {
  await page.goto('/')
  await checkScene(false, false)
  await evening.click()
  await checkScene(true, false)
  await pause.click()
  await page.reload()
  await checkScene(true, true)
  await play.click()
  await evening.click()
  await checkScene(false, false)

  const point = page.getByRole('button', { name: /transactions, income/ }).nth(1)
  await point.hover()
  const tip = page.locator('.chart-tip')
  const month = await tip.locator('b').innerText()
  const values = await tip.locator('strong').allTextContents()
  assert.equal(values.length, 3)
  await point.click()
  await dialog.getByText(month + ' cash flow', { exact: true }).waitFor()
  assert.deepEqual(await dialog.locator('.flow-summary b').allTextContents(), values)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })

  await page.keyboard.press('Control+k')
  const search = dialog.getByRole('searchbox')
  await search.waitFor()
  await page.waitForFunction(() => document.activeElement?.matches('input[type=search]'))
  await page.keyboard.press('ArrowDown')
  const option = dialog.getByRole('option', { selected: true })
  assert.equal(await option.innerText(), 'Properties')
  assert.equal(await search.getAttribute('aria-activedescendant'), await option.getAttribute('id'))
  await page.keyboard.press('Enter')
  await page.getByRole('heading', { name: 'Properties', exact: true }).waitFor()

  // The previous play action cleared the manual pause. Only the OS preference pauses this visit.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await checkScene(false, true)
  await page.locator('.role-picker').click()
  await dialog.getByRole('button', { name: /^Tenant workspace/ }).click()
  await button('Tenant workspace').waitFor()
  await page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name: 'Rent history' }).click()
  const timeline = page.getByRole('region', { name: 'Payment timeline' })
  const stops = timeline.getByRole('button')
  await stops.first().waitFor()
  assert.equal(await stops.count(), 12)
  assert.deepEqual(await timeline.evaluate((el) => el.getAnimations({ subtree: true }).map(a => a.animationName)), [])
  const earliest = stops.first()
  const target = await earliest.getAttribute('aria-controls')
  await earliest.press('Enter')
  const focused = page.locator('.rent-record:focus')
  assert.equal(await focused.getAttribute('id'), target)
  assert.ok((await earliest.getAttribute('aria-label')).includes(await focused.getAttribute('aria-label')))
  const box = await focused.boundingBox()
  assert.ok(box.y >= 0 && box.y < page.viewportSize().height)
  await button('Rent passport').click()
  assert.equal(await dialog.locator('.rent-pass').evaluate((el) => el.getAnimations({ subtree: true }).length), 0)
  assert.deepEqual(errors, [])
  console.log('Scene controls, chart details, keyboard navigation, timeline and reduced motion passed.')
} finally {
  await browser.close()
}
