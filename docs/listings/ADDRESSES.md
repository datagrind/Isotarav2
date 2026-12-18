# Isotara Listings — every US address (Phase 2: plan, and what was built)

Status: **Approved by Ben on 18 December 2026, with two changes (Q2 and Q4, section 1.3). Built
and checked against a local stand-in for R2 that holds the real California files (section 6).
Not done: the upload to R2 and anything on the live database, which wait for Ben (section 1.4).**
Branch `feat/isotara-listings`, starting from commit `f0267a5`. The Explore numbers
were measured on 17 December 2026 against Overture release `2026-12-16.0`; section 10 says how.
The exact file formats and build rules are in `ADDRESS_FILES.md`.

Goal: every US address has a page on the site, at $0 storage cost. Addresses stay out of
Postgres. A home gets a `listings.properties` row only when someone posts or claims it.

Words used here:

- **Address file**: one Parquet file holding the addresses of one county.
- **Bare page**: the page of an address that has no `listings.properties` row. It is built from
  the address file when somebody opens it.
- **Materialize**: create the `listings.properties` row for an address.
- **Release**: one monthly Overture data release, named by its date, such as `2026-12-16.0`.

## 1. Summary

### 1.1 What gets built

1. A build script that turns Overture's US addresses into one compressed Parquet file per county
   and uploads them to a Cloudflare R2 bucket, and a monthly refresh that repeats it.
2. A server-side reader that finds an address, or suggests addresses while someone types, by
   reading one small byte range of one county file. No address is loaded into Postgres.
3. Bare pages at the existing property URL (`/ca/los-angeles/123-main-st`), server-rendered,
   `noindex`, in no sitemap, with no database row.
4. Materialize on touch: posting a listing or claiming a home creates the row. From then on the
   page follows the indexing rule in section 4.7.
5. Posting from anywhere in the US. `listings.markets` stops being a gate.
6. Enrichment in phases (section 5): Census tract statistics, FEMA flood zone, nearby schools,
   grocery stores and parks, approximate building size. You choose which phases Code builds.

### 1.2 The numbers you asked for

The plan as first written included every source. With the custom-terms datasets left out (Q4):

| | California | United States |
|---|---|---|
| Overture address records | 13,685,098 | 126,202,542 |
| Records left out as custom-terms sources (Q4) | 2,803,710 | 18,192,135 |
| Street addresses in the files (one row per street address; units and duplicates merged) | 8,886,608 | 93,133,661 |
| County files | 58 | 2,260 |
| **Total Parquet size** | **124.7 MB** | **1.32 GB** (1,322,844,986 bytes; 1.52 GB with every source) |
| Largest single file | 12.1 MB (San Diego County) | 20.7 MB (Harris County, Texas) |
| City and ZIP lookup file of the state (JSON) | 139 KB | 2.3 MB in all (56 files) |
| ZIP reference, every US ZIP area (JSON) | 2.6 MB (899 files) | 2.9 MB (925 files) |
| Everything in the bucket for one release | 127 MB | 1.33 GB (1,328,046,072 bytes) |

Both columns are measured: the build script in the repository built California and the whole
country on 18 December 2026, and each build was compared row by row with an independent reference
build (0 differences). 44 of the 56 states and territories have addresses; American Samoa,
Colorado, Guam, Hawaii, Massachusetts, Michigan, the Northern Mariana Islands, Mississippi, New
Hampshire, Nevada, Oregon and Puerto Rico have none (section 10.2). With every source included
California was 11,343,874 addresses and 157.7 MB; Los Angeles County (2,689,651 records) and
Santa Cruz County (114,059) are the two custom-terms sources there, and their files now hold 211
and 10 addresses from other sources.

R2 free tier: 10 GB of storage, 1 million writes and 10 million reads a month. One release uses
13% of the storage allowance; two releases side by side during a refresh use 27%. The Census
tract files (section 5) add 5 MB.

Lookup time, measured with the reader that is now in the repository (section 4.5 has the full
table):

| Operation | R2 requests | Time |
|---|---|---|
| Find one address, server already warm | 1.0 on average | 257 ms (264 ms at the 95th percentile) |
| Find one address, first touch of that county file | 2.2 on average | 507 ms (760 ms at the 95th percentile) |
| The very first lookup of a new server process | 4 | about 1.0 s |
| One autocomplete keystroke (house number plus the start of the street) | 1.0 on average | 257 ms |
| Processing time inside the server, per lookup, excluding the network | n/a | 7 to 8 ms |

These times use a network delay I measured against someone else's public R2 bucket from a
container that I believe runs on the US East coast (230 ms per request plus 0.25 ms per KB).
Your bucket and your server will sit closer together than that, so I expect lower numbers, but I
cannot measure them until the bucket exists. `npm run addresses:bench` prints the real figures
against your bucket.

### 1.3 Decisions

Ben answered these on 18 December 2026. Q2 and Q4 differ from what the plan first recommended.

| # | Question | Decided |
|---|---|---|
| Q1 | What counts as "enriched" or "added data"? | Data that a person or an import adds to one home: owner details, a listing, future county records. The free computed facts of section 5 (flood zone, tract statistics, nearby places, building size) appear on every page, create no row and do not make a page indexable. Otherwise every one of the 108 million pages would become a row and an indexable page as soon as it is opened, which is what items 2 and 5 of your brief rule out. |
| Q2 | Does a claim that is still pending make the page indexable? | **No (changed by Ben).** Only a verified claim makes a page indexable. A pending, rejected or revoked claim does not. |
| Q3 | Which enrichment phases does Code build now? | E1 (Census tract statistics) and E3 (FEMA flood zone) now. E2 (nearby places) next. E4 (building size) last, after a licence decision (section 5). |
| Q4 | About 18.2 million US records (14%) come from sources whose licence Overture marks as custom terms, including Los Angeles County, Massachusetts, Colorado, Minnesota, Oregon and New York City. Include them? | **No, not for now (changed by Ben).** The build leaves out every record of those 41 datasets. `DATA_LICENSES.md` summarises each dataset's actual terms so Ben can approve them one by one; an approved dataset is added to `web/scripts/addresses/sources-allowed.json` and enters at the next build. Until then those places are thin, and their addresses get a page when someone posts or claims them (section 4.8). The list is in section 10.3. |
| Q5 | Where does the monthly refresh run? | A scheduled GitHub Actions workflow (`.github/workflows/listings-addresses-refresh.yml`, a new non-Listings file). The file is written and committed locally, not pushed. It needs Ben's push and two repository secrets. Until then the same script runs by hand: `npm run addresses:refresh`. |
| Q6 | New packages in `web/package.json` | Approved: `hyparquet` 1.35.2 (runtime; reads Parquet; MIT; no dependencies; 317 KB) and `@duckdb/node-api` 2.0.1-r.1 (development only; runs the build script; MIT; a 95 MB binary that never ships with the site). |

### 1.4 Blocked on you

