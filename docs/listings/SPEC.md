# Isotara Listings — Phase 1 subsystem spec

Status: **Approved by Ben and built** on branch `feat/isotara-listings` (local commits only, not
pushed). The text describes the system as built. Section 12 lists every place where the build
differs from the plan Ben approved.

Format: Markdown. Ben's standard for agent-facing specs is ASM (Agent Semantic Markup) per
`docs/ASM_SPEC.html`. That file is not in the repo yet (last checked against `origin/main` at
`332b143`), and neither are `AGENTS.md` or `WORKFLOW.md`. These four documents convert to ASM once
the spec file is added.

**Phase 2 ("every US address", `ADDRESSES.md`) was built on top of this and changes parts of
it.** This document still describes Phase 1 as it was built; where Phase 2 replaced something,
the newer documents are right:

| In this document | Since Phase 2 |
|---|---|
| D5: listings only in an active market | Replaced by D24: posting and claiming work at any US address; `listings.markets` only names featured cities |
| D11: all five fact slots show "planned" | Census tract statistics and the FEMA flood zone are live (`ADDRESSES.md` section 5) |
| Homes come from a parcel import into Postgres (§4, §5) | Addresses live in Parquet files in an object store; a home gets a row only when someone posts or claims it. `npm run import` only loads the local sample data |
| A signed-in user inserts the home row when posting (§4.3, §7) | Only the server inserts homes (`findOrCreateHome`); `DATA_MODEL.md` 1.2 |
| Which pages are indexable (§6) | One database rule, `property_indexable`; `ROUTE_MAP.md` section 1 |
| City and landing pages exist for market cities (§4.2) | For any city with a home or in the address files |
| Four migration files; 11 verify steps; the check list of §8 | Five migration files; 12 steps; the Phase 2 checks are in `ADDRESSES.md` section 6.4 |

Companion documents:

- `DATA_MODEL.md` — the `listings` schema, RLS, and the migration files to be written.
- `ROUTE_MAP.md` — every route, how it renders, and what SEO output it carries.
- `PORT_MAP.md` — which isotarav2 components and styles port as-is, which change, which wait.
- `ADDRESSES.md`, `ADDRESS_FILES.md`, `DATA_LICENSES.md` — Phase 2: every US address.

---

## 1. Goal

A public, Google-searchable site for homes and rentals, launching in ZIP 95610
(Citrus Heights, CA). Phase 1 is "be searchable first": server-rendered pages, clean URLs,
sitemaps, structured data, share links. The Isotara verification layer is later work; Phase 1
leaves extension points for it and builds none of it.

## 2. What Explore found

| Finding | Evidence |
|---|---|
| isotarav2 is a Vite + React 19 single-page app with a plain Node HTTP server and SQLite | `package.json`, `server/index.ts:1-49`, `README.md:7` |
| Client-rendered only: empty `#root`, hash routes, one static `<title>`, no meta, canonical, Open Graph or JSON-LD | `src/index.html:1-14`, `src/main.tsx:198-202`, `src/main.tsx:329-331` |
| A workspace is one JSON blob per owner; no relational tables for homes | `server/api.ts:58-75` |
| A property is `name`, free-text `address`, cover index 0–5. No city, state, ZIP, beds, baths, sq ft, year built, lot size, coordinates or description | `src/model.ts:2-12` |
| No photo upload. `home0.webp`–`home5.webp` are six illustrated covers chosen by index | `src/Property.tsx:378-390`, `server/domain.ts:101-111` |
| No map view and no map library | grep in `src/`, `package.json:18-24` |
| Auth is custom: scrypt passwords, cookie sessions, roles by session | `server/api.ts:12-17`, `server/api.ts:152-168` |
| Design system: 9 hand-written CSS files, 9 root tokens, DM Sans + Newsreader, lucide icons, native `<dialog>` modals, illustrated art | `src/style.css:1-21`, `src/ui.tsx:15-58`, `public/` |
| Baseline is green under Node 24: 16 unit tests, build, 5 browser scenarios | run in this session |
| The `isotara` Supabase project exists (Postgres 17) but is paused; its schema could not be read | Supabase project list; `list_tables` refused |
| A full local Supabase stack runs in this container: Postgres 17.12, Auth, Data API, Storage | started and stopped as a probe |
| Next.js 16.5.2 builds with the repo's React 19.3.1, TypeScript 7.0.2 and Node 24 | probe build in scratch |

Ben's decision after Explore: the stack is Next.js (App Router) + Supabase. Keep isotarav2's
UI/UX, components and art direction and port them. Listings lives in the existing `isotara`
Supabase project in a dedicated `listings` schema.

