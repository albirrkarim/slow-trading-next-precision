# Trading Features

This document defines the required PRECISION trading features and behavior.

## B.1 Watch Mechanism

TC: `BOTH:WATCH_MECHANISM`

It watches the active position and try to averaging. when theres new seen volatility point. that cause the negative pnl.

Behavior expected:

- It multiple 2x current active position margin by default.
- By default, it reserves `reserveLevels = 2` upcoming levels.
- Each level requires an allocation of `pctAlloc = 2` (2x) the rolling total margin.

- It has config of:

`Reserve Next Levels` = 2
`Max Next Averaging Level` = 2
`Max Entry Margin` = 0
`Enable Watch Logic` to see the effect of the watch mechanism.

### B.1.1 Adaptive Averaging (`src/lib/system/trading/averaging.ts`)

TC: `BOTH:ADAPTIVE_AVERAGING`

Adaptive averaging is optional and controlled by
`config.adaptiveAveraging.enabled`.

When it is disabled, averaging uses the normal watch reserve multiplier, for example `watchReservePctAlloc = 2`.

When it is enabled, PRECISION should check whether the normal averaging multiplier is enough to make the averaged position profitable after a rescue move. The rescue target is aligned with `BOTH:POST_AVERAGE_RESCUE_EXIT`:

- The projected target price is `VOLATILITY_THRESHOLD` percent away from the
  current trigger volatility point in the favorable direction.
- For LONG, target price is current volatility point price plus
  `VOLATILITY_THRESHOLD`.
- For SHORT, target price is current volatility point price minus
  `VOLATILITY_THRESHOLD`.
- The projected averaged position profit at that target should be at least
  `config.adaptiveAveraging.minProjectedProfitPct`.
- The default minimum projected profit is
  `floor(VOLATILITY_THRESHOLD / 2)%`. For example, threshold `2` defaults to
  `1%`, while threshold `5` defaults to `2%`.

Behavior expected:

- Start with the normal multiplier, for example `2x`.
- Calculate the new averaged entry price using the latest executable market
  price while keeping the rescue target anchored to the trigger vPoint price.
- If projected profit at the rescue target is below the configured minimum,
  try the next multiplier progressively up to
  `config.adaptiveAveraging.maxMultiplier`. The default maximum is `5x`.
- Increasing the multiplier is allowed only when the account has enough spendable balance beyond already reserved balance.
- If no affordable multiplier reaches the projected profit target, skip
  averaging without consuming the watch step.
- If the trigger vPoint `pct` is strictly greater than
  `1.5 * VOLATILITY_THRESHOLD`, keep the same adaptive multiplier search. If no
  affordable multiplier reaches the projected-profit target, the highest
  affordable candidate from that search may execute instead of being rejected.
  It must still improve the weighted entry and pass the normal balance, reserve,
  level, and target-zone guards.
- Production, sandbox, and backtest must use the same shared calculation.

### B.1.2 Averaging Stops After the Target vPoint

Once an open position has reached its target volatility point after entry,
PRECISION must block every later averaging attempt for that position:

- For LONG, the target vPoint is the first `TOP` after entry.
- For SHORT, the target vPoint is the first `BOTTOM` after entry.
- The guard uses the position's post-entry vPoint history.
- A later adverse vPoint must not restart averaging, even if it reaches a deeper
  unused watch level.
- A blocked attempt must not consume or mutate the watch step.
- The guard remains active when the position is not currently profitable.
- Production, sandbox, and backtest must enforce the same guard.

TC: `BOTH:AVERAGING_STOPS_AFTER_TARGET_VPOINT`

### B.1.3 Averaging Rescue-Projection Guard

Crossing back past the latest vPoint price does not by itself reject averaging.
The current executable price may still improve the position's weighted entry
and provide enough projected profit at the rescue target.

The guard is controlled by `averagingRescueProjectionGuardEnabled` and defaults
to `true`. When it is `false`, failure to improve the weighted entry or satisfy
the rescue-profit projection does not block the normal watch-step margin.
`BOTH:ADAPTIVE_AVERAGING` may still select a larger multiplier when one reaches
the projection target, but if none does, averaging falls back to the normal
watch-step margin. Balance, reserve, level, and target-zone guards still apply.

The guard evaluates the executable price instead:

- Averaging must improve the weighted entry: LONG adds below the current
  position entry price; SHORT adds above it.
- Production and sandbox use the latest fetched market price as the pre-order
  executable price. The exact exchange fill remains the source of truth for
  position accounting after the order.
- Backtest uses the current simulated execution price.
- Use that executable price as the averaging fill price when calculating added
  quantity and the new weighted entry.
- Keep the rescue target anchored to the latest vPoint price, moved in the
  favorable direction by `VOLATILITY_THRESHOLD`.
- Require projected profit at that rescue target to reach
  `config.adaptiveAveraging.minProjectedProfitPct`.
- When `config.adaptiveAveraging.enabled` is `false`, evaluate only the normal
  watch-step margin. Do not increase its multiplier.
- When `config.adaptiveAveraging.enabled` is `true`, start with the normal
  watch-step margin and test progressively larger multipliers against the
  executable price and vPoint-anchored rescue target, up to
  `config.adaptiveAveraging.maxMultiplier`. Use the first affordable multiplier
  that reaches the configured minimum projected profit.
- If no affordable margin satisfies the projection, skip the add without
  consuming the watch step so a later cycle can reconsider it.
- Exception: when the trigger vPoint `pct` is strictly greater than
  `1.5 * VOLATILITY_THRESHOLD`, do not disable `BOTH:ADAPTIVE_AVERAGING`. Run the
  normal adaptive search first. If none of its affordable candidates reaches
  the required projected profit, allow the highest affordable candidate from
  that search instead of letting this projection guard block averaging. With
  adaptive averaging disabled, the normal watch-step margin is the only
  candidate. Equality does not activate the exception. The executable price
  must still improve the weighted entry, and all balance, reserve, level, and
  target-zone guards still apply.
- Production, sandbox, and backtest should use the same calculation.

TC: `BOTH:AVERAGING_IMPROVES_RESCUE_PROJECTION`

### B.1.4 Averaging Pauses During an Armed Target-Pivot Confirmation Gap

Status: proposed; not implemented yet.

A target volatility point can be timestamped earlier than the cycle in which it
becomes confirmed. This creates a confirmation race with averaging. For example,
a SHORT position can average while a `BOTTOM` is still forming, then discover a
few minutes later that the confirmed `BOTTOM` has a pivot time before the
averaging execution. The newly confirmed target zone can then activate the
volatility-target stop loss immediately against the enlarged position.

This is market-confirmation latency, not concurrent cycle execution. The normal
exit-before-average ordering cannot prevent it because the target vPoint is not
yet present when exit and averaging are evaluated.

The guard must be narrow. Merely moving favorably away from the latest adverse
vPoint, crossing back past its price, or beginning a possible target move is
not enough to block averaging.

Planned behavior:

- Before executing an averaging order, inspect only closed market candles that
  are visible at that execution time.
- Pause averaging only when every condition below is true:
  1. The averaging recommendation still refers to the latest confirmed adverse
     vPoint for the position: a `TOP` for SHORT or a `BOTTOM` for LONG.
  2. No opposite target vPoint has been confirmed after the position entry.
  3. Price after that adverse vPoint has already moved the complete configured
     `VOLATILITY_THRESHOLD` in the favorable direction. This arms the same
     directional move from which the opposite target pivot can be produced.
  4. A candidate target extreme exists after the adverse vPoint: a local low
     for SHORT or a local high for LONG.
  5. A later closed candle has reversed away from that candidate extreme in the
     pivot-confirmation direction.
  6. The reversal is still below the volatility detector's confirmation
     percentage. Once it reaches that percentage, the confirmed target-vPoint
     behavior is responsible for blocking averaging.
- For a SHORT position, the narrow gap is therefore: the full downward target
  move has occurred, a candidate `BOTTOM` exists, and price has begun rebounding
  from it but has not yet rebounded enough to confirm the `BOTTOM`.
- For a LONG position, the mirrored gap is: the full upward target move has
  occurred, a candidate `TOP` exists, and price has begun pulling back from it
  but has not yet pulled back enough to confirm the `TOP`.
- Recent closed one-minute candles should be used in production and sandbox so
  this intrabar confirmation gap is visible before the five-minute volatility
  point becomes confirmed. Candle wicks and the still-forming one-minute candle
  must not activate the guard. This guard must not change the confirmed vPoint
  dataset or its timestamping rules.
- Backtest must evaluate the same guard using only candles available at the
  current simulated time. It must not look ahead at a future candle or a future
  confirmed vPoint.
- When the guard blocks averaging, it must not place an order, consume a watch
  step, change `lastHandledLevel`, alter the position exposure, or release any
  reserved averaging margin. A later cycle may evaluate the position again.
