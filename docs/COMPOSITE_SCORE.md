# Composite Score Feature Documentation

## Overview
The **Composite Score** provides an on-demand, weighted valuation of a stock based on five normalized financial and technical factors. Users can calculate the score for any ticker directly from the watchlist UI, view a detailed breakdown, and refresh the data.

---

## 1. Backend API
### Endpoint
```
GET /api/watchlist/composite-score/:symbol
```
* `:symbol` - Ticker symbol (e.g., `AAPL`).
* Optional query parameter `refresh=true` forces a fresh fetch, bypassing the server-side cache.

### Response Schema (`CompositeScoreResponse`)
```json
{
  "symbol": "AAPL",
  "companyName": "Apple Inc.",
  "price": 174.32,
  "lastUpdated": "2026-11-29T14:00:00Z",
  "gate": { "passed": true, "reasons": [] },
  "scores": {
    "fcfYield": { "raw": "5.4%", "normalized": 68, "weight": 0.25, "contribution": 17 },
    "roic": { "raw": "18.2%", "normalized": 92, "weight": 0.20, "contribution": 18 },
    "balanceSheetSafety": { "raw": "1.2x", "normalized": 80, "weight": 0.15, "contribution": 12 },
    "longTermTrend": { "raw": "+6.5% vs 200-SMA", "normalized": 75, "weight": 0.25, "contribution": 19 },
    "entryMomentum": { "raw": "RSI 41.0", "normalized": 70, "weight": 0.15, "contribution": 11 }
  },
  "compositeScore": 77,
  "weightNormalization": "original"
}
```
*If a factor is not applicable (e.g., non-US ticker, REIT), its entry is omitted and the remaining weights are re-normalized proportionally.*

### Caching (Server-Side)
* Results are cached per ticker for **15 minutes**. The cache entry stores the computation timestamp. Supplying `?refresh=true` bypasses the cache and stores a fresh result.

---

## 2. Front-End Integration
### TypeScript Types (`src/api/types.ts`)
```ts
export interface SubScore {
  raw: string;
  normalized: number; // 0-100
  weight: number; // fraction (e.g., 0.25)
  contribution: number; // rounded points
}

export interface CompositeScoreResponse {
  symbol: string;
  companyName: string;
  price: number;
  lastUpdated: string; // ISO timestamp
  gate: { passed: boolean; reasons: string[] };
  scores: Record<string, SubScore>;
  compositeScore: number; // 0-100 int
  weightNormalization: 'original' | 're-distributed';
}
```

### Helper (`src/api/client.ts`)
```ts
export async function fetchCompositeScore(symbol: string, forceRefresh = false): Promise<CompositeScoreResponse> {
  const qs = forceRefresh ? '?refresh=true' : '';
  const res = await fetch(`${API_BASE_URL}/api/watchlist/composite-score/${symbol}${qs}`);
  if (!res.ok) throw new Error('Failed to fetch composite score');
  return (await res.json()) as CompositeScoreResponse;
}
```

### Session Cache (`src/services/compositeScoreCache.ts`)
The module exports `getCachedCompositeScore(symbol)` and `storeCompositeScore(symbol, data)`. It lives only in the client session; reopening the modal for the same ticker within the same app session returns the cached object instantly.

---

## 3. UI Components
### `CompositeScoreButton` (`src/components/CompositeScoreButton.tsx`)
* Props: `symbol: string`, `size?: 'sm' | 'md' | 'lg'`.
* Renders a compact calculator-icon button with a tooltip **"Calculate Composite Score"**.
* Calls `e.stopPropagation()` to avoid triggering the surrounding watchlist row selection.

### `CompositeScoreModal` (`src/components/CompositeScoreModal.tsx`)
Displays:
* Header - company name, ticker, price, last-updated timestamp, badge with overall score (green >= 70, amber 40-69, red < 40) and gate status.
* Table of each factor: name, weight, raw value, progress bar for the normalized sub-score, and weighted point contribution.
* **Indicator Guide (Help Section)** - a collapsible "What do these indicators mean?" panel that explains every factor and the disqualification gate in plain language (see section 3.1 below).
* Footer - **Refresh** button (bypasses cache) and **Close**.
* Handles missing data (`N/A`) by hiding the row and re-normalizing remaining weights.

