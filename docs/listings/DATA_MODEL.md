# Isotara Listings — data model

Status: **Written, applied to local stacks only.** The four migration files are in
`web/supabase/migrations/`. They have been applied only to throwaway local Supabase stacks in the
build container. Nothing has been applied to the live `isotara` project; applying any file there
needs Ben's authorization for that specific file.

Target: Postgres 17 (the live project and the local stack are both 17.12). Schema: `listings`.
No extensions are required. Money is integer US cents, as in isotarav2.

## 1. Tables

Every table has RLS enabled. `uuid` keys default to `gen_random_uuid()`. `created_at` and
`updated_at` are `timestamptz not null default now()`; `updated_at` is maintained by the trigger
function `listings.set_updated_at()`.

The Supabase Data API is public: anyone with the publishable key can call it directly, without
the app. So every rule below is enforced in the database (constraints, triggers, column-level
grants, RLS), and the app's own validation is a convenience on top. Section 3 lists the triggers
and helper functions.

### 1.1 `listings.markets` — where the site is live

| Column | Type | Rules |
|---|---|---|
| `zip` | text | Primary key. `^[0-9]{5}$` |
| `city` | text | Not null |
| `city_slug` | text | Not null. `^[a-z0-9]+(-[a-z0-9]+)*$` |
| `state` | text | Not null. `^[A-Z]{2}$` |
| `county` | text | Nullable |
| `active` | boolean | Not null, default true |
| `created_at` | timestamptz | |

Reference row inserted by the migration: `('95610', 'Citrus Heights', 'citrus-heights', 'CA', 'Sacramento', true)`.

### 1.2 `listings.properties` — one row per home

| Column | Type | Rules |
|---|---|---|
| `id` | uuid | Primary key |
| `zip` | text | Not null, references `markets(zip)` |
| `state` | text | Not null. `^[A-Z]{2}$` |
| `city` | text | Not null |
| `city_slug` | text | Not null |
| `address_line` | text | Not null, 1–200 chars. Example `7421 Quillfeather Way` |
| `unit` | text | Nullable |
| `address_slug` | text | Not null. `^[a-z0-9]+(-[a-z0-9]+)*$`. Not `rentals` or `homes-for-sale` |
| `county` | text | Nullable |
| `apn` | text | Nullable. Assessor parcel number |
| `lat`, `lng` | double precision | Nullable. Empty in Phase 1 |
| `property_type` | text | Not null, default `other`. One of `single_family`, `condo`, `townhouse`, `multi_family`, `manufactured`, `land`, `other` |
| `beds` | numeric(3,1) | Nullable, ≥ 0 |
| `baths` | numeric(3,1) | Nullable, ≥ 0 |
| `sqft` | integer | Nullable, > 0 |
| `lot_sqft` | integer | Nullable, > 0 |
| `year_built` | integer | Nullable, 1700–2100 |
| `source` | text | Not null. Adapter id, or `user` for a home created by a posting |
| `source_ref` | text | Nullable. The source's own id for the parcel |
| `source_updated_at` | timestamptz | Nullable |
| `is_sample` | boolean | Not null, default false |
| `created_by` | uuid | Nullable, references `auth.users(id)` on delete set null |
| `created_at`, `updated_at` | timestamptz | |

Constraints and indexes: unique `(state, city_slug, address_slug)`; unique `(source, source_ref)`
where `source_ref is not null`; index on `(zip)`; index on `(state, city_slug)`; index on
`lower(address_line) text_pattern_ops` for address prefix search.

There is no owner-of-record column, here or anywhere.

Homes added by a user (`source = 'user'`, created while posting a listing for an address that is
not in the parcel data): the trigger `properties_normalize_user_insert` requires an active market
for the ZIP, trims the address, takes `state`, `city`, `city_slug` and `county` from the market,
computes `address_slug` with `listings.slugify()`, forces `is_sample = false`,
`source_ref = null` and `created_by = auth.uid()`, and allows one account at most 20 new
addresses in 24 hours. Such a home is `noindex`, absent from the sitemap view and absent from the
city directory unless it carries a public listing. Users cannot update or delete any home.

### 1.3 `listings.property_sales` — sale history

| Column | Type | Rules |
|---|---|---|
| `id` | uuid | Primary key |
| `property_id` | uuid | Not null, references `properties` on delete cascade |
| `sale_date` | date | Not null |
| `price_cents` | bigint | Nullable (some records do not disclose price), > 0 |
| `doc_type` | text | Nullable |
| `source` | text | Not null |
| `created_at` | timestamptz | |

