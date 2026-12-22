# Plan: `solana-bars-dip-rotation` Entry for `u-bryanphan-solana-1h-bar-paper-8d67937f`

## 1. Goal & Judging Criteria

Build a causal, deterministic, generalizable hourly paper-trading bot in TypeScript (`main.ts`) for make.fun bounty `u-bryanphan-solana-1h-bar-paper-8d67937f` ("Solana 1H Bar Paper Sprint (Dec 22): Free Entry, Top 10 Paid").

Exact rules from `RULES.txt` and `competition.yaml`:
- **Scoring template & metric**: *"Scored strictly by house template `solana-bars-1h` on `bars-forward-72h` using `net_pnl`. Paper money only; no real funds traded."* Starting capital is `10,000` USDC (`10_000_000_000` micro-USDC, `quote_scale: 6`).
- **Ranking**: *"Ranking: Net PnL (Net PnL (micro-USDC)), higher is better; an entry whose two executions disagree is not ranked"*.
- **Guardrails**: *"Minimum bar: at least 8 trades and a maximum drawdown of 25% or less; entries that miss it rank below every entry that meets it"*. Note from `sim/metrics.ts`: `trades` counts only the bot's own filled orders (`kind === 'order'`, `status === 'filled'`); end-of-window `_flatten_*` closes do not count.
- **Prize eligibility**: *"Beat buy-and-hold: a prize goes only to an entry whose Net PnL is above the buy-and-hold baseline's on the final window (the house enters it on every phase)"*. Top 10 qualifying entries share the `$2.00` USDC escrow (`$0.62` down to `$0.03`).
- **Determinism & sandbox**: *"Harness: `agent-fun/bars-replay/v1` in a sandbox with no network, each entry executed twice; the two action logs must match byte for byte"*. Runs `node /bot/main.ts` on Node 22 (`22.23.4`), no network, no env secrets, no clock reads, no `Math.random()`.
- **Universe, caps & fees**:
  - 7 symbols on `1h` bars: `FARTCOIN`, `JITOSOL`, `POPCAT`, `RAY`, `SOL`, `WETH`, `WIF`.
  - `latency_bars: 1` (orders decided on bar `k` close fill at bar `k + 1` open against `o_depth` constant-product pool depth).
  - Caps: `max_open_positions: 10`, `max_orders_per_bar: 16`, `max_weight_bps: 2500` (25% of equity per position), `shorts: false`, `leverage: false`.
  - Fees: `fee_bps: 10`, `slippage_bps: 5`, `min_notional_quote_units: 1000000` (1 USDC), plus constant-product AMM price impact per hop.
- **Windows**:
  - **Dev window** (public, kit `dataset/`): `136` hourly bars (`2026-10-29T00:00:00Z` .. `2026-11-03T16:00:00Z`), 0 gaps.
  - **Final window** (unseen, built after entries close): 3 whole UTC days = `72` hourly bars (`2026-12-25T00:00:00Z` .. `2026-12-28T00:00:00Z`), same 7 symbols. No `warmup_bars` is guaranteed in `competition.yaml`, so the strategy must generate `>= 8` trades within a 72-bar window.
- **Dev baselines** (measured via `grade-local --driver docker`):
  - `buy-and-hold`: `-869.34` USDC (`-8.69%`, 7 trades, `10.90%` max DD)
  - `momentum`: `-268.23` USDC (19 trades, `5.66%` DD)
  - `ema-cross`: `-173.04` USDC (28 trades, `2.51%` DD)
  - `adx-momentum`: `-114.42` USDC (11 trades, `1.38%` DD)
  - `rsi-bollinger`: `-56.49` USDC (8 trades, `5.16%` DD)
  - `macd-cci`: `-20.22` USDC (17 trades, `2.46%` DD)
  - `hold-cash`: `0.00` USDC (0 trades — fails `min_trades`)

No timestamp hardcoding or dev-schedule memorization: every rule must be strictly causal and structural.

---

## 2. Scope

### Files to Touch
- **Planning phase (now)**: `plan.md` only.
- **Implementation phase (later)**:
  - `main.ts` (new file at repository root; strategy entrypoint executed by `node /bot/main.ts`).
  - `README.md` (optional short update to document the finalized strategy parameters, strictly keeping existing badges/links).
  - `DESIGN.md` (optional, only if concise rationale notes are helpful alongside `README.md`).