## 3. Decisions

Decisions marked **(Ben)** are product or policy calls. Each has a recommended default; approving
the plan accepts the defaults.

| # | Decision | Why |
|---|---|---|
| D1 **(Ben)** | The Next.js app is a new self-contained package in `web/`. The legacy Vite app at the repo root is not edited and not deleted in Phase 1. | Keeps the legacy `npm run verify` green, touches no non-Listings file, and gives the port a clean home. Removing the legacy app is a later, separate decision. |
| D2 **(Ben)** | Phase 1 ports the design system and the parts Listings uses. The workspace views (Overview, Rent, Books, Maintenance, Messages, Statement, Integrity) are not ported in Phase 1. | They are not needed to be searchable, and porting their SQLite/JSON backend to Supabase is a project of its own. `PORT_MAP.md` lists each one. |
| D3 **(Ben)** | Auto-publish reads managed rentals from a contract relation, `listings.managed_rentals`. In Phase 1 it is a table; when the Isotara workspace lives in Supabase it becomes a view over the real tables with the same columns. | I could not read the paused project, so I do not know where managed rentals live. The one-action publish, the adapter interface and the UI are all real; only the feed into that relation is open. |
| D4 **(Ben)** | A claim is unverified until ownership verification exists. Owner-provided details are saved, and shown on the public page only once the claim is verified. Phase 1 ships a stub verifier (always "pending, postcard planned") and a local-only auto-verifier for tests. Ben confirmed: unverified claims stay private. | Otherwise anyone can write on the public page of someone else's home. The database enforces it: `visible` is derived from the claim's status by a trigger and no user can set it. |
| D5 **(Ben)** | Listings can be posted only for addresses in an active market (one row today: 95610). | Outside the market there are no property or landing pages to carry the listing. Markets are rows, so adding a ZIP is data, not code. |
| D6 | No map view in Phase 1. `lat`/`lng` columns exist and stay empty until a source provides them. | The brief says "map view if the existing UI supports one cleanly". It has none; adding one means a new library and a tile provider. |
| D7 | Owner of record is never ingested. The import record type has no owner field. | "Excluded from display" is safest when the data never enters the system. Postcard verification needs the property address, not the owner's name. |
| D8 | The property page is the one canonical, indexable page per home. An active listing shows on it. The share URL `/l/{shortId}` renders the same view with listing-specific Open Graph tags, `noindex`, canonical → property page. | One URL per home for Google; one link per listing for Facebook, groups and Craigslist. |
| D9 | Contact details are not in the HTML or JSON-LD. A "Show contact" button fetches them through a rate-limited server action. | Cuts scraping and spam without building an email relay. |
| D10 | Landing pages with zero matching listings are `noindex,follow` and left out of the sitemap. They still render. | Empty pages read as soft 404s and hurt credibility. |
| D11 | All five computed-fact slots (rent estimate, price estimate, school district, flood zone, nearby sales) render a "planned" state. No values. | The brief: sources are TBD, do not fake values. Each slot is a provider that can go live independently. |
| D12 | Rendering uses the route-segment model (`revalidate`, `generateStaticParams`), not the opt-in Cache Components flag. | It is the stable default in Next.js 16.5 and is enough for static pages with timed and on-demand revalidation. |
| D13 | Sample data is fictional, flagged `is_sample`, labelled "Sample data" on the page, and `noindex` unless `LISTINGS_INDEX_SAMPLE=1`. The sample importer refuses a non-local database. | Sample rows must never look like real homes to Google or to people. |
| D14 | No new CSS framework, component library, ORM, validation library or map library. Validation follows the legacy `field()`/`amount()` convention. | "Must look like Isotara, not a new app." |

### New dependencies (approved by Ben with the plan)

All in `web/package.json`. The root `package.json` is not changed.

| Package | Version | Why |
|---|---|---|
| `next` | 16.5.2 | The framework Ben chose |
| `@supabase/supabase-js` | 2.120.1 | Supabase client |
| `@supabase/ssr` | 0.12.7 | Cookie-based Supabase Auth for Next.js server rendering |
| `supabase` (dev) | 3.6.0 | Supabase CLI: local stack and migration files |
| `react`, `react-dom`, `lucide-react`, `@fontsource-variable/dm-sans`, `@fontsource-variable/newsreader`, `typescript`, `@types/*`, `playwright-core` | same versions as the root package | Already used by isotarav2 |

## 4. Architecture

### 4.1 Layout

