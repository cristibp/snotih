export interface ExchangeRates {
  /** Data pentru care sunt valabile cursurile, format YYYY-MM-DD */
  date: string;
  /** Curs EUR/RON preluat de la BNR */
  eurRonBnr: number;
  /** Curs EUR/USD preluat de la Frankfurter.app */
  eurUsdYahoo: number;
  /** Curs RON/EUR preluat de pe TradingView (FX_IDC:RONEUR) */
  ronEurTradingView?: number;
  /** Momentul exact (ISO) la care a fost facut fetch-ul */
  fetchedAt: string;
}

/** O intrare de istoric are aceeasi forma ca ultimul curs cunoscut. */
export type HistoryEntry = ExchangeRates;

export interface MonthlyExtreme {
  value: number;
  /** Data (YYYY-MM-DD) la care s-a inregistrat acest minim/maxim */
  date: string;
}

export interface MonthlyStat {
  /** Luna in format YYYY-MM */
  month: string;
  eurRonBnr: {
    min: MonthlyExtreme;
    max: MonthlyExtreme;
  };
  eurUsdYahoo: {
    min: MonthlyExtreme;
    max: MonthlyExtreme;
  };
}

export type RsiAlertTier = 'red' | 'orange' | 'blue' | 'none';

export interface RsiSymbolResult {
  symbol: string;
  resolvedSymbol: string;
  name?: string;
  currency?: string;
  currentPrice: number;
  rsi: number;
  tier: RsiAlertTier;
  colorHex: string;
  colorInt: number;
  triggered: boolean;
  message: string;
  lastUpdated: string;
  error?: string;
}

export interface VixAlertResult {
  symbol: string;
  name: string;
  currentPrice: number;
  previousClose: number;
  changePercent: number;
  prevHourClose?: number;
  hourlyChangePercent?: number;
  thresholdSurpassed: boolean;
  reasons: string[];
  colorHex: string;
  colorInt: number;
  message: string;
  lastUpdated: string;
  error?: string;
}

export interface RsiSymbolsConfig {
  symbols: string[];
  isOverridden: boolean;
  envDefaults: string[];
}

export interface RsiCheckResponse {
  timestamp: string;
  totalChecked: number;
  totalTriggered: number;
  results: RsiSymbolResult[];
  vix?: VixAlertResult;
  discordNotified: boolean;
  discordChannel: string;
  discordDetails?: string;
}

export type AlertCheckResponse = RsiCheckResponse;

export interface AlertsStatusResponse {
  timestamp: string;
  config: RsiSymbolsConfig;
  results: RsiSymbolResult[];
  vix?: VixAlertResult;
}

export type RsiStatusResponse = AlertsStatusResponse;

export interface IntradayPoint {
  timestamp: number;
  datetimeBucharest: string;
  dateStr: string;
  hour: number;
  minute: number;
  close: number;
}

export interface IntradayAverageResult {
  windowStart: string;
  windowEnd: string;
  avgEurRon: number;
  avgRonEur: number;
  medianEurRon?: number;
  medianRonEur?: number;
  minEurRon: number;
  maxEurRon: number;
  sampleCount: number;
  diffFromPrevBnr?: number;
  pctFromPrevBnr?: number;
  diffMedianFromPrevBnr?: number;
  pctMedianFromPrevBnr?: number;
  isAvailable: boolean;
  note?: string;
}

export interface MoneyMarketData {
  date: string;
  robor3M: number;
  robor6M?: number;
  robor1M?: number;
  roborON?: number;
  robor3MVariation?: number;
  ircc: number;
  irccPeriod?: string;
  irccDaily?: number;
  policyRate?: number;
  depositFacilityRate?: number;
  liquidityCondition: string;
  liquidityDetails?: string;
  isAvailable: boolean;
  lastUpdated?: string;
}

export interface PredictorSignal {
  pair: string;
  label: string;
  startValue: number;
  endValue: number;
  percentChange: number;
  formattedChange: string;
  direction: 'UP' | 'DOWN' | 'FLAT';
  impactOnEurRon: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  startTime?: string;
  endTime?: string;
}

export interface RonEurDynamicsSignal {
  currentRonEur: number;
  prevRonEur: number;
  percentChange: number;
  formattedChange: string;
  avg30DaysRonEur?: number;
  devFrom30DaysPercent?: number;
  median30DaysRonEur?: number;
  devFrom30DaysMedianPercent?: number;
  psychologicalThreshold: number; // 0.2000 EUR (5.0000 lei)
  distanceToThresholdPercent: number;
  defensePressure: 'HIGH' | 'MODERATE' | 'LOW';
  defenseDescription: string;
}