### Files Forbidden to Touch
- `vendor/makefun-bars.ts` — must remain byte-identical to `<kit>/sdk/makefun-bars.ts`.
- `LICENSE` — OSI license from scaffold commit `a82be9f`.
- `.makefun/owner.json` — wallet ownership claim file.
- The three live make.fun badge images (`u-bryanphan-solana-1h-bar-paper-8d67937f.svg`, `rank.svg`, `reward.svg`) and make.fun links in `README.md` (required by `repo_readme`).
- Any file inside the kit directory `/home/mika/workspace/vivlos/misc/makefun/kits/u-bryanphan-solana-1h-bar-paper-8d67937f/u-bryanphan-solana-1h-bar-paper-8d67937f-kit`.

---

## 3. Read-Only Study of the Dev Dataset

Analyzed all `136` hourly bars (`bars/*.ndjson.gz`) from `2026-10-29T00:00:00Z` to `2026-11-03T16:00:00Z` (0 gaps).

### 3.1 Hourly Return Distribution, Factor Structure & Execution Friction

| Symbol | Total % | Mean % | Std % | Min % | P5 % | Med % | P95 % | Max % | Corr(EW) | Beta(SOL) | Impact@$2.5k (med/max bps) | P95 / Max `\|c->o\|` Gap (bps) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `FARTCOIN` | -10.60 | -0.08 | 1.08 | -7.23 | -1.23 | -0.06 | 1.13 | 2.43 | 0.941 | 1.38 | 10.1 / 10.8 | 46.9 / 107.7 |
| `JITOSOL` | -8.65 | -0.06 | 0.64 | -3.71 | -0.95 | -0.04 | 0.82 | 1.68 | 0.930 | 1.00 | 16.0 / 16.9 | 27.5 / 54.0 |
| `POPCAT` | -8.82 | -0.06 | 0.99 | -6.56 | -1.40 | -0.03 | 1.24 | 2.09 | 0.900 | 1.23 | 18.1 / 19.1 | 36.1 / 129.3 |
| `RAY` | -13.92 | -0.11 | 0.97 | -5.31 | -1.52 | -0.06 | 0.99 | 3.84 | 0.826 | 1.09 | 8.1 / 8.4 | 44.7 / 64.7 |
| `SOL` | -8.73 | -0.07 | 0.64 | -3.68 | -0.95 | -0.04 | 0.82 | 1.67 | 0.929 | 1.00 | 2.5 / 2.8 | 27.5 / 54.0 |
| `WETH` | -3.00 | -0.02 | 0.55 | -3.34 | -0.74 | -0.00 | 0.79 | 1.13 | 0.865 | 0.73 | 11.5 / 12.3 | 27.2 / 64.4 |
| `WIF` | -5.81 | -0.04 | 0.93 | -6.77 | -1.17 | 0.01 | 1.19 | 1.86 | 0.938 | 1.22 | 12.2 / 12.9 | 43.2 / 77.2 |
| `EW_BASKET` | -8.46 | -0.06 | 0.75 | -5.01 | -1.10 | -0.01 | 0.85 | 1.78 | 1.000 | — | (BH total: -8.51%) | — |

Key microstructure takeaways:
- **Single-factor basket with high-beta dispersion**: All 7 symbols correlate `0.83–0.94` with the equal-weight basket (`SOL`/`JITOSOL` = `1.000`), while `FARTCOIN`, `POPCAT`, `WIF`, `RAY` carry `1.09–1.38` beta and `~1.0%` hourly std (`~4.9%` 1-sigma 24h move) vs `0.55–0.64%` for `WETH`/`SOL`/`JITOSOL`.
- **Cost hurdle**: At 25% weight (`$2,500`), total round-trip friction is `35–66 bps` (`20 bps` fees + `10 bps` slippage + `5–36 bps` AMM impact; median `~53 bps`).
- **Close-to-next-open gaps**: P95 `|gap|` is `27–47 bps` and max `|gap|` reaches `129.3 bps` (`POPCAT`) and `107.7 bps` (`FARTCOIN`), so a `100 bps` slippage cap rejects volatile dip fills whereas `200–300 bps` prevents thin-pool disasters without dropping normal fills.

### 3.2 Rolling 24h Drawdown Depth (Bars 23..135, `n = 113`)

Drawdown measured as `(close[t] - max(close[t-23..t])) / max(close[t-23..t])`:

| Symbol | Max DD % | P5 % | P10 % | P25 % | Med % | Hrs `<= -3%` | Hrs `<= -5%` | Hrs `<= -8%` | Hrs `<= -10%` |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `FARTCOIN` | -15.07 | -12.63 | -11.50 | -5.10 | -2.06 | 41 | 29 | 20 | 17 |
| `JITOSOL` | -8.51 | -6.89 | -5.76 | -3.52 | -1.55 | 35 | 18 | 1 | 0 |
| `POPCAT` | -13.05 | -10.57 | -9.67 | -4.61 | -3.03 | 58 | 23 | 17 | 9 |
| `RAY` | -11.86 | -8.07 | -6.58 | -5.38 | -2.14 | 43 | 31 | 6 | 3 |
| `SOL` | -8.46 | -6.82 | -5.73 | -3.52 | -1.62 | 35 | 18 | 1 | 0 |
| `WETH` | -6.91 | -5.55 | -5.24 | -2.51 | -0.63 | 20 | 15 | 0 | 0 |
| `WIF` | -12.44 | -8.41 | -7.07 | -3.96 | -1.98 | 48 | 20 | 9 | 4 |
| `EW_BASKET` | -10.75 | -7.93 | -7.43 | -4.04 | -1.11 | 37 | 20 | 5 | 2 |

### 3.3 Forward 6h / 12h / 24h Returns: Deep vs Shallow Drops

**Pooled across all 7 symbols (`close[t] -> close[t+h]`):**

| 24h Drawdown Bucket | `n` (6h) | Fwd 6h mean / med (win%) | Fwd 12h mean / med (win%) | Fwd 24h mean / med (win%) |
|---|---:|---:|---:|---:|
| Deep (`<= -8%`) | 54 | +1.83% / +1.49% (87%) | +2.85% / +2.58% (91%) | +4.37% / +3.96% (100%) |
| Mid (`-8%..-5%`) | 100 | +0.22% / +0.01% (51%) | +0.41% / +0.42% (57%) | +0.87% / +0.94% (75%) |
| Mod (`-5%..-3%`) | 122 | +0.15% / -0.02% (48%) | -0.32% / -0.02% (48%) | -0.18% / -0.08% (47%) |
| Shallow (`-3%..-1%`) | 281 | -0.26% / -0.11% (44%) | -0.65% / -0.36% (38%) | -1.42% / -1.15% (23%) |
| Near high (`> -1%`) | 192 | -0.25% / -0.19% (40%) | -0.52% / -0.55% (38%) | -1.19% / -1.07% (31%) |

**Realistic 1-bar latency (`open[t+1] -> open[t+1+h]`, bars 12..135, breadth-filtered):**

| Regime Condition | `n` (6h) | Fwd 6h mean (win%) | Fwd 12h mean (win%) | Fwd 24h mean (win%) |
|---|---:|---:|---:|---:|
| Broad (`basketDD <= -4%`) & `symDD <= -6%` | 108 | +1.32% (71%) | +2.01% (85%) | +3.27% (98%) |
| Broad (`basketDD <= -3%`) & `symDD <= -5%` | 173 | +0.59% (55%) | +1.18% (70%) | +2.22% (80%) |
| Non-broad (`basketDD > -3%`) & `symDD <= -4%` | 8 | -2.77% (13%) | -3.52% (13%) | -4.14% (17%) |
| Shallow (`symDD` in `-4%..-2%`) | 182 | -0.60% (43%) | -1.35% (42%) | -1.76% (29%) |

**Cross-sectional washout dispersion (`basketDD <= -3.5%`, `n = 39` bars, 1-bar latency):**
- Deepest 3 symbols (Ranks 1–3): Fwd 6h `+0.91%..+1.11%`, Fwd 12h `+1.35%..+2.13%`, Fwd 24h `+2.97%..+5.00%`.
- Rank 4: Fwd 6h `+0.31%`, Fwd 12h `+0.67%`, Fwd 24h `+2.31%`.
- Shallowest 3 symbols (Ranks 5–7): Fwd 6h `-0.03%..+0.19%`, Fwd 12h `-0.33%..+0.20%`, Fwd 24h `-0.07%..+0.28%` (below round-trip cost).

### 3.4 Rolling 72h Sub-Window Regimes (Final Window Length Check)

| 72h Dev Slice | BH % | EW Hourly MAD % | Implied 24h `1-sigma` | Deepest Basket DD | Deepest Sym DD |
|---|---:|---:|---:|---:|---:|
| `[0..71]` | -6.67% | 0.560% | 4.52% | -10.75% | -15.07% |
| `[16..87]` | -5.59% | 0.447% | 4.00% | -7.79% | -12.56% |
| `[32..103]` | +0.23% | 0.307% | 1.98% | -2.11% | -4.01% |
| `[48..119]` | -4.62% | 0.311% | 2.08% | -5.01% | -6.49% |
| `[64..135]` | -2.79% | 0.357% | 2.28% | -5.01% | -6.60% |

