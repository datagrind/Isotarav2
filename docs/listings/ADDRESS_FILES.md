# Isotara Listings — address files: formats and rules

This is the contract between the build script (`web/scripts/addresses/`), the reader
(`web/lib/listings/addresses/`) and the database. `ADDRESSES.md` says why; this file says exactly
what. When code and this file disagree, one of them is wrong: fix it and say so.

Words: an **address file** holds the street addresses of one county. A **release** is one Overture
data release, named by its date (`2026-12-16.0`). A **record** is one Overture address record; an
**address** is one row of an address file (one street address; its units are merged into a count).

## 1. Bucket layout

One bucket, `isotara-addresses`. Locally the same layout lives in a folder (default
`web/.data/addresses/bucket`, ignored by git) served by the stand-in server of section 3.

```
current.json
addresses/v={release}/index.json
addresses/v={release}/state={ST}/manifest.json
addresses/v={release}/state={ST}/county={FIPS5}/part-0.parquet
addresses/v={release}/zips/zip3={NNN}.json
acs/v={year}/state={ST}/county={FIPS5}.json            (enrichment E1)
```

`{ST}` is the two-letter postal code in capitals; `{FIPS5}` is the county's five-digit code.
`current.json` is the only object ever overwritten. Everything under a `v=` prefix is written once.

All JSON files are UTF-8, compact, with object keys sorted, and end with a newline.

## 2. Environment variables

| Name | Used by | Meaning |
|---|---|---|
| `R2_ENDPOINT` | site, scripts | Full base URL of the S3 interface. Set it for the local stand-in (`http://127.0.0.1:8791`). When unset it is `https://{R2_ACCOUNT_ID}.r2.cloudflarestorage.com` |
| `R2_ACCOUNT_ID` | site, scripts | Cloudflare account id; used only to form the endpoint |
| `R2_BUCKET` | site, scripts | Bucket name; default `isotara-addresses` |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | site (read token), scripts (write token) | When both are set, every request is signed (AWS Signature Version 4, region `auto`, service `s3`). When unset, requests are sent unsigned (local stand-in only) |

The address store is **off** when neither `R2_ENDPOINT` nor `R2_ACCOUNT_ID` is set. Requests use
path-style URLs: `{endpoint}/{bucket}/{key}`. No secret is ever written to a file in the repository.

## 3. Storage interface

The site and the scripts use this subset of the S3 interface, and the local stand-in implements
exactly this subset:

| Operation | Request | Answer |
|---|---|---|
| Read | `GET /{bucket}/{key}`, optional `Range: bytes=a-b` or `bytes=-n` | 200 with the object, or 206 with `Content-Range`; `ETag`, `Content-Length`. 404 with an XML body containing `<Code>NoSuchKey</Code>` |
| Size | `HEAD /{bucket}/{key}` | 200 with `Content-Length`, or 404 |
| Write | `PUT /{bucket}/{key}` with the bytes | 200 with `ETag` |
| Delete | `DELETE /{bucket}/{key}` | 204 (also when the key does not exist) |
| List | `GET /{bucket}?list-type=2&prefix=…[&delimiter=/][&continuation-token=…][&max-keys=…]` | 200 with a `ListBucketResult` XML: `Contents` (`Key`, `Size`), `CommonPrefixes` (`Prefix`), `IsTruncated`, `NextContinuationToken` |

The client is `web/lib/listings/addresses/s3.ts`; the stand-in is
`web/scripts/addresses/serve.ts` (`npm run addresses:serve`). The stand-in can add a response delay
(`--latency r2`: 230 ms plus 0.25 ms per KB, the model of `ADDRESSES.md` section 10.1) and can
check signatures when it is started with a key pair.

## 4. Raw extract (build work folder)

The build keeps its inputs in a work folder (default `web/.data/addresses/work`, ignored by git):

```
raw/v={release}/state={ST}/*.parquet     US rows of the Overture addresses theme, one folder per state
census/cb_2025_us_tract_500k/…           tract boundaries (shapefile)
census/tab20_zcta520_{place20,county20,cousub20}_natl.txt
```

Sources:

- Overture: the files listed under
  `https://overturemaps-us-west-2.s3.amazonaws.com/?list-type=2&prefix=release/{release}/theme=addresses/type=address/`,
  read over HTTPS (not `s3://`, which is refused without credentials). Releases are listed with
  `…/?list-type=2&prefix=release/&delimiter=/`.
- Tracts: `https://www2.census.gov/geo/tiger/GENZ2025/shp/cb_2025_us_tract_500k.zip`.
- ZIP areas: `https://www2.census.gov/geo/docs/maps-data/data/rel2020/zcta520/tab20_zcta520_{place20,county20,cousub20}_natl.txt`
  (pipe-delimited, UTF-8 with a byte-order mark).