Index on `(property_id, sale_date desc)`. An import replaces the sales of its own `source` for a
property.

### 1.4 `listings.import_runs` — import audit

`id` uuid pk, `adapter` text, `zip` text, `status` text (`running`, `succeeded`, `failed`),
`counts` jsonb default `'{}'`, `error` text null, `started_at`, `finished_at`. Service role only.

### 1.5 `listings.listings` — rentals and homes for sale

| Column | Type | Rules |
|---|---|---|
| `id` | uuid | Primary key |
| `short_id` | text | Not null, unique. `^[a-z0-9]{8}$`. Generated in app code. Used in `/l/{shortId}` |
| `property_id` | uuid | Not null, references `properties` on delete cascade |
| `kind` | text | Not null. `rent` or `sale` |
| `status` | text | Not null, default `active`. `active`, `paused` or `closed` |
| `price_cents` | bigint | Not null, 1 to 99,999,999,999. Monthly rent or asking price |
| `beds`, `baths` | numeric(3,1) | Nullable. Fall back to the property's values when null |
| `sqft` | integer | Nullable |
| `unit_label` | text | Nullable, ≤ 60 chars |
| `title` | text | Not null, 1–120 chars |
| `description` | text | Not null, 1–5000 chars |
| `available_on` | date | Nullable |
| `posted_by` | uuid | Not null, references `auth.users(id)` on delete cascade |
| `source` | text | Not null, default `user`. `user` or `isotara` |
| `source_ref` | text | Nullable. The Isotara rental id for auto-published listings |
| `published_at` | timestamptz | Not null, default now(). Set by the database on insert; a user cannot choose it |
| `expires_at` | timestamptz | Not null, default now() + 60 days. For users, clamped to at most 60 days from now on every write |
| `created_at`, `updated_at` | timestamptz | |

Checks: `listings_source_ref_matches_source` (a `user` listing has no `source_ref`; an `isotara`
listing always has one) and `listings_isotara_is_rental` (an `isotara` listing is `kind = 'rent'`).

Indexes: `(property_id)`; `(posted_by)`; `(kind, price_cents)` where `status = 'active'`;
`(published_at desc)` where `status = 'active'`; unique `(source, source_ref)` where
`source_ref is not null`.

A listing is **public** when `status = 'active' and expires_at > now()`.

Triggers: `a_listings_normalize` (publish time and the 60-day clamp, for user roles),
`b_listings_cap_active` (one account has at most 10 public listings; error `23514`),
`c_listings_set_updated_at`.

### 1.6 `listings.listing_contacts` — private contact details

`listing_id` uuid pk references `listings` on delete cascade; `name` text not null (1–100);
`email` text null (up to 254 characters); `phone` text null (up to 30); check that at least one
of `email`, `phone` is set.
Anonymous users have no access. The "Show contact" action reads it with the service role.

### 1.7 `listings.listing_photos`

| Column | Type | Rules |
|---|---|---|
| `id` | uuid | Primary key |
| `listing_id` | uuid | Nullable, references `listings` on delete cascade |
| `claim_id` | uuid | Nullable, references `owner_claims` on delete cascade |
| `storage_path` | text | Not null, unique, 1–300 chars. Object path in bucket `listing-photos`; must start with the uploader's user id |
| `width`, `height` | integer | Nullable |
| `alt` | text | Not null, default `''`, ≤ 200 chars |
| `sort` | integer | Not null, default 0 |
| `uploaded_by` | uuid | Not null, references `auth.users(id)` on delete cascade |
| `created_at` | timestamptz | |

Check: exactly one of `listing_id`, `claim_id` is set. Trigger `listing_photos_cap`: at most 12
photos per listing or claim (error `23514`). A user may change only `alt` and `sort`, and only on
their own photos.

### 1.8 `listings.owner_claims` — "Are you the owner?"

| Column | Type | Rules |
|---|---|---|
| `id` | uuid | Primary key |
| `property_id` | uuid | Not null, references `properties` on delete cascade |
| `user_id` | uuid | Not null, references `auth.users(id)` on delete cascade |
| `status` | text | Not null, default `pending`. `pending`, `verified`, `rejected`, `revoked` |
| `method` | text | Not null, default `postcard`. `postcard`, `dev-auto`, `manual` |
| `verified_at` | timestamptz | Nullable. Stamped by trigger `owner_claims_stamp_verified` when the status becomes `verified` |
| `created_at` | timestamptz | |

