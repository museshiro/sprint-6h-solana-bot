// Two-tier launch scalper for the pump.fun bonding-curve replay.
//
// Two tiers, one bot:
// - SCALP (the base): every young curve whose launch attracted at least a
//   little real buy flow gets a minimum-size (0.01 SOL) buy and a tight
//   exit (take-profit +5%, stop-loss -3%, 200-slot hold limit). This tier
//   trades broadly — hundreds of curves on the dev window — which clears
//   the 20-coin guardrail with a wide margin and keeps drawdown tiny.
// - RIDE (the swing): a curve whose launch attracted serious size (50+ SOL
//   of buys in its first seconds) gets a bigger buy (0.05 SOL) and is held
//   for the migration: a loose stop (-50%), no take-profit, and a 30%
//   trailing stop once the position is up 50%, so a curve that completes
//   can return several times the stake while losers are cut small.
//
// Why this shape (measured on the kit's dev window, 1222 curves):
// - Buying the first burst and flipping fast nets only ~27% wins; the
//   quick flip's losers outweigh its winners on every exit setting tried.
// - The money in the window is in the ~3% of curves that complete (35 of
//   1222): holding the first trade to the end nets +3.6 SOL from those
//   alone, while the median curve goes to ~zero. But you cannot buy a
//   completer at its pre-pump price — the first trades already move it
//   10x+ — and only 7 of 35 completers were entered by an early-buy rule,
//   because the rest migrate within seconds of launch, before a second
//   distinct buyer even shows up.
// - Filtering entries by cumulative launch buy size helps monotonically:
//   the bigger the launch, the smaller the loss per trade, and the higher
//   the win rate (34% at 50+ SOL of launch buys vs 19% unfiltered).
// - No single-tier setting tested was profitable on the dev window — the
//   window punishes size and holding time — so the bot stays small on the
//   broad tier and only risks more on the selective tier, where the right
//   tail (a completing curve) lives.
//
// Deterministic by construction: no clock, no environment reads, no
// Math.random; iteration only over insertion-ordered maps fed by the batch
// stream. Diagnostics go to stderr only; stdout carries replies.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface SnipeParams {
  /** Buy at most this many slots after the CreateEvent. */
  maxAgeSlots: number;
  /** Buy trades seen before an entry is allowed. */
  minBuys: number;
  /** Distinct buying wallets seen before an entry is allowed. */
  minBuyers: number;
  /** Net buy SOL (buys minus sells) seen before an entry is allowed. */
  minNetSol: number;
  /** Price now must be at least this multiple of the creation price. */
  minPriceVsCreate: number;
  /** Real SOL reserve bounds at entry. */
  minRqSol: number;
  maxRqSol: number;
  /** Smallest buy worth sending. */
  minBuySol: number;
  /** Slippage on buys (bps); sells always go out at 10000. */
  buySlipBps: number;
  /** Slots to wait after an exit before the same curve may be bought again. */
  cooldownSlots: number;
  /** Most entries per curve over the run. */
  maxEntries: number;
  /** Most SOL at cost across all positions at once (a drawdown guard). */
  maxExposureSol: number;

  /** SCALP tier: cumulative buy SOL on the tape required to enter. */
  scalpMinCumBuySol: number;
  /**
   * SCALP tier: only enter once the curve is at least this old (slots).
   * The delay lets a big launch reveal itself first, so the RIDE tier gets
   * its chance before the scalp tier claims the coin's one entry.
   */
  scalpMinAgeSlots: number;
  /** SCALP tier: SOL per position. */
  scalpStakeSol: number;
  /** SCALP tier: sell once value reaches cost * (1 + scalpTakeProfit). */
  scalpTakeProfit: number;
  /** SCALP tier: sell once value falls to cost * (1 - scalpStopLoss). */
  scalpStopLoss: number;
  /** SCALP tier: sell after this many slots held. */
  scalpMaxHoldSlots: number;

  /** RIDE tier: cumulative buy SOL on the tape required to enter. */
  rideMinCumBuySol: number;
  /** RIDE tier: SOL per position. */
  rideStakeSol: number;
  /** RIDE tier: sell once value falls to cost * (1 - rideStopLoss). */
  rideStopLoss: number;
  /** RIDE tier: once value reaches cost * (1 + rideArm) only the trail exits. */
  rideArm: number;
  /** RIDE tier: once riding, sell once value falls to peak * (1 - rideTrail). */
  rideTrail: number;
  /** RIDE tier: sell after this many slots held (unless riding). */
  rideMaxHoldSlots: number;
}

