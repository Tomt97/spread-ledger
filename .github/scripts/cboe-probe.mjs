// Diagnose the CBOE delayed-quote feed from GitHub Actions: status, size and the start of the body for a few URLs and headers.
import { writeFileSync } from "node:fs";
const urls = ["https://cdn.cboe.com/api/global/delayed_quotes/options/_SPX.json", "https://cdn.cboe.com/api/global/delayed_quotes/options/_XSP.json",
  "https://cdn.cboe.com/api/global/delayed_quotes/quotes/_SPX.json", "https://www.cboe.com/delayed_quotes/spx/quote_table"];
const heads = { plain: {}, ua: { "User-Agent": "Mozilla/5.0 (spread-ledger quotes)" },
  browser: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36", "Accept": "application/json, text/plain, */*", "Referer": "https://www.cboe.com/", "Origin": "https://www.cboe.com" } };
const out = [];
for (const u of urls) for (const [k, h] of Object.entries(heads)){
  try { const r = await fetch(u, { headers: h }); const t = await r.text(); let n = null; try { const j = JSON.parse(t); n = { keys: Object.keys(j), options: j?.data?.options?.length ?? null, ts: j.timestamp ?? null, sample: j?.data?.options?.[0] ?? null }; } catch {}
    out.push({ u, k, status: r.status, len: t.length, ctype: r.headers.get("content-type"), server: r.headers.get("server"), json: n, head: n ? null : t.slice(0, 300) }); }
  catch (e) { out.push({ u, k, error: e.message }); }
}
writeFileSync("cboe-probe.json", JSON.stringify(out, null, 1)); console.log(JSON.stringify(out, null, 1));
