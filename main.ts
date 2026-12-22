/* Two-tier dip rotation strategy (pure bigint, deterministic):
 * - Tier 1: broad capitulation flush (deep basket & symbol drawdowns, full size, rotation).
 * - Tier 2: low-volatility pullback probe (shallow dips under low realized MAD, small size).
 */
import {
  BPS,
  runBars,
  type BarsState,
  type Batch,
  type BuyInput,
  type OrderInput,
  type SellInput,
} from './vendor/makefun-bars.ts';

const MIN_HISTORY_BARS = 12;
const LOOKBACK_BARS = 24;
const BASKET_DD_ENTRY_BPS = 350n;
const SYMBOL_DD_ENTRY_BPS = 500n;
const LOW_VOL_MAD_BPS = 40n;
const T2_BASKET_DD_ENTRY_BPS = 125n;
const T2_SYMBOL_DD_ENTRY_BPS = 200n;
const MAX_POSITIONS = 4;
const T2_MAX_POSITIONS = 2;
const MAX_NEW_BUYS_PER_BAR = 2;
const FULL_WEIGHT_BPS = 2450n;
const T2_WEIGHT_BPS = 600n;
const MIN_SLICE_BPS = 100n;
const MAX_ENTRY_IMPACT_BPS = 75n;
const TAKE_PROFIT_BPS = 350n;
const T2_TAKE_PROFIT_BPS = 150n;
const STOP_LOSS_BPS = 700n;
const MAX_HOLD_BARS = 18;
const T2_MAX_HOLD_BARS = 12;
const SOFT_DD_BRAKE_BPS = 800n;
const HARD_DD_STOP_BPS = 1500n;
const BRAKE_COOLDOWN_BARS = 12;
const STOP_COOLDOWN_BARS = 6;
const EXIT_COOLDOWN_BARS = 2;
const MIN_ROTATE_HOLD_BARS = 2;
const ROTATE_SPREAD_BPS = 300n;
const BUY_MAX_SLIPPAGE_BPS = 200;
const SELL_MAX_SLIPPAGE_BPS = 300;

const closes = new Map<string, bigint[]>();
const basketRets: bigint[] = [];
const entryMeta = new Map<string, { entrySeq: number; tier: 1 | 2 }>();
const cooldownUntil = new Map<string, number>();
const pendingBuyTier = new Map<string, 1 | 2>();
const pendingSellIsStop = new Map<string, boolean>();

let peakEquity = 0n;
let brakePeakEquity = 0n;
let brakeUntil = -1;
let hardStopped = false;

function rollingDdBps(series: readonly bigint[]): bigint | null {
  const len = series.length;
  if (len < MIN_HISTORY_BARS) return null;
  const start = len > LOOKBACK_BARS ? len - LOOKBACK_BARS : 0;
  let peak = series[start]!;
  for (let i = start + 1; i < len; i++) {
    const v = series[i]!;
    if (v > peak) peak = v;
  }
  if (peak <= 0n) return null;
  const curr = series[len - 1]!;
  return ((curr - peak) * BPS) / peak;
}

function trailingMadBps(rets: readonly bigint[]): bigint {
  const len = rets.length;
  if (len === 0) return 0n;
  const start = len > LOOKBACK_BARS ? len - LOOKBACK_BARS : 0;
  const count = len - start;
  let absSum = 0n;
  for (let i = start; i < len; i++) {
    const r = rets[i]!;
    absSum += r < 0n ? -r : r;
  }
  return absSum / BigInt(count);
}

function makeSell(state: BarsState, symbol: string, qty: bigint, isStop: boolean): SellInput {
  const client_id = state.clientId();
  pendingSellIsStop.set(client_id, isStop);
  return {
    side: 'sell',
    client_id,
    symbol,
    qty,
    max_slippage_bps: SELL_MAX_SLIPPAGE_BPS,
  };
}

function makeBuy(state: BarsState, symbol: string, notional: bigint, tier: 1 | 2): BuyInput {
  const client_id = state.clientId();
  pendingBuyTier.set(client_id, tier);
  return {
    side: 'buy',
    client_id,
    symbol,
    notional_quote_units: notional,
    max_slippage_bps: BUY_MAX_SLIPPAGE_BPS,
  };
}

function liquidateAll(state: BarsState): OrderInput[] {
  const orders: OrderInput[] = [];
  const cap = state.hello.caps.max_orders_per_bar;
  for (const s of state.hello.symbols) {
    if (orders.length >= cap) break;
    const held = state.positions.get(s.symbol);
    if (held !== undefined && held.qty > 0n) {
      orders.push(makeSell(state, s.symbol, held.qty, true));
    }
  }
  return orders;
}

