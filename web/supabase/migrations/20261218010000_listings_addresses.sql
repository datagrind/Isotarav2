-- Isotara Listings, migration 5 of 5: every US address (Phase 2, database side).
-- Posting works anywhere in the US, so a ZIP no longer has to be in a market and `markets` becomes
-- a list of featured cities. Only the server creates homes (service role, after reading the address
-- from the address files), so signed-in users lose the right to insert into properties. Two homes
-- whose addresses differ only in spelling are the same home: the address key (the address slug with
-- common words shortened) makes that so. A page is indexable when the home has a public listing, a
-- verified owner claim, or data from a public-records import; the views are rebuilt on that rule.
-- A home created for a request that then fails (a refused post or claim) is removed again by
-- listings.discard_home, which only the service role can call. No table is dropped or rewritten,
-- except that the stored generated column address_key makes Postgres rewrite listings.properties
-- once (the table is small).

-- ---------------------------------------------------------------------------
-- 1. ZIP no longer points at a market
-- ---------------------------------------------------------------------------

alter table listings.properties drop constraint properties_zip_fkey;
alter table listings.properties
  add constraint properties_zip_format check (zip ~ '^[0-9]{5}$');

-- ---------------------------------------------------------------------------
-- 2. The address key
-- ---------------------------------------------------------------------------

-- The slug with common words shortened: the slug is split at hyphens, every part that is a source
-- word of the table below is replaced by its short form, and the parts are joined again. The pairs
-- are the same 89 as lib/listings/addresses/word-pairs.json (a database test keeps them equal).
create function listings.address_key(p_slug text)
returns text
language sql
immutable
parallel safe
strict
set search_path = ''
as $$
  select coalesce(
    pg_catalog.string_agg(coalesce(w.short_form, t.part), '-' order by t.ord),
    ''
  )
  from pg_catalog.unnest(pg_catalog.string_to_array(p_slug, '-')) with ordinality as t(part, ord)
  left join (
    values
      ('north', 'n'), ('south', 's'), ('east', 'e'), ('west', 'w'),
      ('northeast', 'ne'), ('northwest', 'nw'), ('southeast', 'se'), ('southwest', 'sw'),
      ('alley', 'aly'), ('avenue', 'ave'), ('av', 'ave'), ('bend', 'bnd'),
      ('bluff', 'blf'), ('boulevard', 'blvd'), ('branch', 'br'), ('bridge', 'brg'),
      ('bypass', 'byp'), ('canyon', 'cyn'), ('center', 'ctr'), ('centre', 'ctr'),
      ('circle', 'cir'), ('court', 'ct'), ('cove', 'cv'), ('creek', 'crk'),
      ('crescent', 'cres'), ('crossing', 'xing'), ('drive', 'dr'), ('estates', 'ests'),
      ('expressway', 'expy'), ('extension', 'ext'), ('freeway', 'fwy'), ('gardens', 'gdns'),
      ('glen', 'gln'), ('grove', 'grv'), ('harbor', 'hbr'), ('heights', 'hts'),
      ('highway', 'hwy'), ('hill', 'hl'), ('hills', 'hls'), ('hollow', 'holw'),
      ('island', 'is'), ('junction', 'jct'), ('lake', 'lk'), ('landing', 'lndg'),
      ('lane', 'ln'), ('meadow', 'mdw'), ('meadows', 'mdws'), ('mountain', 'mtn'),
      ('parkway', 'pkwy'), ('place', 'pl'), ('plaza', 'plz'), ('point', 'pt'),
      ('ridge', 'rdg'), ('road', 'rd'), ('route', 'rte'), ('square', 'sq'),
      ('station', 'sta'), ('street', 'st'), ('summit', 'smt'), ('terrace', 'ter'),
      ('trace', 'trce'), ('trail', 'trl'), ('turnpike', 'tpke'), ('valley', 'vly'),
      ('view', 'vw'), ('village', 'vlg'), ('vista', 'vis'), ('saint', 'st'),
      ('mount', 'mt'), ('fort', 'ft'), ('doctor', 'dr'), ('junior', 'jr'),
      ('first', '1st'), ('second', '2nd'), ('third', '3rd'), ('fourth', '4th'),
      ('fifth', '5th'), ('sixth', '6th'), ('seventh', '7th'), ('eighth', '8th'),
      ('ninth', '9th'), ('tenth', '10th'), ('apartment', 'apt'), ('suite', 'ste'),
      ('building', 'bldg'), ('floor', 'fl'), ('room', 'rm'), ('space', 'spc'),
      ('trailer', 'trlr')
  ) as w(source_word, short_form) on w.source_word = t.part
$$;

revoke execute on function listings.address_key(text) from public;
grant execute on function listings.address_key(text) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. New columns and the key constraint
-- ---------------------------------------------------------------------------