```
web/
  package.json  next.config.ts  tsconfig.json  proxy.ts  env.example  .gitignore  README.md
  AGENTS.md       written by `next dev`; points agents at the bundled Next.js docs
  app/            routes (see ROUTE_MAP.md)
  components/
    ui/           ported primitives: ui.tsx, Modal.tsx, Brand.tsx, Toast.tsx
    site/         SiteHeader, SiteFooter, AccountLink, Neighborhood, ListingCard, PropertyCard,
                  Breadcrumbs, JsonLd, footer-cities.ts
    listings/     property/  browse/  claim/  post/  shared/ (PhotoUploader, AccountShell)
                  (beside the components: browse/{data,meta,search-params,sitemap-data}.ts and
                  property/metadata.ts, the page-level reads and metadata builders)
  lib/
    supabase/     env.ts  anon.ts  server.ts  browser.ts  service-core.ts  service.ts
                  session.ts  proxy.ts
    listings/     types.ts config.ts slug.ts urls.ts landing.ts format.ts validation.ts
                  queries.ts revalidate.ts jsonld.ts sitemap.ts rate-limit.ts
                  facts/  verification/  sources/  import/  actions/  account/
  styles/         ported CSS (as-is) + listings-{site,property,browse,account,post}.css
  public/         mark.svg  home0-5.webp  neighborhood.webp  og-default.png
  data/sample/    95610-parcels.json
  scripts/        import.ts  seed-dev.ts  stack.mjs  make-og-default.mjs  verify/
  supabase/       config.jsonc  migrations/
  tests/          unit/  rls/  e2e/  fixtures/ (XSDs and deliberately broken pages, JSON-LD, sitemaps)
docs/listings/    these specs
```

`lib/listings/account/` holds signed-in reads shared by account pages (claims, photos, listings).
`lib/supabase/service-core.ts` is the secret-key client without the `server-only` guard, so the
CLI scripts and tests can load it; `service.ts` wraps it for the app.

Import rule: files under `web/lib`, `web/scripts` and `web/tests` use relative imports with
explicit `.ts` extensions, as the legacy repo does, so Node 24 runs them directly. `app/` and
`components/` may use the `@/` alias.

New CSS classes use the prefix `ls-` (existing prefixes: `pr-`, `svc-`, `rent-`, `books-`, `nh-`).

### 4.2 Rendering

| Page group | Mode |
|---|---|
| Home, property, landing, share | Static with `revalidate = 3600`; `generateStaticParams` from the database (returns `[]` if the database is unreachable at build); `dynamicParams = true`; server actions call `revalidatePath` after writes. Property pages are prebuilt for homes with a public listing; every other home is rendered on first request and then cached |
| City | Server-rendered per request, because the list of all homes is paged with `?page=` |
| Search | Server-rendered per request, `noindex` |
| Auth, claim, account | Server-rendered per request, `noindex` |
| `/sitemap.xml`, `/sitemaps/*.xml` | Route handlers, revalidated hourly and by every write (below) |
| `/robots.txt` | Route handler, revalidated hourly |

The `(site)` layout and its pages never read cookies or headers, so they stay static. The
"Sign in / Account" control in the header is a small client component. The footer's "Browse by
city" column reads the active markets on the server and is empty when no database is reachable.

A build with no database succeeds. Until the first hourly revalidation, the prebuilt home page
then shows its empty states; every other page renders from the database on request.

**Refresh after a write.** Every server action that changes a listing, a claim's visible details
or a photo calls `revalidateHome` (`lib/listings/revalidate.ts`). It expires the home page, the
city page, the property page, the share pages, both landing routes, the sitemap index and every
sitemap file. It does so twice: at once, and again four seconds later (`SECOND_PASS_MS`, run with
`after()` once the response is sent). The reason: Next.js stamps a cached page with the time it
was stored, not the time its data was read, so a page whose regeneration was already running
when the write happened is stored after the first pass with the old data and counts as fresh.
The second pass expires that copy. A page can therefore show the state from before a write for
at most about four seconds, never for the hourly period. The account pages do not prefetch public
pages, because a prefetch is what starts such a regeneration at the moment a button is pressed.
On a host without `waitUntil` the second pass is skipped and only the first runs.

### 4.3 Data access

| Client | File | Key | Used by |
|---|---|---|---|
| Public (cookie-less) | `lib/supabase/anon.ts` | publishable | Static public pages, sitemaps |
| Server (cookies) | `lib/supabase/server.ts` | publishable + user session | Auth, claim, account pages and actions; RLS applies as the user |
| Browser | `lib/supabase/browser.ts` | publishable + user session | Photo upload, header account state |
| Service | `lib/supabase/service.ts` | secret, server only | Import CLI, contact reveal, verifier status updates |

