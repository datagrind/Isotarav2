-- Isotara Listings, migration 2 of 4: listings.
-- Creates: tables listings, listing_contacts, listing_photos; helper functions and triggers that
-- enforce the listing rules in the database (publish time, 60-day cap, 10 active per user, 12
-- photos each); the views public_listings and sitemap_properties; the `listing-photos` storage
-- bucket and its storage.objects policies. Photos that belong to an owner claim are completed in
-- migration 3; the managed-rental insert rule for source = 'isotara' in migration 4.

-- ---------------------------------------------------------------------------
-- listings
-- ---------------------------------------------------------------------------

create table listings.listings (
  id uuid primary key default gen_random_uuid(),
  short_id text not null unique check (short_id ~ '^[a-z0-9]{8}$'),
  property_id uuid not null references listings.properties (id) on delete cascade,
  kind text not null check (kind in ('rent', 'sale')),
  status text not null default 'active' check (status in ('active', 'paused', 'closed')),
  price_cents bigint not null check (price_cents between 1 and 99999999999),
  beds numeric(3, 1) check (beds >= 0),
  baths numeric(3, 1) check (baths >= 0),
  sqft integer check (sqft > 0),
  unit_label text check (char_length(unit_label) <= 60),
  title text not null check (char_length(title) between 1 and 120),
  description text not null check (char_length(description) between 1 and 5000),
  available_on date,
  posted_by uuid not null references auth.users (id) on delete cascade,
  source text not null default 'user' check (source in ('user', 'isotara')),
  source_ref text,
  published_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '60 days'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- A user listing has no source_ref; an auto-published one always has the Isotara rental id.
  constraint listings_source_ref_matches_source check (
    (source = 'user' and source_ref is null) or (source = 'isotara' and source_ref is not null)
  ),
  -- Auto-publishing covers managed rentals only, so an Isotara listing is always a rental.
  constraint listings_isotara_is_rental check (source <> 'isotara' or kind = 'rent')
);

create index listings_property_idx on listings.listings (property_id);
create index listings_posted_by_idx on listings.listings (posted_by);
create index listings_active_kind_price_idx on listings.listings (kind, price_cents) where status = 'active';
create index listings_active_published_idx on listings.listings (published_at desc) where status = 'active';
create unique index listings_source_ref_key on listings.listings (source, source_ref) where source_ref is not null;

create trigger c_listings_set_updated_at
  before update on listings.listings
  for each row execute function listings.set_updated_at();

-- Publish time and expiry for callers that are not the service role (anon or authenticated, that
-- is, anyone coming through the Data API with a user JWT). They cannot back-date a listing, and
-- cannot keep it live more than 60 days from now; renewing means setting expires_at to now + 60 days.
create function listings.listings_normalize()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('anon', 'authenticated') then
    if tg_op = 'INSERT' then
      new.published_at := pg_catalog.now();
    end if;
    new.expires_at := least(new.expires_at, pg_catalog.now() + interval '60 days');
  end if;
  return new;
end;
$$;

revoke execute on function listings.listings_normalize() from public;

create trigger a_listings_normalize
  before insert or update on listings.listings
  for each row execute function listings.listings_normalize();

-- At most 10 listings per user that are active and unexpired. The service role is exempt.
-- The advisory lock makes concurrent inserts by the same user queue up instead of racing past the cap.
create function listings.listings_cap_active()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  active_count integer;
begin
  if current_user in ('anon', 'authenticated')
     and new.status = 'active'
     and new.expires_at > pg_catalog.now() then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('listings_cap:' || new.posted_by::text, 0));
    select pg_catalog.count(*) into active_count
      from listings.listings l
      where l.posted_by = new.posted_by
        and l.status = 'active'
        and l.expires_at > pg_catalog.now()
        and l.id <> new.id;
    if active_count >= 10 then
      raise exception 'You can have at most 10 active listings'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

revoke execute on function listings.listings_cap_active() from public;

create trigger b_listings_cap_active
  before insert or update on listings.listings
  for each row execute function listings.listings_cap_active();

-- ---------------------------------------------------------------------------
-- Helpers that look through row-level security (security definer, fixed search_path)
-- ---------------------------------------------------------------------------

create function listings.property_in_active_market(p_property_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from listings.properties p
    join listings.markets m on m.zip = p.zip
    where p.id = p_property_id and m.active
  )
$$;