The extract is every row with `country = 'US'`, with these columns, written with
`PARTITION_BY (state)`:

```sql
SELECT id, number, street, unit, postcode, postal_city,
       address_levels[1].value AS state, address_levels[2].value AS lvl2, address_levels[3].value AS lvl3,
       len(address_levels) AS nlev,
       ST_X(geometry) AS lon, ST_Y(geometry) AS lat,
       sources[1].dataset AS src_dataset, sources[1].license AS src_license,
       sources[1].provider AS src_provider, sources[1].resource AS src_resource,
       sources[1].version AS src_version, len(sources) AS nsrc
```

The extract keeps every source. Exclusion (5.1) happens in the build, so changing the allow-list
needs no new download. Release `2026-12-16.0` has 126,202,542 US rows.

## 5. Build rules

The build handles one state at a time. Nothing in a state depends on another state, except the
ZIP reference of section 8, which is written at the end from all built states.

### 5.1 Records that are left out

In this order, and counted in `index.json`:

1. `excluded_license`: the record's `src_license` is not one of the six open tags below, or the
   record has no licence tag, or it does not have exactly one source (`nsrc`); and its
   `src_dataset` is not listed in `web/scripts/addresses/sources-allowed.json` (a JSON array of
   dataset names, empty today). The open tags are `LicenseRef-Public-Domain-US`,
   `LicenseRef-Public-Domain-US-CA-Law`, `LicenseRef-Public-Domain-US-FL-Law`, `CC-BY-4.0`,
   `CC0-1.0` and `PDDL-1.0` (`OPEN_LICENSES` in `build-lib.ts`). In release `2026-12-16.0` every
   record has one source and one of seven tags, so this leaves out exactly the 41
   `LicenseRef-Proprietary` datasets. A tag that a later release introduces stays out, and is
   counted under its own name in `index.json`, until it is added to the list. Ben approves
   datasets one by one from `DATA_LICENSES.md`; approving one means adding its name to
   `sources-allowed.json`.
2. `no_number_or_street`: `number` or `street` is missing or empty after cleaning.
3. `no_county`: no county could be found (5.3).
4. `no_key`: the house number or the street has no letters or digits, or the city slug is empty.

### 5.2 Cleaning

- `clean(x)`: trim, then every run of white space becomes one space. Applied to `number`, `street`,
  `unit` and the city fields. An empty unit counts as no unit.
- `zip`: the first five digits when `postcode` matches `^[0-9]{5}(-[0-9]*)?$`, else the empty
  string.
- `titlecase(s)`: only when `s` equals its own upper case and contains two capital letters in a row.
  Lower-case it, split at spaces, then per word: `n s e w ne nw se sw us sr cr fm` become capitals;
  any other word gets a capital first letter, and a capital after each hyphen. Applied to the city
  name and to the street of the row that is kept (5.5). It is written as a DuckDB macro so both
  builds give the same result:

```sql
CREATE MACRO capword(w) AS array_to_string(list_transform(string_split(w, '-'), lambda p: upper(p[1]) || p[2:]), '-');
CREATE MACRO titlecase(s) AS CASE WHEN s = upper(s) AND regexp_matches(s, '[A-Z]{2}')
  THEN array_to_string(list_transform(string_split(lower(s), ' '),
         lambda w: CASE WHEN w IN ('n','s','e','w','ne','nw','se','sw','us','sr','cr','fm') THEN upper(w) ELSE capword(w) END), ' ')
  ELSE s END;
```

### 5.3 County and tract

- The tract of a record is the tract **of its own state** whose polygon contains the point
  (`ST_Contains`). When two tracts contain it, the smaller `GEOID` wins. The county is the first
  five digits of the tract `GEOID`; `tract6` is the last six.
- A record in no tract of its state (it lies offshore, or across the state line) takes the county
  that holds most located records of its ZIP in that state (ties: the smaller code). Its `tract6`
  is empty. With no ZIP, or a ZIP with no located record, it is dropped (`no_county`).

### 5.4 City

- The city of a record is the first usable one of `postal_city`, `lvl2`. Usable means: not empty
  after cleaning and containing no digit. It is then title-cased (5.2).
- A record with no usable city, or one whose slug is empty, takes the city slug that most records
  of its ZIP in the state have (ties: the smaller slug).
- Failing that, its city is the county's name (`Sacramento County`).
- The display name of a city slug is the spelling most records with that slug use (ties: the
  smaller string). A slug that exists only as a county name shows the county's name.

### 5.5 Key and merge