Every query selects from the `listings` schema with `.schema('listings')`. Environment:
`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`,
`NEXT_PUBLIC_SITE_URL`, `GOOGLE_SITE_VERIFICATION`, `LISTINGS_INDEX_SAMPLE`,
`LISTINGS_DEV_AUTO_VERIFY` (honoured only when the Supabase URL is local). The RLS tests also
read `LISTINGS_DB_URL`, the direct Postgres URL of the local stack. `web/env.example` documents
each one.

Local stacks: `node scripts/stack.mjs <start|reset|stop|status|env> --slot N` runs an isolated
Supabase stack per worktree (slot N uses API port 54321 + 100·N and Postgres port 54322 + 100·N),
so parallel worktrees never share a database.

### 4.4 Auth

Supabase Auth, email and password, with the same fields the legacy access panel collects (name,
email, password of 8+ characters). The name is stored in user metadata. `proxy.ts` refreshes the
session with `getClaims()` and matches only `/account/*`, `/claim/*`, `/sign-in`, `/sign-up` and
`/auth/*`, so public pages are never touched. Email confirmation works either way: if sign-up
returns no session the user sees "Check your email", and `/auth/confirm` completes it.

### 4.5 Photos

Bucket `listing-photos` (public read). The browser uploads to `{userId}/{uuid}.{ext}`; storage
policies allow a user to write only under their own folder. Limits: 12 photos per listing or
claim (a database trigger), 8 MB each and JPEG/PNG/WebP only (bucket settings). One uploader,
`components/listings/shared/PhotoUploader.tsx`, serves both the owner editor and the listing
form. Pages render photos with `next/image`. A home with no photos shows one of the
six illustrated covers, chosen by a hash of its id, captioned "Illustration, not a photo of this
home".

### 4.6 Extension points (interfaces only in Phase 1)

```ts
// lib/listings/import/adapter.ts — public parcel data. No owner fields exist on ParcelRecord.
export interface ParcelSourceAdapter {
  id: string                     // stored as properties.source; never changes once data is imported
  label: string
  sample?: boolean               // true for fictional data: rows load with is_sample = true
  fetch(opts: { zip: string }): AsyncIterable<ParcelRecord>
}

// lib/listings/verification/ownership.ts — planned method: mailed postcard code.
export interface OwnershipVerifier {
  id: string
  start(claim: OwnerClaim, property: Property): Promise<OwnershipStart>
  // OwnershipStart = { status: 'pending'; method: 'postcard'; message: string }
  //                | { status: 'verified'; method: 'dev-auto' }
  confirm(claim: OwnerClaim, code: string): Promise<{ ok: boolean; reason?: string }>
}

// lib/listings/verification/trust.ts — the later Isotara verification layer plugs in here.
export interface ListingTrustProvider {
  badges(listing: Listing | PublicListing, property: Property): Promise<TrustBadge[]>   // Phase 1: always []
}

// lib/listings/facts/provider.ts — rent estimate, price estimate, school district, flood zone, nearby sales.
export interface FactProvider {
  key: FactKey
  label: string
  status: 'planned' | 'available'                                       // Phase 1: all 'planned'
  summary: string                // one line: what the slot will show and from which public data
  load(property: Property): Promise<FactValue | null>
}

// lib/listings/sources/managed-rentals.ts — rentals already managed in Isotara.
export interface ManagedRentalSource {
  listForOwner(userId: string): Promise<ManagedRental[]>
  get(userId: string, sourceRef: string): Promise<ManagedRental | null>
}
```

Implementations in Phase 1: `sample` adapter (`import/sample.ts`); `postcardStubVerifier` and
`createDevAutoVerifier`, chosen by `getOwnershipVerifier()`; `noTrustProvider` behind
`getTrustProvider()` — the listing panel on the property and share pages already calls it and
renders whatever badges it returns (listing cards in search and browse do not show badges yet);
five planned providers in `facts/index.ts`; `createSupabaseManagedRentalSource()` over
`listings.managed_rentals`.

## 5. Scope item → implementation

