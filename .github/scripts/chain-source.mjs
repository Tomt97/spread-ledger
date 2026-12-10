// Option chains for the GitHub jobs. CBOE's delayed feed (cdn.cboe.com) has refused GitHub's requests since Nov 20, 2026
// (a deliberate block: don't get around it). With TRADIER_TOKEN set (the owner's own Tradier API token; TRADIER_SANDBOX=1
// for a developer-sandbox token, 15-minute delayed, no greeks) chains come from Tradier instead.
// Returns CBOE's shape so the callers don't change:
//   { timestamp, data: { current_price, iv30, options: [{ option, bid, ask, iv, delta, gamma, open_interest }] } }
const TOKEN = process.env.TRADIER_TOKEN, BASE = process.env.TRADIER_SANDBOX === "1" ? "https://sandbox.tradier.com/v1" : "https://api.tradier.com/v1";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const GAP = process.env.TRADIER_SANDBOX === "1" ? 1100 : 600;     // stay under the API's per-minute limit
let last = 0;
async function tradier(path){
  for (let a = 0; a < 3; a++){
    const wait = last + GAP - Date.now(); if (wait > 0) await sleep(wait); last = Date.now();
    const r = await fetch(BASE + path, { headers: { Authorization: `Bearer ${TOKEN}`, Accept: "application/json" } });
    if (r.status === 429 && a < 2) { await sleep(20000); continue; }
    if (!r.ok) throw new Error(`Tradier ${path.split("?")[0]} HTTP ${r.status}`);
    return r.json();
  }
}
const list = x => x == null ? [] : Array.isArray(x) ? x : [x];   // Tradier returns a single item as an object

// Black-Scholes (no rates or dividends; fine for days-to-weeks index options) for greeks the sandbox doesn't send.
const ncdf = x => { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989423 * Math.exp(-x * x / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - p : p; };
const price = (call, S, K, T, v) => { const s = v * Math.sqrt(T), d1 = (Math.log(S / K) + s * s / 2) / s, d2 = d1 - s; return call ? S * ncdf(d1) - K * ncdf(d2) : K * ncdf(-d2) - S * ncdf(-d1); };
function greeks(call, S, K, T, mid){
  const intrinsic = Math.max(0, call ? S - K : K - S);
  if (!(T > 0) || !(mid > intrinsic + 0.005)) return null;           // no time value left to read a volatility from
  let lo = 0.005, hi = 5;
  for (let i = 0; i < 60; i++){ const m = (lo + hi) / 2; if (price(call, S, K, T, m) > mid) hi = m; else lo = m; }
  const v = (lo + hi) / 2, s = v * Math.sqrt(T), d1 = (Math.log(S / K) + s * s / 2) / s;
  return { iv: v, delta: call ? ncdf(d1) : ncdf(d1) - 1, gamma: Math.exp(-d1 * d1 / 2) / Math.sqrt(2 * Math.PI) / (S * s) };
}
// years to the 4:00 pm ET close of an expiration date (an hour's error doesn't matter for these uses)
const yearsTo = (exp, nowMs) => (Date.parse(exp + "T21:00:00Z") - nowMs) / (365 * 864e5);

/* ---------- tastytrade (owner's account; preferred when its secrets are set) ----------
   Personal OAuth grant: TASTY_REFRESH_TOKEN (never expires) + TASTY_CLIENT_SECRET → a 15-minute access token. Chain from
   GET /option-chains/{sym}/nested, quotes from GET /market-data/by-type (≤100 symbols a call, real-time, funded accounts).
   No greeks or open interest over REST: IV/delta/gamma come from Black-Scholes on the mid, and `noOI` tells the caller
   that gamma exposure can't be computed. */
const TASTY = process.env.TASTY_REFRESH_TOKEN && process.env.TASTY_CLIENT_SECRET, TT = "https://api.tastyworks.com", UA_TT = "spread-ledger/1.0";
let ttToken = null, ttUntil = 0, ttLast = 0;
async function tasty(path, opts = {}){
  for (let a = 0; a < 4; a++){
    const wait = ttLast + 250 - Date.now(); if (wait > 0) await sleep(wait); ttLast = Date.now();
    if (!opts.method && Date.now() > ttUntil){
      const t = await fetch(TT + "/oauth/token", { method: "POST", headers: { "User-Agent": UA_TT, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ grant_type: "refresh_token", refresh_token: process.env.TASTY_REFRESH_TOKEN, client_secret: process.env.TASTY_CLIENT_SECRET }) });
      if (!t.ok) throw new Error(`tastytrade sign-in HTTP ${t.status}`);
      const j = await t.json(); ttToken = j.access_token; ttUntil = Date.now() + Math.min(14 * 60, (j.expires_in || 900) - 60) * 1000;
    }
    const r = await fetch(TT + path, { headers: { Authorization: `Bearer ${ttToken}`, "User-Agent": UA_TT, Accept: "application/json" } });
    if ((r.status === 429 || r.status >= 500) && a < 3) { await sleep(2000 * 2 ** a + Math.random() * 500); continue; }
    if (r.status === 401 && a < 3) { ttUntil = 0; continue; }
    if (!r.ok) throw new Error(`tastytrade ${path.split("?")[0]} HTTP ${r.status}`);
    return r.json();
  }
}
const IDX = /^(SPX|XSP|RUT|NDX|VIX|DJX|OEX|XEO|MRUT|XND)$/;
async function tastyChain(sym, maxDays, band){
  const now = Date.now(), today = new Date(now).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const u = (await tasty(`/market-data/by-type?${IDX.test(sym) ? "index" : "equity"}=${encodeURIComponent(sym)}`))?.data?.items?.[0];
  const S = +(u?.last || u?.mark || u?.mid || u?.close || u?.["prev-close"]); if (!(S > 0)) throw new Error(`tastytrade ${sym}: no price`);
  const want = [];   // [occ symbol with spaces, call?, strike, years to expiry]
  for (const root of (await tasty(`/option-chains/${encodeURIComponent(sym)}/nested`))?.data?.items || [])
    for (const e of root.expirations || []){
      const exp = e["expiration-date"]; if (!exp || exp < today || (Date.parse(exp) - Date.parse(today)) / 864e5 > maxDays) continue;
      const T = Math.max(yearsTo(exp, now), 1 / (365 * 24 * 4));
      for (const k of e.strikes || []){ const K = +k["strike-price"]; if (!(Math.abs(K / S - 1) <= band)) continue;
        if (k.call) want.push([k.call, true, K, T]); if (k.put) want.push([k.put, false, K, T]); }
    }
  const quotes = new Map();
  for (let i = 0; i < want.length; i += 100){
    const list = want.slice(i, i + 100).map(w => w[0]).join(",");
    for (const q of (await tasty(`/market-data/by-type?equity-option=${encodeURIComponent(list)}`))?.data?.items || []) quotes.set(q.symbol, q);
  }
  const options = [];
  for (const [occ, call, K, T] of want){
    const q = quotes.get(occ); if (!q) continue;
    const bid = +q.bid || 0, ask = +q.ask || 0, g = bid > 0 && ask >= bid ? greeks(call, S, K, T, (bid + ask) / 2) : null;
    options.push({ option: occ.replace(/\s+/g, ""), bid, ask, iv: g ? g.iv : 0, delta: g ? g.delta : (call ? (S > K ? 1 : 0) : (S < K ? -1 : 0)), gamma: g ? g.gamma : 0, open_interest: 0 });
  }
  if (!options.length) throw new Error(`tastytrade ${sym}: no option quotes`);
  return { S, options, now };
}