Unique `(property_id, user_id)`. Unique `(property_id)` where `status = 'verified'`: one verified
owner per home, for every role. A user can insert only a `pending`, `postcard` claim for
themselves and can never update or delete one; only the service role (the verifier) changes
`status`.

### 1.9 `listings.property_owner_details` — what a claimant adds

| Column | Type | Rules |
|---|---|---|
| `claim_id` | uuid | Primary key, references `owner_claims` on delete cascade |
| `property_id` | uuid | Not null, references `properties` on delete cascade. Copied from the claim by trigger |
| `description` | text | Not null, default `''`, ≤ 5000 chars |
| `beds`, `baths` | numeric(3,1) | Nullable. The owner's correction |
| `sqft` | integer | Nullable |
| `features` | text[] | Not null, default `'{}'`. ≤ 20 items, each 1–60 chars (`listings.valid_features()`) |
| `visible` | boolean | Not null, default false. True only while the claim is verified. Never set by a user |
| `updated_at` | timestamptz | |

`visible` and `property_id` are derived, whatever the caller sends: trigger
`property_owner_details_derive` sets them on insert from the claim, and trigger
`owner_claims_sync_visibility` flips `visible` whenever the claim's status changes. This is how
decision D4 (unverified claims stay private) holds at the database level.

### 1.10 `listings.managed_rentals` — contract relation for auto-publish

A table in Phase 1; replaced by a view with the same columns once Isotara's managed rentals live
in Supabase (decision D3).

`id` uuid pk; `owner_user_id` uuid not null references `auth.users(id)` on delete cascade;
`source_ref` text not null unique; `property_name` text null; `address_line` text not null;
`unit_label` text null; `city` text not null; `state` text not null; `zip` text not null;
`monthly_rent_cents` bigint not null > 0; `beds`, `baths` numeric(3,1) null; `sqft` integer null;
`available_on` date null; `updated_at` timestamptz.

A user can publish a listing with `source = 'isotara'` only when
`listings.owns_managed_rental(source_ref, property_id)` is true: the rental with that
`source_ref` belongs to the caller, and the home is at the rental's address (same ZIP, and the
home's `address_slug` equals the slug of the rental's `address_line`, with or without its
`unit_label`). The unique index on `(source, source_ref)` makes a second publish of the same
rental impossible, so the publish action is idempotent.

### 1.11 Views

Both are `security_invoker`, so the caller's RLS applies.

- `listings.public_listings` — one row per public listing joined to its home, with effective
  `beds`, `baths`, `sqft` (the listing's value, else the home's), `cover_path` and `photo_count`.
  No `posted_by`, `source_ref` or contact data. Browse, search and landing pages read it.
- `listings.sitemap_properties` — `id`, `state`, `city_slug`, `address_slug`, `is_sample`,
  `has_listing`, `lastmod`. One row per home, except user-added homes with no public listing.

## 2. Storage

Bucket `listing-photos`: public read, 8 MB file limit, MIME types `image/jpeg`, `image/png`,
`image/webp`. The migration inserts the bucket row and adds three policies on `storage.objects`
(`listings_photos_insert_own_folder`, `…_select_own_folder`, `…_delete_own_folder`): an
authenticated user may insert, list and delete objects in this bucket only where the first folder
of the object name equals their own user id. Public read comes from the bucket being public.

Open point: photos added to a pending claim have private rows, but their files are in this public
bucket under an unguessable `{userId}/{uuid}` path. A private bucket with signed URLs would make
the files private too; it is not built.

## 3. Access

Grants are explicit per table and, for writes, per column. `usage` on schema `listings` goes to
`anon`, `authenticated` and `service_role`. `service_role` has full access to every table. There
are no default privileges on the schema, so a new table is closed until it is granted.

