// Gold Tracker worker: serves the page, stores each morning's official Chennai
// rate (GoodReturns) in KV, and exposes it at /api/rates.
//
// Cron (wrangler.jsonc) runs at 9:35 AM, 10:35 AM, 12:35 PM and 5:35 PM IST.
// The later runs catch rates that GoodReturns revises during the day.

const SOURCE_URL = "https://www.goodreturns.in/gold-rates/chennai.html";
const XAUS_SPOT = "https://xaus.com/api/v1/spot?currency=INR&unit=gram&compact=1";
const ASSOC_URL = "https://cwja.org.in/";   // Chennai Wholesale Jewellers Association
const MJDTA_URL = "https://thejewellersassociation.org/";   // Jewellers and Diamond Traders' Association, Madras
const KEY = "rates";          // one KV value holding all saved days
const STATUS_KEY = "status";  // last successful save, last error, last world-price snapshot
const KEEP_DAYS = 400;

const MONTHS = { jan:1, feb:2, mar:3, apr:4, may:5, jun:6, jul:7, aug:8, sep:9, oct:10, nov:11, dec:12 };

function pad(n) { return String(n).padStart(2, "0"); }

// Today's date in India (UTC+5:30), as YYYY-MM-DD
export function istToday(now = new Date()) {
  const d = new Date(now.getTime() + 330 * 60000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

function toText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#8377;|&#x20b9;|&#x20B9;/g, "₹")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
}

function money(s) { return Number(String(s).replace(/,/g, "")); }

// Pull 24K/22K/18K per-gram rates and the newest date shown on the page.
export function parseGoodReturns(html, today = istToday()) {
  const text = toText(html);
  const rs = "(?:₹|Rs\\.?|INR)\\s*";
  const grab = (k) => {
    const pats = [
      new RegExp(rs + "([\\d,]{4,7}(?:\\.\\d+)?)\\s*per gram for " + k + "\\s*(?:karat|carat|k)", "i"),
      new RegExp(k + "\\s*(?:karat|carat|k)?\\s*Gold\\s*/\\s*g\\s*" + rs + "([\\d,]{4,7})", "i"),
    ];
    for (const p of pats) { const m = text.match(p); if (m) return money(m[1]); }
    return null;
  };
  const g24 = grab("24"), g22 = grab("22"), g18 = grab("18");

  // newest date mentioned on the page, e.g. "Dec 1, 2026" or "1 December 2026"
  let newest = null;
  const consider = (y, mo, d) => {
    if (!mo || d < 1 || d > 31) return;
    const iso = `${y}-${pad(mo)}-${pad(d)}`;
    if (iso > today) return; // ignore future dates (adverts, FAQs)
    if (!newest || iso > newest) newest = iso;
  };
  for (const m of text.matchAll(/\b([A-Z][a-z]{2,8})\.?\s+(\d{1,2}),\s*(20\d\d)\b/g)) consider(+m[3], MONTHS[m[1].toLowerCase().slice(0, 3)], +m[2]);
  for (const m of text.matchAll(/\b(\d{1,2})\s+([A-Z][a-z]{2,8})\.?,?\s+(20\d\d)\b/g)) consider(+m[3], MONTHS[m[2].toLowerCase().slice(0, 3)], +m[1]);

  return { g24, g22, g18, pageDate: newest };
}

// Backup source: the Chennai Wholesale Jewellers Association home page shows
// "1 Gm Gold 22Kt (₹) 11710", "1 Gm Gold 18Kt (₹) 9585" and an "Update Time : 16-12-2026 09:37:00 am".
export function parseAssociation(html) {
  const text = toText(html);
  const rate = (k) => { const m = text.match(new RegExp("1\\s*Gm\\s*Gold\\s*" + k + "\\s*Kt\\s*\\(?\\s*₹?\\s*\\)?\\s*([\\d,]{4,7})", "i")); return m ? money(m[1]) : null; };
  const g22 = rate("22"), g18 = rate("18");
  const sm = text.match(/1\s*Gm\s*Silver\s*\(?\s*₹?\s*\)?\s*([\d,.]{2,8})/i);
  const silver = sm ? money(sm[1]) : null;
  const d = text.match(/Update Time\s*:\s*(\d{1,2})-(\d{1,2})-(20\d\d)/i);
  const pageDate = d ? `${d[3]}-${pad(+d[2])}-${pad(+d[1])}` : null;
  // the association shows 22K and 18K only; 24K is worked out from 22K (22K is 91.6% pure)
  return { g24: g22 ? Math.round(g22 / 0.916) : null, g22, g18, silver, pageDate };
}

// The Jewellers and Diamond Traders' Association, Madras (MJDTA). Its page keeps the numbers in hidden
// spans (<span id="goldrate_22ct"></span><span class="gold_rate" style="display:none;">11700.00</span>)
// and writes the time from a script: $('#updatetime').html("17/12/2026 Morning 09:40 AM").
export function parseMjdta(html) {
  const hidden = (id) => {
    const i = html.indexOf('id="' + id + '"');
    if (i < 0) return null;
    const m = html.slice(i, i + 400).match(/display:\s*none;?"[^>]*>\s*([\d,]+(?:\.\d+)?)\s*</i);
    return m ? money(m[1]) : null;
  };
  const g22 = hidden("goldrate_22ct"), g18 = hidden("goldrate_18ct");
  const sm = html.match(/class="silver_rate">\s*([\d,]+(?:\.\d+)?)\s*</i);
  const silver = sm ? money(sm[1]) : null;
  const d = html.match(/#updatetime'\)\.html\(\s*"(\d{1,2})\/(\d{1,2})\/(20\d\d)/);
  const pageDate = d ? `${d[3]}-${pad(+d[2])}-${pad(+d[1])}` : null;
  return { g24: g22 ? Math.round(g22 / 0.916) : null, g22, g18, silver, pageDate };
}

// Basic sanity checks so a broken page never writes nonsense
export function validate(p) {
  if (!p.g22 || !p.g24) return "22K or 24K rate not found on the page";
  if (p.g22 < 3000 || p.g22 > 60000) return `22K rate ${p.g22} looks wrong`;
  const ratio = p.g22 / p.g24;
  if (ratio < 0.89 || ratio > 0.94) return `22K/24K ratio ${ratio.toFixed(3)} looks wrong`;
  if (p.g18 && (p.g18 / p.g24 < 0.72 || p.g18 / p.g24 > 0.78)) p.g18 = null;
  return null;
}

async function readRates(env) {
  try { const v = await env.RATES.get(KEY, "json"); return Array.isArray(v) ? v : []; }
  catch { return []; }
}

async function fetchText(url) {
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (personal gold tracker; once or twice a day)", "Accept": "text/html" },
    cf: { cacheTtl: 0 },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

async function readStatus(env) {
  try { const v = await env.RATES.get(STATUS_KEY, "json"); return v && typeof v === "object" ? v : {}; }
  catch { return {}; }
}

// Reads all three sources at the same time. The first good one (GoodReturns, then CWJA, then MJDTA)
// is the day's main rate; every good reading is also kept in `by` so the page can show them side by side.
async function getOfficial(today) {
  const tried = [];
  const sources = [
    ["GoodReturns Chennai", "goodreturns", SOURCE_URL, (h) => parseGoodReturns(h, today)],
    ["Chennai Wholesale Jewellers Association", "cwja", ASSOC_URL, (h) => parseAssociation(h)],
    ["Jewellers and Diamond Traders' Association Madras", "mjdta", MJDTA_URL, (h) => parseMjdta(h)],
  ];
  const results = await Promise.all(sources.map(async ([name, key, url, parse]) => {
    try {
      const parsed = parse(await fetchText(url));
      const bad = validate(parsed);
      if (bad) { tried.push(`${name}: ${bad}`); return null; }
      if (parsed.pageDate !== today) { tried.push(`${name}: page shows ${parsed.pageDate || "no date"}, not today`); return null; }
      return { name, key, parsed };
    } catch (e) { tried.push(`${name}: ${String(e && e.message || e)}`); return null; }
  }));
  const good = results.filter(Boolean);
  if (!good.length) return { source: null, parsed: null, by: {}, tried };
  const by = {};
  for (const g of good) {
    const p = g.parsed, v = { g22: p.g22 };
    if (g.key === "goodreturns" && p.g24) v.g24 = p.g24;
    if (p.g18) v.g18 = p.g18;
    if (p.silver) v.silver = p.silver;
    by[g.key] = v;
  }
  return { source: good[0].name, parsed: good[0].parsed, by, tried };
}

// Saves the row, then reads it back: if another run overwrote the list at the same moment, write again.
async function saveRow(env, today, build) {
  for (let i = 0; i < 3; i++) {
    const rates = await readRates(env);
    const { row, changed } = build(rates.find((r) => r.date === today));
    if (!changed) return { row, saved: false };
    const next = rates.filter((r) => r.date !== today).concat([row])
      .sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, KEEP_DAYS);
    await env.RATES.put(KEY, JSON.stringify(next));
    const check = (await readRates(env)).find((r) => r.date === today);
    if (check && check.g22 === row.g22 && check.g24 === row.g24) return { row, saved: true };
  }
  return { row: null, saved: false, reason: "could not confirm the save" };
}

export async function collect(env, now = new Date()) {
  const today = istToday(now);
  const status = await readStatus(env);
  const { source, parsed, by, tried } = await getOfficial(today);
  if (!parsed) {
    const reason = tried.join(" | ");
    await env.RATES.put(STATUS_KEY, JSON.stringify({ ...status, lastError: { at: now.toISOString(), reason }, failures: (status.failures || 0) + 1 }));
    return { ok: false, today, reason, tried };
  }

  // world price and USD/INR at capture time (used by the forecast on the page)
  let usd_inr = null, usd_oz = null;
  try {
    const s = await (await fetch(XAUS_SPOT)).json();
    if (s && s.fx_rate) usd_inr = Math.round(s.fx_rate * 100) / 100;
    if (s && s.spot_usd_oz) usd_oz = Math.round(s.spot_usd_oz * 100) / 100;
  } catch {}

  const out = await saveRow(env, today, (old) => {
    const row = { date: today, g24: parsed.g24, g22: parsed.g22, source, by, savedAt: now.toISOString() };
    if (parsed.g18) row.g18 = parsed.g18;
    if (usd_inr) row.usd_inr = old && old.usd_inr ? old.usd_inr : usd_inr; // keep the first reading of the day
    if (usd_oz) row.usd_oz = old && old.usd_oz ? old.usd_oz : usd_oz;
    if (old && old.g22 !== row.g22) row.note = `revised (was ${old.g22})`;
    const changed = !old || old.g22 !== row.g22 || old.g24 !== row.g24 || old.g18 !== row.g18 || JSON.stringify(old.by || null) !== JSON.stringify(row.by);
    return { row, changed };
  });
  const next = { ...status, lastOk: { at: now.toISOString(), date: today, source }, failures: 0 };
  if (usd_inr && usd_oz) next.spot = { usd_inr, usd_oz, at: now.toISOString() };
  if (out.reason) next.lastError = { at: now.toISOString(), reason: out.reason };
  await env.RATES.put(STATUS_KEY, JSON.stringify(next));
  return { ok: !out.reason, today, saved: out.saved, source, row: out.row, reason: out.reason };
}


const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const inr = (n) => (n == null || isNaN(n) ? "—" : Number(n).toLocaleString("en-IN", { maximumFractionDigits: 0 }));
function niceDate(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][m - 1]} ${y}`;
}

export function renderStatic(res, rates) {
  const list = rates.filter((r) => r && r.date && r.g22).sort((a, b) => (a.date < b.date ? 1 : -1));
  if (!list.length) return res;
  const r = list[0], p = list[1];
  const g24 = r.g24 || Math.round(r.g22 / 0.916), g18 = r.g18 || Math.round(g24 * 0.75);
  const d = p ? r.g22 - p.g22 : null;
  const change = d == null ? "" : ` ${d > 0 ? "▲" : d < 0 ? "▼" : ""} ₹${inr(Math.abs(d))} vs ${niceDate(p.date)}`;
  const summary = `Chennai gold rate on ${niceDate(r.date)} (GoodReturns): 22K ₹${inr(r.g22)}/g, 24K ₹${inr(g24)}/g, 18K ₹${inr(g18)}/g, 8 g (sovereign) 22K ₹${inr(r.g22 * 8)}.`;
  const hero =
    `<h2>22K gold · official Chennai rate (GoodReturns)</h2>` +
    `<div><span class="big">₹${inr(r.g22)}</span><span class="unit"> /gram</span><span class="delta">${esc(change)}</span></div>` +
    `<div class="sub">Rate dated ${esc(niceDate(r.date))}</div>` +
    `<div class="row3"><div class="mini"><b>₹${inr(g24)}</b><span>24K /gram</span></div>` +
    `<div class="mini"><b>₹${inr(g18)}</b><span>18K /gram</span></div>` +
    `<div class="mini"><b>₹${inr(r.g22 * 8)}</b><span>8 g (sovereign), 22K</span></div></div>`;
  let rows = "<tr><th>Date</th><th>24K</th><th>22K</th><th>Change</th></tr>";
  list.slice(0, 10).forEach((x, i) => {
    const prev = list[i + 1], c = prev ? x.g22 - prev.g22 : null;
    rows += `<tr><td>${esc(niceDate(x.date))}</td><td>₹${inr(x.g24 || x.g22 / 0.916)}</td><td>₹${inr(x.g22)}</td><td>${c == null ? "—" : (c > 0 ? "+" : c < 0 ? "−" : "") + inr(Math.abs(c))}</td></tr>`;
  });
  // Put the saved rates into the page's built-in list, so the first paint already
  // shows today's official rate (no flicker from the older built-in values).
  let seedBuf = "";
  const mergeSeed = (text) => {
    try {
      const seed = JSON.parse(text);
      const byDate = {};
      (seed.rates || []).forEach((x) => { byDate[x.date] = x; });
      list.forEach((x) => { byDate[x.date] = x; });
      seed.rates = Object.values(byDate).sort((a, b) => (a.date < b.date ? 1 : -1));
      return JSON.stringify(seed).replace(/</g, "\\u003c");
    } catch { return text; }
  };
  const out = new HTMLRewriter()
    .on("#seed", { text(t) { seedBuf += t.text; if (t.lastInTextNode) t.replace(mergeSeed(seedBuf), { html: true }); else t.remove(); } })
    .on("#hero", { element(e) { e.setInnerContent(hero, { html: true }); } })
    .on("#tbl", { element(e) { e.setInnerContent(rows, { html: true }); } })
    .on("#asof", { element(e) { e.setInnerContent(`Official rate saved for ${niceDate(r.date)} · loading live price…`); } })
    .on('meta[name="description"]', { element(e) { e.setAttribute("content", summary); } })
    .on('meta[property="og:description"]', { element(e) { e.setAttribute("content", summary); } })
    .transform(res);
  const h = new Headers(out.headers);
  h.set("cache-control", "public, max-age=300");
  return new Response(out.body, { status: out.status, headers: h });
}

// compare two strings without stopping at the first difference
function same(a, b) {
  const x = String(a), y = String(b);
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x.charCodeAt(i) || 0) ^ (y.charCodeAt(i) || 0);
  return d === 0;
}

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=300", ...extra },
  });
}

// Live reading of the two association pages (cached by Cloudflare for 5 minutes), so the page can show them
// right away instead of waiting for the next scheduled run.
async function liveAssoc() {
  const one = async (url, parse) => {
    try {
      const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (personal gold tracker)", "Accept": "text/html" }, cf: { cacheTtl: 300, cacheEverything: true }, signal: AbortSignal.timeout(5000) });
      if (!res.ok) return null;
      const p = parse(await res.text());
      if (validate({ ...p })) return null;
      const v = { g22: p.g22, date: p.pageDate };
      if (p.g18) v.g18 = p.g18;
      if (p.silver) v.silver = p.silver;
      return v;
    } catch { return null; }
  };
  const [cwja, mjdta] = await Promise.all([one(ASSOC_URL, parseAssociation), one(MJDTA_URL, parseMjdta)]);
  return { cwja, mjdta };
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/api/rates") {
      const [rates, status, assoc] = await Promise.all([readRates(env), readStatus(env), liveAssoc()]);
      // if today's saved row has no association readings yet (saved before they were tracked), fill it in now
      const today = istToday(), row = rates.find((r) => r.date === today);
      if (row && !row.by && ctx && ctx.waitUntil) ctx.waitUntil(collect(env).catch(() => {}));
      return json({ rates, meta: { lastOk: status.lastOk || null, lastError: status.lastError || null, failures: status.failures || 0, spot: status.spot || null, assoc } });
    }
    // Manual run, to check the job works. Send the secret in a header (not in the address, so it never lands in logs or history):
    //   curl -X POST -H "Authorization: Bearer YOUR_ADMIN_TOKEN" <site>/api/run
    // Only works after you add a secret called ADMIN_TOKEN in Cloudflare.
    if (url.pathname === "/api/run") {
      const given = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      if (request.method !== "POST" || !env.ADMIN_TOKEN || !same(given, env.ADMIN_TOKEN)) return json({ error: "not allowed" }, 403, { "cache-control": "no-store" });
      try { return json(await collect(env), 200, { "cache-control": "no-store" }); }
      catch (e) { return json({ ok: false, reason: String(e) }, 500, { "cache-control": "no-store" }); }
    }
    const res = await env.ASSETS.fetch(request);
    // For the page itself, write the latest saved official rate into the HTML,
    // so it can be read without JavaScript (link previews, search engines, readers).
    if ((url.pathname === "/" || url.pathname === "/index.html") && res.ok && (res.headers.get("content-type") || "").includes("text/html")) {
      return renderStatic(res, await readRates(env));
    }
    return res;
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(collect(env).then((r) => console.log(JSON.stringify(r))).catch((e) => console.log("collect failed", String(e))));
  },
};
