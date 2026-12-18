# Isotara Listings (`web/`)

The public listings site: a Next.js 16 App Router app backed by Supabase (Postgres schema `listings`, Auth, Storage). Every US street address in the address files has a public page; owners can post rentals and for-sale-by-owner listings anywhere in the US, publish rentals they manage in Isotara, and claim their home. It uses the Isotara design system (the legacy app's CSS and components). The addresses are Parquet files in an object store (Cloudflare R2 in production, a local folder in development), not rows in Postgres: a home gets a database row only when someone posts or claims it. `docs/listings/ADDRESSES.md` explains the design and `docs/listings/ADDRESS_FILES.md` the file formats.

## Prerequisites

- Node 24 (`node -v`) and npm.
- Docker, running. The local Supabase stack runs in containers.
- `xmllint`, `psql` and Chromium (only for `npm run verify`; Chromium is found under `/opt/pw-browsers/chromium`, or set `CHROMIUM_PATH`).
- For the address files: about 6 GB of free disk and 4.5 GB of memory to build California (12 GB of disk for the whole US), and network access to Overture's public bucket and to census.gov.

## First run

```sh
npm ci
npm run db:start                                # local Supabase stack, slot 0; applies the migrations (about a minute)
npm run --silent db:env > .env.local            # the four values the app needs
printf 'NEXT_PUBLIC_SITE_URL=http://localhost:3000\n' >> .env.local
npm run import -- --adapter sample --zip 95610  # 24 fictional sample homes
node scripts/seed-dev.ts                        # test users, listings, photos, managed rentals
npm run dev                                     # http://localhost:3000
```

That runs the site with the address store off: the sample homes and everything about listings work, address pages without a database row are 404, and posting accepts only ZIP codes of the cities in `listings.markets`. To turn the address store on locally, build the California files once (about 6 minutes to download 4.3 GB of raw data, then about 75 seconds to build 127 MB) and serve the folder:

```sh
npm run addresses:build -- --states CA          # web/.data/addresses/bucket (ignored by git)
npm run addresses:acs                           # Census tract statistics, same folder
npm run addresses:serve                         # stand-in for R2 on http://127.0.0.1:8791; leave it running
printf 'R2_ENDPOINT=http://127.0.0.1:8791\n' >> .env.local   # then restart `npm run dev`
```

Test users: `owner@example.test` and `renter@example.test`, password `listings-dev-1`. To run a second stack beside the first, use another slot (`LISTINGS_STACK_SLOT=2` or `--slot 2`; slot N adds N*100 to every port). Stop it with `npm run db:stop`.

## npm scripts

| Script | What it does |
| --- | --- |
| `dev` / `build` / `start` | Next.js development server, production build, production server (add `-- -p 3100` for another port) |
| `typecheck` | `next typegen` and `tsc --noEmit` |
| `test` | Unit tests (`tests/unit`), no database needed |
| `test:rls` | Database tests (`tests/rls`): row-level security, column grants and triggers; local stack only. The files run one at a time, because one test pages through a view while others would be inserting rows |
| `test:addresses` | Reader tests on the real address files in `.data/addresses/bucket` (200 sampled California addresses; request and byte counts) |
| `db:start` / `db:reset` / `db:stop` | Start the local stack, rebuild its database from the migrations, stop it and delete its data |
| `db:env` | Print the stack's `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` and `LISTINGS_DB_URL` |
| `import` | Public-data import CLI (`-- --adapter sample --zip 95610`) |
| `addresses:build` | Build the address files of one Overture release into `.data/addresses/bucket` (`-- --states CA` or `-- --states ALL`; `--release`, `--work`, `--out`, `--memory 4GB`, `--threads 3`) |
| `addresses:acs` | Build the Census tract statistics files (`-- --year 2024`; `--upload` sends them to the bucket) |
| `addresses:serve` | Local stand-in for the R2 bucket over a folder (`-- --port 8791 --latency r2 --read-only`) |
| `addresses:upload` | Upload a built release to the bucket named by the `R2_*` variables (`-- --dry-run`, `-- --set-current`). Objects already there with the same size are skipped, so it can be run again |
| `addresses:refresh` | The monthly refresh in one command: newest release, build, check against the live release, upload, switch `current.json`, delete old releases (`-- --dry-run`, `--force`, `--keep 2`) |
| `addresses:bench` | Lookup timings against the local files with the R2 delay model |
| `e2e` | The check suite alone, against a running app (`-- --phase A [--only name,name]`; see below) |
| `verify` | Everything, from scratch: one command |

## Environment variables

Written to `.env.local` (see `env.example`; nothing here is a secret for the local stack).

| Variable | Meaning |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | The Supabase project. The publishable key is safe in the browser; row-level security decides what it can read |
| `SUPABASE_SECRET_KEY` | Server only: the import CLI, contact reveal and the ownership verifier |
| `NEXT_PUBLIC_SITE_URL` | Public origin with no trailing slash; canonicals, sitemaps, share tags and JSON-LD use it |
| `GOOGLE_SITE_VERIFICATION` | Search Console tag; every page emits the meta tag when set |
| `LISTINGS_INDEX_SAMPLE` | `1` lets the fictional sample homes be indexed and listed in sitemaps. Leave empty in production |
| `LISTINGS_DEV_AUTO_VERIFY` | `1` verifies ownership claims instantly. Honoured only when the Supabase URL is local |
| `LISTINGS_TRUSTED_PROXY_HOPS` | How many proxies in front of the app append to `X-Forwarded-For` (0 to 5; empty = 1, which fits Vercel and a single reverse proxy). The contact rate limit counts visitors by the address that proxy reports. `0` = the app is reached directly: all visitors share one limit |
| `LISTINGS_DB_URL` | Postgres URL of the local stack, for `psql` and the checks (printed by `db:env`) |
| `LISTINGS_STACK_SLOT` | Stack slot for the `db:*` scripts (0 to 9, default 0) |
| `R2_ENDPOINT` | Base URL of the address store's S3 interface. Set it only for the local stand-in (`http://127.0.0.1:8791`) |
| `R2_ACCOUNT_ID` | Cloudflare account id; the endpoint becomes `https://{id}.r2.cloudflarestorage.com`. The address store is off when neither this nor `R2_ENDPOINT` is set |
| `R2_BUCKET` | Bucket name (default `isotara-addresses`) |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | The R2 token: a read-only one for the site, a read-and-write one for the upload and refresh scripts. Secrets: never in git. Leave both empty for the local stand-in |
| `LISTINGS_FLOOD_ZONE` | `0` switches off the live FEMA flood-zone lookup on property pages (the verify run sets it, so that no check depends on FEMA's server) |

## Verify

```sh
npm run verify -- --slot 2 --port 3102
```

One repeatable command that proves the site works against a throw-away local stack. It runs, in order: `typecheck`, `unit`, `addresses` (the reader tests on the files in `.data/addresses/bucket`), `stack` (start, then reset), `rls`, `data` (sample import twice, then seed), `build`, `app` (`next start`), `e2e` (phase A), `phase-b` (rebuild with sample indexing and the local auto-verifier on, then the phase B checks), `legacy-scan` (`modern-web-guidance`, network) and `legacy-app` (the legacy app's own `npm run verify`, in the repository root). The run needs the California address files (the two `addresses:` build commands under First run); without them the `addresses` step fails and prints those commands. For the app steps the runner serves that folder itself, read-only, on a free port, so `addresses:serve` need not be running. It prints one line per step and a final table, writes each step's full output to `tests/e2e/.artifacts/{step}.log`, and exits non-zero if any step failed.

| Flag | Meaning |
| --- | --- |
| `--slot N` | Stack slot (default 0). The run resets that slot's database and, without `--keep`, stops the stack and deletes its data. Use your own slot; never share one |
| `--port P` | Port for the production server (default 3100) |
| `--only a,b` / `--skip a,b` | Run only, or leave out, the named steps. Skipped steps are printed as SKIPPED |
| `--keep` | Leave the stack running afterwards (the app server is always stopped) |
| `--verbose` | Also print every step's output |

`--skip legacy-scan,legacy-app` makes no request beyond localhost (the legacy steps use the npm registry). The runner never reads or writes `.env.local`: it passes every child its environment itself, and refuses to start unless the Supabase URL is local. The checks live in `tests/e2e/checks/`; the app keeps rendered pages in its cache, so run `npm run e2e` once per server start (the runner rebuilds and restarts the app for each phase).

## Database

The five files in `supabase/migrations/` are written but **not applied to any hosted Supabase project**. Applying them is the project owner's decision. Everything here runs against the throw-away local stack: the tests, `seed-dev` and the sample import refuse to run against a Supabase URL that is not local, and `LISTINGS_DEV_AUTO_VERIFY` is ignored for one.

## Address files in production

The bucket, the two tokens and the first upload are the project owner's steps; `docs/listings/ADDRESSES.md` section 7 lists them. The first upload, with the four `R2_*` variables of the write token in the environment or in `.env.local` (about 12 GB of free disk and 4.3 GB of memory):

```sh
npm run addresses:build -- --states ALL      # every state: about 6 minutes of download, then about 12 minutes
npm run addresses:upload -- --set-current    # upload, then point current.json at the release
npm run addresses:acs -- --upload            # Census tract files and their entry in current.json
```

The monthly refresh is `.github/workflows/listings-addresses-refresh.yml` (the 20th of each month, or started by hand); it needs the repository secrets `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` and the repository variable `R2_ACCOUNT_ID`.