- `slugify` is `web/lib/listings/slug.ts`. `addressKey(slug)` splits the slug at hyphens, replaces
  each part that is a key of `web/lib/listings/addresses/word-pairs.json` by its value, and joins
  with hyphens. The build computes both **with the site's own functions**: it reads the distinct
  strings of a state out of DuckDB, runs them through `slugify` and `addressKey`, and joins the
  result back. `web/tests/fixtures/address-keys.json` holds 81 cases every implementation must
  pass (TypeScript, the Postgres function `listings.address_key`, and any other).
- A record's address key is `addressKey(slugify(number)) + '-' + addressKey(slugify(street))`,
  which equals `addressKey(slugify(number + ' ' + street))`.
- `k = {city-slug}/{address-key}`. One address per state and `k`. The kept row is the record with
  no unit when there is one, then the smallest `id`. Number, street, coordinates, county, tract and
  source come from that record. `zip` comes from it too, or, when it has none, the smallest ZIP in
  the group. `units` is the number of distinct units in the group (at most 32,767).

### 5.6 Address file

One file per county that has addresses, sorted by `k` (byte order; keys are ASCII), written with
DuckDB as Parquet version 1, zstd, **row groups of 6,144 rows** (`ROW_GROUP_SIZE 6144`; DuckDB
writes whole blocks of 2,048 rows, so 6,144 is the size a setting of 5,000 produces). Missing values are empty strings,
never null.

| Column | Type | Content |
|---|---|---|
| `k` | VARCHAR | `{city-slug}/{address-key}`; unique within the state |
| `number` | VARCHAR | House number as published: `7501`, `7501A`, `12-14` |
| `street` | VARCHAR | Street name for display |
| `zip` | VARCHAR | Five digits, or empty |
| `lat_e6`, `lon_e6` | INTEGER | Degrees times 1,000,000, rounded |
| `units` | SMALLINT | Distinct units at the address; 0 for none |
| `tract6` | VARCHAR | Tract within the county, or empty |
| `src` | VARCHAR | Overture source dataset: `National Address Database`, `us/ca/sacramento` |

## 6. JSON files

`current.json`:

```json
{"acs":null,"addresses":"2026-12-16.0","buildings":null,"places":null}
```

`addresses/v={release}/state={ST}/manifest.json`, written for every state in the build list, also
when it has no address:

```json
{"v":1,"state":"CA","release":"2026-12-16.0","addresses":8700000,
 "counties":{"06067":"Sacramento County"},
 "cities":{"citrus-heights":["Citrus Heights",[["06067",31234],["06061",2]]]},
 "zips":{"95610":[["citrus-heights","fair-oaks"],"06067"]}}
```

- `counties`: every county of the state in the tract file, code to full name.
- `cities`: slug to `[display name, [[county, addresses], …]]`, counties sorted by addresses
  descending, then code.
- `zips`: ZIP to `[[up to 4 city slugs, most addresses first, then slug], county with most
  addresses of that ZIP (ties: smaller code)]`.

`addresses/v={release}/zips/zip3={NNN}.json` (section 8): ZIP to
`[state, county code, county name, [[city slug, city name], …]]`, at most 6 cities, the first one
being the default city of the ZIP.

`addresses/v={release}/index.json`:

```json
{"v":1,"release":"2026-12-16.0","built_at":"2026-12-18T00:09:25Z","row_group_size":6144,"zips":33922,
 "states":{"CA":{"records":0,"excluded_license":0,"no_number_or_street":0,"no_county":0,"no_key":0,
                 "addresses":0,"with_units":0,"multi_county_groups":0,"cities":0,"zips":0,"files":0,"bytes":0}},
 "totals":{"…":"the same fields, summed"},
 "excluded":{"us/ca/los_angeles":["LicenseRef-Proprietary",2689651]},
 "sources":{"National Address Database":["LicenseRef-Public-Domain-US",123456]}}
```

`excluded` counts records left out by 5.1 rule 1, per dataset, with the reason: the licence tag,
or `no licence`, or `more than one source`. `sources` counts addresses per source dataset with its
licence tag. The data-sources page is built from `sources`.

## 7. Reader

`web/lib/listings/addresses/index.ts` exports (server only):

```ts
interface AddressHit {
  state: string; citySlug: string; city: string
  countyFips: string; county: string          // 'Sacramento County'
  key: string                                 // address key, without the city
  number: string; street: string
  addressLine: string                         // `${number} ${street}`
  addressSlug: string                         // slugify(addressLine): the URL slug of the bare page
  zip: string                                 // '' when unknown
  lat: number; lon: number                    // degrees
  units: number
  tractGeoid: string | null                   // 11 digits
  src: string
}
findAddress(state, citySlug, addressSlug): Promise<AddressHit | null>
suggestAddresses(place: { state: string; citySlug: string } | { zip: string }, text: string, limit?: number): Promise<AddressHit[]>
searchAddresses(q: string, limit?: number): Promise<{ place: { state: string; citySlug?: string; zip?: string } | null; hits: AddressHit[] }>
getCityInfo(state, citySlug): Promise<{ name: string; addresses: number; counties: { fips: string; name: string; addresses: number }[] } | null>
lookupZip(zip): Promise<{ zip: string; state: string; countyFips: string; county: string; cities: { slug: string; name: string }[] } | null>
addressKey(slug: string): string
addressStoreConfigured(): boolean
getAddressIndex(): Promise<{ release: string; builtAt: string; addresses: number; sources: { name: string; license: string; addresses: number }[] } | null>
getDataPointer(): Promise<{ addresses: string | null; acs: string | null } | null>
```

