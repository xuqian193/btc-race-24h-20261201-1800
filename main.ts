// Slow-trend rider plus dip-buying sleeve. Trades cbBTC against USDC on
// 1-minute bars, long only, from $1,000 of paper money.
//
// Every choice comes from bar closes only, with exact integer math, no clock
// and no randomness: two runs on the same bars answer alike, order for order.
//
// Design:
//  1. Core rider (the profit engine, up to 85% of equity). It buys half its
//     target when the 45-bar log return first reaches +50 bps, then tops up
//     to the full target when the same return reaches +90 bps, so a weak
//     blip only ever puts half the money in. It exits the whole core tranche
//     when the close falls 120 bps below the peak close seen since entry,
//     and it waits 240 bars after an exit before it may enter again, so a
//     dying bounce cannot suck it straight back in.
//  2. Sleeve (the trade-count engine, $200 lots, at most 2 open). While the
//     240-bar log return stays at or above +20 bps, it buys a lot when the
//     close sits 40 bps or more below its 60-bar high and the 15-bar return
//     is negative, then sells that lot at +70 bps above its entry, or 60 bps
//     below its own peak, or 120 bps below its entry, or when the 240-bar
//     return turns negative. The sleeve keeps trading through the long core
//     hold, which is what keeps the trade count healthy in a quiet window.
//
// Quantities come from the harness fill reports, keyed by client_id, never
// from an estimate: a buy sets its tranche quantity from the fill, a
// rejected buy deletes its tranche, a rejected sell restores it. A
// state.positions check at the top of each batch is the backstop.
//
// Thresholds are integer ratios, never floats: a log return of +50 bps over
// 45 bars means close[i] / close[i-45] >= exp(0.005) = 1.0050125..., tested
// here with cross multiplication against 1005013 / 1000000. Same for +90
// bps (1009041) and +20 bps over 240 bars (1002002). Trails and pullbacks
// are plain bps ratios on closes.

import { runBars } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const SLIPPAGE_BPS = 200;
const MIN_BUY = 100000000n;
const CORE_PCT = 85n;
const COOLDOWN_BARS = 240;
const SLEEVE_LOT = 200000000n;
const SLEEVE_MAX_LOTS = 2;
const SLEEVE_SPACING = 30;
const RET_DEN = 1000000n;
const RET50 = 1005013n;
const RET90 = 1009041n;
const RET20 = 1002002n;

// Quantity of the asset worth `spend` quote units at `price`, rounded up to
// the next 1e-8 unit: value = qty * price / 10^7, so qty >= spend * 10^7 / price.
function qtyForValue(spend: bigint, price: bigint): bigint {
  return (spend * 10000000n + price - 1n) / price;
}

function lookback(closes: (bigint | null)[], i: number, w: number): bigint | null {
  if (i < w) return null;
  const c = closes[i - w];
  return c === undefined ? null : c;
}

interface Lot {
  qty: bigint;
  entry: bigint;
  peak: bigint;
}

interface Pending {
  side: 'buy' | 'sell';
  kind: 'core' | 'coreTop' | 'sleeve';
  lot: Lot | null;
  qtyBefore: bigint;
  stageBefore: number;
  peakBefore: bigint;
  exitBefore: number;
}

const closes: (bigint | null)[] = [];
let coreQty = 0n;
let corePeak = 0n;
let coreStage = 0;
let lastCoreExit = -1000000;
let sleeveLots: Lot[] = [];
let lastSleeveBuy = -1000000;
let coreBuyN = 0;
let coreSellN = 0;
let sleeveBuyN = 0;
let sleeveSellN = 0;
const pending = new Map<string, Pending>();

