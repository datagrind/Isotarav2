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
the route (see `SPEC.md` section 9).

## 1. Public, indexable

| URL | File | Render | JSON-LD | Shows | Task |
|---|---|---|---|---|---|
| `/` | `(site)/page.tsx` | Static | `Organization`, `WebSite` | Hero with the neighborhood art and a search box; newest rentals and homes for sale; links to the city and landing pages; "List your home free" and "Are you the owner?" entry points | L2 |
| `/{state}/{city}` | `(site)/[state]/[city]/page.tsx` | Request | `BreadcrumbList`, `ItemList` | City overview with live counts; newest listings; ladder of landing-page links; directory of all public-record homes, paginated with `?page=` (each page is indexable with its own canonical, `?page=N`; a page past the end is a 404) | L2 |
| `/{state}/{city}/rentals` and `/{state}/{city}/homes-for-sale` | `(site)/[state]/[city]/rentals/[[...filters]]/page.tsx`, `…/homes-for-sale/[[...filters]]/page.tsx` | Static | `BreadcrumbList`, `ItemList` | All rentals, or all homes for sale, in the city | L2 |
| `…/rentals/{beds}` | same | Static | same | Example `/ca/citrus-heights/rentals/2-bedroom` | L2 |
| `…/rentals/{band}` | same | Static | same | Example `/ca/citrus-heights/rentals/under-2000` | L2 |
| `…/rentals/{beds}/{band}` | same | Static | same | Example `/ca/citrus-heights/rentals/2-bedroom/under-2000`, H1 "2 bedroom rentals in Citrus Heights, CA under $2,000" | L2 |
| `/{state}/{city}/{address-slug}` | `(site)/[state]/[city]/[address]/page.tsx` | Static (homes with a public listing are prebuilt; the rest render on first request) | One accommodation type by property type (see `SPEC.md` section 6); plus `RealEstateListing` + `Offer` when a listing is active; `BreadcrumbList` | The canonical page for a home: photos or illustrated cover, public-record facts, sale history, the active listing if any, verified owner details, five "planned" fact slots, "Are you the owner?", share | L1 |

Landing-page values:

- `{beds}`: `studio`, `1-bedroom`, `2-bedroom`, `3-bedroom`, `4-bedroom` (4 or more).
- `{band}` for rentals: `under-1500`, `under-2000`, `under-2500`, `under-3000`, `under-4000`.
- `{band}` for sale: `under-300000`, `under-400000`, `under-500000`, `under-600000`, `under-800000`.
- 36 pages per kind, 72 per city. Any other filter value is a 404. Segment order is fixed:
  beds, then band.
- A landing page with no matching listing renders with `noindex,follow` and is left out of the
  sitemap. It shows the nearest broader page and the newest listings instead.

Unknown `{state}`/`{city}` (not an active market) and unknown address slugs are a 404.

Property pages that are public but `noindex,follow`: sample homes (unless
`LISTINGS_INDEX_SAMPLE=1`), and a home a user added while posting once it has no public listing.

## 2. Public, not indexable (except `/post`, which is indexable)

| URL | File | Render | Shows | Task |
|---|---|---|---|---|
| `/l/{shortId}` | `(site)/l/[shortId]/page.tsx` | Static | The share link for one listing. Same view as the property page with that listing in front. Listing-specific Open Graph and Twitter tags; `noindex,follow`; canonical → the property page | L1 |
| `/search` | `(site)/search/page.tsx` | Request | GET form, works without JavaScript. Parameters: `kind` (`rent`, `sale`), `city` (a city name, slug or ZIP), `zip`, `min`, `max` (whole dollars), `beds` (`0`–`4`; the same buckets as the landing pages, `4` = four or more), `baths` (`1`, `1.5`, `2`, `3` = at least), `q` (address text), `page`. Results are listings; an address query also lists matching homes, which is how "Are you the owner?" on the home page finds a home (`?find=address#address`). `noindex,follow`; canonical → the matching landing page when the filters equal one | L2 |
| `/post` | `(site)/post/page.tsx` | Static | "List your home free": what a listing includes, how it works, the cities that are live, and the entry to one-step publishing for Isotara owners. Indexable, in `static.xml` | L3b |
| `/sign-in`, `/sign-up` | `(auth)/sign-in/page.tsx`, `(auth)/sign-up/page.tsx` | Request | The ported access panel, backed by Supabase Auth. Keeps a `next` return path | L3a |
| `/auth/confirm` | `auth/confirm/route.ts` | Request | Email-confirmation callback | L3a |
| `/claim/{propertyId}` | `claim/[propertyId]/page.tsx` | Request | Explains the claim and what verification will be. Signed out: sign-up or sign-in, then returns here. Signed in: confirm button creates the claim and opens the editor | L3a |
| `/styleguide` | `(site)/styleguide/page.tsx` | Static | Every ported pattern on one page, for design review. `noindex,nofollow`, disallowed in robots.txt, not linked from the site | F1 |

`proxy.ts` (the Next.js 16 name for middleware) refreshes the Supabase session cookie for
`/account/*`, `/claim/*`, `/sign-in`, `/sign-up` and `/auth/*`. It also matches any path that
contains a percent sign and answers `400` when that path cannot be decoded (for example
`/l/%E0%A4%A`), which Next.js would otherwise answer with a bare `500`. No URL of the site
contains a percent sign, so ordinary public pages never pass through it.

