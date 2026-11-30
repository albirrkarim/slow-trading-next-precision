- Entry: Sent when PRECISION successfully opens an entry position.

Sandbox entry must also send this notification, with the notification subject prefixed by `[SANDBOX]`.

TC: `PROD:NOTIF_ENTRY`

- Entry Failed: Sent only when real execution fails — an exchange rejection,
  order placement, leverage setup, or fill error. A decision refused by an
  entry gate (funding plan, late-entry drift, minimum price, zero resolved
  margin, or a zero-sized exchange quantity) is a skip, not a failure: it
  sends no notification and writes no error log. The adapter stamps the gate
  reason on `decision.blockReason` so the strategy can persist it into
  `state.strategy` — e.g. a pending re-entry role shows the real reason on
  its empty slot instead of a generic retry message.

TC: `PROD:NOTIF_ENTRY_FAILED`
TC: `BOTH:ENTRY_GATE_SKIP_NO_NOTIF`

- Exit: Sent when PRECISION successfully closes a position.

Sandbox exit must also send this notification, with the notification subject prefixed by `[SANDBOX]`.

TC: `PROD:NOTIF_EXIT`

- Exit Failed: Sent when PRECISION tries to close a position but the exit execution fails.

TC: `PROD:NOTIF_EXIT_FAILED`

- Average / Add Position: Sent when PRECISION successfully averages or adds to an existing position via watch logic.

Sandbox averaging must also send this notification, with the notification subject prefixed by `[SANDBOX]`.

TC: `PROD:NOTIF_AVG`

- Average / Add Position Failed: Sent when PRECISION tries to average or add to an existing position but fails.

TC: `PROD:NOTIF_AVG_FAILED`

- High Volatility: This is the single volatility-level notification. Each
  delivery channel owns its threshold at
  `notification.<channel>.types[].params.level` on the
  `NOTIF_HIGH_VOLATILITY` item. It is sent to that channel when a symbol reaches
  `abs(level) >= params.level`. The threshold defaults to `3`. Its transition
  state is tracked independently per channel and resets after the symbol drops
  below that channel's configured absolute level.

TC: `PROD:NOTIF_HIGH_VOLATILITY`

- Stale Position: Each delivery channel owns its delay at
  `notification.<channel>.types[].params.hour` on the
  `NOTIF_STALE_POSITION` item, defaulting to `1`. It is sent once to that
  channel when an open position remains open for strictly more than the
  configured number of hours after reaching its first post-entry target
  vPoint. For LONG, the anchor is the first `TOP` after entry. For SHORT, the
  anchor is the first `BOTTOM` after entry. Later vPoints do not replace this
  anchor. Only positions still open after the current cycle's exit processing
  are eligible. Production and sandbox use the same trigger; sandbox
  notification subjects are prefixed with `[SANDBOX]`.

Notification type settings use a rich route-local shape:

```json
{
  "notification": {
    "telegram": {
      "enabled": true,
      "types": [
        {
          "id": "NOTIF_HIGH_VOLATILITY",
          "params": { "level": 4 }
        },
        {
          "id": "NOTIF_STALE_POSITION",
          "params": { "hour": 1 }
        },
        {
          "id": "NOTIF_LONG_OPEN_POSITION",
          "params": { "hour": 24 }
        }
      ]
    }
  }
}
```

Telegram and Email may use different parameters. Runtime normalization only
accepts the rich type shape; there is no migration endpoint.

TC: `PROD:NOTIF_STALE_POSITION`

- Long Open Position: Each delivery channel owns its duration threshold at
  `notification.<channel>.types[].params.hour` on the
  `NOTIF_LONG_OPEN_POSITION` item, defaulting to `24`. It is sent once to that
  channel when a position remains open for strictly more than the configured
  hours after its persisted `entryTime`. Only positions still open after the
  current cycle's exit processing are eligible. It does not depend on target
  vPoints. Production and sandbox use the same trigger; sandbox notification
  subjects are prefixed with `[SANDBOX]`.

TC: `PROD:NOTIF_LONG_OPEN_POSITION`

