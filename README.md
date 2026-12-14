# Isotara v2

A local development build for recording rental history and looking after homes. The owner workspace links leases, cash receipts, expenses, repairs and conversations. Tenants can inspect their own records, raise disputes and keep a copy covering the months they choose.

## Run

Use Node.js 24 and npm from the repository root. SQLite is built into Node. No hosted services, API keys, customer records or v1 checkout are needed.

```sh
npm ci
npm run dev
```

The server listens on port 3000. The first visit opens a browser-specific fictional demo. Select **Owner workspace → Tenant workspace** to see Maya’s side of the same lease. The account menu at the bottom of the sidebar offers sign-in and account creation.

## Explore the demo

- **Overview** — Switch on Evening lights to see the neighborhood at dusk. Use Pause or Play to control the animation. The browser remembers your choices. With reduced motion enabled, the scene starts paused.
- **Cash flow** — Hover over a month or focus it with Tab to preview income, expenses and net cash flow. Select the month to open its transaction list.
- **Workspace search** — Press **Ctrl K** or **⌘ K**, type a query and use the arrow keys to highlight a result. Press Enter to open it or Escape to close search.
- **Tenant view** — In Rent history, the payment timeline shows up to 12 recent months. Select a month to jump to its record. Open Rent passport to preview the animated foil seal. The seal is decorative. Use the signed JSON option to check file integrity.

## Record keeping

- **New owner** — Create an account without an invitation. Open Properties and add a property. A property can have maintenance requests and expenses without a tenant. Open it to add a unit, then open the unit to add its lease.
- **Invite a tenant** — In Tenants, open their lease and create an invitation. Deliver the code privately. The tenant registers with the code at the path `/#register`. Codes expire after seven days, work once and are replaced when reissued. Use separate browser profiles to test two people.
- **Rent** — Record only funds already received. Partial payments are supported. To correct a receipt, void it with a reason and record the replacement. Tenants see void reasons and dispute responses. Private payment notes stay with the owner.
- **Rent passport** — In the tenant workspace, choose Rent history, select Rent passport, set the dates and export CSV, a printable copy or signed JSON. Use Check a signed copy in Rent history to check JSON locally against this installation's public key. Use HTTPS or localhost with a browser supporting Ed25519 Web Crypto. The signature covers the selected data at export time. It cannot confirm actual payment, validate a person's identity, or reflect later corrections. Keep all copies private.
- **Accounting** — The rent roll counts monthly rent by lease month. Cash accounting groups receipts and expenses by transaction date, so an early payment can cause the totals to differ. Month in review creates a printable statement for one property or the full portfolio. Each property also has a private owner history export.

## Verify

```sh
npm run verify
```

This runs Node tests, TypeScript, the Vite build and five browser scenarios against the built server with a temporary database on an ephemeral loopback port. Set `CHROMIUM_PATH` if Chromium is installed somewhere other than `/usr/bin/chromium`. Run `npm run smoke` against a running server to exercise the demo only. Set `BASE_URL` for a different port. Use `npm run build` then `npm start` for the compiled client. The dev server hot-reloads client changes. Restart for server edits.

## Storage and limits

- `ISOTARA_DATA_DIR` defaults to the ignored `.data` directory. It contains SQLite data, session and account information and the installation signing key. Keep it private and outside public assets. `PORT` and `HOST` override server binding. Use a trusted local development environment.
- Money uses integer US cents. Dates use Pacific time. A unit supports one lease record. The first and last lease months count at full monthly rent. There is no proration, turnover, refund processing or automated collection. Expense records are append-only. Tenant access remains linked for record review.
- This is a fresh implementation inspired by the Isotara canon. No prior database was imported. This build does not offer live banking, screening, Grit scoring, contractor accounts, email delivery, identity proofing or independent verification.
- Use fictional data. Production release needs operational security and privacy review, account recovery, tenant access lifecycle controls, audited retention and backups, managed signing keys, and financial and legal review.