| What | Blocks | Until then |
|---|---|---|
| R2: activate it, create the bucket and two tokens (section 7) | Uploading the US files; measuring real latency | Everything is built and verified against a local stand-in server holding the real California files |
| The first upload, with the write token (entered in the secure form if a session does it, never in chat) | Address pages, search and suggestions in production | The three commands under this table. The whole-US build ran here and equals the reference build (section 1.2), but its output is in a scratch folder that does not outlive the session, so the first command builds it again (about 6 minutes of download and 12 minutes of build) |
| Per-operation authorization for five migration files on the live `isotara` project (four from Phase 1, one new) | Anything running against the live database | Local stack only. The live project is active and has no `listings` schema yet |
| Where the site is hosted and in which region | Final latency; the server's environment variables | I assume a Node.js host (Node 24) near US West, because the Supabase project is in `us-west-1` |
| `git push` and two GitHub secrets | The scheduled monthly refresh | The refresh script runs by hand |
| Approval of custom-terms datasets, one by one, from `DATA_LICENSES.md`; and of building footprints if you choose E4 | Including those records | They are left out of every build |
| `docs/ASM_SPEC.html` | Converting the specs to ASM | This document stays in Markdown, like the other four |

The first upload, from `web/`, with `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID` and
`R2_SECRET_ACCESS_KEY` (the write token) in the environment or in `web/.env.local`. It needs
about 12 GB of free disk and 4.3 GB of memory:

```sh
npm run addresses:build -- --states ALL      # the address files of the newest release, into .data/addresses/bucket
npm run addresses:upload -- --set-current    # upload them, then point current.json at the release
npm run addresses:acs -- --upload            # the Census tract files, and their entry in current.json
```

`addresses:upload -- --dry-run` lists what would be sent without sending anything. The upload
skips objects that are already there with the same size, so it can be run again after an
interruption. After that, `npm run addresses:bench` prints the real lookup times.

## 2. What Explore found

### 2.1 The source

- Overture publishes monthly (`2026-10-21.0`, `2026-11-18.0`, `2026-12-16.0`). The addresses
  theme is 64 Parquet files, 27.7 GB, 475 million records worldwide. Reading only the US rows
  took 6 minutes and produced a 4.6 GB working file.
- US: 126,202,542 records. 85.5 million come from the USDOT National Address Database (public
  domain). The rest come from state, county and city open-data sets through OpenAddresses.
- 654,500 records have no house number or no street and are dropped. 18.3 million records are
  units (apartments, suites). 448,871 street addresses appear more than once with no unit.
- Spelling is mixed: 29.7 million streets and 67.7 million city names are in capitals; most
  street types are spelled out ("Boulevard") and some are abbreviated ("Blvd").
- 5.3 million records have no city, and 9.3 million have no ZIP.

### 2.2 Coverage is uneven

Hawaii and New Hampshire have no records at all. Eight more states are thin, measured as street
addresses per 100 housing units: Nevada 2 (Carson City only), South Carolina 8, Georgia 10,
Pennsylvania 18, Michigan 18, South Dakota 20, Louisiana 22 and Idaho 38. Missouri (53) and New
York (63) are partial. The other 38 states are at 70 or more; the country as a whole is at 75.
The District of Columbia is at 40, which is normal for a city of apartment buildings.
Section 10.2 has the full table. In the thin places most homes will get their page the way your
brief says: when someone posts or claims them (section 4.8).

### 2.3 What the existing code assumes

Phase 1 is built around one active market. Posting checks `listings.markets`; the database
trigger copies the city from the market row; the property page returns 404 when a home's market
is missing; the insert rules for listings require an active market; city and landing pages exist
only for market cities; sitemaps list every imported home. The worker map of these places is 313
rows long and is the input for the Code briefs.

## 3. Decisions

These continue the list in `SPEC.md` (D1 to D14). D5 (posting only in an active market) is
replaced by D24.

