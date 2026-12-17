-- Isotara Listings, migration 4 of 4: managed rentals.
-- Creates: table managed_rentals (the contract relation for auto-publishing; in Phase 1 a table,
-- later a view over Isotara's own tables with the same columns), the helper owns_managed_rental(),
-- and the policy that lets a user insert a listing with source = 'isotara' only for a rental they own.

create table listings.managed_rentals (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users (id) on delete cascade,
  source_ref text not null unique,
  property_name text,
  address_line text not null,
  unit_label text,
  city text not null,
  state text not null,
  zip text not null,
  monthly_rent_cents bigint not null check (monthly_rent_cents > 0),
  beds numeric(3, 1) check (beds >= 0),
  baths numeric(3, 1) check (baths >= 0),
  sqft integer check (sqft > 0),
  available_on date,
  updated_at timestamptz not null default now()
);

create index managed_rentals_owner_idx on listings.managed_rentals (owner_user_id);

create trigger managed_rentals_set_updated_at
  before update on listings.managed_rentals
  for each row execute function listings.set_updated_at();

create function listings.owns_managed_rental(p_source_ref text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from listings.managed_rentals r
    where r.source_ref = p_source_ref and r.owner_user_id = (select auth.uid())
  )
$$;

revoke execute on function listings.owns_managed_rental(text) from public;
grant execute on function listings.owns_managed_rental(text) to authenticated;

alter table listings.managed_rentals enable row level security;

grant select on listings.managed_rentals to authenticated;
grant all on listings.managed_rentals to service_role;

create policy managed_rentals_select_own on listings.managed_rentals
  for select to authenticated
  using (owner_user_id = (select auth.uid()));

-- Second permissive insert policy on listings (migration 2 holds the one for source = 'user').
-- The helper takes the new row's source_ref as an argument, so the name cannot be shadowed by the
-- managed_rentals column of the same name.
create policy listings_insert_isotara on listings.listings
  for insert to authenticated
  with check (
    posted_by = (select auth.uid())
    and source = 'isotara'
    and listings.property_in_active_market(property_id)
    and listings.owns_managed_rental(source_ref)
  );