- Once the target vPoint is confirmed, the existing
  `BOTH:AVERAGING_STOPS_AFTER_TARGET_VPOINT`,
  `BOTH:VOLATILITY_TARGET_TP`, and
  `BOTH:VOLATILITY_TARGET_SL_VALUE` behavior remains authoritative.
- A lock around the cycle is not the fix for this case because PRECISION already
  serializes cycles; the missing state is the not-yet-confirmed market pivot.

The guard must not block these existing valid cases:

- A normal adverse move toward a deeper averaging level.
- A favorable pullback that has not completed `VOLATILITY_THRESHOLD` from the
  latest adverse vPoint.
- Price crossing back past the latest vPoint while the existing
  `BOTH:AVERAGING_IMPROVES_RESCUE_PROJECTION` guard still approves the average.
- A target-direction move that is still extending its candidate extreme and
  has not produced a later closed-candle reversal.
- Any case that fails one or more of the six required conditions above.

FOLKS SHORT regression example:

- Confirmed `TOP L2`: `2.098` at `16:15`.
- Candidate `BOTTOM`: `2.055` at `16:20`, a `2.05%` favorable decline from the
  TOP that completed the configured volatility move.
- Averaging attempt: `2.068` at `16:23`, after a `0.63%` rebound from the
  candidate BOTTOM but before the detector's `1%` confirmation. This attempt
  must be blocked without consuming the watch step.
- Confirmed `BOTTOM L0`: the later price reached `2.077` at `16:27`, a `1.07%`
  rebound from `2.055`, so the existing confirmed target-vPoint behavior takes
  over.

Required tests:

- SHORT: an armed `BOTTOM` candidate with a partial rebound blocks an otherwise
  valid average during the confirmation gap.
- LONG: an armed `TOP` candidate with a partial pullback blocks the mirrored
  averaging case during the confirmation gap.
- Movement below the volatility activation threshold does not block a valid
  average.
- Reaching the activation threshold without a later closed-candle reversal does
  not block a valid average.
- Crossing the latest vPoint price without satisfying all confirmation-gap
  conditions does not block a valid average.
- A blocked attempt leaves the watch step, reserve, execution history, and
  exposure unchanged.
- Production/sandbox and backtest use only their currently visible candle data
  and produce the same decision for equivalent market history.

Planned TC: `BOTH:AVERAGING_PAUSES_DURING_TARGET_CONFIRMATION_GAP`

## B.2 Adjust Entry Amount Based on the Balance and Reserve Mechanism (`src/lib/system/trading/entry.ts`, `reserve.ts`)

TC: `BOTH:ADJUST_ENTRY_AMOUNT`

### B.2.1 Step-by-Step Adjustment

Entry sizing must be adjusted in this order:

1. Start with the entry amount requested by the decision algorithm.
   This probability-sized amount is an entry **margin budget** in USDT, not
   futures notional. Entry caps and reserve fitting operate on this margin.
   After the final margin is known, futures leverage derives the order
   notional. Leverage must never divide the requested entry margin.
2. If `config.maxEntryBased24HourVolPct` is greater than `0`, calculate an
   effective sizing budget from the coin's 24h quote volume.
3. Temporarily cap `balance.spendable` for the sizing calculation to the lower
   value of the real spendable balance and the 24h-volume budget.
4. Adjust the entry amount so the entry plus all planned reserve/averaging
   levels fit inside that effective sizing budget. When
   `config.entrySpareBufferEnabled` is not `false`, also leave one additional
   entry-margin unit spendable after the entry and reserved ladder are funded.
5. If `config.maxEntryMarginPct` is greater than `0`, adjust again so the entry
   plus reserves fit inside that percentage of the effective sizing budget.
6. If `config.maxEntryMargin` is greater than `0`, adjust again so the entry
   amount itself does not exceed that fixed USDT cap.

The 24h-volume cap is only used during the sizing calculation. It must not
remove, lock, or reserve the extra real spendable balance that sits above the
effective sizing budget.

### B.2.2 Definition

- config.maxEntryMarginPct

value range: 0-100

Limits how much of the effective sizing budget may be used by entry plus
reserve planning.

for example balance.spendable = $100 and config.maxEntryMarginPct = 75%

so the sizing calculation can use at most $75.

- config.entrySpareBufferEnabled

Default: `true`

When enabled, the reserve-fitting divisor includes one additional entry-margin
unit. That amount is not locked and is not added to `balance.reserved`; it stays
in `balance.spendable` as general liquid capital. It is separate from the exact
largest-`UNRESERVED` bailout buffer in `BOTH:ALWAYS_HAVE_SPENDABLE_TO_BAILING_OUT`.

For one reserved level with multiplier `2`, entry sizing uses:

```txt
1x entry + 2x reserved averaging + 1x spare = 4x
entryMargin = floor(effectiveSizingBudget / 4)
```

When disabled, the same setup uses only `1x + 2x = 3x`. The entry and reserve
must still fit, and the separate largest-`UNRESERVED` bailout guard remains
active.

- config.maxEntryBased24HourVolPct

Default: `0.2`

Value range: `0` or higher. `0` disables this behavior.

Calculates a liquidity-aware sizing budget from the coin's 24h quote volume.
This is not only a direct entry-notional cap. It caps the temporary spendable
budget used to fit the entry amount plus reserve/averaging requirements.

Formula: 24h volume × 0.2% = estimated max entry.

In config terms:

```txt
volumeBudget = volume24h * (config.maxEntryBased24HourVolPct / 100)
effectiveSizingBudget = min(realBalance.spendable, volumeBudget)
```

Example:

```txt
volume24h = $50,000
config.maxEntryBased24HourVolPct = 0.2
volumeBudget = $50,000 * 0.002 = about $100
```

### B.2.3 Example Condition

actual balance.spendable is $200

but the 24h-volume budget is $100 after calculating
`config.maxEntryBased24HourVolPct`.

Only for the adjustment process, the sizing function must think
`balance.spendable = $100`.

algorithm say to entry amount $50

then it will be adjusted because the entry plus reserve plan must fit inside
the $100 effective sizing budget.

so from $50 will be adjusted into $10 because with the config reserve next level is 2

so it better to entry $10 + reserved is $20 + $60

inside the temporary sizing calculation:

balance.spendable: $10

balance.reserved: $80

balance.locked: $10

but when config.maxEntryMarginPct is set and not 0

let say config.maxEntryMarginPct = 75 %

so from the effective sizing budget of $100

the sizing calculation can use at most $75

so we need to adjust again the entry amount (since from previous step is requiring total $90 (10+20+60) and we only have 75 as real spendable)

the fit is entry 8 + reserved (16 + 48)

total required is 72, so 72 is less than real spendable which is 75.

but when config.maxEntryMargin is set and not 0

let say config.maxEntryMargin = $7

so the entry amount will be adjusted down again because on the step before is more than the config.

so the entry will be $7 + reserved is 14 + 42

total required will be = 63

inside the temporary sizing calculation:

spendable: $37

reserved: $56

locked: $7

Real system balance will be:

spendable: $137 // the extra $100 above the 24h-volume budget stays spendable

reserved: $56

locked: $7

## B.3 Entry Rules (`src/lib/system/trading/entry.ts`)

### B.3.1 Maximum Open Positions Entry Guard

TC: `BOTH:MAX_OPEN_POSITIONS_ENTRY_GUARD`

`config.maxOpenPositions` limits the total number of simultaneously open
positions. It is an integer greater than or equal to `0` and defaults to `0`.

- `0` disables this guard and preserves the current unlimited behavior.
- A positive value is the maximum number of open positions allowed within the
  active trading mode. Live and sandbox count their own positions separately;
  backtest counts the simulated portfolio.
- Before any automatic or manual new entry, count active positions across all
  symbols in that mode. When the count is greater than or equal to
  `maxOpenPositions`, reject the new entry.
- A rejected entry must not place an exchange order, change balances or
  reserves, create a position, or mark the source volatility point as used.
- Averaging an existing position is not a new position and must not be blocked
  by this guard.
- Production, sandbox, and backtest must enforce the same rule.

### B.3.2 it should only have one active position per symbol.

so if we have 1 active position on BTCUSDT, we cant entry another position on the same symbol until we exit the first one.

TC: `BOTH:ONLY_ONE_ACTIVE_POSITION_PER_COIN`

### B.3.2.1 BTC is traded only when it is listed in Symbols

BTC is always synced as market context (black-swan checks, feature
snapshots, BTC correlation) even when `management.symbols` does not list it.
Context alone never produces a BTC entry.

When the operator lists `BTC` in `management.symbols`, BTC is a normal traded
coin: its volatility points produce entry candidates under the same rules as
every other configured coin (level bounds, used-point check, auto-remove
rules, capacity, feature gates), and it appears in Entry Decisions and the
dashboard entry estimates. Removing it from Symbols makes it context-only
again; an open BTC position stays managed like any removed coin's position.