export const DEFAULT_PARAMS: SnipeParams = {
  maxAgeSlots: 600,
  minBuys: 1,
  minBuyers: 2,
  minNetSol: 0.02,
  minPriceVsCreate: 1.0,
  minRqSol: 0.05,
  maxRqSol: 85,
  minBuySol: 0.01,
  buySlipBps: 3000,
  cooldownSlots: 1000,
  maxEntries: 1,
  maxExposureSol: 2,

  scalpMinCumBuySol: 10,
  scalpMinAgeSlots: 120,
  scalpStakeSol: 0.01,
  scalpTakeProfit: 0.05,
  scalpStopLoss: 0.03,
  scalpMaxHoldSlots: 200,

  rideMinCumBuySol: 50,
  rideStakeSol: 0.05,
  rideStopLoss: 0.5,
  rideArm: 0.5,
  rideTrail: 0.3,
  rideMaxHoldSlots: 300,
};

const LAMPORTS = 1e9;
/** Curve fee (protocol + creator, fallback bps) charged on each side. */
const CURVE_FEE = 0.0125;

interface TapeTrade {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
  price: number;
}

interface Tape {
  created: number | null;
  createPrice: number;
  trades: TapeTrade[];
  entries: number;
  lastExit: number;
}

type Tier = 'scalp' | 'ride';

interface Held {
  opened: number;
  peakValue: number;
  invested: number;
  exiting: boolean;
  filled: boolean;
  /** True once value reached cost * (1 + rideArm): only the trail can exit. */
  riding: boolean;
  tier: Tier;
}

