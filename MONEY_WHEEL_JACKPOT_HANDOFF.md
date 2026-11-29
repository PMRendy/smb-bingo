# Money Wheel — growing Golden Slice jackpot (small add-on for Viktor)

**What changed:** the Golden Slice prize now grows. It starts at `headline` (₱1,000), adds `growStep` (₱250) every 7 days from `growStart`, and stops at `growCap` (₱5,000). After someone wins it, it resets to `headline` and starts growing again. Requirements and the tiny chance are unchanged. **The front end is already live** (`money-wheel.js`). It falls back to computing the jackpot itself, so nothing breaks before this is deployed, but the server must use the same number when it pays.

Apply this to your SQL port of MONEY_WHEEL_HANDOFF.md. No new table.

## 1. New settings keys (in the `wheel` settings object)

```json
{ "growOn": true, "growStep": 250, "growCap": 5000, "growStart": "2026-12-01" }
```

`wheel_save`: keep these 4 (it currently whitelists keys, so they'd be dropped). Validate: `growStep` and `growCap` are numbers ≥ 0, `growCap` ≥ `headline`, `growStart` is `YYYY-MM-DD`, `growOn` boolean.

## 2. The formula (use it everywhere `headline` was used for the Golden Slice)

```
if not growOn or growStep = 0 or growStart is empty:  now = headline
else:
  days  = (today - growStart) in days          -- today = the same shift date (etDate) you already use
  weeks = max(0, floor(days / 7))
  now   = least(growCap, headline + growStep * weeks)
nextAt = growStart + (weeks + 1) * 7 days      -- only if now < growCap, else null
maxAt  = growStart + ceil((growCap - headline) / growStep) * 7 days
```

Example with the defaults: Dec 1–7 ₱1,000 · Dec 8 ₱1,250 · Dec 25 ₱1,750 · reaches ₱5,000 on Mar 23, 2027.

## 3. Where to use it

1. **`wheel_state` and `wheel_get`:** add `jackpot: { now, nextAt, maxAt }` to the response. The page shows this number on the wheel and in admin.
2. **`wheel_spin`, when the roll lands on `gold`:**
   - pay `php = jackpot.now` (not `headline`)
   - **skip the monthly budget check for gold** (the cap only applies to the ₱5–₱500 slices)
   - after logging the win, **reset**: set `wheel.growStart = today` in the settings
   - Slack text uses the paid amount
3. Nothing else changes: chances, the unlock requirements (all 5 games played this month + optional burn goal / tier), one spin per month, and the log stay as they are.

## 4. Test

1. `wheel_state` returns `jackpot.now = 1000` before Dec 8 with the defaults.
2. Temporarily set `growStart` to 21 days ago → `now = 1750`, `nextAt` = 7 days from now.
3. Force a gold result on a local copy → `php = jackpot.now` even with budget 0, log row saved, `growStart` becomes today, next `wheel_state` shows ₱1,000.
4. `wheel_save` keeps the 4 new keys.