Production, sandbox, and backtest apply the same rule.

TC: `BOTH:TRADE_BTC_WHEN_CONFIGURED`

### B.3.3 It should entry only on unused volatility point.

it entry on vPoint.id = "1ef" then it exit. but the system is entry again because it is still forming the same entry signal, because it does not create the next volatility point yet.

Guard:

- Before entry, check the current volatility point itself.
- In production and backtest, check `vPoint["usedBy" + account.slug]`. The same
  volatility-point id may be consumed once by each account, but an account may
  not consume it again in either live or sandbox mode.
- After a successful entry or averaging execution, mark the source volatility
  point with `vPoint["usedBy" + account.slug] = true`. This prevents an averaging vPoint
  from becoming a fresh entry for that account after the averaged position
  closes, including after a stop loss while no newer vPoint has formed.
- Only a successful entry or averaging execution can mark it used. Signal
  preview/building and rejected or skipped executions must not consume the
  volatility point.
- Production persists the usage marker through the per-symbol volatility cache
  JSON, so the next PRECISION cycle still knows the point has been consumed.
  Backtest keeps the marker only in simulation memory and never writes it to
  PRECISION volatility storage.
- Production must not use `item.model_memory.positionsSell` for this guard because `positionsSell` is deprecated for production closed-trade history. It may still exist for legacy/backtest flows only.

TC: `BOTH:ENTRY_ONLY_IN_UNIQUE_VOLATILITY_POINT_ID`
TC: `BOTH:MULTI_ACCOUNT_ENTRY_VPOINT_USAGE`
TC: `BOTH:AVERAGING_CONSUMES_VOLATILITY_POINT`

### B.3.4 it should not entry when theres no spendable balance. left for current trade signal.

for example we have

balance.available = 85
balance.spendable = 5
balance.reserved = 80
balance.locked = 10

the entry signal $10 so with that balance condition we cant open more position.

the required will be 5 + 10 + 30

entry margin ($5) + reserved for 2 next level ($40)

but the balance.spendable = 5 so it cant.

TC: `BOTH:HAVE_ENOUGH_TO_RESERVED`

### B.3.5 Always have spendable to bailing out

it should consider to have spendable balance for bailing out the current open position.

Study case:

Current situation is entry logic is always trying to empty out the spendable balance by amount of margin entry + reserved.

Theres a case lot entry signal at close time.

with config reserve next levels = 2 and max next averaging levels = 3

so there is 1 level is not reserved right.

so it will looking up to the balance spendable.

unfortunately at the time it has small because we entry much.

so i need to implement some layer confirmation before entry.

is current situation have different between "reserve next levels" and "max next averaging levels"

for example it 1 level.

so the logic is

Check open positions plus the projected new position, then find the single
largest `UNRESERVED` step (an existing position may already have averaged and
therefore require more margin).

Look at this record from the backtest. theres status "UNRESERVED"

```json
{
  "watchState": {
    "entryLevel": -3,
    "lastHandledLevel": -3,
    "reserveBaseMarginUsdt": 99,
    "reservedRemainingUsdt": 792,
    "reserveSteps": [
      {
        "level": -4,
        "marginUsdt": 198,
        "pctAlloc": 2,
        "status": "RESERVED"
      },
      {
        "level": -5,
        "marginUsdt": 594,
        "pctAlloc": 2,
        "status": "RESERVED"
      },
      {
        "level": -6,
        "marginUsdt": 1782,
        "pctAlloc": 2,
        "status": "UNRESERVED"
      }
    ]
  }
}
```

so the "one largest position" unreserved is need 1782

for example current condition is spendable balance 2000.

and theres signal that after doing process of `BOTH:ADJUST_ENTRY_AMOUNT` it need 1000

so even dough we can afford it. but since the "one largest position" unreserved is need 1782

so we need reject the new entry.

so spendable also acts as the balance for bailing out the single largest
`UNRESERVED` step across current positions and the projected new position.

This exact bailout preservation is separate from
`config.entrySpareBufferEnabled`. Turning the optional one-entry-margin spare
off must not disable this guard.

TC: `BOTH:ALWAYS_HAVE_SPENDABLE_TO_BAILING_OUT`

### B.3.6 it should using same leverage calculation between backtest and the production

so it params entrySignal and config.maxLeverage

`config.exactLeverage` defaults to `0`. When it is a positive value, both
backtest and production futures entries must use that exact integer leverage,
overriding the engine calculation, `entrySignal.maxLeverage`, and
`config.maxLeverage`. Spot entries remain at `1x`.

TC: `BOTH:LEVERAGE_CALCULATION`

### B.3.7 it should have guard late entry

theres condition we have two entry signal.

we entry the first, then it take profit. on the same time it entry again on other coin signal.

because our signal is based on the v point.level

but the price already drift into our trade direction.

so distance PCT the entry.price to the next vpoint.price is just a little.

so i need guard before entry.

Each account owns `trading.lateEntryVPointPriceDriftEnabled`. It defaults to
`true`. When `false`, both the entry-decision check and the final execution
check skip this guard for that account only. Other enabled accounts retain
their own setting.

The guard runs inside the shared Precision runtime, so it applies
identically to live, sandbox, and backtest entries: every mode resolves the
current price from `state.markPriceMap`, the latest closed kline at the
runtime clock. Entries forced through the manual API are exempt because the
request is explicit.

The maximum profitable drift defaults from `VOLATILITY_THRESHOLD`:

- When `VOLATILITY_THRESHOLD < 5`, block drift greater than `0.5%`.
- When `VOLATILITY_THRESHOLD >= 5`, block drift greater than `1%`.

Each account can override that automatic cap with
`trading.lateEntryVPointPriceDriftPct`. When set to a finite number `>= 0`,
that percent becomes the account's cap in live, sandbox, backtest, and the
entry diagnostics; `0` blocks any profitable drift. Unset keeps the
volatility-derived limit.

The boundary itself remains allowed. Adverse drift does not trigger this guard.

TC: `BOTH:LATE_ENTRY_VPOINT_PRICE_DRIFT_PCT`

### B.3.8 Averaging not allowed in low level

Averaging fires only on adverse vPoints whose absolute level exceeds the
position's entry absolute level. A level-0 entry may therefore average on
the first adverse `±1` point; for every other entry the check is equivalent
to the legacy `abs(lvl) > 1` floor because adverse points always form
strictly deeper than the entry level. Entry uses optional,
inclusive `config.minEntryAbsLevel` and `config.maxEntryAbsLevel` bounds.
Setting the minimum to `1` allows entry on absolute level `1`; clearing it
disables the minimum. Setting the maximum to `0` restricts entry to absolute
level `0` unless the minimum excludes it.

Saving account trading settings updates the running production/sandbox engine
state before entry decisions and dashboard diagnostics use the new bounds.
The saved value `0` stays an active bound without restarting the runtime.

Dashboard settings saves sync the whole live `state.config` into the running
engine, serialized with trading stages: the entire `config.runtime` control
slice (runner and auto-entry/auto-exit gates, stage intervals, notification
routing, auto-remove thresholds), `config.management` per-pass fields
(`symbols`, black-swan, safe-haven targets), and each account's `trading`,
`enabled`, and display fields. Construction-bound fields keep their boot-time
value and apply only on restart — the resolved strategy module
(`management.strategy`), `tradingMode`/`exchangeType`, exchange credentials,
and account membership. When the engine is stopped and a save enables
`runnerEnabled`, the runtime restarts so the stage loop actually begins.

**Switching sandbox and live.** The execution mode (`runtime.sandboxEnabled`)
decides which positions and balances the engine holds and whether orders
reach the exchange, so it is never swapped inside a running engine. A save
that changes it restarts the engine at once: the stop waits for the stage in
progress (an order is never cut off halfway), the old mode's state is
dropped, and the engine starts again from storage in the saved mode. The
save's response is sent once the new state is loaded, so the dashboard and
the engine always agree on the mode. Positions of the mode left behind stay
in storage (and, for live, on the exchange) and are not managed until the
engine runs in that mode again.

TC: `PROD:MODE_SWITCH_RUNTIME_RESTART`

TC: `BOTH:LOW_LEVEL_NO_ACTION_AVERAGING`
TC: `PROD:ACCOUNT_TRADING_SAVE_RUNTIME_REFRESH`
TC: `PROD:CONFIG_SAVE_RUNTIME_REFRESH`

### B.3.9 Block entry while a counter vPoint might already be formed

A vPoint only emits into `state.vPointsMap` after its retrace completes, so a
newly forming opposite point is invisible to entry evaluation. Between a
point's formation and the next point's emission the latest signal is stale:
the market has already reversed, yet `.at(-1)` still names the old point.

