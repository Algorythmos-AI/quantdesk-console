# quantdesk-console

The QuantDesk live desk: a Next.js dashboard behind Cloudflare Access. It reads only `quantdesk-api`, and it carries the owner's
kill 1/2/3, kill clear (with a reason code and a one-time step-up code), disarm, arm (with a one-time step-up code) and a delivered position's close to the api, which verifies the owner and writes the audit.

## Pages

| Page | Shows |
|---|---|
| `/` Home, `/last-night` (`/morning` leads to Home) | Home adds the dollars of the closed trades of that session and its week (`src/lib/night-money.ts`): not known unless every one is priced and read. How the last session went, what needs the owner, and what comes next: one verdict, the first rule that applies deciding (`src/lib/morning.ts`). It only reads. It cannot say "Worked" while the api does not serve the end-of-day check of the books and the bot's finish: those rows read "Not visible here", and an ordinary night reads "Not known". |
| `/radar`, `/radar?day=YYYY-MM-DD` | The pre-market radar the owner's routine makes for each session: today's in New York, or the day in the address. Whether it is there and was made in time by the options clone's own hours (`src/lib/radar.ts`), its age, its summary, mood, names with the prices it gives, lists, names to avoid, events and its own scorecard. It only reads. An edition of another day is never shown in place of a missing one; a radar that could not be read is not known, and where the calendar does not hold a day the page says so and calls nothing good. A document's words are drawn as text only, and an address in one is never made a link (`src/lib/radar-doc.ts`). The api serves one edition by its date (`GET /edition/{day}?kind=radar`): it has no list of them and does not say when one arrived. |
| `/today` | Safety tiles (arming and expiry, root kill, per-engine kill, latches): three states, never colour alone, never "all clear" while a source is late, unknown or in dispute. Owner controls. |
| `/options` | The first live engine. Now (arming, kill, entries-off codes including execution's pauses and disarm codes, heartbeat), today's decisions (intents, entries, refusals in words, and the api's day count from `GET /decisions`), positions (protected at broker, stop, time in trade, risk to the stop, execution's mark, open P&L and R now), fills and TCA, an expiry-day banner when a held contract expires today, focus names and the edition, the protection record. |
| `/live` | The arming record's four dollar limits and the engine budgets, what US$500 means for one contract (`src/lib/capital.ts`), delivered shares by id from `GET /deliveries` with a Close button on each open one, budgets used and left, latches, positions with a "protected at broker" badge, working orders, the live account check, service levels. Owner controls. |
| `/risk` | The arming record's dollar limits and the room left (positions, gross exposure and the broker's position count from execution's snapshot), each engine's budget, latches and kill, and execution's fixed caps (`src/lib/exec-limits.ts`). |
| `/calendar` | Today's session (open, close, half day) and the next 14 days from the api's `GET /calendar` (market-data's calendar, relayed), market-data's calendar check, the expiry of each contract held, and the expiry-day and close times for full and half days. When the calendar cannot be read, no session day is guessed. |
| `/readiness` | The live-readiness checklist and phase status, each item with its owner and next action: the api's `GET /readiness` when it serves one; the committed `src/data/readiness.json` (which the owner updates by pull request) stands in only when the api answers its own `404 NO_READINESS`, never on a bare 404. The one source that is not the api. |
| `/gap-hunter` | Labelled next phase. While the api holds no kill file, snapshot or order event for it, a calm "not deployed in this phase" page; otherwise the full engine page (now-state, timeline, R ladder, protection record). |
| `/trades` | Booked trades as an R curve with drawdown shading and R bars. Nothing under 2 trades, no symbol. |
| `/tca`, `/drift`, `/research` | The api's research reports. |
| `/operations` | Health and deployed version per app, the control audit log and its chain. |
| `/host` | Data entitlement, streams, rate budget and the other checks market-data and execution report. |
| `/engineering` | How the console gets its data, and this build's commit, core pin and contract digest. |

## How it works

- `src/lib/api.ts` is the one client: a GET signed over `GET /path?query` with core's headers, key from
  `/run/secrets/qd_console_key` (or `QD_SECRETS_DIR`), api at `QD_API_URL` (`http://api:8000` in compose). It never throws.
- `src/lib/reads.ts` checks each answer against the vendored contracts (`contracts/`, pinned by `CORE_SHA`, locked by
  `contracts.lock.json`) and the data-class denylist; every `account_ref` must match core's `$defs/account_ref` pattern (no run
  of four digits, no account tail). Unreadable rows are skipped and counted.
- `/api/stream` relays the api's `/sse` with the console's key. The browser does not get the api's events as they are: each is
  checked against its contract, the denylist and the account label, and sent on cut down (`src/lib/stream-relay.ts`): a snapshot
  event as its type, its cursor, its time and the console's clock when it was relayed; an order event with the few fields the page draws a row from as well (no broker
  id, no account label, no raw text). One that does not fit is dropped and counted, and the browser is sent the console's own
  `gap` notice for it, with the dropped event's cursor when it had one, at most one a second and never leaving the last
  drop untold: the page then reads its engines again, and the header says "Live updates on, some events not shown" for a
  minute after the last one. Each comment of the api's stream is sent on as the console's own `beat` event, so the browser
  can tell a stream that is up from one that says nothing. The stream and `/api/live/<engine>` are given only to the console's
  own pages (`src/lib/same-origin.ts`; anything else gets 403, and that includes a browser that sends neither
  `Sec-Fetch-Site` nor an `Origin` or `Referer` of the console's own: refusing it is intended), and an api that takes the connection and does not begin its answer within five seconds is
  treated as one that is down. `/api/control/*` forwards the Access token the browser already has.
  When the api's stream cannot be opened, or the api opens it and ends it with its own `unavailable` event, the browser
  gets one frame written by the console (`OUTAGE_FRAME`: `retry` of 10 s and an `unavailable` event), nothing of the
  api's text, and no dropped event is counted; the browser connects again after those 10 s.
- `/api/livez` is the container health check; it touches neither the api nor the key.
- Ages count in the browser. The server draws each age from the api's own figure; the browser adds the seconds since it first
  saw that draw, on one shared one-second clock (`src/components/client/use-now.ts`), so a freshness badge turns late, the
  safety panel stops saying "all clear", an open P&L is dimmed as an "old mark" and the words drawn from a source are marked
  "late" when a limit passes, without waiting for the next redraw. The seconds are the larger of the wall clock's and the
  monotonic clock's, and every age is worked out again the moment a hidden tab is shown. The control state's age comes from its
  own `as_of`.
- Today, Live, Options, Risk and the engine page wait for no read (`src/components/pane.tsx`). The reads get a head start of
  150 ms, enough for a desk that is well, and then the frame goes out whatever has answered: the title, the owner controls and
  the safety card. Each data pane says "being read" until its own answer is in, and one that throws, on the server or in the
  browser, says it is unknown in its place (`src/components/client/pane-boundary.tsx`) and is drawn again with the next draw.
  The owner controls and the safety card are outside every pane and are handed what they show when it is read; a kill needs
  no read and is never behind one. The lists the controls offer carry the stamp of the draw they came from: when no draw has
  confirmed them for 30 s the bar says so, and a delivery cannot be closed from its row until they are current again.
- A page whose frame throws shows `src/app/error.tsx` with the owner controls, and is tried again with every timed draw until it
  can be drawn. A try waits while a control dialog is open or a control call is on its way, and the api's answer to a
  control call is held outside the bar (`src/components/client/control-outcome.ts`), so it stays on screen through every try
  and when the page is back. A close picked from a row of the delivery list is sent only while the list is current and still
  holds that delivery. If the root layout itself throws, `src/app/global-error.tsx` draws kill 1/2/3 on its own, with nothing
  from the layout.
- A kill waits for no other call (`src/lib/control-form.ts`, `controlKey`). It is sent while an arm, a disarm, a clear or a
  close is still on its way, and so is a kill of another level or on another scope; only the very same kill (same level, same
  scope) is not sent twice at once, and of the other calls one is out at a time. The dialog closes the moment a call is sent,
  so the kill buttons are never behind it. Each call has its own line in the result area, named ("Kill 3, every engine"),
  first as "Sending" and then with the api's answer; an answer never replaces the line of another call. The browser waits
  20 s for an answer (the console's route waits 15 s for the api); after that the line says "Outcome unknown" and points at
  the audit log, since the call may have taken effect. The last-resort screen follows the same rules for its kills.
- What the api answered is worded by what can be known from it (`describeOutcome`). Only a 4xx is "Refused. Nothing
  changed". An answer that carries `EFFECT_APPLIED` is "Took effect, not audited", whatever its status: the kill file was
  changed and the audit row was not written. Any other server error, and an error page from the edge (520 to 524), is
  "Outcome unknown": the effect may be there, and the line points at the armed and kill line and the audit log. This holds
  for kill, clear, arm, disarm and the close of a delivery, on the control bar and on the last-resort screen.
- A success status counts as the api's success only when the answer carries the api's `record`; a 2xx without one (a
  proxy's page, an empty body) is "Outcome unknown", and the browser follows no redirect on a control call. When the
  console's route waited its 15 s for the api, the answer is 504 `API_NO_ANSWER` and reads "No answer from the api";
  "could not be reached" is said only when the api was not reached. A kill's answer that did not say "done" stays on
  screen through later calls until that same kill is sent again, a later clear that covers it (the same scope, or every
  engine) is done, or the owner dismisses the line with the button beside it. A clear takes away only the lines of kills
  whose answers were in when the clear was sent. A kill still on its way then, or sent while the clear was out, keeps its
  line when that clear is done: which of the two the api took second is not known. A kill is sent with `keepalive`, so a reload or a
  closed tab does not cancel it, and the browser asks before leaving the page while any call is out.
- Known gap: a clear and a kill on the same scope can be out at the same time, and the api applies them in the order it
  gets them, with no check that the kill file is the one the clear was meant for. If the clear is taken second, the kill
  is off again and both answers say done. The console marks both lines ("A clear was in flight when this kill was sent
  … check the kill line") and draws the page again with each answer, so the top line shows what is so. Refusing the
  clear when the kill file changed is a change to the api's contract and is not in this console.
- A kill or a clear is sent to the scope its dialog shows. Both open on "Every engine" each time, whatever an earlier dialog
  was left on. If the engine picked leaves the engines list while the dialog is open, it is shown as "no longer listed",
  never as "Every engine", and nothing is sent for it; "Every engine" can always be picked. The last-resort screen's kills
  open on "Every engine" each time too. A close started from a row of
  the delivery list sends that row's id: the id field cannot be edited then.
- No account is picked for the owner. The arm and disarm dialogs open with none picked, also when only one is listed, and
  say so; nothing is sent until one is picked in that dialog, and the pick is not kept for the next one. Arming and clearing
  a kill each have their own step-up code field, emptied when the dialog closes.
- Every page has a line under the header that stays in view (`src/components/client/desk-banner.tsx`, `src/lib/desk-state.ts`):
  armed or not and on which account, any kill the control state holds and where, and the age of the read behind it. It
  speaks for the control state alone (latches and what each engine's snapshot reports stay on the safety card). It comes from the same
  control-state read the owner controls use, asked once per draw (`readControlState` is shared within a draw), so the pages
  with no switch of their own (Trades, Research, Engineering and the like) now make that one read per draw too. A read that
  failed, is still on its way, or is more than 30 s old is said as "not known", never as "not armed"; a kill that was read
  stays shown however old the read is, and is not taken off by a later read that failed. The line waits for nothing: it
  is on the page at once and takes each draw's answer when it comes, so a slow read holds back no page and no kill. The line shows state only: the kill buttons are on Today and Live, on a page that
  could not be drawn, and on the last-resort screen, not on every page.
- One draw at a time (`src/components/client/live-link.tsx`): the timed refresh waits while the draw before it, a navigation
  or a part of the page is still arriving, and runs as soon as that is done.
- Between two draws, an engine's order events of today, its fills and its positions are kept current in the browser by one
  store (`src/lib/live-store.ts` holds the rules, `src/components/client/live-store.tsx` the state). An order event is put in
  its place from the event itself; a change of the snapshot, a gap in the stream's cursor or a stream that came back is never
  guessed: the engine is read again through `/api/live/<engine>` (`src/lib/live-read.ts`), one read at a time and an engine
  at most once every 1.5 s. That read and a draw use the same rules (`src/lib/live-view.ts`): today's events, and the
  wider window when a held position was entered before today. Every full draw is put over what the store holds, each part
  placed by when its own read began. A burst of events is one update of the page. When the page that asked for a read
  goes away or gives up, the console gives up its reads of the api for it at once.
- What costs what: on a page with live rows a snapshot event is one read per shown engine, and the page is drawn again
  only when that read shows a change outside the positions (a latch, a budget, a working order, the codes, the
  engine's health status, a stale snapshot, or a snapshot where there was none: `restMark` in `src/lib/live-view.ts`; the
  arming record's end is not in the engine's snapshot row and follows the ten-second draw); otherwise the rest of the page follows the ten-second draw; an order event is put in place and the page is drawn once after the burst; on a page
  with no live rows every event draws the page once after the burst.
- When the stream says its first word, and each time it comes back, every shown engine is read once: what changed while
  nothing was listening is not waited for. Events numbered at or below the last one are taken as repeats; three in a row, or
  one far below, are taken as a stream that started over, which is followed from there with every engine read again.
- A read between two draws that fails takes nothing off the page: the rows stay, dimmed and marked "Late", and the read is
  tried again after 1 s, 2 s and 4 s, then left to the next draw. When what is held is itself a read that failed, there is nothing to keep: the newer answer
  takes its place, with no "Late" mark and no retry. A full draw whose own read failed is the server's answer
  and replaces the rows with why it failed, in words. When the stream has said nothing for 45 s the header says "Updates silent,
  retrying", the rows are marked late and the stream is opened again.
- An engine's order events are read 500 at a time, up to three pages for a draw; when older ones of today were not reached
  the page says so (`src/lib/reads.ts`).
- Every page carries a Content-Security-Policy made in `src/proxy.ts` with a nonce for that request (`src/lib/csp.ts`): the
  console's own origin only, scripts by nonce only. Answers under `/api` get a fixed policy from `next.config.ts` that loads nothing.

## Run and test

```
pnpm install
pnpm check            # contracts, doubles, lint, types, unit tests, build
pnpm exec playwright install chromium   # once
pnpm test:e2e         # the built server against a local mock api (test/mock-api), phone accessibility on every page
```

`pnpm test:e2e` runs the phone and the desktop tests at the same time, each against its own console and its own mock api
(`test/e2e/run-projects.mjs`); `pnpm test:e2e:one --project=phone` runs one of them alone. In CI the `test` job runs in
Playwright's own container image, pinned by digest at the version in `package.json`, so the browsers and their OS packages
are not fetched during the run.

There is no fixture mode in the app. The seeded desk exists only under `test/`.
The mock api verifies signatures and refuses machine headers on control routes, as the real api does.

## Deploy

Image `ghcr.io/algorythmos-ai/quantdesk-console` (Dockerfile: standalone output, uid 10011, port 3000, `HEALTHCHECK` on `/api/livez`),
deployed by digest with `qd-deploy console <digest>`. It needs `QD_API_URL` and the secret file `qd_console_key` (register it in
`quantdesk-infra` `docs/secrets.md` and the compose file; the key id is `console`, scope per `scopes.json`).

## Branches and releases

`integration` is the default branch: branch from `origin/integration`, open the PR into `integration`, let the `ci` checks `test` and
`image` pass, squash-merge. `main` is the release branch: it takes only a release PR from `integration`, merged by the owner with a merge
commit, never squashed. The first release PR (#8, 2026-12-06) was merged as `cb8a790`, and the host has run its image since 2026-12-06
(quantdesk-infra `docs/runbooks/p2-record.md`, step 3e). The host deploys by image digest, so `main` does not change what runs until
the owner runs `qd-deploy`; quantdesk-infra's `qd-deploy-notify` (weekdays 17:15 New York) pages when `main`'s image was built after
the one the host runs.

## What it never does

It never places an order, never holds a broker key, never reads a database, never shows data from anywhere but the api (the committed
readiness checklist and the capital constants excepted, and labelled so on the page), and never
shows "ok" for something it could not read.