### 3.1 Indicator Guide (In-Dialog Help)

When the user taps **"What do these indicators mean?"** inside the score dialog, a help panel expands with the following breakdown:

| # | Indicator | Weight | What it measures | Scoring scale |
|---|-----------|--------|------------------|---------------|
| 1 | **FCF Yield** | 25% | TTM Free Cash Flow / Market Cap. Computed from SEC EDGAR `companyfacts` (Latest Annual + Current YTD - Prior Year Same-Period YTD). Post-filing stock-split adjustments are applied to diluted share counts. | 0% -> 0 pts, 8%+ -> 100 pts (linear) |
| 2 | **ROIC** | 20% | Return on Invested Capital - how efficiently the company turns equity + debt - cash into operating profit. Higher ROIC signals a durable competitive moat. | 5% -> 0 pts, 25%+ -> 100 pts (linear) |
| 3 | **Balance Sheet Safety** | 15% | Net Debt / TTM FCF - years of FCF needed to repay all net debt. Net-cash companies score 100. N/A for REITs/financials; weight is redistributed. | 5x+ -> 0 pts, 0x (net cash) -> 100 pts (linear) |
| 4 | **Long-Term Trend** | 25% | % distance of the current Close vs. the 200-Day SMA. A stock well above its 200-SMA is in a healthy uptrend. Pure technical signal. | -15% -> 0 pts, +10% -> 100 pts (linear) |
| 5 | **Entry Momentum** | 15% | 14-Day RSI pullback curve. Peaks in the RSI 35-45 "sweet spot" (pullback within an uptrend), tapers at extremes (deeply oversold or overbought). | RSI 35-45 -> 100 pts (peak), >70 -> 20 pts, <25 -> 40 pts (curved) |

**Disqualification Gate** - two hard checks run before scoring:
* **TTM FCF > 0** - the company must generate positive free cash flow.
* **Interest Coverage > 3x** - operating income must cover interest expense by at least 3x.

If either fails, the stock is flagged **"Gate Failed"** with a red badge; individual scores are still shown for reference.

**Score colour bands:**
* Green **70-100** - Strong buy candidate with good fundamentals and favourable technicals.
* Amber **40-69** - Mixed signals; review individual factors before acting.
* Red **0-39** - Weak overall profile; significant headwinds in multiple areas.

### Hook (`src/hooks/useCompositeScoreDialog.ts`)
Provides `open(symbol)` and `close()` helpers, maintains loading state, and reads/writes the session cache.

### Integration Points
* **`FavoriteCard.tsx`** - adds `<CompositeScoreButton symbol={ticker} />` next to the favorite-list actions.
* **`FavoritesBloombergGrid.tsx`** - renders the button in each Bloomberg-grid row.
* **`WatchlistScreen.tsx`** - includes `<CompositeScoreModal />` whose visibility is driven by the hook.

---

## 4. Edge Cases & Error Handling
* **Missing XBRL tags / non-US tickers** - the backend returns `N/A` for the affected factors; the frontend hides those rows and redistributes the weights.
* **Disqualification Gate** - if `TTM FCF <= 0` or `Interest Coverage <= 3x`, `gate.passed` is `false` and a red **Gate Failed** badge appears alongside the score.
* **Network / server errors** - the button shows a spinner while loading; on failure a toast **"Unable to calculate score"** appears.

---

## 5. Testing Coverage
* **Unit tests** (`backend/test/compositeScoreService.test.js`) verify:
  * Correct normalization and weighting.
  * Gate logic.
  * Cache TTL and refresh handling.
* **Playwright e2e tests** (`mobile/tests/browser/compositeScore.spec.js`) cover:
  * Button rendering in watchlist rows.
  * Modal opening, score display, and refresh flow.
  * Accessibility attributes (tooltip, `aria-label`).

---

## 6. References
* Backend implementation - `backend/src/services/compositeScoreService.ts`
* Front-end components - `mobile/src/components/CompositeScoreButton.tsx`, `CompositeScoreModal.tsx`
* Hook - `mobile/src/hooks/useCompositeScoreDialog.ts`
* Cache - `mobile/src/services/compositeScoreCache.ts`
* API types - `mobile/src/api/types.ts`

---

*For a quick start, import `fetchCompositeScore` and call `useCompositeScoreDialog().open('AAPL')` from any component.*