| Table | `anon` | `authenticated` |
|---|---|---|
| `markets` | select | select |
| `properties` | select | select; insert where `source = 'user'` (the trigger overwrites every derived column). No update or delete |
| `property_sales` | select | select |
| `import_runs` | none | none |
| `listings` | select public rows, all columns except `posted_by` and `source_ref` | select public rows and own rows, all columns (see "Known exposure" below); insert where `posted_by = auth.uid()`, the home is in an active market, and either `source = 'user'` or the Isotara rule in 1.10 holds; update own (`kind`, price, beds, baths, sq ft, unit label, title, description, `available_on`, `status`, `expires_at`); delete own |
| `listing_contacts` | none | select, insert, update where the listing is own. No delete (it goes with the listing) |
| `listing_photos` | select where the parent listing is public, or the parent claim's details are `visible` | same, plus own rows; insert and delete where `uploaded_by = auth.uid()`, the parent is own and the path is under the user's folder; update `alt` and `sort` on own |
| `owner_claims` | none | select own; insert where `user_id = auth.uid()`, `status = 'pending'`, `method = 'postcard'`, `verified_at is null`. No update or delete |
| `property_owner_details` | select where `visible` | select where `visible` or own claim; insert own (columns `claim_id`, `description`, `beds`, `baths`, `sqft`, `features`); update own on the same content columns. No delete |
| `managed_rentals` | none | select where `owner_user_id = auth.uid()` |
| views `public_listings`, `sitemap_properties` | select | select |

Helper functions. Policies that must look through another table's RLS use small `security
definer` functions with an empty `search_path`, with `execute` revoked from `public` and granted
only to the roles that need them: `property_in_active_market(property_id)`,
`listing_is_public(listing_id)`, `listing_is_own(listing_id)`, `claim_is_own(claim_id)`,
`claim_details_visible(claim_id)`, `owns_managed_rental(source_ref, property_id)`. Plain
functions: `slugify(text)` (the same slug rule as `lib/listings/slug.ts`; both are tested against the same documented cases:
accents are folded with NFKD and the combining marks dropped, so "Cañada" gives `canada`; then lower case, and every run of
characters outside `a-z0-9` becomes one hyphen; letters with no ASCII base, such as "ß" or CJK, are dropped),
`valid_features(text[])`, `set_updated_at()`.

Error codes the app maps to messages: `42501` not allowed (RLS or missing grant), `23505` already
exists, `23514` a check or a cap, `23503` a missing parent row.

Known exposure, accepted for Phase 1: `properties.created_by` and `listing_photos.uploaded_by`
are readable by anonymous users. They are user ids, not names or emails. A signed-in user can
also read `posted_by` (a user id) and `source_ref` (the Isotara rental id) of every public
listing: the `authenticated` role holds `select` on all columns of `listings`, because a poster
needs them for their own rows and a column grant cannot depend on the row. Anonymous visitors
cannot read either column.

## 4. Migration files (written; not applied to the live project)

| # | File | Contents |
|---|---|---|
| 1 | `20261217010000_listings_core.sql` | Schema, grants, `slugify()`, `set_updated_at()`, `markets` + the 95610 row, `properties` and its user-insert trigger, `property_sales`, `import_runs`, their RLS |
| 2 | `20261217020000_listings_listings.sql` | `listings` with its triggers and helper functions, `listing_contacts`, `listing_photos` with its cap trigger, their RLS, the two views, the `listing-photos` bucket and its three storage policies |
| 3 | `20261217030000_listings_claims.sql` | `owner_claims`, `property_owner_details`, their triggers and RLS, the claim side of `listing_photos` (foreign key, policies, the `alt`/`sort` update rule) |
| 4 | `20261217040000_listings_managed_rentals.sql` | `managed_rentals`, `owns_managed_rental()`, and the insert policy for auto-published listings |

Each file is additive and touches only the `listings` schema, plus one bucket row and three
policies in `storage` (file 2). None alters or drops anything that exists. They must be applied
in order. The policies in file 2 are created on `storage.objects`; their names start with
`listings_photos_` so they cannot collide with existing ones.

`web/tests/rls/` holds 62 tests that run against a local stack and prove these rules through the
Data API as `anon`, as two different users and as the service role.

One live setting is not a migration: adding `listings` to the project's exposed schemas in API
settings. Locally it is set in `web/supabase/config.jsonc`.

## 5. Sample dataset

`web/data/sample/95610-parcels.json`: 24 fictional homes with invented street names (for example
"Quillfeather Way"), each with beds, baths, sq ft, lot size, year built, property type and past
sales (56 in total). Every row loads with `is_sample = true`. The sample adapter refuses to run
unless the Supabase URL is local. `npm run import -- --adapter sample --zip 95610` is idempotent:
a second run updates the same 24 rows.

`web/scripts/seed-dev.ts` (local only) adds two test accounts, nine listings (seven public, one
paused, one expired), four photos, two managed rentals and one pending claim, for development and
for the verify harness.
