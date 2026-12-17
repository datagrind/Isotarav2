// Shared types for Isotara Listings.
//
// Row types mirror the columns of the `listings` Postgres schema exactly (snake_case, as the
// Supabase client returns them). Timestamps and dates are ISO strings. Money is integer US cents.
// Types only: this file has no runtime code, so Node, the server and the browser can all import it.

// ---------------------------------------------------------------------------
// Enumerations (text columns with check constraints)
// ---------------------------------------------------------------------------

export type ListingKind = 'rent' | 'sale'
export type ListingStatus = 'active' | 'paused' | 'closed'
export type ListingSource = 'user' | 'isotara'
export type PropertyType =
  | 'single_family'
  | 'condo'
  | 'townhouse'
  | 'multi_family'
  | 'manufactured'
  | 'land'
  | 'other'
export type ClaimStatus = 'pending' | 'verified' | 'rejected' | 'revoked'
export type ClaimMethod = 'postcard' | 'dev-auto' | 'manual'
export type ImportStatus = 'running' | 'succeeded' | 'failed'

// ---------------------------------------------------------------------------
// Table rows
// ---------------------------------------------------------------------------

/** listings.markets — where the site is live. */
export type Market = {
  zip: string
  city: string
  city_slug: string
  /** Two-letter code, upper case: `CA`. */
  state: string
  county: string | null
  active: boolean
  created_at: string
}

/** listings.properties — one row per home. There is no owner-of-record field, by design. */
export type Property = {
  id: string
  zip: string
  /** Two-letter code, upper case: `CA`. URLs use it in lower case. */
  state: string
  city: string
  city_slug: string
  address_line: string
  unit: string | null
  address_slug: string
  county: string | null
  apn: string | null
  lat: number | null
  lng: number | null
  property_type: PropertyType
  beds: number | null
  baths: number | null
  sqft: number | null
  lot_sqft: number | null
  year_built: number | null
  /** Import adapter id, or `user` for a home created by a posting. */
  source: string
  source_ref: string | null
  source_updated_at: string | null
  /** True for fictional sample homes. Labelled on the page and kept out of the index. */
  is_sample: boolean
  created_by: string | null
  created_at: string
  updated_at: string
}

/** listings.property_sales — public sale history. */
export type PropertySale = {
  id: string
  property_id: string
  /** `YYYY-MM-DD` */
  sale_date: string
  price_cents: number | null
  doc_type: string | null
  source: string
  created_at: string
}

/** listings.import_runs — service role only. */
export type ImportRun = {
  id: string
  adapter: string
  zip: string
  status: ImportStatus
  counts: Record<string, number>
  error: string | null
  started_at: string
  finished_at: string | null
}

/** listings.listings — a rental or a home for sale. Public when active and not expired. */
export type Listing = {
  id: string
  /** 8 chars `[a-z0-9]`, generated in app code, used in `/l/{short_id}`. */
  short_id: string
  property_id: string
  kind: ListingKind
  status: ListingStatus
  /** Monthly rent or asking price. */
  price_cents: number
  /** Listing-level override; null means "use the property's value". */
  beds: number | null
  baths: number | null
  sqft: number | null
  unit_label: string | null
  title: string
  description: string
  /** `YYYY-MM-DD` */
  available_on: string | null
  posted_by: string
  source: ListingSource
  /** The Isotara rental id for auto-published listings. */
  source_ref: string | null
  published_at: string
  expires_at: string
  created_at: string
  updated_at: string
}

/** listings.listing_contacts — private. Never rendered into HTML or JSON-LD. */
export type ListingContact = {
  listing_id: string
  name: string
  email: string | null
  phone: string | null
}

/** listings.listing_photos — exactly one of listing_id / claim_id is set. */
export type ListingPhoto = {
  id: string
  listing_id: string | null
  claim_id: string | null
  /** Object path inside the `listing-photos` bucket: `{userId}/{uuid}.{ext}`. */
  storage_path: string
  width: number | null
  height: number | null
  alt: string
  sort: number
  uploaded_by: string
  created_at: string
}

/** listings.owner_claims — "Are you the owner?". */
export type OwnerClaim = {
  id: string
  property_id: string
  user_id: string
  status: ClaimStatus
  method: ClaimMethod
  verified_at: string | null
  created_at: string
}

/** listings.property_owner_details — what a claimant adds. Public only when `visible`. */
export type OwnerDetails = {
  claim_id: string
  property_id: string
  description: string
  beds: number | null
  baths: number | null
  sqft: number | null
  features: string[]
  /** True only once the claim is verified. Set by the service role, never by the user. */
  visible: boolean
  updated_at: string
}

/** listings.managed_rentals — contract relation for the Isotara auto-publish. */
export type ManagedRental = {
  id: string
  owner_user_id: string
  source_ref: string
  property_name: string | null
  address_line: string
  unit_label: string | null
  city: string
  state: string
  zip: string
  monthly_rent_cents: number
  beds: number | null
  baths: number | null
  sqft: number | null
  available_on: string | null
  updated_at: string
}

// ---------------------------------------------------------------------------
// View rows and composites
// ---------------------------------------------------------------------------

