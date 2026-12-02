// Gold Tracker worker: serves the page, stores each morning's official Chennai
// rate (GoodReturns) in KV, and exposes it at /api/rates.
//
// Cron (wrangler.jsonc) runs at 9:35 AM, 10:35 AM, 12:35 PM and 5:35 PM IST.
// The later runs catch rates that GoodReturns revises during the day.

const SOURCE_URL = "https://www.goodreturns.in/gold-rates/chennai.html";
const XAUS_SPOT = "https://xaus.com/api/v1/spot?currency=INR&unit=gram&compact=1";
const KEY = "rates";          // one KV value holding all saved days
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

export async function collect(env, now = new Date()) {
  const today = istToday(now);
  const res = await fetch(SOURCE_URL, {
    headers: { "User-Agent": "Mozilla/5.0 (personal gold tracker; once or twice a day)", "Accept": "text/html" },
    cf: { cacheTtl: 0 },
  });
  if (!res.ok) return { ok: false, today, reason: `GoodReturns answered HTTP ${res.status}` };
  const parsed = parseGoodReturns(await res.text(), today);
  const bad = validate(parsed);
  if (bad) return { ok: false, today, reason: bad, parsed };
  if (parsed.pageDate !== today) return { ok: false, today, reason: `page shows ${parsed.pageDate || "no date"}, not today`, parsed };

  // world price and USD/INR at capture time (used by the forecast on the page)
  let usd_inr = null, usd_oz = null;
  try {
    const s = await (await fetch(XAUS_SPOT)).json();
    if (s && s.fx_rate) usd_inr = Math.round(s.fx_rate * 100) / 100;
    if (s && s.spot_usd_oz) usd_oz = Math.round(s.spot_usd_oz * 100) / 100;
  } catch {}

  const rates = await readRates(env);
  const old = rates.find((r) => r.date === today);
  const row = { date: today, g24: parsed.g24, g22: parsed.g22, source: "GoodReturns Chennai", savedAt: now.toISOString() };
  if (parsed.g18) row.g18 = parsed.g18;
  if (usd_inr) row.usd_inr = old && old.usd_inr ? old.usd_inr : usd_inr; // keep the first reading of the day
  if (usd_oz) row.usd_oz = old && old.usd_oz ? old.usd_oz : usd_oz;
  if (old && old.g22 !== row.g22) row.note = `revised (was ${old.g22})`;
  const changed = !old || old.g22 !== row.g22 || old.g24 !== row.g24 || old.g18 !== row.g18;
  if (changed) {
    const next = rates.filter((r) => r.date !== today).concat([row])
      .sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, KEEP_DAYS);
    await env.RATES.put(KEY, JSON.stringify(next));
  }
  return { ok: true, today, saved: changed, row };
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

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=300", ...extra },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/rates") {
      return json({ rates: await readRates(env) });
    }
    // Manual run, to check the job works: /api/run?token=YOUR_ADMIN_TOKEN
    // Only works after you add a secret called ADMIN_TOKEN in Cloudflare.
    if (url.pathname === "/api/run") {
      if (!env.ADMIN_TOKEN || url.searchParams.get("token") !== env.ADMIN_TOKEN) return json({ error: "not allowed" }, 403, { "cache-control": "no-store" });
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