| # | Scope item | Implementation |
|---|---|---|
| 1 | Public property pages from public parcel data | `listings.properties` + `property_sales`; `ParcelSourceAdapter`; sample adapter + `data/sample/95610-parcels.json` (24 fictional homes, 56 past sales); `npm run import -- --adapter sample --zip 95610`; page at `/{state}/{city}/{address-slug}`. A real county adapter is not written: the data source is Ben's to choose |
| 2 | Free listing posting (rent, FSBO) | `/post` explains it; `/account/listings/new` form: address, rent or sale, price, beds, baths, sq ft, description, contact; photos on the next screen. Posts go live at once, expire after 60 days, renewable. Up to 10 active listings per account. Manage at `/account/listings` (renew, pause, resume, close, reopen, edit) |
| 3 | Isotara auto-publish | `/account/isotara` lists the owner's managed rentals from `ManagedRentalSource`; one "Publish" button per rental creates or re-activates a listing (idempotent on `source = 'isotara'` + `source_ref`). The rentals come from the contract table `listings.managed_rentals` (decision D3); nothing feeds that table from the Isotara workspace yet |
| 4 | "Are you the owner?" claim flow | CTA on every property page → `/claim/{propertyId}` → sign up or sign in → claim row → `/account/homes/{propertyId}` editor (description, corrected beds/baths/sq ft, features, photos) with verification status. Details become public only when the claim is verified; nothing in Phase 1 verifies a claim outside local development |
| 5 | Search and browse | `/search` with GET form filters: kind, city or ZIP, min and max price, beds, baths, address text. City page lists listings and a paginated directory of public-record homes. No map view (decision D6) |
| 6 | Long-tail landing pages | 72 pages per city: 2 kinds × (any beds + 5 bed buckets) × (any price + 5 price bands). Example: `/ca/citrus-heights/rentals/2-bedroom/under-2000` |
| 7 | Computed public-data facts | Five slots on the property page, each a `FactProvider`, each rendering a "planned" state with one line on what it will show |
| 8 | Share links | `/l/{shortId}` with Open Graph and Twitter card tags per listing; "Share" control with copy-link and native share |
| 9 | Technical SEO | See section 6 |

## 6. SEO output

**Canonical URLs.** Lowercase, hyphenated: `/ca/citrus-heights/7421-quillfeather-way`. Every
indexable page emits a self-referencing canonical from `NEXT_PUBLIC_SITE_URL`.

**Metadata per page.** `title`, `description`, canonical, `robots`, Open Graph (`og:title`,
`og:description`, `og:url`, `og:type`, `og:site_name`, `og:image` + alt) and Twitter
(`summary_large_image`). The image is the listing's first photo, else `og-default.png`
(1200×630, made once from the existing neighborhood art).

**JSON-LD.** Only real, non-null values are emitted.

| Page | Types |
|---|---|
| Home | `Organization`, `WebSite` |
| City | `BreadcrumbList`, `ItemList` |
| Landing | `BreadcrumbList`, `ItemList` |
| Property, no active listing | One accommodation type by property type — `SingleFamilyResidence` (single family), `Apartment` (condo), `House` (townhouse, manufactured), `Accommodation` (multi-family, other), `Place` (land) — with address, bedrooms, bathrooms, floor size, year built; `BreadcrumbList`. Plain `Residence` is not used: schema.org gives it no bedroom or bathroom properties |
| Property with an active listing, and share page | The residence + `RealEstateListing` with an `Offer` (price, USD, lease or sell, valid-through; monthly unit price for rentals), `BreadcrumbList` |

**Sitemaps.** `/sitemap.xml` is a sitemap index. It points to `/sitemaps/static.xml`,
`/sitemaps/landing.xml`, `/sitemaps/listings-{n}.xml` and `/sitemaps/properties-{n}.xml`, each
capped at 45,000 URLs. Next.js does not generate a sitemap index itself, so these are route
handlers.

Sample homes are left out of the property and listing sitemaps unless `LISTINGS_INDEX_SAMPLE=1`.

**robots.txt.** Allows the public site, disallows `/account`, `/claim`, `/sign-in`, `/sign-up`,
`/auth`, `/search` and `/styleguide`, and names the sitemap index. `/l/` stays crawlable so
social networks can read share cards; those pages carry `noindex` in their meta tags.

**Search Console.** `GOOGLE_SITE_VERIFICATION` is emitted as the verification meta tag on every
page. Connecting is: set the variable, deploy, press Verify.

## 7. Security and privacy

- RLS on every `listings` table, explicit grants per role and per column, no blanket `GRANT ALL`
  to `anon` or `authenticated`.
- The Data API is public, so every rule holds in the database, not only in the app: slug and
  address normalisation for user-created homes, the 60-day expiry clamp, the 10-active-listings
  cap, the 12-photo cap, the Isotara-listing rule (own rental, same address, rent only), and
  claim visibility. `DATA_MODEL.md` lists the triggers and helper functions.
- The secret key is used only in server files and the import CLI.
- Contact details live in their own table that anonymous users cannot read.
- User text is rendered as plain text; lengths are capped server-side.
- Users cannot set their own claim to verified: the insert policy pins `status = 'pending'`, and
  only the service role updates it.