- Management Action: Sent when the configured Coin Management Symbols list is
  changed. Each channel configures the action filters independently on the
  `NOTIF_MANAGEMENT_ACTION` item:

  ```json
  {
    "id": "NOTIF_MANAGEMENT_ACTION",
    "params": { "add": true, "remove": true }
  }
  ```

  `params.add` controls notifications for symbols added to the config and
  `params.remove` controls notifications for removed symbols. Missing params on
  this enabled type normalize to `true` for backward compatibility.

  Every delivery includes the action, symbol, source, exact reason, and action
  timestamp. Current sources include dashboard/API edits and live-cycle Coin
  Management auto-removal. Automatic-removal reasons identify whether the
  absolute-vPoint threshold, minimum-price threshold, minimum-market-cap
  threshold, stored-vPoint percent threshold, or a combination caused removal.
  Notification failure is logged and does not roll back the completed config
  mutation.

TC: `PROD:NOTIF_MANAGEMENT_ACTION`

- Daily Trade Performance: Sent on the first successful PRECISION cycle after a UTC
  day closes. It reports the immediately previous completed UTC day once per
  enabled channel and mode, including days with zero closed trades. Each mode's
  report aggregates trade history, balance snapshots, and starting balances
  across all enabled accounts running in that mode. Disabled accounts are not
  included. The report
  uses the same day-card metrics as Daily PnL Calendar: Trade PnL USD, summed
  Trade PnL %, trade count, wins, losses, win rate, Balance PnL USD, Balance PnL
  %, start balance, and end balance. Closed trades are assigned by `closed.t`;
  the persisted daily balance snapshot is the ending balance and the latest
  earlier snapshot (or the mode starting balance) is the starting balance.
  Missing balance data is displayed as `-`. Sandbox subjects are prefixed with
  `[SANDBOX]`. The compact subject format is
  `[SANDBOX][DAILY] 10 Aug UTC | net USD | winning USD losing USD | WR N% (NW / NL)`.

TC: `PROD:NOTIF_DAILY_PERFORMANCE`

- Daily PnL Entry Stop: Sent when the current UTC-day navbar `USD` PnL first
  reaches or falls below `runtime.autoEntryDailyPnlLimitUSDT`. It uses net
  closed-trade PnL, not accumulated losses, and is enabled by default for each
  notification route. Delivery is transition-based per channel and mode: it
  sends once while breached, resets after PnL recovers above the threshold, and
  may send again on a later breach. A new UTC day starts a new transition.
  Sandbox subjects are prefixed with `[SANDBOX]`.

TC: `PROD:NOTIF_DAILY_PNL_LIMIT`

- Error: Sent for operational PRECISION errors outside normal entry and exit flows.

TC: `PROD:NOTIF_ERROR`

- Instance IP Changed: On server process startup, PRECISION checks its public IP once
  through `https://api.ipify.org`. If it differs from the last successfully
  stored IP, PRECISION sends this notification through the configured channels. The
  first successful check establishes the baseline and does not notify. Trading
  cycles do not perform this check.

TC: `PROD:NOTIF_IP_CHANGED`

- Binance Cooldown: Sent once when the shared Binance REST request coordinator
  activates a cooldown. The notification reports the remaining cooldown in
  minutes and the reopen time formatted in Jakarta time (`WIB`). A repeated
  caller observing the same cooldown does not send another notification.

TC: `PROD:NOTIF_BINANCE_COOLDOWN`

Email notification subjects are prefixed with `[process.env.APP_NAME]` when
`APP_NAME` is set, so multi-instance deployments can identify which server sent
the message. The notification settings UI also provides one-off Telegram and
Email test buttons.

Every notification-type row provides an example-preview icon. It opens a
read-only dialog containing a representative title and message for that type
and channel. Parameterized examples use that channel's current level or hour
setting. Opening or closing a preview must not send a notification or modify
the notification configuration.

TC: `PROD:NOTIF_EXAMPLE_PREVIEW`

TC: `PROD:NOTIF_APP_NAME_PREFIX`