alter table listings.properties
  add column address_key text generated always as (listings.address_key(address_slug)) stored,
  add column county_fips text constraint properties_county_fips_format check (county_fips ~ '^[0-9]{5}$'),
  add column tract_geoid text constraint properties_tract_geoid_format check (tract_geoid ~ '^[0-9]{11}$');

alter table listings.properties
  add constraint properties_address_key_unique unique (state, city_slug, address_key);

-- ---------------------------------------------------------------------------
-- 4. The insert trigger: the server creates homes
-- ---------------------------------------------------------------------------

drop trigger properties_normalize_user_insert on listings.properties;
drop function listings.properties_normalize_user_insert();

-- Normalises a home created from a posting or a claim (source = 'user') or from the Overture
-- address files (source = 'overture'). Rows from any other source (imports) pass through untouched.
-- The server inserts with the service role on behalf of the signed-in user and names that user in
-- created_by; the daily cap therefore applies whatever the database role is. state, zip, lat, lng,
-- county_fips and tract_geoid are kept as given (the table checks validate them), and listings.markets
-- is not consulted: a home can be anywhere in the US.
create function listings.properties_normalize_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  recent_count integer;
begin
  if new.source is distinct from 'user' and new.source is distinct from 'overture' then
    return new;
  end if;

  if new.created_by is null then
    raise exception 'A home needs the account that added it'
      using errcode = '23514';
  end if;

  -- One account cannot flood the site with addresses.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('homes_cap:' || new.created_by::text, 0));
  select pg_catalog.count(*) into recent_count
    from listings.properties p
    where p.created_by = new.created_by
      and p.created_at > pg_catalog.now() - interval '1 day';
  if recent_count >= 20 then
    raise exception 'You can add at most 20 new addresses a day'
      using errcode = '23514';
  end if;

  new.address_line := pg_catalog.btrim(new.address_line);
  new.unit := nullif(pg_catalog.btrim(new.unit), '');
  new.city := pg_catalog.btrim(new.city);
  if new.city is null or new.city = '' then
    raise exception 'A home needs a city'
      using errcode = '23514';
  end if;
  new.county := nullif(pg_catalog.btrim(new.county), '');
  new.city_slug := listings.slugify(new.city);
  if new.city_slug = '' then
    raise exception 'A home needs a city'
      using errcode = '23514';
  end if;
  new.address_slug := listings.slugify(pg_catalog.concat_ws(' ', new.address_line, new.unit));
  new.is_sample := false;
  new.source_ref := null;
  return new;
end;
$$;

revoke execute on function listings.properties_normalize_insert() from public;

create trigger properties_normalize_insert
  before insert on listings.properties
  for each row execute function listings.properties_normalize_insert();

-- ---------------------------------------------------------------------------
-- 5. Signed-in users cannot insert homes
-- ---------------------------------------------------------------------------

drop policy properties_insert_user on listings.properties;
revoke insert on listings.properties from authenticated;
revoke insert (zip, state, city, city_slug, address_line, unit, address_slug, county, property_type,
               beds, baths, sqft, lot_sqft, year_built, source, source_ref, is_sample, created_by)
  on listings.properties from authenticated;

-- ---------------------------------------------------------------------------
-- 6. Listings need no market
-- ---------------------------------------------------------------------------

drop policy listings_insert_user on listings.listings;
create policy listings_insert_user on listings.listings
  for insert to authenticated
  with check (
    posted_by = (select auth.uid())
    and source = 'user'
    and source_ref is null
  );

drop policy listings_insert_isotara on listings.listings;
create policy listings_insert_isotara on listings.listings
  for insert to authenticated
  with check (
    posted_by = (select auth.uid())
    and source = 'isotara'
    and listings.owns_managed_rental(source_ref, property_id)
  );

drop function listings.property_in_active_market(uuid);

-- ---------------------------------------------------------------------------
-- 7. The indexing rule
-- ---------------------------------------------------------------------------

-- True when a home's page may be indexed by search engines: the home has a public listing, or a
-- verified owner claim, or data from a public-records import (any source but 'user' and 'overture').
-- A pending claim does not count. Security definer because visitors cannot read owner_claims; it
-- gives away one boolean, and a verified claim is public on the page anyway.
create function listings.property_indexable(p_property_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from listings.properties p
    where p.id = p_property_id
      and (
        p.source not in ('user', 'overture')
        or exists (
          select 1 from listings.listings l
          where l.property_id = p.id and l.status = 'active' and l.expires_at > pg_catalog.now()
        )
        or exists (
          select 1 from listings.owner_claims c
          where c.property_id = p.id and c.status = 'verified'
        )
      )
  )
$$;