- Contact reveal is limited to 10 requests per 10 minutes per visitor address. The address is the
  entry of `X-Forwarded-For` that our own proxy wrote (`clientAddress` in `rate-limit.ts`): the
  last one by default, or the one `LISTINGS_TRUSTED_PROXY_HOPS` names. Entries a client sends
  itself sit to the left of it and are ignored. This needs a proxy in front of the app that sets
  the header, which Vercel and ordinary reverse proxies do; with the app exposed directly, set the
  variable to 0 and all visitors share one limit. The counters are in memory, per process, so
  they do not hold across several instances.
- A path whose percent-encoding cannot be decoded is answered `400` by `proxy.ts`. Next.js itself
  would answer such a path with a bare `500`.
- Known gaps, listed as TODOs, not built: "report this listing", EXIF stripping on uploaded
  photos, a durable rate limiter shared by all instances, and a `Content-Security-Policy` header
  (`X-Content-Type-Options`, `Referrer-Policy` and `X-Frame-Options` are sent).
- Any signed-in user can post a listing at any home in an active market, including one they do
  not own; nothing checks authority to list. The claim flow governs only the owner's extra
  details. The verification layer planned for later is where this is meant to be handled.
- A signed-in user can read `posted_by` (a user id) and `source_ref` (the Isotara rental id) of
  every public listing through the Data API; anonymous visitors cannot. Column grants cannot
  depend on the row, and owners need those columns for their own rows.
- Photos added to a pending claim: the photo rows are private until the claim is verified, but
  the files sit in the public bucket under an unguessable `{userId}/{uuid}` path. A private
  bucket with signed URLs would close that; it is not built.
- `properties.created_by` and `listing_photos.uploaded_by` (user ids, no names or emails) are
  readable by anonymous users.

## 8. Verification

One command, `npm run verify` in `web/`, runs everything below against a throwaway local Supabase
stack. It refuses to start unless the Supabase URL is local, never reads or writes `.env.local`,
and never touches the live project. `web/README.md` lists its flags.

| Step | What it proves |
|---|---|
| `typecheck` | `next typegen` and `tsc --noEmit` pass |
| `unit` | 130 unit tests (`node --test`): slugs, landing combinations, formatters, validation, import normalisation, JSON-LD builders, sitemap chunking, URL helpers, the rate limiter, fact slots, and the harness's own checkers against deliberately broken fixtures |
| `stack` | A local stack starts and `db reset` applies the four migration files to a clean database |
| `rls` | 62 database tests through the Data API as anonymous, as two users and as the service role: who can read and write what, the caps, the triggers, the views, storage |
| `data` | The sample import loads 24 homes; a second import inserts 0; the development seed loads |
| `build`, `app` | `next build` passes and `next start` answers |
| `e2e` (phase A) | See the checks below |
| `phase-b` | Rebuild with `LISTINGS_INDEX_SAMPLE=1` and `LISTINGS_DEV_AUTO_VERIFY=1`, then the two phase B checks |
| `legacy-scan` | `npx modern-web-guidance legacy-scan`: no finding in `app/`, `components/`, `lib/` or `styles/listings-*.css` |
| `legacy-app` | The legacy root `npm run verify` still passes: 16 unit tests, build, five browser scenarios |

Checks (`web/tests/e2e/checks/`). Expected values are read from the database at run time, not
hard-coded.

| Check | Phase | What it proves |
|---|---|---|
| `ssr` | A | Each public page type, fetched as raw HTML with no JavaScript: status, one `h1`, expected content, absolute canonical, Open Graph and Twitter tags, the Search Console tag, `noindex` exactly where it belongs, the 404 cases, and no contact email or phone in any page |
| `jsonld` | A | Every JSON-LD block parses and follows the rules: allowed types and the expected types per page, required properties, absolute same-origin URLs, no empty values, no contact properties |
| `sitemaps` | A | `robots.txt`; the index and every child validate with `xmllint` against the sitemaps.org schemas; every `<loc>` is unique, returns 200 and equals that page's canonical; nothing `noindex` is listed |
| `search` | A | Every filter narrows as the database says it should; pagination; the canonical of a search that equals a landing page; the form works with JavaScript off |
| `claim` | A | The claim flow in Chromium, end to end with test data: sign up, claim, edit details, upload a photo; the claim, details and photos stay private; after the claim is set to verified the public page shows the owner's details; another user cannot read or change them |
| `post` | A | Post a rental with a photo at a new address; it appears on its page, the landing page, search and, at once, in the sitemap; contact reveal; pause, resume, renew, close (and out of the sitemap again); a ZIP outside the market is refused; the rules for user-added addresses |
| `publish` | A | One-action publish of a managed rental, idempotent; unpublish; re-publish re-activates the same row; another user cannot publish it. Also the regeneration race: with one of the page's reads held back by a table lock, a copy of the public page stored during the unpublish still shows the listing, and the second refresh pass removes it |
| `hardening` | A | Malformed percent-encoded paths are answered 400, never 500; the contact limit counts by the address the proxy reports, however many addresses the client claims; markup typed into a listing appears as text in the page, its `<title>`, its share tags and its JSON-LD, and nothing runs in a browser |
| `layout` | A | 19 pages at 1440, 768, 390 and 360 px: no horizontal overflow, no console errors. The same pages on a 390 px touch screen: every control is at least 44 × 44 px, and the banner's buttons do not cover the search form |
| `sitemaps-indexed` | B | With sample indexing on, every home is in exactly one sitemap file, and user-added homes without a listing are in none |
| `claim-auto-verify` | B | With the local-only instant verifier on, a claim is verified at once and the details show publicly |

