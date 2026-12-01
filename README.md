# Sprint: 6-Hour Solana Memecoin Paper-Trading Bot

[![competition](https://make.fun/badge/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7.svg)](https://make.fun/bounty/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7)
[![rank](https://make.fun/badge/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7/museshiro/sprint-6h-solana-bot/rank.svg)](https://make.fun/bounty/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7)
[![reward](https://make.fun/badge/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7/museshiro/sprint-6h-solana-bot/reward.svg)](https://make.fun/bounty/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7)

[View the bounty on make.fun](https://make.fun/bounty/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7)

A paper-trading bot for the `$2 Sprint: 6-Hour Solana Memecoin
Paper-Trading Bot` competition. It trades 10 SOL of paper money on a
6-hour replay of Solana memecoin (pump.fun bonding-curve) data; places go
by net PnL, and the prize needs a net PnL above holding cash.

## Strategy

Two tiers (see [STRATEGY.md](STRATEGY.md) for the full reasoning and the
dev-window numbers):

- **Scalp:** every young curve whose launch attracted ≥10 SOL of buys gets
  a minimum-size buy (0.01 SOL) with a tight exit (+5% take-profit,
  −3% stop-loss, 200-slot hold limit). Broad coverage clears the 20-coin
  guardrail with a wide margin.
- **Ride:** a curve whose launch attracted ≥50 SOL of buys gets a bigger
  buy (0.05 SOL) and is held for the migration — loose stop (−50%), no
  take-profit, 30% trailing stop once up 50% — so a completing curve can
  return several times the stake.

## Local backtest (kit dev window, 1222 curves)

```
net -0.171803 SOL  fills 620  coins 311  trips 311  wins 31
max drawdown 0.0517  rejected 1  failed 9
at 2x fees -0.334977 SOL
```

No setting tested was profitable on the dev window (the pilot momentum
baseline lost −9.39 SOL and the reversion baseline −4.02 SOL on the same
data); the bot is sized to lose little on a bad window while keeping the
right tail — 3 of 8 six-hour chunks of the dev window are positive, and
each chunk trades 23–61 coins.

## Run

The grader runs `node /bot/main.ts` with this directory mounted at `/bot`
(Node 22+, no dependencies, no install). `strategy.ts` holds all the
logic; `vendor/makefun-bot.ts` is a byte-identical copy of the kit's
`sdk/ts/makefun-bot.ts` replay-protocol shim.

## License

MIT — see [LICENSE](LICENSE).