| # | Decision | Why |
|---|---|---|
| D15 | Source: the Overture addresses theme, US rows, one release at a time. | Your brief. |
| D16 | Storage: zstd-compressed Parquet, one file per county, under `state=XX/county=FFFFF` (the county's 5-digit FIPS code), in one private R2 bucket. | Your brief. A county is the smallest unit that every address belongs to exactly once and that never needs a lookup table to find. |
| D17 | One row per street address. Units are merged into a `units` count. A unit gets its own page only as a `listings.properties` row, when someone posts or claims it with a unit, as today. | It removes about 18 million rows and matches how the property URL already works (unit in the slug). |
| D18 | Each row has a sort key `k = {city-slug}/{address-key}`. The address key is the address slug with common words shortened (`boulevard` → `blvd`, `north` → `n`), so "7501 Sunrise Boulevard" and "7501 Sunrise Blvd" find the same row. Files are sorted by `k`. | One sorted key serves both the exact lookup of a page and autocomplete (a prefix of the key). |
| D19 | The rule lives in one table of word pairs. Three implementations use it (TypeScript at run time, DuckDB in the build, a Postgres function) and one shared file of test cases keeps them equal. | A mismatch would make pages unfindable, so it is tested rather than trusted. |
| D20 | City of an address: Overture's postal city; else its municipality; else the most common city of the same ZIP; else the county name. Names in capitals are converted to title case. A name that contains a digit counts as missing. | 5.3 million records have no city. In California the last rule applies to 250,660 records. A few sources carry codes in place of names (`M02`, `1 FV 1`): 294 such "cities" with 20,453 addresses. |
| D21 | The site reads the files with `hyparquet` over HTTP range requests. DuckDB runs only in the build script, never on the server. | Measured on the California files: `hyparquet` needs 7 to 8 ms of processing per lookup and the same network time as DuckDB (259 against 262 ms). DuckDB would add a 95 MB native package and a 25 MB extension to the server, and its lookups on a fresh instance stalled past 10 seconds in the test. |
| D22 | The bucket is private. The site reads it with a read-only token through R2's S3 interface; the request signing is about 70 lines of our own code, with no SDK. | No public URL to scrape or to run up read operations, and no domain setup for you. |
| D23 | Only the server creates homes. Posting, claiming and "Publish from Isotara" call one function that reads the address from the address file and inserts the row with the service role. Signed-in users lose the right to insert into `listings.properties` directly. | The row's city, county and coordinates must come from the file, not from the browser. The daily cap of 20 new homes per account stays in the database. |
| D24 | Posting works anywhere in the US. `listings.markets` becomes the list of featured cities (home page, footer) and gates nothing. | Your brief, item 7. |
| D25 | An address that is not in the files is accepted when its ZIP exists and its city and state agree with a ZIP reference built from Census files. It is stored with `source = 'user'`, as today. | Hawaii, New Hampshire and the thin states need this path on day one. |
| D26 | A page is indexable when it has a public listing, or a verified claim, or added data (Q1). A pending claim does not count (Q2). The rule is one SQL function, used by both the robots tag and the sitemap. | Your brief, item 5, with your change to Q2. One definition cannot drift apart. |
| D27 | A URL whose slug differs only in spelling from the stored one (`…-boulevard` for `…-blvd`) redirects permanently to the stored one. | One URL per home. |
| D28 | Autocomplete needs a place: a ZIP, or a city and state, or the city page you are on. Suggestions start from the house number. It uses the native `<input list>` with `<datalist>`; without JavaScript the same search runs on submit. | The partition to read is chosen by the place. Searching by street name alone would need a second copy of every file sorted by street. |
| D29 | Releases are written under a new prefix and go live by changing one pointer file. The previous release is kept until the next refresh. | A failed build never touches what the site reads, and rollback is one file. |
| D30 | The Phase 1 parcel import (`ParcelSourceAdapter`, `npm run import`) stays only as the loader of local sample data. It is no longer how addresses reach the site. | It loaded whole ZIPs into Postgres, which this plan rules out. |

## 4. Design

### 4.1 Bucket layout

One bucket, `isotara-addresses`:

```
current.json                                         which version of each dataset is live
addresses/v=2026-12-16.0/index.json                  build report: counts and bytes per state
addresses/v=2026-12-16.0/state=CA/manifest.json      cities and ZIPs of the state
addresses/v=2026-12-16.0/state=CA/county=06067/part-0.parquet
addresses/v=2026-12-16.0/zips/zip3=956.json          ZIP reference, one file per 3-digit prefix
acs/v=2024/state=CA/county=06067.json                phase E1
places/v=2026-12-16.0/state=CA/county=06067.parquet  phase E2
buildings/v=2026-12-16.0/state=CA/county=06067.parquet   phase E4
```

- `current.json` is the only object that is ever overwritten:
  `{"addresses":"2026-12-16.0","acs":"2024","places":null,"buildings":null}`. The site re-reads
  it every 10 minutes.
- Everything under a `v=` prefix is written once and never changed, so the site may cache it for
  as long as it likes.
- `manifest.json` per state: each city slug with its display name, the counties it lies in and
  its address count; each ZIP with its cities and county. California's is 163 KB.

### 4.2 Address file format

| Column | Type | Content |
|---|---|---|
| `k` | string | Sort key, `{city-slug}/{address-key}`. Unique within a state. The file is sorted by it |
| `number` | string | House number as published: `7501`, `7501A`, `12-14` |
| `street` | string | Street name for display, in title case |
| `zip` | string, may be empty | 5 digits |
| `lat_e6`, `lon_e6` | 32-bit integer | Degrees times 1,000,000 |
| `units` | 16-bit integer | How many units the source lists at this address; 0 for none |
| `tract6` | string, may be empty | Census tract within the county; with the county code it selects the tract statistics of E1 |
| `src` | string | Overture's source dataset, for attribution: `National Address Database`, `us/ca/sacramento` |

Compression: zstd. Row groups of 6,144 rows, each with the smallest and largest `k`, which is
what lets the reader fetch one group instead of the file. (The benchmark asked DuckDB for 5,000;
DuckDB writes whole blocks of 2,048 rows, so the files it measured had 6,144-row groups. The
build now asks for 6,144 outright.) The city name and the county name are
not stored per row; they come from the manifest.

### 4.3 Build script

`web/scripts/addresses/`, run with `npm run addresses:build -- --states CA` (or `--states ALL`).
It is the scratch pipeline I used for the measurements, moved into the repository:

1. **Extract.** Read the US rows of the release straight from Overture's public bucket over
   HTTPS. Keep number, street, unit, postcode, city fields, point and source.
2. **Leave out** the records of custom-terms datasets that are not on the allow-list (Q4).
3. **Locate.** Join each point to its Census tract (public shapefile, 85,184 tracts). The tract
   gives the county. A point that falls just across a state line takes the most common county of
   its ZIP in its own state.
4. **Name.** Apply the city rule (D20), title-case, make the slugs and the key (D18). Slugs and
   keys are computed with the site's own functions, so the build and the site cannot differ.
5. **Merge.** One row per state, city and key. Units become a count. The row keeps the
   coordinates of the record without a unit when there is one.
6. **Write.** Per state, per county: the Parquet file, sorted. Then the state manifest, the ZIP
   reference and the build report.

It runs one state at a time, from extract to files, so memory and working disk are bounded by the
largest state. Running the whole country in one pass needed more temporary disk than this
container allows.

Measured in this session's container (4 CPUs, 15 GB of memory) with the script as committed: the
extract of the whole country takes about 6 minutes and leaves 4.3 GB of raw files; turning them
into the address files takes 11 to 13 minutes (663 s and 750 s in two runs). Peak memory 4.3 GB,
temporary files up to 5.4 GB, output 1.33 GB: about 12 GB of working disk in all. California
alone: 75 s and 4.3 GB of memory, or 99 s and 3.3 GB with `--memory 3GB --threads 2`.

The other commands: `npm run addresses:serve` (a local HTTP server with range support that stands
in for R2 in development and in `npm run verify`), `npm run addresses:upload` (sends a built
release to the bucket; skips files that are already there with the same size; `--set-current`
switches the pointer) and `npm run addresses:acs` (the Census tract files of section 5).

### 4.4 Monthly refresh

`npm run addresses:refresh` does this:

1. List Overture's releases. Stop if the newest is already live.
2. Build it into a local folder (4.3).
3. Check it: every state that had addresses still has them; no state lost more than 5% of its
   addresses; 200 sampled addresses from the live release are still found; the key test cases
   pass.
4. Upload under `addresses/v={release}/`. 3,242 writes (2,260 address files plus the lookup
   files), against 1 million free.
5. Overwrite `current.json`. The site picks the new release up within 10 minutes.
6. Delete every release except the two newest. The release that was live until this run is never
   deleted in the same run, because running sites read it until their copy of the pointer
   expires.

If any step fails the script stops before step 5 and the site keeps reading the old release.
Pages that already have a database row do not depend on the files: the row holds its own copy of
the address.

Where it runs (Q5): a GitHub Actions workflow on the 20th of each month (Overture has published
between the 16th and the 21st), or by hand. It needs about 20 minutes of build time plus the
upload, and 12 GB of working disk; the workflow frees disk on the runner first. Uploading uses
R2's S3 interface with the write token. The workflow can also rebuild the Census tract files
(once a year, when the Census Bureau publishes a new survey year).

### 4.5 Lookup and autocomplete

Code lives in `web/lib/listings/addresses/`.

Finding the address of a page, `/{state}/{city}/{address-slug}`:

1. State manifest (cached in memory) → the counties of that city, with the address count of each.
   By this data 8,214 of 29,939 US cities, holding 49% of all addresses, touch more than one
   county, mostly through a handful of stray records (Fresno shows up in Los Angeles County). So
   the reader first reads, in parallel, the counties that hold at least 10% of the city's
   addresses, and the remaining ones only when the address was not found there.
2. The file's footer (cached in memory after the first read) → the one row group whose key range
   contains the key.
3. One range request for that row group → decompress → binary search.

Suggesting addresses for typed text:

1. Split the text into house number, street start and place. The place is a ZIP, or a city and
   state, or the city of the page the box is on.
2. Read the rows whose key starts with `{city-slug}/{number}-{street start}`; return the first 8.
3. With a ZIP that covers several cities, do this for each city (at most 4) and keep the rows
   with that ZIP.

Measured with the reader in the repository, over the real California files behind a local
server that adds the R2 delay (`npm run addresses:bench`, 300 sampled addresses in 50 counties;
my own run of 18 December 2026, which matches the worker's run within 3 ms):

| Operation | Requests to R2, mean (max) | Bytes read, mean | Time with the R2 delay, median (95th percentile) | Found |
|---|---|---|---|---|
| Find one address, footer already in memory | 0.98 (5) | 78 KB | 257 ms (266 ms) | 300 of 300 |
| Find one address, first touch of the county file | 2.18 (9) | 149 KB | 507 ms (757 ms) | 300 of 300 |
| Suggest: house number only | 1.25 (5) | 101 KB | 258 ms (268 ms) | 236 of 300 among the first 8 |
| Suggest: house number and two letters of the street | 1.24 (5) | 100 KB | 258 ms (267 ms) | 298 of 300 |
| Suggest: full street typed | 1.24 (5) | 100 KB | 258 ms (267 ms) | 300 of 300 |

- The mean below one request for a warm lookup comes from a small cache of recently read row
  groups. The maximum is a city spread over several counties whose main county did not hold the
  address.
- The very first lookup of a new server process also reads `current.json` and the state
  manifest: four requests, about 1.0 s. After that the pointer is re-read every 10 minutes and
  manifests stay in memory.
- Processing inside the server, without the network, is 7 to 8 ms per lookup.
- With the house number alone the address is among the 8 suggestions in 236 of 300 cases, as
  expected: one number matches many streets. Two letters of the street are enough.
- The R2 delay is the model from section 1.2 (230 ms per request plus 0.25 ms per KB), not your
  bucket. Explore's first benchmark, on a prototype, gave 259 ms and 743 ms; the built reader
  reads the main counties of a city first (the 10% rule above), which cut the first-touch time
  to 507 ms.
- Row-group size was chosen in Explore from three candidate settings: 5,000 rows (written as
  6,144) gave 259 ms, 20,000 rows 321 ms and 100,000 rows 655 ms per warm lookup, for nearly the
  same total size.

What this means in practice:

- A bare page costs one database query plus one address lookup, then it is cached for an hour
  like every property page.
- Autocomplete feels like a normal remote suggestion box: the client waits 150 ms after the last
  keystroke and cancels the previous request.
- Read operations: about 1.0 per warm lookup and 1.25 per suggestion. The free 10 million a
  month cover roughly 8 million lookups. Beyond that R2 charges $0.36 per million.
- The suggest endpoint is rate-limited per visitor (120 requests a minute) with the limiter
  Phase 1 already has.

Limits: no search by street name without a house number; no search across the whole country
without a place.

### 4.6 Bare pages and materialize on touch

The property route stays one route. It now resolves in this order:

1. A `listings.properties` row with that slug → the page as today.
2. A row whose key matches (the spelling differs) → permanent redirect to its URL.
3. The address file → a bare page.
4. None of these → 404.

A bare page shows the address, city, county and ZIP, the unit count when the source has one, the
enrichment facts of the phases that are built, "Are you the owner?" and "List this home". It is
server-rendered, `noindex, follow`, has a canonical link to itself and is in no sitemap. It is
linked only from search results and suggestions, never from city pages, so crawlers have no path
to the 100 million of them. Its structured data is the breadcrumb only.

A row is created only by a signed-in person submitting a form:

| Action | Entry | What happens |
|---|---|---|
| Post a listing | `/account/listings/new` (prefilled from "List this home") | The server finds the address in the file and inserts the home with `source = 'overture'`, then the listing |
| Claim | `/claim/at/{state}/{city}/{address-slug}` (new, for bare pages) | Same, then the claim. `/claim/{propertyId}` keeps working for homes that have a row |
| Claim by typing the address | `/claim/new` (ZIP code, street address, unit; linked from the account page and from "Is your home not here?" under an address search) | The address is placed like a posted one, then the claim. This is the way to claim an address that has no page |
| Publish from Isotara | `/account/isotara` | Same, from the managed rental's address |
| Address not in the file | the post form, `/claim/new`, Publish from Isotara | The ZIP reference supplies state, county and city; the home is inserted with `source = 'user'` (D25). `/claim/at/...` is a 404 for such an address, because it has no bare page to come from |

Opening a page never creates a row, so a crawler cannot fill the database. The home is inserted
before the listing or claim it is for; when that second step is refused (the account already has
10 active listings, or the database is unreachable at that moment), the server removes the home
again with `listings.discard_home`, so a refused post, claim or publish leaves no row.

How the server places a typed address (`web/lib/listings/homes.ts`, one function for all four
actions): the ZIP gives the state and the candidate cities (the ZIP reference's cities, then the
cities the address files use for that ZIP; a hint from a prefilled form comes first). A home that
already has a row in one of them, under any spelling, is returned. Otherwise the address is
looked up in each candidate city's files; a hit gives the row its spelling, city, county, tract
and coordinates. No hit: the row keeps what was typed and takes the first city of the ZIP
reference. The home is inserted by the server with the service-role key, with the signed-in
person in `created_by`; the database still caps new homes at 20 a day per person, and a signed-in
person cannot insert a home directly.

About 12% of California's addresses (1,043,012, nearly all of Alameda County) come without a ZIP
code. Their bare page shows none, the claim page asks for it, and a ZIP of another state is
refused.

### 4.7 Indexing and sitemaps

`listings.property_indexable(property)` returns true when the home has

- a public listing (active and not expired), or
- a verified claim (Q2; a pending, rejected or revoked claim does not count), which is also what
  makes an owner's added details public, or
- facts from a public-records import (any `source` other than `user` and `overture`).

The property page's robots tag and the `sitemap_properties` view both call it. Sample homes stay
`noindex` unless `LISTINGS_INDEX_SAMPLE=1`, as today. A page that stops qualifying (the listing
closes and there is no claim) goes back to `noindex` and leaves the sitemap at the next refresh.

City pages: `/{state}/{city}` renders for any city that has a home row or exists in the address
files. It is indexable and in the sitemap only when the city has at least one indexable home.
Landing pages keep their Phase 1 rule (indexable when they have a listing) and now exist for
every such city.

### 4.8 Posting anywhere in the US

- The post form asks for the ZIP first, then the street address with suggestions from that ZIP,
  then the unit. The line "Isotara Listings is live in … for now" goes away.
- The ZIP reference (`zips/zip3=NNN.json`) maps every US ZIP to its state, county and cities.
  It is built from two public Census files (ZIP areas to places, ZIP areas to counties) plus the
  ZIP-to-city pairs seen in Overture. This is what makes Hawaii and New Hampshire work.
- Search: `/search?q=7501+sunrise+blvd+95610` lists matching addresses above the listings, with
  JavaScript off as well. Homes that have a row are listed there too, also when the address files
  do not hold the address or have no file for the state (a claimed home in Honolulu is found by
  `… 96815` and by `…, Honolulu, HI`), and under another spelling of the street.

### 4.9 Database migration (written as a file, applied only to the local stack)

`web/supabase/migrations/20261218010000_listings_addresses.sql`:

1. Drop the foreign key from `properties.zip` to `markets`.
2. Add `listings.address_key(slug)` (D18) and a stored generated column `properties.address_key`,
   unique per state and city. Add two optional columns, `county_fips` and `tract_geoid`, so a home
   keeps its tract statistics (E1) after it gets a row.
3. Replace the insert trigger: no market lookup; it keeps the 20-a-day cap per account, the slug
   rule and the reserved slugs.
4. Revoke direct insert on `properties` from signed-in users and drop that policy (D23).
5. Recreate the two listing-insert policies without the active-market condition; drop
   `property_in_active_market`.
6. Add `property_indexable`, rebuild `sitemap_properties` on it, add a `public_cities` view for
   city pages and the city sitemap.
7. Add `discard_home(property, user)`, callable by the service role only: it deletes a home that
   the server created for a request that then failed (section 4.6). Added after the independent
   verification; `DATA_MODEL.md` section 3 has its conditions.

`properties.source` is free text, so the new value `'overture'` needs no schema change.

`markets` keeps its shape. No table is dropped and no data is rewritten. The live project needs
your authorization for this file and for the four Phase 1 files before it; none has been applied.

### 4.10 What changes from Phase 1

| Area | Phase 1 (built) | After this plan |
|---|---|---|
| Where addresses come from | Parcel import into Postgres, one ZIP at a time | Address files on R2; a row only on post or claim |
| `listings.markets` | Gate for posting, pages and sitemaps | List of featured cities |
| Unknown address slug | 404 | Bare page when the address file has it; 404 only when neither has it |
| Who inserts a home | The signed-in user's own database client | The server, after reading the address file |
| Indexable | Imported homes always; user-added homes while they have a listing | Listing, verified claim or added data |
| City and landing pages | Market cities | Any city with a home |
| Sitemap of homes | Every imported home | Indexable homes only |
| `npm run import` | Loads parcels for a ZIP | Loads the local sample data only |
| Fact slots | Five, all "planned" | Flood zone and three new ones go live by phase (section 5) |
| `npm run verify` | 11 steps | 12: a new `addresses` step, and new end-to-end checks |

## 5. Enrichment phases

Each phase adds one fact to every property page, bare or not, through the `FactProvider`
interface Phase 1 left for this. None of them writes to Postgres. You choose the phases (Q3).

| Phase | What the page shows | Data and where it lives | Cost to build | Cost per page | Licence | Recommended |
|---|---|---|---|---|---|---|
| **E1** Census tract statistics | Median household income, median rent, median home value, share of owners and renters, median year built, population, median age, for the home's Census tract, labelled "2020–2024 estimate" | American Community Survey 5-year tables, downloaded as plain files (no API key). One small JSON per county under `acs/v=2024/`, an estimated 10 MB in all | Minutes. Seven downloads of 18 MB. Yearly refresh (new data each January) | One small R2 read, cached | Public domain. No API is used, so no API terms apply | **Now** |
| **E3** FEMA flood zone | "Zone X, minimal flood hazard" or "Zone AE, special flood hazard area" | FEMA's National Flood Hazard Layer, asked live by coordinate. Nothing stored; the answer is cached with the page for 30 days | None | 0.4 to 1.8 s when FEMA answers. From this container 8 of 17 test calls failed at connection. So: 1.5 s time limit, and the slot says nothing when FEMA does not answer | Public (FEMA) | **Now**, as best effort |
| **E2** Nearby places | The nearest schools (elementary, middle, high), grocery stores and parks with distance | Overture places: 21.2 million US places, of which about 550,000 are in these categories. One file per county including places up to 3 km past the county line, an estimated 20 to 30 MB in all | Small. Reading the US places took 2 minutes; it runs in the same monthly refresh | One R2 read | CDLA-Permissive-2.0 and Apache-2.0: reuse allowed; credit on the data-sources page | Next |
| **E4** Building size | "Building footprint about 1,850 sq ft", floors and height when known. A footprint is the ground outline, not the living area, and the page says so | Overture buildings: 278 GB worldwide. A build step matches each address point to the footprint that contains it and stores the area in separate files under `buildings/` | Heavy: tens of GB to download and a spatial match of 108 million points each time. Not measured yet | One R2 read | ODbL (OpenStreetMap). Credit is required, and the matched file is a derived database that must be offered under ODbL too. Keeping it in its own files limits that duty to those files. Your licence call | Last |

Homes that a user added by hand have no coordinates, so E2, E3 and E4 have nothing to work with
for them. A small follow-up (E0) can fill coordinates from the Census Bureau's free geocoder
when such a home is created. It is not in this plan's scope unless you add it.

Every value shows its source and date. A slot with no value shows nothing; it never shows an
estimate we did not compute.

## 6. Work as executed

### 6.1 Preparation (coordinator)

- One preparation commit: the two packages in `web/package.json` and the lockfile, the npm script
  names, the word-pair table (89 pairs), the shared key test cases (81), the empty source
  allow-list, and `ADDRESS_FILES.md` (formats and rules).
- A reference build with the final rules, made with a separate scratch pipeline (Python and
  DuckDB), and a comparison tool that reports every difference between two builds. Together they
  were the answer key for task P1. The tool was proven first: it passes on two independent builds
  of the same input and reports each of four faults planted in a copy.

### 6.2 Tasks

Each task was one worker in its own worktree on its own branch off `feat/isotara-listings`, with
its own local database. All build workers were Sonnet; no Opus was used. No file had two owners
at the same time. I read every diff, re-ran each worker's checks myself, merged one branch at a
time and re-ran the checks after each merge.

| Task | What it delivered |
|---|---|
| **P0** Storage | `lib/listings/addresses/s3.ts` (the S3 subset with request signing, about 70 lines, no SDK) and the local stand-in server `scripts/addresses/serve.ts`. The signer passes Amazon's published test cases |
| **P3** Database | Migration file 5 and its rule tests: the address key in SQL, the unique key, the insert trigger, direct inserts revoked, `property_indexable`, `sitemap_properties`, `public_cities` |
| **L1** Licences | `DATA_LICENSES.md`: the terms of each of the 41 custom-terms datasets, each with the page they are on |
| **P2** Reader | `lib/listings/addresses/**`: the key rule in TypeScript, footer cache, exact lookup, prefix scan, manifests and ZIP reference, text parsing, `npm run addresses:bench`, the reader tests on real files |
| **P1** Build scripts | `scripts/addresses/**`: build, upload, refresh. Its output for the whole US equals the reference build: 2,260 address files (93,133,661 rows) and 983 JSON files compared, 0 differences |
| **E** Enrichment | Census tract statistics (`npm run addresses:acs`, 3,222 county files) and the FEMA flood zone, both as fact providers on the property page. All 85,382 tracts × 8 figures match an independent read of the Census files |
| **B1** Flows | `findOrCreateHome` and its callers (post, claim, publish), the bare page, the redirect to the stored spelling, the claim route for an address without a row, the robots rule, the verify runner's stand-in |
| **B2a** Cities | City and landing pages for any city with a home, sitemaps from `public_cities`, the data-sources page, home, footer and post-page copy |
| **B2b** Search | Address search on the search page, the two suggestion endpoints, the suggestion box, the post form that starts from the ZIP code |
| **B3** Addresses in no file | Claiming by typing an address (`/claim/new`), for a home whose address is in no address file, and the whole-address search finding homes that have a row when the files do not hold the address |
| **V1** Verify | A worker that wrote none of the code: the whole of `npm run verify` on the merged branch, a review of the diff against this plan (15 questions), and 17 probes against the running site. Result: the suite passed; one bug of low severity and seven notes (6.5) |
| **B4** No home left behind | `listings.discard_home` and its callers: a post, claim or publish that is refused after the home was created removes the home again (the bug V1 found) |
| **B5** Search by key | A whole-address search finds a home with a row under another spelling of its street, also in a state without address files; the unit tests V1 found missing; the checks' sitemap helper fails loudly when a sitemap cannot be read |

Changes from the plan's task list: **P0** and **L1** were added after approval (shared storage
code that P1 and P2 both need; the licence document of Q4). **B2** was split in two (cities and
sitemaps; search and the post form) so both halves could run at the same time on separate files.
The two enrichment phases share their files, so one worker built both. **B3** was added after I
reviewed the merged work: an address that is in no address file could be created by posting but
not by claiming, and item 1 of the brief says "posts or claims".

Order: P0, P3 and L1 together. Then P1, P2 and E. Then B1. Then B2a and B2b together. Then B3.
Then V1. Then B4 and B5 together, for what V1 found.

What I changed myself after reviewing the workers' results:

- **A typed address is looked up in every city its ZIP code can mean.** The address files often
  file a ZIP under another city than the Census reference does (591 of California's 1,475 ZIP
  codes). `lookupZip` now returns both lists, and a new end-to-end check
  (`post-typed-file-city`) posts at such an address; with the fix switched off the check fails.
- **A claim at an address with no ZIP code in the files** (11.7% of California's addresses) has
  its own check (`claim-no-zip`): the claim form asks for the ZIP and refuses one from another
  state.
- **The refresh never deletes the release that was live until that run**, because running sites
  read it until their copy of the pointer expires.
- **The database rule tests run one file at a time.** One test pages through a view while other
  files inserted rows, and failed in 3 of 8 parallel runs; serial, 8 of 8 pass.
- **The check suite builds on a clean data cache.** Next.js keeps database answers between
  builds for an hour, so a run could see rows of the database of an earlier run. The runner now
  deletes that cache before each build.
- **`robots.txt` keeps crawlers off `/api`**, where the two suggestion routes live.
- The city page no longer says "Every address in … has a page" for a city that is not in the
  address files.
- Four findings of the legacy-pattern scan (an array copied before sorting): one in the reader,
  three in the build scripts. After the change California was built again and compared with the
  reference build: 0 differences.
- **The build keeps only records with a known open licence tag** (after V1's note on the licence
  filter). The first rule left out the one tag `LicenseRef-Proprietary`; a dataset that a later
  release adds under a new tag would have entered the monthly build unseen. In this release all
  126,202,542 US records have one source and one of seven tags, so the output is the same:
  California built again and compared with the reference build, 0 differences. The whole country
  was not built again after this change.
- One assertion of the suggestion check read the City list before the form had updated it, and
  failed once on a busy machine. It now waits for the new ZIP's cities.

### 6.3 Budget

17 of the 20 worker spawns were used: three Explore workers and one benchmark before the plan
(three Haiku, one Sonnet), then P0, P3, L1, P2, P1, E, B1, B2a, B2b, B3, V1, B4 and B5 (all
Sonnet). No Opus. No task needed a second worker.

### 6.4 How it is verified

`npm run verify` has 12 steps. The new `addresses` step runs the reader tests on the real
California files. For the build, app and end-to-end steps the runner serves those files itself
through the local stand-in. If the files are missing, the step stops and prints the two commands
that build them.

| Your Done-when line | Check |
|---|---|
| Search finds sampled real addresses, reads one partition, meets the Plan's latency | Reader tests (`addresses` step): 200 addresses sampled from the local files at run time; one row group per file; request and byte counts. End to end: `suggest` and `search` (section 4.5). Timings: `npm run addresses:bench`, section 4.5 |
| Bare page: server-rendered, noindex, in no sitemap, no row | `bare-page`: a real San Diego County address fetched without JavaScript: address in the HTML, `noindex`, absent from every sitemap file, row count unchanged. `address-redirect`: a long spelling redirects to the stored one. `address-unknown`: an address in neither place is a 404 |
| Post or claim outside 95610: one row, indexable, in the sitemap | `post-anywhere`: post at a real address in another county: exactly one new row, the robots tag gone, the URL in the sitemap. `claim-anywhere`: one new row, still `noindex` and out of the sitemap while the claim is pending. `claim-anywhere-verified` (phase B): after verification the robots tag is gone and the URL is in the sitemap. `post-typed-file-city` and `claim-no-zip`: see 6.2 |
| Posting or claiming at an address missing from Overture creates it | `address-not-in-files`: posting at an invented house number on a real street, and at a Honolulu address; one row each with `source = 'user'`. `claim-not-in-files`: claiming a Honolulu address by typing it at `/claim/new`: one row with `source = 'user'`, a pending claim, the page `noindex` and in no sitemap, found by a whole-address search; an address of the files typed there becomes the `overture` home; an unknown ZIP code or a missing house number creates nothing |
| City pages for any city | `cities`: the city and landing pages of a city outside the featured list, and the sitemaps |
| A refused request leaves no row (found by V1) | `post-refused-no-home`: a member with 10 active listings posts at a new address: the 10-listing message, the number of homes unchanged, no home created by that member. Database tests of `discard_home` (what it deletes, what it keeps, who may call it) |
| Full-US build and upload | The build ran in Code (section 1.2). The upload waits for the bucket and the write token: section 1.4 |

The Phase 1 checks that assumed one market (for example "a ZIP outside the markets is refused")
were rewritten to the new behaviour, not deleted.

### 6.5 What the independent verification found

V1 ran the suite (12 of 12 steps passed), answered 15 review questions from the code and ran 17
probes against the running site. All probes of the Done-when lines passed: bare pages are 200,
`noindex` and in no sitemap, with the row count unchanged; another spelling redirects (308);
hostile URLs and inputs give 404 or 400, never 500; the suggestion routes answer 120 requests a
minute and then 429; with the address store stopped a bare page is a 500 that is not cached and the
routes answer 503; a signed-in user cannot insert, change or delete a home through the Data API.

| Finding | What was done |
|---|---|
| Bug, low: a post refused after the home was created left the home row behind | Fixed (B4) |
| The whole-address unit tests did not cover a file hit together with a row, or the store being down | Tests added (B5) |
| In a state without address files, search did not find a row under another spelling | Fixed (B5) |
| The checks' sitemap helper passed when a sitemap could not be read | Fixed (B5) |
| The licence filter knew only the one custom-terms tag | Changed to a list of open tags (6.2) |
| The request limit of the suggestion routes is per server process, and requests without a proxy header share one counter | Left as is; right behind one proxy, which is what `LISTINGS_TRUSTED_PROXY_HOPS` describes. A shared counter is needed once the site runs on several instances |
| A ZIP that crosses a state line places a typed address in the reference's state; one home typed under two ZIPs whose city lists differ can become two rows | Left as is; reasoned from the code, not reproduced |
| A page can stay indexable for up to an hour after its listing expires by date or its claim is revoked | Left as is: the hourly page cache. Closing or pausing a listing refreshes the page at once |

Not covered by any check: two requests creating the same home at the same moment over HTTP (the
unique key and the code path for it are tested separately), and the row lock of `discard_home`
under a concurrent insert.

## 7. R2 setup steps for you

1. In the Cloudflare dashboard open **R2 object storage** and activate it. Cloudflare takes you
   through a checkout to add the R2 subscription, and I expect it asks for a payment method.
   Within the free tier nothing is charged. I found no hard spending cap, only notifications, so
   set a billing notification if you want a warning.
2. Create a bucket named `isotara-addresses`. Location: **Western North America**. Storage
   class: Standard. Leave public access and the `r2.dev` address off.
3. On the R2 overview, next to **API Tokens**, choose **Manage**, then **Create Account API
   token**, twice:
   - `isotara-addresses-read`: permission **Object Read only**, limited to this bucket. Its
     Access Key ID and Secret Access Key go into the site's hosting settings as
     `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`, with `R2_ACCOUNT_ID` and
     `R2_BUCKET=isotara-addresses`.
   - `isotara-addresses-write`: permission **Object Read & Write**, limited to this bucket. Keep
     all three values Cloudflare shows (token value, Access Key ID, Secret Access Key). They are
     shown once.
4. Tell me the bucket exists and give me the account ID (it is an identifier, not a secret).
   When Code reaches the upload I open the secure form for the write token's value. Do not paste
   any of these values into the chat.
5. For the scheduled refresh (Q5), after you push: add the write token's Access Key ID and
   Secret Access Key as repository secrets `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`, and
   `R2_ACCOUNT_ID` as a repository variable.

One thing I could not test without a token: Cloudflare's pages disagree on whether a
bucket-limited token works with the upload interface this session can use. If it is refused, the
fallback is that you run `npm run addresses:upload` on your machine with the three values in
your environment. Nothing else changes.

## 8. Not in this plan

MLS/IDX data, scraped content, the verification layer, a map view, the legacy app, a new
Supabase project, paid services, search by street name alone, addresses outside the US, and the
coordinate lookup for hand-added homes (E0).

## 9. Risks

| Risk | Effect | What the plan does |
|---|---|---|
| Real R2 latency differs from the model | Lookups slower or faster than section 4.5 | `npm run addresses:bench` against your bucket; the row-group size is one build setting |
| A cold server pays for footers again | First lookup per county about 0.5 s; the very first lookup of a process about 1.0 s | Footers are cached in memory and are small (12 KB for the median county, 379 KB for Los Angeles County) |
| FEMA does not answer | No flood zone on that page view | Time limit, cached answers, the slot stays empty |
| Overture changes its schema | The monthly build fails | The refresh stops before the switch; the site keeps the old release |
| A source's licence terms | A source has to be dropped or may be added | Custom-terms datasets are out unless listed in `sources-allowed.json`; `src` is kept per row. The build keeps only records with one of six known open licence tags, so a dataset that a later release adds under a new tag stays out until someone looks at it (`ADDRESS_FILES.md` 5.1) |
| Wrong city for an address | The page sits under an unexpected city URL | A known limit of the source. Once a home has a row, its city no longer changes with later releases |
| The refresh does not fit a standard GitHub runner (about 14 GB of free disk and 7 GB of memory on a private repository; the build needs about 12 GB and 4.3 GB) | The scheduled run fails | The workflow frees disk first; the build runs one state at a time and takes `--memory` and `--threads`; if it still does not fit, the refresh runs by hand |
| Read operations exceed the free 10 million | $0.36 per further million | Hourly page cache, per-visitor limit on suggestions, a notification |

## 10. How the numbers were measured

### 10.1 Method

- Data: Overture release `2026-12-16.0`, read from its public bucket over HTTPS with DuckDB
  2.0.1, in this session's cloud container (4 CPUs, 15 GB of memory).
- Sizes in Explore (the "every source" figures): the scratch pipeline was run for every state.
  The all-US run used row groups of 20,000 rows and wrote 1,505,232,302 bytes; California was
  then written again with 5,000-row groups (157,669,783 bytes against 156,166,482, 1% more).
- Sizes in Code (sections 1.2 and 10.2): the bytes of the files that `npm run addresses:build --
  --states ALL` wrote, with the custom-terms datasets left out. I ran the committed script twice
  (once by the worker, once by me) and compared each output with an independent reference build
  row by row: 2,260 files, 93,133,661 rows, 983 lookup files, 0 differences.
- Latency: a local server with HTTP range support served the California files and delayed every
  response by 230 ms plus 0.25 ms per KB. That delay comes from repeated range reads against a public
  file hosted on R2 (64 KB: median 248 ms, slowest 369 ms; 512 KB: median 358 ms, slowest
  588 ms, on a reused connection). Where that bucket is, and what this container's outbound
  proxy adds, are unknown.
- The benchmark was written and run by a worker. I re-ran a sample of it and compared: 261 ms
  against 259 ms warm, 768 ms against 743 ms cold, 7 ms against 8 ms of processing.
- FEMA: 17 single lookups from this container. 9 answered, in 0.42 to 1.76 s; 8 were reset
  during the TLS handshake. I do not know whether a production host would see the same.
- Live Supabase project: metadata only (project list, table list, migration list). No row data
  was read and nothing was written.
- Not measured: latency against your own bucket, or through R2's S3 interface; the building
  match of phase E4; the build's run time on a GitHub runner; the upload to R2 (the upload
  script is tested against the local stand-in only).

### 10.2 Coverage by state

Sorted from thinnest to fullest. "Every source" is what Explore measured with the custom-terms
datasets included; "in the files" is the build of 18 December 2026, which leaves them out (Q4).
"Per 100 housing units" compares the street addresses in the files with the Census count of
housing units (2020–2024). It is a rough gauge only: an apartment building is one address and
many housing units, and shops and offices are addresses too, so a well-covered state lands
between about 70 and 115. Colorado, Massachusetts, Michigan, Mississippi, Nevada and Oregon are
empty because all of their records come from custom-terms datasets; Hawaii and New Hampshire have
no records in Overture at all. American Samoa, Guam, the Northern Mariana Islands and Puerto Rico
(not in the table) have none either.

| State | Street addresses, every source | Street addresses in the files | Housing units (Census) | In the files per 100 housing units | Parquet size |
|---|---|---|---|---|---|
| CO | 1,966,253 | 0 | 2,589,053 | 0 | 0.0 MB |
| HI | 0 | 0 | 567,896 | 0 | 0.0 MB |
| MA | 2,336,067 | 0 | 3,030,406 | 0 | 0.0 MB |
| MI | 852,554 | 0 | 4,622,236 | 0 | 0.0 MB |
| MS | 1,044,984 | 0 | 1,341,114 | 0 | 0.0 MB |
| NH | 0 | 0 | 648,472 | 0 | 0.0 MB |
| NV | 23,743 | 0 | 1,326,471 | 0 | 0.0 MB |
| OR | 1,608,662 | 0 | 1,857,992 | 0 | 0.0 MB |
| MN | 2,078,585 | 50,669 | 2,545,030 | 2 | 0.8 MB |
| SC | 184,101 | 184,101 | 2,443,039 | 8 | 2.8 MB |
| GA | 459,862 | 459,862 | 4,541,835 | 10 | 6.5 MB |
| PA | 1,066,674 | 1,066,647 | 5,806,452 | 18 | 14.8 MB |
| SD | 81,424 | 81,424 | 408,584 | 20 | 1.1 MB |
| LA | 464,873 | 464,873 | 2,108,902 | 22 | 6.7 MB |
| ID | 304,267 | 304,262 | 795,014 | 38 | 4.6 MB |
| DC | 142,734 | 142,733 | 361,014 | 40 | 1.9 MB |
| NY | 5,388,365 | 4,440,954 | 8,585,241 | 52 | 63.8 MB |
| MO | 1,483,643 | 1,483,637 | 2,825,287 | 53 | 21.7 MB |
| CA | 11,343,874 | 8,886,608 | 14,644,735 | 61 | 124.7 MB |
| KS | 917,524 | 917,520 | 1,293,635 | 71 | 13.0 MB |
| WY | 200,630 | 200,601 | 277,141 | 72 | 3.0 MB |
| CT | 1,146,052 | 1,146,052 | 1,541,822 | 74 | 16.3 MB |
| OK | 1,330,559 | 1,330,553 | 1,775,127 | 75 | 19.0 MB |
| WI | 2,134,814 | 2,134,814 | 2,778,572 | 77 | 30.7 MB |
| RI | 379,177 | 379,169 | 485,932 | 78 | 6.3 MB |
| NJ | 3,002,641 | 3,002,596 | 3,791,354 | 79 | 39.3 MB |
| WA | 2,699,970 | 2,699,961 | 3,306,620 | 82 | 37.9 MB |
| IL | 4,461,584 | 4,461,563 | 5,457,452 | 82 | 60.0 MB |
| AK | 268,566 | 268,563 | 328,491 | 82 | 4.1 MB |
| FL | 9,664,390 | 8,419,000 | 10,256,470 | 82 | 115.0 MB |
| MD | 2,177,068 | 2,177,060 | 2,560,784 | 85 | 28.2 MB |
| AZ | 2,805,872 | 2,805,861 | 3,192,839 | 88 | 38.3 MB |
| ME | 675,913 | 675,912 | 751,876 | 90 | 10.2 MB |
| TX | 11,328,666 | 11,328,565 | 12,128,515 | 93 | 160.0 MB |
| UT | 1,152,334 | 1,152,326 | 1,223,468 | 94 | 16.4 MB |
| ND | 355,941 | 355,941 | 377,281 | 94 | 5.0 MB |
| OH | 5,012,400 | 5,012,388 | 5,292,391 | 95 | 72.1 MB |
| NE | 824,205 | 824,199 | 863,444 | 95 | 11.4 MB |
| VA | 3,535,298 | 3,535,297 | 3,684,756 | 96 | 49.8 MB |
| VT | 332,318 | 332,318 | 339,042 | 98 | 5.1 MB |
| IA | 1,423,737 | 1,423,734 | 1,437,699 | 99 | 19.8 MB |
| IN | 2,976,720 | 2,976,716 | 2,976,568 | 100 | 43.7 MB |
| KY | 2,081,498 | 2,081,462 | 2,023,116 | 103 | 31.1 MB |
| MT | 560,334 | 560,313 | 528,419 | 106 | 8.6 MB |
| NC | 5,231,333 | 5,231,305 | 4,895,668 | 107 | 78.8 MB |
| TN | 3,373,345 | 3,373,269 | 3,143,670 | 107 | 49.7 MB |
| NM | 1,027,764 | 1,027,709 | 956,964 | 107 | 14.6 MB |
| DE | 501,172 | 501,172 | 464,203 | 108 | 7.1 MB |
| AR | 1,554,628 | 1,554,614 | 1,394,673 | 111 | 23.5 MB |
| WV | 971,531 | 971,521 | 861,325 | 113 | 15.3 MB |
| AL | 2,702,999 | 2,702,954 | 2,337,265 | 116 | 39.9 MB |
| VI | 2,863 | 2,863 | n/a | n/a | 0.0 MB |
| **US** | 107,644,511 | 93,133,661 | 143,775,355 | 65 | 1,322.8 MB |

### 10.3 Sources that carry custom terms or need credit

The custom-terms datasets below are **left out of the build** (Q4) until Ben approves them one by
one; `DATA_LICENSES.md` has each one's terms.

Custom terms (`LicenseRef-Proprietary` in Overture's source field), 18,192,135 records in 41
datasets: Massachusetts statewide 3,658,174; Colorado statewide 2,754,831; Los Angeles County
2,689,651; Minnesota statewide 2,221,337; Oregon statewide 1,942,375; City of New York 967,870;
Palm Beach County FL 800,382; Orange County FL 716,545; Oakland County MI 494,904; Mississippi
(two statewide sets and 24 counties) about 1,445,000; Kent, Muskegon and Allegan Counties MI
374,648; Santa Cruz County CA 114,059; Carson City NV 28,401.

Credit required (CC-BY-4.0), 1,829,758 records: Hillsborough County FL 753,570; DeKalb County GA
388,785; Manatee County FL 305,610; Ada County ID 275,176; Clarke County GA 77,965; Waupaca
County WI 28,652.

Everything else is public domain or a public-domain dedication: the National Address Database
85,538,791; California sources under state law 9,801,581; Florida sources under state law
9,699,705; CC0 667,659; PDDL 472,913.