Each pure checker is unit-tested against broken fixtures (a page with no canonical, two `h1`s, a
contact email in the HTML; JSON-LD with a relative URL or an empty value; a sitemap that fails
the schema). Each browser check was shown to fail once by a deliberate fault and to pass again
after the fault was removed; for the regeneration race the fault was the second refresh pass
switched off.

Not covered by the gate: real email delivery for sign-up confirmation, the 8 MB and 12-photo
upload limits in the browser (the database tests cover the 12-photo cap), screen-reader testing,
contrast of text over images, behaviour behind a real reverse proxy or across several server
instances, and anything against a hosted Supabase project or Google.

## 9. Work as executed

Workers were Sonnet (build) and Haiku (exploration); no Opus. Each task had its own git worktree
and branch off `feat/isotara-listings` and its own local Supabase stack; at most three ran at
once. The coordinator read every diff, re-ran each worker's checks on a fresh database, merged
one branch at a time with a merge commit, and re-ran the gate after each merge.

| Task | Who | What it delivered |
|---|---|---|
| Explore ×4 | Haiku | Read-only reports on the legacy server, design system, client and current web guidance |
| S0 Scaffold | Coordinator | `web/` package, config, types, `urls.ts`, `format.ts`, `jsonld.ts`, Supabase env and service clients, `scripts/stack.mjs` |
| F1 Design-system port and site shell | Sonnet | Ported CSS and components, root and site layouts, style-guide page |
| F2a Database | Sonnet | The four migrations, Supabase clients, `queries.ts`, `seed-dev.ts`, the RLS test suite |
| F2b Domain | Sonnet | Slugs, landing combinations, validation, import pipeline and sample data, revalidation, the extension-point interfaces |
| L3a Accounts and claim | Sonnet | Sign-up, sign-in, the claim flow, the owner editor, the shared photo uploader |
| L1 Property and share pages | Sonnet | Property page, share page, fact slots, contact reveal, default share image |
| L2 Browse and SEO | Sonnet | Home, city, landing pages, search, sitemaps, robots |
| L3b Posting and publishing | Sonnet | `/post`, listing form and management, Isotara one-action publish |
| F3 Verify harness | Sonnet | `npm run verify`, the end-to-end checks, `web/README.md` |
| V1 Independent verification | Sonnet, not an author | Read-only review against the brief, with adversarial probes. It found one bug (the regeneration race in §4.2) and five smaller faults; all are fixed |
| A1 Accessibility fixes | Sonnet | 44 px touch targets, reduced motion without JavaScript, switch contrast, an announced error summary in the owner-details form |
| Integration | Coordinator | Database hardening after review, shared footer city links, spacing fixes, the rules for user-added addresses, the fixes for V1's server-side findings and their regression checks, these documents |

Merge order: S0 → F1, F2b, F2a → L3a, L1, L2 → L3b → F3 → V1 review → fixes and A1 → final gate → commit.

## 10. Not in Phase 1

Verification layer, postcard mailing, MLS/IDX, scraped content, map view, email relay or
notifications, saved searches, reporting and moderation tools, payments, the workspace port, and
any change to the legacy app.

## 11. Needed from Ben

Nothing below is done, and none of it can be done from the build container.

