-- Isotara Listings, migration 1 of 4: core.
-- Creates (all in the new schema `listings`): the schema and its usage grants, the helper
-- functions slugify() and set_updated_at(), and the tables markets (with the 95610 reference row),
-- properties, property_sales and import_runs, with grants, row-level security and the trigger that
-- normalises user-created homes. Additive: nothing outside the `listings` schema is touched.

create schema if not exists listings;

grant usage on schema listings to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Functions
-- ---------------------------------------------------------------------------

-- The slug rule. The TypeScript side implements the identical rule.
create function listings.slugify(p_text text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  -- Accents are folded first (NFKD, then the combining marks U+0300 to U+036F are dropped), so
  -- 'Cañada' and 'Canada' give the same slug. Keep in step with slugify() in lib/listings/slug.ts.
  select pg_catalog.btrim(
    pg_catalog.regexp_replace(
      pg_catalog.lower(
        pg_catalog.regexp_replace(pg_catalog.normalize(p_text, 'NFKD'), '[\u0300-\u036f]', '', 'g')
      ),
      '[^a-z0-9]+', '-', 'g'
    ),
    '-'
  )
$$;

revoke execute on function listings.slugify(text) from public;
grant execute on function listings.slugify(text) to anon, authenticated, service_role;

-- Maintains updated_at. Used as a BEFORE UPDATE trigger on every table that has the column.
create function listings.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := pg_catalog.now();
  return new;
end;
$$;

revoke execute on function listings.set_updated_at() from public;

-- ---------------------------------------------------------------------------
-- markets: where the site is live
-- ---------------------------------------------------------------------------

create table listings.markets (
  zip text primary key check (zip ~ '^[0-9]{5}$'),
  city text not null,
  city_slug text not null check (city_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  state text not null check (state ~ '^[A-Z]{2}$'),
  county text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

insert into listings.markets (zip, city, city_slug, state, county, active)
values ('95610', 'Citrus Heights', 'citrus-heights', 'CA', 'Sacramento', true);

alter table listings.markets enable row level security;

grant select on listings.markets to anon, authenticated;
grant all on listings.markets to service_role;

create policy markets_select_all on listings.markets
  for select to anon, authenticated
  using (true);

-- ---------------------------------------------------------------------------
-- properties: one row per home
-- ---------------------------------------------------------------------------

create table listings.properties (
  id uuid primary key default gen_random_uuid(),
  zip text not null references listings.markets (zip),
  state text not null check (state ~ '^[A-Z]{2}$'),
  city text not null,
  city_slug text not null,
  address_line text not null check (char_length(address_line) between 1 and 200),
  unit text,
  address_slug text not null
    check (address_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
    check (address_slug not in ('rentals', 'homes-for-sale')),
  county text,
  apn text,
  lat double precision,
  lng double precision,
  property_type text not null default 'other'
    check (property_type in ('single_family', 'condo', 'townhouse', 'multi_family', 'manufactured', 'land', 'other')),
  beds numeric(3, 1) check (beds >= 0),
  baths numeric(3, 1) check (baths >= 0),
  sqft integer check (sqft > 0),
  lot_sqft integer check (lot_sqft > 0),
  year_built integer check (year_built between 1700 and 2100),
  source text not null,
  source_ref text,
  source_updated_at timestamptz,
  is_sample boolean not null default false,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint properties_address_unique unique (state, city_slug, address_slug)
);

create unique index properties_source_ref_key on listings.properties (source, source_ref) where source_ref is not null;
create index properties_zip_idx on listings.properties (zip);
create index properties_city_idx on listings.properties (state, city_slug);
create index properties_address_prefix_idx on listings.properties (lower(address_line) text_pattern_ops);
create index properties_created_by_idx on listings.properties (created_by) where created_by is not null;

create trigger properties_set_updated_at
  before update on listings.properties
  for each row execute function listings.set_updated_at();

-- A home created by a signed-in user (source = 'user') is normalised from the market row, so the
-- caller cannot choose its city, state, slug, sample flag or creator. Rows from any other source
-- (imports, run by the service role) pass through untouched.
create function listings.properties_normalize_user_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  market listings.markets;
  recent_count integer;
begin
  if new.source is distinct from 'user' then
    return new;
  end if;

  -- A posting may add its own address, but one account cannot flood the site with addresses.
  if current_user in ('anon', 'authenticated') then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('homes_cap:' || auth.uid()::text, 0));
    select pg_catalog.count(*) into recent_count
      from listings.properties p
      where p.created_by = auth.uid()
        and p.created_at > pg_catalog.now() - interval '1 day';
    if recent_count >= 20 then
      raise exception 'You can add at most 20 new addresses a day'
        using errcode = '23514';
    end if;
  end if;

  select * into market from listings.markets m where m.zip = new.zip;
  if not found or not market.active then
    raise exception 'ZIP % is not in an active market', coalesce(new.zip, '(none)')
      using errcode = '23514';
  end if;

  new.address_line := pg_catalog.btrim(new.address_line);
  new.unit := nullif(pg_catalog.btrim(new.unit), '');
  new.state := market.state;
  new.city := market.city;
  new.city_slug := market.city_slug;
  new.county := market.county;
  new.address_slug := listings.slugify(pg_catalog.concat_ws(' ', new.address_line, new.unit));
  new.is_sample := false;
  new.source_ref := null;
  new.created_by := auth.uid();
  return new;
end;
$$;

revoke execute on function listings.properties_normalize_user_insert() from public;

create trigger properties_normalize_user_insert
  before insert on listings.properties
  for each row execute function listings.properties_normalize_user_insert();

alter table listings.properties enable row level security;

grant select on listings.properties to anon, authenticated;
-- Users may supply only these columns. state, city, city_slug, county, address_slug, source_ref,
-- is_sample and created_by are accepted but overwritten by the trigger above.
grant insert (zip, state, city, city_slug, address_line, unit, address_slug, county, property_type,
              beds, baths, sqft, lot_sqft, year_built, source, source_ref, is_sample, created_by)
  on listings.properties to authenticated;
grant all on listings.properties to service_role;

create policy properties_select_all on listings.properties
  for select to anon, authenticated
  using (true);

create policy properties_insert_user on listings.properties
  for insert to authenticated
  with check (
    source = 'user'
    and created_by = (select auth.uid())
    and is_sample = false
  );

-- ---------------------------------------------------------------------------
-- property_sales: sale history
-- ---------------------------------------------------------------------------

create table listings.property_sales (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references listings.properties (id) on delete cascade,
  sale_date date not null,
  price_cents bigint check (price_cents > 0),
  doc_type text,
  source text not null,
  created_at timestamptz not null default now()
);

create index property_sales_property_idx on listings.property_sales (property_id, sale_date desc);

alter table listings.property_sales enable row level security;

grant select on listings.property_sales to anon, authenticated;
grant all on listings.property_sales to service_role;

create policy property_sales_select_all on listings.property_sales
  for select to anon, authenticated
  using (true);

-- ---------------------------------------------------------------------------
-- import_runs: import audit (service role only)
-- ---------------------------------------------------------------------------

create table listings.import_runs (
  id uuid primary key default gen_random_uuid(),
  adapter text not null,
  zip text not null,
  status text not null default 'running' check (status in ('running', 'succeeded', 'failed')),
  counts jsonb not null default '{}'::jsonb,
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

alter table listings.import_runs enable row level security;

grant all on listings.import_runs to service_role;