Every retained vPoint tracks `maxUpPct`/`maxDownPct` — the largest upward and
downward excursions of the tracked mark price relative to the point's own
price `p`, updated on every `updateMarkPrice` pass (websocket marks in
production, closed-candle marks in backtest). When either excursion on the
symbol's latest vPoint reaches `VOLATILITY_THRESHOLD * 0.9`, the detector's
counter-sequence is about to activate — an opposite point is forming but not
yet emitted — so the entry must be rejected. The 0.9 margin exists because
excursions are running maxima: a point just below the threshold is very
likely to cross it on the next refresh, so the guard blocks early rather than
admitting an entry moments before the counter-point emits.

The guard lives in the shared Precision guard (`src/lib/precision/guard`), so
it applies identically to live, sandbox, and backtest entries, including
forced manual entries: the signal premise is broken regardless of who
requested the entry.

TC: `BOTH:BLOCK_ENTRY_VPOINT_MIGHT_FORMED`

## B.4 Exit (`src/lib/system/trading/exit.ts`)

The exit behavior may vary based on user-defined config. The codebase must be able to consume these exit configs:

### B.4.1 Exit on absolute vPoint level

`modelConfig.exitOnVPointAbsLevel` closes an open position when the latest
volatility point for its symbol satisfies
`abs(latestVolatilityPoint.lvl) >= exitOnVPointAbsLevel`.

The default is `0`, which disables this rule. The configured value is treated
as a non-negative whole level. This runtime rule applies identically to live,
sandbox, and backtest execution.

The rule runs before the ordinary PnL-based automatic exits. A triggered close
uses the stop-loss trade category and persists
`closed.reason = "EXIT_ON_VPOINT_LEVEL"`.

TC: `BOTH:EXIT_ON_VPOINT_LEVEL`

### B.4.2 Level-based vPoint price-drift stop loss

`modelConfig.levelBasedPctDriftStopLoss` is an additional stop loss shared by
production, sandbox, the standard volatility-point backtest, and Quick
Backtest. Its default is `{ enabled: false, conditions: [] }`.

Each condition stores an exact positive `absoluteLevel` and an explicit
positive `adverseDriftPct`. The current confirmed vPoint activates a condition
only when `abs(vPoint.lvl) === absoluteLevel`; a condition for level 2 does not
apply to level 3. The vPoint price is the anchor. LONG measures downward drift
and SHORT measures upward drift. The boundary is inclusive:

```txt
LONG trigger  = vPointPrice * (1 - adverseDriftPct / 100)
SHORT trigger = vPointPrice * (1 + adverseDriftPct / 100)
```

The settings editor initializes a newly added condition's percentage to the
global `VOLATILITY_THRESHOLD`, but every saved condition keeps its own explicit
percentage. This rule is OR-ed with all other exit rules; the first boundary
reached exits and persists
`closed.reason = "LEVEL_BASED_PCT_DRIFT_STOP_LOSS"`.

The volatility-point backtest and Quick Backtest use the previous confirmed
vPoint as the rail anchor and reconstruct the exact trigger price. When one
rail crosses multiple stop boundaries, the boundary nearest that rail anchor
is selected. Live Preview projects the configured exact level at each entry or
averaging stage and includes its estimated result in `FIRST STOP OUTCOME`.

TC: `BOTH:LEVEL_BASED_PCT_DRIFT_STOP_LOSS`

### B.4.3 Stop loss by net USDT loss

`modelConfig.stopLossUSDT` closes an open position when its fee-adjusted net
USDT PnL is less than or equal to the negative configured amount. For example,
`50` exits when `position.pnl.netUsdt <= -50`.

The default is `50`. Setting it to `0` disables this rule. Production, sandbox,
and volatility-point backtest use the same fee-adjusted boundary. It is an
additional stop loss and does not replace `stopLossPercent`.

The Trading live preview shows the fixed net-USDT loss limit and calculates
its equivalent percentage for every projected entry/averaging notional. A
triggered close uses the stop-loss trade category and persists
`closed.reason = "STOP_LOSS_BY_USDT_LOSS"`.

When one vPoint rail crosses several loss rules at once, the backtest reconstructs
their exact boundary prices and records the smallest loss boundary that would
have been reached first.

TC: `BOTH:STOP_LOSS_BY_USDT_LOSS`

### B.4.4 Traditional TP / SL percent

When SL Plus is disabled, the position should exit using traditional `takeProfitPercent` and `stopLossPercent`.

the stopLossPercent and takeProfitPercent anchor is based on the pure price (unlevered) pnl Percent

On the TP it must be hasHitTargetZone.

A `takeProfitPercent` of `0` switches the traditional take profit off: the
rule then never closes a position. `stopLossPercent` is off when it is `0` or
unset.

TC: `BOTH:TRADITIONAL_TP_SL`

### B.4.5 Volatility target-zone TP

If an open position has already hit the opposite volatility target zone after entry, PRECISION should not keep averaging forever. For a LONG position, the target zone is a `TOP` point after entry. For a SHORT position, the target zone is a `BOTTOM` point after entry.

When that target zone exists and the current fee-adjusted gain is still positive, PRECISION should close the position as `TAKE_PROFIT` to secure the remaining profit.

The rule is enabled by default. `volatilityTargetTakeProfitEnabled: false`
disables it per account so positions pass through the zone for the remaining
exit rules; the traditional TP fallback still requires the confirmed zone.

The open-position level sequence marks the first target-zone hit as a red `L0`
break and stops showing the unused averaging ladder after that point. It must
still show every subsequently observed vPoint in chronological order through
the latest vPoint, including repeated levels. Intermediate post-target levels
are passed levels and the final vPoint is current. For example:
`L1 -> L2 NOT AVG -> L0 -> L1 -> L0`.

Before a target-zone break, a current non-entry level that has been reached but
has no matching averaging execution is shown with warning color. Once its
averaging execution is recorded, it uses the normal current averaged color.
Open-position monitoring stores its latest market price as `markPrice`. While
the level is reached but not averaged, its chip shows the direction-aware
profit drift from that level's latest vPoint price to `markPrice`, for example
`L-4 drift +1.25%`.

Open-position level chips keep the signed vPoint level so the upcoming worst
averaging steps remain visible across the zero anchor. A LONG entered at level
`1` with a used step at `0` and an unreserved step at `-1` renders
`L1 -> L0 AVG 3x -> L-1`; the negative step is never merged into the positive
entry chip, and the current/reached level is matched by the signed level.

TC: `BOTH:SIGNED_LEVEL_LADDER`

For futures positions, the expanded Open Position item shows the persisted
funding rate immediately after Mark Price. Its tooltip explains the crowded
side, whether the current LONG or SHORT position pays or receives, the exchange
snapshot time, and the next scheduled funding time. Positive means LONG pays
SHORT; negative means SHORT pays LONG. Missing data remains visibly
unavailable and does not block position management.

TC: `PROD:OPEN_POSITION_FUNDING_RATE_UI`

TC: `BOTH:VOLATILITY_TARGET_TP`

The level-sequence chip renderer is shared by open positions, closed trade
history, and backtest trade review. In the navbar trade-history table, the PnL
History column shows the closed position's persisted entry, actual averaging
executions in chronological order, and recorded exit vPoint directly below the
PnL history chart. The backtest trade dialog shows the same sequence above its
chart. It also states whether the selected trade was averaged and lists every
persisted averaging execution with its level, actual multiplier, margin, fill
price, optional reservation/projection data, and execution time. The sequence
does not reconstruct unused reserve steps or depend on current volatility data.

Every successful production, sandbox, or backtest averaging execution
optionally freezes an independent copy of the position's `lastMonitoringStage`
as `execution.monitoringState`. It captures exactly the last persisted
monitoring state available when the averaging fill is recorded; later
monitoring updates must not modify this snapshot. Executions recorded before
any monitoring stage ran omit it.

When this snapshot exists, the shared level sequence shows its stage icon
immediately before the corresponding averaged level. Speedup uses the speed
icon and Standard uses the schedule icon; the tooltip shows the frozen reason
and update time. When an averaging execution and the exit share a level, they
are one chip containing both states, for example `L4 AVG 3x EXIT`, rather than
discarding the averaging multiplier or rendering duplicate level chips.

TC: `BOTH:REUSABLE_LEVEL_SEQUENCE`

TC: `BOTH:AVERAGING_MONITORING_STATE_SNAPSHOT`

### B.4.6 Volatility target-zone stop loss

After an open position has hit its opposite volatility target zone, PRECISION can
apply an additional, tighter stop loss. For a LONG position, the target zone is
a `TOP` point after entry. For a SHORT position, the target zone is a `BOTTOM`
point after entry.

The `volatilityTargetStopLossPercent` configuration is measured from the
position's weighted entry price using fee-adjusted, unlevered PnL. For example,
a value of `2` exits the position when its current net PnL reaches `-2%` or
lower after the target zone has been hit.

The Trading live preview shows this conditional threshold as a distinct chart
line and legend item. Each projected averaging stage also shows the estimated
USDT loss at this threshold and labels that it applies only after the opposite
target zone is hit.

