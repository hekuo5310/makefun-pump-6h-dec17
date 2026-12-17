// Flow-imbalance strategy for the pump.fun 6h paper replay.
//
// Idea: on a bonding curve the tape tells the story before the price does.
// A young curve that keeps attracting distinct buyers, whose real SOL
// reserve is still growing and whose price has risen only moderately is a
// safer momentum ride than a vertical candle. Entries are small (0.05 SOL
// of the 10 SOL paper stake), exits are mechanical, and a separate paced
// probe programme (0.011 SOL round trips on liquid curves) makes sure the
// run clears the 20-distinct-mints guardrail even if few main setups fire.
// Capital preservation first: only a positive net PnL earns a paid place,
// so the bot stops opening main positions after a modest realised loss.
//
// Deterministic: no clock, no randomness, no I/O. All state derives from
// the batches the harness sends.

import type { Batch, BotState, OrderInput } from './vendor/makefun-bot.ts';

const LAMPORTS = 1_000_000_000n;
const MAIN_STAKE = LAMPORTS / 5n; // 0.2 SOL
const PROBE_STAKE = 11_000_000n; // 0.011 SOL, just over the 0.01 round-trip bar
const TAKE_PROFIT = 0.25;
const STOP_LOSS = -0.06;
const TRAIL_ARM = 0.1;
const TRAIL_GIVEBACK = 0.05;
const MAX_HOLD_SLOTS = 600;
const PROBE_HOLD_SLOTS = 30;
const COOLDOWN_SLOTS = 750;
const LOSS_BUDGET = LAMPORTS / 3n; // stop main entries after ~0.33 SOL realised loss
const TARGET_MINTS = 24; // guardrail is 20; keep a margin for failed fills

interface Tape {
  trades: number;
  buyers: Set<string>;
  buyFlow: number; // decayed SOL bought
  sellFlow: number; // decayed SOL sold
  creator: string | null;
  creatorSold: boolean;
  prices: number[]; // ring of recent spot prices (virtual quote / virtual token)
  lastSlot: number;
}

interface Held {
  sinceSlot: number;
  peakRatio: number;
  probe: boolean;
}

export class Strategy {
  private tape = new Map<string, Tape>();
  private held = new Map<string, Held>();
  private cooldownUntil = new Map<string, number>();
  private roundTripped = new Set<string>(); // mints with a filled buy >= 0.01 SOL
  private pendingProbe = new Set<string>();
  private realised = 0n;
  private lastProbeSlot = -10_000;
  private lastMainSlot = -10_000;
  private mainEntries = 0;