Takeaway: A rigid `-3.5%` basket threshold alone captures broad crashes cleanly (`[0..71]`, `[16..87]`, `[64..135]`), but produces `0` trades on quiet low-volatility 72h windows like `[32..103]` (which has `1-sigma = 1.98%`, where `-1.5% / -2.5%` pullbacks still show positive 6h/12h reversion of `+0.40% / +0.75%`). Adding a small-sized low-volatility pullback tier prevents failing `min_trades >= 8` on calm holiday windows without risking capital during high-vol drifts.

---

## 4. Strategy Design

A pure-`bigint`, zero-float, deterministic **two-tier dip-rotation strategy** that sits in cash by default, deploys full size into the deepest washed-out assets during broad capitulation flushes, switches to small probes only in genuinely low-volatility regimes, rotates into deeper washouts when slots are full, and enforces hard risk brakes.

### 4.1 Named Constants & Structural Rationale

| Constant | Value | Structural Rationale (Window-Independent) |
|---|---:|---|
| `MIN_HISTORY_BARS` | `12` | Half a UTC day to form a local peak while leaving `60` of `72` bars tradable if no warmup is provided. |
| `LOOKBACK_BARS` | `24` | One full 24/7 crypto diurnal cycle for rolling peak drawdown and realized volatility. |
| `BASKET_DD_ENTRY_BPS` | `350n` (`-3.5%`) | ~1 daily sigma of an active Solana basket (`sqrt(24) * 0.75% ≈ 3.67%`) and ~7x round-trip friction; filters out idiosyncratic single-token selloffs. |
| `SYMBOL_DD_ENTRY_BPS` | `500n` (`-5.0%`) | ~1 daily sigma of a high-beta alt (`sqrt(24) * 1.0% ≈ 4.9%`); restricts Tier 1 to assets with enough bounce amplitude to clear DEX fees & impact. |
| `LOW_VOL_MAD_BPS` | `40n` (`0.40%/h`) | By Gaussian scaling (`sigma_24h = sqrt(12*pi) * MAD_1h ≈ 6.14 * MAD_1h`), `MAD < 40 bps` marks quiet regimes where a 24h 1-sigma move is `< 2.5%`. |
| `T2_BASKET_DD_ENTRY_BPS` | `125n` (`-1.25%`) | Quiet-regime broad pullback (~0.6–0.7x quiet daily sigma), keeping the bot active on calm 72h holiday windows. |
| `T2_SYMBOL_DD_ENTRY_BPS` | `200n` (`-2.0%`) | ~4x typical round-trip friction; selects the relatively oversold symbols in a low-vol chop. |
| `MAX_POSITIONS` | `4` | Matches `100% / 25%` (`max_weight_bps = 2500`); 4 buys + 4 exits = `8` trades from even a single broad flush. |
| `T2_MAX_POSITIONS` | `2` | Caps quiet-regime exposure at 2 small slots (`<= 12%` equity) so `>= 2` full slots and `>= 88%` cash stay ready for any Tier 1 capitulation. |
| `MAX_NEW_BUYS_PER_BAR` | `2` | 2-bar tranching across multi-hour liquidation cascades: deploys ~49% on bar 1 and reserves ~49% if the washout deepens on later bars. |
| `FULL_WEIGHT_BPS` | `2450n` (`24.5%`) | 50 bps safety cushion below `caps.max_weight_bps = 2500` (also bounded by `state.weightRoom(symbol)` and remaining cash). |
| `T2_WEIGHT_BPS` | `600n` (`6.0%`) | Quarter-size conviction in low-vol regimes: caps risk and fee drag to `< $3/trade` while reliably clearing `min_trades >= 8`. |
| `MIN_SLICE_BPS` | `100n` (`1.0%`) | Avoids dust orders (`max(equity / 100, fees.min_notional_quote_units)`). |
| `MAX_ENTRY_IMPACT_BPS` | `75n` (`0.75%`) | Guards against entering into a drained/broken AMM pool (normal max impact at `$2.5k` on dev is `18 bps`). |
| `TAKE_PROFIT_BPS` | `350n` (`+3.5%`) | Captures the bulk of a 12h–24h capitulation rebound (~6x round-trip friction). |
| `T2_TAKE_PROFIT_BPS` | `150n` (`+1.5%`) | Scaled to quiet-regime amplitude (~3x round-trip friction). |
| `STOP_LOSS_BPS` | `700n` (`-7.0%`) | ~1.4 daily sigmas per asset; survives a second liquidation leg without getting whipsawed while limiting worst-case single-name loss. |
| `MAX_HOLD_BARS` | `18` | 3/4 of a UTC day: captures the intraday mean-reversion half-life and forces completed round-trips before 72h end-of-window flatten. |
| `T2_MAX_HOLD_BARS` | `12` | Half a UTC day for quiet-regime mean reversion. |
| `SOFT_DD_BRAKE_BPS` | `800n` (`-8.0%`) | Flattens all positions and pauses entries for `12` bars if drawdown from rolling `brakePeakEquity` hits 8% (< 1/3 of the 25% guardrail). |
| `HARD_DD_STOP_BPS` | `1500n` (`-15.0%`) | Permanent kill switch from all-time `peakEquity`; leaves a 10 percentage-point buffer below the 25% guardrail even in a cascading crash. |
| `BRAKE_COOLDOWN_BARS` | `12` | Half-day pause after soft brake to let crash momentum dissipate before re-arming `brakePeakEquity`. |
| `STOP_COOLDOWN_BARS` | `6` | 6-hour per-symbol cooldown after a stop-loss fill to prevent immediately re-buying a falling knife. |
| `EXIT_COOLDOWN_BARS` | `2` | 2-hour per-symbol cooldown after TP, time-stop, or rotation fill to avoid same-flush churn. |
| `MIN_ROTATE_HOLD_BARS` | `2` | Minimum holding bars before a Tier 1 position can be rotated out (prevents 1-bar ping-pong). |
| `ROTATE_SPREAD_BPS` | `300n` (`3.0%`) | Required drawdown advantage (`worstHeld.dd - bestCand.dd >= 300n`) before paying two-way rotation fees (~5–6x round-trip cost). |
| `BUY_MAX_SLIPPAGE_BPS` | `200` (`2.0%`) | Covers observed P95/max close-to-open gaps (`47–129 bps`) + 5 bps slippage + 18 bps impact while rejecting broken opens. |
| `SELL_MAX_SLIPPAGE_BPS` | `300` (`3.0%`) | Slightly wider on exits so stops, time-stops, and drawdown-brake liquidations execute cleanly during volatile selloffs. |