The default value is `0`, which disables this rule. This rule is additional to
the traditional `stopLossPercent`; it does not replace or disable the
traditional hard stop. A triggered exit uses the standard stop-loss category.
Production, sandbox, and backtest must use the same calculation.

TC: `BOTH:VOLATILITY_TARGET_SL_VALUE`

### B.4.7 Post-average rescue exit

After a position has been averaged, System should not rely only on the original traditional TP target.

Averaging changes the entry anchor and the goal becomes rescuing the position with clean approach when price has moved far enough away from the latest volatility point.

Notes:

- For LONG, favorable distance is current price above the latest volatility point price.
- For SHORT, favorable distance is current price below the latest volatility point price.

Conditions:

The favorable price distance from the latest volatility point must be at least
`VOLATILITY_THRESHOLD` in every tier below. A new target vPoint does not need to
be confirmed; the latest available vPoint is the price anchor for this distance
calculation.

The thresholds use the position's current net PnL percentage, the same value
represented by `position.pnl.netPct`. This net percentage already accounts for
trading fees, so the rescue calculation must not subtract entry or estimated
exit fees from it again.

`modelConfig.postAverageRescueExit` configures this rule:

```ts
{
  enabled: true,
  thresholds: [
    { minAveragingCount: 1, minNetPnlPct: 0.5 },
    { minAveragingCount: 2, minNetPnlPct: 0 },
    { minAveragingCount: 3, minNetPnlPct: -0.5 },
  ],
}
```

When `enabled` is `false`, this rule must not request an exit. Other exit rules
continue normally. The default is enabled with the thresholds shown above.

System selects the configured threshold having the greatest
`minAveragingCount` that is less than or equal to the position's number of
completed averaging executions. Therefore, the default row with
`minAveragingCount: 3` applies after 3 or more averaging executions.

The minimum net PnL required for the default configuration becomes less strict
as the number of completed averaging executions increases:

- After exactly 1 averaging execution, request a post-average rescue exit when
  PnL is at least `+0.5%`.
- After exactly 2 averaging executions, request a post-average rescue exit when
  PnL is at least `0%`.
- After 3 or more averaging executions, request a post-average rescue exit when
  PnL is `-0.5%` or better. Do not exit through this rule when PnL is worse than
  `-0.5%`.

The averaging count represents completed averaging executions for the current
position; the original entry is not included in the count.

Dashboard Trading settings and the volatility-point backtest expose the same
enabled switch and threshold rows. Production, sandbox, and backtest must pass
the same configuration to the shared rescue evaluator.

TC: `BOTH:POST_AVERAGE_RESCUE_EXIT`

### B.4.8 Post-average stop loss

`modelConfig.postAverageStopLoss` adds loss protection only after at least one
averaging execution. It is disabled by default and contains ordered threshold
rows:

```ts
{
  enabled: true,
  thresholds: [
    {
      minAveragingCount: 2,
      maxNetPnlPct: -2,
      maxNetPnlUsdt: 0,
      adverseDriftPct: 0,
    },
  ],
}
```

System selects the row with the greatest `minAveragingCount` less than or equal
to the completed averaging count. The original entry is not an averaging
execution. `maxNetPnlPct`, `maxNetPnlUsdt`, and `adverseDriftPct` are
independent loss boundaries: a value of `0` disables only that boundary, and
the position exits when any active boundary is reached.

`adverseDriftPct` is a positive percentage measuring adverse price drift from
the vPoint that was latest when the most recent completed averaging execution
filled — preferring a same-level vPoint, then the newest vPoint at or before
the fill time, then the fill price itself when no vPoint remains in the
window. For LONG positions adverse drift is the current price below the
anchor; for SHORT positions it is the current price above the anchor. The
boundary fires when that adverse drift reaches the configured percentage.

Production, sandbox, and volatility-point backtest share the same evaluator.
When a vPoint rail crosses this rule and another stop at once, the backtest
back-thinks all crossed loss boundaries and records the smallest loss that
would have occurred first, with `closed.reason = "POST_AVERAGE_STOP_LOSS"`.
The Trading Live Preview shows the selected tier at every averaging stage and a
`FIRST STOP OUTCOME` comparing this rule with the hard-percent and fixed-USDT
stops.

TC: `BOTH:POST_AVERAGE_STOP_LOSS`

### B.4.9 SL Plus

SL Plus runs in the shared exit evaluation, so it applies identically to
live, sandbox, and backtest. When enabled, `takeProfitPercent` is the
activation threshold for trailing profit protection instead of immediate TP.

Dashboard Settings exposes `stopLossPlusTrigger` beneath the StopLoss+ switch.
The dashboard accepts a human percentage value, so `1` means a
one-percentage-point retrace. The exit calculation divides the stored value by
100 before comparing it with the net-gain ratio. The control retains its value
but is disabled while StopLoss+ is off.

The position's recorded peak net gain (`pnl.maxUpPct`) is refreshed on every
monitoring pass before the exit evaluation runs. Once that recorded peak
reaches `takeProfitPercent`, SL Plus is armed; `stopLossPlusTrigger` is the
allowed retrace from the recorded peak. The initial minimum exit threshold is
`takeProfitPercent - stopLossPlusTrigger`; for example, TP `2%` with a `1%`
retrace initially exits around `1%`. The threshold rises with every higher
recorded peak. Execution timing and slippage can produce a realized fill below
the calculated threshold.

The Trading live preview includes an exit-threshold chart on a signed net-PnL
percent axis. It shows Entry, the combined TP and StopLoss+ activation
threshold, an illustrative peak, the configured retrace exit, and the hard
stop-loss line. It also shows the initial minimum exit line calculated as TP
minus the retrace, plus a distinct path from TP activation down to that initial
minimum. The illustrative peak is TP plus one retrace distance; the actual
StopLoss+ exit follows the live recorded peak.

Below the Trading exit controls, Dashboard Settings shows the production
automatic-exit evaluation order as compact accordions. Every collapsed rule
keeps its `TC:` identifier and current config status visible; expanding it
shows the trigger description so operators can identify which strategy may
cause an exit.

TC: `BOTH:SL_PLUS`

### B.4.10 Strategy plan exit (TP price, SL price, next volatility point, timeout)

A strategy may attach absolute exit levels to an entry decision
(`RuntimeEntryDecision.plan`). The shared entry commit copies them onto
`position.strategy.plan` once, at entry. Nothing in the engine changes them
afterwards; only the operator can, from `/live` (B.5.7):

```ts
plan?: {
  tp?: number;  // take-profit price
  sl?: number;  // stop-loss price
  exp?: number; // timeout, ms
  vp?: number;  // close on a volatility point newer than this pivot time, ms
  tpRetracePrice?: number;   // take-profit retrace line, price
  tpRetraceArmedAt?: number; // when the mark was first past that line on the profit side, ms
  coins?: PlanCoinRule[];    // close on a tracked coin's volatility points
}
```

Every field is optional. Values that are not finite and positive are dropped
at commit, and an empty plan is not stored. Positions without a plan are
unaffected.

The shared exit evaluation checks the plan right after forced exits and
before the account's own exit rules, so it runs identically in backtest,
sandbox, and live against the same mark price (the latest close). The first
level reached closes the whole position at market (the mark), checked in this
order:

- `sl`: LONG mark `<= sl`, SHORT mark `>= sl` → `closed.reason = "PLAN_SL"`
- `tp`: LONG mark `>= tp`, SHORT mark `<= tp` → `closed.reason = "PLAN_TP"`
- `tpRetracePrice`, once armed: LONG mark `<= tpRetracePrice`, SHORT mark
  `>= tpRetracePrice` → `closed.reason = "PLAN_TP_RETRACE"`
- `vp`: the coin's latest volatility point has a pivot time `> vp` →
  `closed.reason = "PLAN_VPOINT"`
- `coins`: the first coin rule that holds → `closed.reason = "PLAN_COIN"`
- `exp`: current time `>= exp` → `closed.reason = "PLAN_TIMEOUT"`

`vp` is the "close on the next volatility point" exit. It fires for a top or
a bottom alike and regardless of PnL. It holds the pivot time of the latest
point that existed at entry, not the entry time: a pivot is stamped with the
time of its extreme, so a point confirmed after entry can carry a pivot time
before it and must still count as new. Because exit is checked before
averaging, a position with `vp` never averages: the point that would trigger
averaging closes it first.

The levels are checked on each monitoring pass, so a close happens on the
first pass at or past a level and fills at that pass's mark, not exactly at
the level. The account's exit rules (`takeProfitPercent`, `stopLossPercent`,
`stopLossUSDT`, SL Plus, …) still apply; whichever rule triggers first closes
the position. Averaging does not move plan prices.

TC: `BOTH:STRATEGY_PLAN_EXIT`

