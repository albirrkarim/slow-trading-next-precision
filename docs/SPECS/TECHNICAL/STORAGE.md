# Storage

This document defines the required PRECISION storage behavior.

## C.1 Single Storage Truth

TC : `PROD:STORAGE_SOURCE_OF_TRUTH`

Everything in the UI must be loaded from files under the instance storage
root:

`storage/persistent/instances/[PORT]/{prod,dev}`

`prod/` holds the live and sandbox runtime state; `dev/` holds backtest and
precision-checker artifacts. Account-owned data lives under
`prod/accounts/[slug]/`; genuinely shared data (catalog `config.json` +
`accounts.json`, public caches) stays at the `prod/` root. This root is the
source of truth. The data may be split into multiple files such as config,
memory, history, volatility cache, and market caches.

The latest successful public instance-IP check is stored compactly in
`prod/cache/ip.json` as `{ "ip": string, "t": number }`. The navbar reads this
snapshot, shows `t` as the last-checked time, and copies the IP to the clipboard
when its chip is activated. The file is updated only by the startup check, not
by trading cycles.

TC: `PROD:INSTANCE_IP_STORAGE`

The operator's chart workspace is one file, `prod/layout.json`, in compact
JSON with four sections:

```json
{ "v": 1,
  "grid": { "c": 2, "r": 2, "p": [{ "s": "SOL", "m": "FUTURES", "i": "5m", "ax": 1 }] },
  "ind": { "v": 1, "lb": 0, "p": {}, "w": [], "t": [], "m": [] },
  "draw": { "SOL": { "plans": [], "measures": [] } },
  "entry": { "a": "2", "vp": 1, "rp": 2, "s": { "2": { "m": 15, "l": 5 } } } }
```

