import 'server-only'

// The dependencies of findOrCreateHome for a request: the service-role client and the address reader.

import { addressKey, addressStoreConfigured, findAddress, lookupZip } from './addresses/index.ts'
import type { HomeDeps } from './homes.ts'
import { createServiceClient } from '../supabase/service.ts'

export function homeDeps(userId: string): HomeDeps {
  return {
    service: createServiceClient(),
    userId,
    addresses: { addressStoreConfigured, lookupZip, findAddress, addressKey },
  }
}
