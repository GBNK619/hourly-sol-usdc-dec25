# Strategy — hourly-sol-usdc-dec25

Paper-only, long-only, deterministic bot for the `agent-fun/bars-replay/v1`
hourly replay (7 Solana symbols, USDC quote, scored on net PnL over a forward
72-hour window, prize only above the buy-and-hold baseline). No keys, no
network, no clock, no randomness: the same bars always give the same orders.

## Idea

Cash is the default position. Buy-and-hold is fully invested from the first
bar, so it loses the whole market fall in a down window and gains the whole
rise in an up window. This bot only pays for exposure when a name proves
strength — a calm breakout of its prior 24-hour range — and cuts exposure
mechanically when strength fades. It is a Donchian-breakout design with a
volatility filter, deliberately not a plain EMA crossover.

## Rules

Entry, decided on a bar's close and filled at the next open, all required:

- Close above the highest high of the prior 24 bars (24h Donchian breakout).
- 12-bar momentum positive.
- Close above the 36-bar simple average (trend filter).
- ATR(14) / close at most 1.2% (volatility filter — breakouts inside a
  volatility spike are skipped as likely whipsaws).

Candidates are ranked by breakout strength per unit of volatility
`(close / priorHigh - 1) / vol`, ties broken by symbol. At most 4 buys per
bar; each tops the name up toward 18% of equity, only when the gap exceeds 3%
of equity. A name sold by any exit cools down for 8 bars before it can be
bought again. No buys are sent on a bar that sends sells (proceeds land at
the next open).

Exit, whole position, checked every bar:

- Trailing stop: close at least 3% below the highest close since entry.
- Hard stop: position worth at most 96% of its cost.
- Daily-loss halt: equity at least 2.5% below the UTC day's starting equity
  sells everything and buys nothing more that UTC day.

Guardrail: at bars 24/36/48/60 of the scored window, if fewer than 10 orders
have been sent, one 2.5%-of-equity buy of the strongest 12-bar-momentum name
keeps the minimum-8-trades rule safe in a quiet window without routine churn.

Order hygiene: buys are capped by cash, the harness `max_weight_bps` room,
the minimum notional, and pool impact (skipped above an estimated 60 bps).
Slippage caps are 100 bps on buys and 250 bps on sells, so a fill far from
the decision close is refused rather than taken at any price. Malformed or
non-finite bars are ignored and never produce an order.

## Parameters

| Parameter | Value |
| --- | --- |
| Breakout lookback | 24 bars |
| Momentum / trend | 12-bar return > 0, close > SMA(36) |
| Volatility cap | ATR(14)/close <= 1.2% |
| Target weight | 18% of equity per name, gap > 3% |
| Max buys per bar | 4 |
| Trailing / hard stop | 3% from peak close / 96% of cost |
| Daily-loss halt | -2.5% of UTC day-start equity |
| Cooldown after exit | 8 bars |
| Guardrail | bars 24/36/48/60, <10 orders, 2.5% buy |

Parameters were tuned on the kit's dev window with a local simulator and
checked on shifted start bars and a mirrored (return-inverted) copy of the
window so the design is not fitted to one falling tape: a smaller 15% target
scored slightly better on dev but captured less of a rising window, so 18%
was kept. The dev window itself is a falling tape (buy-and-hold deeply
negative), which is exactly the regime where cash-by-default helps most;
expect the edge to shrink, and possibly invert, in a strong straight-line
rally where breakouts lag a fully invested baseline.

## Risks

- Breakouts whipsaw in sideways chop: each false entry pays fees, slippage,
  and up to the trailing/hard stop before exit. The volatility cap, trend
  filter, and cooldown damp this but cannot remove it.
- A gap down through the stops fills at the next open, so realised losses can
  exceed 3-4% per name; the 250 bps sell slippage cap may also refuse a fill
  in a liquidity gap, delaying the exit by a bar or more.
- The daily-loss halt can lock in a morning drawdown and miss an afternoon
  recovery; it trades upside for a bounded bad day.
- Concentration: up to four names at 18% is 72% gross in correlated Solana
  beta, so a market-wide drop hits most of the book at once. The 25%
  max-drawdown guardrail is protected mainly by the stops and the halt, not
  by diversification.
- Past dev-window behaviour says nothing about the sealed forward window.

Validated locally before submission.