/**
 * Row of the view `listings.public_listings`: one public (active, unexpired) listing joined to
 * its home. `beds`, `baths` and `sqft` are the EFFECTIVE values (listing override, else the
 * property's). No contact details and no `posted_by`.
 */
export type PublicListing = {
  id: string
  short_id: string
  property_id: string
  kind: ListingKind
  price_cents: number
  beds: number | null
  baths: number | null
  sqft: number | null
  unit_label: string | null
  title: string
  description: string
  available_on: string | null
  source: ListingSource
  published_at: string
  expires_at: string
  updated_at: string
  // from the property
  state: string
  city: string
  city_slug: string
  zip: string
  address_line: string
  unit: string | null
  address_slug: string
  property_type: PropertyType
  year_built: number | null
  is_sample: boolean
  // from the photos
  /** storage_path of the first photo by `sort`, or null when the listing has none. */
  cover_path: string | null
  photo_count: number
}

export type PublicListingDetail = PublicListing & { photos: ListingPhoto[] }

/** Everything the canonical property page renders. */
export type PropertyPageData = {
  property: Property
  market: Market
  /** Newest first. */
  sales: PropertySale[]
  /** Public listings on this home, newest first. Usually zero or one. */
  listings: PublicListingDetail[]
  /** Present only when a verified owner's details are `visible`. */
  ownerDetails: (OwnerDetails & { photos: ListingPhoto[] }) | null
}

export type SearchFilters = {
  kind?: ListingKind
  /** Two-letter code, upper case. */
  state?: string
  citySlug?: string
  zip?: string
  minPriceCents?: number
  /** Inclusive: "under $2,000" includes a $2,000 listing. */
  maxPriceCents?: number
  /** Exact bedroom count; 0 = studio. Uses effective beds. */
  beds?: number
  /** At least this many bedrooms. */
  minBeds?: number
  minBaths?: number
  /** Free text matched against the address. */
  q?: string
}

export type PageRequest = {
  /** 1-based. */
  page?: number
  pageSize?: number
  sort?: 'newest' | 'price_asc' | 'price_desc'
}

export type Page<T> = {
  rows: T[]
  total: number
  /** 1-based. */
  page: number
  pageSize: number
}

// ---------------------------------------------------------------------------
// Landing pages (city × kind × bedrooms × price band)
// ---------------------------------------------------------------------------

export type BedBucketSlug = 'studio' | '1-bedroom' | '2-bedroom' | '3-bedroom' | '4-bedroom'

export type BedBucket = {
  slug: BedBucketSlug
  /** Bedroom count. 0 = studio. */
  beds: number
  /** True for the top bucket: `beds` or more. */
  orMore: boolean
  /** Sentence-case label for headings: "Studio", "2 bedroom", "4+ bedroom". */
  label: string
}

/** One landing page. `beds`/`maxPrice` null means "any". */
export type LandingCombo = {
  kind: ListingKind
  beds: BedBucket | null
  /** Whole dollars, inclusive upper bound; from PRICE_BANDS[kind]. */
  maxPrice: number | null
}

// ---------------------------------------------------------------------------
// Import adapters (public parcel data in)
// ---------------------------------------------------------------------------

/**
 * One home as an import adapter yields it. Deliberately has NO owner-of-record field:
 * adapters must drop owner names before producing this record.
 */
export type ParcelRecord = {
  /** The source's own stable id for the parcel. */
  sourceRef: string
  apn: string | null
  addressLine: string
  unit: string | null
  city: string
  /** Two-letter code. */
  state: string
  zip: string
  county: string | null
  propertyType: PropertyType
  beds: number | null
  baths: number | null
  sqft: number | null
  lotSqft: number | null
  yearBuilt: number | null
  lat: number | null
  lng: number | null
  sourceUpdatedAt: string | null
  sales: ParcelSale[]
}

export type ParcelSale = {
  /** `YYYY-MM-DD` */
  saleDate: string
  priceCents: number | null
  docType: string | null
}

// ---------------------------------------------------------------------------
// Extension-point value types (the interfaces live next to their implementations)
// ---------------------------------------------------------------------------

export type FactKey = 'rent_estimate' | 'price_estimate' | 'school_district' | 'flood_zone' | 'nearby_sales'

/** A computed public-data fact. Phase 1 never produces one: every slot is "planned". */
export type FactValue = {
  text: string
  detail?: string
  /** Human-readable data source, shown with the value. */
  source: string
  /** ISO date the value was computed or fetched. */
  asOf: string
}

/** A trust signal from the later Isotara verification layer. Phase 1 never produces one. */
export type TrustBadge = {
  id: string
  label: string
  description: string
}

// ---------------------------------------------------------------------------
// Forms and server actions
// ---------------------------------------------------------------------------

/** Field name → message. */
export type FieldErrors = Record<string, string>

/** The state every form server action returns (for `useActionState`). */
export type FormState = {
  ok: boolean
  /** A form-level message: an error summary, or a success note. */
  message?: string
  errors?: FieldErrors
  /** Submitted values, echoed back so the form keeps them after a failed submit. */
  values?: Record<string, string>
}
