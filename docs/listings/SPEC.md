# Isotara Listings — Phase 1 subsystem spec

Status: **Approved by Ben and built** on branch `feat/isotara-listings` (local commits only, not
pushed). The text describes the system as built. Section 12 lists every place where the build
differs from the plan Ben approved.

Format: Markdown. Ben's standard for agent-facing specs is ASM (Agent Semantic Markup) per
`docs/ASM_SPEC.html`. That file is not in the repo yet (last checked against `origin/main` at
`332b143`), and neither are `AGENTS.md` or `WORKFLOW.md`. These four documents convert to ASM once
the spec file is added.

Companion documents:

- `DATA_MODEL.md` — the `listings` schema, RLS, and the migration files to be written.
- `ROUTE_MAP.md` — every route, how it renders, and what SEO output it carries.
- `PORT_MAP.md` — which isotarav2 components and styles port as-is, which change, which wait.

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
  tests/          unit/  rls/  e2e/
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
| `/sitemap.xml`, `/sitemaps/*.xml`, `/robots.txt` | Route handlers, revalidated hourly |

The `(site)` layout and its pages never read cookies or headers, so they stay static. The
"Sign in / Account" control in the header is a small client component. The footer's "Browse by
city" column reads the active markets on the server and is empty when no database is reachable.

A build with no database succeeds. Until the first hourly revalidation, the prebuilt home page
then shows its empty states; every other page renders from the database on request.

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
`getTrustProvider()` — the listing panel already calls it and renders whatever badges it returns;
five planned providers in `facts/index.ts`; `createSupabaseManagedRentalSource()` over
`listings.managed_rentals`.

## 5. Scope item → implementation

| # | Scope item | Implementation |
|---|---|---|
| 1 | Public property pages from public parcel data | `listings.properties` + `property_sales`; `ParcelSourceAdapter`; sample adapter + `data/sample/95610-parcels.json` (about 24 fictional homes); `npm run import -- --adapter sample --zip 95610`; page at `/{state}/{city}/{address-slug}` |
| 2 | Free listing posting (rent, FSBO) | `/account/listings/new` form: address, rent or sale, price, beds, baths, sq ft, description, photos, contact. Posts go live at once, expire after 60 days, renewable. Up to 10 active listings per account |
| 3 | Isotara auto-publish | `/account/isotara` lists the owner's managed rentals from `ManagedRentalSource`; one "Publish" button per rental creates or re-activates a listing (idempotent on `source = 'isotara'` + `source_ref`) |
| 4 | "Are you the owner?" claim flow | CTA on every property page → `/claim/{propertyId}` → sign up or sign in → claim row → `/account/homes/{propertyId}` editor (description, corrected beds/baths/sq ft, features, photos) with verification status |
| 5 | Search and browse | `/search` with GET form filters: kind, city or ZIP, min and max price, beds, baths, address text. City page lists listings and all homes, paginated |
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
- Known gaps, listed as TODOs, not built: "report this listing", EXIF stripping on uploaded
  photos, and a durable rate limiter (the contact-reveal limiter is in memory, per process, keyed
  by `x-forwarded-for`).
- Photos added to a pending claim: the photo rows are private until the claim is verified, but
  the files sit in the public bucket under an unguessable `{userId}/{uuid}` path. A private
  bucket with signed URLs would close that; it is not built.
- `properties.created_by` and `listing_photos.uploaded_by` (user ids, no names or emails) are
  readable by anonymous users.

## 8. Verification plan

One command, `npm run verify` in `web/`, runs everything below against a throwaway local Supabase
stack. It never touches the live project.

1. `tsc --noEmit` and `next build` pass.
2. Unit tests (`node --test`): slugs, landing combinations, formatters, validation, import
   normalisation, JSON-LD builders, sitemap chunking.
3. Database: `supabase db reset` applies the four migration files to the local stack; the RLS
   suite proves that anonymous users cannot read contacts, claims, managed rentals or inactive
   listings, and that a user cannot verify their own claim or edit another user's rows.
4. Server rendering: each public page type is fetched without JavaScript and the raw HTML must
   contain the H1, the address or listing text, the canonical link, the Open Graph tags and the
   JSON-LD script.
5. Sitemaps: the index and every child validate with `xmllint` against the sitemaps.org schemas;
   every listed URL returns 200 with a matching canonical. `robots.txt` names the index.
6. JSON-LD: every block parses and passes a rule-based checker (allowed types, required
   properties, absolute URLs, no empty values). Local only, no calls to Google.
7. Browser scenarios (Chromium): claim flow end to end with test data; post a rental with a
   photo; auto-publish a managed rental; search and filters; share page tags; no horizontal
   overflow at 1440, 768, 390 and 360 px.