export interface PredictorStatItem {
  average: number;
  median: number;
  devFromAveragePercent: number;
  devFromMedianPercent: number;
  formattedDevAverage: string;
  formattedDevMedian: string;
}

export interface TrendPoint30Days {
  date: string;
  eurPln: number;
  eurHuf: number;
  eurUsd: number;
  ronEur: number;
  eurRon?: number;
  eurPlnTrendPct: number;
  eurHufTrendPct: number;
  eurUsdTrendPct: number;
  ronEurTrendPct: number;
  eurRonTrendPct?: number;
}

export interface Predictor30DaysStats {
  eurRon: PredictorStatItem;
  ronEur: PredictorStatItem;
  eurPln?: PredictorStatItem;
  eurHuf?: PredictorStatItem;
  eurUsdOvernight?: PredictorStatItem;
  history30Days?: TrendPoint30Days[];
}

export interface BnrPredictorResult {
  timestamp: string;
  targetDate: string;
  fixingTime: string;
  isEarlyMorning?: boolean;
  timeWindowDescription?: string;
  prediction: 'INCREASE' | 'DECREASE' | 'NEUTRAL';
  predictionLabel: string;
  directionIcon: string;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  confidencePercent: number;
  compositeScore: number;
  stats30Days?: Predictor30DaysStats;
  signals: {
    eurPln: PredictorSignal;
    eurHuf: PredictorSignal;
    eurUsdOvernight: PredictorSignal;
    ronEurDynamics?: RonEurDynamicsSignal;
    moneyMarket?: MoneyMarketData;
    intradayAverage?: IntradayAverageResult;
  };
  summary: string;
  reasoning: string[];
}

export type RecessionRegime = 'NORMAL' | 'FLATTENING' | 'INVERTED' | 'UNINVERSION_CRITICAL';

export type SteepeningType = 'BULL_STEEPENER' | 'BEAR_STEEPENER' | 'NEUTRAL';

export interface RawFredObservation {
  date: string;
  valueBps: number;
}

export interface YieldCurveObservation {
  date: string;
  t10y2y_bps: number;
  t10y3m_bps: number;
  sma5_10y2y: number;
  sma5_10y3m: number;
  delta_20d_10y3m: number;
  delta_60d_10y3m: number;
  is_inverted_2y: boolean;
  is_inverted_3m: boolean;
  days_since_last_inversion_2y: number | null;
  days_since_last_inversion_3m: number | null;
  steepening_type: SteepeningType;
  dgs10?: number;
  dgs2?: number;
  dgs3mo?: number;
}

export interface RecessionScoreComponents {
  score3m: number;
  score2y: number;
  scoreSteepening: number;
  weight3m: number;
  weight2y: number;
  weightSteepening: number;
}

export interface YieldCurveStatusResponse {
  score: number; // 0-100
  regime: RecessionRegime;
  regimeNumber: 0 | 1 | 2 | 3;
  regimeLabel: string;
  description: string;
  current: YieldCurveObservation;
  components: RecessionScoreComponents;
  history: YieldCurveObservation[];
  lastUpdated: string;
  cached: boolean;
  warning?: string;
}

export interface WatchlistSymbolMeta {
  symbol: string;
  name?: string;
  exchange?: string;
  category?: string;
  initialPrice?: number;
  initialChange?: number;
}

export interface MarketQuote {
  symbol: string;
  name?: string;
  exchange?: string;
  exchangeTimezoneName?: string;
  regularMarketPeriod?: {
    start: number;
    end: number;
  };
  marketStatus?: ExchangeScheduleInfo;
  /** Latest reported trailing-twelve-month P/E; null when unavailable or non-positive. */
  peRatio?: number | null;
  peRatioAsOf?: string; // YYYY-MM-DD
  /** Forward P/E estimate; null when unavailable or non-positive. */
  forwardPeRatio?: number | null;
  /** 52-week high price; null when unavailable. */
  fiftyTwoWeekHigh?: number | null;
  /** 52-week low price; null when unavailable. */
  fiftyTwoWeekLow?: number | null;
  /** 14-day Wilder's RSI from daily closes; null when unavailable. */
  rsi14?: number | null;
  price: number;
  change: number;
  changePercent: number;
  high: number;
  low: number;
  open: number;
  previousClose: number;
  currency: string;
  timestamp: number; // unix epoch ms
  source: 'finnhub' | 'yahoo' | 'itick' | 'cached';
  cachedAt?: number;
  stale?: boolean;
  error?: string;
}

