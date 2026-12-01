# Old Claude scheduled tasks (removed 1 Dec 2026)

These 7 Claude scheduled tasks filled the database of the original Claude artifact
"Gold Tracker – Chennai" (artifact slug fba0f337-13d2-4020-90b7-a581bcb9e417).
They were deleted when the tracker moved to this standalone site. Kept here as a
record of the data sources and rules, for future R&D (e.g. a Cloudflare cron job).

All times are IST (Asia/Kolkata). Model used: claude-sonnet-5-5.

| # | Name | Schedule (IST) | Purpose |
|---|------|----------------|---------|
| 1 | Nightly gold signal refresh (US close) | Daily 3:07 AM | US-close world data: gold US$/oz, USD/INR, DXY, Brent, US10Y, Fed rate, Fed hike odds, core PCE; US index closes |
| 2 | Daily gold rate update | Daily 8:26 AM | Main run: Chennai 24K/22K/18K from GoodReturns + market data, news, stocks, monthly |
| 3 | Gold rate second check | Daily 8:51 AM | Retry rate if missing; else refresh gold US$/oz, USD/INR, MCX |
| 4 | Gold rate retry | Daily 9:16 AM | Retry Chennai rate if still missing |
| 5 | Gold rate retry | Daily 9:41 AM | Final retry |
| 6 | Gold rate check 10:20 | Daily 10:21 AM | Detect later revisions of the day's rate (fields g24_1020 etc.) |
| 7 | Indian market close and stocks refresh | Weekdays 4:47 PM | Nifty, Sensex, Bank Nifty, 8 large stocks with Buy/Hold/Avoid learning rule, India news |

## Key rules worth keeping

**Chennai rate (primary rule)**
- Source: https://www.goodreturns.in/gold-rates/chennai.html
- Copy 24K, 22K and 18K per-gram values exactly as shown. Never calculate one purity from another.
- Only accept the page if its date is today; if stale, retry, then search "goodreturns gold rate chennai today"; if still stale, write nothing.
- The rate can be revised during the morning (seen on 27 Nov: 11,541 → 11,600 at 10:20), so a check after 10:20 AM catches revisions.

**World data (for the forecast formula)**
- usd_oz: COMEX/spot gold US$ per ounce at the US close (Kitco PM report, Reuters).
- usd_inr: latest USD/INR close (PTI/Reuters, previous Indian trading day).
- Also: dxy, brent, us10y, fed (target upper bound %), fedhike (CME FedWatch odds %), cpi (core PCE %), mcx (₹ per 10 g).
- Use the same kind of reading every day so day-to-day changes are comparable; only use values whose date can be confirmed.

**Forecast formula (used by the signal section)**
- Expected change in Chennai gold % ≈ change in world gold % + change in USD/INR %.
- Forecast = last official GoodReturns rate × (1 + expected change).
- Range = ± average forecast error on saved days (minimum ±0.15%).

**Stocks learning rule (not advice)**
- Buy if the 1-month trend is up, price not more than 5% above its 1-month average, and news is positive.
- Avoid if the 1-month trend is down with negative news or a fresh 52-week low. Otherwise Hold.

**News**
- 5 headlines each for India and Global (markets, gold, rupee, RBI, US stocks, Fed, oil, geopolitics), only from the last 24 hours, summaries in own words with source links.

**Monthly**
- On the 1st of each month: previous month's 22K average (BankBazaar list).
