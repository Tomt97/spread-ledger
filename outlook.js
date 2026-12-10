/* SPX outlook: the panel at the top of the dashboard.
   Reads market.json, which the "Update option quotes" GitHub Action builds on the quotes branch:
   ES futures charts converted to SPX points, GEX, support/resistance and 1DTE/2DTE ranges, plus the log
   that scores each day's ranges against the actual close. A study aid built from delayed data, not advice. */
(function(){
  const host = /\.github\.io$/.test(location.hostname) && location.pathname.split("/")[1]
    ? `https://raw.githubusercontent.com/${location.hostname.split(".")[0]}/${location.pathname.split("/")[1]}/quotes/market.json` : "market.json";
  const LS = k => { try { return localStorage.getItem("spread-ledger-outlook-" + k); } catch { return null; } };
  const LSset = (k, v) => { try { localStorage.setItem("spread-ledger-outlook-" + k, v); } catch {} };
  let M = null, tf = LS("tf") || "1h", inES = LS("es") === "1", showDay = LS("day") === "1", zoom = 1, loading = false, failed = false;

  const css = `
#outlook{display:grid;gap:0}
#outlook > details > summary{list-style:none;cursor:pointer;display:flex;align-items:center;padding:8px 16px 12px}
#outlook > details > summary::-webkit-details-marker{display:none}
#outlook > details > summary .chev{color:var(--accent);font-size:13px;font-weight:600;white-space:nowrap}
#outlook > details[open] > summary .chev .more{display:none}
#outlook > details:not([open]) > summary .chev .less{display:none}
#outlook .ol-top{display:grid;gap:10px;padding:12px 16px 4px}
#outlook .ol-top-h{display:flex;gap:6px 12px;flex-wrap:wrap;align-items:baseline;font-size:13px}
#outlook .ol-minis{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
#outlook .ol-mini{border:1px solid var(--line);border-radius:8px;padding:10px 12px;display:grid;gap:6px;min-width:0}
#outlook .ol-mini-h{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:12px}
#outlook .ol-hl{display:flex;gap:6px 16px;flex-wrap:wrap;align-items:baseline;font-size:14px}
#outlook .ol-hl b{font-family:var(--mono);font-size:17px;font-weight:600}
#outlook .ol-lv{display:grid;grid-template-columns:86px minmax(0,1fr);gap:8px;align-items:baseline;font-size:13px}
#outlook .ol-lv b{font-family:var(--mono);font-weight:600}
@media (max-width:760px){#outlook .ol-minis{grid-template-columns:1fr}}
#outlook .ol-sum{display:flex;gap:6px 16px;flex-wrap:wrap;align-items:baseline;font-size:14px;min-width:0}
#outlook .ol-sum b{font-family:var(--mono);font-weight:600}
#outlook .ol-body{display:grid;gap:16px;padding:4px 16px 16px;min-width:0}
#outlook .ol-stats{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:1px;background:var(--line);border:1px solid var(--line);border-radius:8px;overflow:hidden}
#outlook .ol-stat{background:var(--surface);padding:10px 12px;display:grid;gap:2px;min-width:0}
#outlook .ol-stat .v{font-size:18px;font-weight:700}
#outlook .ol-stat .s{font-size:12px;color:var(--muted)}
#outlook .ol-ranges{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
#outlook .ol-range{border:1px solid var(--line);border-radius:8px;padding:12px 14px;display:grid;gap:6px;min-width:0}
#outlook .ol-range .big{font-family:var(--mono);font-size:18px;font-weight:600}
#outlook .ol-range .row{display:flex;justify-content:space-between;gap:8px;font-size:13px;flex-wrap:wrap}
#outlook .ol-range .row span:last-child{font-family:var(--mono)}
#outlook .ol-ctl{display:flex;gap:8px 12px;align-items:center;flex-wrap:wrap}
#outlook .ol-ctl label{display:flex;gap:6px;align-items:center;font-size:13px;color:var(--muted);cursor:pointer}
#outlook .ol-chart{position:relative;min-width:0}
#outlook .ol-chart svg{width:100%;height:auto;touch-action:pan-y}
#outlook .ol-tip{position:absolute;pointer-events:none;background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:8px 10px;font-size:12px;box-shadow:0 6px 18px rgba(0,0,0,.14);display:grid;gap:2px;min-width:150px;z-index:2}
#outlook .ol-tip .k{display:flex;justify-content:space-between;gap:12px}
#outlook .ol-tip .k b{font-family:var(--mono);font-weight:600;color:var(--ink)}
#outlook .ol-tip .k span{color:var(--muted);display:flex;align-items:center;gap:6px}
#outlook .ol-tip i{display:inline-block;width:12px;height:2px;border-radius:1px}
#outlook .ol-legend{display:flex;gap:6px 14px;flex-wrap:wrap;font-size:12px;color:var(--muted)}
#outlook .ol-legend span{display:flex;align-items:center;gap:6px}
#outlook .ol-legend i{display:inline-block;width:14px;height:2px;border-radius:1px}
#outlook .ol-legend i.box{height:10px;width:10px;border-radius:2px}
#outlook .ol-split{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px}
#outlook h3{font-size:14px;font-weight:700}
#outlook .ol-note{font-size:12px;color:var(--muted)}
#outlook td,#outlook th{padding:7px 8px;font-size:13px}
#outlook td.num{font-family:var(--mono);font-variant-numeric:tabular-nums;white-space:nowrap}
#outlook .tag{font-size:11px;font-weight:700;padding:1px 6px;border-radius:99px;background:var(--sunk);color:var(--muted);white-space:nowrap}
#outlook .ol-evs{display:flex;gap:6px;flex-wrap:wrap;align-items:center;font-size:12.5px}
#outlook .ol-ev{display:inline-block;padding:2px 8px;border-radius:99px;background:var(--sunk);color:var(--ink);font-weight:600;font-size:12px;white-space:nowrap}
#outlook .ol-ev.big{background:var(--warn-soft);color:var(--warn)}
#outlook .ol-trs{display:grid;border-top:1px solid var(--line)}
#outlook .ol-tr{display:grid;grid-template-columns:minmax(110px,.8fr) minmax(0,1.6fr) minmax(0,1.6fr) minmax(90px,.7fr);gap:4px 14px;padding:9px 0;border-bottom:1px solid var(--line);align-items:baseline;font-size:13.5px}
#outlook .ol-tr b{font-family:var(--mono);font-weight:600}
#outlook .ol-tr .ol-note{display:block}
#outlook .ol-tr .d b{font-family:var(--body)}
#outlook .ol-tr .o{text-align:right}
#outlook .ol-tr .lab{display:none}
@media (max-width:640px){
  #outlook .ol-trh{display:none}
  #outlook .ol-tr{grid-template-columns:minmax(0,1fr) auto;gap:4px 10px}
  #outlook .ol-tr .d{grid-column:1} #outlook .ol-tr .o{grid-column:2;grid-row:1}
  #outlook .ol-tr .p,#outlook .ol-tr .m{grid-column:1 / -1}
  #outlook .ol-tr .lab{display:inline-block;width:76px;font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);font-weight:600}
  #outlook .ol-tr .p .ol-note,#outlook .ol-tr .m .ol-note{padding-left:76px}
  #outlook .ol-tr .d .ol-note,#outlook .ol-tr .o .ol-note{display:inline}
}
/* News rows: day | events on wide screens; day on its own line above its events on phones */
#outlook .ol-tr.ol-news{grid-template-columns:minmax(120px,.8fr) minmax(0,4fr)}
#outlook .ol-tr.ol-news .d{grid-column:1;grid-row:1} #outlook .ol-tr.ol-news .p{grid-column:2;grid-row:1;display:grid;gap:6px}
#outlook .ol-nev{display:flex;gap:8px;align-items:baseline;min-width:0}
#outlook .ol-nev .ol-ev{flex:none}
#outlook .ol-tr.ol-news .ol-nev .ol-note{display:block;padding-left:0;min-width:0;overflow-wrap:anywhere}
@media (max-width:640px){
  #outlook .ol-tr.ol-news{grid-template-columns:minmax(0,1fr);gap:6px}
  #outlook .ol-tr.ol-news .d,#outlook .ol-tr.ol-news .p{grid-column:1;grid-row:auto}
  /* study rows: the "range applied" column gets its own labeled line instead of squeezing the day type */
  #outlook .ol-tr.ol-st .o{grid-column:1 / -1;grid-row:auto;text-align:left}
  #outlook .ol-tr.ol-st .o .ol-note{display:block;padding-left:76px}
}
#outlook .ol-pfs{display:flex;gap:6px;justify-content:flex-end;flex-wrap:wrap;margin-top:3px}
#outlook .ol-pf{display:inline-block;font-size:12px;font-weight:700;padding:1px 7px;border-radius:99px;white-space:nowrap}
#outlook .ol-pf.pass{background:var(--gain-soft);color:var(--gain)}
#outlook .ol-pf.fail{background:var(--loss-soft);color:var(--loss)}
@media (max-width:640px){ #outlook .ol-tr .o .ol-pfs{display:flex} }
#outlook .ol-rest{border-color:var(--accent)}
#outlook .ol-tr .ol-sug{grid-column:2 / -1;font-size:13px} #outlook .ol-tr .ol-sug b{font-family:var(--mono)}
#outlook .ol-tr .ol-sug .lab{display:inline-block;width:76px;font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);font-weight:600}
@media (max-width:640px){ #outlook .ol-tr .ol-sug{grid-column:1 / -1} }
#outlook .ol-odds{display:grid;gap:8px;min-width:0}
#outlook .ol-setups{display:grid;gap:8px;min-width:0}
#outlook .ol-setcards{display:none;gap:8px}
#outlook .ol-setcard{border:1px solid var(--line);border-radius:10px;padding:10px 12px;display:grid;gap:3px;font-size:14px}
#outlook .ol-setcard b{font-family:var(--mono)}
@media (max-width:640px){ #outlook .ol-setcards{display:grid} #outlook .ol-settable{display:none} }
#outlook .ol-other{margin-top:8px;padding-top:8px;border-top:1px dashed var(--line);display:grid;gap:2px}
#outlook .ol-best{font-size:14px;padding:10px 12px;border-radius:10px;background:var(--sunk);border-left:4px solid var(--accent)}
#outlook .ol-trade b{font-family:var(--mono)}
#outlook .ol-err{color:var(--loss);font-size:13px}
.ol-root{--s1:#2a78d6;--s2:#eb6834;--s3:#1baf7a;--s4:#eda100;--pos:#2a78d6;--neg:#e34948;--band:rgba(42,120,214,.13);--band2:rgba(42,120,214,.07)}
@media (prefers-color-scheme: dark){:root:where(:not([data-theme="light"])) .ol-root{--s1:#3987e5;--s2:#d95926;--s3:#199e70;--s4:#c98500;--pos:#3987e5;--neg:#e66767;--band:rgba(57,135,229,.2);--band2:rgba(57,135,229,.1)}}
:root[data-theme="dark"] .ol-root{--s1:#3987e5;--s2:#d95926;--s3:#199e70;--s4:#c98500;--pos:#3987e5;--neg:#e66767;--band:rgba(57,135,229,.2);--band2:rgba(57,135,229,.1)}
@media (max-width:760px){#outlook .ol-stats{grid-template-columns:repeat(2,minmax(0,1fr))} #outlook .ol-stat:last-child{grid-column:span 2} #outlook .ol-ranges,#outlook .ol-split{grid-template-columns:1fr}}
`;
  const style = document.createElement("style"); style.textContent = css; document.head.appendChild(style);

  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const off = () => inES && M ? M.basis.now : 0;                 // shift every SPX-point value into ES points
  const px = v => v == null || !isFinite(v) ? "—" : (v + off()).toLocaleString("en-US", {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const px0 = v => v == null || !isFinite(v) ? "—" : Math.round(v + off()).toLocaleString("en-US");
  const pts = v => v == null || !isFinite(v) ? "—" : (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(1);
  const nyF = new Intl.DateTimeFormat("en-US", {timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit"});
  const nyD = new Intl.DateTimeFormat("en-US", {timeZone: "America/New_York", month: "short", day: "numeric", weekday: "short"});
  const nyH = new Intl.DateTimeFormat("en-US", {timeZone: "America/New_York", hour: "numeric", hour12: false});
  const nyMD = new Intl.DateTimeFormat("en-US", {timeZone: "America/New_York", month: "short", day: "numeric"});
  const nyHM = new Intl.DateTimeFormat("en-US", {timeZone: "America/New_York", hour: "numeric", minute: "2-digit"});
  const dayLabel = iso => nyD.format(new Date(iso + "T17:00:00Z"));
  const timeLabel = sec => nyF.format(new Date(sec * 1000)) + " ET";
  const sessionOf = sec => { const d = new Date(sec * 1000); const h = +nyH.format(d) % 24; return new Date(d.getTime() + (h >= 18 ? 864e5 : 0)).toLocaleDateString("en-CA", {timeZone: "America/New_York"}); };
  const money = v => (v < 0 ? "−$" : "$") + (Math.abs(v) >= 1e9 ? (Math.abs(v) / 1e9).toFixed(1) + "B" : (Math.abs(v) / 1e6).toFixed(0) + "M");

  /* ---------- indicators ---------- */
  const ema = (xs, n) => { const k = 2 / (n + 1); let e = null; return xs.map(x => (e = e == null ? x : x * k + e * (1 - k))); };
  function rsi(xs, n = 14){
    const out = xs.map(() => null); let g = 0, l = 0;
    for (let i = 1; i < xs.length; i++){
      const d = xs[i] - xs[i - 1], up = Math.max(d, 0), dn = Math.max(-d, 0);
      if (i <= n){ g += up / n; l += dn / n; if (i === n) out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); }
      else { g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n; out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); }
    }
    return out;
  }
  function vwap(bars){       // resets each futures session (6:00 pm New York)
    let s = null, pv = 0, v = 0;
    return bars.map(b => { const d = sessionOf(b[0]); if (d !== s){ s = d; pv = 0; v = 0; } const tp = (b[2] + b[3] + b[4]) / 3; pv += tp * b[5]; v += b[5]; return v > 0 ? pv / v : tp; });
  }

  /* The outer band was 90% until Oct 2026 and is 84% now; older saved predictions keep the band they were made with. */
  const OB = r => r.r84 ? { b: r.r84, p: 84 } : r.r90 ? { b: r.r90, p: 90 } : { b: r.r68, p: 68 };

  /* ---------- scheduled news ---------- */
  const EV_SHORT = {FOMC: "FOMC", MINUTES: "FOMC minutes", CPI: "CPI", NFP: "Jobs report", PPI: "PPI", PCE: "PCE", GDP: "GDP", QUAD: "Quad witching", OPEX: "Monthly opex", VIXEXP: "VIX expiration", EARLY: "Early close", HOLIDAY: "Market closed"};
  const BIG = new Set(["FOMC", "MINUTES", "CPI", "NFP"]);
  const evBadge = (e, withDay) => `<span class="ol-ev${BIG.has(e.type) ? " big" : ""}">⚑ ${esc(EV_SHORT[e.type] || e.type)}${e.time ? " " + esc(e.time.replace(":00 ", " ").replace(" PM", "pm").replace(" AM", "am")) : ""}${withDay ? ` · ${esc(dayLabel(e.d).replace(/^\w+, /, ""))}` : ""}</span>`;

  /* ---------- levels ---------- */
  function levelList(){
    const L = [], lv = M.levels || {};
    (lv.resistance || []).slice(0, 4).forEach(l => L.push({p: l.p, name: "Resistance", kind: "res", detail: `${l.tfs.join("/")} swings · ${l.touches} rejection${l.touches === 1 ? "" : "s"}`, score: l.score}));
    (lv.support || []).slice(0, 4).forEach(l => L.push({p: l.p, name: "Support", kind: "sup", detail: `${l.tfs.join("/")} swings · ${l.touches} rejection${l.touches === 1 ? "" : "s"}`, score: l.score}));
    (lv.refs || []).forEach(r => L.push({p: r.p, name: r.name, kind: r.group, detail: r.group === "gex" ? "options positioning" : r.group === "pivot" ? "from prior day's high, low, close" : r.group === "overnight" ? "ES since 6 pm" : "SPX regular session"}));
    // levels from a trader's plan the owner pasted (plans.js), already in SPX points
    try { (window.LedgerPlans && window.LedgerPlans.chartLevels() || []).forEach(l => L.push({...l, kind: "trader"})); } catch {}
    return L.sort((a, b) => b.p - a.p);
  }

  /* ---------- rendering ---------- */
  function mount(){
    const dash = document.getElementById("dash"); if (!dash || document.getElementById("outlook")) return;
    const sec = document.createElement("section");
    sec.className = "panel ol-root"; sec.id = "outlook"; sec.setAttribute("aria-label", "SPX outlook"); sec.dataset.views = "home market";
    const nav = dash.querySelector(".acctbar");
    nav ? nav.after(sec) : dash.prepend(sec);
    render(); load();
    // plans.js reads the market data (bars, spread) and redraws its levels on the chart
    window.LedgerOutlook = { data: () => M, sessionOf: sec => sessionOf(sec), redraw: () => { if (M) render(); } };
    window.addEventListener("ledger:plans", () => { if (M) render(); });
    setInterval(() => { if (document.visibilityState === "visible") load(); }, 10 * 60 * 1000);
    // pull-to-refresh (nav.js) asks every data source to reload; hand back the promise so it can say when it's done
    window.addEventListener("ledger:refresh", ev => ev.detail.wait.push(load().then(() => M && M.updated)));
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && M && Date.now() - Date.parse(M.updated) > 15 * 60 * 1000) load(); });
    window.addEventListener("resize", () => { clearTimeout(mount.rt); mount.rt = setTimeout(() => { if (isOpen()) drawCharts(); }, 150); });
  }
  const isOpen = () => !!document.querySelector("#outlook > details[open]");
  // One download at a time; a call while one is running waits for it. A stalled request (phone networks) is cut off after
  // 20 s and retried once, so it can't block every later refresh. `failed` = the last attempt failed (old data may show).
  let inflight = null;
  function load(){ return inflight ||= (async () => {
    loading = true;
    for (let a = 0; a < 2; a++){
      const ac = new AbortController(), to = setTimeout(() => ac.abort(), 20000);
      try { const r = await fetch(host, {cache: "no-cache", signal: ac.signal}); if (!r.ok) throw 0; M = await r.json(); failed = false; window.dispatchEvent(new Event("ledger:market")); break; }
      catch { failed = true; }
      finally { clearTimeout(to); }
    }
    loading = false; inflight = null; render();
  })(); }

  function render(){
    const el = document.getElementById("outlook"); if (!el) return;
    const open = LS("open") === "1";
    if (!M){
      el.innerHTML = `<details ${open ? "open" : ""}><summary><span class="label">SPX outlook</span><span class="ol-sum muted">${failed ? `Couldn't download the market data. Check your connection, then pull down to refresh or <a href="#" data-olretry>retry</a>.` : "Loading market data…"}</span><span class="chev"><span class="more">Show</span><span class="less">Hide</span></span></summary></details>`;
      wire(el); return;
    }
    const R = M.ranges || [], g = M.gex, P = M.predictions || {models: [], recent: []};
    const lv = levelList();
    // The 2-3 nearest levels above and below each range's center (swing levels, GEX walls/flip, prior day, pivots).
    // Levels within 5 points of one already picked are the same zone: keep the stronger kind (GEX, swing, day, pivot).
    const rank = l => ({gex: 0, res: 1, sup: 1, day: 2, overnight: 2, pivot: 3})[l.kind] ?? 4;
    const pick = list => { const out = []; for (const l of list){ const j = out.findIndex(o => Math.abs(o.p - l.p) <= 5);
      if (j < 0){ if (out.length < 3) out.push(l); } else if (rank(l) < rank(out[j])) out[j] = l; } return out; };
    const keys = r => ({res: pick(lv.filter(l => l.p > r.center + 2).sort((a, b) => a.p - b.p)), sup: pick(lv.filter(l => l.p < r.center - 2).sort((a, b) => b.p - a.p))});
    const short = l => l.kind === "res" ? "swing high" : l.kind === "sup" ? "swing low" : l.kind === "pivot" ? l.name : l.name.replace(" (GEX)", "").replace(/ \(.*\)/, "").toLowerCase();
    const lvl = l => `<b>${px0(l.p)}</b> <span class="muted">${esc(short(l))}</span>`;
    const compact = R.map(r => { const k = keys(r); return `<div class="ol-mini">
        <div class="ol-mini-h"><span class="label">${esc(r.label)} · ${esc(dayLabel(r.exp))}</span><span class="muted">${OB(r).p}%: ${px0(OB(r).b[0])}–${px0(OB(r).b[1])}</span></div>
        ${r.events && r.events.length ? `<div class="ol-evs">${r.events.map(e => evBadge(e, r.h > 1)).join("")}<span class="ol-note">${r.evF && Math.abs(r.evF - 1) >= 0.02 ? `range ${r.evF > 1 ? "widened" : "narrowed"} ${Math.round(Math.abs(r.evF - 1) * 100)}% for ${esc(r.evWhy)}` : esc(r.evWhy && r.evWhy.startsWith("scheduled") ? r.evWhy : "options price this news about right")}</span></div>` : ""}
        <div class="ol-hl"><span>High <b>${px0(r.r68[1])}</b></span><span>Low <b>${px0(r.r68[0])}</b></span><span class="muted">center ${px0(r.center)}</span></div>
        <div class="ol-lv"><span class="label" style="color:var(--loss)">Resistance</span><span>${k.res.map(lvl).join(" · ") || "—"}</span></div>
        <div class="ol-lv"><span class="label" style="color:var(--gain)">Support</span><span>${k.sup.map(lvl).join(" · ") || "—"}</span></div>
        ${tradeLine(r.trade)}</div>`; }).join("");
    el.innerHTML = `<div class="ol-top">
        <div class="ol-top-h"><span class="label">SPX outlook</span><span class="muted">${inES ? "ES" : "SPX"} ≈ <b style="color:var(--ink);font-family:var(--mono)">${px(M.spot)}</b> · likely (68%) close range · ${esc(timeLabel(Date.parse(M.updated) / 1000))}${failed ? ` · <span class="loss">couldn't refresh, showing this older data · <a href="#" data-olretry>retry</a></span>` : ""}</span></div>
        <div class="ol-minis">${restCard()}${compact || `<span class="ol-note">No upcoming SPX expirations in the data right now.</span>`}</div>
        <button class="linkish ol-golink" type="button" data-goview="market">Charts, news &amp; track record →</button></div>
      <details ${open ? "open" : ""}>
      <summary><span class="chev"><span class="more">Show charts &amp; details</span><span class="less">Hide charts &amp; details</span></span></summary>
      <div class="ol-body">
        <div class="ol-ctl">
          <span class="ol-note">Delayed data. ES is converted to SPX points by subtracting the ES − SPX spread (now ${pts(M.basis.now)}${M.basis.live ? ", live" : ", at the last close"}). For study, not advice.</span>
          <label><input type="checkbox" id="olES" ${inES ? "checked" : ""}> Show prices in ES points</label>
        </div>
        <div class="ol-stats">
          <div class="ol-stat"><span class="label">SPX now (from ES)</span><span class="v">${px(M.spot)}</span><span class="s">ES ${M.es.last.toLocaleString("en-US", {minimumFractionDigits: 2})} · spread ${pts(M.basis.now)}</span></div>
          <div class="ol-stat"><span class="label">VIX · VIX1D</span><span class="v">${M.vix.vix != null ? M.vix.vix.toFixed(2) : "—"}</span><span class="s">1-day ${M.vix.vix1d != null ? M.vix.vix1d.toFixed(2) : "—"} · 9-day ${M.vix.vix9d != null ? M.vix.vix9d.toFixed(2) : "—"}</span></div>
          <div class="ol-stat"><span class="label">Gamma regime</span><span class="v">${g ? (g.total >= 0 ? "Positive" : "Negative") : "—"}</span><span class="s">${g ? `${money(g.total)} per 1% · flip ${px0(g.flip)}` : "no options data"}</span></div>
          <div class="ol-stat"><span class="label">Call wall · Put wall</span><span class="v">${g ? `${px0(g.callWall)} · ${px0(g.putWall)}` : "—"}</span><span class="s">largest call / put gamma strikes</span></div>
          <div class="ol-stat"><span class="label">ATR (14 days)</span><span class="v">${M.atr14 != null ? M.atr14.toFixed(1) : "—"}</span><span class="s">average SPX daily range, points</span></div>
        </div>
        ${setupsBox(R)}
        <div class="ol-ranges">${R.map(r => rangeCard(r, (P.models || []).find(m => m.h === r.h))).join("") || `<span class="ol-note">No ranges right now (no upcoming SPX expirations in the data).</span>`}</div>
        ${oddsBox(R)}
        <div class="card-head"><h3>ES chart in ${inES ? "ES" : "SPX"} points</h3>
          <div class="ol-ctl">
            <div class="tabs" role="group" aria-label="Chart timeframe">${["15m", "1h", "2h", "4h", "1d"].map(t => `<button type="button" data-oltf="${t}" aria-pressed="${t === tf}">${t === "1d" ? "Daily" : t}</button>`).join("")}</div>
            <div class="tabs" role="group" aria-label="Zoom"><button type="button" data-olzoom="out" aria-label="Show more bars">−</button><button type="button" data-olzoom="in" aria-label="Show fewer bars">+</button></div>
            <label><input type="checkbox" id="olDay" ${showDay ? "checked" : ""}> Day levels &amp; pivots</label>
          </div></div>
        <div class="ol-legend" id="olLegend"></div>
        <div class="ol-chart" id="olChart"></div>
        <div class="ol-split">
          <div style="display:grid;gap:8px;align-content:start;min-width:0"><div class="card-head"><h3>Gamma exposure by strike</h3><span class="ol-note">${g ? esc(g.asOf ? "options as of " + g.asOf.slice(11, 16) + " UTC" : "") : ""}</span></div>
            <div class="ol-legend"><span><i class="box" style="background:var(--pos)"></i>Positive (calls)</span><span><i class="box" style="background:var(--neg)"></i>Negative (puts)</span><span><i style="background:var(--ink)"></i>Spot</span><span><i style="background:var(--muted)"></i>Flip</span></div>
            <div class="ol-chart" id="olGex"></div></div>
          <div style="display:grid;gap:8px;align-content:start;min-width:0"><h3>Key levels</h3>
            <div class="scroll" style="max-height:330px;overflow-y:auto"><table><thead><tr><th class="r">${inES ? "ES" : "SPX"}</th><th>Level</th><th class="r">Away</th></tr></thead><tbody>
            ${levelList().map(l => `<tr><td class="num r">${px(l.p)}</td><td><b>${esc(l.name)}</b><div class="ol-note">${esc(l.detail)}</div></td><td class="num r">${pts(l.p - M.spot)}</td></tr>`).join("")}
            </tbody></table></div>${levelStatsBox()}</div>
        </div>
      </div></details>
      ${trackRecord(P)}
      ${newsBlock()}`;
    wire(el);
    if (open) drawCharts();
  }

  // How the range was built and how it held up when tested day by day (market.json modelCheck)
  function modelNote(r){
    const c = M.modelCheck && M.modelCheck[r.h === 1 ? "oneDay" : "twoDay"];
    const how = r.unit ? (r.h === 1 && r.unit === "VIX1D" ? "Range = the move VIX1D priced at the close before, sized by how far SPX really went from the open." :
      `Range = the move ${esc(r.unit)} priced, widened or narrowed by recent realized volatility, the VIX term structure, the gap and scheduled news.`) : "Widths use how big moves really were vs. implied.";
    return how + (c ? ` Tested day by day on the last ${c.days} days: the 68% range held ${c.cov68}% of the time, the 84% range ${c.cov84}%.` : "");
  }
  // A prediction locks with the last update before the open; say so when that update was hours old (no pre-market run).
  function staleNote(r){
    const gap = (Date.parse(r.lockAt || 0) - Date.parse(r.made || 0)) / 36e5;
    if (!(gap >= 3) || Date.now() < Date.parse(r.lockAt || 0)) return "";
    return ` · <span style="color:var(--warn)">locked on data from ${Math.round(gap)} h before the open</span>`;
  }
  function rangeCard(r, m){
    const scored = m && m.n ? `${m.n} scored · avg miss ${m.mae.toFixed(1)} pts (last-price guess ${m.maeRaw.toFixed(1)}) · inside 68%: ${m.hit68}%` : "No scored predictions yet: the first is scored after its target day closes.";
    const tuned = m && m.n >= 8 ? ` · tuned: pull ${Math.round(m.w * 100)}%, bias ${pts(m.b)}` : "";
    return `<div class="ol-range">
      <div class="card-head"><span class="label">${esc(r.label)} · ${esc(dayLabel(r.exp))} close</span><span class="tag">1σ ±${r.sigma.toFixed(0)} pts</span></div>
      <div class="big">${px(r.center)}</div>
      <div class="row"><span>Likely (68%)</span><span>${px(r.r68[0])} – ${px(r.r68[1])}</span></div>
      <div class="row"><span>Wide (${OB(r).p}%)</span><span>${px(OB(r).b[0])} – ${px(OB(r).b[1])}</span></div>
      <div class="row muted"><span>${r.straddle != null ? `ATM straddle ${r.straddle.toFixed(2)} · IV ${r.atmIv.toFixed(1)}%` : `No option prices (${esc(M.chain && M.chain.source !== "cboe" ? (M.chain.source === "tastytrade" ? "tastytrade: " : "Tradier: ") + (M.chain.error || "no data") : "CBOE blocks the data job; add a Tradier token")}): no straddle, spreads, butterfly or GEX`}</span><span>${r.magnet != null ? `gamma magnet ${px0(r.magnet)}` : ""}</span></div>
      ${r.reach84 ? `<div class="row"><span>All day (84% each)</span><span>high under ${px0(r.reach84[1])} · low above ${px0(r.reach84[0])}</span></div>` : ""}
      <div class="ol-note">${modelNote(r)} Typical miss of a last-price guess: ${m ? m.baseline.toFixed(0) : "—"} pts.</div>
      <div class="ol-note">${esc(scored + tuned)}</div></div>`;
  }

  /* News & events: what's scheduled in the next three weeks, and how SPX has behaved on each kind of day. */
  function newsBlock(){
    const E = M.events; if (!E) return "";
    const today = new Date().toLocaleDateString("en-CA", {timeZone: "America/New_York"});
    const soon = (E.upcoming || []).filter(e => e.d <= new Date(Date.now() + 21 * 864e5).toISOString().slice(0, 10) && e.d >= today);
    const byDay = [...new Set(soon.map(e => e.d))].map(d => `<div class="ol-tr ol-news"><div class="d"><b>${esc(dayLabel(d))}</b></div><div class="p">${soon.filter(e => e.d === d).map(e => `<div class="ol-nev">${evBadge(e)}<span class="ol-note">${esc(e.label)}</span></div>`).join("")}</div></div>`).join("");
    const st = E.study || {}, T = st.types || {}, q = st.quiet;
    const vs = r => r == null ? "—" : Math.abs(r - 1) < 0.03 ? "about as priced" : `${Math.round(Math.abs(r - 1) * 100)}% ${r > 1 ? "bigger" : "smaller"}`;
    const order = ["FOMC", "MINUTES", "CPI", "NFP", "PPI", "PCE", "GDP", "VIXEXP", "OPEX", "QUAD"];
    const rows = order.filter(t => T[t]).map(t => { const v = T[t];
      return `<div class="ol-tr ol-st"><div class="d"><b>${esc(v.name)}</b> <span class="ol-note">${v.n} days</span></div>
        <div class="p"><span class="lab">Moves</span><b>${v.avgMove.toFixed(0)} pts</b> <span class="ol-note">close to close · day range ${v.avgRange.toFixed(0)} pts · closed up ${v.up}%</span></div>
        <div class="m"><span class="lab">vs. priced</span><b>${esc(vs(v.r68))}</b> <span class="ol-note">tails (${v.r84 != null ? 84 : 90}%): ${esc(vs(v.r84 ?? v.r90))}</span></div>
        <div class="o"><span class="lab">Range</span><b>${v.f68 && Math.abs(v.f68 - 1) >= 0.02 ? (v.f68 > 1 ? "+" : "−") + Math.round(Math.abs(v.f68 - 1) * 100) + "%" : "no change"}</b> <span class="ol-note">${v.test ? `last year: ${v.test.plain68}% → ${v.test.adj68}% inside (${v.test.n} days)` : "range applied"}</span></div></div>`; }).join("");
    const open = LS("news") === "1";
    return `<details class="ol-news-d" ${open ? "open" : ""}><summary><span class="chev"><span class="more">News &amp; events${soon.length ? ` (${soon.length} in the next 3 weeks)` : ""}</span><span class="less">Hide news &amp; events</span></span></summary>
      <div class="ol-body">
        <h3>Coming up (next 3 weeks)</h3>
        ${byDay ? `<div class="ol-trs">${byDay}</div>` : `<span class="ol-note">No scheduled market-moving news in the next 3 weeks.</span>`}
        <h3>How SPX moved on news days (last ${st.all ? Math.round(st.all.n / 250) : 3} years)</h3>
        <div class="ol-note">An average day: SPX closed ${st.all ? st.all.avgMove.toFixed(0) : "—"} pts from the day before, with a ${st.all ? st.all.avgRange.toFixed(0) : "—"}-pt high–low range${q ? `; quiet days (no scheduled news): ${q.avgMove.toFixed(0)} pts and ${q.avgRange.toFixed(0)} pts` : ""}. "vs. priced" compares the actual close-to-close move with what options (VIX1D) priced the evening before. "Range applied" is how much the 1DTE/2DTE ranges change on that kind of day, after shrinking small samples toward no change; "last year" checks that against the most recent year, which the fit didn't use.</div>
        <div class="ol-trs"><div class="ol-tr ol-trh"><div class="d label">Day type</div><div class="p label">Moves</div><div class="m label">vs. priced</div><div class="o label">Range applied</div></div>${rows}</div>
        <div class="ol-note">Unscheduled news (geopolitics, surprise Fed speeches, big company news) can't be in this calendar and is the main reason closes land outside the ranges.</div>
      </div></details>`;
  }

  /* Its own dropdown: every prediction next to what the market did that day (close, high, low). */
  // During the session: where SPX likely closes today, from the current price and the time left (see update-market.mjs)
  function restCard(){
    const r = M.restOfDay; if (!r || Date.now() - Date.parse(r.at) > 75 * 60e3) return "";
    const st = ((M.predictions || {}).rodStats || []).find(x => x.hour === Math.floor((16 * 60 - r.minsLeft) / 60));
    const t = new Date(r.at).toLocaleTimeString("en-US", {hour: "numeric", minute: "2-digit", timeZone: "America/New_York"});
    return `<div class="ol-mini ol-rest">
      <div class="ol-mini-h"><span class="label">Today → 4:00 PM close</span><span class="muted">84%: ${px0(r.r84[0])}–${px0(r.r84[1])}</span></div>
      <div class="ol-hl"><span>High <b>${px0(r.r68[1])}</b></span><span>Low <b>${px0(r.r68[0])}</b></span><span class="muted">now ${px0(r.spot)}</span></div>
      ${tradeLine(r.trade)}
      <div class="ol-note">68% range from ${esc(t)} ET with ${Math.floor(r.minsLeft / 60)}h ${r.minsLeft % 60}m left. Narrows each hour.${st && st.n >= 5 ? ` Past ${st.n} days at this hour: avg miss ${st.mae.toFixed(0)} pts, 68% held ${st.hit68}%.` : ""}</div></div>`;
  }
  /* ---------- credit spread ideas (market.json r.trade, built in update-market.mjs) ---------- */
  const sp = x => `${x.type} ${x.short}/${x.long}`;
  function tradeLine(T){
    if (!T) return "";
    const ideas = [T.pcs, T.ccs].filter(Boolean);
    if (!ideas.length) return `<div class="ol-lv ol-trade"><span class="label">Spread</span><span class="muted">Skip: ${esc(T.why || "nothing qualifies")}</span></div>`;
    return `<div class="ol-lv ol-trade"><span class="label">${ideas.length === 2 ? "Iron condor" : "Spread"}</span><span>${ideas.map(x => `<b>${sp(x)}</b> <span class="muted">$${x.credit.toFixed(2)} · ${x.pop}% POP</span>`).join(" · ")}</span></div>`;
  }
  function setupsBox(R){
    const rows = [], rd = M.restOfDay && Date.now() - Date.parse(M.restOfDay.at) < 75 * 60e3 ? M.restOfDay : null;
    if (rd && rd.trade) rows.push(["Today (0DTE)", rd.trade]);
    R.forEach(r => r.trade && rows.push([`${r.label} · ${dayLabel(r.exp).replace(/^\w+, /, "")}`, r.trade]));
    if (!rows.length) return "";
    const all = rows.flatMap(([when, T]) => [T.pcs, T.ccs].filter(Boolean).map(x => ({ when, ...x })));
    const best = all.slice().sort((a, b) => b.ev - a.ev)[0];
    // from 12:00 pm CT the setups are locked for the rest of the session (owner's rule); `now` = the spread's current mid
    const lockedAt = rows.map(([, T]) => T.locked).find(Boolean);
    const lockTxt = lockedAt ? `Locked for the rest of the session at 12:00 pm CT (suggestion as of ${new Date(lockedAt).toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" })} CT). Credits shown are from then.` : "";
    const nowTxt = x => x.now != null ? ` · now $${x.now.toFixed(2)}` : "";
    // other setups (iron butterfly, double diagonal): shown only when the model gives them a positive expected value
    // Owner's rule (Nov 2026): skip anything unproven. Other setups are still made and graded in the background, but only
    // shown once that kind has 20+ graded results that made money at the realistic fill.
    const STATS = (M.predictions && M.predictions.tradeStats) || [];
    const proven = x => { const st = STATS.find(r => r.label.startsWith(x.type === "IB" ? "Iron butterfly" : "Double diagonal")); return !!st && st.ideas >= 20 && (st.pnlFill ?? st.pnl) > 0; };
    const otherTxt = T0 => flyHtml(T0) + otherHtml({...T0, other: (T0.other || []).filter(x => x.type !== "IB" && proven(x))});
    // Butterfly (owner's request, Nov 2026): always shown with the suggestions and locked with them at 12 pm CT. Priced as an
    // iron butterfly (a credit); the same strikes as a put or call butterfly cost the wing width minus that credit.
    const flyHtml = T => (T.other || []).filter(x => x.type === "IB").map(x => { const lo = x.center - (x.wDn ?? x.width), hi = x.center + (x.wUp ?? x.width), strikes = `${lo}/${x.center}/${hi}`;
      // the same position as a one-type butterfly: puts when the upper wing is the short one (up trend), calls for a down trend
      const near = x.trend === "down" ? (x.wDn ?? x.width) : (x.wUp ?? x.width), alt = near - x.credit, kind = x.trend === "down" ? "call" : "put";
      const zone = x.be[0] == null ? `no loss if SPX closes below ${x.be[1].toFixed(0)}; the risk is a rise through ${hi}` : x.be[1] == null ? `no loss if SPX closes above ${x.be[0].toFixed(0)}; the risk is a drop through ${lo}` : `profit if SPX closes between ${x.be[0].toFixed(0)} and ${x.be[1].toFixed(0)}`;
      return `<div class="ol-other"><span class="label">${x.trend ? `Broken-wing butterfly · market moving ${x.trend}` : "Butterfly"}${T.locked ? " · locked" : ""}</span>
      <div><b>${strikes}</b> · iron butterfly for $${x.credit.toFixed(2)} credit <span class="ol-note">(fill ${x.natural.toFixed(2)}${x.now != null ? ` · now $${x.now.toFixed(2)}` : ""})</span></div>
      <div class="ol-note">Same trade as a ${strikes} ${kind} butterfly for a $${Math.abs(alt).toFixed(2)} ${alt > 0 ? "debit" : "credit"} · ${zone}, most profit at ${x.center}</div>
      <div class="ol-note">${x.pop}% chance of profit · max profit $${(x.credit * 100).toFixed(0)} · max loss $${x.maxLoss.toFixed(0)} · model expects <span class="${x.ev >= 0 ? "gain" : "loss"}">${x.ev >= 0 ? "+" : "−"}$${Math.abs(x.ev).toFixed(0)}</span>${x.ev < 0 ? " (model says skip)" : ""}</div></div>`; }).join("");
    const otherHtml = T => (T.other || []).length ? `<div class="ol-other"><span class="label">Other setups</span>${T.other.map(x => `<div><b>${esc(x.label)}</b> · $${x.credit.toFixed(2)} <span class="ol-note">(fill ${x.natural.toFixed(2)})</span></div><div class="ol-note">${x.pop}% chance of profit · expected <span class="gain">+$${x.ev.toFixed(0)}</span> · max loss $${x.maxLoss.toFixed(0)}${x.type === "DD" ? " · the later legs are valued with today's IV, an estimate" : x.be ? ` · profit between ${x.be[0].toFixed(0)} and ${x.be[1].toFixed(0)}` : ""}</div>`).join("")}</div>` : "";
    const line = (when, x) => `<tr><td>${esc(when)}</td><td><b>${sp(x)}</b>${x.delta ? `<div class="ol-note">Δ ${x.delta.toFixed(2)}${x.outside84 === false ? " · inside our 84%" : ""}</div>` : ""}</td><td class="num r">$${x.credit.toFixed(2)}<div class="ol-note">fill ${x.natural.toFixed(2)}${nowTxt(x)}</div></td><td class="num r">${x.pop}%</td><td class="num r">${x.pTouch}%</td><td class="num r ${x.ev >= 0 ? "gain" : "loss"}">${x.ev >= 0 ? "+" : "−"}$${Math.abs(x.ev).toFixed(0)}</td><td class="num r">$${x.maxLoss.toFixed(0)}</td></tr>`;
    return `<div class="ol-setups"><div class="card-head"><h3>Suggested setups</h3><span class="ol-note">credit ≥ $0.80 or skip · 1DTE/2DTE: your rule (0.07 Δ short, 20 wide) · today: short outside the 84% range · locked from 12 pm CT</span></div>
      ${lockTxt ? `<div class="ol-note ol-locked">🔒 ${lockTxt}</div>` : ""}
      ${best ? `<div class="ol-best">${best.ev >= 0 ? "Best idea" : "Least bad"}: <b>${esc(best.when)} ${sp(best)}</b> for $${best.credit.toFixed(2)} · ${best.pop}% chance of profit · ${best.pTouch}% chance the short strike gets touched · expected ${best.ev >= 0 ? "+" : "−"}$${Math.abs(best.ev).toFixed(0)} per spread${best.ev < 0 ? ". The premium is below what the model thinks the risk is worth: skip or size down." : "."}</div>` : `<div class="ol-best">Nothing qualifies right now: no spread outside the 84% range pays $0.80. Skip.</div>`}
      <div class="ol-setcards">${rows.map(([when, T]) => { const ideas = [T.pcs, T.ccs].filter(Boolean);
        return `<div class="ol-setcard"><span class="label">${esc(when)}${T.rule ? ` · ${esc(T.rule)}` : ""}</span>${ideas.length ? ideas.map(x => `<div><b>${sp(x)}</b> · $${x.credit.toFixed(2)} <span class="ol-note">(fill ${x.natural.toFixed(2)}${x.delta ? ` · Δ ${x.delta.toFixed(2)}` : ""}${x.outside84 === false ? " · inside our 84% range" : ""}${nowTxt(x)})</span></div><div class="ol-note">${x.pop}% chance of profit · ${x.pTouch}% touch · expected <span class="${x.ev >= 0 ? "gain" : "loss"}">${x.ev >= 0 ? "+" : "−"}$${Math.abs(x.ev).toFixed(0)}</span> · max loss $${x.maxLoss.toFixed(0)}</div>`).join("")
          + (T.ic ? `<div class="ol-note">Both = iron condor $${T.ic.credit.toFixed(2)}, expected ${T.ic.ev >= 0 ? "+" : "−"}$${Math.abs(T.ic.ev).toFixed(0)}</div>` : "") : `<div class="ol-note">Skip: ${esc(T.why || "nothing qualifies")}</div>`}${otherTxt(T)}</div>`; }).join("")}</div>
      <div class="scroll ol-settable"><table><thead><tr><th>Expires</th><th>Spread</th><th class="r">Credit</th><th class="r">POP</th><th class="r">Touch</th><th class="r">Exp. value</th><th class="r">Max loss</th></tr></thead><tbody>
      ${rows.map(([when, T]) => { const ideas = [T.pcs, T.ccs].filter(Boolean); return ideas.length ? ideas.map(x => line(when, x)).join("") + (T.ic ? `<tr><td></td><td class="ol-note" colspan="6">Both together = iron condor for $${T.ic.credit.toFixed(2)} (expected ${T.ic.ev >= 0 ? "+" : "−"}$${Math.abs(T.ic.ev).toFixed(0)}, max loss $${T.ic.maxLoss.toFixed(0)})</td></tr>` : "") : `<tr><td>${esc(when)}</td><td colspan="6" class="ol-note">Skip: ${esc(T.why || "nothing qualifies")}</td></tr>`; }).join("")}
      </tbody></table></div>
      <div class="ol-note">Credit = mid price (fill = sell at the bid, buy at the ask). POP = chance SPX closes on the safe side of the break-even. Expected value and odds come from the same 500-day distribution as the ranges. Delayed CBOE quotes: check live prices before trading. A study aid, not advice.</div></div>`;
  }

  /* ---------- strike odds ----------
     From the last 500 days of moves measured in the same units as today's range (market.json dist): the chance the
     close lands below/above a strike, and the chance price trades through it during the session(s) ("touch"). */
  const cdf = (pc, x, step) => { const n = pc.length - 1; if (x <= pc[0]) return 0; if (x >= pc[n]) return 1;
    let i = 0; while (i < n - 1 && pc[i + 1] < x) i++; return Math.min(1, (i + (x - pc[i]) / ((pc[i + 1] - pc[i]) || 1e-9)) * step); };
  const pctTxt = p => p < 0.01 ? "<1%" : p > 0.99 ? ">99%" : Math.round(p * 100) + "%";
  function strikeOdds(K){
    const out = [], D = M.dist || {};
    const rd = M.restOfDay, cal = rd && M.rodCal && M.rodCal[rd.hour];
    if (rd && cal && cal.abs && Date.now() - Date.parse(rd.at) < 75 * 60e3){
      const beyond = 0.5 * (1 - cdf(cal.abs, Math.abs(K - rd.spot) / rd.sigma, 0.05));
      out.push({ when: "Today (to 4 pm)", below: K < rd.spot ? beyond : 1 - beyond, touch: Math.min(1, 2 * beyond), approx: true });
    }
    for (const r of M.ranges || []){ const d = D[r.h]; if (!d) continue;
      const below = cdf(d.close, (K - r.center) / r.sigma, 0.01);
      const touch = K < r.spot ? 1 - cdf(d.dn, (r.spot - K) / r.sigma, 0.01) : 1 - cdf(d.up, (K - r.spot) / r.sigma, 0.01);
      out.push({ when: `${r.label} · ${dayLabel(r.exp).replace(/^\w+, /, "")}`, below, touch }); }
    return out;
  }
  function oddsRows(){
    const raw = (LS("strikes") || defaultStrikes()).split(/[ ,]+/).map(Number).filter(v => isFinite(v) && v > 0).slice(0, 4);
    return raw.flatMap(k => strikeOdds(k - off()).map((o, i) => `<tr><td class="num">${i ? "" : `<b>${Math.round(k)}</b>`}</td><td>${esc(o.when)}</td><td class="num r">${pctTxt(o.below)}</td><td class="num r">${pctTxt(1 - o.below)}</td><td class="num r">${o.approx ? "≈" : ""}${pctTxt(o.touch)}</td></tr>`)).join("")
      || `<tr><td colspan="5" class="ol-note">Type one or more strikes above.</td></tr>`;
  }
  function defaultStrikes(){ const r = (M.ranges || [])[0]; if (!r) return ""; const o = off(); return `${Math.floor((r.r84[0] + o) / 25) * 25}, ${Math.ceil((r.r84[1] + o) / 25) * 25}`; }
  function oddsBox(R){
    if (!R.length || !M.dist) return "";
    return `<div class="ol-odds"><div class="card-head"><h3>Strike odds</h3><label class="ol-note" style="display:flex;gap:6px;align-items:center">Strikes <input id="olK" inputmode="decimal" value="${esc(LS("strikes") || defaultStrikes())}" style="width:130px;font:inherit;padding:5px 8px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--ink)"></label></div>
      <div class="scroll"><table><thead><tr><th>Strike</th><th>Expires</th><th class="r">Close below</th><th class="r">Close above</th><th class="r">Touch</th></tr></thead><tbody id="olOdds">${oddsRows()}</tbody></table></div>
      <div class="ol-note">From the last 500 days of moves sized like today's range. Touch = trades through the strike between the lock-time open and that day's close (2DTE: both sessions). Today's touch is estimated as twice the finish odds. Not a price for the option; a study aid.</div></div>`;
  }
  // How our levels held vs round numbers (market.json levelStats; scored after each session)
  function levelStatsBox(){
    const S = M.levelStats; const NM = { swing: "Swing highs/lows", gex: "GEX walls / flip", day: "Prior day high/low/close", pivot: "Pivots", overnight: "Overnight high/low" };
    if (!S || !S.sessions) return `<div class="ol-note" style="margin-top:8px">How these levels hold is scored after each session against round numbers (every 25 pts); the first results appear after the next close.</div>`;
    return `<h3 style="margin-top:10px">How the levels held (last ${S.sessions} session${S.sessions === 1 ? "" : "s"})</h3>
      <div class="scroll"><table><thead><tr><th>Level type</th><th class="r">Tested</th><th class="r">Held</th></tr></thead><tbody>
      ${S.groups.map(g => `<tr><td>${esc(NM[g.g] || g.g)}</td><td class="num r">${g.tested}</td><td class="num r">${g.rate == null ? "—" : g.rate + "%"}</td></tr>`).join("")}
      <tr><td class="muted">Round numbers (baseline)</td><td class="num r">${S.round.tested}</td><td class="num r">${S.round.rate == null ? "—" : S.round.rate + "%"}</td></tr></tbody></table></div>
      <div class="ol-note">Tested = SPX came within 2 pts. Held = it went no more than 12 pts through and closed back on its side. A level type earns its place only if it holds more often than round numbers.${S.sessions < 20 ? " Too few sessions yet to judge." : ""}</div>`;
  }
  // the spread suggested at lock time and how it did (graded at expiration, 1 contract, mid credit)
  function sugLine(r){
    const T = r.trade; if (!T) return "";
    const ideas = [T.pcs, T.ccs].filter(Boolean);
    const one = x => { const res = x.result; return `<b>${x.type} ${x.short}/${x.long}</b> $${x.credit.toFixed(2)}${res ? ` → <span class="${res.pnl > 0 ? "gain" : "loss"}">${res.pnl > 0 ? "✓ +" : "✗ −"}$${Math.abs(res.pnl).toFixed(0)}</span>${res.touched ? " · touched" : ""}` : ""}`; };
    return `<div class="ol-sug"><span class="lab">Suggested</span>${ideas.length ? ideas.map(one).join(" · ") : `<span class="ol-note" style="display:inline;padding-left:0">skip (${esc(T.why || "nothing qualified")})</span>`}</div>`;
  }
  // every butterfly suggested at a lock, with how it finished (1 contract, held to expiration)
  function flyRecord(P){
    const rows = (P.recent || []).flatMap(r => ((r.trade || {}).other || []).filter(x => x.type === "IB").map(x => ({ r, x }))).reverse();
    if (!rows.length) return "";
    const done = rows.filter(o => o.x.result), net = done.reduce((a, o) => a + o.x.result.pnl, 0), wins = done.filter(o => o.x.result.pnl > 0).length;
    const usd = v => `${v >= 0 ? "+" : "−"}$${Math.abs(v).toFixed(0)}`;
    return `<h3 style="margin-top:6px">Butterfly history</h3>
      <div class="ol-note">${done.length ? `${done.length} finished · ${wins} made money · net <b class="${net >= 0 ? "gain" : "loss"}">${usd(net)}</b> at the mid credit (1 contract each, held to expiration)` : "None finished yet."}</div>
      <div class="scroll"><table><thead><tr><th>Expired</th><th>Butterfly</th><th class="r">Credit</th><th class="r">SPX close</th><th class="r">Off center</th><th class="r">Result</th><th class="r">At fill</th></tr></thead><tbody>
      ${rows.map(({ r, x }) => { const z = x.result;
        return `<tr><td>${esc(dayLabel(r.target).replace(/^\w+, /, ""))} <span class="ol-note" style="display:inline">${r.h}DTE</span></td><td class="num">${x.center - (x.wDn ?? x.width)}/${x.center}/${x.center + (x.wUp ?? x.width)}${x.trend ? `<div class="ol-note">broken wing, ${x.trend} trend</div>` : ""}</td><td class="num r">$${x.credit.toFixed(2)}</td>
          <td class="num r">${z ? z.close.toFixed(0) : "—"}</td><td class="num r">${z ? Math.abs(z.close - x.center).toFixed(0) : "—"}</td>
          <td class="num r ${z ? (z.pnl >= 0 ? "gain" : "loss") : ""}">${z ? usd(z.pnl) : "open"}</td><td class="num r ${z ? ((z.pnlFill ?? z.pnl) >= 0 ? "gain" : "loss") : ""}">${z ? usd(z.pnlFill ?? z.pnl) : ""}</td></tr>`; }).join("")}
      </tbody></table></div>
      <div class="ol-note">A butterfly wins when SPX closes near the center strike and loses the most when it closes beyond a wing. The center is our predicted close, which is no better than the last price, so big-move days hit it hardest.</div>`;
  }
  function tradeRecord(P){
    const S = P.tradeStats || []; if (!S.length) return `<div class="ol-note">Suggested spreads are kept at each lock (and each hour for 0DTE) and graded at expiration; the first grades appear after the next close.</div>`;
    return `<h3 style="margin-top:6px">How the suggested spreads did (1 contract each, held to expiration)</h3>
      <div class="scroll"><table><thead><tr><th>Kind</th><th class="r">Spreads</th><th class="r">Won</th><th class="r">Touched</th><th class="r">Net at mid</th><th class="r">Net at fill</th><th class="r">Worst</th><th class="r">Skipped</th></tr></thead><tbody>
      ${S.map(x => `<tr><td>${esc(x.label)}</td><td class="num r">${x.ideas}</td><td class="num r">${x.ideas ? Math.round(x.wins / x.ideas * 100) + "%" : "—"}</td><td class="num r">${x.touched}</td><td class="num r ${x.pnl >= 0 ? "gain" : "loss"}">${x.pnl >= 0 ? "+" : "−"}$${Math.abs(x.pnl).toFixed(0)}</td><td class="num r ${(x.pnlFill ?? x.pnl) >= 0 ? "gain" : "loss"}">${x.pnlFill == null ? "—" : (x.pnlFill >= 0 ? "+" : "−") + "$" + Math.abs(x.pnlFill).toFixed(0)}</td><td class="num r">${x.worst == null ? "—" : (x.worst >= 0 ? "+" : "−") + "$" + Math.abs(x.worst).toFixed(0)}</td><td class="num r">${x.skipped}</td></tr>`).join("")}
      </tbody></table></div><div class="ol-note">Mid = the mid credit shown when suggested; fill = selling at the bid and buying at the ask (real fills land between the two). Fees and early exits aren't included. At ~95% chance of profit about 1 in 20 spreads loses close to the max (~$1,900 on 20 wide), so a few dozen wins say little until that first loss is in.</div>`;
  }
  function restRecord(P){
    const S = P.rodStats || []; if (!S.length) return `<div class="ol-note">Rest-of-day forecasts (one kept each hour of the session) are scored at the close; the first scores appear after today's close.</div>`;
    const hr = h => h === 9 ? "9:30" : h < 12 ? `${h}:00 AM` : h === 12 ? "12:00 PM" : `${h - 12}:00 PM`;
    return `<h3 style="margin-top:6px">Rest of day, by time of the forecast</h3>
      <div class="scroll"><table><thead><tr><th>Made at (ET)</th><th class="r">Days</th><th class="r">Avg miss</th><th class="r">68% held</th><th class="r">84% held</th></tr></thead><tbody>
      ${S.map(x => `<tr><td>${hr(x.hour)}</td><td class="num r">${x.n}</td><td class="num r">${x.mae.toFixed(1)}</td><td class="num r">${x.hit68}%</td><td class="num r">${x.hit84}%</td></tr>`).join("")}
      </tbody></table></div>`;
  }
  function trackRecord(P){
    const all = (P.recent || []), done = all.filter(r => r.actual).slice().reverse(), pending = all.filter(r => !r.actual);
    const models = (P.models || []).filter(m => m.n);
    // how far a correctly calibrated range's hit rate can stray by chance at this sample size (90% of the time)
    const band = (p, n) => { const d = 1.645 * Math.sqrt(p * (1 - p) / n) * 100; return `${Math.max(0, Math.round(p * 100 - d))}–${Math.min(100, Math.round(p * 100 + d))}%`; };
    const head = models.length ? models.map(m => `${m.h}DTE: ${m.n} scored · avg miss ${m.mae.toFixed(1)} pts (last-price guess ${m.maeRaw.toFixed(1)}) · close inside 68% range ${m.hit68}% ${m.hit84 != null ? ` · inside 84% ${m.hit84}%` : ""}${m.n < 60 ? ` <span class="ol-note" style="display:inline">(too early to judge: with ${m.n} days a correct range lands anywhere in ${band(0.68, m.n)} / ${band(0.84, m.n)})</span>` : ""}`).join("<br>")
      : "Nothing scored yet. The first prediction is scored after its target day closes.";
    const row = r => {
      const day = `<div class="d"><b>${esc(dayLabel(r.target))}</b> <span class="ol-note">${r.h}DTE${r.actual ? "" : " · " + (Date.now() < Date.parse(r.lockAt || 0) ? "still updating" : "locked")}${staleNote(r)}</span>${(r.events || []).length ? `<div class="ol-evs" style="margin-top:3px">${r.events.map(t => evBadge({type: t, time: ""})).join("")}</div>` : ""}</div>`;
      const pred = `<div class="p"><span class="lab">Predicted</span><b>${px(r.center)}</b> <span class="ol-note">68% ${px0(r.r68[0])}–${px0(r.r68[1])} · ${OB(r).p}% ${px0(OB(r).b[0])}–${px0(OB(r).b[1])}</span></div>`;
      if (!r.actual) return `<div class="ol-tr">${day}${pred}<div class="m"><span class="lab">Market</span><span class="ol-note" style="display:inline;padding-left:0">waiting for the close</span></div><div class="o"></div>${sugLine(r)}</div>`;
      const ob = OB(r), held = r.actual.h <= ob.b[1] && r.actual.l >= ob.b[0];
      const mkt = `<div class="m"><span class="lab">Market</span><b>Close ${px(r.actual.c)}</b> <span class="ol-note">High ${px0(r.actual.h)} · Low ${px0(r.actual.l)} · ${held ? `day stayed inside ${ob.p}%` : `day traded outside ${ob.p}%`}</span></div>`;
      // pass/fail for each band on its own line: ✓ the close landed inside it, ✗ it missed
      const mark = (ok, p) => `<span class="ol-pf ${ok ? "pass" : "fail"}">${ok ? "✓" : "✗"} ${p}%</span>`;
      const res = `<div class="o"><b>${pts(r.err)}</b><span class="ol-pfs">${mark(!!r.in68, 68)}${mark(!!(r.r84 ? r.in84 : r.in90), r.r84 ? 84 : 90)}</span></div>`;
      return `<div class="ol-tr">${day}${pred}${mkt}${res}${sugLine(r)}</div>`;
    };
    const open = LS("track") === "1", n = done.length;
    return `<details class="ol-track" ${open ? "open" : ""}><summary><span class="chev"><span class="more">Prediction track record${n ? ` (${n} scored)` : ""}</span><span class="less">Hide prediction track record</span></span></summary>
      <div class="ol-body">
        <div class="ol-note" style="font-size:13px">${head}</div>
        <div class="ol-note">Each range keeps updating until it locks (1DTE at the target day's 9:30 am open, 2DTE at the open the day before), then it's scored against that day's SPX close. Miss = actual close − predicted center.</div>
        ${all.length ? `<div class="ol-trs"><div class="ol-tr ol-trh"><div class="d label">Day</div><div class="p label">Predicted</div><div class="m label">Market</div><div class="o label">Off by</div></div>
          ${pending.slice().reverse().map(row).join("")}${done.map(row).join("")}</div>` : ""}
        ${tradeRecord(P)}
        ${flyRecord(P)}
        ${restRecord(P)}
      </div></details>`;
  }

  function wire(el){
    el.querySelectorAll("[data-olretry]").forEach(a => a.addEventListener("click", ev => { ev.preventDefault(); ev.stopPropagation(); a.textContent = "loading…"; load(); }));
    const det = el.querySelector("details");
    det.addEventListener("toggle", () => { LSset("open", det.open ? "1" : "0"); if (det.open && M) drawCharts(); });
    const tr = el.querySelector("details.ol-track"); if (tr) tr.addEventListener("toggle", () => LSset("track", tr.open ? "1" : "0"));
    const nw = el.querySelector("details.ol-news-d"); if (nw) nw.addEventListener("toggle", () => LSset("news", nw.open ? "1" : "0"));
    el.querySelectorAll("[data-oltf]").forEach(b => b.addEventListener("click", () => { tf = b.dataset.oltf; zoom = 1; LSset("tf", tf); el.querySelectorAll("[data-oltf]").forEach(x => x.setAttribute("aria-pressed", x === b)); drawCharts(); }));
    el.querySelectorAll("[data-olzoom]").forEach(b => b.addEventListener("click", () => { zoom = Math.max(0.35, Math.min(3, zoom * (b.dataset.olzoom === "in" ? 0.7 : 1.4))); drawCharts(); }));
    const es = el.querySelector("#olES"); if (es) es.addEventListener("change", () => { inES = es.checked; LSset("es", inES ? "1" : "0"); render(); });
    const dy = el.querySelector("#olDay"); if (dy) dy.addEventListener("change", () => { showDay = dy.checked; LSset("day", showDay ? "1" : "0"); drawCharts(); });
    const k = el.querySelector("#olK"); if (k) k.addEventListener("input", () => { LSset("strikes", k.value); const t = el.querySelector("#olOdds"); if (t) t.innerHTML = oddsRows(); });
  }

  function drawCharts(){ drawPrice(); drawGex(); }

  function drawPrice(){
    const box = document.getElementById("olChart"); if (!box || !M) return;
    const all = M.bars[tf] || []; if (!all.length){ box.innerHTML = `<div class="ol-note">No ${esc(tf)} bars yet.</div>`; return; }
    const W = Math.max(320, box.clientWidth || 700), phone = W < 560;
    const closes = all.map(b => b[4]), e20 = ema(closes, 20), e50 = ema(closes, 50), e200 = ema(closes, 200), rs = rsi(closes);
    const intraday = tf === "15m" || tf === "1h", vw = intraday ? vwap(all) : null;
    const want = Math.round((phone ? 70 : {"15m": 150, "1h": 140, "2h": 130, "4h": 130, "1d": 150}[tf]) * zoom);
    const n = Math.min(all.length, Math.max(20, want)), s0 = all.length - n, bars = all.slice(s0);
    const r1 = (M.ranges || [])[0];
    const ml = phone ? 36 : 44, mr = phone ? 88 : 132, mt = 10, H = phone ? 300 : 380, rsiH = 70, gap = 26, mb = tf === "1d" ? 22 : 36;
    const futW = r1 ? Math.max(28, (W - ml - mr) * 0.08) : 0, plotW = W - ml - mr - futW;
    let lo = Math.min(...bars.map(b => b[3])), hi = Math.max(...bars.map(b => b[2]));
    const r1o = r1 ? OB(r1).b : null;
    if (r1){ lo = Math.min(lo, r1o[0]); hi = Math.max(hi, r1o[1]); }
    const pad = (hi - lo) * 0.04; lo -= pad; hi += pad;
    const step = plotW / n, X = i => ml + step * (i + 0.5), Y = v => mt + (hi - v) / (hi - lo) * (H - mt);
    const yR = v => H + gap + (100 - v) / 100 * rsiH, total = H + gap + rsiH + mb;
    const o = off(), parts = [];
    // grid + y ticks (solid hairlines)
    const tickStep = niceStep((hi - lo) / 6);
    for (let v = Math.ceil(lo / tickStep) * tickStep; v <= hi; v += tickStep){
      parts.push(`<line x1="${ml}" x2="${ml + plotW + futW}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/>`);
      parts.push(`<text x="${ml - 4}" y="${Y(v) + 4}" text-anchor="end">${Math.round(v + o)}</text>`);
    }
    // 1DTE range band in the space after the last bar
    if (r1){
      const x0 = ml + plotW + 2, w = futW - 4;
      parts.push(`<rect x="${x0}" y="${Y(r1o[1])}" width="${w}" height="${Y(r1o[0]) - Y(r1o[1])}" fill="var(--band2)" rx="3"/>`);
      parts.push(`<rect x="${x0}" y="${Y(r1.r68[1])}" width="${w}" height="${Y(r1.r68[0]) - Y(r1.r68[1])}" fill="var(--band)" rx="3"/>`);
      parts.push(`<line x1="${x0}" x2="${x0 + w}" y1="${Y(r1.center)}" y2="${Y(r1.center)}" stroke="var(--s1)" stroke-width="2"/>`);
      parts.push(`<text x="${x0 + w / 2}" y="${Y(r1o[1]) - 4}" text-anchor="middle">${esc(r1.label)}</text>`);
    }
    // levels (labels in the right gutter, skipped when they would collide)
    const levels = levelList().filter(l => (showDay || l.kind === "res" || l.kind === "sup" || l.kind === "gex" || l.kind === "trader") && l.p > lo && l.p < hi);
    const used = [];
    levels.forEach(l => {
      const y = Y(l.p), col = l.kind === "res" ? "var(--loss)" : l.kind === "sup" ? "var(--gain)" : l.kind === "gex" ? "var(--accent)" : l.kind === "trader" ? "var(--s4)" : "var(--muted)";
      parts.push(`<line x1="${ml}" x2="${ml + plotW + futW}" y1="${y}" y2="${y}" stroke="${col}" stroke-width="${l.kind === "trader" ? 1.5 : 1}" ${l.kind === "trader" ? 'stroke-dasharray="1 3"' : l.kind === "gex" || l.kind === "pivot" || l.kind === "day" || l.kind === "overnight" ? 'stroke-dasharray="4 3"' : ""} opacity=".8"/>`);
      if (used.every(u => Math.abs(u - y) > 12)){ used.push(y);
        let short = l.kind === "trader" ? l.short : l.kind === "res" ? "R" : l.kind === "sup" ? "S" : l.name.replace(" (GEX)", "").replace(/Prior day /, "PD ").replace(/Overnight /, "ON ").replace(/ \(.*\)/, "");
        // phones have a narrow gutter: trader shorthand so the name isn't cut off
        const SH = {"Put wall": "Put W", "Call wall": "Call W", "Gamma flip": "Flip", "PD high": "PDH", "PD low": "PDL", "PD close": "PDC", "ON high": "ONH", "ON low": "ONL"};
        if (phone && SH[short]) short = SH[short];
        parts.push(`<text x="${ml + plotW + futW + 6}" y="${y + 4}" style="fill:var(--ink)">${Math.round(l.p + o)} ${esc(short)}</text>`); }
    });
    // candles
    const bw = Math.max(1, Math.min(9, step * 0.62));
    bars.forEach((b, i) => {
      const up = b[4] >= b[1], col = up ? "var(--gain)" : "var(--loss)", x = X(i);
      parts.push(`<line x1="${x}" x2="${x}" y1="${Y(b[2])}" y2="${Y(b[3])}" stroke="${col}"/>`);
      const yt = Y(Math.max(b[1], b[4])), yb = Y(Math.min(b[1], b[4]));
      parts.push(`<rect x="${x - bw / 2}" y="${yt}" width="${bw}" height="${Math.max(1, yb - yt)}" fill="${col}" rx="${bw > 4 ? 1 : 0}"/>`);
    });
    // indicator lines (2px), with end labels
    const series = [["EMA 20", e20, "var(--s1)"], ["EMA 50", e50, "var(--s2)"], ["EMA 200", e200, "var(--s3)"]];
    if (vw) series.push(["VWAP", vw, "var(--s4)"]);
    series.forEach(([name, arr, col]) => {
      const pts2 = bars.map((b, i) => [X(i), arr[s0 + i]]).filter(p => p[1] != null && p[1] > lo && p[1] < hi);
      if (pts2.length > 1) parts.push(`<path d="${pts2.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + Y(p[1]).toFixed(1)).join("")}" fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round"/>`);
    });
    // RSI pane
    parts.push(`<text x="${ml}" y="${H + gap - 6}">RSI 14</text>`);
    [30, 50, 70].forEach(v => parts.push(`<line x1="${ml}" x2="${ml + plotW}" y1="${yR(v)}" y2="${yR(v)}" stroke="var(--line)"/><text x="${ml - 4}" y="${yR(v) + 4}" text-anchor="end">${v}</text>`));
    const rp = bars.map((b, i) => [X(i), rs[s0 + i]]).filter(p => p[1] != null);
    if (rp.length > 1) parts.push(`<path d="${rp.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + yR(p[1]).toFixed(1)).join("")}" fill="none" stroke="var(--s1)" stroke-width="2"/>`);
    // x labels
    // short two-line labels (date over time) spaced so they never touch: "Oct 6" / "2 PM"
    const slots = Math.max(2, Math.min(n, Math.floor(plotW / 60)));
    for (let j = 0; j < slots; j++){
      const i = Math.min(n - 1, Math.round((j + 0.5) * n / slots - 0.5)), d = new Date(bars[i][0] * 1000);
      if (tf === "1d"){ parts.push(`<text x="${X(i)}" y="${total - 6}" text-anchor="middle">${esc(nyMD.format(d))}</text>`); continue; }
      parts.push(`<text x="${X(i)}" y="${total - 20}" text-anchor="middle">${esc(nyMD.format(d))}</text><text x="${X(i)}" y="${total - 6}" text-anchor="middle">${esc(nyHM.format(d).replace(":00", ""))}</text>`);
    }
    parts.push(`<line id="olX" x1="0" x2="0" y1="${mt}" y2="${H + gap + rsiH}" stroke="var(--muted)" visibility="hidden"/>`);
    parts.push(`<rect id="olHit" x="${ml}" y="0" width="${plotW}" height="${total}" fill="transparent"/>`);
    box.innerHTML = `<svg viewBox="0 0 ${W} ${total}" role="img" aria-label="${esc(tf)} chart of ES in ${inES ? "ES" : "SPX"} points with EMA 20, 50, 200${vw ? ", VWAP" : ""}, support and resistance">${parts.join("")}</svg><div class="ol-tip" id="olTip" hidden></div>`;
    document.getElementById("olLegend").innerHTML = series.map(([name, , col]) => `<span><i style="background:${col}"></i>${esc(name)}</span>`).join("")
      + `<span><i style="background:var(--loss)"></i>Resistance</span><span><i style="background:var(--gain)"></i>Support</span><span><i style="background:var(--accent)"></i>GEX walls / flip</span>${levels.some(l => l.kind === "trader") ? `<span><i style="background:var(--s4)"></i>Trader plan</span>` : ""}${r1 ? `<span><i class="box" style="background:var(--band)"></i>${esc(r1.label)} range 68% / ${OB(r1).p}%</span>` : ""}`;
    // crosshair: snap to the nearest bar, one readout for every series
    const svg = box.querySelector("svg"), tip = box.querySelector("#olTip"), xl = svg.querySelector("#olX");
    const show = ev => {
      const rect = svg.getBoundingClientRect(), sx = (ev.clientX - rect.left) * W / rect.width;
      const i = Math.max(0, Math.min(n - 1, Math.round((sx - ml) / step - 0.5))), b = bars[i], k = s0 + i;
      xl.setAttribute("x1", X(i)); xl.setAttribute("x2", X(i)); xl.setAttribute("visibility", "visible");
      tip.hidden = false; tip.textContent = "";
      const row = (label, val, col) => { const r = document.createElement("div"); r.className = "k"; const a = document.createElement("span");
        if (col){ const ii = document.createElement("i"); ii.style.background = col; a.appendChild(ii); } a.appendChild(document.createTextNode(label));
        const v = document.createElement("b"); v.textContent = val; r.append(a, v); tip.appendChild(r); };
      const head = document.createElement("div"); head.className = "ol-note"; head.textContent = tf === "1d" ? nyD.format(new Date(b[0] * 1000)) : timeLabel(b[0]); tip.appendChild(head);
      row("Close", px(b[4])); row("High / Low", `${px(b[2])} / ${px(b[3])}`); row("Open", px(b[1]));
      series.forEach(([name, arr, col]) => row(name, px(arr[k]), col)); row("RSI 14", rs[k] != null ? rs[k].toFixed(1) : "—");
      const left = (X(i) / W) * rect.width; tip.style.left = Math.min(rect.width - 170, Math.max(0, left + 12)) + "px"; tip.style.top = "8px";
    };
    svg.addEventListener("pointermove", show); svg.addEventListener("pointerdown", show);
    svg.addEventListener("pointerleave", () => { tip.hidden = true; xl.setAttribute("visibility", "hidden"); });
  }
  function niceStep(raw){ const p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p; return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p; }

  function drawGex(){
    const box = document.getElementById("olGex"), g = M && M.gex; if (!box) return;
    if (!g || !g.byStrike.length){ box.innerHTML = `<div class="ol-note">No options data yet.</div>`; return; }
    const rows = g.byStrike.filter(r => Math.abs(r[0] / g.spot - 1) <= 0.025);
    const W = Math.max(300, box.clientWidth || 500), H = 220, ml = 46, mr = 8, mt = 8, mb = 22;
    const vals = rows.map(r => r[1] + r[2]), ext = Math.max(...vals.map(Math.abs), 1);
    const kmin = rows[0][0], kmax = rows[rows.length - 1][0], X = k => ml + (k - kmin) / (kmax - kmin || 1) * (W - ml - mr), Y = v => mt + (ext - v) / (2 * ext) * (H - mt - mb);
    const bw = Math.max(1, (W - ml - mr) / rows.length - 2), parts = [];
    [ext, ext / 2, 0, -ext / 2, -ext].forEach(v => parts.push(`<line x1="${ml}" x2="${W - mr}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${ml - 4}" y="${Y(v) + 4}" text-anchor="end">${Math.abs(v) < 1 ? "0" : money(v).replace("$", "")}</text>`));
    rows.forEach((r, i) => { const v = r[1] + r[2], y0 = Y(0), y1 = Y(v);
      parts.push(`<rect data-i="${i}" x="${X(r[0]) - bw / 2}" y="${Math.min(y0, y1)}" width="${bw}" height="${Math.max(1, Math.abs(y1 - y0))}" fill="${v >= 0 ? "var(--pos)" : "var(--neg)"}" rx="1"/>`); });
    const vline = (k, col, label, left) => { if (k == null || k < kmin || k > kmax) return; parts.push(`<line x1="${X(k)}" x2="${X(k)}" y1="${mt}" y2="${H - mb}" stroke="${col}" stroke-width="1.5"/><text x="${X(k) + (left ? -4 : 4)}" y="${mt + 10}" text-anchor="${left ? "end" : "start"}" style="fill:var(--ink)">${esc(label)}</text>`); };
    vline(g.spot, "var(--ink)", "spot", g.flip != null && g.flip > g.spot); vline(g.flip, "var(--muted)", "flip", !(g.flip > g.spot));
    const every = Math.max(1, Math.round(rows.length / 6));
    rows.forEach((r, i) => { if (i % every === 0) parts.push(`<text x="${X(r[0])}" y="${H - 6}" text-anchor="middle">${Math.round(r[0] + off())}</text>`); });
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Net gamma exposure by SPX strike">${parts.join("")}</svg><div class="ol-tip" hidden></div>`;
    const svg = box.querySelector("svg"), tip = box.querySelector(".ol-tip");
    svg.addEventListener("pointermove", ev => {
      const rect = svg.getBoundingClientRect(), sx = (ev.clientX - rect.left) * W / rect.width;
      const r = rows.reduce((a, x) => Math.abs(X(x[0]) - sx) < Math.abs(X(a[0]) - sx) ? x : a, rows[0]);
      tip.hidden = false; tip.textContent = "";
      [["Strike", Math.round(r[0] + off()).toString()], ["Net", money(r[1] + r[2])], ["Calls", money(r[1])], ["Puts", money(r[2])]].forEach(([a, b]) => {
        const d = document.createElement("div"); d.className = "k"; const s = document.createElement("span"); s.textContent = a; const v = document.createElement("b"); v.textContent = b; d.append(s, v); tip.appendChild(d); });
      tip.style.left = Math.min(rect.width - 160, Math.max(0, (X(r[0]) / W) * rect.width + 10)) + "px"; tip.style.top = "8px";
    });
    svg.addEventListener("pointerleave", () => { tip.hidden = true; });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount); else mount();
})();