create function listings.listing_is_public(p_listing_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from listings.listings l
    where l.id = p_listing_id and l.status = 'active' and l.expires_at > pg_catalog.now()
  )
$$;

create function listings.listing_is_own(p_listing_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from listings.listings l
    where l.id = p_listing_id and l.posted_by = (select auth.uid())
  )
$$;

revoke execute on function listings.property_in_active_market(uuid) from public;
revoke execute on function listings.listing_is_public(uuid) from public;
revoke execute on function listings.listing_is_own(uuid) from public;
grant execute on function listings.property_in_active_market(uuid) to authenticated;
grant execute on function listings.listing_is_public(uuid) to anon, authenticated;
grant execute on function listings.listing_is_own(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- listings: grants and policies
-- ---------------------------------------------------------------------------

alter table listings.listings enable row level security;

-- Anonymous visitors read the public columns only: posted_by and source_ref stay private.
grant select (id, short_id, property_id, kind, status, price_cents, beds, baths, sqft, unit_label,
              title, description, available_on, source, published_at, expires_at, created_at, updated_at)
  on listings.listings to anon;
grant select on listings.listings to authenticated;
grant insert (id, short_id, property_id, kind, status, price_cents, beds, baths, sqft, unit_label,
              title, description, available_on, posted_by, source, source_ref, expires_at)
  on listings.listings to authenticated;
grant update (kind, price_cents, beds, baths, sqft, unit_label, title, description, available_on,
              status, expires_at)
  on listings.listings to authenticated;
grant delete on listings.listings to authenticated;
grant all on listings.listings to service_role;

create policy listings_select_public on listings.listings
  for select to anon
  using (status = 'active' and expires_at > now());

create policy listings_select_public_or_own on listings.listings
  for select to authenticated
  using (
    (status = 'active' and expires_at > now())
    or posted_by = (select auth.uid())
  );

-- User-posted listings. The auto-published (source = 'isotara') branch is added in migration 4.
create policy listings_insert_user on listings.listings
  for insert to authenticated
  with check (
    posted_by = (select auth.uid())
    and source = 'user'
    and source_ref is null
    and listings.property_in_active_market(property_id)
  );

create policy listings_update_own on listings.listings
  for update to authenticated
  using (posted_by = (select auth.uid()))
  with check (posted_by = (select auth.uid()));

create policy listings_delete_own on listings.listings
  for delete to authenticated
  using (posted_by = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- listing_contacts: private contact details
-- ---------------------------------------------------------------------------

create table listings.listing_contacts (
  listing_id uuid primary key references listings.listings (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 100),
  email text check (char_length(email) <= 254),
  phone text check (char_length(phone) <= 30),
  constraint listing_contacts_reachable check (
    nullif(btrim(email), '') is not null or nullif(btrim(phone), '') is not null
  )
);

alter table listings.listing_contacts enable row level security;

grant select on listings.listing_contacts to authenticated;
grant insert (listing_id, name, email, phone) on listings.listing_contacts to authenticated;
grant update (name, email, phone) on listings.listing_contacts to authenticated;
grant all on listings.listing_contacts to service_role;

create policy listing_contacts_select_own on listings.listing_contacts
  for select to authenticated
  using (listings.listing_is_own(listing_id));

create policy listing_contacts_insert_own on listings.listing_contacts
  for insert to authenticated
  with check (listings.listing_is_own(listing_id));

create policy listing_contacts_update_own on listings.listing_contacts
  for update to authenticated
  using (listings.listing_is_own(listing_id))
  with check (listings.listing_is_own(listing_id));

-- ---------------------------------------------------------------------------
-- listing_photos
-- ---------------------------------------------------------------------------

-- claim_id gets its foreign key to owner_claims in migration 3 (the table does not exist yet).
create table listings.listing_photos (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid references listings.listings (id) on delete cascade,
  claim_id uuid,
  storage_path text not null unique check (char_length(storage_path) between 1 and 300),
  width integer check (width > 0),
  height integer check (height > 0),
  alt text not null default '' check (char_length(alt) <= 200),
  sort integer not null default 0,
  uploaded_by uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint listing_photos_one_parent check ((listing_id is null) <> (claim_id is null))
);

create index listing_photos_listing_idx on listings.listing_photos (listing_id, sort, created_at) where listing_id is not null;
create index listing_photos_claim_idx on listings.listing_photos (claim_id, sort, created_at) where claim_id is not null;
create index listing_photos_uploaded_by_idx on listings.listing_photos (uploaded_by);

-- At most 12 photos per listing and per claim, for every caller. Security definer so the count sees
-- every row regardless of who inserts.
create function listings.listing_photos_cap()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  photo_count integer;
begin
  if new.listing_id is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('photos:' || new.listing_id::text, 0));
    select pg_catalog.count(*) into photo_count from listings.listing_photos p where p.listing_id = new.listing_id;
  else
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('photos:' || new.claim_id::text, 0));
    select pg_catalog.count(*) into photo_count from listings.listing_photos p where p.claim_id = new.claim_id;
  end if;
  if photo_count >= 12 then
    raise exception 'At most 12 photos are allowed'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke execute on function listings.listing_photos_cap() from public;

