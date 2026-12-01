# BUILD-NOTES — btc-race-24h-20261201-1800

How the bot was built, what was tried, and what the numbers are. All
grade-local figures are from the kit's official grader (`--driver process`,
Node 24.22.1 on this machine; Docker is not installed here, so the process
driver stands in — the server grades in its Node 22 sandbox and will record
a different `result_sha256` because the harness version string names its Node
version; the score itself is unaffected). Simulation figures are from a local
Python replay (`sim.py`) that implements the harness fill model exactly as in
`harness/sim/bars/engine.ts` (fee 4 bps, slippage 2 bps, constant-product
impact against the fill bar's open depth, flatten at the last close against
its close depth, max-slippage 200 bps, decision checks in the same order);
the final bot's simulation predicted +$34.378838 and grade-local returned
+$34.378838, so the simulator is trustworthy to the cent.

## 1. Dev bar statistics

Window: 1,440 one-minute bars, 2026-11-30 18:00 UTC to 2026-12-01 18:00 UTC
(the dataset's window; the task brief's "2026-12-01 18:00 → 2026-12-02
18:00" is off by one day — cut.json names 1796061600000 → 1796148000000,
i.e. Nov 30 18:00 → Dec 1 18:00 UTC), 0 missing bars. First close
$58,777.82, last close $60,463.23 (total +282.7 log-bps). Min close
$57,832.10, max close $61,400.72, range 598.8 log-bps. Pool depth
(o_depth): min $543,304, median $958,346, max $1,120,744 — a $1,000 buy
moves its own price ~10.4 bps, so a full-size round trip costs ~26 bps
(8 fee + 4 slippage + ~14 impact) and a $200 round trip ~15 bps.

- Flat bars (o=h=l=c): 145 (10.1%).
- 1m log returns (bps): mean +0.196, sd 7.25, median 0.00, median |.| 3.00;
  max +52.2, min −42.4; |r|>10 bps 10.9%, >25 bps 1.04%, >50 bps 0.07%.
- Autocorrelation of 1m returns: lag 1 +0.123, lag 2 −0.027, lag 5 −0.014,
  lag 10 −0.001, lag 15 +0.009, lag 30 +0.001, lag 60 +0.058.
- Forward returns after an up-bar vs a down-bar (bps): 1 bar +1.29/−0.82,
  2 bars +1.39/−0.55, 4 bars +1.32/+0.35, 8 bars +1.52/+1.84,
  16 bars +3.05/+4.20, 30 bars +7.99/+6.68, 60 bars +16.91/+15.42. The
  1-minute momentum edge is real but tiny (+1.3 bps over 1 bar, far below
  the ~26 bps round-trip cost), so it cannot be scalped.
- Multi-bar returns (bps): 30-bar sd 39.7, max +178, min −109; 60-bar sd
  55.6, max +189, min −132; 240-bar sd 100.6, max +286, min −153.
- 6-hour subwindow returns (close-to-close): +116.7 / +155.4 / +130.4 / −119.7 bps. The
  window is a dip, a long grind up, and a late fade. Peak close $61,400.72
  at bar 1029; biggest 60-bar move +189 bps (bars ~471), worst −132 bps
  (bars ~1150).

## 2. Candidate comparison

Sim = local replay simulator; GL = official grade-local (process driver).
All PnL in USDC, net of fees/slippage/impact. "Real" = the three other
24-hour windows also graded in the simulator: w29 (2026-11-28 15:00 →
2026-11-29 15:00, B&H +$6.39), w30 (2026-11-28 21:48 → 2026-11-29 21:48,
B&H −$2.77), w01 (2026-11-30 10:00 → 2026-12-01 10:00, B&H +$25.32;
overlaps this dev window by 16h, so it is only a weak out-of-sample check).
"Mirror" = dev with every 1-minute return inverted (a −283 bps downtrend).
"Flat avg" = mean over five zero-drift random walks with dev's 1-minute
volatility (7.25 bps).