### 4.2 Exact Causal Rules (All Pure `bigint` Arithmetic)

1. **Per-symbol rolling drawdown**: For each symbol with `closes.length >= MIN_HISTORY_BARS`, let `peak = max(closes.slice(-LOOKBACK_BARS))` and `ddBps = ((close - peak) * BPS) / peak` (`<= 0n`). Require at least `Math.ceil(symbols.length / 2)` ready symbols to trade.
2. **Basket drawdown & volatility**:
   - `basketDdBps = sum(ddBps across ready fresh symbols) / BigInt(readyCount)`.
   - Each batch, compute equal-weight 1h return `retBps = sum(((c - prev) * BPS) / prev) / BigInt(retCount)` across fresh symbols with a prior close and append to `basketRets`.
   - `basketMadBps = sum(|r| over last min(len, LOOKBACK_BARS) of basketRets) / BigInt(count)`.
3. **Portfolio Drawdown Brakes (highest priority)**:
   - Update `peakEquity = max(peakEquity, state.equity)` and `brakePeakEquity = max(brakePeakEquity, state.equity)` on every scored batch.
   - **Order matters**: if `batch.seq === brakeUntil`, reset `brakePeakEquity = state.equity` *before* evaluating the soft brake so cooldown ends cleanly without immediate re-trip.
   - If `hardStopped`, emit `[]`.
   - If `(peakEquity - state.equity) * BPS >= HARD_DD_STOP_BPS * peakEquity`: set `hardStopped = true` and emit sells for all held positions (`SELL_MAX_SLIPPAGE_BPS`).
   - Else if `batch.seq >= brakeUntil` and `(brakePeakEquity - state.equity) * BPS >= SOFT_DD_BRAKE_BPS * brakePeakEquity`: set `brakeUntil = batch.seq + BRAKE_COOLDOWN_BARS` and emit sells for all held positions (`SELL_MAX_SLIPPAGE_BPS`).