export function createSnipeBot(p: SnipeParams = DEFAULT_PARAMS): Bot {
  const tapes = new Map<Pubkey, Tape>();
  const held = new Map<Pubkey, Held>();

  const tapeOf = (mint: Pubkey): Tape => {
    let t = tapes.get(mint);
    if (t === undefined) {
      t = { created: null, createPrice: 0, trades: [], entries: 0, lastExit: -1e12 };
      tapes.set(mint, t);
    }
    return t;
  };

  /** Net recorded SOL (buys minus sells) over the last `w` slots. */
  const flow = (t: Tape, now: number, w: number): number => {
    let net = 0;
    for (let i = t.trades.length - 1; i >= 0; i--) {
      const tr = t.trades[i]!;
      if (tr.slot <= now - w) break;
      net += tr.buy ? tr.sol : -tr.sol;
    }
    return net;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const touched = new Set<Pubkey>();
      for (const e of batch.events) {
        if (e.event === 'CreateEvent') {
          const t = tapeOf(e.mint);
          t.created = e.slot;
          t.createPrice = Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves);
        } else if (e.event === 'TradeEvent') {
          const t = tapeOf(e.mint);
          t.trades.push({
            slot: e.slot,
            buy: e.is_buy,
            sol: Number(e.sol_amount) / LAMPORTS,
            user: e.user,
            price: Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves),
          });
          touched.add(e.mint);
        }
      }
      // Keep tapes short: only the entry window matters.
      const keep = p.maxAgeSlots + 5;
      for (const mint of touched) {
        const t = tapes.get(mint)!;
        let cut = 0;
        while (cut < t.trades.length && t.trades[cut]!.slot <= now - keep) cut++;
        if (cut > 0) t.trades.splice(0, cut);
      }

      const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
      const pendingByMint = new Map<Pubkey, number>();
      for (const po of state.pending.values()) {
        pendingByMint.set(po.order.mint, (pendingByMint.get(po.order.mint) ?? 0) + 1);
      }
      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = Number(state.txFeeLamports()) / LAMPORTS;

      // Exits first, by tier.
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) {
            held.delete(mint);
            const t = tapeOf(mint);
            if (h.filled) t.lastExit = now;
            else t.entries--;
          }
          continue;
        }
        h.filled = true;
        if (curve === undefined || curve.complete) continue;
        const mk = marks.get(mint);
        const vq = mk ? Number(mk.virtual_quote_reserves) : Number(curve.virtual_quote_reserves);
        const vt = mk ? Number(mk.virtual_token_reserves) : Number(curve.virtual_token_reserves);
        const tokens = Number(pos.token_amount);
        const value = ((tokens * vq) / (vt + tokens) / LAMPORTS) * (1 - CURVE_FEE) - tx;
        const cost = Number(pos.cost_lamports) / LAMPORTS;
        if (value > h.peakValue) h.peakValue = value;
        let exit = h.exiting;
        if (h.tier === 'ride') {
          // A runner is only exited by its trailing stop once it is up;
          // before that, a loose stop and a time limit cut it.
          if (!h.riding && value >= cost * (1 + p.rideArm)) h.riding = true;
          if (!exit && h.riding) {
            if (value <= h.peakValue * (1 - p.rideTrail)) exit = true;
          } else if (!exit) {
            if (value <= cost * (1 - p.rideStopLoss)) exit = true;
            if (!exit && now - h.opened > p.rideMaxHoldSlots) exit = true;
          }
        } else {
          // Scalp: take the small profit, cut the small loss, never linger.
          if (!exit && value >= cost * (1 + p.scalpTakeProfit)) exit = true;
          if (!exit && value <= cost * (1 - p.scalpStopLoss)) exit = true;
          if (!exit && now - h.opened > p.scalpMaxHoldSlots) exit = true;
        }
        if (!exit) continue;
        h.exiting = true;
        let sellPending = false;
        for (const po of state.pending.values()) {
          if (po.order.mint === mint && po.order.side === 'sell') sellPending = true;
        }
        if (sellPending) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      }

      // Entries: young curves with a real burst of buy flow. Big launches
      // ride; smaller ones scalp.
      let free = Number(state.freeCashLamports()) / LAMPORTS;
      let slotsLeft = state.hello.caps.max_open_positions - state.committedPositionCount();
      let exposure = 0;
      for (const h of held.values()) exposure += h.invested;
      for (const mint of touched) {
        if (orders.length >= cap) break;
        if (slotsLeft <= 0) break;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (held.has(mint) || pendingByMint.has(mint)) continue;
        const t = tapes.get(mint)!;
        if (t.created === null || now - t.created > p.maxAgeSlots) continue;
        if (t.entries >= p.maxEntries || now - t.lastExit < p.cooldownSlots) continue;
        let buys = 0;
        let net = 0;
        let cumBuy = 0;
        const buyers = new Set<string>();
        let lastPrice = 0;
        for (const tr of t.trades) {
          if (tr.buy) {
            buys++;
            buyers.add(tr.user);
            net += tr.sol;
            cumBuy += tr.sol;
          } else {
            net -= tr.sol;
          }
          lastPrice = tr.price;
        }
        if (buys < p.minBuys || buyers.size < p.minBuyers) continue;
        if (net < p.minNetSol) continue;
        if (t.createPrice > 0 && lastPrice < t.createPrice * p.minPriceVsCreate) continue;
        const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
        if (rqSol < p.minRqSol || rqSol > p.maxRqSol) continue;
        const tier: Tier = cumBuy >= p.rideMinCumBuySol ? 'ride' : 'scalp';
        if (tier === 'scalp' && cumBuy < p.scalpMinCumBuySol) continue;
        if (tier === 'scalp' && t.created !== null && now - t.created < p.scalpMinAgeSlots) continue;
        const stake = tier === 'ride' ? p.rideStakeSol : p.scalpStakeSol;
        const capSol = Number(state.maxBuyLamports(mint)) / LAMPORTS;
        let amount = Math.min(capSol, stake, p.maxExposureSol - exposure);
        if (amount > free - tx) amount = free - tx;
        if (amount < p.minBuySol) continue;
        orders.push({
          side: 'buy',
          mint,
          quote_lamports: BigInt(Math.floor(amount * LAMPORTS)),
          max_slippage_bps: p.buySlipBps,
        });
        free -= amount + tx;
        exposure += amount;
        held.set(mint, { opened: now, peakValue: 0, invested: amount, exiting: false, filled: false, riding: false, tier });
        t.entries++;
        slotsLeft--;
      }
      return orders;
    },
  };
}