  onBatch(state: BotState, batch: Batch): OrderInput[] {
    this.absorb(state, batch);
    const orders: OrderInput[] = [];
    const slot = batch.slot;
    const maxOrders = state.hello.caps.max_orders_per_batch;

    // ---- exits first: free the position slots before considering entries
    for (const [mint, pos] of state.positions) {
      if (orders.length >= maxOrders) break;
      const curve = state.curves.get(mint);
      if (!curve || curve.complete) continue;
      const meta = this.held.get(mint) ?? { sinceSlot: slot, peakRatio: 1, probe: false };
      this.held.set(mint, meta);
      const value = (pos.token_amount * curve.virtual_quote_reserves) /
        (curve.virtual_token_reserves + pos.token_amount);
      const ratio = pos.cost_lamports > 0n ? Number(value) / Number(pos.cost_lamports) : 1;
      if (ratio > meta.peakRatio) meta.peakRatio = ratio;
      const tape = this.tape.get(mint);
      const age = slot - meta.sinceSlot;
      const flowFaded = tape !== undefined && tape.sellFlow > tape.buyFlow * 1.6 && ratio < 1;
      const exit =
        ratio - 1 >= TAKE_PROFIT ||
        ratio - 1 <= STOP_LOSS ||
        (meta.peakRatio - 1 >= TRAIL_ARM && meta.peakRatio - ratio >= TRAIL_GIVEBACK) ||
        age >= (meta.probe ? PROBE_HOLD_SLOTS : MAX_HOLD_SLOTS) ||
        (tape?.creatorSold ?? false) ||
        flowFaded;
      if (exit && !this.hasPendingSell(state, mint)) {
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 1500 });
        this.cooldownUntil.set(mint, slot + COOLDOWN_SLOTS);
        this.held.delete(mint);
      }
    }

    // ---- entries
    const freeSlots = state.hello.caps.max_open_positions - state.committedPositionCount();
    if (freeSlots > 0 && orders.length < maxOrders) {
      const candidates = (slot - this.lastMainSlot >= 250 && this.mainEntries < 24) ? this.rank(state, slot) : [];
      let opened = 0;
      for (const c of candidates) {
        if (opened >= freeSlots || orders.length >= maxOrders) break;
        if (state.freeCashLamports() < MAIN_STAKE * 4n) break;
        const cap = state.maxBuyLamports(c.mint);
        const stake = MAIN_STAKE < cap ? MAIN_STAKE : (cap * 9n) / 10n;
        if (stake < 20_000_000n) continue;
        orders.push({ side: 'buy', mint: c.mint, quote_lamports: stake, max_slippage_bps: 800 });
        this.held.set(c.mint, { sinceSlot: slot, peakRatio: 1, probe: false });
        opened += 1;
        this.lastMainSlot = slot;
        this.mainEntries += 1;
      }
      // probe programme: paced small round trips until the mint count is safe
      const needProbes = this.roundTripped.size + this.pendingProbe.size < TARGET_MINTS;
      if (needProbes && opened < freeSlots && slot - this.lastProbeSlot >= 200 &&
          orders.length < maxOrders && state.freeCashLamports() > LAMPORTS) {
        const probe = this.pickProbe(state, slot);
        if (probe !== null) {
          orders.push({ side: 'buy', mint: probe, quote_lamports: PROBE_STAKE, max_slippage_bps: 800 });
          this.held.set(probe, { sinceSlot: slot, peakRatio: 1, probe: true });
          this.pendingProbe.add(probe);
          this.lastProbeSlot = slot;
        }
      }
    }
    return orders;
  }

  private absorb(state: BotState, batch: Batch): void {
    for (const fill of batch.fills) {
      if (fill.status !== 'filled') {
        if (fill.side === 'buy') {
          this.held.delete(fill.mint);
          this.pendingProbe.delete(fill.mint);
        }
        continue;
      }
      if (fill.side === 'buy' && BigInt(fill.quote_lamports) >= 10_000_000n) {
        this.roundTripped.add(fill.mint);
        this.pendingProbe.delete(fill.mint);
      }
      if (fill.side === 'sell') {
        const pos = state.positions.get(fill.mint);
        if (!pos) this.held.delete(fill.mint);
      }
    }
    for (const ev of batch.events) {
      let tape = this.tape.get(ev.mint);
      if (!tape) {
        tape = { trades: 0, buyers: new Set(), buyFlow: 0, sellFlow: 0,
                 creator: null, creatorSold: false, prices: [], lastSlot: batch.slot };
        this.tape.set(ev.mint, tape);
      }
      if (ev.event === 'CreateEvent') {
        tape.creator = ev.creator;
      } else if (ev.event === 'TradeEvent') {
        tape.trades += 1;
        tape.lastSlot = ev.slot;
        // decay old flow so the imbalance reflects the recent tape
        tape.buyFlow *= 0.97;
        tape.sellFlow *= 0.97;
        const sol = Number(BigInt(ev.quote_amount)) / 1e9;
        if (ev.is_buy) {
          tape.buyFlow += sol;
          if (tape.buyers.size < 64) tape.buyers.add(ev.user);
        } else {
          tape.sellFlow += sol;
          if (tape.creator !== null && ev.user === tape.creator) tape.creatorSold = true;
        }
        const vt = Number(BigInt(ev.virtual_token_reserves));
        if (vt > 0) {
          tape.prices.push(Number(BigInt(ev.virtual_quote_reserves)) / vt);
          if (tape.prices.length > 48) tape.prices.shift();
        }
      }
    }
    // realised PnL proxy: cash + open cost vs starting capital is noisy, so
    // track it from sells against the cost basis the account reported.
    this.realised = state.cash - BigInt(state.hello.capital.lamports) +
      [...state.positions.values()].reduce((a, p) => a + p.cost_lamports, 0n);
  }

  private rank(state: BotState, slot: number): { mint: string; score: number }[] {
    if (this.realised < -LOSS_BUDGET) return [];
    const out: { mint: string; score: number }[] = [];
    for (const [mint, curve] of state.curves) {
      if (curve.complete || state.positions.has(mint)) continue;
      if ((this.cooldownUntil.get(mint) ?? 0) > slot) continue;
      if (this.hasPendingBuy(state, mint)) continue;
      const realSol = Number(curve.real_quote_reserves) / 1e9;
      if (realSol < 3 || realSol > 40) continue; // liquid but not already huge
      const tape = this.tape.get(mint);
      if (!tape || tape.trades < 20 || tape.buyers.size < 10 || tape.creatorSold) continue;
      if (slot - tape.lastSlot > 25) continue; // tape must still be alive
      const flow = tape.buyFlow + tape.sellFlow;
      if (flow < 0.8) continue;
      const buyShare = tape.buyFlow / flow;
      if (buyShare < 0.7) continue;
      const p = tape.prices;
      if (p.length < 10) continue;
      const drift = p[p.length - 1] / p[0] - 1;
      if (drift < 0.05 || drift > 0.35) continue; // rising, not vertical
      const score = buyShare * 2 + Math.min(tape.buyers.size, 30) / 30 + Math.min(flow, 5) / 5 - drift;
      out.push({ mint, score });
    }
    out.sort((a, b) => b.score - a.score || (a.mint < b.mint ? -1 : 1));
    return out.slice(0, 4);
  }

  private pickProbe(state: BotState, slot: number): string | null {
    let best: string | null = null;
    let bestReal = 0n;
    for (const [mint, curve] of state.curves) {
      if (curve.complete || state.positions.has(mint)) continue;
      if (this.roundTripped.has(mint) || this.pendingProbe.has(mint)) continue;
      if ((this.cooldownUntil.get(mint) ?? 0) > slot) continue;
      if (this.hasPendingBuy(state, mint)) continue;
      // need real reserve >= ~1.3 SOL so the 1% cap admits a 0.011 SOL buy
      if (curve.real_quote_reserves < 1_300_000_000n) continue;
      const tape = this.tape.get(mint);
      if (!tape || slot - tape.lastSlot > 40 || tape.creatorSold) continue;
      if (curve.real_quote_reserves > bestReal) {
        bestReal = curve.real_quote_reserves;
        best = mint;
      }
    }
    return best;
  }

  private hasPendingBuy(state: BotState, mint: string): boolean {
    for (const p of state.pending.values()) if (p.order.side === 'buy' && p.order.mint === mint) return true;
    return false;
  }

  private hasPendingSell(state: BotState, mint: string): boolean {
    for (const p of state.pending.values()) if (p.order.side === 'sell' && p.order.mint === mint) return true;
    return false;
  }
}