// sym: "SPX", "XSP", "AAPL"…; maxDays: only expirations within this many days (each one is a request);
// band: tastytrade only, strikes within this fraction of the price (quotes cost one request per 100 options)
export async function getChain(sym, { maxDays = 60, band = 0.08, cboeHeaders } = {}){
  if (TASTY){
    const { S, options, now } = await tastyChain(sym, maxDays, band);
    return { timestamp: new Date(now).toISOString().replace("T", " ").slice(0, 19), source: "tastytrade", noOI: true, data: { current_price: S, iv30: iv30Of(options, S, now), options } };
  }
  if (!TOKEN){   // no token: CBOE as before (currently refused from GitHub)
    const idx = /^(SPX|XSP|RUT|NDX|VIX|DJX|OEX|XEO|MRUT|XND)$/.test(sym);
    const r = await fetch(`https://cdn.cboe.com/api/global/delayed_quotes/options/${idx ? "_" : ""}${sym}.json`, cboeHeaders ? { headers: cboeHeaders } : {});
    if (!r.ok) throw new Error(`CBOE ${sym} HTTP ${r.status}`);
    return r.json();
  }
  const now = Date.now(), today = new Date(now).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const q = list((await tradier(`/markets/quotes?symbols=${encodeURIComponent(sym)}`))?.quotes?.quote)[0];
  const S = +(q?.last || q?.close || q?.prevclose); if (!(S > 0)) throw new Error(`Tradier ${sym}: no price`);
  const exps = list((await tradier(`/markets/options/expirations?symbol=${encodeURIComponent(sym)}&includeAllRoots=true`))?.expirations?.date)
    .filter(e => e >= today && (Date.parse(e) - Date.parse(today)) / 864e5 <= maxDays);
  const options = [];
  for (const exp of exps){
    const T = Math.max(yearsTo(exp, now), 1 / (365 * 24 * 4));
    for (const o of list((await tradier(`/markets/options/chains?symbol=${encodeURIComponent(sym)}&expiration=${exp}&greeks=true`))?.options?.option)){
      const bid = +o.bid || 0, ask = +o.ask || 0, call = o.option_type === "call", g = o.greeks;
      const own = g && g.delta != null ? { iv: +g.mid_iv || +g.smv_vol || 0, delta: +g.delta || 0, gamma: +g.gamma || 0 }
        : (bid > 0 && ask >= bid ? greeks(call, S, +o.strike, T, (bid + ask) / 2) : null);
      options.push({ option: o.symbol, bid, ask, iv: own ? own.iv : 0, delta: own ? own.delta : (call ? (S > o.strike ? 1 : 0) : (S < o.strike ? -1 : 0)),
                     gamma: own ? own.gamma : 0, open_interest: +o.open_interest || 0 });
    }
  }
  if (!options.length) throw new Error(`Tradier ${sym}: no options`);
  return { timestamp: new Date(now).toISOString().replace("T", " ").slice(0, 19), source: "tradier", data: { current_price: S, iv30: iv30Of(options, S, now), options } };
}
// 30-day implied volatility: the at-the-money IV of the expiration nearest 30 days out
function iv30Of(options, S, now){
  const byExp = new Map(); for (const o of options){ const e = o.option.slice(-15, -9); (byExp.get(e) || byExp.set(e, []).get(e)).push(o); }
  let iv30 = null, best = Infinity;
  for (const [e, os] of byExp){ const d = Math.abs((Date.parse(`20${e.slice(0, 2)}-${e.slice(2, 4)}-${e.slice(4, 6)}`) - now) / 864e5 - 30); if (d >= best) continue;
    const atm = os.filter(o => o.iv > 0).sort((a, b) => Math.abs(+a.option.slice(-8) / 1000 - S) - Math.abs(+b.option.slice(-8) / 1000 - S))[0]; if (atm){ best = d; iv30 = +(atm.iv * 100).toFixed(2); } }
  return iv30;
}