revoke execute on function listings.property_indexable(uuid) from public;
grant execute on function listings.property_indexable(uuid) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8. Views
-- ---------------------------------------------------------------------------

drop view listings.sitemap_properties;

-- One row per indexable home, for sitemaps. Same columns as before.
create view listings.sitemap_properties
with (security_invoker = true)
as
select
  p.id,
  p.state,
  p.city_slug,
  p.address_slug,
  p.is_sample,
  exists (
    select 1 from listings.listings l
    where l.property_id = p.id and l.status = 'active' and l.expires_at > now()
  ) as has_listing,
  greatest(
    p.updated_at,
    (select max(l.updated_at) from listings.listings l
      where l.property_id = p.id and l.status = 'active' and l.expires_at > now())
  ) as lastmod
from listings.properties p
where listings.property_indexable(p.id);

grant select on listings.sitemap_properties to anon, authenticated, service_role;

-- One row per (state, city_slug) that has at least one home.
create view listings.public_cities
with (security_invoker = true)
as
with homes as (
  select
    p.state,
    p.city_slug,
    p.city,
    p.is_sample,
    p.updated_at,
    listings.property_indexable(p.id) as indexable,
    (select count(*) from listings.listings l
      where l.property_id = p.id and l.status = 'active' and l.expires_at > now()) as public_listings
  from listings.properties p
),
spellings as (
  select distinct on (h.state, h.city_slug)
    h.state, h.city_slug, h.city
  from homes h
  group by h.state, h.city_slug, h.city
  order by h.state, h.city_slug, count(*) desc, h.city asc
)
select
  s.state,
  s.city_slug,
  s.city,
  count(*)::integer as home_count,
  (count(*) filter (where h.indexable and not h.is_sample))::integer as indexable_count,
  (count(*) filter (where h.indexable and h.is_sample))::integer as sample_indexable_count,
  coalesce(sum(h.public_listings), 0)::integer as listing_count,
  max(h.updated_at) as lastmod
from spellings s
join homes h on h.state = s.state and h.city_slug = s.city_slug
group by s.state, s.city_slug, s.city;

grant select on listings.public_cities to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 9. Isotara listings compare addresses by key
-- ---------------------------------------------------------------------------

-- A home created from the address files can carry another spelling of the street (`Lane` against
-- `Ln`) and the file's ZIP, so the check that an Isotara listing sits on the rental's own home no
-- longer compares the exact slug and the ZIP. It now needs the same state, the same address key
-- (with or without the rental's unit label) and either the same ZIP or the same city.
create or replace function listings.owns_managed_rental(p_source_ref text, p_property_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from listings.managed_rentals r
    join listings.properties p on p.id = p_property_id
    where r.source_ref = p_source_ref
      and r.owner_user_id = (select auth.uid())
      and p.state = pg_catalog.upper(r.state)
      and p.address_key in (
        listings.address_key(listings.slugify(r.address_line)),
        listings.address_key(listings.slugify(pg_catalog.concat_ws(' ', r.address_line, r.unit_label)))
      )
      and (p.zip = r.zip or p.city_slug = listings.slugify(r.city))
  )
$$;

-- ---------------------------------------------------------------------------
-- 10. Discarding a home that a failed request created
-- ---------------------------------------------------------------------------

-- A home gets a row only when it is claimed, posted or enriched. When the server created a home for
-- a post, claim or publish and that request is then refused (10 active listings, a database check),
-- the server calls this function to remove the home again. It deletes only a home that the user
-- created, from the address files or by hand, less than 10 minutes ago, and that nothing references.
-- The home row is locked first: a concurrent insert of a listing or claim takes a key-share lock on
-- it for its foreign-key check, so that insert has either committed already (the checks below see it
-- and refuse) or it waits until this transaction ends. Without the lock the delete would cascade
-- into another person's listing. Not security definer: only the service role may call it.
create function listings.discard_home(p_property_id uuid, p_user_id uuid)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_id uuid;
begin
  select p.id
    into v_id
    from listings.properties p
    where p.id = p_property_id
      and p.created_by = p_user_id
      and p.source in ('user', 'overture')
      and p.created_at > pg_catalog.now() - interval '10 minutes'
    for update;
  if v_id is null then
    return false;
  end if;

  if exists (select 1 from listings.listings where property_id = v_id)
    or exists (select 1 from listings.owner_claims where property_id = v_id)
    or exists (select 1 from listings.property_owner_details where property_id = v_id)
    or exists (select 1 from listings.property_sales where property_id = v_id)
  then
    return false;
  end if;

  delete from listings.properties where id = v_id;
  return true;
end;
$$;

revoke execute on function listings.discard_home(uuid, uuid) from public, anon, authenticated;
grant execute on function listings.discard_home(uuid, uuid) to service_role;
