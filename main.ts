// Hourly SOL/USDC paper bot (make.fun u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc).
//
// Deterministic, long-only, paper only: no keys, no clock, no randomness, no
// network. Cash is the default position. A name is bought only when it breaks
// out of its prior 24-hour range in calm-enough volatility, and it is sold by
// a trailing stop, a hard stop, or a portfolio daily-loss halt. This is a
// Donchian-breakout design, deliberately not a plain EMA crossover: in a
// falling 72-hour window it mostly sits in cash and beats buy-and-hold by
// losing less; in a rising window breakouts rotate capital into the strongest
// names at up to 18% of equity each.
//
//   Entry (decided on a close, filled at the next open): close above the
//     highest high of the prior 24 bars, 12-bar momentum positive, close above
//     the 36-bar simple average, and ATR(14)/close at most 1.2% (volatility
//     filter: breakouts in a volatility spike are skipped). Candidates are
//     ranked by breakout strength per unit of volatility; at most 4 buys per
//     bar, each topping the name up toward 18% of equity, only for gaps above
//     3% of equity. An exited name cools down for 8 bars.
//   Exit (whole position, checked every bar, no buys on a sell bar): close at
//     least 3% below the highest close since entry (trailing stop), position
//     worth at most 96% of cost (hard stop), or equity at least 2.5% below
//     the UTC day's starting equity (daily-loss halt: sell everything and buy
//     nothing more that UTC day).
//   Guardrail: at bars 24/36/48/60 of the scored window, if fewer than 10
//     orders have been sent, one 2.5%-of-equity buy of the strongest 12-bar
//     momentum name keeps the >=8-trade minimum safe in a quiet window.
//   Buys are capped by cash, the harness weight room, the minimum notional,
//     and pool impact (skipped above 60 bps). Slippage caps: 100 bps buys,
//     250 bps sells. Malformed/non-finite bars never produce an order.
//
// Orders decided on bar k fill at bar k+1's open per agent-fun/bars-replay/v1;
// the replay flattens everything at the end. See STRATEGY.md.

import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const LOOKBACK_BARS = 24;
const MOMENTUM_BARS = 12;
const TREND_BARS = 36;
const ATR_BARS = 14;
const VOL_CAP = 0.012;
const TARGET_WEIGHT = 0.18;
const MIN_GAP = 0.03;
const TOP_N = 4;
const TRAIL_STOP = 0.03;
const HARD_STOP_PCT = 96n;
const DAILY_LOSS = 0.025;
const COOLDOWN_BARS = 8;
const BUY_SLIPPAGE_BPS = 100;
const SELL_SLIPPAGE_BPS = 250;
const MAX_IMPACT_BPS = 60n;
const GUARDRAIL_BARS = [24, 36, 48, 60];
const GUARDRAIL_MIN_ORDERS = 10;
const GUARDRAIL_WEIGHT = 0.025;

interface Candle { h: number; l: number; c: number; }

const history = new Map<string, Candle[]>();
const cooldownUntil = new Map<string, number>();
const peakClose = new Map<string, number>();
const dayStartEquity = new Map<number, number>();
let firstTradableSeq = -1;
let ordersSent = 0;
let haltDay = -1;

function candles(symbol: string): Candle[] {
  return history.get(symbol) ?? [];
}

function closeOf(symbol: string): number | null {
  const h = candles(symbol);
  const c = h.length > 0 ? h[h.length - 1]!.c : NaN;
  return Number.isFinite(c) && c > 0 ? c : null;
}

/** Mean true range over the last ATR_BARS bars, as a fraction of the close. */
function volatility(symbol: string): number | null {
  const h = candles(symbol);
  if (h.length < 2) return null;
  const close = h[h.length - 1]!.c;
  if (!Number.isFinite(close) || close <= 0) return null;
  let sum = 0;
  let n = 0;
  for (let i = Math.max(1, h.length - ATR_BARS); i < h.length; i++) {
    const bar = h[i]!;
    const prev = h[i - 1]!.c;
    const tr = Math.max(bar.h - bar.l, Math.abs(bar.h - prev), Math.abs(bar.l - prev));
    if (!Number.isFinite(tr) || tr < 0) return null;
    sum += tr;
    n++;
  }
  if (n === 0) return null;
  const vol = sum / n / close;
  return Number.isFinite(vol) && vol >= 0 ? vol : null;
}

function momentum(symbol: string, bars: number): number | null {
  const h = candles(symbol);
  if (h.length <= bars) return null;
  const base = h[h.length - 1 - bars]!.c;
  const close = h[h.length - 1]!.c;
  if (!Number.isFinite(base) || base <= 0 || !Number.isFinite(close) || close <= 0) return null;
  const m = close / base - 1;
  return Number.isFinite(m) ? m : null;
}

function simpleAverage(symbol: string, bars: number): number | null {
  const h = candles(symbol);
  if (h.length === 0) return null;
  const slice = h.slice(-bars);
  let sum = 0;
  for (const bar of slice) {
    if (!Number.isFinite(bar.c) || bar.c <= 0) return null;
    sum += bar.c;
  }
  const avg = sum / slice.length;
  return Number.isFinite(avg) && avg > 0 ? avg : null;
}

interface Candidate { symbol: string; score: number; }

