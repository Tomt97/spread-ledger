// Builds market.json for the Market page: ES futures charts converted to SPX points, SPX gamma exposure (GEX),
// support/resistance levels and 1DTE/2DTE SPX ranges. Runs in GitHub Actions next to update-quotes.mjs.
// Sources (free, no key): Yahoo Finance charts (ES=F, ^GSPC, ^VIX, ^VIX1D, ^VIX9D) and CBOE's delayed SPX options.
// Everything here is a study aid built from delayed data, not a forecast anyone can rely on.
import { getChain } from "./chain-source.mjs";
import { readFileSync, writeFileSync } from "node:fs";
import { buildRows, fitScale, fitPlain, walkForward, score, EVENT_KEYS, withSkew } from "./vol-model.mjs";

const UA = { headers: { "User-Agent": "Mozilla/5.0 (spread-ledger market)" } };
const r2 = v => Math.round(v * 100) / 100;
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };
const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
const quantile = (a, q) => { const s = [...a].sort((x, y) => x - y); if (!s.length) return null; const i = (s.length - 1) * q, lo = Math.floor(i); return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (i - lo); };

/* ---------- New York time helpers ---------- */
const nyFmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false, weekday: "short" });
function ny(ts){   // ts in seconds
  const p = Object.fromEntries(nyFmt.formatToParts(new Date(ts * 1000)).map(x => [x.type, x.value]));
  const h = +p.hour % 24, m = +p.minute;
  return { date: `${p.year}-${p.month}-${p.day}`, h, m, mins: h * 60 + m, dow: p.weekday };
}
const addDays = (iso, n) => { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// Futures sessions run 6:00 pm - 5:00 pm New York; a bar after 6 pm belongs to the next trading day.
function sessionDate(ts){
  const t = ny(ts); let d = t.h >= 18 ? addDays(t.date, 1) : t.date;
  const wd = new Date(d + "T12:00:00Z").getUTCDay();
  if (wd === 6) d = addDays(d, 2); else if (wd === 0) d = addDays(d, 1);
  return d;
}

/* ---------- data ---------- */
async function chart(sym, interval, range){
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=${range}&interval=${interval}&includePrePost=true`;
  for (let attempt = 0; attempt < 3; attempt++){
    try {
      const res = await fetch(url, UA); if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const x = (await res.json()).chart?.result?.[0]; if (!x) throw new Error("no data");
      const q = x.indicators.quote[0], out = [];
      (x.timestamp || []).forEach((t, i) => {
        const o = q.open[i], h = q.high[i], l = q.low[i], c = q.close[i];
        if ([o, h, l, c].some(v => v == null || !isFinite(v))) return;
        out.push({ t, o, h, l, c, v: q.volume?.[i] || 0 });
      });
      return out;
    } catch (e) { if (attempt === 2) { console.error(`${sym} ${interval}: ${e.message}`); return []; } await new Promise(r => setTimeout(r, 1500)); }
  }
}
const [es15, es60, spxD, spx15, vixD, vix1dD, vix9dD] = await Promise.all([
  chart("ES=F", "15m", "60d"), chart("ES=F", "60m", "730d"), chart("^GSPC", "1d", "12y"), chart("^GSPC", "15m", "60d"),
  chart("^VIX", "1d", "12y"), chart("^VIX1D", "1d", "5y"), chart("^VIX9D", "1d", "12y")]);
if (!es60.length || !spxD.length) { console.error("Missing ES or SPX history"); process.exit(1); }

/* ---------- ES - SPX spread (basis), per trading day ----------
   The ES 1-hour bar that starts at 3:00 pm New York closes at 4:00 pm, the same moment as the SPX close. */
const spxClose = new Map(spxD.map(b => [ny(b.t).date, b.c]));
const basisByDay = new Map();
for (const b of es60){ const t = ny(b.t); if (t.h === 15 && t.m === 0 && spxClose.has(t.date)) basisByDay.set(t.date, b.c - spxClose.get(t.date)); }
// Better, where 15-minute bars exist (about 60 days): the median of ES − SPX over every matched bar of the session.
// The single closing bar is noisy (SPX closes in an auction, ES's last trade before 4:00 pm isn't the same moment):
// checked against the session median it was off by ~2 pts typically and up to 5 (basis-check.mjs).
{ const sp = new Map(spx15.map(b => [b.t, b.c])), byDay = new Map();
  for (const b of es15){ if (!sp.has(b.t)) continue; const t = ny(b.t); if (t.mins < 9 * 60 + 45 || t.mins > 15 * 60 + 45) continue; (byDay.get(t.date) || byDay.set(t.date, []).get(t.date)).push(b.c - sp.get(b.t)); }
  for (const [d, v] of byDay) if (v.length >= 8 && (spxClose.has(d) || d < ny(Date.now() / 1000).date)) basisByDay.set(d, median(v)); }
// Today, during the session: median of matching 15-minute closes (both feeds stamp bars on the quarter hour).
const spx15ByT = new Map(spx15.map(b => [b.t, b.c]));
const todayNY = ny(Date.now() / 1000).date;
const liveDiffs = es15.filter(b => spx15ByT.has(b.t) && ny(b.t).date === todayNY).map(b => b.c - spx15ByT.get(b.t));
const basisDays = [...basisByDay.keys()].sort();
const lastBasis = basisDays.length ? basisByDay.get(basisDays[basisDays.length - 1]) : 0;
const basisNow = liveDiffs.length >= 2 ? median(liveDiffs.slice(-8)) : lastBasis;
// The spread of a session that hasn't closed yet: today's live value, else the latest close.
const basisFor = day => basisByDay.get(day) ?? (day >= todayNY ? basisNow : (() => {   // nearest earlier day (holidays, gaps)
  let lo = 0, hi = basisDays.length - 1, best = null; while (lo <= hi){ const mid = (lo + hi) >> 1; if (basisDays[mid] <= day){ best = basisDays[mid]; lo = mid + 1; } else hi = mid - 1; }
  return best ? basisByDay.get(best) : basisNow; })());

/* ---------- ES bars in SPX points ---------- */
const adj = bars => bars.map(b => { const k = basisFor(sessionDate(b.t)); return { t: b.t, o: b.o - k, h: b.h - k, l: b.l - k, c: b.c - k, v: b.v, d: sessionDate(b.t) }; });
const a15 = adj(es15), a60 = adj(es60);
function group(bars, keyOf){
  const out = []; let cur = null, key = null;
  for (const b of bars){
    const k = keyOf(b);
    if (k !== key){ if (cur) out.push(cur); cur = { ...b }; key = k; }
    else { cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l); cur.c = b.c; cur.v += b.v; }
  }
  if (cur) out.push(cur);
  return out;
}
// 2h / 4h buckets counted from the 6:00 pm session open.
const bucket = n => b => { const t = ny(b.t); return `${b.d}|${Math.floor(((t.h - 18 + 24) % 24) / n)}`; };
const a2h = group(a60, bucket(2)), a4h = group(a60, bucket(4)), aD = group(a60, b => b.d);
const lastSession = n => bars => { const days = [...new Set(bars.map(b => b.d))].slice(-n); return bars.filter(b => b.d >= days[0]); };
const pack = bars => bars.map(b => [b.t, r2(b.o), r2(b.h), r2(b.l), r2(b.c), Math.round(b.v)]);

const esLast = es15.length ? es15[es15.length - 1] : es60[es60.length - 1];
const spot = esLast.c - basisNow;            // SPX equivalent now (ES trades nearly around the clock)

/* ---------- SPX options: GEX and implied moves ---------- */
let chain = null;
// where the option chain came from, or why it's missing, so the app can say it (Actions logs aren't readable from here)
let chainStatus = { source: process.env.TASTY_REFRESH_TOKEN ? "tastytrade" : process.env.TRADIER_TOKEN ? "tradier" : "cboe", ok: false, error: null };
// tastytrade quotes cost a request per 100 options: the next ~2 weeks within 6% of the price cover the 1-2DTE ideas
try { chain = await getChain("SPX", process.env.TASTY_REFRESH_TOKEN ? { maxDays: 12, band: 0.06 } : { maxDays: 60, cboeHeaders: UA.headers }); chainStatus.ok = !!chain?.data?.options?.length; }
catch (e) { console.error(`SPX chain: ${e.message}`); chainStatus.error = e.message; }
// Right after the open the delayed feed has every bid, ask and gamma at 0 (its 15-minute delay still sits before 9:30).
// Building from that gave no ranges and no GEX, so this run stops and the previous market.json and predictions.json stay.
{ const os = chain?.data?.options || [];
  if (os.length > 100 && os.filter(q => +q.bid > 0 || +q.ask > 0).length < os.length * 0.05){
    console.log("SPX chain has no quotes yet (all bids/asks 0); keeping the previous market.json and predictions.json."); process.exit(0); } }
const nowSec = Date.now() / 1000;
const normPdf = x => Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI);
// Seconds since epoch of a New York clock time (minutes after midnight) on a date.
function atNY(iso, mins){
  const guess = Date.parse(iso + "T20:00:00Z") / 1000, t = ny(guess);          // 4 pm EDT is 20:00 UTC; adjust for EST
  return guess + (mins - t.mins) * 60;
}
const expirySec = (iso, am) => atNY(iso, am ? 9 * 60 + 30 : 16 * 60);       // AM-settled monthly SPX: 9:30 am
let gex = null, expirations = [], chainByExp = new Map();      // chainByExp: PM-settled SPXW options per expiration (for spread ideas)
if (chain?.data?.options){
  const S = +chain.data.current_price, opts = [];
  for (const q of chain.data.options){
    const m = /^(SPXW?)(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/.exec(q.option || ""); if (!m) continue;
    const exp = `20${m[2]}-${m[3]}-${m[4]}`, K = +m[6] / 1000, am = m[1] === "SPX";
    const T = (expirySec(exp, am) - nowSec) / (365 * 864e2);
    if (T <= 0 || T > 60 / 365) continue;
    opts.push({ exp, am, K, type: m[5], T: Math.max(T, 1 / (365 * 24 * 4)), iv: +q.iv || 0, g: +q.gamma || 0, oi: +q.open_interest || 0, bid: +q.bid || 0, ask: +q.ask || 0, delta: +q.delta || 0 });
  }
  // Dealer gamma per 1% move, in $: calls +, puts - (the usual "dealers short puts, long calls" convention).
  const per = (g, oi, s) => g * oi * 100 * s * s * 0.01;
  const strikes = new Map();
  for (const o of opts){ if (!o.oi || Math.abs(o.K / S - 1) > 0.1) continue;
    const e = per(o.g, o.oi, S) * (o.type === "C" ? 1 : -1), r = strikes.get(o.K) || { c: 0, p: 0 };
    if (o.type === "C") r.c += e; else r.p += e; strikes.set(o.K, r); }
  const rows = [...strikes.entries()].sort((a, b) => a[0] - b[0]).map(([k, v]) => [k, v.c, v.p]);
  const total = rows.reduce((a, r) => a + r[1] + r[2], 0);
  const above = rows.filter(r => r[0] >= S), below = rows.filter(r => r[0] <= S);
  const callWall = above.length ? above.reduce((a, r) => r[1] > a[1] ? r : a)[0] : null;
  const putWall = below.length ? below.reduce((a, r) => r[2] < a[2] ? r : a)[0] : null;
  // Zero-gamma flip: total GEX recomputed with Black-Scholes gamma at nearby prices.
  const live = opts.filter(o => o.oi > 0 && o.iv > 0 && Math.abs(o.K / S - 1) < 0.15);
  const totalAt = s => live.reduce((a, o) => { const sd = o.iv * Math.sqrt(o.T), d1 = (Math.log(s / o.K) + sd * sd / 2) / sd;
    return a + per(normPdf(d1) / (s * sd), o.oi, s) * (o.type === "C" ? 1 : -1); }, 0);
  const grid = []; for (let f = -0.06; f <= 0.0601; f += 0.002) grid.push([S * (1 + f), totalAt(S * (1 + f))]);
  let flip = null;
  for (let i = 1; i < grid.length; i++){ const [x0, y0] = grid[i - 1], [x1, y1] = grid[i];
    if ((y0 <= 0 && y1 > 0) || (y0 >= 0 && y1 < 0)){ const x = x0 + (x1 - x0) * (-y0) / (y1 - y0); if (flip == null || Math.abs(x - S) < Math.abs(flip - S)) flip = x; } }
  const top = rows.map(r => [r[0], r[1] + r[2]]).filter(r => Math.abs(r[0] / S - 1) < 0.04).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 4).map(r => r[0]);
  // no open interest (tastytrade REST) means no gamma exposure: leave GEX out rather than show zeros
  gex = chain.noOI ? null : { spot: r2(S), asOf: chain.timestamp || null, total: Math.round(total), flip: flip && r2(flip), callWall, putWall, magnets: top,
          byStrike: rows.filter(r => Math.abs(r[0] / S - 1) <= 0.05).map(r => [r[0], Math.round(r[1]), Math.round(r[2])]),
          curve: grid.map(([x, y]) => [r2(x), Math.round(y)]) };
  // Implied move for each expiration from the at-the-money straddle (PM-settled SPXW only).
  const byExp = new Map(); chainByExp = byExp;
  for (const o of opts){ if (o.am) continue; (byExp.get(o.exp) || byExp.set(o.exp, []).get(o.exp)).push(o); }
  expirations = [...byExp.keys()].sort().map(exp => {
    const list = byExp.get(exp), ks = [...new Set(list.map(o => o.K))];
    const K = ks.reduce((a, k) => Math.abs(k - S) < Math.abs(a - S) ? k : a, ks[0]);
    const c = list.find(o => o.K === K && o.type === "C"), p = list.find(o => o.K === K && o.type === "P");
    if (!c || !p || !(c.ask > 0) || !(p.ask > 0)) return null;
    const straddle = (c.bid + c.ask) / 2 + (p.bid + p.ask) / 2;
    return { exp, K, straddle: r2(straddle), iv: r2(((c.iv + p.iv) / 2) * 100), T: list[0].T };
  }).filter(Boolean);
}

/* ---------- how big moves really were, relative to what was implied ----------
   z = actual close-to-close log move / move implied by VIX1D (1 day) or VIX9D (2 days) the evening before. */
const dayClose = spxD.filter(b => ny(b.t).date < ny(Date.now() / 1000).date || ny(Date.now() / 1000).mins >= 16 * 60).map(b => ({ d: ny(b.t).date, c: b.c }));   // finished sessions only
const volBy = bars => new Map(bars.map(b => [ny(b.t).date, b.c]));
const v1 = volBy(vix1dD), v9 = volBy(vix9dD), vx = volBy(vixD);
function zScores(days, volMap, fallback){
  const z = [];
  for (let i = 1; i + days - 1 < dayClose.length; i++){
    const prev = dayClose[i - 1], end = dayClose[i + days - 1], iv = volMap.get(prev.d) ?? fallback.get(prev.d);
    if (!iv) continue;
    z.push(Math.abs(Math.log(end.c / prev.c)) / (iv / 100 * Math.sqrt(days / 252)));
  }
  return z.slice(-500);       // about two years
}
const z1 = zScores(1, v1, vx), z2 = zScores(2, v9, vx);
const calib = z => z.length < 60 ? null : { n: z.length, k68: r2(quantile(z, 0.68)), k84: r2(quantile(z, 0.84)), within1: r2(z.filter(x => x <= 1).length / z.length * 100) };
const cal1 = calib(z1), cal2 = calib(z2);

/* ---------- news & scheduled events: what history says about each kind of day ----------
   events.json (update-events.mjs): FOMC decisions and minutes, CPI, jobs report, PPI, PCE, GDP, option expirations,
   holidays and early closes. For every finished SPX day of the last ~3 years: z = |close-to-close move| / the move
   VIX1D (VIX before 2023) priced the evening before, and the day's high-low range in the same units. Each event type
   is compared with all days; the ratio of their 68%/84% points says how much wider or narrower that kind of day runs
   than the options priced it. Fitted on the older days and checked on the most recent year it didn't see. */
let EV = [];
for (const f of [process.env.EVENTS_FILE || "events.json", "prev/events.json"]){ try { EV = JSON.parse(readFileSync(f, "utf8")).events || []; if (EV.length) break; } catch {} }
const evOn = new Map(); EV.forEach(e => (evOn.get(e.d) || evOn.set(e.d, []).get(e.d)).push(e));
// Most important first: a day with two events is filed under the bigger one, so one event isn't credited with another's move.
const STUDY = ["FOMC", "CPI", "NFP", "MINUTES", "PPI", "PCE", "GDP", "QUAD", "OPEX", "VIXEXP", "EARLY"];
const NAMES = {FOMC: "FOMC decision", MINUTES: "FOMC minutes", CPI: "CPI", NFP: "Jobs report", PPI: "PPI", PCE: "PCE", GDP: "GDP", QUAD: "Quad witching", OPEX: "Monthly opex", VIXEXP: "VIX expiration", EARLY: "Early close"};
const days = (() => {
  const fin = spxD.filter(b => ny(b.t).date < ny(nowSec).date || ny(nowSec).mins >= 16 * 60), out = [];
  for (let i = 1; i < fin.length; i++){
    const p = fin[i - 1], b = fin[i], pd = ny(p.t).date, d = ny(b.t).date, iv = v1.get(pd) ?? vx.get(pd); if (!iv) continue;
    const unit = p.c * iv / 100 / Math.sqrt(252);
    const types = (evOn.get(d) || []).map(e => e.type);
    out.push({ d, z: Math.abs(b.c - p.c) / unit, rz: (b.h - b.l) / unit, pts: b.c - p.c, rng: b.h - b.l, types, main: STUDY.find(t => types.includes(t)) || null });
  }
  return out.slice(-750);
})();
function evStats(rows, base){
  if (rows.length < 4) return null;
  const zs = rows.map(r => r.z), k68 = quantile(zs, 0.68), k84 = quantile(zs, 0.84);
  return { n: rows.length, k68: r2(k68), k84: r2(k84), r68: base ? r2(k68 / base.k68) : 1, r84: base ? r2(k84 / base.k84) : 1,
           avgMove: r2(mean(rows.map(r => Math.abs(r.pts)))), avgRange: r2(mean(rows.map(r => r.rng))), rangeX: base ? r2(median(rows.map(r => r.rz)) / base.medRz) : 1,
           medRz: median(rows.map(r => r.rz)), up: Math.round(rows.filter(r => r.pts > 0).length / rows.length * 100),
           avgSigned: r2(mean(rows.map(r => r.pts))), inside68: base ? Math.round(rows.filter(r => r.z <= base.k68).length / rows.length * 100) : null };
}
const allStats = evStats(days, null), quiet = evStats(days.filter(r => !r.types.some(t => STUDY.includes(t) && t !== "VIXEXP" && t !== "OPEX")), allStats);
const study = {};
for (const t of STUDY){ const st = evStats(days.filter(r => r.main === t), allStats); if (st) study[t] = { name: NAMES[t], ...st, f68: r2(clampR(shrink(st.r68, st.n))), f84: r2(clampR(shrink(st.r84, st.n))) }; }
// Out-of-sample check: fit each ratio on the older days, apply it to the most recent ~250 days.
const cut = days.length - 250, older = days.slice(0, Math.max(0, cut)), newer = days.slice(Math.max(0, cut));
const oldAll = evStats(older, null), newAll = evStats(newer, null);
for (const t of Object.keys(study)){
  const o = evStats(older.filter(r => r.main === t), oldAll), test = newer.filter(r => r.main === t);
  if (!o || o.n < 6 || test.length < 3 || !oldAll) continue;
  const kPlain = oldAll.k68, kAdj = oldAll.k68 * clampR(shrink(o.r68, o.n));
  study[t].test = { n: test.length, plain68: Math.round(test.filter(r => r.z <= kPlain).length / test.length * 100), adj68: Math.round(test.filter(r => r.z <= kAdj).length / test.length * 100) };
}
if (quiet && oldAll){
  const qo = evStats(older.filter(r => !r.types.some(t => STUDY.includes(t) && t !== "VIXEXP" && t !== "OPEX")), oldAll), qt = newer.filter(r => !r.types.some(t => STUDY.includes(t) && t !== "VIXEXP" && t !== "OPEX"));
  if (qo && qt.length >= 10) quiet.test = { n: qt.length, plain68: Math.round(qt.filter(r => r.z <= oldAll.k68).length / qt.length * 100), adj68: Math.round(qt.filter(r => r.z <= oldAll.k68 * clampR(shrink(qo.r68, qo.n))).length / qt.length * 100) };
}
function clampR(r){ return Math.max(0.8, Math.min(1.6, r || 1)); }
// Small samples are noisy: pull each event ratio toward 1 (no change) by how few days back it up.
function shrink(r, n){ return 1 + ((r || 1) - 1) * n / (n + 30); }
// Width factor for a target day: the strongest event type with enough history (8+ days), else the quiet-day factor.
function eventFactor(dates){
  const evs = dates.flatMap(d => (evOn.get(d) || []).filter(e => e.type !== "HOLIDAY").map(e => ({ ...e, on: d })));
  let f68 = quiet && quiet.n >= 30 ? clampR(shrink(quiet.r68, quiet.n)) : 1, f84 = quiet && quiet.n >= 30 ? clampR(shrink(quiet.r84, quiet.n)) : 1, why = evs.length ? null : "quiet day (no scheduled news)";
  for (const e of evs){ const st = study[e.type]; if (!st || st.n < 8) continue;
    const g68 = clampR(shrink(st.r68, st.n)), g84 = clampR(shrink(st.r84, st.n));
    if (why == null || g68 > f68){ f68 = g68; f84 = g84; why = `${st.name} days`; } }
  if (why == null) { f68 = 1; f84 = 1; why = "scheduled events with too little history to adjust"; }
  if (dates.length > 1){ f68 = Math.sqrt((f68 * f68 + 1) / 2); f84 = Math.sqrt((f84 * f84 + 1) / 2); }   // one of two days carries the event
  return { f68: r2(f68), f84: r2(f84), why, events: evs.map(e => ({ d: e.on, type: e.type, time: e.time, label: e.label })) };
}

/* ---------- prediction log: every 1DTE/2DTE range is kept and scored against the actual SPX close ----------
   A prediction keeps updating until it locks: 1DTE at the target day's 9:30 am open, 2DTE at the open of
   the day before. Once the target day closes, it's scored. The scores tune the model below. */
const PRED_FILE = process.env.PRED_FILE || "predictions.json";
let records = [];
let rod = [], levelLog = [], setupLock = null;
try { const pf = JSON.parse(readFileSync(PRED_FILE, "utf8")); records = pf.records || []; rod = pf.rod || []; levelLog = pf.levelLog || []; setupLock = pf.setupLock || null; } catch { console.log("No earlier predictions found; starting a new log."); }
const nyNow = ny(nowSec);
const finished = new Map(spxD.filter(b => ny(b.t).date < nyNow.date || nyNow.mins >= 16 * 60 + 15).map(b => [ny(b.t).date, b]));
for (const r of records){
  if (r.actual || !finished.has(r.target)) continue;
  const b = finished.get(r.target);
  r.actual = { c: r2(b.c), h: r2(b.h), l: r2(b.l) };
  r.err = r2(b.c - r.center); r.errRaw = r2(b.c - r.spotAt);
  r.in68 = b.c >= r.r68[0] && b.c <= r.r68[1];
  if (r.r84) r.in84 = b.c >= r.r84[0] && b.c <= r.r84[1];
  else if (r.r90) r.in90 = b.c >= r.r90[0] && b.c <= r.r90[1];        // made before the outer band moved from 90% to 84%
}
// Random-walk baseline from history: how far SPX closed from the previous close (or two closes back).
const baseline = days => r2(mean(dayClose.slice(-251).slice(days).map((d, i) => Math.abs(d.c - dayClose.slice(-251)[i].c))));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function fitModel(h){
  const hist = h === 1 ? cal1 : cal2, rs = records.filter(r => r.h === h && r.actual).slice(-60), n = rs.length;
  let w = 0, b = 0, k68 = hist ? hist.k68 : 1, k84 = hist ? hist.k84 : 1.405;
  // Center tuning waits for 40 scored days (Oct 2026 review): from 8-10 days the gamma-pull weight hit its 0.7 cap on a few
  // outliers (Oct 16 opex) and the bias followed one down week, while 10 years of tests found nothing that beats "no change".
  if (n >= 40){
    // How much of the gap to the biggest gamma strike the close actually closed (least squares), then any leftover bias.
    const errs = rs.map(r => r.actual.c - r.spotAt), pulls = rs.map(r => r.pull || 0), spp = pulls.reduce((a, p) => a + p * p, 0);
    if (spp > 0) w = clamp(pulls.reduce((a, p, i) => a + p * errs[i], 0) / spp, 0, 0.7);
    b = clamp(mean(errs.map((e, i) => e - w * pulls[i])) * n / (n + 20), -15, 15);
  }
  // our own scored record (current model only) for blending into the range widths as it grows
  // records made by this model (a few early ones lost their mv tag)
  const own = rs.filter(r => r.mv >= 2 || r.made >= "2026-10-13T03"), own68 = own.length >= 15 ? quantile(own.map(r => Math.abs(r.actual.c - r.center) / r.sigma), 0.68) : null,
        own84 = own.length >= 15 ? quantile(own.map(r => Math.abs(r.actual.c - r.center) / r.sigma), 0.84) : null;
  return { h, n, w: r2(w), b: r2(b), k68: r2(k68), k84: r2(k84), ownN: own.length, own68, own84,
           mae: n ? r2(mean(rs.map(r => Math.abs(r.err)))) : null, maeRaw: n ? r2(mean(rs.map(r => Math.abs(r.errRaw)))) : null,
           hit68: n ? Math.round(rs.filter(r => r.in68).length / n * 100) : null, hit84: rs.some(r => r.r84) ? Math.round(rs.filter(r => r.in84).length / rs.filter(r => r.r84).length * 100) : null,
           baseline: baseline(h) };
}
const models = [fitModel(1), fitModel(2)];

/* ---------- ranges for the next two expirations after today ---------- */
// Before the 9:30 am open, today's session is still ahead: keep predicting it (its 1DTE locks at this open).
// Without the CBOE chain (it has refused GitHub's requests since Nov 20, 2026) there are no listed expirations, but the
// ranges only need the next two sessions: SPXW expires every weekday, so use the calendar, skipping NYSE holidays.
const calendarExps = () => { const out = [], hol = new Set(EV.filter(e => e.type === "HOLIDAY").map(e => e.d));
  const d = new Date(nyNow.date + "T12:00:00Z"); if (nyNow.mins >= 9 * 60 + 30) d.setUTCDate(d.getUTCDate() + 1);
  while (out.length < 2){ const iso = d.toISOString().slice(0, 10), w = d.getUTCDay(); if (w >= 1 && w <= 5 && !hol.has(iso)) out.push({ exp: iso, straddle: null, iv: null, fromCalendar: true }); d.setUTCDate(d.getUTCDate() + 1); }
  return out; };
const listed = expirations.filter(e => e.exp > nyNow.date || (e.exp === nyNow.date && nyNow.mins < 9 * 60 + 30));
const future = listed.length >= 2 ? listed : calendarExps();
if (!listed.length) console.error("No SPX option chain: 1DTE/2DTE dates taken from the calendar; spreads, GEX and straddles are unavailable.");
const atrDaily = (() => { const b = spxD.slice(-15); let s = 0; for (let i = 1; i < b.length; i++) s += Math.max(b[i].h - b[i].l, Math.abs(b[i].h - b[i - 1].c), Math.abs(b[i].l - b[i - 1].c)); return r2(s / (b.length - 1)); })();
/* ---------- the range model (vol-model.mjs), checked walk-forward in backtest-model.mjs ----------
   Unit: the move the options market priced when the prediction locks (before the 9:30 open, so the previous close of
   VIX1D for 1DTE, VIX9D for 2DTE). 1DTE: VIX1D alone held its 68%/84% ranges best in testing (it already prices the
   next day's news). 2DTE: a ridge model on realized volatility, the VIX term structure and level, the overnight gap,
   yesterday's drop and scheduled news (FOMC, CPI, jobs, PPI, minutes) widens or narrows the VIX9D move. The ranges
   are the 68%/84% points of past |move| / predicted scale. The center stays at the last price plus the gamma pull
   learned from our own record: nothing tested (gap, yesterday, last week) beat "no change" out of sample. */
const dOf = b => ({ d: ny(b.t).date, o: b.o, h: b.h, l: b.l, c: b.c });
const finDays = spxD.filter(b => finished.has(ny(b.t).date)).map(dOf);
const partial = spxD.filter(b => ny(b.t).date === nyNow.date && !finished.has(nyNow.date)).map(dOf);
const vmap = bars => new Map(bars.map(b => [ny(b.t).date, { o: b.o, c: b.c }]));
const VOL = { vix: vmap(vixD), vix9d: vmap(vix9dD), vix1d: vmap(vix1dD) };
// During the session VIX1D measures only what's left of today and sinks toward the close, while the model is calibrated on
// its closing value (which prices the next session). For predictions made before today's close, stand in tomorrow's VIX1D
// with the live VIX9D × the usual closing VIX1D/VIX9D ratio (median of the last 120 sessions).
if (!finished.has(nyNow.date) && VOL.vix1d.has(nyNow.date) && VOL.vix9d.has(nyNow.date)){
  const ratios = [...VOL.vix1d.entries()].filter(([d]) => d < nyNow.date && VOL.vix9d.get(d)).slice(-120).map(([d, v]) => v.c / VOL.vix9d.get(d).c);
  if (ratios.length >= 30){ const est = VOL.vix9d.get(nyNow.date).c * median(ratios); VOL.vix1d.set(nyNow.date, { o: VOL.vix1d.get(nyNow.date).o, c: est, est: true }); }
}
const evT = new Map([...evOn].map(([d, es]) => [d, es.map(e => e.type)]));
const SRC = { 1: "vix1dPrev", 2: "vix9dPrev" };
const rowsFor = h => buildRows(finDays, VOL, evT, h, { src: SRC[h] }).filter(r => r.move != null);
let R1 = rowsFor(1); const R2 = rowsFor(2);
if (R1.length < 250){ SRC[1] = "vix9dPrev"; R1 = rowsFor(1); }          // VIX1D missing: fall back to the 9-day VIX model
const VM = { 1: SRC[1] === "vix1dPrev" ? fitPlain(R1) : fitScale(R1), 2: fitScale(R2) };
// The 84% range takes its down and up edges from the signed moves (SPX falls faster than it rises). Tested over 500 days:
// same interval score as ±k, but closes below the range fell from 8.2% to 6.8% (1DTE), even with breaks above.
const VMS = { 1: withSkew(VM[1], R1), 2: withSkew(VM[2], R2) };
// Strike odds: the last 500 days' moves in units of each model's scale, as percentiles (0..100). close = signed move from
// the lock-time open to the close; dn/up = how far below/above that open the session traded (for "touch" odds).
const pctl = a => { const s = [...a].sort((x, y) => x - y); return Array.from({ length: 101 }, (_, i) => Math.round(quantile(s, i / 100) * 1000) / 1000); };
const DIST = Object.fromEntries([[1, R1], [2, R2]].map(([h, R]) => { const rows = R.filter(r => r.range > 0).slice(-500), sc = r => r.I * VM[h].scale(r.x);
  return [h, { close: pctl(rows.map(r => r.move / sc(r))), dn: pctl(rows.map(r => r.dn / sc(r))), up: pctl(rows.map(r => r.up / sc(r))), n: rows.length }]; }));
// "Last price" baseline on the same footing as the predictions: average |move| from the lock-time open, last ~year.
[R1, R2].forEach((R, i) => { if (R.length >= 100) models[i].baseline = r2(mean(R.slice(-250).map(r => Math.abs(r.move)))); });
// Walk-forward check of the model on recent days (each day predicted only from the days before it).
const check = h => { const R = h === 1 ? R1 : R2, f = h === 1 && SRC[1] === "vix1dPrev" ? tr => fitPlain(tr) : tr => fitScale(tr);
  const wf = walkForward(R, f, { start: Math.min(500, Math.max(250, R.length - 500)) }).slice(-500), s = score(wf);
  return { days: s.n, from: wf[0]?.r.d, to: wf.at(-1)?.r.d, cov68: s.cov68, cov84: s.cov84, width68: s.width68, width84: s.width84, upHold84: s.upHold84, dnHold84: s.dnHold84,
           unit: SRC[h].replace("Prev", "").toUpperCase(), features: h === 2 || SRC[1] !== "vix1dPrev" }; };
const modelCheck = R1.length && R2.length ? { oneDay: check(1), twoDay: check(2) } : null;
// Features for a prediction that locks at the next session's open: today's bar so far (if any), then the lock day at the current price.
function liveRow(h, lockD, targetD){
  const seq = [...finDays, ...partial.filter(b => b.d < lockD), { d: lockD, o: spot, h: spot, l: spot, c: spot, open: true }];
  if (h === 2) seq.push({ d: targetD, o: spot, h: spot, l: spot, c: spot, open: true });
  return buildRows(seq, VOL, evT, h, { src: SRC[h] }).find(r => r.d === targetD) || null;
}
const ranges = [future[0], future[1]].map((e, i) => {
  if (!e) return null;
  const h = i + 1, row = liveRow(h, future[0].exp, e.exp), M2 = VM[h]; if (!row) return null;
  const ev = eventFactor(h === 1 ? [e.exp] : [future[0].exp, e.exp]);
  const s = row.I * M2.scale(row.x), sigma = s;
  // how much scheduled news moved this range (2DTE model only; VIX1D prices it for 1DTE)
  const noEv = row.x.map((v, j) => j >= 7 && j < 7 + EVENT_KEYS.length ? 0 : v), evF = M2.scale(row.x) / M2.scale(noEv);
  const evNames = EVENT_KEYS.filter((k, j) => row.x[7 + j] === 1).map(k => study[k]?.name || k);
  const mm = models[i], a = mm.ownN >= 15 ? mm.ownN / (mm.ownN + 40) : 0;
  const k68 = (1 - a) * M2.k68 + a * (mm.own68 ?? M2.k68), k84 = (1 - a) * M2.k84 + a * (mm.own84 ?? M2.k84);
  // In positive gamma, dealer hedging tends to pull price toward the biggest gamma strike nearby ("pin").
  const near = gex && gex.total > 0 ? gex.byStrike.filter(r => Math.abs(r[0] - spot) <= sigma).sort((a, b) => Math.abs(b[1] + b[2]) - Math.abs(a[1] + a[2]))[0] : null;
  const magnet = near ? near[0] : null, pull = magnet != null ? magnet - spot : 0;
  const center = spot + mm.w * pull + mm.b;
  return { label: `${h}DTE`, h, exp: e.exp, spot: r2(spot), center: r2(center), magnet, pull: r2(pull), straddle: e.straddle, atmIv: e.iv, sigma: r2(sigma),
           implied: r2(row.I), unit: SRC[h].replace("Prev", "").toUpperCase(),
           r68: [r2(center - k68 * s), r2(center + k68 * s)],
           r84: a > 0 ? [r2(center - k84 * s), r2(center + k84 * s)] : (b => [r2(center + b.lo84 * s), r2(center + b.hi84 * s)])(VMS[h].bands(row)),
           reach84: [r2(spot - M2.dn84 * s), r2(spot + M2.up84 * s)],
           k68: r2(k68), k84: r2(k84), within1: (i === 0 ? cal1 : cal2)?.within1 ?? null, events: ev.events,
           evF: r2(evF), evWhy: evNames.length && Math.abs(evF - 1) >= 0.02 ? `${evNames.join(" + ")} days` : ev.events.length ? (h === 1 ? "VIX1D already prices it" : "options price this news about right") : "quiet day (no scheduled news)" };
}).filter(Boolean);
// Save or update the open predictions (locked ones are left as they were).
for (const r of ranges){
  const lockAt = atNY(r.h === 1 ? r.exp : future[0].exp, 9 * 60 + 30);
  if (nowSec >= lockAt) continue;
  const id = `${r.exp}|${r.h}`, rec = { id, h: r.h, target: r.exp, made: new Date().toISOString(), lockAt: new Date(lockAt * 1000).toISOString(),
    spotAt: r.spot, center: r.center, magnet: r.magnet, pull: r.pull, sigma: r.sigma, r68: r.r68, r84: r.r84, events: r.events.map(e => e.type), evF: r.evF, mv: 2, gex: gex ? { total: gex.total, flip: gex.flip, belowFlip: gex.flip != null ? spot < gex.flip : null } : null, iv: r.implied, model: { w: models[r.h - 1].w, b: models[r.h - 1].b } };
  const i = records.findIndex(x => x.id === id);
  if (i >= 0 && !records[i].actual) records[i] = rec; else if (i < 0) records.push(rec);
}
records.sort((a, b) => a.target.localeCompare(b.target) || a.h - b.h);
records = records.slice(-400);

/* ---------- rest of day: from now to today's 4 pm close ----------
   Width = the day's implied move (VIX at the prior close) × √(time left / 6.5 h), times k for the hour, where k is the
   68%/84% point of past rest-of-day moves in those units (hourly ES, last ~400 sessions). Tested walk-forward over two
   years: the 68% range held 69–72% and the 84% range 86–87% at every hour (backtest-center.mjs, part C). Each hour's
   first forecast is kept and scored at the close. */
const vixClose = [...vx.entries()].sort((a, b) => a[0].localeCompare(b[0]));
const vixBefore = d => { let v = null; for (const [k, c] of vixClose){ if (k >= d) break; v = c; } return v; };
const rodCal = (() => {
  const days = new Map(); for (const b of es60){ const t = ny(b.t); if (t.h < 9 || t.h > 15 || t.m !== 0) continue; (days.get(t.date) || days.set(t.date, {}).get(t.date))[t.h] = b.c; }
  const out = {};
  for (let H = 10; H <= 15; H++){
    const z = []; for (const [d, hs] of days){ if (hs[15] == null || hs[H - 1] == null || d >= nyNow.date) continue; const v = vixBefore(d); if (!v) continue;
      const unit = hs[H - 1] * v / 100 / Math.sqrt(252) * Math.sqrt((16 - H) / 6.5); z.push(Math.abs(hs[15] - hs[H - 1]) / unit); }
    const zz = z.slice(-400); if (zz.length >= 100) out[H] = { k68: quantile(zz, 0.68), k84: quantile(zz, 0.84), n: zz.length,
      abs: Array.from({ length: 21 }, (_, i) => Math.round(quantile(zz, i / 20) * 1000) / 1000) };
  }
  return out;
})();
let restOfDay = null;
{ const m = nyNow.mins, live = partial.length && m >= 9 * 60 + 30 && m < 16 * 60, v = vixBefore(nyNow.date);
  const H = Math.min(15, Math.max(10, Math.floor(m / 60) + (m % 60 ? 1 : 0))), cal = rodCal[H];
  if (live && v && cal){
    // In the last hour the width never shrinks below the full last hour's: the close (imbalance orders) moves far more than
    // √time says. Live record Oct-Nov 2026: forecasts at 3:45 with 15 min left missed the 84% range 5 of 13 days.
    const rem = Math.max(16 * 60 - m, 60) / 390, sig = spot * v / 100 / Math.sqrt(252) * Math.sqrt(rem);
    restOfDay = { d: nyNow.date, at: new Date().toISOString(), spot: r2(spot), minsLeft: 16 * 60 - m, sigma: r2(sig), hour: H,
                  r68: [r2(spot - cal.k68 * sig), r2(spot + cal.k68 * sig)], r84: [r2(spot - cal.k84 * sig), r2(spot + cal.k84 * sig)] };
    const id = `${nyNow.date}|${Math.floor(m / 60)}`;      // one kept forecast per clock hour
    if (!rod.some(x => x.id === id)) rod.push({ id, d: nyNow.date, at: restOfDay.at, hour: Math.floor(m / 60), mins: m, spot: restOfDay.spot, r68: restOfDay.r68, r84: restOfDay.r84 });
  }
}
for (const x of rod){ if (x.actual != null || !finished.has(x.d)) continue; const c = finished.get(x.d).c;
  x.actual = r2(c); x.err = r2(c - x.spot); x.in68 = c >= x.r68[0] && c <= x.r68[1]; x.in84 = c >= x.r84[0] && c <= x.r84[1]; }
rod = rod.slice(-600);
const rodStats = (() => { const by = {}; for (const x of rod.filter(x => x.actual != null)){ (by[x.hour] ||= []).push(x); }
  return Object.entries(by).sort((a, b) => a[0] - b[0]).map(([h, xs]) => ({ hour: +h, n: xs.length, mae: r2(mean(xs.map(x => Math.abs(x.err)))),
    hit68: Math.round(xs.filter(x => x.in68).length / xs.length * 100), hit84: Math.round(xs.filter(x => x.in84).length / xs.length * 100) })); })();
// (predictions.json is written at the end, together with the level log)

/* ---------- support & resistance (SPX points) ---------- */
function swings(bars, k, weight, tf){
  const out = [];
  for (let i = k; i < bars.length - k; i++){
    let hi = true, lo = true;
    for (let j = 1; j <= k; j++){ if (bars[i - j].h >= bars[i].h || bars[i + j].h > bars[i].h) hi = false; if (bars[i - j].l <= bars[i].l || bars[i + j].l < bars[i].l) lo = false; }
    if (hi) out.push({ p: bars[i].h, w: weight, t: bars[i].t, tf, kind: "high" });
    if (lo) out.push({ p: bars[i].l, w: weight, t: bars[i].t, tf, kind: "low" });
  }
  return out;
}
const since = days => nowSec - days * 864e2;
const cands = [...swings(a60.filter(b => b.t > since(30)), 3, 1, "1h"), ...swings(a4h.filter(b => b.t > since(120)), 2, 2, "4h"), ...swings(aD.filter(b => b.t > since(365)), 2, 3, "D")];
const tol = spot * 0.0012;
cands.sort((a, b) => a.p - b.p);
const clusters = [];
for (const c of cands){         // a cluster spans at most 2 x tol, so dense areas don't chain into one level
  const last = clusters[clusters.length - 1];
  if (last && c.p - last.min <= 2 * tol) last.items.push(c); else clusters.push({ items: [c], min: c.p });
}
// Rejections in the last 60 days of 1-hour bars: price poked through the level and closed back on the side it
// came from. Bars within 4 hours of the previous rejection count as the same episode.
const recent = a60.filter(b => b.t > since(60));
const swingLevels = clusters.map(cl => {
  const w = cl.items.reduce((a, c) => a + c.w * (1 + Math.max(0, 1 - (nowSec - c.t) / (90 * 864e2))), 0);
  const p = cl.items.reduce((a, c) => a + c.p * c.w, 0) / cl.items.reduce((a, c) => a + c.w, 0);
  let touches = 0, lastI = -99;
  recent.forEach((b, i) => {
    const held = (b.o > p && b.l <= p + tol && b.c > p + tol) || (b.o < p && b.h >= p - tol && b.c < p - tol);
    if (held && i - lastI >= 4){ touches++; lastI = i; }
  });
  return { p: r2(p), score: r2(w + Math.min(touches, 12) * 0.5), touches, tfs: [...new Set(cl.items.map(c => c.tf))], kind: "swing" };
}).filter(l => Math.abs(l.p / spot - 1) < 0.04);
const pickSide = (side) => swingLevels.filter(l => side > 0 ? l.p > spot : l.p < spot).sort((a, b) => b.score - a.score).slice(0, 6);

// Reference levels from the last full SPX session, today's session so far and the overnight ES session.
const rth = spxD.filter(b => ny(b.t).date < nyNow.date || nyNow.mins >= 16 * 60);
const prev = rth[rth.length - 1], prev2 = rth[rth.length - 2];
const P = prev ? (prev.h + prev.l + prev.c) / 3 : null;
const curSession = a15.filter(b => b.d === sessionDate(nowSec));
const overnight = curSession.filter(b => { const t = ny(b.t); return t.h >= 18 || t.mins < 9 * 60 + 30; });
const refs = [];
const ref = (p, name, group) => { if (p != null && isFinite(p)) refs.push({ p: r2(p), name, group }); };
if (prev){ ref(prev.h, `Prior day high (${ny(prev.t).date.slice(5)})`, "day"); ref(prev.l, "Prior day low", "day"); ref(prev.c, "Prior day close", "day");
  ref(P, "Pivot", "pivot"); ref(2 * P - prev.l, "R1", "pivot"); ref(2 * P - prev.h, "S1", "pivot"); ref(P + (prev.h - prev.l), "R2", "pivot"); ref(P - (prev.h - prev.l), "S2", "pivot"); }
if (overnight.length){ ref(Math.max(...overnight.map(b => b.h)), "Overnight high", "overnight"); ref(Math.min(...overnight.map(b => b.l)), "Overnight low", "overnight"); }
if (gex){ ref(gex.callWall, "Call wall (GEX)", "gex"); ref(gex.putWall, "Put wall (GEX)", "gex"); ref(gex.flip, "Gamma flip", "gex"); }

/* ---------- credit spread ideas (put credit spread / call credit spread) ----------
   For today's session (rest of day), 1DTE and 2DTE: the short strike must be outside the 84% range (about an 8% chance
   or less of finishing beyond it), width 5 then 10 points, and the mid credit at least $0.80; of those, the strike
   farthest from the price. Each idea carries the model's odds and expected value (credit minus the average loss over
   the model's close distribution), so overpriced or underpaid premium shows. Delayed CBOE quotes: check live prices. */
const MIN_CREDIT = 0.8, WIDTHS = [5, 10];
const cdfP = (pc, x, step) => { const n = pc.length - 1; if (x <= pc[0]) return 0; if (x >= pc[n]) return 1; let i = 0; while (i < n - 1 && pc[i + 1] < x) i++; return Math.min(1, (i + (x - pc[i]) / ((pc[i + 1] - pc[i]) || 1e-9)) * step); };
// 1DTE and 2DTE (owner's rule, Oct 2026): short strike at about 0.07 delta, 20 wide, at least $0.80, else skip.
const RULES = { 1: { delta: 0.07, width: 20 }, 2: { delta: 0.07, width: 20 } };
function spreadIdeas(exp, view, rule){
  const list = chainByExp.get(exp); if (!list || !view) return null;
  const mid = o => o && o.bid > 0 && o.ask > 0 && o.ask >= o.bid ? (o.bid + o.ask) / 2 : null;
  const book = t => new Map(list.filter(o => o.type === t).map(o => [o.K, o]));
  const P = book("P"), C = book("C");
  const side = (isPut) => {
    const B = isPut ? P : C, edge = isPut ? view.lo84 : view.hi84;
    if (rule){
      // the strike nearest the target delta without going over it (|Δ| ≤ 0.07), fixed width
      const pick = [...B.values()].filter(o => o.delta && Math.abs(o.delta) <= rule.delta && (isPut ? o.K < spot : o.K > spot)).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))[0];
      if (!pick) return null;
      const K = pick.K, w = rule.width, L = isPut ? K - w : K + w, ms = mid(pick), ml = mid(B.get(L)); if (ms == null || ml == null) return null;
      const credit = ms - ml;
      side.near = side.near || {}; side.near[isPut ? "P" : "C"] = { short: K, long: L, credit: r2(credit) };
      if (credit < MIN_CREDIT) return null;
      const pShort = isPut ? view.below(K) : 1 - view.below(K), pLong = isPut ? view.below(L) : 1 - view.below(L);
      const loss = view.samples.reduce((a, S) => a + Math.max(0, Math.min(w, isPut ? K - S : S - K)), 0) / view.samples.length;
      return { type: isPut ? "PCS" : "CCS", short: K, long: L, width: w, delta: r2(Math.abs(pick.delta)), credit: r2(credit), natural: r2(Math.max(0, pick.bid - B.get(L).ask)),
               pop: Math.round((1 - (isPut ? view.below(K - credit) : 1 - view.below(K + credit))) * 100), pItm: Math.round(pShort * 100), pMax: Math.round(pLong * 100),
               pTouch: Math.round(view.touch(K) * 100), ev: r2((credit - loss) * 100), maxLoss: r2((w - credit) * 100), ror: Math.round(credit / (w - credit) * 100), dist: r2(Math.abs(K - spot)),
               outside84: isPut ? K <= edge : K >= edge };
    }
    const shorts = [...B.keys()].filter(K => isPut ? K <= edge : K >= edge).sort((a, b) => isPut ? a - b : b - a);   // farthest first
    // what the safe strike nearest the range edge pays at the widest width, to show how far short a "skip" is
    const near = shorts.length ? (() => { const K = shorts[shorts.length - 1], w = WIDTHS[WIDTHS.length - 1], L = isPut ? K - w : K + w, a = mid(B.get(K)), b = mid(B.get(L));
      return a != null && b != null ? { short: K, long: L, credit: r2(a - b) } : null; })() : null;
    side.near = side.near || {}; side.near[isPut ? "P" : "C"] = near;
    for (const w of WIDTHS) for (const K of shorts){
      const L = isPut ? K - w : K + w, so = B.get(K), lo = B.get(L), ms = mid(so), ml = mid(lo);
      if (ms == null || ml == null) continue;
      const credit = ms - ml; if (credit < MIN_CREDIT || credit >= w) continue;
      // model odds: close beyond the short strike, beyond the long strike, and trading through the short strike
      const pShort = isPut ? view.below(K) : 1 - view.below(K), pLong = isPut ? view.below(L) : 1 - view.below(L);
      const loss = view.samples.reduce((a, S) => a + Math.max(0, Math.min(w, isPut ? K - S : S - K)), 0) / view.samples.length;
      return { type: isPut ? "PCS" : "CCS", short: K, long: L, width: w, credit: r2(credit), natural: r2(Math.max(0, so.bid - lo.ask)),
               pop: Math.round((1 - (isPut ? view.below(K - credit) : 1 - view.below(K + credit))) * 100), pItm: Math.round(pShort * 100), pMax: Math.round(pLong * 100),
               pTouch: Math.round(view.touch(K) * 100), ev: r2((credit - loss) * 100), maxLoss: r2((w - credit) * 100), ror: Math.round(credit / (w - credit) * 100), dist: r2(Math.abs(K - spot)) };
    }
    return null;
  };
  const pcs = side(true), ccs = side(false), nr = side.near || {};
  const nearTxt = (n, t) => n ? `${t} ${n.short}/${n.long} pays $${n.credit.toFixed(2)}` : null;
  return { exp, pcs, ccs, nearPut: !pcs ? nearTxt(nr.P, "PCS") : null, nearCall: !ccs ? nearTxt(nr.C, "CCS") : null, ic: pcs && ccs ? { credit: r2(pcs.credit + ccs.credit), ev: r2(pcs.ev + ccs.ev), maxLoss: r2(Math.max(pcs.width, ccs.width) * 100 - (pcs.credit + ccs.credit) * 100) } : null,
           rule: rule ? `Δ ${rule.delta} short, ${rule.width} wide` : "outside the 84% range",
           why: !pcs && !ccs ? rule ? `no ${rule.width}-wide spread at ${rule.delta} delta pays $${MIN_CREDIT.toFixed(2)}${[nearTxt(nr.P, "PCS"), nearTxt(nr.C, "CCS")].filter(Boolean).length ? ` (${[nearTxt(nr.P, "PCS"), nearTxt(nr.C, "CCS")].filter(Boolean).join(", ")})` : ""}` : `no spread outside the 84% range pays $${MIN_CREDIT.toFixed(2)}${[nearTxt(nr.P, "PCS"), nearTxt(nr.C, "CCS")].filter(Boolean).length ? ` (closest: ${[nearTxt(nr.P, "PCS"), nearTxt(nr.C, "CCS")].filter(Boolean).join(", ")})` : ""}` : null };
}
// the model's view of a horizon: the 84% edges, the chance of closing below a price, touch odds, close samples
function viewFor(r){
  const d = DIST[r.h]; if (!d) return null;
  const below = K => cdfP(d.close, (K - r.center) / r.sigma, 0.01);
  const touch = K => K < r.spot ? 1 - cdfP(d.dn, (r.spot - K) / r.sigma, 0.01) : 1 - cdfP(d.up, (K - r.spot) / r.sigma, 0.01);
  const samples = d.close.slice(0, 100).map((z, i) => r.center + (z + d.close[i + 1]) / 2 * r.sigma);   // 100 equal-probability points
  return { lo84: r.r84[0], hi84: r.r84[1], below, touch, samples };
}
for (const r of ranges) r.trade = spreadIdeas(r.exp, viewFor(r), RULES[r.h]);

/* ---------- other setups for 1DTE/2DTE (owner's request, Nov 2026) ----------
   Selling the credit spread above stays the main idea; these are at most two alternatives, each priced from the chain
   and judged on the same model distribution (POP, expected value, max loss), shown only when the model gives them a
   positive expected value at the mid price.
   Iron butterfly: short the straddle at the strike nearest the center, wings at the 84% range edges.
   Double diagonal: short this expiration's options at the 84% edges, long the next expiration's 25 points further out
   (like the owner's Nov 2026 SPX trade). At the front expiration the long legs still have time value: Black-Scholes with
   their current IV (an estimate; IV can move). Max loss is bounded by the width minus the credit. */
const ncdf = x => { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989423 * Math.exp(-x * x / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - p : p; };
const bs = (isCall, S, K, T, iv) => { if (!(T > 0) || !(iv > 0)) return Math.max(0, isCall ? S - K : K - S);
  const v = iv * Math.sqrt(T), d1 = (Math.log(S / K) + v * v / 2) / v, d2 = d1 - v;
  return isCall ? S * ncdf(d1) - K * ncdf(d2) : K * ncdf(-d2) - S * ncdf(-d1); };
// "One direction" (owner's wording): the price is above its 5-day average, that is above the 20-day average, and at least 3
// of the last 4 sessions closed higher (mirror image for down). Otherwise no trend and the butterfly stays symmetric.
// Nothing tested predicts the close, so this only decides which side of the butterfly carries the risk.
const TREND = (() => { const c = dayClose.map(d => d.c); if (c.length < 21) return null;
  const sma = n => c.slice(-n).reduce((a, v) => a + v, 0) / n, s5 = sma(5), s20 = sma(20);
  const ups = [1, 2, 3, 4].filter(i => c.at(-i) > c.at(-i - 1)).length;
  return spot > s5 && s5 > s20 && ups >= 3 ? "up" : spot < s5 && s5 < s20 && ups <= 1 ? "down" : null; })();
function otherIdeas(r, view){
  const list = chainByExp.get(r.exp); if (!list || !view) return [];
  const mid = o => o && o.bid > 0 && o.ask > 0 && o.ask >= o.bid ? (o.bid + o.ask) / 2 : null;
  const get = (L, t, K) => L.find(o => o.type === t && o.K === K);
  const evOf = f => r2(view.samples.reduce((a, S) => a + f(S), 0) / view.samples.length * 100);
  const popOf = f => Math.round(view.samples.filter(S => f(S) > 0).length / view.samples.length * 100);
  const strikes = [...new Set(list.map(o => o.K))].sort((a, b) => a - b), near = x => strikes.reduce((a, k) => Math.abs(k - x) < Math.abs(a - x) ? k : a, strikes[0]);
  const out = [];
  { // iron butterfly; broken-wing when the market is moving one way (owner's rule, Nov 2026)
    const K0 = near(r.center), w = Math.max(10, Math.round((view.hi84 - view.lo84) / 2 / 5) * 5);
    const sc = get(list, "C", K0), sp = get(list, "P", K0), far = { up: get(list, "C", K0 + w), dn: get(list, "P", K0 - w) };
    // price one butterfly: wings wDn below and wUp above the center
    const price = (wDn, wUp) => { const lc = get(list, "C", K0 + wUp), lp = get(list, "P", K0 - wDn), ms = [sc, sp, lc, lp].map(mid); if (!ms.every(v => v != null)) return null;
      return { wDn, wUp, credit: ms[0] + ms[1] - ms[2] - ms[3], natural: sc.bid + sp.bid - lc.ask - lp.ask }; };
    let f = far.up && far.dn ? price(w, w) : null, trend = null;
    // In a trend the wing on the trend's side is pulled in until the credit covers it: if the move keeps going, the trade
    // can't lose. The other wing stays at the 84% edge and carries all the risk (a reversal through it).
    if (f && TREND){ const up = TREND === "up";
      for (let x = w - 5; x >= 5; x -= 5){ const g = up ? price(w, x) : price(x, w); if (g && g.credit >= x){ f = g; trend = TREND; break; } } }
    if (f){
      const { wDn, wUp, credit, natural } = f, pl = S => credit - Math.min(wDn, Math.max(0, K0 - S)) - Math.min(wUp, Math.max(0, S - K0));
      if (credit >= MIN_CREDIT && credit < Math.max(wDn, wUp)) out.push({ type: "IB", label: `${trend ? "Broken-wing butterfly" : "Iron butterfly"} ${K0 - wDn}/${K0}/${K0 + wUp}`, exp: r.exp, center: K0, width: w, wDn, wUp, trend,
        credit: r2(credit), natural: r2(natural), pop: popOf(pl), ev: evOf(pl), maxLoss: r2((Math.max(wDn, wUp) - credit) * 100),
        be: [trend === "down" ? null : r2(K0 - credit), trend === "up" ? null : r2(K0 + credit)] });
    }
  }
  { // double diagonal
    const back = [...chainByExp.keys()].sort().find(e => e > r.exp), BL = back && chainByExp.get(back);
    if (BL){
      const W = 25, kp = Math.max(...strikes.filter(k => k <= view.lo84)), kc = Math.min(...strikes.filter(k => k >= view.hi84));
      const sp = get(list, "P", kp), sc = get(list, "C", kc), lp = get(BL, "P", kp - W), lc = get(BL, "C", kc + W), ms = [sp, sc, lp, lc].map(mid);
      if (isFinite(kp) && isFinite(kc) && ms.every(v => v != null) && lp.iv > 0 && lc.iv > 0){
        const credit = ms[0] + ms[1] - ms[2] - ms[3], natural = sp.bid + sc.bid - lp.ask - lc.ask, dT = Math.max(lp.T - sp.T, 1 / 365);
        const pl = S => credit - Math.max(0, kp - S) - Math.max(0, S - kc) + bs(false, S, kp - W, dT, lp.iv) + bs(true, S, kc + W, dT, lc.iv);
        if (credit >= MIN_CREDIT) out.push({ type: "DD", label: `Double diagonal ${kp}/${kc} short ${r.exp.slice(5)}, ${kp - W}/${kc + W} long ${back.slice(5)}`, exp: r.exp, back,
          shortP: kp, shortC: kc, longP: kp - W, longC: kc + W, width: W, ivP: r2(lp.iv), ivC: r2(lc.iv), dT, credit: r2(credit), natural: r2(natural),
          pop: popOf(pl), ev: evOf(pl), maxLoss: r2((W - credit) * 100) });
      }
    }
  }
  return out.filter(x => x.type === "IB" || x.ev > 0).sort((a, b) => (a.type === "IB" ? 0 : 1) - (b.type === "IB" ? 0 : 1)).slice(0, 2);
}
for (const r of ranges) if (r.trade) r.trade.other = otherIdeas(r, viewFor(r));
if (restOfDay){
  const cal = rodCal[restOfDay.hour], absP = cal.abs, sig = restOfDay.sigma, x = K => Math.abs(K - restOfDay.spot) / sig;
  const tail = K => 0.5 * (1 - cdfP(absP, x(K), 0.05));
  const below = K => K < restOfDay.spot ? tail(K) : 1 - tail(K);
  const samples = []; for (let i = 0; i < 20; i++){ const z = (absP[i] + absP[i + 1]) / 2; samples.push(restOfDay.spot + z * sig, restOfDay.spot - z * sig); }
  restOfDay.trade = spreadIdeas(nyNow.date, { lo84: restOfDay.r84[0], hi84: restOfDay.r84[1], below, touch: K => Math.min(1, 2 * tail(K)), samples });
}
/* ---------- afternoon lock (owner's rule, Oct 2026) ----------
   From 12:00 pm CT (1:00 pm ET) to the 4:00 pm close the suggested setups stop changing: the suggestion standing at
   noon CT (from the last run before it; the first run after if there was none) is shown for the rest of the session,
   with each spread's current mid as `now`. Before noon every run replaces it. */
const LOCK_AT = 13 * 60;
if (restOfDay){
  const fresh = { d: nyNow.date, at: restOfDay.at, today: restOfDay.trade || null, h: Object.fromEntries(ranges.map(r => [r.h, { exp: r.exp, trade: r.trade || null }])) };
  if (nyNow.mins < LOCK_AT) setupLock = fresh;
  else {
    if (!setupLock || setupLock.d !== nyNow.date) setupLock = fresh;
    const mid = o => o && o.bid > 0 && o.ask > 0 && o.ask >= o.bid ? (o.bid + o.ask) / 2 : null;
    const nowOf = (exp, x) => { if (!x) return x; const B = (chainByExp.get(exp) || []).filter(o => o.type === (x.type === "PCS" ? "P" : "C"));
      const a = mid(B.find(o => o.K === x.short)), b = mid(B.find(o => o.K === x.long)); return { ...x, now: a != null && b != null ? r2(a - b) : null }; };
    // the locked butterfly's current credit, from the same chain
    const flyNow = (exp, x) => { if (x.type !== "IB") return x; const L = chainByExp.get(exp) || [], g = (t, K) => mid(L.find(o => o.type === t && o.K === K));
      const v = [g("C", x.center), g("P", x.center), g("C", x.center + (x.wUp ?? x.width)), g("P", x.center - (x.wDn ?? x.width))]; return { ...x, now: v.every(q => q != null) ? r2(v[0] + v[1] - v[2] - v[3]) : null }; };
    const frozen = (exp, T) => T && { ...T, pcs: nowOf(exp, T.pcs), ccs: nowOf(exp, T.ccs), ...(T.other ? { other: T.other.map(x => flyNow(exp, x)) } : {}), locked: setupLock.at };
    restOfDay.trade = frozen(nyNow.date, setupLock.today);
    for (const r of ranges){ const L = setupLock.h[r.h]; if (L && L.exp === r.exp) r.trade = frozen(r.exp, L.trade); }
  }
}

/* ---------- keep the suggested spreads with the predictions, and grade them ----------
   The suggestion stands until the prediction locks (1DTE at the target day's open, 2DTE at the open the day before) and
   is then frozen with it; each hour's rest-of-day forecast keeps that hour's 0DTE suggestion. After the expiration
   closes: P&L per 1 contract held to expiration (credit − settlement value, at the mid credit shown), and whether
   the short strike was touched on the way. */
const keepIdea = x => x && { type: x.type, short: x.short, long: x.long, width: x.width, credit: x.credit, natural: x.natural, delta: x.delta ?? null, pop: x.pop, pTouch: x.pTouch, ev: x.ev };
const keepOther = x => { const { label, ...rest } = x; return { label, ...rest }; };
const keepTrade = T => T && { rule: T.rule || null, pcs: keepIdea(T.pcs), ccs: keepIdea(T.ccs), why: T.why || null, ...(T.other ? { other: T.other.map(keepOther) } : {}) };
for (const r of ranges){
  const rec = records.find(x => x.id === `${r.exp}|${r.h}` && !x.actual);
  if (rec && rec.made && Date.parse(rec.made) / 1000 > nowSec - 120) rec.trade = keepTrade(r.trade);   // only a record this run just (re)wrote, i.e. still unlocked
}
// after the afternoon lock the 0DTE suggestion is the one already kept before noon CT, so it isn't kept (and graded) again
if (restOfDay && !restOfDay.trade?.locked){ const rec = rod.find(x => x.d === nyNow.date && x.hour === Math.floor(nyNow.mins / 60)); if (rec && rec.trade === undefined) rec.trade = keepTrade(restOfDay.trade); }
// highest high / lowest low of SPX between two session dates (inclusive), from the daily bars
const windowHL = (from, to) => { const bs = spxD.filter(b => { const d = ny(b.t).date; return d >= from && d <= to; }); return bs.length ? { h: Math.max(...bs.map(b => b.h)), l: Math.min(...bs.map(b => b.l)) } : null; };
const grade = (x, c, hl) => { if (!x || x.result) return; const put = x.type === "PCS", intr = Math.max(0, Math.min(x.width, put ? x.short - c : c - x.short));
  x.result = { pnl: r2((x.credit - intr) * 100), pnlFill: x.natural != null ? r2((x.natural - intr) * 100) : null, touched: hl ? (put ? hl.l <= x.short : hl.h >= x.short) : null, close: r2(c) }; };
for (const r of records){
  if (!r.actual || !r.trade) continue;
  const from = r.lockAt ? ny(Date.parse(r.lockAt) / 1000).date : r.target, hl = windowHL(from, r.target);
  grade(r.trade.pcs, r.actual.c, hl); grade(r.trade.ccs, r.actual.c, hl);
  // other setups, held to this record's expiration (double diagonal: the long legs valued with Black-Scholes at the close)
  for (const x of r.trade.other || []){ if (x.result || x.exp !== r.target) continue; const c = r.actual.c;
    const pl = x.type === "IB" ? x.credit - Math.min(x.wDn ?? x.width, Math.max(0, x.center - c)) - Math.min(x.wUp ?? x.width, Math.max(0, c - x.center))
      : x.credit - Math.max(0, x.shortP - c) - Math.max(0, c - x.shortC) + bs(false, c, x.longP, x.dT, x.ivP) + bs(true, c, x.longC, x.dT, x.ivC);
    x.result = { pnl: r2(pl * 100), pnlFill: r2((pl - x.credit + x.natural) * 100), close: r2(c), estimated: x.type === "DD" }; }
}
for (const x of rod){
  if (x.actual == null || !x.trade) continue;
  const after = a15.filter(b => b.t >= Date.parse(x.at) / 1000 && sessionDate(b.t) === x.d && ny(b.t).mins < 16 * 60);
  const hl = after.length ? { h: Math.max(...after.map(b => b.h)), l: Math.min(...after.map(b => b.l)) } : null;
  grade(x.trade.pcs, x.actual, hl); grade(x.trade.ccs, x.actual, hl);
}
// running scorecard of the suggestions, per kind (1DTE, 2DTE, 0DTE hourly)
const tradeStats = (() => {
  const sum = (label, items, skips) => { const xs = items.filter(x => x.result); if (!xs.length && !skips) return null;
    const pnl = xs.reduce((a, x) => a + x.result.pnl, 0);
    // at the natural fill (sell at the bid, buy at the ask): the conservative price, since real fills land between it and the mid
    const pnlFill = xs.reduce((a, x) => a + (x.result.pnlFill ?? (x.natural != null ? (x.natural - x.credit) * 100 + x.result.pnl : x.result.pnl)), 0);
    return { label, ideas: xs.length, wins: xs.filter(x => x.result.pnl > 0).length, pnlFill: r2(pnlFill), touched: xs.filter(x => x.result.touched).length, pnl: r2(pnl), worst: xs.length ? r2(Math.min(...xs.map(x => x.result.pnl))) : null, skipped: skips }; };
  const of = rs => rs.flatMap(r => [r.trade.pcs, r.trade.ccs]).filter(Boolean);
  const done = h => records.filter(r => r.h === h && r.actual && r.trade);
  const rodDone = rod.filter(x => x.actual != null && x.trade);
  return [sum("1DTE", of(done(1)), done(1).filter(r => !r.trade.pcs && !r.trade.ccs).length), sum("2DTE", of(done(2)), done(2).filter(r => !r.trade.pcs && !r.trade.ccs).length),
          sum("0DTE (hourly)", of(rodDone), rodDone.filter(x => !x.trade.pcs && !x.trade.ccs).length),
          ...[["IB", "Iron butterfly (1-2DTE)"], ["DD", "Double diagonal (1-2DTE, est.)"]].map(([t, label]) => sum(label, records.filter(r => r.actual && r.trade).flatMap(r => (r.trade.other || []).filter(x => x.type === t)), 0))].filter(Boolean);
})();

/* ---------- how our levels hold up ----------
   The levels shown before a session's open are kept, and after the close each one near the open (within 1.5 ATR) is
   scored on the SPX session: below the open it's support, above it resistance. Tested = price came within 2 pts.
   Held = it went no more than 12 pts through and closed back on its side. Round numbers (every 25 pts) in the same
   zone, same rules, are the baseline: levels are only useful if they hold more often than round numbers do. */
{ const lockDay = future[0] && future[0].exp;
  if (lockDay && nowSec < atNY(lockDay, 9 * 60 + 30)){
    const snap = [...pickSide(1).map(l => ({ p: l.p, g: "swing" })), ...pickSide(-1).map(l => ({ p: l.p, g: "swing" })), ...refs.map(r => ({ p: r.p, g: r.group, name: r.name }))];
    const i = levelLog.findIndex(x => x.d === lockDay), rec = { d: lockDay, at: new Date().toISOString(), levels: snap };
    if (i >= 0 && !levelLog[i].score) levelLog[i] = rec; else if (i < 0) levelLog.push(rec);
  }
  const judge = (p, b, A) => { if (Math.abs(p - b.o) > 1.5 * A || Math.abs(p - b.o) < 2) return null;
    const sup = p < b.o, tested = sup ? b.l <= p + 2 : b.h >= p - 2; if (!tested) return { sup, tested: false };
    const depth = sup ? p - b.l : b.h - p; return { sup, tested: true, held: depth <= 12 && (sup ? b.c >= p : b.c <= p) }; };
  for (const x of levelLog){
    if (x.score || !finished.has(x.d)) continue;
    const b = finished.get(x.d), A = atrDaily || 50, by = {};
    for (const l of x.levels){ const j = judge(l.p, b, A); if (!j) continue; const k = by[l.g] ||= { tested: 0, held: 0, untested: 0 }; if (j.tested){ k.tested++; if (j.held) k.held++; } else k.untested++; }
    const rn = { tested: 0, held: 0, untested: 0 };
    for (let p = Math.ceil((b.o - 1.5 * A) / 25) * 25; p <= b.o + 1.5 * A; p += 25){ const j = judge(p, b, A); if (!j) continue; if (j.tested){ rn.tested++; if (j.held) rn.held++; } else rn.untested++; }
    x.score = { o: r2(b.o), h: r2(b.h), l: r2(b.l), c: r2(b.c), by, round: rn };
  }
  levelLog = levelLog.slice(-250);
}
const levelStats = (() => {
  const S = levelLog.filter(x => x.score).slice(-60), sum = {}, rn = { tested: 0, held: 0 };
  for (const x of S){ for (const [g, v] of Object.entries(x.score.by)){ const k = sum[g] ||= { tested: 0, held: 0 }; k.tested += v.tested; k.held += v.held; } rn.tested += x.score.round.tested; rn.held += x.score.round.held; }
  return { sessions: S.length, groups: Object.entries(sum).map(([g, v]) => ({ g, ...v, rate: v.tested ? Math.round(v.held / v.tested * 100) : null })), round: { ...rn, rate: rn.tested ? Math.round(rn.held / rn.tested * 100) : null } };
})();
writeFileSync("predictions.json", JSON.stringify({ updated: new Date().toISOString(), records, rod, levelLog, setupLock }));

const out = {
  updated: new Date().toISOString(),
  note: "Delayed data (Yahoo Finance, CBOE). ES converted to SPX points by subtracting each day's ES minus SPX spread at the 4:00 pm close.",
  es: { last: r2(esLast.c), t: esLast.t }, spot: r2(spot),
  basis: { now: r2(basisNow), live: liveDiffs.length >= 2, history: basisDays.slice(-90).map(d => [d, r2(basisByDay.get(d))]) },
  vix: { vix: vixD.at(-1)?.c ?? null, vix1d: vix1dD.at(-1)?.c ?? null, vix9d: vix9dD.at(-1)?.c ?? null },
  bars: { "15m": pack(lastSession(12)(a15)), "1h": pack(a60.filter(b => b.t > since(75))), "2h": pack(a2h.filter(b => b.t > since(150))),
          "4h": pack(a4h.filter(b => b.t > since(300))), "1d": pack(aD.filter(b => b.t > since(730))) },
  spxDaily: spxD.slice(-260).map(b => [ny(b.t).date, r2(b.o), r2(b.h), r2(b.l), r2(b.c)]),
  chain: chainStatus, atr14: atrDaily, gex, expirations: expirations.slice(0, 6).map(({ T, ...e }) => e), ranges, calibration: { oneDay: cal1, twoDay: cal2 }, modelCheck,
  predictions: { models, recent: records.slice(-60), rod: rod.slice(-60), rodStats, tradeStats },
  restOfDay, rodCal: Object.fromEntries(Object.entries(rodCal).map(([h, c]) => [h, { k68: r2(c.k68), k84: r2(c.k84), n: c.n, abs: c.abs }])), dist: DIST,
  events: { upcoming: EV.filter(e => e.d > nyNow.date || (e.d === nyNow.date && nyNow.mins < 16 * 60)).slice(0, 40),
            study: { all: allStats && { n: allStats.n, k68: allStats.k68, k84: allStats.k84, avgMove: allStats.avgMove, avgRange: allStats.avgRange }, quiet, types: study } },
  levels: { resistance: pickSide(1), support: pickSide(-1), refs }, levelStats,
};
writeFileSync("market.json", JSON.stringify(out));
console.log(`market.json: spot ${out.spot}, ES ${out.es.last}, basis ${out.basis.now}, ranges ${JSON.stringify(ranges.map(r => [r.label, r.r68]))}, GEX flip ${gex?.flip}`);
