// claim: "Are you the owner?" end to end in Chromium, then privacy and the verification rules.
import { cleanupUser } from '../data.mjs'
import { PASSWORD, SCREENS, randomId, savePng } from '../harness.mjs'
import { h1Texts, visibleText } from '../lib/html.mjs'

export default {
  name: 'claim',
  phase: 'A',
  proves: 'sign up, claim, save details and a photo; the pending claim stays private; only a verified claim shows on the public page; another user cannot read, edit or verify it; sign-in messages and redirects are safe',
  async run(ctx, t) {
    const stamp = randomId(6)
    const home = (await ctx.freeHomes())[0]
    if (!home) throw new Error('no unclaimed sample home is left')
    const street = home.unit ? `${home.address_line} ${home.unit}` : home.address_line
    const homePath = `/${home.state.toLowerCase()}/${home.city_slug}/${home.address_slug}`
    const email = `verify-owner-${stamp}@example.test`
    const name = 'Casey Claimant'
    const description = `Quiet corner lot, sunny back garden. (${stamp})`
    const rest = (query, options) => ctx.dataApi(query, options)
    cleanupUser(ctx, email)

    const { page, context, problems, browser } = await ctx.launch()
    let claim

    // --- Signed out, then create an account and land back on the claim page, signed in
    await t.step('signed-out claim page', async () => {
      await page.goto(`${ctx.base}/claim/${home.id}`)
      t.check('claim page signed out: h1 asks the question', (await page.locator('h1').innerText()).startsWith('Are you the owner of'), await page.locator('h1').innerText())
      t.check('claim page signed out: honest verification copy', (await page.locator('main').innerText()).includes('That is not available yet. Until your claim is verified, what you add stays private.'))
      t.check('claim page signed out: Create an account and Sign in', (await page.getByRole('link', { name: 'Create an account' }).count()) === 1 && (await page.getByRole('link', { name: 'Sign in', exact: true }).count()) >= 1)
      await page.getByRole('link', { name: 'Create an account' }).click()
      await page.waitForURL(/\/sign-up\?next=/)
      t.check('sign-up keeps the claim page as next', new URL(page.url()).searchParams.get('next') === `/claim/${home.id}`, page.url())
      await page.getByLabel('Full name').fill(name)
      await page.getByLabel('Email').fill(email)
      await page.getByLabel('Password').fill(PASSWORD)
      await page.getByRole('button', { name: 'Create account' }).click()
      await page.waitForURL(`${ctx.base}/claim/${home.id}`)
      t.check('after sign-up the claim page shows "Yes, claim this home" (signed in)', (await page.getByRole('button', { name: 'Yes, claim this home' }).count()) === 1)
    })

    // --- Claim, then the editor
    await t.step('claim and editor', async () => {
      await page.getByRole('button', { name: 'Yes, claim this home' }).click()
      await page.waitForURL(`${ctx.base}/account/homes/${home.id}`)
      await page.getByText('Verification by mailed postcard is planned').waitFor()
      t.check('the editor shows the pending state', (await page.locator('.ls-status').innerText()).startsWith('Pending'), await page.locator('.ls-status').innerText())
      await page.getByLabel('Description').fill(description)
      await page.getByLabel('Bedrooms').fill('4')
      await page.getByLabel('Features').fill('Updated kitchen\nFenced yard')
      await page.getByRole('button', { name: 'Save details' }).click()
      await page.getByText('Saved', { exact: true }).waitFor()
      await page.reload()
      t.check('reload shows the description', (await page.getByLabel('Description').inputValue()) === description)
      t.check('reload shows the corrected bedrooms (4)', (await page.getByLabel('Bedrooms').inputValue()) === '4')
      t.check('reload shows the two features', (await page.getByLabel('Features').inputValue()) === 'Updated kitchen\nFenced yard')
      await page.getByLabel('Bathrooms').fill('lots')
      await page.getByRole('button', { name: 'Save details' }).click()
      await page.getByText('Enter bathrooms from 0 to 20').waitFor()
      t.check('a bad value comes back with a message and keeps what was typed', (await page.getByLabel('Bathrooms').inputValue()) === 'lots')
      await page.reload()
    })

    // --- Photo
    let photoSrc
    await t.step('photo upload', async () => {
      await page.locator('input[type=file]').setInputFiles(savePng('claim-front.png', 96, 60, [40, 120, 90]))
      await page.locator('.ls-photos img').first().waitFor()
      t.check('one photo is shown after the upload', (await page.locator('.ls-photos li').count()) === 1)
      await page.getByLabel('Describe this photo').fill('Front of the house')
      await page.getByLabel('Describe this photo').blur()
      await page.getByText('Description saved.').waitFor()
      await page.reload()
      t.check('reload shows the photo and its alt text', (await page.locator('.ls-photos li').count()) === 1 && (await page.getByLabel('Describe this photo').inputValue()) === 'Front of the house')
      photoSrc = await page.locator('.ls-photos img').first().getAttribute('src')
      t.check('the thumbnail loads', await page.locator('.ls-photos img').first().evaluate((img) => img.complete && img.naturalWidth > 0))
    })

    // --- Privacy of the pending claim (publishable key, no session)
    await t.step('privacy while pending', async () => {
      const claims = await ctx.db.from('owner_claims').select('id,status,user_id').eq('property_id', home.id)
      claim = claims.data?.[0]
      t.check('the claim is pending in the database', claim?.status === 'pending', JSON.stringify(claims.data))
      const owned = {
        details: (await ctx.db.from('property_owner_details').select('claim_id,visible').eq('claim_id', claim.id)).data,
        photos: (await ctx.db.from('listing_photos').select('id').eq('claim_id', claim.id)).data,
      }
      t.check('the rows exist (the service role sees them), details not visible', owned.details.length === 1 && owned.details[0].visible === false && owned.photos.length === 1, JSON.stringify(owned))
      const anon = {
        claim: await rest(`owner_claims?select=*&id=eq.${claim.id}`),
        claimsForHome: await rest(`owner_claims?select=id&property_id=eq.${home.id}`),
        details: await rest(`property_owner_details?select=*&claim_id=eq.${claim.id}`),
        photos: await rest(`listing_photos?select=*&claim_id=eq.${claim.id}`),
      }
      t.check('anonymous: the claim is not readable', Array.isArray(anon.claim.body) ? anon.claim.body.length === 0 : anon.claim.status >= 400, JSON.stringify(anon.claim))
      t.check('anonymous: no claim is listed for the home', Array.isArray(anon.claimsForHome.body) ? anon.claimsForHome.body.length === 0 : anon.claimsForHome.status >= 400)
      t.check('anonymous: the details row is not readable', anon.details.status === 200 && anon.details.body.length === 0, JSON.stringify(anon.details))
      t.check('anonymous: the claim photo rows are not readable', anon.photos.status === 200 && anon.photos.body.length === 0, JSON.stringify(anon.photos))
      const publicPage = await ctx.fetchPage(homePath)
      t.check('the home page answers 200', publicPage.status === 200, `got ${publicPage.status}`)
      t.check("the home's public page does not show the owner's description", !publicPage.html.includes(description) && !visibleText(publicPage.html).includes('From the verified owner'))
      t.check("the home's public page does not show the owner's features or photo", !publicPage.html.includes('Updated kitchen') && !publicPage.html.includes('Fenced yard') && !publicPage.html.includes('Front of the house'))
    })

    // --- A second user
    await t.step('a second user', async () => {
      const other = await ctx.newUser('second')
      const asOther = (query) => rest(query, { token: other.token })
      const seen = {
        claims: (await asOther(`owner_claims?select=*&id=eq.${claim.id}`)).body,
        details: (await asOther(`property_owner_details?select=*&claim_id=eq.${claim.id}`)).body,
        photos: (await asOther(`listing_photos?select=*&claim_id=eq.${claim.id}`)).body,
      }
      t.check("the second user's session reads none of the first user's claim, details or photos", seen.claims.length === 0 && seen.details.length === 0 && seen.photos.length === 0, JSON.stringify(seen))

      // Edits: refused or matching no row, and the owner's data is unchanged.
      const edit = await other.client.from('property_owner_details').update({ description: 'Defaced by another user' }).eq('claim_id', claim.id).select()
      t.check("the second user cannot edit the first user's details", Boolean(edit.error) || (edit.data ?? []).length === 0, JSON.stringify(edit))
      const insertDetails = await other.client.from('property_owner_details').insert({ claim_id: claim.id, description: 'Planted by another user' }).select()
      t.check("the second user cannot add details to the first user's claim", Boolean(insertDetails.error), JSON.stringify(insertDetails))
      const stealPhoto = await other.client.from('listing_photos').update({ alt: 'Defaced' }).eq('claim_id', claim.id).select()
      t.check("the second user cannot edit the first user's photo", Boolean(stealPhoto.error) || (stealPhoto.data ?? []).length === 0)
      const wipe = await other.client.from('owner_claims').delete().eq('id', claim.id).select()
      t.check("the second user cannot delete the first user's claim", Boolean(wipe.error) || (wipe.data ?? []).length === 0)
      const still = await ctx.db.from('property_owner_details').select('description').eq('claim_id', claim.id).single()
      t.check("the first user's details are unchanged", still.data?.description === description, JSON.stringify(still))

      // The second user cannot verify a claim of their own.
      const target = (await ctx.freeHomes()).find((candidate) => candidate.id !== home.id)
      const forged = await other.client.from('owner_claims').insert({ property_id: target.id, user_id: other.id, status: 'verified' }).select()
      t.check('the second user cannot insert a claim that is already verified', Boolean(forged.error), JSON.stringify(forged))
      const forgedMethod = await other.client.from('owner_claims').insert({ property_id: target.id, user_id: other.id, method: 'dev-auto' }).select()
      t.check('the second user cannot choose the verification method', Boolean(forgedMethod.error), JSON.stringify(forgedMethod))
      const own = await other.client.from('owner_claims').insert({ property_id: target.id, user_id: other.id }).select('id,status')
      t.check('a plain claim is accepted and starts pending', !own.error && own.data?.[0]?.status === 'pending', JSON.stringify(own))
      const bump = await other.client.from('owner_claims').update({ status: 'verified' }).eq('id', own.data?.[0]?.id ?? '').select()
      t.check('the second user cannot update their claim to verified', Boolean(bump.error) || (bump.data ?? []).length === 0, JSON.stringify(bump))
      const after = await ctx.db.from('owner_claims').select('status').eq('id', own.data?.[0]?.id ?? '').single()
      t.check('their claim is still pending in the database', after.data?.status === 'pending', JSON.stringify(after))

      // In the browser: the first user's editor is not theirs.
      const second = await browser.newContext({ viewport: { width: 1440, height: 900 } })
      const secondPage = await second.newPage()
      await ctx.signIn(secondPage, other.email, other.password, `/account/homes/${home.id}`)
      await secondPage.waitForURL(/\/claim\//)
      t.check("the second user opening the first user's editor is sent to the claim page", new URL(secondPage.url()).pathname === `/claim/${home.id}`, secondPage.url())
      await second.close()
    })

    // --- Remove the photo (storage and row), then verify as the stand-in postcard step
    await t.step('remove the photo', async () => {
      const storageUrl = new URL(decodeURIComponent(new URL(photoSrc, ctx.base).searchParams.get('url'))).href
      t.check('before removal the stored file is public (200)', (await fetch(storageUrl)).status === 200, storageUrl)
      await page.getByRole('button', { name: 'Remove photo 1' }).click()
      await page.getByText('Photo removed.').waitFor()
      await page.reload()
      t.check('after removal and reload the photo is gone', (await page.locator('.ls-photos li').count()) === 0)
      const gone = await fetch(storageUrl)
      t.check('the stored file is gone too', gone.status === 400 || gone.status === 404, `status ${gone.status}`)
    })

    await t.step('verification (the stand-in for the postcard step)', async () => {
      const verified = await ctx.db.from('owner_claims').update({ status: 'verified', method: 'postcard', verified_at: new Date().toISOString() }).eq('id', claim.id).select('status')
      t.check('the service role marks the claim verified (what a real verifier will do)', verified.data?.[0]?.status === 'verified', JSON.stringify(verified))
      await page.goto(`${ctx.base}/account/homes/${home.id}`)
      await page.getByLabel('Description').fill(description)
      await page.getByRole('button', { name: 'Save details' }).click()
      await page.getByText('Saved', { exact: true }).waitFor()
      await page.reload()
      t.check('the editor now shows the verified state', (await page.locator('.ls-status').innerText()).startsWith('Verified owner'), await page.locator('.ls-status').innerText())
      const row = await rest(`property_owner_details?select=claim_id,description,features,visible&claim_id=eq.${claim.id}`)
      t.check('the details row is now readable with the publishable key (visible)', row.status === 200 && row.body.length === 1 && row.body[0].visible === true && row.body[0].description === description, JSON.stringify(row))
      const publicPage = await ctx.fetchPage(homePath)
      const text = visibleText(publicPage.html)
      t.check('the home page now says "From the verified owner"', text.includes('From the verified owner'))
      t.check("the home page shows the owner's description", text.includes(description))
      t.check("the home page shows the owner's features", text.includes('Updated kitchen') && text.includes('Fenced yard'))
      t.check('the home page still has exactly one h1', h1Texts(publicPage.html).length === 1)
    })

    // --- Account, sign-out, sign-in messages, redirects
    await t.step('account and sign-out', async () => {
      await page.goto(`${ctx.base}/account`)
      const account = await page.locator('main').innerText()
      t.check('the account page lists the home as verified', account.includes(street) && /verified/i.test(account), account.slice(0, 200))
      await page.screenshot({ path: `${SCREENS}/claim-account-1440.png`, fullPage: true }).catch(() => {})
      await page.getByRole('button', { name: 'Sign out' }).click()
      await page.waitForURL(`${ctx.base}/`)
      await page.goto(`${ctx.base}/account`)
      t.check('signed out: /account redirects to /sign-in?next=%2Faccount', page.url() === `${ctx.base}/sign-in?next=%2Faccount`, page.url())
    })

    await t.step('sign-in messages and redirects', async () => {
      await page.goto(`${ctx.base}/sign-in`)
      await page.getByLabel('Email').fill(email)
      await page.getByLabel('Password').fill('wrong-password-1')
      await page.getByRole('button', { name: 'Sign in' }).click()
      await page.locator('.error[role=alert]').waitFor()
      const wrongPassword = await page.locator('.error[role=alert]').innerText()
      await page.goto(`${ctx.base}/sign-in`)
      await page.getByLabel('Email').fill(`nobody-${stamp}@example.test`)
      await page.getByLabel('Password').fill('wrong-password-1')
      await page.getByRole('button', { name: 'Sign in' }).click()
      await page.locator('.error[role=alert]').waitFor()
      const unknownEmail = await page.locator('.error[role=alert]').innerText()
      t.check('a wrong password and an unknown email give the identical message', wrongPassword === unknownEmail && wrongPassword.length > 0, `"${wrongPassword}" vs "${unknownEmail}"`)
      t.check('and it does not say which was wrong', !/no account|not found|unknown|incorrect password/i.test(wrongPassword), wrongPassword)
      for (const evil of ['//evil.test', 'https://evil.test', '/\\evil.test']) {
        const fresh = await browser.newContext()
        const p = await fresh.newPage()
        await p.goto(`${ctx.base}/sign-in?next=${encodeURIComponent(evil)}`)
        await p.getByLabel('Email').fill(email)
        await p.getByLabel('Password').fill(PASSWORD)
        await p.getByRole('button', { name: 'Sign in' }).click()
        await p.waitForURL(/\/account$/)
        t.check(`sign-in with next=${evil} lands on /account on this site`, new URL(p.url()).origin === ctx.base && new URL(p.url()).pathname === '/account', p.url())
        await fresh.close()
      }
    })

    t.check('no console errors, warnings or failed requests in the claim browser', problems.length === 0, [...new Set(problems)].join(' | '))
    await context.close()
  },
}