await runBars({
  onHello(state: BarsState): void {
    peakEquity = state.equity;
    brakePeakEquity = state.equity;
    for (const s of state.hello.symbols) {
      closes.set(s.symbol, []);
    }
  },

  onBatch(state: BarsState, batch: Batch): OrderInput[] {
    // 1. Reconcile fills from prior batch orders.
    for (const f of batch.fills) {
      if (f.status !== 'filled') continue;
      if (f.side === 'buy') {
        entryMeta.set(f.symbol, {
          entrySeq: batch.seq,
          tier: pendingBuyTier.get(f.client_id) ?? 1,
        });
      } else {
        if (!state.positions.has(f.symbol)) {
          entryMeta.delete(f.symbol);
        }
        const isStop = pendingSellIsStop.get(f.client_id) ?? false;
        cooldownUntil.set(f.symbol, batch.seq + (isStop ? STOP_COOLDOWN_BARS : EXIT_COOLDOWN_BARS));
      }
    }
    pendingBuyTier.clear();
    pendingSellIsStop.clear();

    if (state.hello.symbols.length === 0) return [];

    // 2. Update close history and equal-weight basket returns; track fresh bars.
    const fresh = new Set<string>();
    let retSum = 0n;
    let retCount = 0;
    for (const b of batch.bars) {
      fresh.add(b.symbol);
      const c = BigInt(b.c);
      let series = closes.get(b.symbol);
      if (series === undefined) {
        series = [];
        closes.set(b.symbol, series);
      }
      if (series.length > 0) {
        const prev = series[series.length - 1]!;
        if (prev > 0n) {
          retSum += ((c - prev) * BPS) / prev;
          retCount++;
        }
      }
      series.push(c);
    }
    if (retCount > 0) {
      basketRets.push(retSum / BigInt(retCount));
    }

    // 3. Warmup guard: accumulate history during warmup without trading.
    if (state.warmingUp) return [];

    // 4. Update equity peaks and reset soft-brake peak when cooldown expires.
    if (state.equity > peakEquity) peakEquity = state.equity;
    if (state.equity > brakePeakEquity) brakePeakEquity = state.equity;
    if (batch.seq === brakeUntil) brakePeakEquity = state.equity;

    // 5. Hard kill switch and soft drawdown brake.
    if (hardStopped) return [];
    if ((peakEquity - state.equity) * BPS >= HARD_DD_STOP_BPS * peakEquity) {
      hardStopped = true;
      return liquidateAll(state);
    }
    if (
      batch.seq >= brakeUntil &&
      (brakePeakEquity - state.equity) * BPS >= SOFT_DD_BRAKE_BPS * brakePeakEquity
    ) {
      brakeUntil = batch.seq + BRAKE_COOLDOWN_BARS;
      return liquidateAll(state);
    }

    // 6. Cold-start guard: require at least half the universe to have MIN_HISTORY_BARS.
    const ddMap = new Map<string, bigint>();
    for (const s of state.hello.symbols) {
      if (!fresh.has(s.symbol)) continue;
      const series = closes.get(s.symbol);
      if (series === undefined) continue;
      const dd = rollingDdBps(series);
      if (dd !== null) ddMap.set(s.symbol, dd);
    }
    if (ddMap.size * 2 < state.hello.symbols.length) return [];

    // 7. Compute basket drawdown and trailing realized MAD.
    let ddSum = 0n;
    for (const dd of ddMap.values()) ddSum += dd;
    const basketDdBps = ddSum / BigInt(ddMap.size);
    const basketMadBps = trailingMadBps(basketRets);

    // 8. Per-position exits (Stop Loss -> Take Profit -> Time Stop).
    const orders: OrderInput[] = [];
    const selling = new Set<string>();
    const caps = state.hello.caps;
    for (const s of state.hello.symbols) {
      if (orders.length >= caps.max_orders_per_bar) break;
      const sym = s.symbol;
      const held = state.positions.get(sym);
      if (held === undefined || held.qty <= 0n || !fresh.has(sym)) continue;
      const meta = entryMeta.get(sym) ?? { entrySeq: batch.seq, tier: 1 as const };
      const val = state.value(sym, held.qty);
      const age = batch.seq - meta.entrySeq;
      const tp = meta.tier === 1 ? TAKE_PROFIT_BPS : T2_TAKE_PROFIT_BPS;
      const maxHold = meta.tier === 1 ? MAX_HOLD_BARS : T2_MAX_HOLD_BARS;

      if (val * BPS <= held.cost * (BPS - STOP_LOSS_BPS)) {
        orders.push(makeSell(state, sym, held.qty, true));
        selling.add(sym);
      } else if (val * BPS >= held.cost * (BPS + tp)) {
        orders.push(makeSell(state, sym, held.qty, false));
        selling.add(sym);
      } else if (age >= maxHold) {
        orders.push(makeSell(state, sym, held.qty, false));
        selling.add(sym);
      }
    }

    // 9. Soft-brake pause check.
    if (batch.seq < brakeUntil) return orders;

    // 10. Determine active tier, rank candidates, and emit entries.
    let tier: 0 | 1 | 2 = 0;
    if (basketDdBps <= -BASKET_DD_ENTRY_BPS) {
      tier = 1;
    } else if (basketMadBps < LOW_VOL_MAD_BPS && basketDdBps <= -T2_BASKET_DD_ENTRY_BPS) {
      tier = 2;
    }
    if (tier === 0) return orders;

    const symThreshold = tier === 1 ? SYMBOL_DD_ENTRY_BPS : T2_SYMBOL_DD_ENTRY_BPS;
    const cands: Array<{ symbol: string; ddBps: bigint }> = [];
    for (const s of state.hello.symbols) {
      const sym = s.symbol;
      const ddBps = ddMap.get(sym);
      if (ddBps === undefined) continue;
      if (state.positions.has(sym) || selling.has(sym)) continue;
      if ((cooldownUntil.get(sym) ?? -1) > batch.seq) continue;
      if (ddBps <= -symThreshold) {
        cands.push({ symbol: sym, ddBps });
      }
    }
    cands.sort((a, b) => (a.ddBps < b.ddBps ? -1 : a.ddBps > b.ddBps ? 1 : 0));

    const maxSlots = Math.min(tier === 1 ? MAX_POSITIONS : T2_MAX_POSITIONS, caps.max_open_positions);
    const freeSlots = maxSlots - state.positions.size;
    const weightBps = tier === 1 ? FULL_WEIGHT_BPS : T2_WEIGHT_BPS;
    const minFromEquity = (MIN_SLICE_BPS * state.equity) / BPS;
    const minFromFee = BigInt(state.hello.fees.min_notional_quote_units);
    const minSlice = minFromEquity > minFromFee ? minFromEquity : minFromFee;
    let cashLeft = state.cash;
    let bought = 0;

    for (const cand of cands) {
      if (bought >= MAX_NEW_BUYS_PER_BAR || bought >= freeSlots) break;
      if (orders.length >= caps.max_orders_per_bar) break;
      const target = (weightBps * state.equity) / BPS;
      const room = state.weightRoom(cand.symbol);
      let slice = target < room ? target : room;
      if (cashLeft < slice) slice = cashLeft;
      if (slice < minSlice) continue;
      const impact = state.impactBps(cand.symbol, slice);
      if (impact === null || impact > MAX_ENTRY_IMPACT_BPS) continue;

      orders.push(makeBuy(state, cand.symbol, slice, tier));
      cashLeft -= slice;
      bought++;
    }

    // 11. Tier-1 rotation when full or cash-constrained and no exits/entries were emitted.
    if (
      tier === 1 &&
      bought === 0 &&
      orders.length === 0 &&
      cands.length > 0 &&
      state.positions.size > 0 &&
      (freeSlots <= 0 || cashLeft < minSlice)
    ) {
      const bestCand = cands[0]!;
      let t2Target: { symbol: string; qty: bigint; ddBps: bigint } | null = null;
      let t1Target: { symbol: string; qty: bigint; ddBps: bigint } | null = null;

      for (const s of state.hello.symbols) {
        const sym = s.symbol;
        const held = state.positions.get(sym);
        const ddBps = ddMap.get(sym);
        if (held === undefined || held.qty <= 0n || ddBps === undefined) continue;
        const meta = entryMeta.get(sym) ?? { entrySeq: batch.seq, tier: 1 as const };
        if (meta.tier === 2) {
          if (t2Target === null || ddBps > t2Target.ddBps) {
            t2Target = { symbol: sym, qty: held.qty, ddBps };
          }
        } else {
          const age = batch.seq - meta.entrySeq;
          if (age >= MIN_ROTATE_HOLD_BARS && ddBps - bestCand.ddBps >= ROTATE_SPREAD_BPS) {
            if (t1Target === null || ddBps > t1Target.ddBps) {
              t1Target = { symbol: sym, qty: held.qty, ddBps };
            }
          }
        }
      }

      const rotateTarget = t2Target ?? t1Target;
      if (rotateTarget !== null) {
        orders.push(makeSell(state, rotateTarget.symbol, rotateTarget.qty, false));
      }
    }

    // 12. Return decided orders.
    return orders;
  },
});