| What | Why |
|---|---|
| Restore the paused `isotara` Supabase project | Its schema could not be read while paused, so a name conflict with an existing `listings` schema or `listing-photos` bucket has not been ruled out |
| Authorize each of the five migration files (four from Phase 1, one from Phase 2), one at a time, in order | No DDL runs against the live project without per-operation authorization |
| Add `listings` to the project's exposed schemas (API settings) | The Data API serves only exposed schemas. Locally this is in `web/supabase/config.jsonc` |
| Auth settings: choose whether email confirmation is on; add `{site}/auth/confirm` to the redirect allow-list | Sign-up works either way; with confirmation on, the email link lands on `/auth/confirm` |
| Production values: `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `GOOGLE_SITE_VERIFICATION` | Canonicals, sitemaps and share tags are built from the site URL; the Search Console tag appears once its token is set |
| Where the site is hosted, and how many proxies sit in front of it (`LISTINGS_TRUSTED_PROXY_HOPS`, default 1) | The contact rate limit counts visitors by the address the nearest proxy reports. The default fits Vercel and a single reverse proxy; any other setup needs the right number. A limiter shared by several instances also depends on the host |
| The parcel data source for 95610, and its licence terms | A real `ParcelSourceAdapter` can then replace the sample one. Until then only fictional sample homes exist, and they are `noindex` |
| Where Isotara's managed rentals live (decision D3) | `listings.managed_rentals` becomes a view over the real tables, or a sync fills it |
| Decide: should photos of a not-yet-verified claim be private files too? | Today their rows are private but the files are in the public bucket under an unguessable path |
| Decide: should the 10-active-listings cap apply to rentals published from Isotara? | Today it does, so an owner with more than 10 managed rentals can publish only 10 |
| Add `docs/ASM_SPEC.html` | These four documents then convert to ASM |

## 12. Changes from the approved plan

Each item is a place where the build differs from the plan Ben approved. None changes scope,
decisions D1–D14 or the dependency list.

1. **Rules moved into the database.** The plan had RLS and grants; the build adds triggers,
   column-level grants and helper functions so that every rule holds for direct Data API calls
   too (expiry clamp, listing cap, photo cap, slug normalisation, claim visibility, the
   Isotara-listing rule). `DATA_MODEL.md` has the list.
2. **Rules for addresses a user adds while posting** (not in the plan): such a home is `noindex`,
   out of the sitemaps and out of the city directory unless it carries a public listing, and one
   account can add at most 20 new addresses in 24 hours.
3. **An Isotara listing must be a rental at the managed rental's own address.** The plan checked
   only that the caller owns the rental.
4. **The city page renders per request**, not statically, because its directory is paged with
   `?page=`.
5. **Property pages are prebuilt only for homes with a public listing**; the rest render on
   first request and are then cached. With a full county import this keeps builds short.
6. **JSON-LD home types** map from the property type (`SingleFamilyResidence`, `Apartment`,
   `House`, `Accommodation`, `Place`). The plan said "`SingleFamilyResidence` or `Residence`", but
   schema.org's `Residence` has no bedroom or bathroom properties.
7. **robots.txt also disallows `/styleguide`**, and `/l/` is deliberately not disallowed so share
   cards can be fetched.
8. **File moves.** `PhotoUploader` and the photo actions are shared (`components/listings/shared/`,
   built with the claim flow, not with posting). `jsonld.ts`, `urls.ts`, `format.ts` were written
   in the scaffold. New files the plan did not name: `lib/listings/account/**`, `sitemap.ts`,
   `rate-limit.ts`, `lib/supabase/{env,service-core,proxy}.ts`, `scripts/stack.mjs`,
   `scripts/seed-dev.ts`, `components/site/footer-cities.ts`, `web/AGENTS.md` (written by
   `next dev`). There is no `supabase/seed.sql`; local seeding is `scripts/seed-dev.ts`.
9. **The work split.** F2 became F2a (database) and F2b (domain) so they could run in parallel;
   the verify harness was built after the features instead of beside them.
10. **Posting UI additions**: a "Reopen" button for a closed listing; "Resume" on an expired
    listing gives it a fresh 60 days; the new-listing form prefills the contact from the account;
    renew, pause and close are plain forms that report back with a fixed notice code.
11. **Search `beds`** uses the landing-page buckets (`0`–`4`, where `4` means four or more), so a
    search and its landing page always agree.
12. **Changes after the independent review.** Writes refresh affected pages twice and refresh the
    sitemaps too (§4.2); `proxy.ts` also answers 400 to undecodable paths, so its matcher now
    includes any path that contains a percent sign; the contact limit uses the trusted entry of
    `X-Forwarded-For` (new variable `LISTINGS_TRUSTED_PROXY_HOPS`); `slugify` folds accents, so
    "Cañada" and "Canada" are one address; touch targets are 44 px on touch screens; the gate has
    a `hardening` check.