create trigger listing_photos_cap
  before insert on listings.listing_photos
  for each row execute function listings.listing_photos_cap();

alter table listings.listing_photos enable row level security;

grant select on listings.listing_photos to anon, authenticated;
grant insert (listing_id, claim_id, storage_path, width, height, alt, sort, uploaded_by)
  on listings.listing_photos to authenticated;
grant delete on listings.listing_photos to authenticated;
grant all on listings.listing_photos to service_role;

create policy listing_photos_select_public_listing on listings.listing_photos
  for select to anon, authenticated
  using (listing_id is not null and listings.listing_is_public(listing_id));

create policy listing_photos_select_own on listings.listing_photos
  for select to authenticated
  using (uploaded_by = (select auth.uid()));

create policy listing_photos_insert_own_listing on listings.listing_photos
  for insert to authenticated
  with check (
    uploaded_by = (select auth.uid())
    and listing_id is not null
    and listings.listing_is_own(listing_id)
    and starts_with(storage_path, (select auth.uid())::text || '/')
  );

create policy listing_photos_delete_own_listing on listings.listing_photos
  for delete to authenticated
  using (
    uploaded_by = (select auth.uid())
    and listing_id is not null
    and listings.listing_is_own(listing_id)
  );

-- ---------------------------------------------------------------------------
-- Views (security invoker: row-level security applies as the caller)
-- ---------------------------------------------------------------------------

-- One row per public (active, unexpired) listing, joined to its home. Columns match the
-- PublicListing type. beds, baths and sqft are the effective values. No posted_by, source_ref or
-- contact data.
create view listings.public_listings
with (security_invoker = true)
as
select
  l.id,
  l.short_id,
  l.property_id,
  l.kind,
  l.price_cents,
  coalesce(l.beds, p.beds) as beds,
  coalesce(l.baths, p.baths) as baths,
  coalesce(l.sqft, p.sqft) as sqft,
  l.unit_label,
  l.title,
  l.description,
  l.available_on,
  l.source,
  l.published_at,
  l.expires_at,
  l.updated_at,
  p.state,
  p.city,
  p.city_slug,
  p.zip,
  p.address_line,
  p.unit,
  p.address_slug,
  p.property_type,
  p.year_built,
  p.is_sample,
  ph.cover_path,
  coalesce(ph.photo_count, 0)::integer as photo_count
from listings.listings l
join listings.properties p on p.id = l.property_id
left join lateral (
  select
    (array_agg(lp.storage_path order by lp.sort, lp.created_at, lp.id))[1] as cover_path,
    count(*) as photo_count
  from listings.listing_photos lp
  where lp.listing_id = l.id
) ph on true
where l.status = 'active' and l.expires_at > now();

-- One row per home, for sitemaps. A home a user added while posting is listed only while it
-- carries a public listing: on its own it has no public-record facts, only a typed address.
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
where p.source <> 'user'
   or exists (
     select 1 from listings.listings l
     where l.property_id = p.id and l.status = 'active' and l.expires_at > now()
   );

grant select on listings.public_listings to anon, authenticated, service_role;
grant select on listings.sitemap_properties to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Storage: bucket for listing and owner photos
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('listing-photos', 'listing-photos', true, 8388608, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

-- Public read needs no policy (the bucket is public). A signed-in user writes only under a folder
-- named with their own user id.
create policy listings_photos_insert_own_folder on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'listing-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy listings_photos_select_own_folder on storage.objects
  for select to authenticated
  using (
    bucket_id = 'listing-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy listings_photos_delete_own_folder on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'listing-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