| Candidate | Dev PnL | Trades | MaxDD | w29 / w30 / w01 | Mirror | Flat avg | Verdict |
|---|---|---|---|---|---|---|---|
| buy-and-hold (GL) | +25.255323 | 1 | 1.94% | — | — | — | passes gate, 1 trade |
| hold-cash (GL) | +0.000000 | 0 | 0.00% | — | — | — | fails gate (0, no trade) |
| momentum baseline (GL) | +29.666935 | 1 | 1.94% | — | — | — | passes gate, 1 trade |
| ema-cross baseline (GL) | −107.374074 | 72 | 11.43% | — | — | — | whipsaw; fees $27.49 |
| adx-momentum baseline (GL) | −40.004756 | 28 | 5.25% | — | — | — | fails gate |
| rsi-bollinger baseline (GL) | −14.902174 | 13 | 2.30% | — | — | — | fails gate |
| EMA 8/21 cross (sim) | −107.37 | 72 | 11.43% | — | — | — | fast crosses churn |
| EMA 12/48 cross (sim) | −43.09 | 36 | 5.87% | — | — | — | still churns |
| Momentum 240, T50, trail100 (sim) | +24.72 | 2 | 1.22% | −14.8 / −9.0 / +27.7 | — | — | 2 trades, knife-edge |
| Momentum 60, T30, trail100, cd240 (sim) | +38.30 | 2 | 1.22% | −5.3 / +3.1 / +6.0 | — | — | best dev, 2 trades |
| Momentum 60, T50, trail100, cd240 (sim) | +33.70 | 2 | 1.22% | +16.3 / +22.3 / +5.9 | — | — | 2 trades |
| Core 100% (all cash) + sleeve, single-stage n60 (sim) | +33.70 | 2 | 1.22% | +16.3 / +21.1 / +5.9 | — | — | sleeve starved: core takes all cash |
| Core 85% + sleeve $200, single-stage n60 (sim) | +30.70 | 12 | 1.11% | +14.8 / +16.7 / +7.6 | — | — | 12 trades |
| Core 85% + sleeve $200, single-stage n45 (sim) | +37.10 | 20 | 1.12% | +16.4 / +17.9 / +8.7 | −12.0 | −16.7 | best dev before staging; flat bleed |
| Core 85% + sleeve, staged T50→T90, trail120 (sim) | +34.38 | 21 | 1.25% | +15.2 / +13.1 / +25.3 | −11.6 | −9.6 | **FINAL (GL below)** |

Why the final design won: the staged core entry (half at +50 bps, rest at
+90 bps on the 45-bar return) halves the money at risk on a weak blip,
which is what cuts the flat-window bleed from −$16.7 to −$9.6 average and
lifts the all-real-window sum to +$88.0 — near the best of any variant
tested (+$91.2 for an unstaged T70 variant that bleeds −$19.9 on the mirror
window and −$17.5 on flat windows, so the staged design trades a little
real-window sum for much better worst cases); the 120 bps trail sits in
the middle of the 100–130 bps plateau on dev (+$35.7/+$35.2/+$34.4/+$33.4)
and is the best of the four on the real-window sum and the flat-window
average, while the 80 bps trail collapses to +$14.5 on dev; the 240-bar
cooldown after a core exit blocks the bounce re-entry that cost $13–19 on
dev in the no-cooldown variants; and the sleeve, funded by the 15% of
equity the core leaves behind, trades through the 1,000-bar core hold
(9 round trips on dev) and keeps the trade count at 21 instead of 2.

Two simulator bugs found and fixed during the search: (1) an early
staged-exit test multiplied the sell quantity by the trail value instead of
the fraction, producing impossible sells — every staged-exit number from
before the fix was discarded; (2) an early 2x-fee comparison reused one
strategy closure across both runs, so its state leaked between runs — all
2x numbers were re-run with fresh state per run. The final numbers below
are all from the fixed simulator, and the dev row is confirmed by
grade-local.

## 3. Final parameters

| Parameter | Value |
|---|---|
| Core entry, stage 1 | 45-bar log return ≥ +50 bps, half of 85% of equity |
| Core entry, stage 2 | 45-bar log return ≥ +90 bps, top up to 85% of equity |
| Core exit | close 120 bps below peak close since entry (whole tranche) |
| Core re-entry cooldown | 240 bars after an exit |
| Sleeve lot / max lots / spacing | $200 / 2 / 30 bars |
| Sleeve gate | 240-bar log return ≥ +20 bps |
| Sleeve entry | close ≥ 40 bps below 60-bar high and 15-bar return < 0 |
| Sleeve exits | +70 bps above entry; 60 bps below own peak; −120 bps hard stop; 240-bar return < 0 |
| Max slippage | 200 bps |
| Client ids | core<n> / corex<n> / sleeve<n> / sleevex<n>, monotonic |

All thresholds are integer ratios in main.ts (e.g. +50 bps over 45 bars is
`close[i] * 1,000,000 >= close[i-45] * 1,005,013`, since exp(0.005) =
1.0050125…); no floats, no clock, no randomness anywhere in the bot.

