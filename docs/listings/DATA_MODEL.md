# Isotara Listings — data model

Status: **PLAN.** These tables do not exist anywhere yet. Migration files will be written to
`web/supabase/migrations/` and applied only to the throwaway local stack. Applying any of them to
the live `isotara` project needs Ben's authorization for that specific file.

Target: Postgres 17 (the live project and the local stack are both 17.12). Schema: `listings`.
No extensions are required. Money is integer US cents, as in isotarav2.

## 1. Tables

Every table has RLS enabled. `uuid` keys default to `gen_random_uuid()`. `created_at` and
`updated_at` are `timestamptz not null default now()`; `updated_at` is maintained by the trigger
function `listings.set_updated_at()`.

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
| `published_at` | timestamptz | Not null, default now() |
| `expires_at` | timestamptz | Not null, default now() + 60 days |
| `created_at`, `updated_at` | timestamptz | |

Indexes: `(property_id)`; `(posted_by)`; `(kind, price_cents)` where `status = 'active'`; unique
`(source, source_ref)` where `source_ref is not null`.

A listing is **public** when `status = 'active' and expires_at > now()`.

### 1.6 `listings.listing_contacts` — private contact details

`listing_id` uuid pk references `listings` on delete cascade; `name` text not null (1–100);
`email` text null; `phone` text null; check that at least one of `email`, `phone` is set.
Anonymous users have no access. The "Show contact" action reads it with the service role.

### 1.7 `listings.listing_photos`

| Column | Type | Rules |
|---|---|---|
| `id` | uuid | Primary key |
| `listing_id` | uuid | Nullable, references `listings` on delete cascade |
| `claim_id` | uuid | Nullable, references `owner_claims` on delete cascade |
| `storage_path` | text | Not null, unique. Object path in bucket `listing-photos` |
| `width`, `height` | integer | Nullable |
| `alt` | text | Not null, default `''`, ≤ 200 chars |
| `sort` | integer | Not null, default 0 |
| `uploaded_by` | uuid | Not null, references `auth.users(id)` on delete cascade |
| `created_at` | timestamptz | |

Check: exactly one of `listing_id`, `claim_id` is set.

### 1.8 `listings.owner_claims` — "Are you the owner?"

| Column | Type | Rules |
|---|---|---|
| `id` | uuid | Primary key |
| `property_id` | uuid | Not null, references `properties` on delete cascade |
| `user_id` | uuid | Not null, references `auth.users(id)` on delete cascade |
| `status` | text | Not null, default `pending`. `pending`, `verified`, `rejected`, `revoked` |
| `method` | text | Not null, default `postcard`. `postcard`, `dev-auto`, `manual` |
| `verified_at` | timestamptz | Nullable |
| `created_at` | timestamptz | |

Unique `(property_id, user_id)`. Unique `(property_id)` where `status = 'verified'`: one verified
owner per home.

### 1.9 `listings.property_owner_details` — what a claimant adds

| Column | Type | Rules |
|---|---|---|
| `claim_id` | uuid | Primary key, references `owner_claims` on delete cascade |
| `property_id` | uuid | Not null, references `properties` on delete cascade |
| `description` | text | Not null, default `''`, ≤ 5000 chars |
| `beds`, `baths` | numeric(3,1) | Nullable. The owner's correction |
| `sqft` | integer | Nullable |
| `features` | text[] | Not null, default `'{}'`. ≤ 20 items, each ≤ 60 chars |
| `visible` | boolean | Not null, default false. True only when the claim is verified. Set by the service role |
| `updated_at` | timestamptz | |

### 1.10 `listings.managed_rentals` — contract relation for auto-publish

A table in Phase 1; replaced by a view with the same columns once Isotara's managed rentals live
in Supabase (decision D3).

`id` uuid pk; `owner_user_id` uuid not null references `auth.users(id)` on delete cascade;
`source_ref` text not null unique; `property_name` text null; `address_line` text not null;
`unit_label` text null; `city` text not null; `state` text not null; `zip` text not null;
`monthly_rent_cents` bigint not null > 0; `beds`, `baths` numeric(3,1) null; `sqft` integer null;
`available_on` date null; `updated_at` timestamptz.

## 2. Storage

Bucket `listing-photos`: public read, 8 MB file limit, MIME types `image/jpeg`, `image/png`,
`image/webp`. The migration inserts the bucket row and adds two policies on `storage.objects`:
an authenticated user may insert and delete objects in this bucket only where the first folder of
the object name equals their own user id.

## 3. Access

Grants are explicit per table. `usage` on schema `listings` goes to `anon`, `authenticated` and
`service_role`. `service_role` has full access to every table.

| Table | `anon` | `authenticated` |
|---|---|---|
| `markets` | select | select |
| `properties` | select | select; insert where `source = 'user'`, `created_by = auth.uid()`, `is_sample = false` |
| `property_sales` | select | select |
| `import_runs` | none | none |
| `listings` | select public rows | select public rows and own rows; insert where `posted_by = auth.uid()`; update and delete own |
| `listing_contacts` | none | select, insert, update where the listing is own |
| `listing_photos` | select where the parent listing is public, or the parent claim's details are `visible` | same, plus own rows; insert and delete where `uploaded_by = auth.uid()` and the parent is own |
| `owner_claims` | none | select own; insert where `user_id = auth.uid()`, `status = 'pending'`, `verified_at is null`. No update or delete |
| `property_owner_details` | select where `visible` | select where `visible` or own claim; insert own with `visible = false`; update own, limited by column grant to `description`, `beds`, `baths`, `sqft`, `features` |
| `managed_rentals` | none | select where `owner_user_id = auth.uid()` |

Policies that must look through another table's RLS (photos → listing or claim) use small
`security definer` helper functions with a fixed `search_path`, owned by `postgres`, with
`execute` granted only to `anon` and `authenticated`.

## 4. Migration files to be written (not applied to the live project)

| # | File | Contents |
|---|---|---|
| 1 | `20261217010000_listings_core.sql` | Schema, grants, `set_updated_at()`, `markets` + the 95610 row, `properties`, `property_sales`, `import_runs`, their RLS |
| 2 | `20261217020000_listings_listings.sql` | `listings`, `listing_contacts`, `listing_photos`, their RLS, the `listing-photos` bucket and its storage policies |
| 3 | `20261217030000_listings_claims.sql` | `owner_claims`, `property_owner_details`, their RLS, the photo policy for claim photos |
| 4 | `20261217040000_listings_managed_rentals.sql` | `managed_rentals` and its RLS |

Each file is additive and touches only the `listings` schema, plus one bucket row and two
policies in `storage` (file 2). None alters or drops anything that exists.

One live setting is not a migration: adding `listings` to the project's exposed schemas in API
settings. Locally it is set in `web/supabase/config.jsonc`.

## 5. Sample dataset

`web/data/sample/95610-parcels.json`: about 24 fictional homes with invented street names
(for example "Quillfeather Way"), each with beds, baths, sq ft, lot size, year built, property
type and one to three past sales. Every row loads with `is_sample = true`. The sample adapter
refuses to run unless the Supabase URL is local.