export interface WatchlistQuotesResponse {
  timestamp: string;
  quotes: Record<string, MarketQuote>;
  total: number;
}

export interface CandlePoint {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface DailyVolumePoint {
  date: string; // YYYY-MM-DD in the exchange timezone
  volume: number | null;
}

export interface WatchlistVolumeSummary {
  daily: DailyVolumePoint[];
  currentDay: DailyVolumePoint;
  /** Average of the five trading sessions before currentDay; null if incomplete. */
  average5d: number | null;
}

export interface MarketEvent {
  type: 'dividend' | 'earnings';
  date: string; // YYYY-MM-DD
  /** Dividend amount per share (only for type === 'dividend') */
  amount?: number;
  /** Currency of the dividend (e.g. 'USD', 'EUR') */
  currency?: string;
  /** Label to display on the chart (e.g. "Div $0.25", "Earnings") */
  label: string;
}

export interface MarketEventsResponse {
  symbol: string;
  events: MarketEvent[];
  cachedAt?: string;
}

export interface WatchlistHistoryResponse {
  symbol: string;
  currency: string;
  range: string;
  interval: string;
  candles: CandlePoint[];
  previousClose?: number;
  volumeSummary?: WatchlistVolumeSummary | null;
  events?: MarketEvent[];
}

// ─── Global Market Signals (Futures & Forex Pre-Market) ───

export type SignalImpact = 'POSITIVE' | 'NEUTRAL' | 'NEGATIVE';

export type GlobalSignalSource = 'yahoo' | 'finnhub' | 'itick' | 'cached';

export interface GlobalMarketSignal {
  id: string;
  name: string;
  symbol: string;
  category: 'US_FUTURES' | 'JP_FUTURES' | 'JP_SPOT' | 'EU_PROXIES' | 'FOREX';
  currentPrice: number;
  previousClose: number;
  change: number;
  changePercent: number;
  impact: SignalImpact;
  impactScore: number;
  impactIcon: string;
  impactLabel: string;
  tradingHoursRO: string;
  description: string;
  relevanceNote: string;
  isAvailable: boolean;
  lastUpdated: string;
  source: GlobalSignalSource;
  marketStatus?: ExchangeScheduleInfo;
}

export interface CategorySentiment {
  impact: SignalImpact;
  score: number;
  description: string;
}

export interface GlobalSentiment {
  impact: SignalImpact;
  score: number;
  confidencePercent: number;
  label: string;
  icon: string;
}

export interface GlobalItickStatus {
  configured: boolean;
  activeCount: number;
  fallbackCount: number;
  totalCount: number;
  endpointPattern: string;
  envVarName: string;
}

export interface GlobalMarketSessionStatus {
  id: string;
  label: string;
  regionFlag: string;
  region: ExchangeRegion;
  exchangeCode: string;
  exchangeName: string;
  schedule: ExchangeScheduleInfo;
}

export interface GlobalSignalsResult {
  timestamp: string;
  evaluationDate: string;
  evaluationTime: string;
  signals: GlobalMarketSignal[];
  marketSessions: GlobalMarketSessionStatus[];
  usMarketSentiment: CategorySentiment;
  jpMarketSentiment: CategorySentiment;
  euMarketSentiment: CategorySentiment;
  forexSentiment: CategorySentiment;
  globalSentiment: GlobalSentiment;
  itickStatus: GlobalItickStatus;
  categoryWeights: Record<'US_FUTURES' | 'JP_FUTURES' | 'JP_SPOT' | 'EU_PROXIES' | 'FOREX', number>;
  summary: string;
  reasoning: string[];
}

// ─── Multi-Favorite Lists (GitHub-backed) ───

export interface FavoriteList {
  id: string;
  name: string;
  icon?: string;
  color?: string;
  symbols: string[];
  pinned?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface FavoriteListsFile {
  version: number;
  defaultListId: string;
  lists: FavoriteList[];
}

// ─── Composite Score (SEC EDGAR Fundamentals + Technicals) ───

export type CompositeFactorKey =
  | 'fcfYield'
  | 'roic'
  | 'balanceSheetSafety'
  | 'longTermTrend'
  | 'entryMomentum';

export interface CompositeScoreFactor {
  key: CompositeFactorKey;
  name: string;
  baseWeight: number;
  effectiveWeight: number;
  rawValue: number | null;
  rawDisplay: string;
  subScore: number | null;
  weightedPoints: number | null;
  available: boolean;
  note?: string;
}

export interface CompositeScoreGate {
  passed: boolean;
  status: 'PASSED' | 'FAILED' | 'NOT_APPLICABLE';
  reasons: string[];
  ttmFcf: number | null;
  interestCoverage: number | null;
}

export interface CompositeScoreResponse {
  symbol: string;
  companyName: string;
  price: number | null;
  currency: string;
  lastUpdated: string;
  cached: boolean;
  compositeScore: number | null;
  scoreTier: 'high' | 'medium' | 'low' | 'unavailable';
  gate: CompositeScoreGate;
  factors: CompositeScoreFactor[];
  isFinancialOrReit: boolean;
  hasSecFilings: boolean;
  cik?: string;
  sic?: string;
  sicDescription?: string;
  notices: string[];
  fundamentalsSummary?: {
    ttmOperatingCashFlow: number | null;
    ttmCapEx: number | null;
    ttmFcf: number | null;
    dilutedSharesRaw: number | null;
    dilutedSharesSplitAdjusted: number | null;
    splitMultiplierApplied: number;
    marketCap: number | null;
    ttmOperatingIncome: number | null;
    effectiveTaxRate: number | null;
    nopat: number | null;
    investedCapital: number | null;
    totalDebt: number | null;
    cashAndShortTermInvestments: number | null;
    netDebt: number | null;
    ttmInterestExpense: number | null;
    sma200: number | null;
    rsi14: number | null;
    asOfPeriodEnd?: string;
  };
}

// ─── Price & RSI Triggers (GitHub-backed) ───

export type TriggerMetric = 'price' | 'rsi';
export type TriggerValueMode = 'absolute' | 'percentage';
export type TriggerCondition = 'above' | 'below';
export type ExchangeRegion = 'US' | 'EU' | 'UK' | 'ASIA' | 'CA' | 'AU' | 'GLOBAL';

export interface ExchangeScheduleInfo {
  exchangeCode: string;
  exchangeName: string;
  region: ExchangeRegion;
  timezone: string;
  scheduleLabel: string;
  isOpen: boolean;
  reason: string;
  localTimeStr: string;
  roTimeWindowLabel: string;
  nextOpenAt?: string | null;
  nextOpenInMinutes?: number | null;
  nextOpenLabel?: string | null;
}

export interface TriggerRule {
  id: string;
  symbol: string;
  name?: string;
  currency?: string;
  exchange?: string;
  metric: TriggerMetric;
  valueMode: TriggerValueMode;
  condition: TriggerCondition;
  /**
   * For valueMode === 'absolute': exact target price or RSI (e.g. 180 or 40).
   * For valueMode === 'percentage': percentage delta magnitude (e.g. 5 means +5% when condition==='above' or -5% when condition==='below').
   */
  targetValue: number;
  /**
   * Baseline price or RSI at trigger creation/re-arm time, required when valueMode === 'percentage'.
   */
  referenceValue?: number | null;
  /** Computed effective threshold. */
  effectiveTarget?: number | null;
  /** Send alert to Discord when triggered (default: true). */
  sendToDiscord: boolean;
  /** Whether the trigger is currently active and evaluated every 10 minutes. */
  enabled: boolean;
  /** Automatically re-arm this trigger after rearmIntervalSeconds from triggeredAt (default: false). */
  autoRearm?: boolean;
  /** Delay in seconds before auto-rearming after a trigger fires (default: 300s = 5 minutes). */
  rearmIntervalSeconds?: number;
  /** Scheduled ISO timestamp when this trigger will auto-rearm (set when fired with autoRearm=true). */
  rearmAt?: string | null;
  /** Optional user note. */
  note?: string;
  createdAt: string;
  updatedAt: string;
  lastCheckedAt?: string | null;
  lastValue?: number | null;
  triggeredAt?: string | null;
  lastTriggeredValue?: number | null;
  /** Dynamic exchange trading-schedule availability computed at evaluation/response time (not persisted). */
  marketStatus?: ExchangeScheduleInfo;
}

export interface TriggersFile {
  version: number;
  defaultRearmIntervalSeconds?: number;
  triggers: TriggerRule[];
}

export interface TriggerNotification {
  id: string;
  triggerId: string;
  symbol: string;
  name?: string;
  currency?: string;
  metric: TriggerMetric;
  valueMode: TriggerValueMode;
  condition: TriggerCondition;
  targetValue: number;
  effectiveTarget: number;
  actualValue: number;
  currentPrice?: number;
  sendToDiscord: boolean;
  discordNotified: boolean;
  autoRearm?: boolean;
  rearmIntervalSeconds?: number;
  rearmAt?: string | null;
  message: string;
  triggeredAt: string;
}

export interface TriggerCheckSummary {
  timestamp: string;
  totalChecked: number;
  totalTriggered: number;
  skippedClosedCount?: number;
  rearmedCount?: number;
  discordNotifiedCount: number;
  notifications: TriggerNotification[];
  triggers: TriggerRule[];
}

export type CentralBankCode = 'US' | 'XM' | 'GB' | 'JP' | 'CH' | 'CA' | 'AU' | 'RO';

export interface CentralBankInfo {
  code: CentralBankCode;
  shortName: string;
  name: string;
  currency: string;
  color: string;
  currentRate: number;
  lastDate: string;
  change12mBps: number;
  inflationAvg12m?: number;
  inflationLastPeriod?: string;
}

// ─── System Health & Scheduler Dashboard ───

export type DataSourceId =
  | 'yahoo'
  | 'itick'
  | 'bnr'
  | 'fred'
  | 'bis'
  | 'sec_edgar'
  | 'github';

export type DataSourceStatus = 'ok' | 'degraded' | 'error' | 'unknown' | 'unconfigured';

export interface DataSourceHealth {
  id: DataSourceId;
  name: string;
  description: string;
  status: DataSourceStatus;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
  lastCacheAt: string | null;
  cacheAgeSeconds: number | null;
  cacheTtlSeconds: number | null;
  lastLatencyMs: number | null;
  hitCount: number;
  errorCount: number;
}

export type SchedulerId =
  | 'triggers_check'
  | 'global_signals_brief'
  | 'bnr_daily_fetch';

export type SchedulerStatus = 'idle' | 'running' | 'ok' | 'error';

export interface SchedulerHealth {
  id: SchedulerId;
  name: string;
  scheduleLabel: string;
  status: SchedulerStatus;
  lastRunAt: string | null;
  nextRunAt: string | null;
  lastDurationMs: number | null;
  lastResult: string | null;
  lastError: string | null;
  runCount: number;
  errorCount: number;
}

export interface SystemHealthResponse {
  serverTime: string;
  uptimeSeconds: number;
  sources: DataSourceHealth[];
  schedulers: SchedulerHealth[];
}

// ─── Unified Events & Macro Calendar ───

export type CalendarEventType = 'dividend' | 'earnings' | 'central_bank' | 'cpi' | 'nfp';

export interface CalendarCountdownItem {
  key: 'cpi' | 'nfp' | 'bnr' | 'ecb' | 'fed';
  label: string;
  title: string;
  date: string; // YYYY-MM-DD
  daysUntil: number;
  timeRo?: string;
}

export interface CalendarEventItem {
  id: string;
  type: CalendarEventType;
  date: string; // YYYY-MM-DD
  daysUntil: number;
  title: string;
  symbol?: string;
  bank?: string;
  timeRo?: string;
  detail?: string;
  amount?: number;
  currency?: string;
}

export interface MacroCalendarResponse {
  generatedAt: string;
  today: string;
  daysAhead: number;
  countdowns: CalendarCountdownItem[];
  events: CalendarEventItem[];
}

export interface CentralBankInfo {
  code: CentralBankCode;
  shortName: string;
  name: string;
  currency: string;
  color: string;
  currentRate: number;
  lastDate: string;
  change12mBps: number;
  inflationAvg12m?: number;
  inflationLastPeriod?: string;
}

export interface CentralBankHistoryPoint {
  date: string;
  rates: Record<CentralBankCode, number>;
}

export interface CentralBankYieldsResponse {
  banks: CentralBankInfo[];
  history: CentralBankHistoryPoint[];
  months: number;
  source?: 'BIS' | 'FRED';
  avgInflation12m?: number;
  inflationLastPeriod?: string;
  lastUpdated: string;
  cached: boolean;
  warning?: string;
}