## 4. Sensitivity checks (local replay, one parameter at a time)

Center (staged T50→T90, trail 120, cd 240, pct 85, sleeve pb40/rec70/tr60):
dev +$34.38, 21 trades, maxDD 1.25%; real-window sum +$88.0; mirror −$11.6;
flat avg −$9.6; 2x fees dev +$32.57. Every row below is a one-parameter
perturbation of this shipped point (same staged design).

| Perturbation | Dev PnL | Dev trades | Real sum | Mirror | Flat avg |
|---|---|---|---|---|---|
| stage-2 threshold 90 / 120 bps | +34.4 / +33.1 | 21 | +88.0 / +83.2 | −11.6 / −6.1 | −9.6 / −8.2 |
| trail 100 / 110 / 120 / 130 bps | +35.7 / +35.2 / +34.4 / +33.4 | 21 | +80.4 / +76.8 / +88.0 / +86.5 | −10.0 / −10.2 / −11.6 / −12.2 | −14.1 / −11.5 / −9.6 / −10.8 |
| cooldown 120 / 180 / 240 / 300 / 360 | +23.8 / +34.4 / +34.4 / +34.4 / +34.4 | 23 / 21 / 21 / 21 / 21 | +68.0 / +80.0 / +88.0 / +88.0 / +88.0 | −17.9 / −19.1 / −11.6 / −11.6 / −11.6 | −14.2 / −14.5 / −9.6 / −10.2 / −8.0 |
| core pct 70 / 75 / 80 / 85 / 90 | +31.4 / +32.1 / +33.8 / +34.4 / +34.8 | 23 / 21 / 21 / 21 / 21 | +78.2 / +81.8 / +86.1 / +88.0 / +85.5 | −9.1 / −9.8 / −10.6 / −11.6 / −11.9 | −8.4 / −9.1 / −9.6 / −9.6 / −8.9 |
| sleeve pb/rec/tr 35/55/45 / 40/60/50 / 40/70/60 / 50/70/60 / 60/80/60 | +32.6 / +33.3 / +34.4 / +31.9 / +32.3 | 27 / 23 / 21 / 13 / 7 | +83.9 / +85.8 / +88.0 / +81.5 / +84.4 | −11.1 / −11.8 / −11.6 / −11.7 / −13.1 | −9.9 / −9.9 / −9.6 / −9.9 / −8.9 |
| sleeve gate 0 / 20 / 50 bps | +34.4 / +34.4 / +33.8 | 21 / 21 / 13 | +86.6 / +88.0 / +84.5 | −11.6 / −11.6 / −11.7 | −10.3 / −9.6 / −8.8 |
| sleeve lot $150 / $200 / $250 | +34.3 / +34.4 / +34.4 | 21 | +88.0 / +88.0 / +88.0 | −11.4 / −11.6 / −12.0 | −9.3 / −9.6 / −10.0 |
| core threshold T45 (cliff, single-stage ref) | +35.8 | 22 | +21.9 | — | — |
| core n75 (cliff, single-stage ref) | +34.7 | 22 | +14.5 | — | — |

Every perturbation of the shipped point stays positive on dev (+$23.8…
+$35.7) and at 2x fees. Two cliffs were found and are the reason the
shipped point is where it is: core threshold 45 (vs 50) flips w29/w30 from
+$16/+$17 to −$10.5/−$12.2, and core window 75 (vs 45/60) flips them to
−$14.8/−$13.8 — both are single-entry-timing lotteries on those windows,
and the shipped 45-bar / +50 bps point sits on the good side of both with
T55/T60 identical to T50 (no entry fires between 50 and 60 bps on any
real window, so the threshold is not knife-edge upward). The cooldown
plateau (180–360 bars all give the same dev trade) and the pct plateau
(80–90) are why 240 bars and 85% were picked as middles, not maxima.

## 5. Subwindow PnL (official grade-local 1-hour blocks)

+0.00 / +0.00 / −0.54 / +7.12 / +5.45 / +4.39 / −1.52 / −1.48 / +12.53 /
+6.15 / +0.37 / −1.91 / +1.50 / +1.59 / +3.57 / +2.12 / +5.83 / −0.67 /
−0.46 / −9.65 / 0.00 / 0.00 / 0.00 / 0.00 USDC (sums to +34.378838).

