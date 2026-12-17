-- Isotara Listings, migration 3 of 4: owner claims.
-- Creates: tables owner_claims and property_owner_details; the helper functions and triggers that
-- derive the visibility of owner details from the claim status (a user never sets it); the foreign
-- key from listing_photos.claim_id; the photo policies for claim photos; and the rule that lets an
-- uploader edit the alt text and order of their own photos.

-- ---------------------------------------------------------------------------
-- owner_claims: "Are you the owner?"
-- ---------------------------------------------------------------------------

create table listings.owner_claims (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references listings.properties (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'verified', 'rejected', 'revoked')),
  method text not null default 'postcard' check (method in ('postcard', 'dev-auto', 'manual')),
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  constraint owner_claims_property_user_key unique (property_id, user_id)
);

-- One verified owner per home, enforced for every role including the service role.
create unique index owner_claims_one_verified_key on listings.owner_claims (property_id) where status = 'verified';
create index owner_claims_user_idx on listings.owner_claims (user_id);

-- Stamps verified_at when the verifier (service role) marks a claim verified without setting it.
create function listings.owner_claims_stamp_verified()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'verified' and new.verified_at is null then
    new.verified_at := pg_catalog.now();
  end if;
  return new;
end;
$$;

revoke execute on function listings.owner_claims_stamp_verified() from public;

create trigger owner_claims_stamp_verified
  before insert or update of status on listings.owner_claims
  for each row execute function listings.owner_claims_stamp_verified();

-- ---------------------------------------------------------------------------
-- property_owner_details: what a claimant adds
-- ---------------------------------------------------------------------------

-- True when the array has at most 20 items, none empty, none longer than 60 characters.
create function listings.valid_features(p_features text[])
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select p_features is not null
    and pg_catalog.cardinality(p_features) <= 20
    and not exists (
      select 1 from pg_catalog.unnest(p_features) as f
      where f is null or pg_catalog.char_length(pg_catalog.btrim(f)) = 0 or pg_catalog.char_length(f) > 60
    )
$$;

revoke execute on function listings.valid_features(text[]) from public;
grant execute on function listings.valid_features(text[]) to anon, authenticated, service_role;

create table listings.property_owner_details (
  claim_id uuid primary key references listings.owner_claims (id) on delete cascade,
  property_id uuid not null references listings.properties (id) on delete cascade,
  description text not null default '' check (char_length(description) <= 5000),
  beds numeric(3, 1) check (beds >= 0),
  baths numeric(3, 1) check (baths >= 0),
  sqft integer check (sqft > 0),
  features text[] not null default '{}' check (listings.valid_features(features)),
  visible boolean not null default false,
  updated_at timestamptz not null default now()
);

create index property_owner_details_property_idx on listings.property_owner_details (property_id);
create index property_owner_details_visible_idx on listings.property_owner_details (property_id) where visible;

create trigger property_owner_details_set_updated_at
  before update on listings.property_owner_details
  for each row execute function listings.set_updated_at();

-- On insert: property_id comes from the claim and visibility from the claim status. Neither is
-- ever taken from the caller. Security definer so it can read the claim whoever inserts.
create function listings.property_owner_details_derive()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  claim listings.owner_claims;
begin
  select * into claim from listings.owner_claims c where c.id = new.claim_id;
  if not found then
    raise exception 'Owner claim not found'
      using errcode = '23503';
  end if;
  new.property_id := claim.property_id;
  new.visible := (claim.status = 'verified');
  return new;
end;
$$;

revoke execute on function listings.property_owner_details_derive() from public;

create trigger property_owner_details_derive
  before insert on listings.property_owner_details
  for each row execute function listings.property_owner_details_derive();

-- When the claim status changes (the verifier updates only the status), the details appear or
-- disappear by themselves.
create function listings.owner_claims_sync_visibility()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update listings.property_owner_details d
    set visible = (new.status = 'verified')
    where d.claim_id = new.id and d.visible is distinct from (new.status = 'verified');
  return null;
end;
$$;

revoke execute on function listings.owner_claims_sync_visibility() from public;

