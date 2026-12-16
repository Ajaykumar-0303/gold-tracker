# gold-tracker

Live gold rate tracker for Chennai.

- `index.html` – the page (live world price from the free XAUS API, saved official rates, forecast, calculator).
- `src/worker.js` – Cloudflare Worker: serves the page, `/api/rates` (saved official rates),
  and a daily job (9:35 AM, 10:35 AM, 12:35 PM, 5:35 PM IST) that saves the GoodReturns Chennai 24K/22K/18K rate.
- `wrangler.jsonc` – Worker settings (daily schedule, KV storage `RATES`).
- `old-claude-scheduled-tasks.md` – notes from the earlier Claude-based version.

## Notes
- The page is private: it is served only through the login-protected `/gold-tracker/` on the portfolio site (service binding `GOLD`). The Worker has no public `workers.dev` address.
- Rates source: GoodReturns Chennai first; if that fails or is not dated today, the Chennai Wholesale Jewellers Association home page (`cwja.org.in`) is used. Each saved day records its `source`.
- The daily job also saves a status record (last success, last error, failure count, last world-price reading). `/api/rates` returns it as `meta`, and the page warns when the saved rate is 2+ days old or the job keeps failing.
- Manual run: `curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" <site>/api/run` (secret `ADMIN_TOKEN`; never put it in the address).
- Tests: `node --test test/worker.test.mjs`.