240-bar slices (simulator): +6.58 / +6.84 / +17.15 / +8.77 / −4.96 / +0.00
USDC. The profit is not one lucky bar: 4 of 6 slices are positive, none is
worse than −$4.96, and the worst 1-hour block is −$9.65 (the core's
trailing-stop exit). No slice depends on a single trade: the core's one big
leg is spread over four positive slices, and the sleeve made 9 round trips
on dev.

## 6. grade-local runs (both `--driver process --worktree`)

Run 1 and run 2, each of which executes the bot twice internally:

| Metric | Run 1 | Run 2 |
|---|---|---|
| Net PnL (USDC) | +34.378838 | +34.378838 |
| Trades | 21 | 21 |
| Max drawdown | 0.012469469 | 0.012469469 |
| Sharpe | 0.048090269 | 0.048090269 |
| Sortino | 0.081451429 | 0.081451429 |
| Fees (USDC) | 1.793383 | 1.793383 |
| Net PnL at 2x fees (USDC) | +32.573710 (grader cost_sensitivity) | +32.573710 (grader cost_sensitivity) |
| Rejected orders | 0 | 0 |
| Return | 0.034378838 | 0.034378838 |
| Exposure | 0.639462938 | 0.639462938 |
| Guardrails | trades_ok, drawdown_ok, compliant | same |
| `result_sha256` | snapshot-dependent (see note) | — |
| `action_log_sha256` | 0ae4f1bab422aa231e6ea8617bd930529f55b8320cbea652068027dede5f3777 | identical |
| Reproduced (two executions) | true | true |

Seed: 3085207257362906057. Docker driver is not available on this machine
(`docker is not runnable: spawnSync docker ENOENT`), so the process driver
was used, as the task allows. The only grade-local note is the expected
one: the server grades on Node v26.13.1 while this machine runs v24.22.1,
which moves `result_sha256` but not the score. `result_sha256` also moves
with the worktree snapshot (any added/edited file changes it), so no single
value is quoted here; the stable identifier is `action_log_sha256`, identical
across every run. The simulator's 2x-fee figure (+32.569944) differs from the
grader's cost_sensitivity (+32.573710) by $0.0038 (rounding in the sim).

Simulator vs grade-local, final bot (dev): PnL +34.378838 vs +34.378838
($0.000000 difference), trades 21 vs 21, maxDD 0.012469469 vs 0.012469469,
fees 1.793383 vs 1.793383. The simulator also reproduces buy-and-hold
exactly (+25.255323, 1 trade, maxDD 1.94%, fees 0.81) and hold-cash
(+0.000000).

Dev fills (simulator, identical to the graded action log): core buys fill
at bars 174 ($425.00 at $58,335.99) and 184 ($424.88 at $58,600.22); nine
sleeve round trips fill between bars 265 and 1162 (lots $150.12–$155.21,
compounding from their own proceeds); the core tranche sells at bar 1177
($880.07 at $60,593.55). No order was rejected.

## 7. Race-window expectations and risks (honest assessment)

- The dev gate passes with wide margin (+$34.38 vs the >$0 requirement),
  and the bot beats every house baseline on dev (best, momentum, +$29.67
  with 1 trade; the bot's +$34.38 comes with 21 trades).
- The race window is a fresh 24 hours. The bot's expected race PnL is
  roughly: (a sustained multi-hour uptrend) → +$10…+$35 on the core plus
  a few dollars from the sleeve; (a flat window) → about −$10 on average
  (five simulated zero-drift windows: −$19.74 / −$14.64 / −$20.08 / −$3.09
  / +$9.40); (a downtrend) → about −$12 (mirrored dev: −$11.64). Max
  drawdown stays ≤3.1% even in the worst simulated window, far under the
  25% guardrail, so the binding risk is not the guardrail — it is that
  the race window has no trend to ride, in which case the bot grinds
  small losses like every other trend follower, and ranking then depends
  on who bled least.
- The core's single big trade is the profit engine, and one trade per
  window is a small sample: the +50/+90 bps staging and the 240-bar
  cooldown are justified by the filter's selectivity across four real
  windows and six synthetic ones, not by a large number of observations.
  A race window whose rally is slower than +50 bps per 45 bars will not
  trigger the core at all — the sleeve alone would then carry the window
  (it needs only a +20 bps 240-bar return and a 40 bps dip, and the
  combined bot made 8–21 trades on every real window tested).
- The two known opponent dev scores (ning-light "Slow-Trend Rider" 35.7,
  zexx 30.8) sit in the same band as this bot's 34.38; dev scores do not
  decide the prize, and the race window will reshuffle everyone.
