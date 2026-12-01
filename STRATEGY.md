# Strategy: two-tier launch scalper

## Idea

Memecoin bonding curves pay the earliest buyers — but only the ~3% that
complete (migrate) pay a lot, while the median curve goes to ~zero. This bot
therefore runs two tiers:

- **SCALP (the base):** every young curve (≤600 slots old) whose launch
  attracted ≥10 SOL of buys gets a minimum-size buy (0.01 SOL) and a tight
  exit: take-profit +5%, stop-loss −3%, 200-slot hold limit. It trades
  broadly — 311 curves on the dev window — which clears the 20-coin
  guardrail with a wide margin and keeps drawdown tiny.
- **RIDE (the swing):** a curve whose launch attracted ≥50 SOL of buys
  gets a bigger buy (0.05 SOL) and is held for the migration: a loose stop
  (−50%), no take-profit, and a 30% trailing stop once the position is up
  50%, so a completing curve can return several times the stake while
  losers are cut small.

Scalp entries wait until a curve is 120 slots old, so a big launch can
reveal itself (and take the RIDE tier) before the scalp tier claims the
coin's one entry. One buy per curve, sized by the harness's 1%-of-real-
reserve cap; never more than 5 open positions; no clock, no randomness,
no environment reads — fully deterministic, so the two graded executions
agree byte for byte.

## What the dev window showed (kit's frozen dev data, 1222 curves)

Measured with the kit's local engine port (`tools/sim.ts`) before
submitting; the numbers below are the honest results, including the bad
ones:

| setting | net PnL | trips | wins | max DD |
| --- | --- | --- | --- | --- |
| pilot momentum baseline | −9.39 SOL | 80 | 5 | 95% |
| pilot reversion baseline | −4.02 SOL | 424 | 111 | 49% |
| early-buy quick flip (TP 20% / SL 15%) | −1.59 SOL | 706 | 193 | 16% |
| **this bot (two-tier)** | **−0.17 SOL** | **311** | **31** | **5.2%** |
| this bot at 2x fees | −0.33 SOL | 311 | 31 | — |

No setting tested was profitable on the dev window — the window punishes
size and holding time, and filtering entries by launch buy size helped
monotonically (win rate 19% unfiltered → 34% at 50+ SOL of launch buys).
The bot was therefore sized to lose little on a bad window while keeping
the right tail: split into ~6-hour chunks, 3 of 8 chunks are positive
(+0.097, +0.137, +0.015 SOL), each 6h chunk trades 23–61 coins, and the
ride tier produced the window's biggest single trips. The final window is
fresh data; the bet is that a completing curve in it pays for the small,
broad scalp losses.

## Files

- `main.ts` — entrypoint: hands the strategy to the SDK shim.
- `strategy.ts` — the two-tier strategy (all logic lives here).
- `vendor/makefun-bot.ts` — byte-identical copy of the kit's
  `sdk/ts/makefun-bot.ts` (the replay-protocol shim).