- `grid`: the `/live` grid, columns `c` and rows `r` (at most 5 × 4), and
  one entry per position, row by row: coin `s`, market `m`, timeframe `i`,
  and `ax` for the price axis (1 collapsed, 0 shown, absent follows the
  chart's width). It may hold more positions than the grid shows, so a
  smaller grid keeps the hidden ones for when it grows again.
- `ind`: the indicator list every chart shares (the VWAP, Supertrend and EMA
  instances, and the Volatility Points, Trade Plan and price-axis label
  switches), in the same compact form the browser used. `hd: 1` hides every
  indicator at once (the eye on the list's top row) while each keeps its own
  on/off setting; trade plans and drawings stay shown, and no indicator
  candles are fetched while hidden.
- `draw`: the `/live` drawings, keyed by base symbol:
  `{ "plans": TradePlan[], "measures": [{ "id", "a": { "t", "price" }, "b": { "t", "price" } }] }`.
  Only a plan's stored fields are kept (`id`, `side`, `t`, `end`, `entry`,
  `sl`, `tp`); a coin without drawings is removed; at most 100 plans and 100
  measurements are kept per coin.
- `entry`: the `/live` entry form's last used choices, saved after a
  successful Open or Arm: the account `a`, `vp: 1` when "Close on the next
  volatility point" was ticked, `rp` for the TP retrace line percent when one
  was given, and per account slug the margin `m` (USDT)
  and leverage `l` (1–125) used last. The form opens on that account with
  its last size; switching to another account brings that account's last
  size, or its usual one from its Trading settings if it has none. It is
  kept on the server only (entering needs a sign-in). TC:
  `PROD:MANUAL_ENTRY_PREFERENCES`

`GET /api/system/layout` returns the file as `{ layout }`; `PUT` takes a
change to one or more sections, `{ grid?, ind?, entry?, draw?: { symbol,
plans, measures } }`, where `draw` replaces only that coin. Anything malformed is
dropped on save, and a grid or list that is not usable leaves the stored one.
The file is not mode-specific: sandbox and live show the same workspace.

Before `layout.json`, the drawings and the indicator list were in
`prod/live-drawings.json` and `prod/chart-indicators.json`. While
`layout.json` does not exist, reads use those files; the first write folds
them into `layout.json` and removes them.

In the browser one store holds the workspace for the page. Signed out, it is
kept in the browser instead. The first time a page loads signed in, a
section the server lacks takes the browser's copy (drawings are merged per
coin: the server's version of a drawing with the same id wins), and the
browser's copies are cleared once the server holds them. Edits are saved per
section shortly after the last change, and the page takes the server's
latest copy again when its window regains focus. The file is under the
instance's storage root, so the debug storage push and clone carry the whole
workspace between servers.

TC: `PROD:LAYOUT_STORAGE`

TC: `PROD:LIVE_DRAWINGS`

TC: `PROD:NAVBAR_INSTANCE_IP_COPY`

## C.2 History Independence

Closed trade history is loaded from every persisted symbol file for the
requested mode. It must not be filtered by the current strategy symbol config.
Removing a symbol from `config.symbols` hides it from future scanning and entry,
but its existing history remains visible in the navbar report, daily PnL, and
dashboard statistics.

Lean runtime loads without history must not add those historical-only symbols
back into runtime trade settings.

TC: `PROD:HISTORY_CONFIG_INDEPENDENT`

## C.3 Trade History Notes

Closed positions may contain an optional user-authored `notes` string. Editing
a note in the trade-history report persists `position.notes` directly in that
symbol's compact mode history JSON file. The save must update only the matching
position file. Leading and trailing whitespace is removed, and an empty note
removes the optional property.

TC: `PROD:TRADE_HISTORY_NOTES`

### C.3.1 Monthly Trade Sharpe

Each month in the Daily PnL Calendar shows an unannualized Trade Sharpe derived
only from closed trade history. The month is the time window and each observed
UTC calendar day is one return observation. A day's return is the sum of
fee-aware `position.pnl.netPct` values for trades closed that day; observed days
without a closed trade contribute `0%`.

The risk-free rate is `0%`. Trade Sharpe is the mean daily trade return divided
by its population standard deviation. The calendar displays `N/A` when fewer
than two daily observations exist or when their standard deviation is zero.
Balance snapshots, deposits, withdrawals, Safe Haven transfers, and other cash
flows must not affect this metric. Production history and Quick Backtest use
the same shared calculation. The calendar colors a valid Trade Sharpe below
`1` red, from `1` to below `2` orange, and `2` or above green. `N/A` remains
neutral.

TC: `BOTH:MONTHLY_TRADE_SHARPE`

### C.3.2 Multi-account Daily Balance Snapshots

Each account writes its own live and sandbox UTC-day balance snapshot under
`prod/accounts/[slug]/`. The Daily PnL Calendar aggregates snapshots,
starting balances, and closed-trade history for accounts included in
accounting (the account's Accounting switch, `accountingEnabled`). The New
entries switch (`enabled`) does not affect it: an account that stopped opening
positions keeps its past trades and balance history in the calendar. For an
account without a snapshot on an observed day, the calendar carries forward
that account's latest earlier balance; it does not include an account before
that account's first snapshot.

TC: `PROD:MULTI_ACCOUNT_DAILY_BALANCE_SNAPSHOTS`

## C.4 Live Exchange Account Storage

The catalog keeps live exchange accounts in `prod/accounts.json`, separate
from shared strategy/runtime config in `prod/config.json`. Each account has a
stable `slug`, dashboard label, exchange `type`, and credentials for that
exchange; every enabled account runs its own private calls in each cycle.
`retiredSlugs` reserves deleted account slugs forever so a removed account's
folder can never collide with a new one.

Loading accounts is read-only when `accounts.json` already exists. Explicit
account, config, and memory saves stage complete JSON in a unique temporary file
and atomically replace the destination, so concurrent readers never observe a
truncated payload.

Before a live futures entry, the system must successfully configure the
exchange leverage and isolated margin mode. A rejected exchange configuration
must abort the cycle so the production error boundary records it in
`errors.json` and sends the configured PRECISION error notification.

Sandbox futures entries use the same leverage calculation but must not call
private exchange account-configuration endpoints.

Each account's `trading.notes` is a user-authored strategy reminder stored in
`accounts.json`. It is account metadata: it must survive account normalization,
backup and restore, and Trading-editor account switches, but it must not be
projected into the effective execution configuration or affect calculations.

TC: `PROD:FUTURES_ENTRY_ACCOUNT_SETUP`

TC: `BOTH:ATOMIC_PERSISTENT_JSON`

TC: `PROD:MULTI_ACCOUNT_TRADING_NOTES`

## C.5 Backtest Storage

The Precision backtest reads its 1-minute kline dataset from
`storage/datasets/PRECISION_BACKTEST/1m/[symbol]`, and reconstructs vPoint
formation from those klines with the shared detector
(`src/lib/system/utils/vpoints.ts`). Backtest artifacts that must persist
across runs (leaderboards, precision test cases) live under the `dev/`
storage root.

## C.6 Backtest Market Selection

The backtest must use market data from the market selected by its trading
mode. Futures runs use Futures klines and Spot runs use Spot klines; source
klines are fetched from only the selected market.

TC: `BTEST:BACKTEST_MARKET_TYPE`

## C.7 Canonical Position Storage

Production, sandbox, history, and backtest storage use the same `Position`
contract defined in `src/lib/system/trading/types.ts`. There is no legacy
flat-position format and no migration endpoint — the system has not been
deployed, so storage starts canonical.

A position opened by the operator from `/live` additionally carries
`origin: "manual"` and `trading` (the Trading config frozen at entry; see
TRADING.md B.5.1). Both are absent on automatic positions, so existing
storage stays valid.

TC: `BOTH:CANONICAL_POSITION_STORAGE`

TC: `BOTH:MANUAL_POSITION_OWN_CONFIG`

## C.8 Persistent Storage Clone

The debugging storage clone copies the source server's persistent-storage
directory as raw file bytes. It validates only the transfer bundle and relative
paths, creates a timestamped backup of the destination, stages the incoming
files, and replaces the destination directory.

The clone endpoint must not load, normalize, migrate, or rebuild dashboard state
from the copied files. Schema migration is a separate explicit operation.

TC: `PROD:SYNC_ONLINE_TO_LOCAL`

## C.9 Compact Position vPoint Path

Closed production, sandbox, and backtest positions persist the ordered
intermediate volatility-point path as `position.vPoints`. Each item reuses
`PositionVPointRef` and contains only `id` and `lvl`.

The array excludes the entry point already stored in `opened.vPoint` and the
exit point stored in `closed.vPoint`. An empty array means the path was captured
successfully but no intermediate vPoint occurred. An omitted field means the
path could not be recovered.

TC: `BOTH:POSITION_VPOINT_PATH`

## C.10 Open-Position Funding Snapshot

Futures monitoring persists only the latest valid public funding snapshot as
the optional top-level `position.funding` object. It stores `exchange`, raw
decimal `rate`, exchange timestamp `t`, and optional next settlement timestamp
`nextT`. It does not duplicate the symbol or persist display-only payer,
crowded-side, formatted-percent, or human-readable time labels.

The snapshot is shared by live and sandbox monitoring and is retained when the
position moves into closed history. Legacy and spot positions may omit it.

TC: `PROD:MONITORING_POSITION_FUNDING_RATE`

## C.11 Incremental Volatility Persistence

Production volatility assignment remains sequential. After one symbol's
prediction-engine refresh succeeds, its volatility memory is merged by point
id and atomically persisted before assignment advances to the next symbol.

If a later symbol fails, every earlier successful symbol remains available on
the next cycle and is not discarded with the failed cycle. Concurrent callers
for the same exchange, market, symbol, and actionable-level configuration join
one in-progress calculation. This is part of the existing assignment loop and
does not introduce a separate bootstrap queue or storage format.

Account balances, positions, decisions, orders, and mode memory remain outside
the shared volatility calculation. Entry consumption is recorded on the shared
per-symbol volatility point as the dynamic marker
`vPoint["usedBy" + account.slug]`; these account markers are merged and
persisted by point id.

TC: `PROD:VOLATILITY_INCREMENTAL_PERSISTENCE`