**TP retrace line.** `tpRetracePrice` is a fixed price line, usually between
the entry and the TP: it locks in part of a move. It does nothing until a
monitoring pass sees the mark past it on the profit side (LONG above, SHORT
below); that pass sets `tpRetraceArmedAt` on the open position itself (the
exit check works on a copy) and the position is saved with it. From then on a
mark back at the line or worse closes the position with `PLAN_TP_RETRACE`.
It is not a trailing stop: the line stays where it was set. The TP still
closes at the TP, and the SL still applies. An armed line places the position
in Speedup (`TP_RETRACE_ARMED`, "TP retrace line armed"), so it is checked
every Speedup pass rather than every Standard one. Moving the line from
`/live` clears `tpRetraceArmedAt`: the new line has to be passed again.
Like every plan level it is compared with the mark (the latest closed
candle's close), so a wick past the line does not arm it or close the
position.

TC: `BOTH:PLAN_TP_RETRACE`

**Retrace line from a percent.** An entry decision's plan may carry
`tpRetracePct` instead of `tpRetracePrice`: a percent of price, above 0 and
below 100 (0 or absent means no automatic line). The shared entry commit
turns it into the line, measured from the position's real fill price on the
profit side:

- LONG: `tpRetracePrice = fill × (1 + tpRetracePct / 100)`
- SHORT: `tpRetracePrice = fill × (1 − tpRetracePct / 100)`

The percent itself is never stored on the position; from then on the line is
an ordinary retrace line (it waits to be passed, it can be moved or removed
from `/live`, and averaging does not move it). Example: `tpRetracePct: 2`
with a take profit 4% away — once the price has moved more than 2% in the
trade's favor, a move back to +2% closes the position. A `tpRetracePrice`
given in the same plan wins. A manual request (B.5.5, B.5.6) is refused when
the percent is out of range, or when the line would sit at or beyond the take
profit, where it could never work.

TC: `BOTH:PLAN_TP_RETRACE_PCT`

**Coin rules.** `coins` is a list of up to 8 rules that close the position on
the volatility points of a coin the engine tracks: another coin (a SOL
position that closes on BTC) or the position's own. The engine reads its own
points for that coin (`state.vPointsMap`), so the rules work the same in
backtest, sandbox and live and cost no extra market data. The first rule
that holds closes the whole position; there is no "all of them" mode.

```ts
type PlanCoinRule =
  | { s: string; k: "vmove"; up?: number; down?: number }
  | { s: string; k: "vnew"; side?: "T" | "B"; min?: number; after?: number };
```

- `s`: the coin's base symbol, for example `BTC`.
- `vmove`: the coin's **latest** volatility point has moved since it formed:
  its largest rise (`maxUpPct`) is at least `up` percent, **or** its largest
  drop (`maxDownPct`) at least `down` percent. One of the two must be given;
  either one holds the rule. When the coin prints a new point the moves start
  again from zero, so a value near the engine's move threshold is rarely
  reached.
- `vnew`: the coin printed a point with a pivot time `> after`, optionally
  only a top (`T`) or a bottom (`B`), and only at absolute level `min` or
  beyond. Every point newer than `after` is looked at, not only the latest,
  so a matching point still counts when another followed it.
- `after` is set by the engine, never by the request: the pivot time of the
  coin's latest point when the rule is saved (`1` when it has none), for the
  same reason as `vp`. A rule that is saved again unchanged keeps its marker;
  a changed rule starts from the latest point at that moment.

A manual request (entry, armed entry, plan edit) is refused when a rule names
a coin the engine does not track, or when a `vmove` rule already holds and
would close the position on the next pass. The tracked coins are the
configured list, BTC, every coin with an open position, and every coin an
open position's coin rule names: such a coin stays in the market sync until
the position closes, even after it leaves the configured list. The close
message names what held, for example "coin rule: BTC rose 2.40% from its
latest volatility point (limit 2%)"; like the next-volatility-point exit it
counts as a take profit or a stop by its result.

TC: `BOTH:PLAN_COIN_EXIT`

## B.5 Manual positions from /live

The operator can open a position by hand from `/live`. The page never writes
a position itself: it sends a request and the engine opens the position in a
serialized manual pass, through the same guard, entry plan, order path, and
commit as an automatic entry. The position therefore exists in sandbox as a
simulated fill and in live as a real exchange order; there is no per-trade
mode choice. Opening the form does nothing until the operator confirms, and
live asks for a second click.

A request carries the account, direction, margin in USDT, leverage, an
optional plan (`tp`, `sl`, `exp` — B.4.10), an optional "close on the next
volatility point" switch (stored as the plan's `vp`, set to the latest
existing point's pivot time, or `1` when the coin has none), an optional
note, and a Trading config. The form fills the config from the chosen account's
Trading settings with averaging off and every exit rule at its off value
(B.5.4), and lets the operator turn rules on and edit them.

### B.5.1 A manual position runs under its own Trading config

The request's Trading config is frozen onto the position at entry:

```ts
origin?: "manual";                      // absent on automatic positions
trading?: RuntimeAccountTradingConfig;  // absent on automatic positions
```

While `position.trading` is present, sizing, exit rules, averaging, and
Speedup classification read it and ignore the account's Trading config, so
editing the account later never changes an open manual position. Positions
without it keep reading the account's config. The operator can replace a
position's config while it is open (B.5.8). Entry-only fields
(`minEntryAbsLevel`, `maxEntryAbsLevel`, `maxOpenPositions`, `maxLeverage`,
`entryLegs`, late-entry drift) and notes are not copied; the chosen leverage
and margin are stored as `exactLeverage` and `maxEntryMargin`.

The position is marked `opened.reason = "MANUAL"` and
`opened.source = "MANUAL"`. Trade History shows a **Manual** chip and has an
**Opened by** filter (Anyone / Automatic / Manual).

The margin still passes the shared entry sizing, so the engine may commit
less than requested when the balance cannot also fund the averaging reserve;
the form shows the margin the engine would commit before the operator
confirms.

TC: `BOTH:MANUAL_POSITION_OWN_CONFIG`

### B.5.2 Guards on a manual position

A manual position counts like any other position and keeps the protective
rules:

- one open position per coin per account, and the account's
  `maxOpenPositions`;
- the coin must be in Symbols and above the configured minimum price;
- Black Swan protection blocks it;
- the daily PnL stop (`autoEntryDailyPnlLimitUSDT`) blocks it.

It is exempt from the two rules that only describe automatic signals: the
account's New entries switch, and the forming-counter-vPoint veto (B.3.9).
It does not need Automatic entry or the runner to be on.

A refusal names its reason. The same check runs as a dry run while the form
is open, so the operator sees whether the entry would be accepted, and why
not, before confirming. The plan is validated against the current price: a
take profit must be on the profit side, a stop loss on the loss side, and a
timeout in the future.

**Every refusal says why.** In production three more things can turn an entry
down after the shared guard, and each reports its own reason to the form, to
an armed entry's result and to its message, instead of a bare "The order was
not filled.":

- the environment check at the execution boundary: the account is not
  running in the engine, Black Swan protection is active on a fresh read, the
  coin is not in the configured coin list, or its price is below the minimum
  coin price. The dry run asks this check too, so the form warns before the
  click;
- an entry gate inside the execution (funding, sizing, an exchange quantity
  of 0): its reason as before;
- the order itself failing (leverage setup, order placement, fill
  resolution): "The order failed: " followed by the exchange's or the
  execution's message.

A failed order, for any decision type (entry, averaging, exit), is also
written to the dashboard's Error Logs with source `runtime.action.<type>` and
the account, coin and mode, besides the server console and the `*_FAILED`
notification. A refusal by a guard or a gate is not an error and is not
logged there.

TC: `PROD:ACTION_REFUSAL_REASON`

TC: `BOTH:MANUAL_POSITION_OWN_CONFIG`

TC: `PROD:MANUAL_POSITION_FROM_LIVE`

### B.5.3 Averaging anchor of a manual position

A manual entry has no volatility point that triggered it. Its averaging
ladder is anchored as follows:

- When the coin's latest volatility point is on the adverse side of the
  trade (a bottom for LONG, a top for SHORT), the position links to that
  point: `opened.vPoint` takes its id and level, later deeper points on that
  side are the averaging steps, and the point is marked used by the account.
- Otherwise the position starts a fresh ladder at level 0 under its own id
  (`M_<symbol>_<time>`), and no stored point is consumed.

Everything after entry — averaging steps, the target-point checks, exits —
follows the normal rules from that anchor.

TC: `BOTH:MANUAL_POSITION_OWN_CONFIG`

### B.5.4 A manual position runs on its plan alone by default

A manual position's config starts with averaging off and every exit rule at
the value that means "off". The operator turns rules on one by one by giving
them a value or switching them on; there is no master switch.

| Field | Starting value |
|---|---|
| `enableWatchLogic` | `false` — no averaging, and no averaging reserve at entry |
| `takeProfitPercent` | `0` — traditional take profit off (B.4.4) |
| `useStopLossPlus` | `false` |
| `stopLossUSDT` | `0` |
| `stopLossPercent` | `0` |
| `volatilityTargetStopLossPercent` | `0` |
| `volatilityTargetTakeProfitEnabled` | `false` |
| `exitOnVPointAbsLevel` | `0` |
| `levelBasedPctDriftStopLoss.enabled` | `false` |
| `postAverageRescueExit.enabled` | `false` |
| `postAverageStopLoss.enabled` | `false` |

The grouped rules keep the account's thresholds (or the defaults) so that
switching one on starts from usable values. Sizing and averaging parameters
keep the account's values; margin and leverage come from the form.

With everything off, the position closes only through its plan (TP price, SL
price, next volatility point, timeout — B.4.10), a manual close, or a Black
Swan emergency exit.

The form's rules section shows which rules are on. It warns when no stop loss
price is set and neither `stopLossUSDT` nor `stopLossPercent` is on: nothing
then closes the trade on a loss.

TC: `BOTH:MANUAL_POSITION_PLAN_ONLY`

### B.5.5 /live trading surface

- **Leverage limit.** On futures, the entry form shows under Leverage the
  highest leverage Binance allows for the coin at the margin typed, from the
  coin's leverage brackets (`GET /fapi/v1/leverageBracket`, signed, read with
  the chosen account's key or else any account with one, cached 6 hours per
  coin; `GET /api/system/manual/leverage`). The highest leverage `L` is the
  largest one whose position (`margin × L`) still sits in a tier allowing `L`.
  A **Use N×** button sets it. Leverage above it shows a warning that a live
  order would be rejected; nothing is blocked, in sandbox or live. When the
  limit cannot be read, the form says why in its place: no account has an API
  key, or each account's Binance refusal in words (for example the key's IP
  restriction with the server's IP, an invalid key format or secret, the
  server's clock, a rate limit, or Binance being unreachable). A failure is
  not cached, so the next form asks again.

  TC: `PROD:MANUAL_LEVERAGE_LIMIT`
