# 🎯 Price & RSI Triggers, Grid View & Safari Kiosk — Implementation Documentation

Technical documentation for the Price & RSI Trigger system (GitHub-backed, 10-minute backend scheduler, Discord alerts, 20-second in-app popup), the `Grid` view rename, and the Safari-compatible bottom Kiosk exit button.

---

## 1. Overview of Changes

1. **Rename `Bloomberg` → `Grid`**:
   - Updated UI labels (`Bloomberg` / `Blmg` → `Grid`) and accessibility labels in [WatchlistScreen.tsx](file:///Users/cristianbatusel/IdeaProjects/snotih/mobile/src/screens/WatchlistScreen.tsx) and [FavoritesBloombergGrid.tsx](file:///Users/cristianbatusel/IdeaProjects/snotih/mobile/src/components/FavoritesBloombergGrid.tsx).
   - Updated corresponding browser test selectors in [compatibility.spec.js](file:///Users/cristianbatusel/IdeaProjects/snotih/mobile/tests/browser/compatibility.spec.js).
2. **Safari-Visible Bottom Kiosk Button**:
   - Moved `floatingExitKiosk` in [App.tsx](file:///Users/cristianbatusel/IdeaProjects/snotih/mobile/App.tsx) and `floatingKioskExitBtn` in [WatchlistScreen.tsx](file:///Users/cristianbatusel/IdeaProjects/snotih/mobile/src/screens/WatchlistScreen.tsx) to `bottom: 20, right: 16`.
   - On web (`Platform.OS === 'web'`), applied `position: 'fixed'` and `zIndex: 100001` (above `#root`'s `z-index: 99999` in [fullscreen.ts](file:///Users/cristianbatusel/IdeaProjects/snotih/mobile/src/services/fullscreen.ts)) so the exit button stays pinned and visible on Safari regardless of scrolling or iOS kiosk simulation.
3. **Price & RSI Triggers (GitHub-Backed)**:
   - New dedicated screen [TriggersScreen.tsx](file:///Users/cristianbatusel/IdeaProjects/snotih/mobile/src/screens/TriggersScreen.tsx) (tab `🎯 Triggere` in [App.tsx](file:///Users/cristianbatusel/IdeaProjects/snotih/mobile/App.tsx)) for symbol lookup, creating absolute or percentage triggers for Price or 14-day RSI, and managing previously saved triggers.
   - `sendToDiscord` option is enabled (`true`) by default on new triggers and can be toggled per trigger at any time.
4. **10-Minute Backend Alert Scheduler**:
   - [triggerCheckService.ts](file:///Users/cristianbatusel/IdeaProjects/snotih/backend/src/services/triggerCheckService.ts) evaluates all enabled triggers on the interval configured in [triggersConfig.ts](file:///Users/cristianbatusel/IdeaProjects/snotih/backend/src/config/triggersConfig.ts) (`checkIntervalMs`, default `10 * 60 * 1000`), sends Discord alerts to the dedicated triggers channel (`discordWebhookUrl`), and records fired notifications.
5. **20-Second Disappearing In-App Popup**:
   - [TriggerNotificationPopup.tsx](file:///Users/cristianbatusel/IdeaProjects/snotih/mobile/src/components/TriggerNotificationPopup.tsx) displays fired trigger notifications across all tabs in [App.tsx](file:///Users/cristianbatusel/IdeaProjects/snotih/mobile/App.tsx) and automatically dismisses each popup after 20 seconds (`POPUP_DURATION_MS = 20_000`).
6. **RSI Alerts Screen Migration**:
   - Transformed [TradingScreen.tsx](file:///Users/cristianbatusel/IdeaProjects/snotih/mobile/src/screens/TradingScreen.tsx) to manage RSI triggers through the unified GitHub-backed trigger API and surface fired notifications in the 20s popup.

---

## 2. Data Model & GitHub Persistence

Types are defined in [types.ts](file:///Users/cristianbatusel/IdeaProjects/snotih/backend/src/types.ts) and mirrored in [types.ts](file:///Users/cristianbatusel/IdeaProjects/snotih/mobile/src/api/types.ts):

- `TriggerMetric`: `'price' | 'rsi'`
- `TriggerValueMode`: `'absolute' | 'percentage'`
- `TriggerCondition`: `'above' | 'below'`
- `TriggerRule`:
  - `id`, `symbol`, `name`, `currency`, `exchange`
  - `metric`, `valueMode`, `condition`
  - `targetValue`: absolute threshold or percentage magnitude (e.g. `5` for `±5%`)
  - `referenceValue`: baseline price or RSI captured when creating a percentage trigger
  - `effectiveTarget`: computed threshold (`targetValue` for absolute; `referenceValue * (1 ± targetValue / 100)` for percentage)
  - `sendToDiscord`: boolean (default `true`)
  - `enabled`: boolean (default `true`)
  - `lastCheckedAt`, `lastValue`, `triggeredAt`, `lastTriggeredValue`
  - `marketStatus`: transient `ExchangeScheduleInfo` computed at API response / evaluation time (stripped before persisting to `triggers.json`)

### Storage & Sync ([githubTriggersService.ts](file:///Users/cristianbatusel/IdeaProjects/snotih/backend/src/services/githubTriggersService.ts))
- **Primary Store**: GitHub repository `cristibp/favorites`, file `triggers.json`, branch `main` via `@octokit/rest` (authenticated with `GITHUB_TRIGGERS_TOKEN` or `GITHUB_FAVORITES_TOKEN`).
- **Conflict Handling**: Retries once on `409 Conflict` with a fresh SHA, and caches reads in memory for 60 seconds (`CACHE_TTL_MS = 60_000`).
- **Local Fallback & Seeding**:
  - Mirrors writes to `backend/data/triggers.json` and falls back to the local file when no GitHub token is configured or if GitHub is temporarily unreachable.
  - On first initialization (`404` on GitHub or missing local file), seeds default `RSI <= 40` triggers (`sendToDiscord: true`) from `getRsiSymbolsConfig()`.

---

## 3. Evaluation, Scheduler & Notifications

Implemented in [triggerCheckService.ts](file:///Users/cristianbatusel/IdeaProjects/snotih/backend/src/services/triggerCheckService.ts):

1. **Scheduler**: `startTriggersScheduler()` is started inside `app.listen(...)` in [index.ts](file:///Users/cristianbatusel/IdeaProjects/snotih/backend/src/index.ts) and runs `checkAllTriggers()` every 10 minutes.
2. **Exchange-Schedule Availability Gating ([exchangeScheduleService.ts](file:///Users/cristianbatusel/IdeaProjects/snotih/backend/src/services/exchangeScheduleService.ts))**:
   - Before fetching quotes, `checkAllTriggers()` calls `getExchangeScheduleStatus()` for each enabled trigger. Triggers whose exchange is currently closed (outside trading hours, lunch break, weekend, or cached holiday) are skipped (`skippedClosedCount`) without making quote API calls.
   - **Resolution Rules (`resolveSymbolExchange`)**: Resolves by crypto pair (`-USD`, `-EUR`, etc. → 24/7), Forex (`=X` → 24/5), Futures (`=F`, `.NYB` → Globex), known index overrides (`^GDAXI`, `^VIX`, `^NDX`, etc.), exchange suffixes (`.DE`, `.XD`, `.AS`, `.PA`, `.MI`, `.L`, `.SG`, `.SW`, `.T`, `.HK`, `.TO`, etc.), exchange/timezone hints, and defaults plain tickers (e.g. `AAPL`, `BRK-B`) to US (`NYSE / NASDAQ`, `09:30–16:00 America/New_York`).
   - **Schedule & Holiday Caching**:
     - `dtfCache`: caches `Intl.DateTimeFormat` instances per IANA timezone (DST-aware).
     - `scheduleStatusCache`: caches computed `ExchangeScheduleInfo` per `exchangeCode|minuteBucket` (bounded to 500 entries) so multiple triggers on the same exchange reuse one calculation within the same minute without recomputing timezone parts.
     - `exchangeTradingPeriodCache`: caches live Yahoo Finance `currentTradingPeriod.regular` windows per `exchangeCode|YYYY-MM-DD` (bounded to 200 entries), recorded only while the static session is open (`recordExchangeTradingPeriod`). On market holidays or early closes, subsequent 10-minute checks for any symbol on that exchange skip quote fetching for the rest of that local trading day, and reset automatically on the next calendar day.
3. **Quote & RSI Fetch**: Collects unique symbols across open-exchange triggers and fetches live `price` and `rsi14` via `getQuotesForSymbols(uniqueSymbols, true)`, then re-verifies `getExchangeScheduleStatus()` against live `regularMarketPeriod`.
3. **Rule Evaluation (`evaluateTriggerRule`)**:
   - `above`: `currentValue >= effectiveTarget`
   - `below`: `currentValue <= effectiveTarget`
4. **On Trigger Fire**:
   - Marks `triggeredAt`, `lastTriggeredValue`, and sets `enabled: false` (one-shot behavior to avoid repeated alerts every 10 minutes; users can re-arm in one click from the UI).
   - Persists the updated state to GitHub (`saveAllTriggers`) only when at least one trigger fires, avoiding unnecessary empty commits every 10 minutes.
   - Appends a `TriggerNotification` to an in-memory ring buffer (`MAX_NOTIFICATIONS = 100`).
   - Sends a formatted Discord message via `sendTriggerDiscordAlerts()` for all fired triggers with `sendToDiscord: true`.

---

## 4. Backend API Endpoints

Defined in [index.ts](file:///Users/cristianbatusel/IdeaProjects/snotih/backend/src/index.ts):

| Method & Path | Purpose |
|---|---|
| `GET /api/triggers` | List all triggers (supports `?refresh=true`) |
| `POST /api/triggers` | Create a trigger; auto-resolves symbol metadata and `referenceValue` for percentage mode; `sendToDiscord` defaults to `true` |
| `PUT /api/triggers/:id` | Update a trigger (toggle `enabled`, `sendToDiscord`, edit target, or `resetTriggered: true` to re-arm) |
| `DELETE /api/triggers/:id` | Delete a trigger from GitHub/local store |
| `POST /api/triggers/check` | Immediately evaluate all enabled triggers and return `TriggerCheckSummary` |
| `GET /api/triggers/notifications` | Return recently fired `TriggerNotification[]` (supports `?since=<ISO>`) |
| `GET /api/cron/triggers` | Cron-protected (`CRON_SECRET`) trigger evaluation endpoint |

---

## 5. Frontend Architecture

- **API Client ([client.ts](file:///Users/cristianbatusel/IdeaProjects/snotih/mobile/src/api/client.ts))**: `fetchTriggers`, `createTriggerRule`, `updateTriggerRule`, `deleteTriggerRule`, `checkTriggersNow`, `fetchTriggerNotifications`.
- **Triggers Page ([TriggersScreen.tsx](file:///Users/cristianbatusel/IdeaProjects/snotih/mobile/src/screens/TriggersScreen.tsx))**:
  - Debounced symbol search (`/api/watchlist/search`) + direct symbol entry with live price & RSI 14 preview.
  - Selectors for Metric (`Preț` / `RSI 14`), Value Mode (`Absolut` / `Procent %`), Condition (`≤ Sub` / `≥ Peste`), Target Value, live effective-target preview for percentage triggers, optional note, and `Trimite și pe Discord` toggle (default `true`).
  - Filterable list (`Toate`, `Active`, `Declanșate`, `Oprite`) with one-click Discord toggle, Pause/Activate/Re-arm, Delete, and `⚡ Verifică acum`.
- **In-App 20s Popup ([TriggerNotificationPopup.tsx](file:///Users/cristianbatusel/IdeaProjects/snotih/mobile/src/components/TriggerNotificationPopup.tsx) & [App.tsx](file:///Users/cristianbatusel/IdeaProjects/snotih/mobile/App.tsx))**:
  - Polls `/api/triggers/notifications?since=...` every 30 seconds while authenticated and also displays notifications immediately after manual checks.
  - Deduplicates by notification ID, displays up to 3 stacked cards with a live 20-second countdown, dismiss button (`✕`), and tap-to-navigate to the `🎯 Triggere` tab.
- **RSI Alerts Screen ([TradingScreen.tsx](file:///Users/cristianbatusel/IdeaProjects/snotih/mobile/src/screens/TradingScreen.tsx))**:
  - Displays live VIX & RSI status, lists RSI triggers from `/api/triggers`, allows adding/toggling/re-arming/deleting RSI triggers with Discord enabled by default, and triggers `checkTriggersNow()` alongside `triggerAlertsCheck()`.

---

## 6. Environment Variables

- `GITHUB_TRIGGERS_TOKEN` (optional; falls back to `GITHUB_FAVORITES_TOKEN`): GitHub PAT with repo write access.
- `GITHUB_TRIGGERS_OWNER` (default `cristibp`), `GITHUB_TRIGGERS_REPO` (default `favorites`), `GITHUB_TRIGGERS_PATH` (default `triggers.json`), `GITHUB_TRIGGERS_BRANCH` (default `main`).
- `TRIGGERS_CHECK_INTERVAL_MS`: Scheduler interval in milliseconds for Price & RSI trigger checks (default `600000` / 10 minutes, configured in [triggersConfig.ts](file:///Users/cristianbatusel/IdeaProjects/snotih/backend/src/config/triggersConfig.ts)).
- `TRIGGERS_DISCORD_WEBHOOK_URL` / `DISCORD_TRIGGERS_WEBHOOK_URL`: Optional override for the dedicated Price & RSI trigger alerts Discord webhook URL (defaults to the dedicated channel in [triggersConfig.ts](file:///Users/cristianbatusel/IdeaProjects/snotih/backend/src/config/triggersConfig.ts)).
- `CRON_SECRET`: Optional secret for `GET /api/cron/triggers`.

---

## 7. Verification

- **Backend unit tests** ([triggersService.test.js](file:///Users/cristianbatusel/IdeaProjects/snotih/backend/test/triggersService.test.js) and full suite): `cd backend && npm test` (75/75 passing).
- **Mobile TypeScript check**: `cd mobile && npm run typecheck`.
- **Mobile compatibility tests**: `cd mobile && npm run test:compat` (16/16 passing).
- **Mobile web build & ES5 check**: `cd mobile && npm run build:web`.
