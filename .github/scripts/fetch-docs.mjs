// Saves tastytrade's developer docs (llms.txt and the pages it lists about OAuth, market data and option chains) as text,
// for reading where developer.tastytrade.com can't be reached directly. Public pages only; no credentials.
import { writeFileSync, mkdirSync } from "node:fs";
mkdirSync("docs-tasty", { recursive: true });
const get = async u => { try { const r = await fetch(u, { headers: { "User-Agent": "spread-ledger docs fetch" } }); return { ok: r.ok, status: r.status, text: await r.text() }; } catch (e) { return { ok: false, status: 0, text: e.message }; } };
const index = await get("https://developer.tastytrade.com/llms.txt");
writeFileSync("docs-tasty/llms.txt", `status ${index.status}\n${index.text}`);
const links = [...new Set((index.text.match(/https?:\/\/developer\.tastytrade\.com[^\s)\]"']+/g) || []))]
  .filter(u => /option-chains\/|getMarketDataByType|openapi\/market-data\.json|docs\/sandbox|docs\/faq|openapi\/instruments/i.test(u)).slice(0, 25);
for (const [i, u] of links.entries()){
  const p = await get(u), text = p.text.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n");
  writeFileSync(`docs-tasty/${String(i).padStart(2, "0")}-${u.replace(/^https?:\/\/[^/]+\//, "").replace(/[^a-z0-9]+/gi, "_").slice(0, 60)}.txt`, `${u}\nstatus ${p.status}\n${text.slice(0, 60000)}`);
}
console.log(`llms.txt ${index.status}; saved ${links.length} pages`);