await runBars({
  onBatch(state, batch) {
    const i = state.seq;
    const bar = batch.bars.find((b) => b.symbol === SYMBOL);
    const close = bar === undefined ? null : BigInt(bar.c);
    closes[i] = close;

    // Fold the previous batch's fills in first: exact quantities, and undo
    // any send-time bookkeeping for an order the market refused.
    for (const fill of batch.fills) {
      const rec = pending.get(fill.client_id);
      if (rec === undefined) continue;
      pending.delete(fill.client_id);
      if (fill.status === 'filled') {
        if (fill.side === 'buy') {
          if (rec.kind === 'core') {
            coreQty = BigInt(fill.qty);
          } else if (rec.kind === 'coreTop') {
            coreQty = rec.qtyBefore + BigInt(fill.qty);
          } else if (rec.lot !== null) {
            rec.lot.qty = BigInt(fill.qty);
          }
        }
      } else if (fill.side === 'buy') {
        if (rec.kind === 'core') {
          coreQty = 0n;
          coreStage = 0;
          corePeak = 0n;
        } else if (rec.kind === 'coreTop') {
          coreQty = rec.qtyBefore;
        } else if (rec.lot !== null) {
          const at = sleeveLots.indexOf(rec.lot);
          if (at >= 0) sleeveLots.splice(at, 1);
        }
      } else if (rec.kind === 'core') {
        coreQty = rec.qtyBefore;
        coreStage = rec.stageBefore;
        corePeak = rec.peakBefore;
        lastCoreExit = rec.exitBefore;
      } else if (rec.lot !== null) {
        sleeveLots.push(rec.lot);
      }
    }

    // Backstop: the harness account is the truth about what is held.
    const held = state.positions.get(SYMBOL);
    const posQty = held === undefined ? 0n : held.qty;
    const tracked = coreQty + sleeveLots.reduce((s, d) => s + d.qty, 0n);
    if (posQty === 0n) {
      coreQty = 0n;
      coreStage = 0;
      corePeak = 0n;
      sleeveLots = [];
    } else if (tracked !== posQty) {
      const diff = posQty - tracked;
      coreQty += diff;
      if (coreQty < 0n) coreQty = 0n;
    }

    const orders: { side: 'buy' | 'sell'; client_id: string; symbol: string; notional_quote_units?: bigint; qty?: bigint; max_slippage_bps: number }[] = [];
    if (close === null) return orders;
    const now = close;
    const cash = state.cash;
    let spent = 0n;

    // Core exit: the whole core tranche, on a 120 bps pullback from its peak.
    if (coreQty > 0n) {
      if (now > corePeak) corePeak = now;
      const coreValue = state.value(SYMBOL, coreQty);
      if (now * 10000n < corePeak * 9880n && (coreValue >= 1000000n || coreQty === posQty)) {
        coreSellN += 1;
        const id = 'corex' + String(coreSellN);
        pending.set(id, { side: 'sell', kind: 'core', lot: null, qtyBefore: coreQty, stageBefore: coreStage, peakBefore: corePeak, exitBefore: lastCoreExit });
        orders.push({ side: 'sell', client_id: id, symbol: SYMBOL, qty: coreQty, max_slippage_bps: SLIPPAGE_BPS });
        lastCoreExit = i;
        coreQty = 0n;
        coreStage = 0;
      }
    }

    // Sleeve exits, one sell per lot that trips any of its rules.
    const keep: Lot[] = [];
    for (const lot of sleeveLots) {
      if (now > lot.peak) lot.peak = now;
      const recovered = now * 10000n >= lot.entry * 10070n;
      const trailed = now * 10000n < lot.peak * 9940n;
      const stopped = now * 10000n < lot.entry * 9880n;
      const c240 = lookback(closes, i, 240);
      const regimeOff = c240 !== null && now < c240;
      const lotValue = state.value(SYMBOL, lot.qty);
      if ((recovered || trailed || stopped || regimeOff) && (lotValue >= 1000000n || lot.qty === posQty)) {
        sleeveSellN += 1;
        const id = 'sleevex' + String(sleeveSellN);
        pending.set(id, { side: 'sell', kind: 'sleeve', lot, qtyBefore: 0n, stageBefore: 0, peakBefore: 0n, exitBefore: 0 });
        orders.push({ side: 'sell', client_id: id, symbol: SYMBOL, qty: lot.qty, max_slippage_bps: SLIPPAGE_BPS });
      } else {
        keep.push(lot);
      }
    }
    sleeveLots = keep;

    // Core entry, in two stages on the 45-bar return.
    const c45 = lookback(closes, i, 45);
    if (c45 !== null && i - lastCoreExit >= COOLDOWN_BARS && now * RET_DEN >= c45 * RET50) {
      if (coreStage === 0) {
        const target = (state.equity * CORE_PCT) / 100n;
        let spend = target / 2n;
        if (spend < MIN_BUY) spend = target;
        if (spend > cash - spent) spend = cash - spent;
        if (spend >= MIN_BUY) {
          coreBuyN += 1;
          const id = 'core' + String(coreBuyN);
          pending.set(id, { side: 'buy', kind: 'core', lot: null, qtyBefore: 0n, stageBefore: 0, peakBefore: 0n, exitBefore: 0 });
          orders.push({ side: 'buy', client_id: id, symbol: SYMBOL, notional_quote_units: spend, max_slippage_bps: SLIPPAGE_BPS });
          spent += spend;
          coreQty = qtyForValue(spend, now);
          corePeak = now;
          coreStage = 1;
        }
      } else if (coreStage === 1 && now * RET_DEN >= c45 * RET90) {
        const target = (state.equity * CORE_PCT) / 100n;
        const cur = state.value(SYMBOL, coreQty);
        let spend = target - cur;
        if (spend > cash - spent) spend = cash - spent;
        if (spend >= MIN_BUY) {
          coreBuyN += 1;
          const id = 'core' + String(coreBuyN);
          pending.set(id, { side: 'buy', kind: 'coreTop', lot: null, qtyBefore: coreQty, stageBefore: 0, peakBefore: 0n, exitBefore: 0 });
          orders.push({ side: 'buy', client_id: id, symbol: SYMBOL, notional_quote_units: spend, max_slippage_bps: SLIPPAGE_BPS });
          spent += spend;
          coreQty += qtyForValue(spend, now);
          coreStage = 2;
        }
      }
    }

    // Sleeve entry: a dip inside an uptrend.
    if (sleeveLots.length < SLEEVE_MAX_LOTS && i - lastSleeveBuy >= SLEEVE_SPACING && i >= 240) {
      const c240 = lookback(closes, i, 240);
      const c15 = lookback(closes, i, 15);
      if (c240 !== null && c15 !== null && now * RET_DEN >= c240 * RET20 && now < c15) {
        let hi = 0n;
        for (let k = i - 60 < 0 ? 0 : i - 60; k <= i; k++) {
          const c = closes[k];
          if (c !== null && c !== undefined && c > hi) hi = c;
        }
        if (now * 10000n <= hi * 9960n) {
          let spend = SLEEVE_LOT;
          if (spend > cash - spent) spend = cash - spent;
          if (spend >= MIN_BUY) {
            sleeveBuyN += 1;
            const id = 'sleeve' + String(sleeveBuyN);
            const lot: Lot = { qty: qtyForValue(spend, now), entry: now, peak: now };
            pending.set(id, { side: 'buy', kind: 'sleeve', lot, qtyBefore: 0n, stageBefore: 0, peakBefore: 0n, exitBefore: 0 });
            orders.push({ side: 'buy', client_id: id, symbol: SYMBOL, notional_quote_units: spend, max_slippage_bps: SLIPPAGE_BPS });
            spent += spend;
            sleeveLots.push(lot);
            lastSleeveBuy = i;
          }
        }
      }
    }

    return orders;
  },
});