- Email CRM delivery

PRECISION sends email exclusively through the dedicated n8n CRM email webhook. It
does not open direct SMTP connections. The webhook receives the same
`APP_NAME`-prefixed subject, body, and recipient payload. If CRM delivery fails,
notification failure remains non-fatal to the trading cycle.

TC: `PROD:NOTIF_EMAIL_CRM_PROXY`

- Delivery retry

Email and Telegram delivery make one initial request and retry a failed request
up to three times. Each retry waits five seconds. After the fourth failed
attempt, delivery remains non-fatal and the failure is appended to the
persistent PRECISION `errors.json` log with the channel, attempt count, retry delay,
and notification subject. A failed delivery is not stored as a successful
notification dedupe record. Non-transient configuration errors, such as missing
Telegram credentials, skip retries and are logged immediately.

TC: `PROD:NOTIFICATION_DELIVERY_RETRY`

## Manual alerts

The operator writes alert rules on `/live` (the **Alerts** panel). A rule
watches one coin and sends a `NOTIF_MANUAL_ALERT` notification when its
conditions turn true. Rules only notify: they never open, change, or close a
position.

**Own indicators.** Rules read the operator's own indicator list (VWAP,
Supertrend, EMA instances, each on a fixed timeframe), saved with the rules.
It is separate from `management.indicators`: nothing in it reaches automatic
trading, entry-feature snapshots, or backtests. It uses the same indicator
definitions and the same fold as the feature feed, so a value means the same
as on the chart.

**Rule.** A rule has a coin, an on/off switch, `all`/`any`, a list of
conditions, an optional suggested plan, and a cooldown in minutes.
Conditions:

- a Supertrend instance points up or down;
- the price is above or below an indicator level (an EMA, a Supertrend line,
  or a VWAP optionally ± a number of σ);
- the coin's latest stored volatility point has reached an absolute level,
  optionally on one side;
- **new volatility point:** a new volatility point of the coin formed,
  optionally only a top or a bottom, and only at an absolute level or beyond;
- the price's largest rise, or largest drop, away from the coin's latest
  volatility point since it formed is at least, or at most, a percent of
  the point's price.
- **candle size:** the latest closed candle on a chosen timeframe (1m, 5m,
  15m, 1h, 4h) moved at least a percent from its open to its close (the
  body; wicks are ignored), up, down, or either way;
- **volume spike:** the latest closed candle on a chosen timeframe traded at
  least a number of times the average volume of the 20 candles before it.

**Candle checks.** A candle is judged once it has closed, so a 5m candle
notifies within about a minute of closing. The runner reads 1m and 5m candles
from the shared stream and 15m, 1h and 4h from the exchange's REST API, each
timeframe only once its next candle should have closed (the latest closed
candle is kept in memory per coin and timeframe, not stored). A candle check
holds for as long as that candle is the latest closed one, so one big candle
notifies once; the next big candle notifies again after a candle that did not
hold, and the rule's cooldown still applies. Without a closed candle, or for
volume without 20 candles before it, the check has no reading and counts as
not met.

TC: `PROD:MANUAL_ALERT_CANDLE`

**New volatility point.** The check holds on the one check that first sees
a new point, so it notifies once per point, within about a minute of the
point being confirmed (after the retrace, not at the exact extreme). The
runner remembers the latest point it saw per coin (`vn` in
`alerts-state.json`: its id, pivot time and source). A point is new when its
id differs from the remembered one and its pivot time is later. The first
point seen for a coin only sets that memory, so a point that already existed
when the rule was added does not notify; the same holds after the volatility
point source or its thresholds change, and when the list is rewound to an
earlier point. A point that formed while the server was down notifies on the
first check after it is back. A failed read keeps the memory. The message
names the point: side, level, price and pivot time (UTC). The rule's
cooldown still applies, so two points closer together than the cooldown send
one message.

TC: `PROD:MANUAL_ALERT_NEW_VPOINT`

