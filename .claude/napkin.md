# Napkin: Spread Ledger runbook

- Claude can't sign in to the owner's ledger. Do instead: send a fix link (`?apply=`, see CLAUDE.md) or exact paste/Roll steps.
- CBOE delayed quotes (cdn.cboe.com) refuse GitHub Actions since Nov 20, 2026 unless the request poses as cboe.com. Do instead:
  never spoof headers; option chains come from `.github/scripts/chain-source.mjs` (tastytrade with TASTY_REFRESH_TOKEN +
  TASTY_CLIENT_SECRET, else Tradier with TRADIER_TOKEN; greeks computed locally when missing).
- developer.tastytrade.com isn't reachable from this session. Do instead: run research.yml; fetch-docs.mjs saves pages to the research branch.
- thinkorswim "VERT ROLL" limit price is not the fill. Do instead: take each half from Trade Fills (short leg − long leg).
- thinkorswim account labels (ira, margin) don't map to ledger account names. Do instead: ask, or leave the account picker to the owner.
- A position can be several ledger entries (e.g. two 5-lots). Rolls close entries until the roll's quantity is covered.
- Screens titled "Simulated Trade Confirmation" / "Order Confirmation" are not fills. Do instead: wait for the FILLED order.
