import 'server-only'

// Service-role client, server only. Node scripts and tests import ./service-core.ts instead.
export { createServiceClient } from './service-core.ts'
export type { ListingsClient } from './service-core.ts'
