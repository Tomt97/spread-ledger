# Spread Ledger: notes for Claude

Options-trade tracker on GitHub Pages (`index.html`, `firebase.js`, `config.js`, `view.html`, `outlook.js`, `sw.js`)
with Firebase Auth + Firestore (`firestore.rules`, published by the owner in the Firebase console; it can't be deployed from here).

## SPX outlook: owner's standing rules
- **Chart off ES, predict SPX.** All charts, indicators and swing support/resistance come from **ES futures** (`ES=F`)
  bars. They are converted to **SPX points** by subtracting the ES − SPX spread (basis) before any analysis.
  Predictions (1DTE/2DTE ranges, centers, key levels) are always stated in **SPX** terms. ES points are only an
  optional display toggle.
- Basis per trading day = median of ES − SPX over every matched 15-minute bar of the session (9:45 am–3:45 pm), where
  15-minute data exists (~60 days); older days use the ES 3–4 pm bar close minus the SPX close (noisier by ~2–5 pts,
  checked in `basis-check.mjs`). Before the open, yesterday's value; during the session, the median of the last 8 matched bars. Each ES bar has its own session's basis subtracted (this handles rolls).
- Every prediction goes in `predictions.json` on the `quotes` branch, locks at the open (1DTE: target day; 2DTE: day
  before), is scored against the actual SPX close, and the scores tune the model (`fitModel` in
  `.github/scripts/update-market.mjs`). Keep the track record and its comparison with a "last price" guess visible.
- The owner wants the default view compact: only the 1DTE and 2DTE high–low range plus 2–3 resistance and support levels
  each. Charts, indicators and GEX sit behind "Show charts & details".
- The prediction track record lives in its own dropdown ("Prediction track record"), separate from the charts. Every
  1DTE/2DTE prediction (center, 68%/84% range) sits next to that day's actual SPX close, high and low, with the miss,
  so the owner can judge how well the predictions work.
- Scheduled news is part of every prediction: `update-events.mjs` builds `events.json` (FOMC decisions and minutes from
  federalreserve.gov, CPI/jobs report/PPI from bls.gov via curl, PCE/GDP from bea.gov, NYSE holidays and early closes,
  computed opex, quad witching and VIX expiration). 1DTE/2DTE cards badge the events on their days. The 1DTE range takes
  news through VIX1D (which prices it); the 2DTE model has news terms. The News & events study (days filed under their
  main event, ratios shrunk toward 1) stays as a reference. The owner wants FOMC and FOMC minutes always called out.
- Ranges are 68% (inner) and 84% (outer). The owner moved the outer band from 90% to 84% (Oct 2026): 90% was too wide
  to collect enough premium. Older records keep their r90 band and are labeled 90%.
- Intraday VIX1D only prices the rest of today, so before today's close the live row uses live VIX9D × the median closing
  VIX1D/VIX9D ratio (120 sessions) as tomorrow's VIX1D. Without this, 1DTE ranges made during the session were ~40% too narrow.
- Range model (Oct 2026, `vol-model.mjs`, chosen by walk-forward tests in `backtest-model.mjs` over 10+ years): unit = the
  move priced at lock time (previous close of VIX1D for 1DTE, VIX9D for 2DTE), measured from the lock-time open. 1DTE uses
  VIX1D alone (features and news dummies added nothing; VIX1D already prices news). 2DTE uses a ridge model (realized vol
  1/5/22 days, VIX9D/VIX, VIX level, gap, prior drop, FOMC/CPI/NFP/PPI/minutes, opex, Monday) that fixed under-coverage on
  FOMC days and in stressed markets. Center stays at last price + learned gamma pull: gap/momentum/mean-reversion
  centers did not beat "no change" out of sample. market.json `modelCheck` reports live walk-forward coverage; adopt a
  change only if it beats the current model on interval score at the same coverage.
- 84% range is skewed (Oct 2026): `withSkew` takes its edges from signed-move quantiles (8th/92nd). Same interval score
  as ±k over 500 days, closes below it 6.8% vs 8.2%. The 68% range stays symmetric (skewing it helped nothing).
- Rest of day (`restOfDay` in market.json, "Today → 4:00 PM close" card): during the session, center = current price,
  width = VIX prior close × √(time left / 6.5 h) × k for the hour (`rodCal`, from ~400 sessions of hourly ES). Walk-forward:
  68% held 69–72%, 84% 86–87% at every hour; 68% width ~71 pts at 10 am → ~27 at 3 pm. One forecast per clock hour is
  kept in predictions.json `rod` and scored at the close (`rodStats` by hour in the track record).
- Strike odds (`dist` in market.json, "Strike odds" box): percentiles of the last 500 days' close move and dn/up excursion
  in each model's scale units; close-below/above and touch odds per strike for 1DTE/2DTE; rest of day uses `rodCal.abs`
  (touch ≈ 2 × finish).
- Spread ideas (owner's rules, Oct 2026): 1DTE and 2DTE = short strike nearest 0.07 delta (not over), 20 wide, mid ≥ $0.80, else skip
  (`RULES` in update-market.mjs; the owner finds this safer). Today (0DTE): suggest a PCS and/or CCS only
  if the short strike is outside the 84% range and the mid credit is ≥ $0.80 (5 then 10 wide, farthest strike that
  pays); else "skip" with what the closest safe spread pays. Both sides = iron condor. Each idea shows POP, touch odds and
  expected value from the model distribution (`spreadIdeas` in update-market.mjs; "Suggested setups" + card lines).
- Afternoon lock (owner's rule, Oct 2026): from 12:00 pm CT (1:00 pm ET) to the close the suggested setups don't change. The
  suggestion from the last run before noon CT (else the first after) is kept in predictions.json `setupLock` and shown for the
  rest of the session with `locked` (time) and each spread's current mid as `now`. The 0DTE hourly log doesn't keep it again.
- Other setups (owner's request, Nov 2026): selling the credit spread stays the main idea. `otherIdeas` adds at most two
  alternatives per 1DTE/2DTE: an iron butterfly (short straddle at the strike nearest the center, wings at the 84% edges)
  and a double diagonal (short this expiration at the 84% edges, long the next expiration 25 points further out; long
  legs valued with Black-Scholes at their current IV, an estimate). Shown only when the model's expected value at the mid
  is positive and the credit is at least $0.80; kept in the record (`trade.other`) and graded at expiration
  (`tradeStats` rows "Iron butterfly", "Double diagonal (est.)"). Owner: skip anything uncertain, so the app shows a kind
  only after 20+ graded results that made money at the fill (`proven` in outlook.js); until then it is only tracked.
- Butterfly (owner's request, Nov 13 2026): the iron butterfly is always shown with the 1DTE/2DTE suggestions (even when
  the model's expected value is negative, marked "model says skip"), locked with them at 12 pm CT (`flyNow` adds its
  current credit), and the track record has a "Butterfly history" table (`flyRecord`). Double diagonals stay hidden until
  proven. First 4 results: -$2,355, -$4,555 (the Nov 5 drop), +$4,422, +$1,205.
- Nov 5, 2026: SPX fell 343 points in a day (z = -5.9, no scheduled news). The 1DTE put spread took its max loss (-$1,920),
  wiping out about 22 wins; 1DTE suggestions are net negative since. Report this plainly: it is the tail the 0.07-delta
  rule carries, not a model bug.
- Broken-wing butterfly (owner, Nov 13 2026): when the market is moving one way (`TREND`: price above its 5-day average,
  that above the 20-day, and 3+ of the last 4 closes up; mirror for down) the wing on the trend's side is pulled in until the
  credit covers it, so a continued move can't lose; the other wing stays at the 84% edge and carries the risk. Fields
  `wDn`, `wUp`, `trend` on the IB idea; grading and the lock's current price use them. No trend = symmetric butterfly.
- Rest of day, last hour: the width never shrinks below the full last hour's (`Math.max(minutes left, 60)`). Forecasts at
  3:45 with 15 minutes left missed the 84% range 5 of 13 days (Oct-Nov 2026); the closing imbalance moves more than
  the square-root-of-time rule says. With the floor the same days hold 11 of 13.
- Suggested spreads are kept and graded (owner's request): the suggestion standing at each 1DTE/2DTE lock is frozen in the
  record (`trade`), each hour's 0DTE suggestion in `rod`; after expiration each gets `result` {pnl per 1 contract at the
  mid credit held to expiration, touched}. `tradeStats` (market.json predictions) and the track record show them.
- Level scoring: `levelLog` in predictions.json snapshots the levels before each open and scores them after the close
  (tested within 2 pts; held = ≤12 pts through and closed back on its side) against round numbers every 25 pts
  (`levelStats`). 10+ year check (backtest-center part D): pivots held 30%, R1/S1 28%, R2/S2 29%, prior-day high/low 27%,
  prior close 25% vs round numbers 23.6%: real but modest edge; most levels break when tested. Swing and GEX levels can
  only be judged by the live log.
- Each record logs the gamma regime at lock (`gex.total`, `flip`, `belowFlip`) and the implied move (`iv`). Once ~40 days are
  scored, test whether negative-gamma / below-flip days need wider ranges (no GEX history exists to backtest it).
- Locks must use a fresh pre-market run: 8:30 am ET data (CPI, PPI, jobs) moves the open. The track record flags
  predictions that locked on data 3+ hours old. Oct 14, 2026: CPI was missed by the calendar and the lock used 7:27 pm data.
- Failed Breakdown (Adam Mancini's public setup), coded in `backtest-fb.mjs` (swing low → flush → reclaim, targets at next
  swing highs, 75% at T1 + runner; strict variant needs a tested shelf and an elevator-down drop). Oct 2026 result: no
  significant edge vs the same trade at random bars (best +0.05R, t≈0.7, 2.5 years hourly ES). Don't present it as a
  signal unless a future test beats the random-entry control. His edge, if any, is in discretionary level choice.
- Trader levels (`plans.js`, Market tab): the owner pastes a trader's plan (e.g. Mancini's ES plan); `parsePlan` reads
  supports / targets / long triggers / breakdowns (skips recap sentences, expands 7765-55), plans are private in
  `members/<uid>/settings/plans`, ES levels are converted with that day's basis, the current plan is drawn on the chart
  (kind "trader") and each finished session is scored from the time the plan was saved (support held = flush ≤12 pts and
  close back above; target hit; trigger = trade under then 15-min close above, worked if the next target came before the
  flush low). Targets are compared with how often a level that far from the open is reached by chance.
- What predicts the close (`backtest-center.mjs`, Oct 2026): 32 signals known at the open (gap, VIX, SKEW, other markets,
  calendar) gave no usable edge (−0.3 pt MAE, worse last year). Time of day matters: no-change MAE 31 pts at 10 am →
  12 pts at 3 pm (hourly ES, 2 years). The 10–20 pt goal is realistic only for afternoon re-forecasts.
- Oct 25, 2026 review (10 1DTE / 9 2DTE scored): hit rates 60%/78% (1DTE) and 56%/88% (2DTE) are inside what a correct
  range shows by chance at that size; misses 36/54 pts vs last-price 34/56 (no center edge, as expected). Center tuning
  (gamma-pull weight, bias) now waits for 40 scored days: at 8 it had hit the 0.7 cap from a few outliers. Trade grades
  show net at mid and at the natural fill. The track record shows the chance range of hit rates until 60 days.
- The owner aims for misses within 10–20 SPX points. Report the real average miss honestly against the last-price
  baseline (~34 pts open→close for 1DTE, ~56 for 2DTE); never overstate accuracy.

## Data pipeline
- `.github/workflows/quotes.yml` ("Update option quotes") runs `update-quotes.mjs` (CBOE delayed option quotes for every
  ticker in the public `tickers` collection + SPX/XSP/RUT/NDX), `update-events.mjs` and `update-market.mjs` (Yahoo ES/SPX/VIX bars, CBOE SPX
  chain → GEX, levels, ranges). It force-pushes a single commit to the `quotes` branch, keeping files not rebuilt in that run.
- Right after the 9:30 open CBOE's delayed feed has every bid/ask/gamma at 0 (its 15-minute delay still sits before the open).
  Since DST ended (Nov 2026) the :45 UTC run lands at 9:45 EST and caught it: every open trade showed full profit and the
  ranges vanished. Now update-quotes keeps the previous quotes for a symbol that is all 0/0 (`stale: true`), update-market
  exits without writing when the SPX chain is all 0 (previous files stay), and the app treats a 0/0 quote as missing.
- Since Nov 20, 2026 CBOE's delayed-quote feed (cdn.cboe.com, behind Cloudflare) refuses requests from GitHub Actions (403)
  unless they pose as cboe.com's own pages. Don't spoof headers to get around it (deliberate block). Without the chain:
  quotes.json stops updating (no P&L now), and there are no spreads, GEX or straddles; the 1DTE/2DTE ranges still run, with
  their dates from the calendar (`calendarExps`: next two weekdays, skipping NYSE holidays). Replacement (Dec 2026):
  `chain-source.mjs` `getChain(sym, {maxDays})` reads Tradier when the repo secret TRADIER_TOKEN is set (variable
  TRADIER_SANDBOX=1 for a free sandbox token: 15-min delayed, no greeks, so IV/delta/gamma come from Black-Scholes on the
  mid) and returns CBOE's JSON shape, so update-quotes/update-market are unchanged. No token: CBOE as before.
  tastytrade (owner has an account; preferred when set): secrets TASTY_REFRESH_TOKEN + TASTY_CLIENT_SECRET from a personal
  OAuth grant (refresh token never expires; scope `read` is enough). `/option-chains/{sym}/nested` + `/market-data/by-type`
  (≤100 symbols a call, real-time). No greeks or open interest over REST: greeks from Black-Scholes, `noOI` → GEX left out.
  update-market asks for 12 days within 6% of SPX. Docs are saved by research.yml (`fetch-docs.mjs`) since this session can't
  reach developer.tastytrade.com. Caution: quotes.json/market.json are public files; publishing real-time quotes may breach
  the data agreement (owner informed).
- Closing prices (prices.json on main, used to settle expired trades): `update-prices.mjs` also runs in every hourly
  quotes.yml run ("Save today's closing prices"), because prices.yml's GitHub schedule can skip a day (Dec 4, 2026), and the
  after-4:15 quote fallback depends on CBOE quotes, which are blocked.
- Started hourly by the owner's cron-job.org job (workflow_dispatch); GitHub's own schedule is only a backup (it runs ~2×/day).
- This session's proxy blocks CBOE/Yahoo and Actions logs. Research runs go through `.github/workflows/research.yml`
  (workflow_dispatch only: `gh workflow run research.yml`), which force-pushes results to the `research` branch (result
  files only). Don't use push-triggered probe branches: deleting one re-runs its workflow (Oct 13 it overwrote `quotes`).

## Navigation (owner's preference: a clean main page)
- `nav.js` gives the app tabs like popular trading apps: **Home** (alerts, SPX 1DTE/2DTE ranges, performance, trades),
  **Trades** (add/import, list), **Market** (outlook charts, GEX, levels, News & events, prediction track record, market
  inputs), **Stats** (timeframe, cumulative P&L, by strategy, P&L calendar) and **More** (fees, accounts, share, export,
  members, admin mode, install, sign out). Bottom tab bar on phones, tabs under the header on wider screens.
- Pull to refresh (nav.js): pulling down from the top fires a `ledger:refresh` event; data loaders (outlook.js load,
  index.html loadQuotes) push their promise into `ev.detail.wait`. New data sources should listen too.
- Each `#dash` section carries `data-views="..."`; new sections must declare which tabs they belong to. index.html exposes
  `window.LedgerApp` (read-only state + backToMine/render) for nav.js.

## Share links
- A "%" share link looks exactly like the "$" one (same cards as the app's Stats page: Net P&L, Win rate, Avg per trade
  with win/loss averages, Max drawdown peak → trough, Top strategy), except Net P&L and Max drawdown (with its peak → trough), which
  show as % of the owner's starting account size. Only those two are in % (owner's request, Oct 2026). The size isn't stored in the share record, but it can be worked out
  from the dollar figures; the share settings say so.

## Rolls
- A pasted "VERT ROLL" order (thinkorswim) is split by `splitRoll` in index.html: the first expiry/strike pair keeps the order's
  action (the new spread), the second gets the opposite (the spread being closed). The preview asks for each half's price
  (short leg fill − long leg fill); `addRoll` closes the matched open trade at the close price (splitting partial qty) and
  opens the new spread at the open price. It also replaces an automatic expiration settlement (`exit.kind` "expired",
  source auto/same-day), since a roll done on expiration day is otherwise settled at the close. A roll already saved as one
  trade shows "Split this roll" in its trade sheet. The thinkorswim CSV import handles rolls through its fills.
- Both halves are marked as a roll (owner's request): the closed spread gets `roll: {to: id}` and a "↻ Rolled out" tag, the new
  one `roll: {from: id}` and "↻ Rolled in"; each trade sheet links to the other. Older rolls are recognized from their
  "Rolled to/from" notes (`rollInfo`).

## Multi-expiration structures
- `buildLegs` knows calendars, diagonals and double diagonals (thinkorswim `DBL DIAG exp1/exp2 K1/K2/K3/K4 CALL/PUT/CALL/PUT`:
  the BUY side owns the exp1 options and is short the exp2 ones). Trades saved without legs get them rebuilt on load
  (`withLegs`). These can't be valued at intrinsic, so the trade sheet shows `multiRisk` bounds instead: profit at the first
  expiration (a minimum), max loss "no more than" (later legs worth only intrinsic) and conservative breakevens. P&L now,
  the leg table and the OptionStrat link come from the legs and the delayed quotes.

## Roll from the trade sheet
- Record exit → Roll (`canRollHere`: open, single-expiration trades with legs): close price, contracts (all or some), roll
  date, new expiration, new strikes (same order, prefilled) and new open price. Closes the old one (partial split as in
  Closed early) and opens the same structure at the new expiration/strikes, linked with `roll.to`/`roll.from`
  (↻ Rolled out / ↻ Rolled in), then opens the new trade's sheet. The preview shows the old P&L and the net roll credit/debit.

## Closing part of a position
- Record exit → Closed early has "Contracts closed (of N)" when qty > 1 (not for imported trades already partly closed,
  `tosPartial`). Fewer than all: the closed contracts become their own closed trade (`split.from`, their share of the
  opening fees plus the closing fee); the rest stays open under the original trade with the remaining fees.

## Closing one side of an iron condor
- Trade sheet → Record exit → "Close one side" (iron condors and iron butterflies): `closeIronSide` splits the position
  into its two verticals (as thinkorswim shows it). The closed side gets the exit; the other side stays open as its own
  trade. The entry is split by "this side's share" (default half; total P&L is the same either way), opening fees half
  each, the closing fee on the closed side. Partial contracts leave the rest as the iron condor. Imported trades keep
  their thinkorswim legs per side (`tosLegs`) so a later CSV import still matches the open side.

## Years and the archive (owner's request, Dec 25 2026)
- The timeframe bar (Home, Trades, Stats) defaults to the current year (`range.key` "year", follows the clock, so Jan 1
  starts a fresh year at $0). Closed trades count in the year they closed; open trades always carry over into the current
  year (including ones opened last year that expire next year). Past years are tabs marked "archive" (`y2025`): only that
  year's closed trades, no open ones. "All years" shows everything together. Nothing is deleted or moved: it is a filter,
  so it works for every account tab and "All accounts". Existing users were moved once from their saved range to "year"
  (`spread-ledger-range-v2` flag). Stats has a "Year by year" table (`renderYears`: trades, win %, net, avg, max drawdown,
  best month) with an "All years" row (tap = everything together). Share shows only on Stats; Export to Excel on every tab.
- Start-of-year balance (owner's request): account doc `start: {"2026": 25000}` (`startOf`, All accounts = sum). Set under the
  Year table: the owner in admin mode, a member on their own ledger (`canEditStart`). Adds Return / Start / End to the
  Year table, the year's return % on the Net P&L card, and the Excel Dashboard/Years sheets.

## Excel export (`buildReport`/`exportExcel`, hand-written xlsx via JSZip)
- Sheets: Dashboard (measures + clickable sheet list + 4 charts), Trades (every field incl. legs, roll, notes, trade ID),
  Years (all years, whatever the timeframe), Accounts (All accounts only), Strategies, Equity, Monthly, Daily. Each sheet's
  header row ends with a "← Dashboard" link. Dashboard Net P&L, counts, win rate, averages and fees are formulas over
  Trades (cached values + `fullCalcOnLoad`) so it can be checked; drawdown and other sheets are values. Checked in LibreOffice.

## Fix links (`?apply=`)
- Claude can't write to anyone's ledger (no sign-in or admin keys). For corrections worked out in chat, send a link:
  `https://tomt97.github.io/spread-ledger/?apply=<base64url JSON>` with `{title, acct (name hint), steps: [...]}`. Steps:
  `{op:"add", line, date}`, `{op:"side", line (the iron condor), side:"C"|"P", price, entry, date, qty?}`,
  `{op:"roll", line (VERT ROLL), close, open, date}`. The signed-in owner sees the steps and an account picker and must press
  Apply; it writes only to their own ledger, and steps already done are skipped (`runApply`, `maybeOpenApply`).

## Conventions
- Must work on any phone or iPad (360–1366 px wide, portrait and landscape) with no sideways page scrolling. Grids use
  `minmax(0,1fr)`, wide tables scroll inside their own box or become cards on phones. Check with the responsive audit
  (every screen at 360/375/390/430/744/820/1024/1180/1366 px) before shipping UI changes.
- Commits as Claude <noreply@anthropic.com>; never put model names in commits or code.
- Bump `CACHE` in `sw.js` whenever app files change; new app files go in its `SHELL` list.
- ntfy/config values are public: never put names, emails or other personal data in them.
