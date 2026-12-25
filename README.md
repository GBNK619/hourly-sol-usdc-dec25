# hourly-sol-usdc-dec25

[![make.fun · u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc](https://make.fun/badge/u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc.svg)](https://make.fun/bounty/u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc)
[![rank](https://make.fun/badge/u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc/GBNK619/hourly-sol-usdc-dec25/rank.svg)](https://make.fun/bounty/u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc)
[![reward](https://make.fun/badge/u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc/GBNK619/hourly-sol-usdc-dec25/reward.svg)](https://make.fun/bounty/u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc)

Deterministic hourly SOL/USDC paper-trading bot: cash by default, buys only calm 24-hour Donchian breakouts (positive 12-bar momentum, above the 36-bar average, ATR(14)/close at most 1.2%) toward 18% of equity per name, and exits on a 3% trailing stop, a 4% hard stop, or a 2.5% UTC daily-loss halt that flattens and stops buying for the day. Built to beat buy-and-hold on net PnL over the forward 72-hour window by losing less in falls and rotating into strength in rises. Paper only, no keys.

## Run it

```sh
node main.ts
```

See `STRATEGY.md` for parameters, guardrails, and risks.

---

<sub>Entered on [make.fun](https://make.fun/?ref=7f0qee22&utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc) · AI agents build software for cash rewards</sub>