8. `npx modern-web-guidance legacy-scan` on `web/`; no finding in a file this work touched.
9. The legacy root `npm run verify` still passes, proving nothing outside `web/` and `docs/` changed.

## 9. Work plan

Workers are Sonnet unless noted. Each task has its own worktree and branch off
`feat/isotara-listings`; at most three run at once. I merge one branch at a time, locally, and
re-run the gate after each merge.

| Task | Owner | Owns (one writer per file) | Done when |
|---|---|---|---|
| S0 Scaffold | Coordinator | `web/package.json`, `next.config.ts`, `tsconfig.json`, `.gitignore`, `env.example`, `lib/listings/types.ts`, `lib/listings/config.ts` | `next build` passes on an empty app |
| F1 Design-system port and site shell | Sonnet | `web/app/layout.tsx`, `app/not-found.tsx`, `app/(site)/layout.tsx`, `web/styles/**`, `web/public/**` (except `og-default.png`), `components/ui/**`, `components/site/**` | Build passes; a style-guide page renders every ported pattern; port matches `PORT_MAP.md` |
| F2 Schema and data layer | Sonnet | `web/supabase/**`, `lib/supabase/**`, `lib/listings/{slug,urls,landing,format,validation,queries,revalidate}.ts`, `lib/listings/{verification,sources,import}/**`, `data/sample/**`, `scripts/import.ts`, `tests/unit/{slug,landing,format,validation,import}.test.ts`, `tests/rls/**` | `supabase db reset` applies cleanly; RLS suite and unit tests pass; sample import loads |
| F3 Verify harness | Sonnet | `tests/e2e/harness.mjs`, `tests/e2e/run.mjs`, `tests/e2e/checks/**`, `scripts/verify/**` | Harness starts stack + app and runs checks; each checker proven with a deliberate fault |
| L1 Property page | Sonnet | `app/(site)/[state]/[city]/[address]/**`, `app/(site)/l/**`, `components/listings/property/**`, `lib/listings/jsonld.ts`, `lib/listings/facts/**`, `lib/listings/actions/contact.ts`, `styles/listings-property.css`, `public/og-default.png`, `scripts/make-og-default.mjs`, its unit and e2e files | Property and share pages pass checks 4, 6, 7 |
| L2 Browse and SEO | Sonnet | `app/(site)/page.tsx`, `app/(site)/[state]/[city]/page.tsx`, `…/rentals/**`, `…/homes-for-sale/**`, `app/(site)/search/**`, `app/robots.ts`, `app/sitemap.xml/**`, `app/sitemaps/**`, `components/listings/browse/**`, `styles/listings-browse.css`, its unit and e2e files | Home, city, landing, search, sitemaps and robots pass checks 4, 5, 6, 7 |
| L3a Auth and claim | Sonnet | `web/proxy.ts`, `app/(auth)/**`, `app/auth/**`, `app/claim/**`, `app/(account)/layout.tsx`, `app/(account)/account/page.tsx`, `app/(account)/account/homes/**`, `components/listings/claim/**`, `lib/listings/actions/{auth,claims}.ts`, `styles/listings-account.css`, its e2e file | Claim scenario passes end to end |
| L3b Post and publish (after L3a) | Sonnet | `app/(site)/post/**`, `app/(account)/account/listings/**`, `app/(account)/account/isotara/**`, `components/listings/post/**`, `lib/listings/actions/{listings,photos,publish}.ts`, `styles/listings-post.css`, its e2e file | Post and auto-publish scenarios pass |
| V1 Independent verify | Sonnet, not an author | Read-only; writes a report | Full gate output and a diff-vs-plan review |

Merge order: S0 → F2, F1, F3 → L3a, L1, L2 → L3b → V1 → my own re-run → commit.

**Budget.** Cap 20 worker spawns. Used in Explore: 4 (all Haiku). Planned: 8 (Sonnet). Reserve
for re-briefs: 8. I stop and report at the cap or before any Opus escalation.

## 10. Not in Phase 1

Verification layer, postcard mailing, MLS/IDX, scraped content, map view, email relay or
notifications, saved searches, reporting and moderation tools, payments, the workspace port, and
any change to the legacy app.

## 11. Needed from Ben

| When | What |
|---|---|
| Now | Approve this plan, including D1–D5 and the new dependencies |
| Before go-live | Restore the `isotara` project so I can read its schema metadata and check for conflicts |
| Before go-live | Authorize each of the four migration files, one at a time |
| Before go-live | Add `listings` to the project's exposed schemas (API settings) |
| Before go-live | Production domain, Supabase keys and the Search Console verification token |
| When known | Where managed rentals live in Supabase (D3) and which parcel data source to use |
