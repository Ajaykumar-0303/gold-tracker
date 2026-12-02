# gold-tracker

Live gold rate tracker for Chennai.

- `index.html` – the page (live world price from the free XAUS API, saved official rates, forecast, calculator).
- `src/worker.js` – Cloudflare Worker: serves the page, `/api/rates` (saved official rates),
  and a daily job (9:35 AM, 10:35 AM, 12:35 PM, 5:35 PM IST) that saves the GoodReturns Chennai 24K/22K/18K rate.
- `wrangler.jsonc` – Worker settings (daily schedule, KV storage `RATES`).
- `old-claude-scheduled-tasks.md` – notes from the earlier Claude-based version.
