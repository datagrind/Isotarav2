# Isotara Listings — port map

Status: **Done** for Phase 1. How isotarav2's UI, components and art direction moved into the
Next.js app in `web/`. The legacy files stay where they are, unedited; `web/` holds the copies
that go forward. Checked after the port: `motion.css`, `shell.css`, `property.css`,
`overview.css` and `neighborhood.css` are byte-identical to their sources, and `style.css`
differs only by its two font `@import` lines.

Verdicts:

- **As-is** — the code or file is copied unchanged.
- **Mechanical** — unchanged logic and markup; only what Next.js requires (a `'use client'`
  line, a file split, a moved import).
- **Changed** — same look and class names, different behaviour or data.
- **Deferred** — not needed by Listings; waits for the workspace port. Not copied in Phase 1.
- **Replaced** — the off-stack implementation is not carried over.

## 1. Styles

| Source | Lines | Verdict | Destination | Note |
|---|---|---|---|---|
| `src/style.css` | 348 | Mechanical | `web/styles/style.css` | Tokens, base type, `.btn`, `.icon-btn`, `.card`, `.field`, `.fields`, `.stack`, `.pill`, `.error`, tables, `.empty`, `.modal`, `.page-heading`. Only change: the two `@import '@fontsource-variable/…'` lines move to the root layout |
| `src/motion.css` | 145 | As-is | `web/styles/motion.css` | Modal, field, button and toast motion; reduced-motion guards |
| `src/shell.css` | 620 | As-is | `web/styles/shell.css` | Listings uses `.brand`, `.brand-mark`, `.access`, `.access-panel`, `.toast`, `.loader`. The sidebar and topbar rules ride along unused until the workspace port |
| `src/property.css` | 392 | As-is | `web/styles/property.css` | `.pr-grid`, `.pr-tile`, `.pr-info`, `.pr-split`, `.pr-address`, `.pr-hero`, `.pr-stats`, `.pr-covers`, `.pr-search`, `.pr-controls` carry the home cards, hero, fact rows and photo grid |
| `src/overview.css` | 823 | As-is | `web/styles/overview.css` | `.welcome` is the home-page hero; `.stat`, `.tile-icon`, `.section-title` carry city-page counts |
| `src/neighborhood.css` | 115 | As-is | `web/styles/neighborhood.css` | The animated scene and its evening and pause controls |
| `src/rent.css` | 502 | Deferred | — | Workspace only. One pattern is lifted: the segmented control (`.rent-switch`, lines 34–50) becomes `.ls-switch` for the Rent / Buy toggle, same declarations |
| `src/service.css` | 450 | Deferred | — | Workspace only |
| `src/books.css` | 447 | Deferred | — | Workspace only |
| New | — | New | `web/styles/listings-site.css`, `listings-property.css`, `listings-browse.css`, `listings-account.css`, `listings-post.css` | Only `ls-` classes, built from the nine root tokens and the ported patterns. No new colours, fonts, radii or shadows outside what the ported files already use. `.ls-switch` has a second form for a radio group inside a GET form, so the Rent / Buy toggle works without JavaScript. Two blocks adjust ported rules for the new site without touching the ported files: `@media (pointer: coarse)` gives every control a 44 px touch target (buttons, header and footer links, breadcrumbs, the banner's two buttons), and `@media (prefers-reduced-motion: reduce)` pauses the banner's animations in CSS, so they also stop when JavaScript is off |

Load order in the root layout matches the legacy import order: `style`, `shell`, `motion`,
`overview`, `property`, `neighborhood`, then the `listings-*` files.

## 2. Components and helpers

| Source | Verdict | Destination | Note |
|---|---|---|---|
| `money`, `today` — `src/ui.tsx:6-13` | As-is | `components/ui/ui.tsx` | Pure functions |
| `Header` — `src/ui.tsx:59-77` | As-is | `components/ui/ui.tsx` | Page title block; works as a server component |
| `Empty` — `src/ui.tsx:78-86` | As-is | `components/ui/ui.tsx` | Empty state |
| `Avatar` — `src/ui.tsx:87-104` | As-is | `components/ui/ui.tsx` | Initials badge |
| `Modal` — `src/ui.tsx:15-58` | Mechanical | `components/ui/Modal.tsx` | Native `<dialog>`. Own file with `'use client'`; the `./motion.css` import moves to the layout |
| Brand mark — `src/main.tsx:67-77` | Mechanical | `components/ui/Brand.tsx` | Inline SVG lifted out of `main.tsx` unchanged |
| `Neighborhood` — `src/Neighborhood.tsx:1-134` | Changed | `components/site/Neighborhood.tsx` | Same SVG, classes and controls. Reads of `localStorage` and `matchMedia` move from state initialisers into effects so it renders on the server without a mismatch |
| Welcome banner — `src/Overview.tsx:458-459` with `.welcome` | Changed | Home-page hero in `(site)/page.tsx` | Same banner and art; the content becomes the headline and search box |
| Home card — `src/Property.tsx:627-640` | Changed | `components/site/PropertyCard.tsx`, `ListingCard.tsx` | Same `.card.pr-tile` markup. A link, not a button; shows address, price, beds, baths, sq ft |
| Property hero — `src/Property.tsx:749` | Changed | `components/listings/property/PhotoGallery.tsx` | `.pr-hero` for the lead image; scroll-snap strip for more photos |
| Stats row — `src/Property.tsx:51-66`, `.pr-stats` | Changed | `components/listings/property/FactGrid.tsx` | Same label-over-value pattern; public-record facts replace occupancy numbers |
| Cover picker — `src/Property.tsx:378-392`, `.pr-covers` | Changed | `components/listings/shared/PhotoUploader.tsx` | Same three-column image grid; uploads real photos. Shared by the owner editor and the listing form |
| Access panel — `src/main.tsx:349-403` | Changed | `components/listings/claim/AuthPanel.tsx` | Same panel, fields and copy. Supabase Auth behind it; routes instead of `#login`/`#register`; the tenant invitation field and "Explore demo" button are dropped |
| Toast — `src/main.tsx:677-688` | Mechanical | `components/ui/Toast.tsx` | Same markup and roles, lifted into a client component |
| Search field — `src/Property.tsx:599-609`, `.pr-search` | Changed | `components/listings/browse/FilterBar.tsx` | Same field style inside a GET form that works without JavaScript |
| Status pills — `src/Property.tsx:42-49`, `.pill` | As-is (pattern) | Used directly | "For rent", "For sale", "Sample data", "Pending verification" |
| Form conventions — `label.field`, `.stack`, `.fields`, `role="alert"` errors, "Saving…" busy state — `src/Property.tsx:366-466` | As-is (pattern) | All Listings forms | Same markup conventions |
| Favicon and theme colour — `src/index.html:6-7`, `public/mark.svg` | Mechanical | `app/icon.svg`, root layout `viewport` | Same mark, same `#153e34` |
| Icons — `lucide-react` | As-is | Same package and version | `MapPin`, `Search`, `Plus`, `ArrowUpRight`, `Check`, `Copy`, `Download` and others already in use |
| Workspace shell: sidebar, topbar, drawer — `src/main.tsx:453-549` | Deferred | — | The public site gets a new `SiteHeader` and `SiteFooter` made from `.brand`, `.btn` and the tokens. Account, claim and sign-in pages use the same header and footer through `components/listings/shared/AccountShell.tsx` |
| Search palette — `src/main.tsx:92-164` | Deferred | — | Workspace search over workspace data |
| `Overview`, `PropertyView`, `Rent`, `Service`, `Books`, `Statement`, `Integrity` views | Deferred | — | Workspace views (decision D2) |
| `src/ledger.ts`, `src/passport.ts`, `src/model.ts` | Deferred | — | Workspace domain. Listings has its own `lib/listings/types.ts` |
| Client state and fetch — `request`, `act`, 10-second polling — `src/main.tsx:79-91`, `258-278`, `294-299` | Replaced | Server components and server actions | No client store on public pages |
| Hash routing — `src/main.tsx:198-202`, `243-250` | Replaced | App Router file routes | |
| `server/index.ts`, `server/api.ts`, SQLite | Replaced | Next.js + Supabase | |
| Custom auth: scrypt, `iso_session` cookie — `server/api.ts:12-17`, `110-168` | Replaced | Supabase Auth with `@supabase/ssr` | |
| Validation helpers `field()`, `amount()` — `server/domain.ts:12-23` | Changed | `lib/listings/validation.ts` | Same messages and limits style; returns errors for forms instead of throwing |
| In-memory rate limit — `server/api.ts:89-96` | Changed | Used by the contact-reveal action | Same fixed-window idea |
| Money as integer cents; dates in Pacific time | As-is (convention) | `lib/listings/format.ts` | |

## 3. Art and assets

| Source | Verdict | Destination | Note |
|---|---|---|---|
| `public/neighborhood.webp` (2172×724) | As-is | `web/public/neighborhood.webp` | Home hero, sign-in background, base of the default share image |
| `public/home0.webp` – `home5.webp` (762×328) | As-is | `web/public/` | Illustrated covers for homes with no photos, captioned as illustrations |
| `public/mark.svg` | As-is | `web/public/mark.svg`, `web/app/icon.svg` | |
| New | New | `web/public/og-default.png` (1200×630) | Rendered once from the neighborhood art and the brand mark by a script kept in the repo |

## 4. New components (no legacy equivalent)

Site shell (`components/site/`): `SiteHeader`, `SiteFooter`, `AccountLink`, `Breadcrumbs`,
`JsonLd`. Property page (`components/listings/property/`): `PropertyView`, `ListingPanel`,
`SaleHistory`, `OwnerDetails`, `FactSlots`, `ClaimCta`, `ShareButton`, `ContactReveal`. Browse
(`components/listings/browse/`): `LandingPage`, `ListingGrid`, `LandingLinks`, `Pagination`.
Claim (`components/listings/claim/`): `ClaimForm`, `OwnerDetailsForm`, `VerificationStatus`
(with `StatusPill`). Posting (`components/listings/post/`): `ListingForm`, `ListingRow`,
`PublishRow`, `Notice`. Shared (`components/listings/shared/`): `AccountShell`.

Each is assembled from the ported classes above (`.card`, `.btn`, `.pill`, `label.field`,
`.fields`, `.stack`, `.error`, `.empty`, `.page-heading`, tables) plus `ls-` layout classes. The
style-guide page `/styleguide` shows every ported pattern side by side for review.

## 5. Tests carried over as patterns

| Source | Verdict | Destination |
|---|---|---|
| `tests/browser.mjs` — fork the built server on a free port with a temporary database, then run scenario scripts | Changed | `web/scripts/verify/run.mjs` (starts the local Supabase stack and `next start`), `web/tests/e2e/run.mjs` and `harness.mjs` (run the checks) |
| `tests/layout.mjs` — no horizontal overflow at 1440, 768, 390, 360 px | Changed | `web/tests/e2e/checks/layout.mjs` over 19 public and account pages, plus 44 px touch targets on a 390 px touch screen |
| `node --test` unit tests | As-is (convention) | `web/tests/unit/*.test.ts` |
| The legacy suites themselves | Not touched | They keep running from the repo root |