**Move since the volatility point.** These are the `↑` and `↓` numbers the
chart shows on a coin's newest point. The alert runner counts them itself:
the closes of the 5m candles after the point's own candle, plus the price at
each check. They are running maxima — they only grow — and restart from 0
when a new point forms. Because the price at each check counts, they can be
slightly larger than the chart's, which counts its own candles' closes. The
check has no reading, and counts as not met, while the coin has no
volatility point. Combine it with the level check in an `all` rule to name
the side or level of the point.

**Volatility point source.** The volatility-point conditions read the
engine's stored points by default: only coins in Symbols, with the engine's
thresholds. The operator can switch it to **Detect fresh** with their own
move and retrace percentages (the same choice as the chart's Volatility
Points source). The alert runner then runs the engine's detector itself on
5m closed candles for the coins whose rules check volatility points, for any
coin, starting 30 days back and resuming from a saved state on each check.
Changing the thresholds restarts the detector.

**Import from chart.** The Alerts panel can copy the chart's visible
indicators into the alert list with their settings, plus the chart's
Volatility Points source while its markers are shown. An indicator that
follows the chart's candles is fixed to the chart's timeframe at import; one
on a timeframe alerts cannot use, a VWAP with an anchor other than session,
week or month, and instances already in the list are skipped with the reason
shown. VWAP band lines are not copied: a rule chooses its own band.

A condition whose indicator has no reading yet counts as not met, and a rule
without conditions never fires, so a rule never fires on missing data.

**Alerts dialog.** The Alerts button in the `/live` top bar (with the number
of rules that are on) opens one dialog for every coin, with
the rules on the left and, on the right, what every rule shares: the alert
indicator list and the volatility point source. On a narrower window the two
are stacked, rules first.

- It opens on the first chart's coin. A coin picker shows any coin's rules,
  charted or not; a chip per charted coin and per coin with rules switches
  to it in one click.
- "Import from chart" copies the page's indicators; one that follows the
  candles takes the timeframe of the chosen coin's chart, else the first
  chart's.
- A rule can be copied, as a duplicate on its coin or to another coin.
- Each rule shows its state (true now, not true now, not checked yet, check
  failed, no checks, off) and can be collapsed to its checks in one
  sentence. Each check shows how it came out on the latest check and what it
  reads now (a level, a percent, the latest point). Once a rule's checks are
  edited, those per-check results are hidden and the rule's status is marked
  as describing the saved version.
- Each indicator is one line with the number of rules that read it; its
  fields open on Edit.
- Explanations use the dashboard's "?" help icon; the list of check kinds
  explains each kind in place.
- Closing with unsaved edits asks to save, discard, or keep editing.

The dialog names the channels an alert is delivered to, and warns when the
Manual Alert type is off for every enabled channel: rules are still checked,
but no message is sent. `GET /api/system/alerts` returns those channels as
`channels`.

**When it notifies.** Rules are checked once a minute, a few seconds after
the minute closes, on closed candles. A rule notifies when it holds and did
not hold on the previous check, and its cooldown since the last notification
has passed. A rule that stays true does not repeat.

**Own runner.** The check runs on its own loop, started at server boot,
whether or not the trading runner is on. It shares the process-wide kline
stream and REST backfill with the trading engine, and keeps its own
indicator running states and per-rule fire state. A failed read for one coin
is reported on that coin's rules and does not re-fire them on recovery.

**Message.** The notification lists the rule, the price, each condition, the
suggested plan resolved to prices, and a link to `/live` that opens the coin
with that plan drawn and selected. A plan target can be a percent from the
alert price or an indicator level; a target that lands on the wrong side of
the price is left out. The link uses the site address the rules were last
saved from.

**Storage.** `prod/alerts.json` holds the indicator list and rules;
`prod/alerts-state.json` holds the runner's memory. Both are apart from
`config.json` and `features.json`.

The same notification type also reports how a pending entry ended (filled,
refused, expired, cancelled) — see TRADING.md B.5.6.

TC: `PROD:MANUAL_ALERT_RULES`

TC: `PROD:MANUAL_ALERT_RUNNER`