4. **Per-Position Exits (evaluated before entries; sells emitted first)**:
   - For each held symbol present in `fresh` (`val = state.value(symbol, held.qty)`, `age = batch.seq - meta.entrySeq`, `tp = meta.tier === 1 ? TAKE_PROFIT_BPS : T2_TAKE_PROFIT_BPS`, `maxHold = meta.tier === 1 ? MAX_HOLD_BARS : T2_MAX_HOLD_BARS`):
     - **Stop Loss**: `val * BPS <= held.cost * (BPS - STOP_LOSS_BPS)` -> sell full `held.qty` (mark as stop for `STOP_COOLDOWN_BARS`).
     - **Take Profit**: `val * BPS >= held.cost * (BPS + tp)` -> sell full `held.qty` (mark as non-stop for `EXIT_COOLDOWN_BARS`).
     - **Time Stop**: `age >= maxHold` -> sell full `held.qty` (mark as non-stop for `EXIT_COOLDOWN_BARS`).
   - If `batch.seq < brakeUntil`, stop here and return sells only.
5. **Entry Trigger & Cash Discipline**:
   - **Tier 1** if `basketDdBps <= -BASKET_DD_ENTRY_BPS`.
   - **Tier 2** else if `basketMadBps < LOW_VOL_MAD_BPS` and `basketDdBps <= -T2_BASKET_DD_ENTRY_BPS`.
   - **Cash** otherwise (no buys emitted).
   - Collect all unheld fresh symbols not in `selling` and with `(cooldownUntil.get(symbol) ?? -1) <= batch.seq` whose `ddBps <= -symThreshold` (`SYMBOL_DD_ENTRY_BPS` for Tier 1, `T2_SYMBOL_DD_ENTRY_BPS` for Tier 2).
   - Sort candidates by `ddBps` ascending (deepest washout first; stable sort preserves `state.hello.symbols` order on exact ties).
   - For `maxSlots = min(tier === 1 ? MAX_POSITIONS : T2_MAX_POSITIONS, caps.max_open_positions)` and `freeSlots = maxSlots - state.positions.size`:
     - Emit up to `min(MAX_NEW_BUYS_PER_BAR, freeSlots)` buys while `orders.length < caps.max_orders_per_bar`.
     - Position notional: `slice = min((weightBps * state.equity) / BPS, state.weightRoom(symbol), cashLeft)`.
     - Skip if `slice < max((MIN_SLICE_BPS * state.equity) / BPS, BigInt(fees.min_notional_quote_units))` or `(state.impactBps(symbol, slice) ?? MAX_ENTRY_IMPACT_BPS + 1n) > MAX_ENTRY_IMPACT_BPS`.
6. **Rotation Rule (Tier 1 only)**:
   - If `tier === 1`, `bought === 0`, `sells.length === 0`, `cands.length > 0`, `state.positions.size > 0`, and either `freeSlots <= 0` or `cashLeft < minSlice`:
     - Let `bestCand = cands[0]`.
     - Among held fresh symbols, prefer upgrading a Tier-2 probe (`meta.tier === 2`, shallowest `ddBps` first); otherwise pick the held Tier-1 position with shallowest `ddBps` that has `age >= MIN_ROTATE_HOLD_BARS` and `worstHeld.ddBps - bestCand.ddBps >= ROTATE_SPREAD_BPS`.
     - Emit a single sell for that symbol (`SELL_MAX_SLIPPAGE_BPS`). Because sell proceeds settle at the next open, batch `k + 1` naturally deploys the freed cash into the deepest qualifying washout at `k + 1` (or stays in cash if the dip vanished).

---

## 5. Ordered Implementation Steps

