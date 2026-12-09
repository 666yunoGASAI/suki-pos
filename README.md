# Suki POS 🏪

[![CI](https://github.com/666yunoGASAI/suki-pos/actions/workflows/ci.yml/badge.svg)](https://github.com/666yunoGASAI/suki-pos/actions/workflows/ci.yml)

**A point of sale for a sari-sari store that keeps selling when the internet drops, and a test suite that cuts the network on purpose to prove no sale is ever lost or counted twice.**

> **Try it:** _add your Vercel link here_ · Sell something, turn on airplane mode, keep selling, turn it off, then open **Head office**.

![Selling at the counter](docs/sell.png)

---

## The idea

A sari-sari store runs on prepaid data and patchy signal. If the POS stops working when the signal drops, the tindera goes back to pen and paper. If it re-sends a sale after a timeout and the server counts it twice, the books stop matching the cash drawer.

Suki POS is **offline-first**: every sale is saved on the phone first, then sent to "head office" whenever the network allows. The QA question this project answers is the hard one: **what happens when the network fails in the middle of all that?**

| | |
|---|---|
| 🏷️ **Selling** | Price-tag counter, cash with change and quick-amount buttons, stock that can't go below zero |
| 🍬 **Tingi** | Sell one sachet or the whole strip; stock is counted in pieces ("2 packs + 3 pcs left") |
| 📒 **Listahan** | Put a sale on a suki's tab, with a credit limit; record partial or full payments; a notebook-style ledger with running balances |
| 📊 **Ulat** | Today's sales (in Philippine time), cash vs listahan, payments collected, cash expected in the drawer, best sellers |
| 📶 **Works offline** | Installable app (service worker); sales wait on the phone and are sent automatically when it's back online |
| 🏢 **Head office** | Shows what the server received next to what the phone recorded. After any amount of chaos, they match |

![Selling offline: saved on the phone, waiting to send](docs/offline.png)

![The listahan notebook](docs/listahan.png)

## How it stays correct

1. **Every action is an event** (a sale, a payment, a new suki) with its own id, made on the phone.
2. **Saved first, sent later.** The event goes into IndexedDB before anything else happens. The screen is built by replaying events, so it never depends on the network.
3. **An outbox sends what's waiting**, in batches, oldest first, and keeps trying: about 1 s, 2 s, 4 s … up to 30 s, with jitter. It only marks the events the server confirms.
4. **The server keeps each event id once.** If a reply is lost and the phone sends the same sale again, the server confirms it without storing a second copy. That one rule is what makes retrying safe.
5. **Order comes from the phone, not the clock.** Each record gets the next number in a device sequence, so two taps in the same millisecond, or a phone clock set backwards, can't reorder the listahan.
6. **One tab sends at a time** (Web Locks), and tabs tell each other about new sales (BroadcastChannel).

![Head office matches the phone exactly](docs/head-office.png)

## The chaos tests

Every one of these ends with the same check: **head office holds exactly what the phone recorded.**

| Scenario | How the test causes it | What it proves |
|---|---|---|
| Selling offline | `context.setOffline(true)` mid-shift | Sales save instantly, show "Not sent yet", and arrive once when back online |
| A reply lost on the way back | `route.fetch()` lets the server store the sale, then `route.abort()` drops the reply | The phone retries; the server still has **one** copy |
| Server errors | `route.fulfill({ status: 500 })` | The status explains it ("Server answered 500 · retrying in 3 s"), offers **Retry now**, and gets through |
| A crawling network | Every request delayed 2.5 s | Three sales go through the counter while the first request is still in flight |
| Closing the app mid-send | The request never finishes, then the tab is closed | A new tab finds the sale still waiting and sends it |
| Two tabs offline at once | Two pages, one device | Both sales show in both tabs, and each is sent exactly once |
| A flaky network | Seeded random mix of dropped requests, dropped replies and 503s | Six sales, eight faults, still exactly six on the server |
| No internet at all | Reload while offline | The service worker opens the app from cache; it keeps selling |
| A double tap on "Complete sale" | `dblclick()` | One sale, not two |

The same guarantees are checked without a browser too. A property-based test (fast-check) feeds the outbox **150 random fault scripts** and requires every event to reach the server exactly once, every time.

## Test strategy

| Layer | Tool | Count | What it proves |
|---|---|---|---|
| Unit | Vitest | 70 | Every rule: centavo money, tingi stock, change, credit limits at exactly the limit, the daily report, the outbox's backoff and batching, server validation |
| Property-based | fast-check | 2 properties | Replaying events in any order with any duplicates gives the same store; any mix of network faults ends with each event on the server exactly once |
| End-to-end | Playwright + page objects | 24 scenarios × 4 browsers | Real cashier flows and the chaos table above, on Chromium, Firefox, WebKit and mobile Chrome |
| Accessibility | axe-core + keyboard tests | 3 | WCAG 2.1 A/AA on every screen, the payment sheet and the offline state; a keyboard-only sale |
| Time | `page.clock`, `timezoneId`, `TZ` | 3 | "Today" is the Philippine day even on a phone set to Los Angeles; order survives frozen clocks |
| **Mutation testing** | Stryker | 761 mutants | **97.11%** caught: the tests notice when the logic changes, not just that it runs |

## What the testing actually found

1. **Two tabs, one stuck status.** A tab that lost the race for the sync lock never refreshed its status, so it said "Offline" long after the other tab had sent everything. The two-tab chaos test caught it; a tab without the lock now refreshes its status anyway.
2. **A ledger that ran backwards.** Taking screenshots with a frozen clock gave every record the same timestamp, and Aling Rosa's notebook showed her payment *before* the utang it paid (balance −₱30). Ordering by timestamp was the bug; ordering by a device sequence number fixed it, and a test now freezes the clock on purpose.
3. **"Wait for the sync" didn't wait.** The first property-test run found that asking the outbox to run while it was already running returned at once instead of waiting for it to finish.
4. **Pack buttons that voice control couldn't click.** axe flagged WCAG 2.5.3: the visible "+ strip of 10 · ₱95.00" wasn't part of the button's spoken name, so saying what's on screen wouldn't work.
5. **Focus landing on a disabled button.** After a sale, focus went back to Pay, which is disabled once the order is empty. It now returns to the shelf.
6. **Mutation testing found 25+ untested paths**, from 81.9% to 97.1%: the server never tested past its store limit, the stock check never tested at exactly the last piece, and the browser transport had no tests at all.

## Run it locally

Requires **Node.js 20+**.

```bash
npm install
npx playwright install

npm run dev              # http://localhost:5173 (the demo head-office API runs inside the dev server)
npm run test:unit        # unit + property tests
npm run test:e2e         # E2E on all 4 browsers, including the chaos tests
npm run test:e2e:ui      # watch them run: the network really does go down
npm run mutation         # Stryker; report in reports/mutation/index.html
```

Try the offline mode by hand: open the app, then in DevTools → Network choose **Offline**, sell, and switch back.

## Deploying on Vercel

Import the repo with the **Vite** preset. `api/sync.ts` becomes the head-office endpoint automatically. The demo server keeps data in memory, so it may forget a store after a while; the phone never does. A production version would swap `SyncServer` for a database table with a unique key on the event id: the same rule, made permanent.

## Project structure

```
src/
  lib/money.ts           # centavos in, pesos out
  lib/catalog.ts         # products, packs, stock labels
  lib/pos.ts             # cart, stock checks, cash and change, credit limits
  lib/events.ts          # events and replay (with duplicate protection and device order)
  lib/report.ts          # the daily ulat, in Philippine time
  lib/storage.ts         # IndexedDB event store
  lib/sync.ts            # the outbox: batching, retries, backoff, one sender per device
  state/PosContext.tsx   # wires storage, outbox, tabs and the UI together
  pages/, components/    # the counter, payment sheet, listahan, ulat, head office
server/syncServer.ts     # head office: validates and stores each event id once
api/sync.ts              # the same server as a Vercel function
tests/
  unit/                  # Vitest + fast-check
  e2e/specs/chaos.spec.ts  # the network chaos tests
  e2e/pages/Pos.ts       # page object
stryker.config.json      # mutation testing (build fails below 95%)
```

---

Built by **Akinon** · QA automation showcase