- **Account leverage cap.** The hint is the lower of the coin's limit and the
  chosen account's own ceiling, and names the account when it decides ("up to
  5× on this sub-account"). An account (Settings → Management → Exchange
  Accounts) carries:
  - `subAccount`: true for a Binance sub-account, absent for a main account.
    Binance does not allow leverage above 5× on a regular user's sub-account
    (since 12 August 2025; a higher order fails with error −4421), so a
    sub-account's ceiling is 5×. PRECISION cannot read this from Binance: the
    operator sets it.
  - `leverageCap`: optional, a whole number from 1 to 125, for a ceiling that
    differs from the account kind's usual: for example 20 on a futures
    account younger than 30 days (Binance's new-account rule), or a higher
    number for an exempted sub-account. It wins over the sub-account's 5×.

  A main account without a cap is limited only by the coin's tiers. With the
  coin's tiers unreadable, the account's ceiling is still shown. Like the
  coin's limit it is information: nothing is blocked, and it is not the
  strategy's leverage (`trading.maxLeverage`, `trading.exactLeverage`).

  TC: `PROD:ACCOUNT_LEVERAGE_CAP`
- A drawn plan's panel has **Open position…**, which opens the entry form
  with the drawing's side, TP1, SL and timeout. Only TP1 becomes the
  position's take profit; further TP lines are drawing aids.
- The form's Plan section has **TP retrace line, %** (optional): the retrace
  line is created with the position, that many percent of price from the
  fill price on the profit side (B.4.10, `tpRetracePct`). Blank or 0 creates
  none; a line can still be added by hand on the open position (B.5.7).
- The Plan section has **Close on a coin**: rows of coin rules (B.4.10,
  `coins`). Each row picks a tracked coin and either "Latest point moved"
  (rise ≥ %, drop ≥ %) or "New point" (side, level ≥). A "moved" row without
  a rise or a drop blocks the Open and Arm buttons. An armed entry keeps its
  rows; they count from the moment it opens.
- The form's inputs are grouped under Entry, Account and size, and Plan; each
  explanation is behind a "?" beside its field or heading.
- The form shows, before entry: position size, fees, the result at TP, at the
  TP retrace line (with its price) and at SL, reward to risk, an approximate liquidation price, a warning when
  `stopLossUSDT` or `stopLossPercent` would close the trade before the SL
  line, the engine's dry-run answer (fill price, margin locked, averaging
  reserve, spendable before → after, averaging start level), and — once
  averaging or the exit rules are switched on — the same Live Preview as
  Settings → Trading computed from the form's config.
- After entry, each of the coin's open positions is a drawing on the chart
  (B.5.7); there is no separate list of positions.
