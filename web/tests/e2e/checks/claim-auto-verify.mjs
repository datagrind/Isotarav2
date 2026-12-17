// claim-auto-verify: phase B, the local-only instant verifier is on.
import { cleanupUser } from '../data.mjs'
import { PASSWORD, randomId } from '../harness.mjs'
import { visibleText } from '../lib/html.mjs'

export default {
  name: 'claim-auto-verify',
  phase: 'B',
  proves: 'with the local auto-verifier on, a new user claims a home and saves details; the editor shows the verified state and the public page shows the owner description with no service-role step',
  async run(ctx, t) {
    const stamp = randomId(6)
    const home = (await ctx.freeHomes())[0]
    const homePath = `/${home.state.toLowerCase()}/${home.city_slug}/${home.address_slug}`
    const email = `verify-auto-${stamp}@example.test`
    const description = `Verified owner description (${stamp}).`
    cleanupUser(ctx, email)

    const { page, problems } = await ctx.launch()
    await t.step('claim and save details', async () => {
      await page.goto(`${ctx.base}/claim/${home.id}`)
      await page.getByRole('link', { name: 'Create an account' }).click()
      await page.getByLabel('Full name').fill('Vera Verified')
      await page.getByLabel('Email').fill(email)
      await page.getByLabel('Password').fill(PASSWORD)
      await page.getByRole('button', { name: 'Create account' }).click()
      await page.waitForURL(`${ctx.base}/claim/${home.id}`)
      await page.getByRole('button', { name: 'Yes, claim this home' }).click()
      await page.waitForURL(`${ctx.base}/account/homes/${home.id}`)
      await page.getByLabel('Description').fill(description)
      await page.getByLabel('Features').fill('Solar panels')
      await page.getByRole('button', { name: 'Save details' }).click()
      await page.getByText('Saved', { exact: true }).waitFor()
      await page.reload()
      t.check('the editor shows the verified state', (await page.locator('.ls-status').innerText()).startsWith('Verified owner'), await page.locator('.ls-status').innerText())
    })

    await t.step('database and public page', async () => {
      const claim = (await ctx.db.from('owner_claims').select('id,status,method').eq('property_id', home.id)).data?.[0]
      t.check('the claim is verified by the dev-auto method', claim?.status === 'verified' && claim?.method === 'dev-auto', JSON.stringify(claim))
      const anon = await ctx.dataApi(`property_owner_details?select=claim_id,description,features,visible&claim_id=eq.${claim.id}`)
      t.check('the details row is readable with the publishable key (visible = true)', anon.body?.length === 1 && anon.body[0].visible === true && anon.body[0].description === description, JSON.stringify(anon))
      const publicPage = await ctx.fetchPage(homePath)
      const text = visibleText(publicPage.html)
      t.check('the home page shows "From the verified owner" and the description', text.includes('From the verified owner') && text.includes(description))
      t.check('the home page shows the feature', text.includes('Solar panels'))
    })
    t.check('no console errors, warnings or failed requests', problems.length === 0, [...new Set(problems)].join(' | '))
  },
}