## 3. Signed-in account (not indexable, all Request)

| URL | File | Shows | Task |
|---|---|---|---|
| `/account` | `(account)/account/page.tsx` | The claimed homes with their verification status, the number of listings with links to manage them and to "Publish from Isotara", sign out | L3a |
| `/account/homes/{propertyId}` | `(account)/account/homes/[propertyId]/page.tsx` | Owner editor: description, corrected beds/baths/sq ft, features, photos; verification status ("Pending. Verification by mailed postcard is planned.") | L3a |
| `/account/listings` | `(account)/account/listings/page.tsx` | My listings, any status (Active, Paused, Closed, Expired), each with its expiry date and Renew, Pause / Resume, Close / Reopen, Edit, View, and the share link | L3b |
| `/account/listings/new` | `(account)/account/listings/new/page.tsx` | Post a rental or a home for sale: address and ZIP, rent or sale, price, available date, beds, baths, sq ft, unit label, title, description, contact (name plus email or phone; prefilled from the account). Photos are added on the next screen. Works without JavaScript | L3b |
| `/account/listings/{listingId}/edit` | `(account)/account/listings/[listingId]/edit/page.tsx` | "Your listing is live" notice with the public and share links after posting; the photo uploader; the edit form. Somebody else's listing is a 404 | L3b |
| `/account/isotara` | `(account)/account/isotara/page.tsx` | Rentals managed in Isotara, each with one "Publish" button, or "Published · View" and "Unpublish" | L3b |

Signed out, every account URL redirects to `/sign-in?next=…` and returns after sign-in. `next`
accepts only a path on this site.

## 4. SEO infrastructure

| URL | File | Output | Task |
|---|---|---|---|
| `/robots.txt` | `robots.ts` | Allow `/`; disallow `/account`, `/claim`, `/sign-in`, `/sign-up`, `/auth`, `/search`, `/styleguide`; `Sitemap:` line. `/l/` is not disallowed, so share cards can be fetched; those pages are `noindex` by meta tag | L2 |
| `/sitemap.xml` | `sitemap.xml/route.ts` | Sitemap index. Lists only the child files that have at least one URL | L2 |
| `/sitemaps/static.xml` | `sitemaps/[name]/route.ts` | Home, `/post`, city pages | L2 |
| `/sitemaps/landing.xml` | same | Landing pages that have at least one listing | L2 |
| `/sitemaps/listings-{n}.xml` | same | Property pages that carry a public listing, with `lastmod` | L2 |
| `/sitemaps/properties-{n}.xml` | same | All other property pages, 45,000 per file | L2 |

Any other name under `/sitemaps/`, or a number past the last file, is a 404. Sample homes are in
no sitemap unless `LISTINGS_INDEX_SAMPLE=1`; with only the sample data loaded, the index holds
`static.xml` and `landing.xml`. User-added homes with no public listing are in no sitemap. Share
URLs (`/l/…`), search and account pages are never listed.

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
| `createClaim`, `saveOwnerDetails` | `lib/listings/actions/claims.ts` | Creates a pending claim and calls the `OwnershipVerifier`; saves owner details | L3a |
| `revealContact` | `lib/listings/actions/contact.ts` | Returns a public listing's contact; 10 requests per 10 minutes per visitor address, taken from the entry of `X-Forwarded-For` that our own proxy wrote (`LISTINGS_TRUSTED_PROXY_HOPS`, default 1), never from what the client sends. In memory, per process | L1 |
| `createListing`, `updateListing`, `setListingStatus`, `renewListing` | `lib/listings/actions/listings.ts` | Posting and upkeep. `createListing` finds the home by its address slug or creates it, inserts the listing and its contact row. Resuming an expired listing gives it a fresh 60 days. The small buttons (renew, pause, close) are plain POST forms that redirect back with a fixed `?notice=` or `?error=` code | L3b |
| `recordPhotos`, `removePhoto`, `updatePhotoAlt` | `lib/listings/actions/photos.ts` | Photo rows for objects the browser uploaded, for a listing or a claim | L3a |
| `publishManagedRental`, `unpublishManagedRental` | `lib/listings/actions/publish.ts` | The one-action Isotara auto-publish. Publish finds or creates the home at the rental's address and creates one rental listing for that `source_ref` (title, description and facts come only from the rental record; the contact is the account's name and email). Publishing again re-activates the same row and refreshes its facts; unpublish closes it | L3b |

Every action runs as the signed-in user through the user's own Supabase client, so the database
rules in `DATA_MODEL.md` decide what is allowed; the actions validate input for good messages and
turn database refusals into plain sentences. Every write action revalidates the affected
property, share, city, landing and home paths, the sitemap index and the sitemap files
(`revalidateHome` in `lib/listings/revalidate.ts`). It does so at once and again about four
seconds later: a page that was being regenerated at the moment of the write is stored afterwards
with the old state, and the second pass expires that copy. Such a page can show the earlier state
for those few seconds. The account pages do not prefetch public pages.
