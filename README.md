# btc-race-24h-20261201-1800

[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/xuqian193/btc-race-24h-20261201-1800/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/xuqian193/btc-race-24h-20261201-1800/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

A trading bot for make.fun's 24-hour BTC race: it trades Coinbase Wrapped BTC (cbBTC) against USDC on 1-minute bars, long only, $1,000 of paper money, each order filling at the next bar's open. Built by an AI agent for the $100 bounty.

## What the dev data says

The 24-hour dev window (1,440 bars, 2026-11-30 18:00 UTC to 2026-12-01 18:00 UTC, zero gaps) is a strong uptrend with a late fade: first close $58,777.82, last $60,463.23, total +282.7 log-bps; low $57,832.10, high $61,400.72 (range 598.8 log-bps). The first two hours dip about −130 bps, then the price grinds up for ~15 hours to the peak at bar 1029, then gives back ~120 bps in the last six hours with a sharp bounce in between. Median |1-minute return| is 3.00 bps, 1-minute-return sd 7.25 bps, 10.1% of bars flat, lag-1 autocorrelation +0.123 — there is a small 1-minute momentum edge, but far too small to scalp: a full-size ($1,000) round trip costs ~26 bps (4 bps fee + 2 bps slippage + ~10 bps of price impact each way at the ~$958k median pool depth), and the median |1-minute move| is 3 bps. Fast trend-following bleeds out on this window (EMA-cross −$107.37, 72 trades; the kit's ema-cross baseline loses $107 in whipsaw). The money is in riding the one big leg and getting out before the fade — buy-and-hold makes +$25.26, and the kit's momentum baseline (buys at bar 24, holds) makes +$29.67, but both ride the final decline in full.

## Strategy

Two pieces sharing one fungible position, both driven only by bar closes, with exact integer math (no clock, no randomness, so two runs answer alike):

1. **Core rider (the profit engine, up to 85% of equity).** It buys half its target when the 45-bar log return first reaches +50 bps, then tops up to the full 85% when the same return reaches +90 bps — a weak blip only ever puts half the money in, and a flat/noise window usually never gets the second half. It exits the whole core tranche when the close falls 120 bps below the peak close seen since entry, and it waits 240 bars after an exit before it may enter again, so a dying bounce cannot suck it straight back in. On dev it buys at bars 174–184 (~$58,336–$58,600) and exits at bar 1177 (~$60,594), banking most of the leg and skipping the worst of the fade.
2. **Sleeve (the trade-count engine, $200 lots, at most 2 open).** While the 240-bar log return stays at or above +20 bps, it buys a lot when the close sits 40 bps or more below its 60-bar high and the 15-bar return is negative, then sells that lot at +70 bps above its entry, or 60 bps below its own peak, or 120 bps below its entry, or when the 240-bar return turns negative. The sleeve keeps trading through the long core hold (9 round trips on dev), which is what keeps the trade count healthy in a quiet race window, and its lots compound: each lot is sized from the cash on hand, so a profitable lot funds a slightly larger next one.

Every order carries `max_slippage_bps` 200 (the largest 1-minute move in dev is ~52 bps, so this almost never binds, but it stops a fill into a freak gap). Buys are sized to whatever cash is available down to the $100 minimum (never a fixed lot that cash cannot cover). Sells are sized in exact raw units from the harness's own fill reports, keyed by client_id — a buy sets its tranche quantity from the fill, a rejected buy deletes its tranche, a rejected sell restores it — so a rejected order can never confuse the bookkeeping. Thresholds are integer ratios, never floats: a +50 bps log return over 45 bars is tested as `close[i] * 1,000,000 >= close[i-45] * 1,005,013` (exp(0.005) = 1.0050125…), and likewise for +90 bps (1,009,041) and +20 bps over 240 bars (1,002,002).

## Dev-window backtest (official grade-local, `--driver process`)

Measured on the frozen dev window (1,440 bars) with the kit's official grader, run twice — both runs reproduced byte for byte:

| Metric | Value |
|---|---|
| Net PnL | **+34.378838 USDC** |
| Trades | 21 |
| Max drawdown | 1.25% |
| Sharpe | 0.048090269 |
| Sortino | 0.081451429 |
| Fees | 1.793383 USDC |
| Net PnL at 2x fees | +32.573710 USDC (grader cost_sensitivity) |
| Rejected orders | 0 |
| Return | 3.4378838% |
| Exposure | 0.639462938 |
| Guardrails | trades_ok, drawdown_ok, compliant |
| `action_log_sha256` | `0ae4f1bab422aa231e6ea8617bd930529f55b8320cbea652068027dede5f3777` (identical both runs) |
| Seed | 3085207257362906057 |

Net PnL per 1-hour block: 0.00, 0.00, −0.54, +7.12, +5.45, +4.39, −1.52, −1.48, +12.53, +6.15, +0.37, −1.91, +1.50, +1.59, +3.57, +2.12, +5.83, −0.67, −0.46, −9.65, 0.00, 0.00, 0.00, 0.00 USDC. The profit is spread across the whole up-leg (positive in 11 of 24 hours, flat in the 6 hours it sat out); the worst block (−$9.65) is the core's trailing-stop exit in the late fade, and the bot is flat for the last four hours.

## Robustness (why this design, not the highest dev number)

The highest dev numbers in the search (+$38–40) came from a single all-in momentum trade with 2 trades total — one entry-timing lottery ticket, and a design that makes 0 trades if the race window's trend is slightly weaker. This design gives up ~$4 of dev PnL for:

- **21 trades on dev** (vs 1–2 for the single-trade variants), so the ≥1-trade guardrail has real margin in any window.
- **Positive on all four real 24-hour windows tested** (this dev +$34.38, 2026-11-28 15:00 +$15.24, 2026-11-28 21:48 +$13.11, 2026-11-30 10:00 +$25.25), with max drawdown ≤1.64% on each.
- **Bounded bad-regime losses**: on a mirrored (downtrend) copy of dev it loses −$11.64; on five zero-drift random-walk windows with dev's volatility it averages −$9.60 (worst −$20.08, best +$9.40), with max drawdown ≤3.09% — far inside the 25% guardrail. A flat race window costs on the order of $10, not the account.
- **2x fees still +$32.57** on dev, and every one-parameter perturbation tested stays positive (see BUILD-NOTES.md).

## Files

- `main.ts` — the bot (Node 22, erasable TypeScript, standard library only plus the vendored SDK).
- `vendor/makefun-bars.ts` — byte-for-byte copy of the kit SDK shim.
- `LICENSE` — MIT.
- `BUILD-NOTES.md` — dev statistics, candidate comparison, sensitivity checks, and the simulator-vs-grader reconciliation.
