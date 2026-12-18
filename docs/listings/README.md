# Isotara Listings: documents

The specs for the public listings site in `web/`. Setup and commands are in `web/README.md`.

| File | What it holds |
|---|---|
| `SPEC.md` | The subsystem spec: goal, decisions, architecture, security, verification, what is needed from the project owner, and where the build differs from the approved plan |
| `DATA_MODEL.md` | The `listings` schema: tables, triggers, views, grants and row-level security, and the five migration files |
| `ROUTE_MAP.md` | Every route, how it renders, its structured data, the sitemaps and the server actions |
| `PORT_MAP.md` | What was reused from the legacy app, what changed on the way, and what is new |
| `ADDRESSES.md` | Phase 2, approved 18 December 2026 and built: every US address from Overture as Parquet files on Cloudflare R2, lookup, bare pages, materialize on touch, enrichment phases, what is blocked on the project owner |
| `ADDRESS_FILES.md` | The contract for the address files: bucket layout, environment variables, storage interface, build rules, file formats, reader functions, ZIP reference |
| `DATA_LICENSES.md` | The published terms of the 41 address datasets that are left out of the address files until the project owner approves them one by one |

## TODO

- [ ] Convert `SPEC.md`, `DATA_MODEL.md`, `ROUTE_MAP.md`, `PORT_MAP.md`, `ADDRESSES.md`,
      `ADDRESS_FILES.md` and `DATA_LICENSES.md` to ASM (Agent Semantic
      Markup) once `docs/ASM_SPEC.html` lands in the repository. They are agent-facing specs and
      stay in Markdown until then. This README and `web/README.md` are short linear documents and
      stay in Markdown.