/** Breakout candidates: range break + momentum + trend + calm volatility. */
function breakout(symbol: string): Candidate | null {
  const h = candles(symbol);
  if (h.length <= LOOKBACK_BARS) return null;
  const close = closeOf(symbol);
  const vol = volatility(symbol);
  const mom = momentum(symbol, MOMENTUM_BARS);
  const trend = simpleAverage(symbol, TREND_BARS);
  if (close === null || vol === null || mom === null || trend === null) return null;
  if (vol > VOL_CAP || mom <= 0 || close <= trend) return null;
  let priorHigh = 0;
  for (const bar of h.slice(-LOOKBACK_BARS - 1, -1)) {
    if (!Number.isFinite(bar.h) || bar.h <= 0) return null;
    if (bar.h > priorHigh) priorHigh = bar.h;
  }
  if (priorHigh <= 0 || close < priorHigh) return null;
  const score = (close / priorHigh - 1) / Math.max(vol, 1e-9);
  return Number.isFinite(score) ? { symbol, score } : null;
}

function buyOrder(state: BarsState, symbol: string, want: bigint, cashLeft: bigint): OrderInput | null {
  if (want <= 0n || cashLeft <= 0n) return null;
  let amount = want > cashLeft ? cashLeft : want;
  const room = state.weightRoom(symbol);
  if (amount > room) amount = room;
  if (amount <= 0n || amount < BigInt(state.hello.fees.min_notional_quote_units)) return null;
  const impact = state.impactBps(symbol, amount);
  if (impact !== null && impact > MAX_IMPACT_BPS) return null;
  return { side: 'buy', symbol, notional_quote_units: amount, max_slippage_bps: BUY_SLIPPAGE_BPS };
}

await runBars({
  onBatch(state, batch) {
    for (const bar of batch.bars) {
      const h = Number(bar.h);
      const l = Number(bar.l);
      const c = Number(bar.c);
      if (!Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(c) || h <= 0 || l <= 0 || c <= 0) continue;
      const list = history.get(bar.symbol) ?? [];
      list.push({ h, l, c });
      history.set(bar.symbol, list);
    }
    if (state.warmingUp) return [];
    if (firstTradableSeq < 0) firstTradableSeq = state.seq;
    const rel = state.seq - firstTradableSeq;
    const cap = state.hello.caps.max_orders_per_bar;
    const equity = Number(state.equity);
    if (!Number.isFinite(equity) || equity <= 0) return [];

    // Daily-loss halt bookkeeping, by UTC day of the batch close time.
    const day = Math.floor(batch.t / 86_400_000);
    if (!dayStartEquity.has(day)) dayStartEquity.set(day, equity);
    const dayStart = dayStartEquity.get(day)!;
    const dailyLossHit = equity < dayStart * (1 - DAILY_LOSS);
    if (dailyLossHit && state.positions.size > 0) haltDay = day;

    // Exits first: trailing stop, hard stop, or the daily-loss halt.
    const orders: OrderInput[] = [];
    for (const [symbol, held] of state.positions) {
      const close = closeOf(symbol);
      if (close === null) continue;
      const peak = Math.max(peakClose.get(symbol) ?? close, close);
      peakClose.set(symbol, peak);
      const value = state.value(symbol, held.qty);
      const hardStop = value * 100n <= held.cost * HARD_STOP_PCT;
      const trailStop = close <= peak * (1 - TRAIL_STOP);
      if (dailyLossHit || hardStop || trailStop) {
        orders.push({ side: 'sell', symbol, qty: held.qty, max_slippage_bps: SELL_SLIPPAGE_BPS });
        cooldownUntil.set(symbol, rel + COOLDOWN_BARS);
        peakClose.delete(symbol);
      }
    }
    // Forget peaks of names no longer held (filled sells, final flatten).
    for (const symbol of [...peakClose.keys()]) {
      if (!state.positions.has(symbol)) peakClose.delete(symbol);
    }
    if (orders.length > 0) {
      const sent = orders.slice(0, cap);
      ordersSent += sent.length;
      return sent;
    }
    if (haltDay === day) return [];

    // Entries: strongest calm breakouts first, topped up toward the target.
    let cashLeft = state.cash;
    const candidates = state.hello.symbols
      .map(({ symbol }) => breakout(symbol))
      .filter((cand): cand is Candidate => cand !== null && (cooldownUntil.get(cand.symbol) ?? -1) <= rel)
      .sort((a, b) => b.score - a.score || (a.symbol < b.symbol ? -1 : 1));
    for (const cand of candidates.slice(0, TOP_N)) {
      if (orders.length >= cap) break;
      const held = state.positions.get(cand.symbol);
      const current = held === undefined ? 0 : Number(state.value(cand.symbol, held.qty));
      if (!Number.isFinite(current) || current < 0) continue;
      const gap = TARGET_WEIGHT * equity - current;
      if (!Number.isFinite(gap) || gap <= MIN_GAP * equity) continue;
      const order = buyOrder(state, cand.symbol, BigInt(Math.floor(gap)), cashLeft);
      if (order?.side === 'buy') {
        orders.push(order);
        cashLeft -= BigInt(order.notional_quote_units);
      }
    }

    // >=8-trade guardrail, checked only on the fixed marks above.
    if (orders.length === 0 && GUARDRAIL_BARS.includes(rel) && ordersSent < GUARDRAIL_MIN_ORDERS && cap > 0) {
      let best: string | undefined;
      let bestMom = -Infinity;
      for (const { symbol } of state.hello.symbols) {
        if ((cooldownUntil.get(symbol) ?? -1) > rel) continue;
        const mom = momentum(symbol, MOMENTUM_BARS);
        if (mom !== null && mom > bestMom) { bestMom = mom; best = symbol; }
      }
      const fallback = best ?? state.hello.symbols.find(({ symbol }) => state.close(symbol) !== null)?.symbol;
      if (fallback !== undefined) {
        const order = buyOrder(state, fallback, BigInt(Math.floor(equity * GUARDRAIL_WEIGHT)), cashLeft);
        if (order !== null) orders.push(order);
      }
    }

    const sent = orders.slice(0, cap);
    ordersSent += sent.length;
    return sent;
  },
});