1. **Create `main.ts` at the repository root** with the following exact structure:
   - **Imports**:
     ```ts
     import {
       BPS,
       runBars,
       type BarsState,
       type Batch,
       type BuyInput,
       type OrderInput,
       type SellInput,
     } from './vendor/makefun-bars.ts';
     ```
   - **Constants block**: declare every named constant from Section 4.1 verbatim (`bigint` for bps/amounts, `number` for bar counts and `max_slippage_bps`).
   - **State containers**:
     - `const closes = new Map<string, bigint[]>();` — per-symbol `bigint` close history (one entry appended per bar received for that symbol).
     - `const basketRets: bigint[] = [];` — equal-weight 1h basket returns in bps.
     - `const entryMeta = new Map<string, { entrySeq: number; tier: 1 | 2 }>();` — fill bar seq and entry tier of currently open positions.
     - `const cooldownUntil = new Map<string, number>();` — per-symbol earliest seq eligible for re-entry.
     - `const pendingBuyTier = new Map<string, 1 | 2>();` and `const pendingSellIsStop = new Map<string, boolean>();` — keyed by explicit deterministic `client_id` from `state.clientId()`, reconciled from `batch.fills` on the next batch so rejected orders never corrupt `entryMeta` or `cooldownUntil`.
     - `let peakEquity = 0n;`, `let brakePeakEquity = 0n;`, `let brakeUntil = -1;`, `let hardStopped = false;`.
   - **Pure helpers**:
     - `rollingDdBps(series: readonly bigint[]): bigint | null` — returns `null` when `series.length < MIN_HISTORY_BARS`; otherwise scans the last `min(len, LOOKBACK_BARS)` `bigint` closes for `peak` and returns `((curr - peak) * BPS) / peak`.
     - `trailingMadBps(rets: readonly bigint[]): bigint` — mean absolute value over the last `min(len, LOOKBACK_BARS)` entries (returns `0n` if empty).
     - `makeSell(state: BarsState, symbol: string, qty: bigint, isStop: boolean): SellInput` — allocates `client_id = state.clientId()`, records `pendingSellIsStop.set(client_id, isStop)`, returns `{ side: 'sell', client_id, symbol, qty, max_slippage_bps: SELL_MAX_SLIPPAGE_BPS }`.
     - `makeBuy(state: BarsState, symbol: string, notional: bigint, tier: 1 | 2): BuyInput` — allocates `client_id = state.clientId()`, records `pendingBuyTier.set(client_id, tier)`, returns `{ side: 'buy', client_id, symbol, notional_quote_units: notional, max_slippage_bps: BUY_MAX_SLIPPAGE_BPS }`.
   - **`onHello(state)`**:
     - Set `peakEquity = state.equity; brakePeakEquity = state.equity;`.
     - Pre-initialize `closes.set(s.symbol, [])` for every `{ symbol }` in `state.hello.symbols`.
   - **`onBatch(state, batch)`** (exact execution order):
     1. Reconcile `batch.fills`: for filled buys set `entryMeta.set(f.symbol, { entrySeq: batch.seq, tier: pendingBuyTier.get(f.client_id) ?? 1 })`; for filled sells delete `entryMeta` if `!state.positions.has(f.symbol)` and set `cooldownUntil` using `pendingSellIsStop.get(f.client_id)`. Clear both pending maps.
     2. Update `closes` and `basketRets` from `batch.bars`; build `fresh = new Set(batch.bars.map(b => b.symbol))`.
     3. **Warmup guard**: if `state.warmingUp`, return `[]` (history still accumulates during warmup).
     4. Update `peakEquity` and `brakePeakEquity`; if `batch.seq === brakeUntil`, reset `brakePeakEquity = state.equity`.
     5. Evaluate Hard Kill Switch and Soft Drawdown Brake; if either trips, return sells for all open positions (in `state.hello.symbols` order, capped at `caps.max_orders_per_bar`).
     6. **Cold-start guard**: compute `ddMap` for all symbols in `fresh`; if `ddMap.size * 2 < state.hello.symbols.length`, return `[]` (skips the first `MIN_HISTORY_BARS - 1` bars cleanly without emitting orders).
     7. Compute `basketDdBps` and `basketMadBps`.
     8. Evaluate per-position exits (Stop Loss -> Take Profit -> Time Stop) for held symbols in `fresh` (in `state.hello.symbols` order); push to `orders` up to `caps.max_orders_per_bar`.
     9. If `batch.seq < brakeUntil`, return `orders`.
     10. Determine active `tier` (`1`, `2`, or `0`), filter and stably sort candidates by deepest `ddBps` first, and emit up to `min(MAX_NEW_BUYS_PER_BAR, freeSlots)` buys checking `minSlice`, `weightRoom`, `cashLeft`, `MAX_ENTRY_IMPACT_BPS`, and `caps.max_orders_per_bar`.
     11. Run Tier-1 Rotation check if `tier === 1 && bought === 0 && orders.length === 0 && cands.length > 0 && state.positions.size > 0 && (freeSlots <= 0 || cashLeft < minSlice)`.
     12. Return `orders`.
   - **Slippage policy**: `BUY_MAX_SLIPPAGE_BPS = 200` on buys, `SELL_MAX_SLIPPAGE_BPS = 300` on sells, plus pre-trade `MAX_ENTRY_IMPACT_BPS = 75n`. Any sell rejected for `max_slippage` or `no_bar` remains in `state.positions` and is automatically retried on the next bar while its exit condition still holds.

