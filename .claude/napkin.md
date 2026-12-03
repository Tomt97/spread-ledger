# Napkin: Spread Ledger runbook

- Claude can't sign in to the owner's ledger. Do instead: send a fix link (`?apply=`, see CLAUDE.md) or exact paste/Roll steps.
- CBOE delayed quotes (cdn.cboe.com) refuse GitHub Actions since Nov 20, 2026 unless the request poses as cboe.com. Do instead:
  never spoof headers; option chains come from `.github/scripts/chain-source.mjs` (Tradier with the owner's TRADIER_TOKEN
  secret, TRADIER_SANDBOX=1 variable for a sandbox token; greeks computed locally when missing).
- thinkorswim "VERT ROLL" limit price is not the fill. Do instead: take each half from Trade Fills (short leg − long leg).
- thinkorswim account labels (ira, margin) don't map to ledger account names. Do instead: ask, or leave the account picker to the owner.
- A position can be several ledger entries (e.g. two 5-lots). Rolls close entries until the roll's quantity is covered.
- Screens titled "Simulated Trade Confirmation" / "Order Confirmation" are not fills. Do instead: wait for the FILLED order.
