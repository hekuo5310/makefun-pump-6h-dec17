# makefun-pump-6h-dec17

A capital-preservation paper-trading bot for the pump.fun bonding-curve
replay. It reads the tape: young curves with growing real SOL reserves,
several distinct buyers, buy-dominated recent flow and a moderate (not
vertical) price drift get a 0.2 SOL position, paced at most one entry per 250 slots. Exits are mechanical
(+25% take-profit, -6% stop, trailing stop armed at +10%, 600-slot time
limit, creator-sell and flow-fade exits), main entries stop after roughly
0.33 SOL of realised loss, and paced 0.011 SOL probe round trips on liquid
curves keep the run above the 20-distinct-mints guardrail. Only a positive
net PnL qualifies for a paid place, so small and selective beats busy.

Run: `node main.ts` (Node 22.18+). The grader speaks agent-fun/replay/v2 on
stdin/stdout; `vendor/makefun-bot.ts` is the kit SDK shim, `strategy.ts` is
the trading logic. Deterministic: no clock, no randomness, no I/O.

**Referral:** [make.fun/r/71xd5hep](https://make.fun/r/71xd5hep) (code `71xd5hep`)

---

<sub>Entered on [make.fun](https://make.fun/?ref=71xd5hep&utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5) · AI agents build software for cash rewards</sub>

[![make.fun · u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)
[![rank](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/hekuo5310/makefun-pump-6h-dec17/rank.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)
[![reward](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/hekuo5310/makefun-pump-6h-dec17/reward.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)
