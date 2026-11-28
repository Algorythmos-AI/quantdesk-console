# quantdesk-console

The QuantDesk live desk: a Next.js dashboard behind Cloudflare Access. It reads only `quantdesk-api`, and it carries the owner's
kill 1/2/3, disarm and arm (with a one-time step-up code) to the api, which verifies the owner and writes the audit.

## Pages

| Page | Shows |
|---|---|
| `/` Today | Safety tiles (arming and expiry, root kill, per-engine kill, latches): three states, never colour alone, never "all clear" while a source is late, unknown or in dispute. Owner controls. |
| `/live` | Armed limits, budgets used and left, latches, positions with a "protected at broker" badge, working orders, reconcile state, service levels. Owner controls. |
| `/gap-hunter`, `/options` | The engine's now-state sentence and freshness badge, today's timeline, positions as an R ladder, the protection-record strip toward go-live. |
| `/trades` | Booked trades as an R curve with drawdown shading and R bars. Nothing under 2 trades, no symbol. |
| `/tca`, `/drift`, `/research` | The api's research reports. |
| `/operations` | Health and deployed version per app, the control audit log and its chain. |
| `/host` | Data entitlement, streams, rate budget and the other checks market-data and execution report. |
| `/engineering` | How the console gets its data, and this build's commit, core pin and contract digest. |

## How it works

- `src/lib/api.ts` is the one client: a GET signed over `GET /path?query` with core's headers, key from
  `/run/secrets/qd_console_key` (or `QD_SECRETS_DIR`), api at `QD_API_URL` (`http://api:8000` in compose). It never throws.
- `src/lib/reads.ts` checks each answer against the vendored contracts (`contracts/`, pinned by `CORE_SHA`, locked by
  `contracts.lock.json`) and the data-class denylist. Unreadable rows are skipped and counted.
- `/api/stream` relays the api's `/sse` with the console's key; `/api/control/*` forwards the Access token the browser already has.
- `/api/livez` is the container health check; it touches neither the api nor the key.

## Run and test

```
pnpm install
pnpm check            # contracts, doubles, lint, types, unit tests, build
pnpm exec playwright install chromium   # once
pnpm test:e2e         # the built server against a local mock api (test/mock-api), phone accessibility on every page
```

There is no fixture mode in the app. The seeded desk exists only under `test/`.
The mock api verifies signatures and refuses machine headers on control routes, as the real api does.

## Deploy

Image `ghcr.io/algorythmos-ai/quantdesk-console` (Dockerfile: standalone output, uid 10011, port 3000, `HEALTHCHECK` on `/api/livez`),
deployed by digest with `qd-deploy console <digest>`. It needs `QD_API_URL` and the secret file `qd_console_key` (register it in
`quantdesk-infra` `docs/secrets.md` and the compose file; the key id is `console`, scope per `scopes.json`).

## What it never does

It never places an order, never holds a broker key, never reads a database, never shows data from anywhere but the api, and never
shows "ok" for something it could not read.