create trigger owner_claims_sync_visibility
  after update of status on listings.owner_claims
  for each row execute function listings.owner_claims_sync_visibility();

-- ---------------------------------------------------------------------------
-- Helpers that look through row-level security
-- ---------------------------------------------------------------------------

create function listings.claim_is_own(p_claim_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from listings.owner_claims c
    where c.id = p_claim_id and c.user_id = (select auth.uid())
  )
$$;

create function listings.claim_details_visible(p_claim_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from listings.property_owner_details d
    where d.claim_id = p_claim_id and d.visible
  )
$$;

revoke execute on function listings.claim_is_own(uuid) from public;
revoke execute on function listings.claim_details_visible(uuid) from public;
grant execute on function listings.claim_is_own(uuid) to authenticated;
grant execute on function listings.claim_details_visible(uuid) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- owner_claims: grants and policies
-- ---------------------------------------------------------------------------

alter table listings.owner_claims enable row level security;

grant select on listings.owner_claims to authenticated;
grant insert (property_id, user_id, status, method, verified_at) on listings.owner_claims to authenticated;
grant all on listings.owner_claims to service_role;

create policy owner_claims_select_own on listings.owner_claims
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy owner_claims_insert_own_pending on listings.owner_claims
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and status = 'pending'
    and method = 'postcard'
    and verified_at is null
  );

-- ---------------------------------------------------------------------------
-- property_owner_details: grants and policies
-- ---------------------------------------------------------------------------

alter table listings.property_owner_details enable row level security;

grant select on listings.property_owner_details to anon, authenticated;
grant insert (claim_id, description, beds, baths, sqft, features) on listings.property_owner_details to authenticated;
grant update (description, beds, baths, sqft, features) on listings.property_owner_details to authenticated;
grant all on listings.property_owner_details to service_role;

create policy property_owner_details_select_visible on listings.property_owner_details
  for select to anon, authenticated
  using (visible);

create policy property_owner_details_select_own on listings.property_owner_details
  for select to authenticated
  using (listings.claim_is_own(claim_id));

-- visible and property_id are set by the derive trigger, whatever the caller sends.
create policy property_owner_details_insert_own on listings.property_owner_details
  for insert to authenticated
  with check (listings.claim_is_own(claim_id));

create policy property_owner_details_update_own on listings.property_owner_details
  for update to authenticated
  using (listings.claim_is_own(claim_id))
  with check (listings.claim_is_own(claim_id));

-- ---------------------------------------------------------------------------
-- listing_photos: the claim side
-- ---------------------------------------------------------------------------

alter table listings.listing_photos
  add constraint listing_photos_claim_id_fkey
  foreign key (claim_id) references listings.owner_claims (id) on delete cascade;

create policy listing_photos_select_visible_claim on listings.listing_photos
  for select to anon, authenticated
  using (claim_id is not null and listings.claim_details_visible(claim_id));

create policy listing_photos_insert_own_claim on listings.listing_photos
  for insert to authenticated
  with check (
    uploaded_by = (select auth.uid())
    and claim_id is not null
    and listings.claim_is_own(claim_id)
    and starts_with(storage_path, (select auth.uid())::text || '/')
  );

create policy listing_photos_delete_own_claim on listings.listing_photos
  for delete to authenticated
  using (
    uploaded_by = (select auth.uid())
    and claim_id is not null
    and listings.claim_is_own(claim_id)
  );

-- Alt text and order are the only photo columns a user may change, and only on photos they
-- uploaded to their own listing or claim. (Both parent helpers exist from here on, so this rule
-- lives in this migration.)
grant update (alt, sort) on listings.listing_photos to authenticated;

create policy listing_photos_update_own on listings.listing_photos
  for update to authenticated
  using (
    uploaded_by = (select auth.uid())
    and (
      (listing_id is not null and listings.listing_is_own(listing_id))
      or (claim_id is not null and listings.claim_is_own(claim_id))
    )
  )
  with check (
    uploaded_by = (select auth.uid())
    and (
      (listing_id is not null and listings.listing_is_own(listing_id))
      or (claim_id is not null and listings.claim_is_own(claim_id))
    )
  );
