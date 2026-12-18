// The checks, in the order they run. `phase` says which server environment each needs.
import ssr from './ssr.mjs'
import jsonld from './jsonld.mjs'
import sitemaps from './sitemaps.mjs'
import search from './search.mjs'
import claim from './claim.mjs'
import post, { postRefusedNoHome } from './post.mjs'
import publish from './publish.mjs'
import hardening from './hardening.mjs'
import layout from './layout.mjs'
import sitemapsIndexed from './sitemaps-indexed.mjs'
import claimAutoVerify from './claim-auto-verify.mjs'
import { addressChecks } from './addresses.mjs'
import cities from './cities.mjs'
import suggest from './suggest.mjs'

export const checks = [ssr, jsonld, sitemaps, search, claim, post, postRefusedNoHome, publish, hardening, layout, sitemapsIndexed, claimAutoVerify, ...addressChecks, cities, suggest]