- A chip in the page header shows the engine mode (Sandbox or LIVE).
- **Right-click menu.** A chart's toolbar holds only the coin, market and
  timeframe pickers; drawing, measuring and indicators open from a
  right-click on the chart's plot:
  - **Long here** / **Short here** draw a plan with its entry at the
    right-clicked price and bar (shown in the menu): one take profit 4% in
    the plan's favor, the stop loss 1% against it, and a timeout 24 bars
    later. More take profits can be added from the plan's panel.
  - **Measure** starts the measure tool; a chip shows while it waits for its
    two points, and Esc or the chip's close button leaves it.
  - **Add indicator…** opens the indicator picker (also from the dashboard
    chart's Indicators menu): a search box and one row per indicator with
    what it shows. VWAP, Supertrend and EMA have **Add** (as many as wanted,
    the count on the chart is shown); Volatility Points is a single layer
    with **Show** / **Hide**. The picker stays open so several can be added;
    an indicator's settings open from its row in the chart's indicator list.
- Each chart has a **Measure** tool. A first click and a second click draw
  a box between two points, labelled with the price change, its percent of
  the first price, and the bars and time between them (time snaps to bars;
  green for a rise, red for a drop).
  - From the right-click menu, the measurement is saved with the coin's
    drawings. Clicking it selects it: its two ends and the whole box can be
    dragged, and its delete button or the Delete key removes it.
  - Shift+click measures at any time without saving; the next click on the
    chart or Esc clears it.
- **The workspace is saved on the server** in `prod/layout.json` (see
  Technical → Storage): the grid (size, and each position's coin, market,
  timeframe and price-axis setting), the indicator list, and the coin's
  trade plans (Long/Short) and saved measurements. Every browser and device,
  and a synced instance, shows the same; charts of the same coin share their
  drawings. Signed out, it is kept in the browser instead. Drawings are
  visual only and never reach the engine.
- **Price axis.** A small arrow at a chart's top-right collapses or shows its
  right price axis; collapsed, the candles take the full width and the axis
  labels go with it. Each grid position remembers its own setting; until it
  is toggled, a chart narrower than 600px starts collapsed.
- **Light on the browser.** A live tick updates only the newest candle on the
  chart; the loaded history is reloaded only when candles are added in bulk
  (first load, scroll-back, a refresh). Volatility-point markers are worked
  out over the history when a candle closes; per tick only the newest
  point's move is recomputed. Scrolled-back history is released: once more
  than 3,000 candles are loaded and the chart has shown only its newest
  1,000 for a minute, all but the newest 2,000 (and the volatility points
  before them) are dropped. Scrolling back again loads them from the server's
  candle cache.
- **Volatility point cone.** With the Volatility Points layer shown, the
  coin's newest point draws a cone from its candle to the newest one:
  - two dashed diagonals (the outer bounds) that start at the point's price
    on its own candle and widen in a straight line to its price ± the move
    threshold at the newest candle (the engine's threshold, or the "Detect
    fresh" move %); they are redrawn as time moves on, so they end at ± the
    threshold now. They wrap the moves: where the price already went past a
    diagonal, the bound follows the largest move there, so the inner area
    never sticks out of the cone;
  - solid lines at its price + its largest rise and − its largest drop so
    far, the same moves as its label's ↑/↓, stepping outward as the price
    moves away;
  - a dotted line at its price.
  The area between the price and each largest move is filled stronger, the
  area between each largest move and its bound fainter. The rise side and the drop side each
  have a colour, teal and red unless changed in the Volatility Points
  settings (stored as `cu` / `cd` with the point source). The cone does not
  change the price scale. It follows the forming candle on every tick, and
  is redrawn in full only when a candle closes.
- **Latest volatility point.** After the live dot, the toolbar shows the
  newest point's label in its color (level, move, id, ↑/↓), also while the
  chart's markers are hidden.
- **Live status.** While a chart streams, a pulsing green dot shows beside
  its pickers ("Live" on hover); Connecting… and Reconnecting… keep their
  text.
- On the dashboard's open positions, a manual position carries a **Manual**
  chip beside its account; an automatic one has none.

TC: `PROD:MANUAL_POSITION_FROM_LIVE`

### B.5.6 Pending entries (armed drawings)

A drawing on `/live` is either a drawing only or an armed pending entry. The
entry form opens a position now, at the market price, or arms it: the
position then opens later, when both hold on the same check:

- the time is inside the drawn box (`from` … `to`), and
- the price is inside the trigger area around the entry price.

The trigger area is the entry price widened by two tolerances the operator
sets when arming (default 0.5% each):

- **profit side** — the side where a position opened at the entry price
  would be winning: above it for LONG, below it for SHORT;
- **adverse side** — the other one.

At least one tolerance must be above 0. TP and SL prices must lie outside the
trigger area, each on its own side, so a fill anywhere inside the area never
opens a position that is already past its own exit.

**Saved on the server.** An armed entry is stored in
`prod/pending-entries.json` with everything needed to open it: account, side,
margin, leverage, trigger, window, plan, the next-volatility-point option,
the TP retrace line percent (`tpRetracePct`, measured from the fill price when
it opens; drawn on the armed drawing from the entry price), and the
position's Trading config (B.5.4). With a percent, the line must stay short of
the take profit wherever in the trigger area the entry fills. It waits with the browser closed
and across restarts.

**Checked once a minute**, by the manual-trading loop (the same loop as the
alert rules), whether or not the trading runner is on. Each waiting entry
gets exactly one of:

| Situation | Result |
|---|---|
| Armed in another mode than the engine runs in | `cancelled` |
| The window has ended | `expired` |
| Before the window, price outside the area, or no price this minute | keeps waiting |
| Inside the window and the area | opens through the engine |

**Bound to its mode.** An entry records the mode it was armed in (sandbox or
live) and never opens in the other. The mode is checked on every minute's
check and again inside the engine's serialized pass, from the running
engine's own mode, immediately before the order.

**Opens like a manual position.** A triggered entry goes through B.5.2: the
same guard, sizing, order, and commit, as a market order at that minute's
price. It fires at most once. When it opens it is `filled`; when the engine
refuses it, it is `refused` with the reason and is not retried.

**On the chart.** A waiting entry is drawn from the server's copy: locked
(it cannot be dragged), labelled `ARMED`, with its trigger area shaded
across the box. Local drawings are labelled `DRAWING`. The close button on
an armed drawing disarms it: the entry is cancelled and its drawing is given
back for editing.

**Feedback.** A waiting entry is its `ARMED` drawing and a filled one is its
position's drawing. An entry that ended without a position in the last 24
hours — refused, expired or cancelled — is listed under the toolbar with the
reason until the operator dismisses it. Every ending, filled included, also
sends a `NOTIF_MANUAL_ALERT` notification.

Because the price is read once a minute, a move into the area and back out
between two checks is missed; a wider area makes that less likely.

TC: `PROD:PENDING_ENTRY`


### B.5.7 Open positions on the /live chart

Every open position of the charted coin is drawn on the chart, manual or
automatic. The box runs from the open to the plan's timeout, or to the
newest candle when it has none, with the entry line at the average entry
price and the plan's TP and SL when it has them. A position without a plan is drawn
as its entry line alone.

The TP and SL labels show, after the price and percent, the net USDT result
of closing the whole position there: the move from the average entry on the
quantity held, less the entry fee paid and the exit fee at the position's
own fee rate. The box's entry line and its percentages are measured from the
average entry, so they follow the position after averaging. An armed entry
(B.5.6) shows the same figures, sized as if it fills at its entry line with
the usual taker fee. A plain drawing has no size and shows none.

The label on the entry line shows the side, average entry, account, margin ×
leverage, PnL as of the engine's last monitoring pass, the time left to the
timeout, whether it closes on the next volatility point, and the coins its
coin rules watch. A label is kept
inside the visible chart while any part of its box is in view. Four buttons
follow the label:

- **Details** opens a dialog with the position (PnL, entry, average entry,
  margin, size, when it opened), its plan, and the rules it runs under:
  either its own Trading config saved at a manual entry (B.5.1), or the
  account's Trading settings. It shows whether averaging is on, the waiting
  averaging steps, the fills so far, and the exit rules switched on.
- **Move** makes the plan draggable like a drawing: the TP line, the TP
  retrace line, the SL line and the box's right edge (the timeout). The entry
  price, the start and the box as a whole do not move. A missing level can be
  added (TP and SL 1% from the current price; a TP retrace line halfway from
  the entry to the TP, or 1% past the entry on the profit side without one; a
  timeout 4 hours ahead) and an existing one removed. Save replaces the
  position's `tp`, `sl`, `tpRetracePrice` and `exp`; `vp` is kept as it is,
  and so is the retrace line's arming while the line has not moved.
- The **TP retrace line** (B.4.10) is drawn in purple, dashed while it waits
  to be passed and solid once armed, labelled with its price, percent, the
  USDT result of closing there, and its state. The details dialog shows it
  with the time it was armed.
- **Edit** opens the edit form (B.5.8): the entry form cut down to what can
  still change on an open position. Its Plan section holds the take profit,
  TP retrace line, stop loss and timeout as typed values and the
  next-volatility-point exit; below it are averaging and the exit rules, with
  the same editors as the entry form.
- **Close** asks for confirmation, then closes the whole position at market
  through the engine's forced exit.

**Changing a plan.** `POST /api/system/manual/plan` runs inside the engine's
serialized manual pass, so it never interleaves with a monitoring stage. It
is refused, with the reason, when the position is not open, when no price is
known for the coin, or when a level would close the position on the next
pass: a take profit or stop loss on the wrong side of the current price, or
a timeout that has passed. On success the plan is written to the position
and persisted; an empty plan is removed. It applies to any open position,
in sandbox and live alike, and sends no order: plan exits are checked by
the engine, not placed on the exchange. Backtests are unaffected.

TC: `PROD:MANUAL_POSITION_PLAN_EDIT`

### B.5.8 Changing the rules of an open position

The edit form on `/live` is built from the entry form's parts (B.5.5): a
read-only line for the position (account, margin × leverage, average entry,
PnL), the Plan section, the rules editor, and a card showing what the
position runs under after saving (the result at TP, at the TP retrace line
and at SL from the average entry, the exit rules switched on, the waiting
averaging steps and the reserve change). Only what changed is sent:

- **Plan.** A changed take profit, TP retrace line (here a price), stop loss,
  timeout (hours from now) or coin rule (B.4.10) is saved with
  `POST /api/system/manual/plan` (B.5.7), whole. The request's `coins` list
  replaces the position's coin rules (an empty list removes them); a request
  without it, such as a drag on the chart, leaves them as they are. For the
  levels: a cleared field removes its level, and a field left as it
  was keeps the saved value exactly, so an unmoved retrace line stays armed.
  A level that would close the position at the current price is shown as the
  reason and Save is disabled.
- **Rules.** A changed rule or next-volatility-point switch is saved with
  `POST /api/system/manual/rules`, after the plan. When the plan is refused,
  the rules are not sent.
- With nothing changed, Save is disabled, so opening the form never gives a
  position that follows the account's Trading settings its own copy.

The rules part replaces an open position's Trading config
(`position.trading`) and switches its "close on the next volatility point"
exit. `POST /api/system/manual/rules` applies it inside the engine's
serialized manual pass and persists the position. It sends no order.

- **Any open position.** A manual position's own config is replaced. A
  position that followed the account's Trading settings gets its own config
  from the edited values and stops following the account from then on; it
  is not marked manual.
- **Sizing stays.** Entry-only fields are dropped as at entry (B.5.1), and
  `exactLeverage` and `maxEntryMargin` keep the position's leverage and
  entry margin.
- **Exit rules** take effect on the next monitoring pass; nothing else is
  recalculated for them.
- **Next volatility point.** Switching it on stores the pivot time of the
  coin's latest point at that moment (`1` when it has none), so only a
  later point closes the position; when it was already on, its marker is
  kept. Switching it off removes `vp`.
- **Averaging.** When the averaging switch, the reserved levels, the
  maximum levels or the allocation change, the steps still waiting
  (`RESERVED` and `UNRESERVED`) are rebuilt; fills that already happened
  are kept and count against the configured levels. New steps continue from
  `lastHandledLevel`, one level further adverse each, and are sized from the
  margin the position holds now, the way the entry sized them from the entry
  margin. With averaging off no step waits. When those four settings are
  unchanged, the ladder is left as it is.
- **Reserve.** The account's `reserved` balance moves by the change of the
  position's `reservedRemainingMarginUsdt`, and `spendable` is recomputed. A
  change that would reserve more than the spendable balance is refused with
  the amounts, and nothing is saved.

Switching averaging on does not wait for a new point: if the coin is already
at or past the first waiting level, the normal averaging decision may add
margin on the next pass, under all its usual guards (B.1). The editor shows
the waiting steps and the reserve change before saving, from the same
calculation the engine applies. Backtests are unaffected.

TC: `PROD:MANUAL_POSITION_RULES_EDIT`

