# Isotara Listings — route map

Status: **Built** on branch `feat/isotara-listings`. All paths are under `web/app/`. URLs are
lowercase; an upper-case state or city segment is a 404. `{state}` is the two-letter code in
lowercase (`ca`), `{city}` is the city slug (`citrus-heights`).

Rendering: **Static** = statically generated, revalidated every hour and on demand after writes
(twice: at once and about four seconds later, see section 5). **Request** = server-rendered per
request. Every route is server-rendered; none depends on client JavaScript to show its content,
and "Show contact", search, sign-in, claiming and posting work with JavaScript off. Two things
need JavaScript: adding or removing photos, and the header's switch from "Sign in" to "Account"
after sign-in (the public header is static). The "Task" column names the work package that built
the route (see `SPEC.md` section 9; tasks named P, B or E are Phase 2, `ADDRESSES.md` section 6).

Phase 2 ("every US address") changed what exists: a city page exists for any city that has a home
or is in the address files, a property URL also answers for an address that is only in the
address files (a **bare page**), and posting and claiming work at any US address. Where the
address files come from and how they are read is in `ADDRESSES.md` and `ADDRESS_FILES.md`.

## 1. Public, indexable

| URL | File | Render | JSON-LD | Shows | Task |
|---|---|---|---|---|---|
| `/` | `(site)/page.tsx` | Static | `Organization`, `WebSite` | Hero with the neighborhood art and a search box; newest rentals and homes for sale; links to the city and landing pages; "List your home free" and "Are you the owner?" entry points | L2 |
| `/{state}/{city}` | `(site)/[state]/[city]/page.tsx` | Request | `BreadcrumbList`; `ItemList` when the page lists homes | Any city that has a home row or is in the address files. Counts (homes on record, addresses in the files, rentals, homes for sale); newest listings; ladder of landing-page links; the directory of public-record homes, paginated with `?page=` (its own canonical, `?page=N`; a page past the end is a 404). A city with no public-record home shows "Find a home by its address" (a GET form to `/search`) in place of the directory. Indexable only when the city has at least one indexable home, otherwise `noindex,follow` | L2, B2a |
| `/{state}/{city}/rentals` and `/{state}/{city}/homes-for-sale` | `(site)/[state]/[city]/rentals/[[...filters]]/page.tsx`, `…/homes-for-sale/[[...filters]]/page.tsx` | Static (featured cities are prebuilt; any other city renders on first request) | `BreadcrumbList`, `ItemList` | All rentals, or all homes for sale, in the city | L2, B2a |
| `…/rentals/{beds}` | same | Static | same | Example `/ca/citrus-heights/rentals/2-bedroom` | L2 |
| `…/rentals/{band}` | same | Static | same | Example `/ca/citrus-heights/rentals/under-2000` | L2 |
| `…/rentals/{beds}/{band}` | same | Static | same | Example `/ca/citrus-heights/rentals/2-bedroom/under-2000`, H1 "2 bedroom rentals in Citrus Heights, CA under $2,000" | L2 |
| `/{state}/{city}/{address-slug}` | `(site)/[state]/[city]/[address]/page.tsx` | Static (homes with a public listing are prebuilt; the rest render on first request) | One accommodation type by property type (see `SPEC.md` section 6); plus `RealEstateListing` + `Offer` when a listing is active; `BreadcrumbList` | The canonical page for a home: photos or illustrated cover, public-record facts, sale history, the active listing if any, verified owner details, the fact slots (Census tract statistics and FEMA flood zone are live; the others are "planned"), "Are you the owner?", share | L1, E |
| the same URL, for an address without a home row | same file, `BareAddressView` | Static, on first request | `BreadcrumbList` only | The **bare page**: the address, city, county and ZIP from the address file, the unit count when known, the fact slots that have a value, "Claim this home" (→ `/claim/at/…`), "List this home" (→ `/account/listings/new?at=…`), the source dataset with a link to `/data-sources`. Always `noindex,follow`, canonical to itself, in no sitemap. Opening it writes nothing | B1 |
| `/data-sources` | `(site)/data-sources/page.tsx` | Static | `BreadcrumbList` | Where the data comes from: the address datasets of the current release with licence and address count (read from the release's `index.json`), Census statistics, FEMA flood zones, the ZIP reference, and who adds listings. Indexable, in `static.xml` | B2a |

Landing-page values:

- `{beds}`: `studio`, `1-bedroom`, `2-bedroom`, `3-bedroom`, `4-bedroom` (4 or more).
- `{band}` for rentals: `under-1500`, `under-2000`, `under-2500`, `under-3000`, `under-4000`.
- `{band}` for sale: `under-300000`, `under-400000`, `under-500000`, `under-600000`, `under-800000`.
- 36 pages per kind, 72 per city. Any other filter value is a 404. Segment order is fixed:
  beds, then band.
- A landing page with no matching listing renders with `noindex,follow` and is left out of the
  sitemap. It shows the nearest broader page and the newest listings instead.

How a property URL resolves (`lib/listings/property-page.ts`), in this order:

1. A `listings.properties` row with that slug → the home's page.
2. A row for the same address under another spelling (`…-boulevard` for `…-blvd`) → `308` to the
   row's URL.
3. The address is in the address files → the bare page; under another spelling → `308` to the
   files' spelling. So every address has exactly one URL.
4. None of these → 404. An upper-case segment, a state that is not a state, or a city that has
   neither a home nor an address file is a 404 too.

When the address store cannot be read, a URL that needs it fails with a `500` and is not kept in
the page cache, so a temporary failure is never stored as "this address does not exist".

Which property pages are indexable is one database rule, `listings.property_indexable`
(`DATA_MODEL.md` 1.11): a public listing, or a verified owner claim, or facts from a
public-records import. Everything else is `noindex,follow` and in no sitemap: bare pages, a home
created by posting or claiming once it has no public listing and no verified claim (a pending
claim does not count), and sample homes (unless `LISTINGS_INDEX_SAMPLE=1`).

## 2. Public, not indexable (except `/post`, which is indexable)

| URL | File | Render | Shows | Task |
|---|---|---|---|---|
| `/l/{shortId}` | `(site)/l/[shortId]/page.tsx` | Static | The share link for one listing. Same view as the property page with that listing in front. Listing-specific Open Graph and Twitter tags; `noindex,follow`; canonical → the property page | L1 |
| `/search` | `(site)/search/page.tsx` | Request | GET form, works without JavaScript. Parameters: `kind` (`rent`, `sale`), `city` (`City, ST`, a city name or a ZIP), `zip`, `min`, `max` (whole dollars), `beds` (`0`–`4`; the same buckets as the landing pages, `4` = four or more), `baths` (`1`, `1.5`, `2`, `3` = at least), `q` (address text), `page`. Results are listings in any US city. An address query (`q` starting with a house number, with a place in `city` or at the end of `q`: `7501 sunrise blvd 95610`) also lists, under "Homes matching this address", the homes that have a row and the addresses of the address files that have none, each linking to its page; this is how "Are you the owner?" on the home page finds a home (`?find=address#address`). A home that has a row is found there even when the address files do not hold its address or its state (the place is then read from the ZIP reference or from the cities that have homes), and under another spelling of its street (`boulevard` for `blvd`): the key of the typed street is looked up in the city, or in each city of the ZIP. Under the results the line "Is your home not here? Add its address and claim it" opens `/claim/new` with the typed ZIP and street. `q` alone may also be a place (`San Diego, CA`, `92101`). With JavaScript the street box suggests addresses (`/api/addresses`). `noindex,follow`; canonical → the matching landing page when the filters equal one. The rules are in `components/listings/browse/search-plan-core.ts` | L2, B2b |
| `/api/addresses` | `api/addresses/route.ts` | Request | JSON for the suggestion box: `q` (starts with a house number, 3 to 100 characters) and a place (`zip`, or `state` + `city` slug, or `place` text) → `{ hits: [{ line, city, state, zip, path }] }`, at most 8. Reads the address files only; never writes; nothing about listings or people. `X-Robots-Tag: noindex`; a 200 is `Cache-Control: private, max-age=300`. 120 requests a minute per visitor for this and the next route together (then `429` with `Retry-After`); `503` when the address store cannot be read | B2b |
| `/api/addresses/zip` | `api/addresses/zip/route.ts` | Request | `zip` → `{ zip, state, cities: [{ slug, name }] }` for the post form; `404` for an unknown ZIP. Same limits and headers | B2b |
| `/post` | `(site)/post/page.tsx` | Static | "List your home free": what a listing includes, how it works, that any US address can be listed, cities with listings, and the entry to one-step publishing for Isotara owners. Indexable, in `static.xml` | L3b, B2a |
| `/sign-in`, `/sign-up` | `(auth)/sign-in/page.tsx`, `(auth)/sign-up/page.tsx` | Request | The ported access panel, backed by Supabase Auth. Keeps a `next` return path | L3a |
| `/auth/confirm` | `auth/confirm/route.ts` | Request | Email-confirmation callback | L3a |
| `/claim/{propertyId}` | `claim/[propertyId]/page.tsx` | Request | Explains the claim and what verification will be. Signed out: sign-up or sign-in, then returns here. Signed in: confirm button creates the claim and opens the editor | L3a |
| `/claim/at/{state}/{city}/{address-slug}` | `claim/at/[state]/[city]/[address]/page.tsx` | Request | The same for an address that has no home row yet (from a bare page). Sign-in first. If the home has a row by now it redirects to `/claim/{propertyId}`; an address in neither place is a 404. Confirming creates the home row from the address file, then the claim. Asks for the ZIP code when the address file has none. Opening the page writes nothing | B1 |
| `/claim/new` | `claim/new/page.tsx`, `components/listings/claim/ClaimNewForm.tsx` | Request | Claim a home by typing its address, for a home that has no page yet (an address the files do not hold). Sign-in first. Fields: ZIP code, street address (suggestions from that ZIP with JavaScript), unit. `?zip=` and `?address=` prefill it. Submitting finds or creates the home (the same server function as posting), creates the pending claim and opens the owner editor. An unknown ZIP code or an address without a house number is refused with a message at its field and no row. Opening the page writes nothing. Works without JavaScript. `noindex,nofollow` | B3 |
| `/styleguide` | `(site)/styleguide/page.tsx` | Static | Every ported pattern on one page, for design review. `noindex,nofollow`, disallowed in robots.txt, not linked from the site | F1 |

`proxy.ts` (the Next.js 16 name for middleware) refreshes the Supabase session cookie for
`/account/*`, `/claim/*`, `/sign-in`, `/sign-up` and `/auth/*`. It also matches any path that
contains a percent sign and answers `400` when that path cannot be decoded (for example
`/l/%E0%A4%A`), which Next.js would otherwise answer with a bare `500`. No URL of the site
contains a percent sign, so ordinary public pages never pass through it.

## 3. Signed-in account (not indexable, all Request)

| URL | File | Shows | Task |
|---|---|---|---|
| `/account` | `(account)/account/page.tsx` | The claimed homes with their verification status, "Claim a home by its address" (to `/claim/new`), the number of listings with links to manage them and to "Publish from Isotara", sign out | L3a, B3 |
| `/account/homes/{propertyId}` | `(account)/account/homes/[propertyId]/page.tsx` | Owner editor: description, corrected beds/baths/sq ft, features, photos; verification status ("Pending. Verification by mailed postcard is planned.") | L3a |
| `/account/listings` | `(account)/account/listings/page.tsx` | My listings, any status (Active, Paused, Closed, Expired), each with its expiry date and Renew, Pause / Resume, Close / Reopen, Edit, View, and the share link | L3b |
| `/account/listings/new` | `(account)/account/listings/new/page.tsx` | Post a rental or a home for sale at any US address: ZIP code first, then the street address (suggestions from that ZIP with JavaScript; a "City" choice when the ZIP has several cities), unit, rent or sale, price, available date, beds, baths, sq ft, title, description, contact (name plus email or phone; prefilled from the account). `?at={state}/{city}/{address-slug}` prefills the address of a bare page ("List this home"). Photos are added on the next screen. Works without JavaScript | L3b, B1, B2b |
| `/account/listings/{listingId}/edit` | `(account)/account/listings/[listingId]/edit/page.tsx` | "Your listing is live" notice with the public and share links after posting; the photo uploader; the edit form. Somebody else's listing is a 404 | L3b |
| `/account/isotara` | `(account)/account/isotara/page.tsx` | Rentals managed in Isotara, each with one "Publish" button, or "Published · View" and "Unpublish" | L3b |

Signed out, every account URL redirects to `/sign-in?next=…` and returns after sign-in. `next`
accepts only a path on this site.

## 4. SEO infrastructure

| URL | File | Output | Task |
|---|---|---|---|
| `/robots.txt` | `robots.ts` | Allow `/`; disallow `/account`, `/claim`, `/sign-in`, `/sign-up`, `/auth`, `/search`, `/api`, `/styleguide`; `Sitemap:` line. `/l/` is not disallowed, so share cards can be fetched; those pages are `noindex` by meta tag | L2 |
| `/sitemap.xml` | `sitemap.xml/route.ts` | Sitemap index. Lists only the child files that have at least one URL | L2 |
| `/sitemaps/static.xml` | `sitemaps/[name]/route.ts` | Home, `/post`, `/data-sources`, and the page of every city that has at least one indexable home (with `lastmod`) | L2, B2a |
| `/sitemaps/landing.xml` | same | Landing pages that have at least one listing, in any city | L2, B2a |
| `/sitemaps/listings-{n}.xml` | same | Property pages that carry a public listing, with `lastmod` | L2 |
| `/sitemaps/properties-{n}.xml` | same | All other indexable property pages, 45,000 per file | L2 |

Any other name under `/sitemaps/`, or a number past the last file, is a 404. The property files
are read from the view `sitemap_properties`, which lists exactly the homes for which
`property_indexable` is true, so the sitemaps and the robots tag cannot disagree. Bare pages have
no row and are therefore never listed; neither is a home whose only claim is pending. Sample
homes are in no sitemap unless `LISTINGS_INDEX_SAMPLE=1`; with only the sample data loaded, the
index holds `static.xml` and `landing.xml`. Share URLs (`/l/…`), search, the suggestion endpoints
and account pages are never listed.

The index and the files are cached for an hour and refreshed by every write (section 5), so a
home appears in `listings-{n}.xml` as soon as its listing is posted and leaves it when the
listing is paused, closed or expired by an action. A listing that simply runs out (its
`expires_at` passes with no action) leaves at the next hourly refresh.

Google Search Console: the root layout emits the verification meta tag when
`GOOGLE_SITE_VERIFICATION` is set.

## 5. Server actions

| Action | File | Does | Task |
|---|---|---|---|
| `signUp`, `signIn`, `signOut` | `lib/listings/actions/auth.ts` | Supabase Auth | L3a |
| `createClaim`, `createClaimAt`, `createClaimTyped`, `saveOwnerDetails` | `lib/listings/actions/claims.ts` | Creates a pending claim and calls the `OwnershipVerifier`; `createClaimAt` first creates the home of an address that has no row (from a bare page); `createClaimTyped` does the same from a typed ZIP code and street address (`/claim/new`), validated like the post form; saves owner details | L3a, B1, B3 |
| `revealContact` | `lib/listings/actions/contact.ts` | Returns a public listing's contact; 10 requests per 10 minutes per visitor address, taken from the entry of `X-Forwarded-For` that our own proxy wrote (`LISTINGS_TRUSTED_PROXY_HOPS`, default 1), never from what the client sends. In memory, per process | L1 |
| `createListing`, `updateListing`, `setListingStatus`, `renewListing` | `lib/listings/actions/listings.ts` | Posting and upkeep. `createListing` finds or creates the home at the typed address (any US ZIP code), inserts the listing and its contact row. Resuming an expired listing gives it a fresh 60 days. The small buttons (renew, pause, close) are plain POST forms that redirect back with a fixed `?notice=` or `?error=` code | L3b |
| `recordPhotos`, `removePhoto`, `updatePhotoAlt` | `lib/listings/actions/photos.ts` | Photo rows for objects the browser uploaded, for a listing or a claim | L3a |
| `publishManagedRental`, `unpublishManagedRental` | `lib/listings/actions/publish.ts` | The one-action Isotara auto-publish. Publish finds or creates the home at the rental's address (any US address) and creates one rental listing for that `source_ref` (title, description and facts come only from the rental record; the contact is the account's name and email). Publishing again re-activates the same row and refreshes its facts; unpublish closes it | L3b |

Every action runs as the signed-in user through the user's own Supabase client, so the database
rules in `DATA_MODEL.md` decide what is allowed; the actions validate input for good messages and
turn database refusals into plain sentences. One step is the exception: the home row itself.
Posting, claiming and publishing all call `findOrCreateHome` (`lib/listings/homes.ts`), which
reads the address from the address files (or, for an address the files do not have, the city and
county from the ZIP reference) and inserts the row with the service-role key, naming the
signed-in person in `created_by`. Signed-in users cannot insert a home directly, and the database
still caps new homes at 20 a day per person. When the listing or claim that the home was created
for is then refused (an account that already has 10 active listings, for example), the action
removes that home again (`discardHome`, the database function `listings.discard_home`), so a
refused request leaves no row. `ADDRESSES.md` section 4.6 describes how a typed
address is placed. Every write action revalidates the affected
property, share, city, landing and home paths, the sitemap index and the sitemap files
(`revalidateHome` in `lib/listings/revalidate.ts`). It does so at once and again about four
seconds later: a page that was being regenerated at the moment of the write is stored afterwards
with the old state, and the second pass expires that copy. Such a page can show the earlier state
for those few seconds. The account pages do not prefetch public pages.
