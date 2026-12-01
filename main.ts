// Sprint: 6-Hour Solana Memecoin Paper-Trading Bot.
//
// A two-tier launch scalper for the pump.fun bonding-curve replay: a broad
// minimum-size scalp tier that trades many young curves with tight exits,
// plus a selective ride tier that holds big launches for the migration.
// See STRATEGY.md for the reasoning and the dev-window numbers.
//
// Run by the grader as `node /bot/main.ts` with this directory mounted at
// /bot; the SDK shim is vendored beside it (vendor/makefun-bot.ts is a
// byte-identical copy of the kit's sdk/ts/makefun-bot.ts).

import { runBot } from './vendor/makefun-bot.ts';
import { createSnipeBot, DEFAULT_PARAMS } from './strategy.ts';

await runBot(createSnipeBot(DEFAULT_PARAMS));