- State arguments are accepted in either case. A missing manifest means the state has no files.
- `lookupZip(...).cities`: the cities of the ZIP reference first, then the cities the state
  manifest lists for that ZIP (up to four) that the reference does not have. The address files
  often name a neighbourhood or a neighbouring city where the reference names the main one (591
  of California's 1,475 ZIP codes), so a caller that tries each city in turn finds the same
  addresses a ZIP search does.
- When the store is off, the lookups return `null` or an empty list. When it is on and cannot be
  reached, they throw `AddressStoreError`; the caller decides what the visitor sees.
- `current.json` is re-read every 10 minutes; while a re-read fails the last good value is used.
  Manifests, ZIP files and file footers are cached in memory for the life of the process, keyed by
  release.
- **Exact lookup**: `key = addressKey(addressSlug)`. The manifest gives the city's counties. Read,
  in parallel, the counties that hold at least 10% of the city's addresses (always at least the
  largest); read the remaining ones, in parallel, only when the address was not found. In a
  county file: the footer gives each row group's smallest and largest `k`; read the one row group
  whose range contains `{city-slug}/{key}`; binary-search it.
- **Suggestions**: the text must start with a house number. Split the rest into words. The scan
  prefix is `{city-slug}/{number key}-` followed by the key of every complete word, each followed
  by a hyphen; the last word is treated as unfinished and only filters: a row is kept when its key
  or its plain slug continues with what was typed. Rows come back in key order, at most `limit`
  (default 8). With a ZIP as the place: do this for each of the ZIP's cities and keep rows whose
  `zip` is that ZIP or empty.
- `getAddressIndex` reads the `index.json` of the current release (cached per release) for the
  data-sources page: the sources with their licence tag, most addresses first. `getDataPointer`
  returns what `current.json` names (the address release and the Census year).
- `searchAddresses` finds the place inside the text: a five-digit ZIP at the end; else a
  two-letter state at the end preceded by a city (after a comma, or the longest run of words that
  is a city slug of that state).

## 8. ZIP reference

Every US ZIP area of the 2020 Census files, plus every ZIP seen in the built address files.

1. When the built files have the ZIP: state = the state with most addresses for it (ties: the
   smaller code); county = the county with most of them in that state; cities = that state's city
   slugs for the ZIP that have at least `max(3, 2% of the ZIP's addresses)`, most addresses first
   (if none reaches that, the largest one), with their display names.
2. Otherwise: county = the Census county with the largest land overlap (then water overlap, then
   the smaller code); state from the county code.
3. Then Census places of the same state are appended, largest overlap (land plus water) first, at
   most the first four, each needing at least 1% of the ZIP area's land unless it is the largest.
   With no usable place: the county subdivision with the largest overlap. With none: the county's
   full name.
4. Census names are cleaned: a trailing ` (balance)` is removed; then one trailing descriptor
   (lower-case `city`, `town`, `village`, `borough`, `township`, `municipality`, …, or `CDP`,
   `CCD`, `UT`); then a name ending in a parenthesis becomes the text inside it
   (`San Buenaventura (Ventura)` → `Ventura`); then a short override table
   (`Urban Honolulu` → `Honolulu`, `Nashville-Davidson` → `Nashville`, `Boise City` → `Boise`, …).
   A name is unusable when it is empty, contains a digit, or starts with `Unorganized` or
   `County subdivisions not defined`. The exact lists are in the build script.
5. A city already present (same slug) is not added twice; six cities at most.

## 9. Known limits

- Two different places with the same city name, house number and street in one state share one
  URL; the file keeps one of them (`multi_county_groups` counts the groups that span counties).
- `O'Farrell` and `OFarrell` give different keys (`o-farrell`, `ofarrell`).
- A street named `North` and a street named `N` share a key.
- A ZIP that is not a Census ZIP area (some post-office-box ZIPs) and is in no address file is
  unknown to the ZIP reference.
- Census-only ZIPs in Connecticut carry the county that existed before 2022.
- Homes added by hand have no coordinates and no tract.

## TODO

Convert to ASM with the other specs once `docs/ASM_SPEC.html` is in the repository.