2. **Verify locally with the Docker grader** (Section 6 command). Confirm `status finished`, byte-identical dual replay, guardrails met, and strong positive dev Net PnL.

3. **Inspect fills & cost sensitivity**: Check rejected order count (should be near zero except possibly bar-135 `after_end`) and `net_pnl_2x_fees` to confirm the edge survives 2x fees.

4. **Check repository cleanliness & untouched files**: Verify `cmp vendor/makefun-bars.ts <kit>/sdk/makefun-bars.ts` exits `0`, `LICENSE` and `.makefun/owner.json` are untouched, and `README.md` retains all three make.fun badges intact. Optionally add a brief strategy summary to `README.md` (below the badges) if desired.

---

## 6. Definition of Done

Verification command (run from the kit directory; no separate `MAKEFUN_OUTPUT_DIR` smoke run is needed):

```sh
cd /home/mika/workspace/vivlos/misc/makefun/kits/u-bryanphan-solana-1h-bar-paper-8d67937f/u-bryanphan-solana-1h-bar-paper-8d67937f-kit \
  && node cli/makefun.mjs grade-local --kit . --bot /home/mika/workspace/vivlos/misc/makefun/entry-solana-1h-bar --driver docker
```

Pass criteria:
- Output prints `status finished` with exit code `0`.
- Both sandboxed Node 22 replays produce **byte-identical** action logs (determinism check passes).
- Guardrails met (`compliant: true`):
  - `trades >= 8`
  - `max_drawdown <= 0.25`
- Performance on dev:
  - **Required**: `net_pnl` strictly above buy-and-hold baseline (`-869.34` USDC / `-869_340_000` micro-USDC).
  - **Target**: `net_pnl >= +200` USDC (`>= +200_000_000` micro-USDC) and `max_drawdown <= 0.10` (pre-implementation pure-`bigint` structural check projects `~+400` USDC, `~34` trades, `~3.9%` max DD on full dev and `12–18` trades with `<= 3.9%` max DD across all five 72h dev sub-windows).
- Forbidden files unchanged: `git status` shows no modifications to `vendor/makefun-bars.ts`, `LICENSE`, `.makefun/owner.json`, or the `README.md` badges.

---

## 7. Risks & Way Back

### Key Risks & Structural Adjustments (If Needed After First Grader Run)
1. **Dev Net PnL below target or below baseline**:
   - If entries are firing too rarely or too late: relax `BASKET_DD_ENTRY_BPS` (`350n -> 300n`) and/or `SYMBOL_DD_ENTRY_BPS` (`500n -> 450n`).
   - If positions exit right before the rebound completes: extend `MAX_HOLD_BARS` (`18 -> 24`) or widen `STOP_LOSS_BPS` (`700n -> 800n`).
   - If Tier 2 churns fees in noisy flat markets: tighten `T2_SYMBOL_DD_ENTRY_BPS` (`200n -> 250n`) or lower `T2_WEIGHT_BPS` (`600n -> 400n`).
2. **Excessive `max_slippage` rejections in `fills`**:
   - Widen `BUY_MAX_SLIPPAGE_BPS` (`200 -> 250`) or `SELL_MAX_SLIPPAGE_BPS` (`300 -> 400`) so volatile opens do not block dip fills or risk exits.
3. **Unseen final window regime risk (72h Dec 25–28)**:
   - *Quiet holiday chop*: mitigated by Tier 2 (`LOW_VOL_MAD_BPS = 40n`, `T2_WEIGHT_BPS = 600n`), which maintains `>= 12` trades with `< 1%` drawdown even in dead-flat 72h slices.
   - *Cascading bear crash*: mitigated by `STOP_LOSS_BPS = 700n`, `SOFT_DD_BRAKE_BPS = 800n`, and `HARD_DD_STOP_BPS = 1500n` (stress test of a straight `-25%` 72h crash caps max DD near `~8–9%` while beating buy-and-hold by `> +$1,600`).
   - *Straight-line bull rally with minimal pullbacks*: an acknowledged structural trade-off of a cash-default dip-rotation bot — Tier 2 captures shallow low-vol pullbacks so the bot meets `min_trades`, though it will lag buy-and-hold if prices trend straight up without intraday retracements.

### Rollback
If any variant breaks determinism, throws `OrderError`/`ProtocolError`, or degrades performance below the prior working state, revert cleanly to the scaffold commit `a82be9f` (`scaffold: SDK vendor copy, license, badges`):

```sh
git checkout a82be9f -- . && rm -f main.ts
```
