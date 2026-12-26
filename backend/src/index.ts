import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import dotenv from 'dotenv';
import axios from 'axios';

import { fetchBnrEurRon, fetchBnrEurRonDetails } from './services/bnrService';
import { fetchEurUsd, fetchRonEurTradingView } from './services/exchangeService';
import {
  readRates,
  writeRates,
  readTokens,
  addToken,
  readHistory,
  appendHistory,
  readMonthlyStats,
  computeMonthlyStats,
  writeMonthlyStats,
} from './services/rateStore';
import { sendPushToAll } from './services/pushService';
import { backfillCurrentMonthIfNeeded, backfill10YearsIfNeeded } from './services/backfillService';
import {
  checkAllSymbolsRsi,
  checkVixAlert,
  sendTradingDiscordAlert,
  formatDiscordWebhookRequest,
} from './services/rsiService';
import {
  getRsiSymbolsConfig,
  saveRsiSymbols,
  resetRsiSymbols,
} from './services/rsiStore';
import { generateRatesChartBuffer } from './services/chartService';
import { describeWebhookError, sendRatesWebhook } from './services/webhookService';
import {
  generateBnrRatePrediction,
  formatPredictorDiscordSection,
} from './services/predictorService';
import { computeRonEurIntradayAverage, getBucharestDateTime } from './services/intradayService';
import { fetchMoneyMarketData } from './services/moneyMarketService';
import { formatRecessionDiscordSection, getYieldCurveStatus } from './services/macroService';
import { getCentralBankYields } from './services/centralBankYieldsService';
import { loadWatchlistSymbols } from './services/watchlistCsvLoader';
import { getQuotesForSymbols, searchMarketSymbols } from './services/marketQuoteService';
import { fetchWatchlistCandles } from './services/marketHistoryService';
import { fetchWatchlistVolumeSummary } from './services/marketVolumeService';
import { getMarketEvents } from './services/marketEventsService';
import { getCompositeScore } from './services/compositeScoreService';
import { getMacroCalendar } from './services/macroCalendarService';
import {
  getNextBucharestRunIso,
  getSystemHealthSnapshot,
  recordSchedulerError,
  recordSchedulerNextRun,
  recordSchedulerStart,
  recordSchedulerSuccess,
} from './services/systemHealthService';
import {
  evaluateGlobalSignals,
  sendGlobalSignalsDiscordAlert,
  startGlobalSignalsScheduler,
} from './services/globalSignalsService';
import { ExchangeRates, RsiCheckResponse, AlertCheckResponse, AlertsStatusResponse } from './types';
import {
  getAllLists,
  getListById,
  createList,
  updateList,
  deleteList,
  addSymbolsToList,
  removeSymbolsFromList,
  setDefaultList,
} from './services/githubFavoritesService';
import {
  getAllTriggers,
  getTriggersConfigInfo,
  updateTriggersDefaultRearmInterval,
  createTrigger,
  updateTrigger,
  deleteTrigger,
} from './services/githubTriggersService';
import {
  checkAllTriggers,
  enrichTriggerWithMarketStatus,
  enrichTriggersWithMarketStatus,
  getRecentTriggerNotifications,
  scheduleNextAutoRearm,
  startTriggersScheduler,
} from './services/triggerCheckService';
import { authRouter, requireAuth } from './routes/authRoutes';
import { emailRoleStore } from './services/emailRoleStore';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;
const CRON_SECRET = process.env.CRON_SECRET || '';

// Trust reverse proxy (Render, Heroku, etc.) so secure cookies & client IP work correctly
app.set('trust proxy', 1);

const isProd = process.env.NODE_ENV === 'production';
const rawFrontendUrl = process.env.FRONTEND_URL || (isProd ? 'https://snotih.netlify.app' : 'http://localhost:3000');
const cleanFrontendUrl = rawFrontendUrl.trim().replace(/\/+$/, '');

const isOriginAllowed = (origin?: string): boolean => {
  if (!origin) return true; // non-browser requests (curl, mobile native)
  if (!isProd) return true;
  const normalized = origin.trim().replace(/\/+$/, '');
  if (normalized === cleanFrontendUrl || normalized === 'https://snotih.netlify.app') return true;
  if (normalized.endsWith('.netlify.app')) return true;
  return false;
};

app.use(cors({
  origin: (origin, callback) => {
    if (isOriginAllowed(origin)) {
      callback(null, true);
    } else {
      callback(new Error(`CORS blocked for origin: ${origin}`));
    }
  },
  credentials: true,
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
}));
app.use(express.json());
app.use(cookieParser());

// Auth routes (Google OAuth, /api/auth/me, /api/auth/logout, /api/admin/sessions)
app.use(authRouter);

app.get('/', (_req, res) => {
  res.json({ status: 'ok', service: 'curs-valutar-backend' });
});

/**
 * GET /api/rates
 * Returneaza ultimul curs cunoscut. Folosit de aplicatia mobila.
 */
app.get('/api/rates', async (_req, res) => {
  const rates = readRates();

  if (!rates) {
    return res.status(404).json({ error: 'Nu exista inca date despre curs. Asteapta primul fetch.' });
  }

  const quote = await fetchRonEurTradingView(rates.eurRonBnr);
  return res.json({
    ...rates,
    ronEur: quote.ronEur,
    ronEurPrevClose: quote.prevClose,
    ronEurSource: quote.source,
  });
});

/**
 * POST /api/register-token
 * Body: { token: string }
 * Inregistreaza un ExpoPushToken pentru notificari, fara duplicate.
 */
app.post('/api/register-token', (req, res) => {
  const { token } = req.body ?? {};

  if (!token || typeof token !== 'string') {
    return res.status(400).json({ error: 'Campul "token" (string) este obligatoriu.' });
  }

  const added = addToken(token);
  return res.json({ success: true, added });
});

/**
 * GET /api/history
 * Returneaza toate valorile inregistrate pana acum, o intrare pe zi,
 * sortate crescator dupa data. Folosit pentru grafice in aplicatia mobila.
 */
app.get('/api/history', (_req, res) => {
  res.json(readHistory());
});

/**
 * GET /api/stats
 * Returneaza minimul si maximul (cu data) pentru fiecare luna, pentru
 * fiecare curs (EUR/RON si EUR/USD).
 */
app.get('/api/stats', (_req, res) => {
  res.json(readMonthlyStats());
});

/**
 * POST /api/trigger-webhook
 * Body: { webhookUrl: string }
 * Trimite detaliile despre cursul curent si cel din luna precedenta pe un webhook.
 */
app.post('/api/trigger-webhook', async (req, res) => {
  const webhookUrl =
    req.body?.webhookUrl ||
    (req.query?.webhookUrl as string) ||
    process.env.WEBHOOK_URL ||
    process.env.DISCORD_WEBHOOK_URL;

  if (!webhookUrl || typeof webhookUrl !== 'string') {
    return res.status(400).json({
      error: 'Campul "webhookUrl" este obligatoriu (in body, query param sau setat via WEBHOOK_URL / DISCORD_WEBHOOK_URL in .env).',
    });
  }

  try {
    const rates = readRates();
    if (!rates) {
      return res.status(404).json({ error: 'Nu exista date despre curs curent.' });
    }

    const monthlyStats = readMonthlyStats();
    const now = new Date();
    let prevYear = now.getFullYear();
    let prevMonthVal = now.getMonth(); // getMonth() returns 0-11. (e.g. if July -> 6, which is June 1-indexed)
    if (prevMonthVal === 0) {
      prevMonthVal = 12;
      prevYear -= 1;
    }
    const prevMonthStr = `${prevYear}-${String(prevMonthVal).padStart(2, '0')}`;
    const prevMonthStats = monthlyStats.find((s) => s.month === prevMonthStr);

    const MONTH_NAMES = [
      'Ianuarie', 'Februarie', 'Martie', 'Aprilie', 'Mai', 'Iunie',
      'Iulie', 'August', 'Septembrie', 'Octombrie', 'Noiembrie', 'Decembrie',
    ];
    const formattedMonth = `${MONTH_NAMES[prevMonthVal - 1] ?? prevMonthVal} ${prevYear}`;

    const ronToUsd100 = rates.eurRonBnr > 0 ? ((100 * rates.eurUsdYahoo) / rates.eurRonBnr) : 0;
    const ronEurQuote = await fetchRonEurTradingView(rates.eurRonBnr);
    const ronEur = ronEurQuote.ronEur;

    // Calculam mediile si medianele pe ultimele 30 de zile si abaterile
    const history = readHistory();
    const last30 = history.slice(-30);
    const count = last30.length;

    const computeMedian = (arr: number[]): number => {
      if (arr.length === 0) return 0;
      const sorted = [...arr].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    };

    const eurRonList30 = last30.map((h) => h.eurRonBnr).filter((v) => v > 0);
    const ronEurList30 = last30.map((h) => (h.eurRonBnr > 0 ? 1 / h.eurRonBnr : 0)).filter((v) => v > 0);
    const eurUsdList30 = last30.map((h) => h.eurUsdYahoo).filter((v) => v > 0);
    const ronToUsdList30 = last30
      .map((h) => (h.eurRonBnr > 0 ? (100 * h.eurUsdYahoo) / h.eurRonBnr : 0))
      .filter((v) => v > 0);

    const sumEurRon = last30.reduce((sum, h) => sum + h.eurRonBnr, 0);
    const sumRonEur = last30.reduce((sum, h) => sum + (h.eurRonBnr > 0 ? 1 / h.eurRonBnr : 0), 0);
    const sumEurUsd = last30.reduce((sum, h) => sum + h.eurUsdYahoo, 0);
    const sumRonToUsd = last30.reduce((sum, h) => {
      const conv = h.eurRonBnr > 0 ? (100 * h.eurUsdYahoo) / h.eurRonBnr : 0;
      return sum + conv;
    }, 0);

    const avgEurRon = count > 0 ? sumEurRon / count : 0;
    const avgRonEur = count > 0 ? sumRonEur / count : 0;
    const avgEurUsd = count > 0 ? sumEurUsd / count : 0;
    const avgRonToUsd = count > 0 ? sumRonToUsd / count : 0;

    const medianEurRon = computeMedian(eurRonList30);
    const medianRonEur = computeMedian(ronEurList30);
    const medianEurUsd = computeMedian(eurUsdList30);
    const medianRonToUsd = computeMedian(ronToUsdList30);

    const devEurRon = avgEurRon > 0 ? ((rates.eurRonBnr - avgEurRon) / avgEurRon) * 100 : 0;
    const devRonEur = avgRonEur > 0 ? ((ronEur - avgRonEur) / avgRonEur) * 100 : 0;
    const devEurUsd = avgEurUsd > 0 ? ((rates.eurUsdYahoo - avgEurUsd) / avgEurUsd) * 100 : 0;
    const devRonToUsd = avgRonToUsd > 0 ? ((ronToUsd100 - avgRonToUsd) / avgRonToUsd) * 100 : 0;

    const devMedianEurRon = medianEurRon > 0 ? ((rates.eurRonBnr - medianEurRon) / medianEurRon) * 100 : 0;
    const devMedianRonEur = medianRonEur > 0 ? ((ronEur - medianRonEur) / medianRonEur) * 100 : 0;
    const devMedianEurUsd = medianEurUsd > 0 ? ((rates.eurUsdYahoo - medianEurUsd) / medianEurUsd) * 100 : 0;
    const devMedianRonToUsd = medianRonToUsd > 0 ? ((ronToUsd100 - medianRonToUsd) / medianRonToUsd) * 100 : 0;

    const formattedDevEurRon = (devEurRon >= 0 ? '+' : '') + devEurRon.toFixed(2) + '%';
    const formattedDevRonEur = (devRonEur >= 0 ? '+' : '') + devRonEur.toFixed(2) + '%';
    const formattedDevEurUsd = (devEurUsd >= 0 ? '+' : '') + devEurUsd.toFixed(2) + '%';
    const formattedDevRonToUsd = (devRonToUsd >= 0 ? '+' : '') + devRonToUsd.toFixed(2) + '%';

    const formattedDevMedianEurRon = (devMedianEurRon >= 0 ? '+' : '') + devMedianEurRon.toFixed(2) + '%';
    const formattedDevMedianRonEur = (devMedianRonEur >= 0 ? '+' : '') + devMedianRonEur.toFixed(2) + '%';
    const formattedDevMedianEurUsd = (devMedianEurUsd >= 0 ? '+' : '') + devMedianEurUsd.toFixed(2) + '%';
    const formattedDevMedianRonToUsd = (devMedianRonToUsd >= 0 ? '+' : '') + devMedianRonToUsd.toFixed(2) + '%';

    // Helper: verifica daca o data este in weekend (Sambata sau Duminica)
    const isWeekend = (dateStr: string): boolean => {
      const [y, m, d] = dateStr.split('-').map(Number);
      const date = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
      const day = date.getUTCDay();
      return day === 0 || day === 6;
    };

    // Helper: obtine ziua saptamanii (0 = Duminica, 1 = Luni, ..., 5 = Vineri, 6 = Sambata)
    const getDayOfWeek = (dateStr: string): number => {
      const [y, m, d] = dateStr.split('-').map(Number);
      const date = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
      return date.getUTCDay();
    };

    // Filtram istoricul pentru a pastra doar zile lucratoare (excludem weekend-urile,
    // deoarece BNR nu publica actualizari in weekend).
    const sortedHistory = [...history]
      .filter((h) => !isWeekend(h.date))
      .sort((a, b) => a.date.localeCompare(b.date));

    // Daca rates.date pica in weekend, cursul BNR de referinta este cel de vineri
    let effectiveCurrentDate = rates.date;
    if (isWeekend(effectiveCurrentDate)) {
      const latestWorkday = sortedHistory.filter((h) => h.date <= rates.date).pop();
      if (latestWorkday) {
        effectiveCurrentDate = latestWorkday.date;
      }
    }

    // Cautam ziua de tranzactionare precedenta (strict mai mica decat data efectiva curenta).
    // In weekend nu exista actualizare, deci luni se va raporta la ziua precedenta ca fiind vineri!
    const priorEntries = sortedHistory.filter((h) => h.date < effectiveCurrentDate);
    let prevDay: ExchangeRates | null = null;
    if (priorEntries.length > 0) {
      prevDay = priorEntries[priorEntries.length - 1];
    } else if (sortedHistory.length > 1) {
      const currentIndex = sortedHistory.findIndex((h) => h.date === effectiveCurrentDate);
      if (currentIndex > 0) {
        prevDay = sortedHistory[currentIndex - 1];
      }
    }

    // Generam eticheta pentru comparatie (ex: "Față de vineri (2026-10-16)" pentru luni, "Față de ieri (...)" pentru zile consecutive)
    const getPrevDayLabel = (prevDateStr: string): string => {
      const curDayOfWeek = getDayOfWeek(effectiveCurrentDate);
      const prevDayOfWeek = getDayOfWeek(prevDateStr);

      if (curDayOfWeek === 1 && prevDayOfWeek === 5) {
        return `Față de vineri (${prevDateStr})`;
      }

      const [curY, curM, curD] = effectiveCurrentDate.split('-').map(Number);
      const [pY, pM, pD] = prevDateStr.split('-').map(Number);
      const diffDays = Math.round(
        (Date.UTC(curY, curM - 1, curD) - Date.UTC(pY, pM - 1, pD)) / (1000 * 60 * 60 * 24)
      );

      if (diffDays === 1) {
        return `Față de ieri (${prevDateStr})`;
      }

      const DAY_NAMES = ['duminică', 'luni', 'marți', 'miercuri', 'joi', 'vineri', 'sâmbătă'];
      return `Față de ${DAY_NAMES[prevDayOfWeek] || 'ziua precedentă'} (${prevDateStr})`;
    };

    const prevDayLabel = prevDay ? getPrevDayLabel(prevDay.date) : 'Față de ziua precedentă';

    const prevRonToUsd100 = prevDay && prevDay.eurRonBnr > 0
      ? (100 * prevDay.eurUsdYahoo) / prevDay.eurRonBnr
      : null;

    const diffEurRon = prevDay ? rates.eurRonBnr - prevDay.eurRonBnr : null;
    const pctEurRon = prevDay && prevDay.eurRonBnr > 0 ? (diffEurRon! / prevDay.eurRonBnr) * 100 : null;

    const prevRonEur =
      ronEurQuote.prevClose ??
      prevDay?.ronEurTradingView ??
      (prevDay && prevDay.eurRonBnr > 0 ? 1 / prevDay.eurRonBnr : null);
    const diffRonEur = prevRonEur !== null ? ronEur - prevRonEur : null;
    const pctRonEur = prevRonEur !== null && prevRonEur > 0 ? (diffRonEur! / prevRonEur) * 100 : null;

    const diffEurUsd = prevDay ? rates.eurUsdYahoo - prevDay.eurUsdYahoo : null;
    const pctEurUsd = prevDay && prevDay.eurUsdYahoo > 0 ? (diffEurUsd! / prevDay.eurUsdYahoo) * 100 : null;

    const diffRonToUsd = prevDay && prevRonToUsd100 !== null ? ronToUsd100 - prevRonToUsd100 : null;
    const pctRonToUsd = prevDay && prevRonToUsd100 && prevRonToUsd100 > 0 ? (diffRonToUsd! / prevRonToUsd100) * 100 : null;

    const formatDiff = (val: number, decimals: number = 4) => {
      const sign = val > 0 ? '+' : '';
      return `${sign}${val.toFixed(decimals)}`;
    };

    const formatPct = (val: number) => {
      const sign = val > 0 ? '+' : '';
      return `${sign}${val.toFixed(2)}%`;
    };

    const getIndicator = (val: number) => {
      if (Math.abs(val) < 0.00001) return '⚪';
      return val > 0 ? '🟢' : '🔴';
    };

    const prevBnrRate = prevDay ? prevDay.eurRonBnr : rates.eurRonBnr;
    const prevDateStr = prevDay ? prevDay.date : effectiveCurrentDate;

    // Calculam datele de piata intraday, predictorul BNR 13:00, piata monetara (ROBOR/IRCC) si raportul de recesiune
    const moneyMarket = await fetchMoneyMarketData();
    const [predictor, intradayAvg, recessionStatus] = await Promise.all([
      generateBnrRatePrediction(effectiveCurrentDate, moneyMarket),
      computeRonEurIntradayAverage(prevDateStr, effectiveCurrentDate, prevBnrRate),
      getYieldCurveStatus(false).catch((err) => {
        console.warn('[trigger-webhook] Nu s-a putut prelua raportul de recesiune:', err?.message || err);
        return null;
      }),
    ]);

    const nowBucharest = getBucharestDateTime(new Date());
    const isBeforeFixing = nowBucharest.hour < 13;

    let textSummary = isBeforeFixing
      ? `📊 **Raport Matinal Curs Valutar — ${rates.eurRonBnr.toFixed(4)} RON — ${nowBucharest.dateStr} (ora ${String(nowBucharest.hour).padStart(2, '0')}:${String(nowBucharest.minute).padStart(2, '0')})**\n\n`
      : `📊 **Raport Curs Valutar — ${rates.eurRonBnr.toFixed(4)} RON — ${rates.date}**\n\n`;

    // EUR / RON
    if (isBeforeFixing) {
      textSummary += `💶 **EUR / RON (BNR în vigoare):** \`${rates.eurRonBnr.toFixed(4)} RON\` *(ședința precedentă, valabil până la 13:00)*\n`;
    } else {
      textSummary += `💶 **EUR / RON (BNR):** \`${rates.eurRonBnr.toFixed(4)} RON\`\n`;
    }
    if (prevDay && diffEurRon !== null && pctEurRon !== null) {
      textSummary += `• ${prevDayLabel}: \`${formatDiff(diffEurRon, 4)} RON\` (\`${formatPct(pctEurRon)}\`) ${getIndicator(diffEurRon)}\n`;
    }
    textSummary += `• Față de media 30 zile (\`${avgEurRon.toFixed(4)} RON\`): \`${formattedDevEurRon}\` ${getIndicator(devEurRon)}\n`;
    textSummary += `• Față de mediana 30 zile (\`${medianEurRon.toFixed(4)} RON\`): \`${formattedDevMedianEurRon}\` ${getIndicator(devMedianEurRon)}\n\n`;

    // RON / EUR
    const ronEurSourceLabel = ronEurQuote.source === 'tradingview' ? 'TradingView' : 'fallback BNR';
    textSummary += `🇷🇴 **RON / EUR (${ronEurSourceLabel}):** \`${ronEur.toFixed(4)} EUR\` *(100 RON = ${(ronEur * 100).toFixed(2)} €)*\n`;
    if (prevDay && diffRonEur !== null && pctRonEur !== null) {
      textSummary += `• ${prevDayLabel}: \`${formatDiff(diffRonEur, 5)} EUR\` (\`${formatPct(pctRonEur)}\`) ${getIndicator(diffRonEur)}\n`;
    }
    textSummary += `• Față de media 30 zile (\`${avgRonEur.toFixed(4)} EUR\`): \`${formattedDevRonEur}\` ${getIndicator(devRonEur)}\n`;
    textSummary += `• Față de mediana 30 zile (\`${medianRonEur.toFixed(4)} EUR\`): \`${formattedDevMedianRonEur}\` ${getIndicator(devMedianRonEur)}\n\n`;

    // Sesiune interbancara (13:00 ieri -> 09:00 azi), Predictor BNR 13:00 si Piata Monetara (ROBOR/IRCC)
    textSummary += formatPredictorDiscordSection(predictor, intradayAvg, moneyMarket);

    // EUR / USD
    textSummary += `💵 **EUR / USD (Yahoo Finance):** \`${rates.eurUsdYahoo.toFixed(4)} USD\`\n`;
    if (prevDay && diffEurUsd !== null && pctEurUsd !== null) {
      textSummary += `• ${prevDayLabel}: \`${formatDiff(diffEurUsd, 4)} USD\` (\`${formatPct(pctEurUsd)}\`) ${getIndicator(diffEurUsd)}\n`;
    }
    textSummary += `• Față de media 30 zile (\`${avgEurUsd.toFixed(4)} USD\`): \`${formattedDevEurUsd}\` ${getIndicator(devEurUsd)}\n`;
    textSummary += `• Față de mediana 30 zile (\`${medianEurUsd.toFixed(4)} USD\`): \`${formattedDevMedianEurUsd}\` ${getIndicator(devMedianEurUsd)}\n\n`;

    // 100 RON in USD
    textSummary += `🇷🇴 **100 RON în USD:** \`${ronToUsd100.toFixed(2)} $\`\n`;
    if (prevDay && diffRonToUsd !== null && pctRonToUsd !== null) {
      textSummary += `• ${prevDayLabel}: \`${formatDiff(diffRonToUsd, 2)} $\` (\`${formatPct(pctRonToUsd)}\`) ${getIndicator(diffRonToUsd)}\n`;
    }
    textSummary += `• Față de media 30 zile (\`${avgRonToUsd.toFixed(2)} $\`): \`${formattedDevRonToUsd}\` ${getIndicator(devRonToUsd)}\n`;
    textSummary += `• Față de mediana 30 zile (\`${medianRonToUsd.toFixed(2)} $\`): \`${formattedDevMedianRonToUsd}\` ${getIndicator(devMedianRonToUsd)}\n\n`;

    // Luna precedenta
    textSummary += `📅 **Minim / Maxim luna precedentă (${formattedMonth}):**\n`;
    const prevMonthHistory = history.filter((h) => h.date.startsWith(prevMonthStr) && h.eurRonBnr > 0);
    let prevMonthRonToUsdStats: {
      min: { value: number; date: string };
      max: { value: number; date: string };
    } | null = null;

    if (prevMonthHistory.length > 0) {
      let minVal = Infinity;
      let minDate = '';
      let maxVal = -Infinity;
      let maxDate = '';
      for (const h of prevMonthHistory) {
        const val = (100 * h.eurUsdYahoo) / h.eurRonBnr;
        if (val < minVal) {
          minVal = val;
          minDate = h.date;
        }
        if (val > maxVal) {
          maxVal = val;
          maxDate = h.date;
        }
      }
      if (minVal !== Infinity && maxVal !== -Infinity) {
        prevMonthRonToUsdStats = {
          min: { value: minVal, date: minDate },
          max: { value: maxVal, date: maxDate },
        };
      }
    }

    let pctMinEurRon = 0;
    let pctMaxEurRon = 0;
    let pctMinEurUsd = 0;
    let pctMaxEurUsd = 0;
    let pctMinRonUsd = 0;
    let pctMaxRonUsd = 0;

    if (prevMonthStats) {
      const minEurRon = prevMonthStats.eurRonBnr.min.value;
      const maxEurRon = prevMonthStats.eurRonBnr.max.value;
      pctMinEurRon = minEurRon > 0 ? ((rates.eurRonBnr - minEurRon) / minEurRon) * 100 : 0;
      pctMaxEurRon = maxEurRon > 0 ? ((rates.eurRonBnr - maxEurRon) / maxEurRon) * 100 : 0;

      const minEurUsd = prevMonthStats.eurUsdYahoo.min.value;
      const maxEurUsd = prevMonthStats.eurUsdYahoo.max.value;
      pctMinEurUsd = minEurUsd > 0 ? ((rates.eurUsdYahoo - minEurUsd) / minEurUsd) * 100 : 0;
      pctMaxEurUsd = maxEurUsd > 0 ? ((rates.eurUsdYahoo - maxEurUsd) / maxEurUsd) * 100 : 0;

      textSummary += `• **EUR / RON:** min \`${minEurRon.toFixed(4)}\` (${prevMonthStats.eurRonBnr.min.date}, \`${formatPct(pctMinEurRon)}\`) │ max \`${maxEurRon.toFixed(4)}\` (${prevMonthStats.eurRonBnr.max.date}, \`${formatPct(pctMaxEurRon)}\`)\n`;
      const minRonEur = maxEurRon > 0 ? 1 / maxEurRon : 0;
      const minRonEurDate = prevMonthStats.eurRonBnr.max.date;
      const maxRonEur = minEurRon > 0 ? 1 / minEurRon : 0;
      const maxRonEurDate = prevMonthStats.eurRonBnr.min.date;
      const pctMinRonEur = minRonEur > 0 ? ((ronEur - minRonEur) / minRonEur) * 100 : 0;
      const pctMaxRonEur = maxRonEur > 0 ? ((ronEur - maxRonEur) / maxRonEur) * 100 : 0;
      textSummary += `• **RON / EUR:** min \`${minRonEur.toFixed(4)}\` (${minRonEurDate}, \`${formatPct(pctMinRonEur)}\`) │ max \`${maxRonEur.toFixed(4)}\` (${maxRonEurDate}, \`${formatPct(pctMaxRonEur)}\`)\n`;
      textSummary += `• **EUR / USD:** min \`${minEurUsd.toFixed(4)}\` (${prevMonthStats.eurUsdYahoo.min.date}, \`${formatPct(pctMinEurUsd)}\`) │ max \`${maxEurUsd.toFixed(4)}\` (${prevMonthStats.eurUsdYahoo.max.date}, \`${formatPct(pctMaxEurUsd)}\`)\n`;

      if (prevMonthRonToUsdStats) {
        const minRonUsd = prevMonthRonToUsdStats.min.value;
        const maxRonUsd = prevMonthRonToUsdStats.max.value;
        pctMinRonUsd = minRonUsd > 0 ? ((ronToUsd100 - minRonUsd) / minRonUsd) * 100 : 0;
        pctMaxRonUsd = maxRonUsd > 0 ? ((ronToUsd100 - maxRonUsd) / maxRonUsd) * 100 : 0;
        textSummary += `• **100 RON în USD:** min \`${minRonUsd.toFixed(2)} $\` (${prevMonthRonToUsdStats.min.date}, \`${formatPct(pctMinRonUsd)}\`) │ max \`${maxRonUsd.toFixed(2)} $\` (${prevMonthRonToUsdStats.max.date}, \`${formatPct(pctMaxRonUsd)}\`)\n`;
      }
    } else {
      textSummary += `• Nu există date disponibile pentru luna precedentă.\n`;
    }
    if (recessionStatus) {
      textSummary += formatRecessionDiscordSection(recessionStatus);
    } else {
      textSummary += `📉 **Raport Risc de Recesiune:** _Date indisponibile momentan._\n\n`;
    }
    textSummary += `\n🔗 <https://snotih.netlify.app/>`;

    const payload: Record<string, any> = {
      username: 'Snotih Bot',
      content: textSummary,
      flags: 4, // Suppress any embeds in Discord
      success: true,
      timestamp: new Date().toISOString(),
      currentRate: {
        date: rates.date,
        eurRonBnr: rates.eurRonBnr,
        ronEur: parseFloat(ronEur.toFixed(5)),
        ronEurSource: ronEurQuote.source,
        eurUsdYahoo: rates.eurUsdYahoo,
        ronToUsd100: parseFloat(ronToUsd100.toFixed(2)),
        fetchedAt: rates.fetchedAt,
      },
      previousDay: prevDay
        ? {
          date: prevDay.date,
          eurRonBnr: prevDay.eurRonBnr,
          ronEur: prevRonEur !== null ? parseFloat(prevRonEur.toFixed(5)) : null,
          eurUsdYahoo: prevDay.eurUsdYahoo,
          ronToUsd100: prevRonToUsd100 !== null ? parseFloat(prevRonToUsd100.toFixed(2)) : null,
        }
        : null,
      comparisonPreviousDay:
        prevDay && diffEurRon !== null && pctEurRon !== null && diffEurUsd !== null && pctEurUsd !== null && diffRonToUsd !== null && pctRonToUsd !== null
          ? {
            eurRonBnr: {
              diff: parseFloat(diffEurRon.toFixed(4)),
              deviationPercent: parseFloat(pctEurRon.toFixed(4)),
              formattedDiff: formatDiff(diffEurRon, 4),
              formattedPercent: formatPct(pctEurRon),
            },
            ronEur: {
              diff: diffRonEur !== null ? parseFloat(diffRonEur.toFixed(5)) : 0,
              deviationPercent: pctRonEur !== null ? parseFloat(pctRonEur.toFixed(4)) : 0,
              formattedDiff: diffRonEur !== null ? formatDiff(diffRonEur, 5) : '+0.00000',
              formattedPercent: pctRonEur !== null ? formatPct(pctRonEur) : '+0.00%',
            },
            eurUsdYahoo: {
              diff: parseFloat(diffEurUsd.toFixed(4)),
              deviationPercent: parseFloat(pctEurUsd.toFixed(4)),
              formattedDiff: formatDiff(diffEurUsd, 4),
              formattedPercent: formatPct(pctEurUsd),
            },
            ronToUsd100: {
              diff: parseFloat(diffRonToUsd.toFixed(2)),
              deviationPercent: parseFloat(pctRonToUsd.toFixed(4)),
              formattedDiff: formatDiff(diffRonToUsd, 2),
              formattedPercent: formatPct(pctRonToUsd),
            },
          }
          : null,
      averagesLast30Days: {
        eurRonBnr: {
          average: parseFloat(avgEurRon.toFixed(4)),
          deviationPercent: parseFloat(devEurRon.toFixed(4)),
          formattedDeviation: formattedDevEurRon,
          median: parseFloat(medianEurRon.toFixed(4)),
          medianDeviationPercent: parseFloat(devMedianEurRon.toFixed(4)),
          formattedMedianDeviation: formattedDevMedianEurRon,
        },
        ronEur: {
          average: parseFloat(avgRonEur.toFixed(5)),
          deviationPercent: parseFloat(devRonEur.toFixed(4)),
          formattedDeviation: formattedDevRonEur,
          median: parseFloat(medianRonEur.toFixed(5)),
          medianDeviationPercent: parseFloat(devMedianRonEur.toFixed(4)),
          formattedMedianDeviation: formattedDevMedianRonEur,
        },
        eurUsdYahoo: {
          average: parseFloat(avgEurUsd.toFixed(4)),
          deviationPercent: parseFloat(devEurUsd.toFixed(4)),
          formattedDeviation: formattedDevEurUsd,
          median: parseFloat(medianEurUsd.toFixed(4)),
          medianDeviationPercent: parseFloat(devMedianEurUsd.toFixed(4)),
          formattedMedianDeviation: formattedDevMedianEurUsd,
        },
        ronToUsd100: {
          average: parseFloat(avgRonToUsd.toFixed(2)),
          deviationPercent: parseFloat(devRonToUsd.toFixed(4)),
          formattedDeviation: formattedDevRonToUsd,
          median: parseFloat(medianRonToUsd.toFixed(2)),
          medianDeviationPercent: parseFloat(devMedianRonToUsd.toFixed(4)),
          formattedMedianDeviation: formattedDevMedianRonToUsd,
        },
      },
      mediansLast30Days: {
        eurRonBnr: {
          median: parseFloat(medianEurRon.toFixed(4)),
          deviationPercent: parseFloat(devMedianEurRon.toFixed(4)),
          formattedDeviation: formattedDevMedianEurRon,
        },
        ronEur: {
          median: parseFloat(medianRonEur.toFixed(5)),
          deviationPercent: parseFloat(devMedianRonEur.toFixed(4)),
          formattedDeviation: formattedDevMedianRonEur,
        },
        eurUsdYahoo: {
          median: parseFloat(medianEurUsd.toFixed(4)),
          deviationPercent: parseFloat(devMedianEurUsd.toFixed(4)),
          formattedDeviation: formattedDevMedianEurUsd,
        },
        ronToUsd100: {
          median: parseFloat(medianRonToUsd.toFixed(2)),
          deviationPercent: parseFloat(devMedianRonToUsd.toFixed(4)),
          formattedDeviation: formattedDevMedianRonToUsd,
        },
      },
      previousMonth: prevMonthStats
        ? {
          month: prevMonthStats.month,
          formattedMonth,
          eurRonBnr: {
            ...prevMonthStats.eurRonBnr,
            minDeviationPercent: parseFloat(pctMinEurRon.toFixed(4)),
            maxDeviationPercent: parseFloat(pctMaxEurRon.toFixed(4)),
            formattedMinDeviation: formatPct(pctMinEurRon),
            formattedMaxDeviation: formatPct(pctMaxEurRon),
          },
          eurUsdYahoo: {
            ...prevMonthStats.eurUsdYahoo,
            minDeviationPercent: parseFloat(pctMinEurUsd.toFixed(4)),
            maxDeviationPercent: parseFloat(pctMaxEurUsd.toFixed(4)),
            formattedMinDeviation: formatPct(pctMinEurUsd),
            formattedMaxDeviation: formatPct(pctMaxEurUsd),
          },
          ...(prevMonthRonToUsdStats
            ? {
              ronToUsd100: {
                ...prevMonthRonToUsdStats,
                minDeviationPercent: parseFloat(pctMinRonUsd.toFixed(4)),
                maxDeviationPercent: parseFloat(pctMaxRonUsd.toFixed(4)),
                formattedMinDeviation: formatPct(pctMinRonUsd),
                formattedMaxDeviation: formatPct(pctMaxRonUsd),
              },
            }
            : {}),
        }
        : null,
      intradayAverage: intradayAvg,
      predictor,
      moneyMarket,
      recession: recessionStatus,
      textSummary,
    };

    const headers = formatDiscordWebhookRequest();

    // Generam graficul de evolutie pe ultimele zile (pana la 15 zile)
    const chartBuffer = await generateRatesChartBuffer(sortedHistory, 15);
    const { chartAttached, webhookStatus } = await sendRatesWebhook(webhookUrl, payload, chartBuffer, headers);

    return res.json({
      success: true,
      message: 'OK',
      chartAttached,
      webhookStatus,
      intradayAverage: intradayAvg,
      predictor,
      moneyMarket,
      recession: recessionStatus,
    });
  } catch (err: any) {
    console.error('Eroare in /api/trigger-webhook:', describeWebhookError(err));
    return res.status(500).json({
      error: 'WEBHOOK-ERROR',
      details: err.message || String(err),
    });
  }
});

/**
 * GET /api/prediction
 * Returneaza predictia curenta pentru cursul BNR de la ora 13:00,
 * pe baza variatiei EUR/PLN si EUR/HUF (09:00 - 11:30), EUR/USD overnight si ROBOR/IRCC.
 */
app.get('/api/prediction', async (req, res) => {
  try {
    const targetDate = (req.query.date as string) || undefined;
    const prediction = await generateBnrRatePrediction(targetDate);
    return res.json(prediction);
  } catch (err: any) {
    console.error('Eroare in /api/prediction:', err?.message || err);
    return res.status(500).json({ error: 'PREDICTION_ERROR', details: err?.message || String(err) });
  }
});

/**
 * GET /api/intraday-average
 * Returneaza media cursului RON / EUR intre ziua precedenta la 13:00 si ziua curenta la 09:00.
 */
app.get('/api/intraday-average', async (req, res) => {
  try {
    const rates = readRates();
    const history = readHistory();
    const sortedHistory = [...history].sort((a, b) => a.date.localeCompare(b.date));
    const currentDate = (req.query.date as string) || rates?.date || new Date().toISOString().split('T')[0];
    const priorWorkdays = sortedHistory.filter((h) => h.date < currentDate);
    const prevDay = priorWorkdays.length > 0 ? priorWorkdays[priorWorkdays.length - 1] : null;
    const prevDate = prevDay?.date || currentDate;
    const prevRate = prevDay?.eurRonBnr || rates?.eurRonBnr || 4.9765;

    const result = await computeRonEurIntradayAverage(prevDate, currentDate, prevRate);
    return res.json(result);
  } catch (err: any) {
    console.error('Eroare in /api/intraday-average:', err?.message || err);
    return res.status(500).json({ error: 'INTRADAY_AVERAGE_ERROR', details: err?.message || String(err) });
  }
});

/**
 * GET /api/money-market
 * Returneaza cotele indicilor ROBOR (3M, 6M, 1M, O/N), IRCC si starea lichiditatii pietei monetare.
 */
app.get('/api/money-market', async (_req, res) => {
  try {
    const data = await fetchMoneyMarketData();
    return res.json(data);
  } catch (err: any) {
    console.error('Eroare in /api/money-market:', err?.message || err);
    return res.status(500).json({ error: 'MONEY_MARKET_ERROR', details: err?.message || String(err) });
  }
});

/**
 * POST /api/trigger-prediction-webhook
 * Trimite o alerta pe Discord la ora ~11:35 cu predictia cursului BNR inainte de fixingul de la 13:00.
 */
app.post('/api/trigger-prediction-webhook', async (req, res) => {
  const webhookUrl =
    req.body?.webhookUrl ||
    (req.query?.webhookUrl as string) ||
    process.env.WEBHOOK_URL ||
    process.env.DISCORD_WEBHOOK_URL;

  if (!webhookUrl || typeof webhookUrl !== 'string') {
    return res.status(400).json({
      error: 'Campul "webhookUrl" este obligatoriu.',
    });
  }

  try {
    const rates = readRates();
    const history = readHistory();
    const sortedHistory = [...history].sort((a, b) => a.date.localeCompare(b.date));
    const currentDate = rates?.date || new Date().toISOString().split('T')[0];
    const priorWorkdays = sortedHistory.filter((h) => h.date < currentDate);
    const prevDay = priorWorkdays.length > 0 ? priorWorkdays[priorWorkdays.length - 1] : null;
    const prevDate = prevDay?.date || currentDate;
    const prevRate = prevDay?.eurRonBnr || rates?.eurRonBnr || 4.9765;

    const moneyMarket = await fetchMoneyMarketData();
    const [predictor, intradayAvg] = await Promise.all([
      generateBnrRatePrediction(currentDate, moneyMarket),
      computeRonEurIntradayAverage(prevDate, currentDate, prevRate),
    ]);

    let content = `🔮 **Alertă Predictor Curs BNR 13:00 — ${currentDate}**\n\n`;
    content += formatPredictorDiscordSection(predictor, intradayAvg, moneyMarket);
    content += `🔗 <https://snotih.netlify.app/>`;

    const headers = formatDiscordWebhookRequest();
    const payload = {
      username: 'Snotih Predictor Bot',
      content,
      flags: 4,
    };

    const response = await axios.post(webhookUrl, payload, {
      headers,
      timeout: 10000,
    });

    return res.json({
      success: true,
      message: 'Notificare predictor trimisa cu succes pe Discord.',
      webhookStatus: response.status,
      predictor,
    });
  } catch (err: any) {
    console.error('Eroare in /api/trigger-prediction-webhook:', err.message || err);
    return res.status(500).json({
      error: 'PREDICTION-WEBHOOK-ERROR',
      details: err.message || String(err),
    });
  }
});

/**
 * GET /api/rsi/symbols
 * Returneaza configuratia curenta de simboluri (active, suprascrise, si default din env).
 */
app.get('/api/rsi/symbols', (_req, res) => {
  const config = getRsiSymbolsConfig();
  return res.json(config);
});

/**
 * POST /api/rsi/symbols
 * Suprascrie lista de simboluri din frontend.
 * Body: { symbols: string[] }
 */
app.post('/api/rsi/symbols', (req, res) => {
  const { symbols } = req.body ?? {};
  if (!symbols || !Array.isArray(symbols)) {
    return res.status(400).json({ error: 'Campul "symbols" (array de string-uri) este obligatoriu.' });
  }

  const updatedConfig = saveRsiSymbols(symbols);
  return res.json({ success: true, config: updatedConfig });
});

/**
 * POST /api/rsi/symbols/reset
 * Reseteaza lista de simboluri la valorile implicite din variabilele de mediu.
 */
app.post('/api/rsi/symbols/reset', (_req, res) => {
  const resetConfig = resetRsiSymbols();
  return res.json({ success: true, config: resetConfig });
});

/**
 * GET /api/alerts/symbols & GET /api/rsi/symbols
 * Returneaza configuratia curenta de simboluri (active, suprascrise, si default din env).
 */
const handleGetAlertSymbols = (_req: express.Request, res: express.Response) => {
  const config = getRsiSymbolsConfig();
  return res.json(config);
};
app.get('/api/alerts/symbols', handleGetAlertSymbols);
app.get('/api/rsi/symbols', handleGetAlertSymbols);

/**
 * POST /api/alerts/symbols & POST /api/rsi/symbols
 * Suprascrie lista de simboluri din frontend.
 * Body: { symbols: string[] }
 */
const handleSaveAlertSymbols = (req: express.Request, res: express.Response) => {
  const { symbols } = req.body ?? {};
  if (!symbols || !Array.isArray(symbols)) {
    return res.status(400).json({ error: 'Campul "symbols" (array de string-uri) este obligatoriu.' });
  }

  const updatedConfig = saveRsiSymbols(symbols);
  return res.json({ success: true, config: updatedConfig });
};
app.post('/api/alerts/symbols', handleSaveAlertSymbols);
app.post('/api/rsi/symbols', handleSaveAlertSymbols);

/**
 * POST /api/alerts/symbols/reset & POST /api/rsi/symbols/reset
 * Reseteaza lista de simboluri la valorile implicite din variabilele de mediu.
 */
const handleResetAlertSymbols = (_req: express.Request, res: express.Response) => {
  const resetConfig = resetRsiSymbols();
  return res.json({ success: true, config: resetConfig });
};
app.post('/api/alerts/symbols/reset', handleResetAlertSymbols);
app.post('/api/rsi/symbols/reset', handleResetAlertSymbols);

/**
 * GET /api/alerts/status & GET /api/rsi/status
 * Returneaza valorile RSI curente si statutul VIX, fara notificari pe Discord.
 */
const handleAlertsStatus = async (_req: express.Request, res: express.Response) => {
  try {
    const config = getRsiSymbolsConfig();
    const [results, vixResult] = await Promise.all([
      checkAllSymbolsRsi(config.symbols),
      checkVixAlert(),
    ]);
    const responsePayload: AlertsStatusResponse = {
      timestamp: new Date().toISOString(),
      config,
      results,
      vix: vixResult,
    };
    return res.json(responsePayload);
  } catch (err: any) {
    console.error('Eroare in /api/alerts/status:', err?.message || err);
    return res.status(500).json({ error: 'ALERTS_STATUS_ERROR', details: err?.message || String(err) });
  }
};
app.get('/api/alerts/status', handleAlertsStatus);
app.get('/api/rsi/status', handleAlertsStatus);

/**
 * GET/POST /api/alerts/check & GET/POST /api/rsi/check
 * Verifica RSI pentru simbolurile configurate (sau primite in request) si VIX.
 * Daca RSI <= 40 sau VIX creste cu >= 20% ori depaseste 35, trimite notificare pe Discord in canalul #trading.
 */
const handleAlertCheck = async (req: express.Request, res: express.Response) => {
  try {
    const secretFromQuery = req.query.secret;
    const secretFromHeader = req.headers['x-cron-secret'];
    const providedSecret = secretFromQuery ?? secretFromHeader;

    if (CRON_SECRET && providedSecret && providedSecret !== CRON_SECRET) {
      return res.status(401).json({ error: 'Unauthorized: secret invalid.' });
    }

    const config = getRsiSymbolsConfig();
    const querySymbols = req.query.symbols ? String(req.query.symbols).split(',') : null;
    const bodySymbols = req.body?.symbols && Array.isArray(req.body.symbols) ? req.body.symbols : null;
    const symbolsToCheck = bodySymbols || querySymbols || config.symbols;

    const [results, vixResult] = await Promise.all([
      checkAllSymbolsRsi(symbolsToCheck),
      checkVixAlert(),
    ]);

    const triggeredRsi = results.filter((r) => r.triggered);
    const vixTriggered = Boolean(vixResult && vixResult.thresholdSurpassed);
    const totalTriggered = triggeredRsi.length + (vixTriggered ? 1 : 0);

    const tradingWebhookUrl =
      (req.query.webhookUrl as string) ||
      req.body?.webhookUrl ||
      process.env.TRADING_WEBHOOK_URL ||
      process.env.DISCORD_TRADING_WEBHOOK_URL ||
      '';

    let discordNotified = false;
    let discordDetails = '';

    if (totalTriggered > 0) {
      if (tradingWebhookUrl) {
        const discordRes = await sendTradingDiscordAlert(tradingWebhookUrl, triggeredRsi, vixResult);
        discordNotified = discordRes.success;
        discordDetails = discordRes.success
          ? `Notificare trimisă cu succes pe canalul #trading (${totalTriggered} alerte: ${triggeredRsi.length} RSI, ${vixTriggered ? '1 VIX' : '0 VIX'}).`
          : `Eroare trimitere Discord: ${discordRes.error}`;
      } else {
        discordDetails = 'Nicio notificare trimisă: TRADING_WEBHOOK_URL nu este configurat.';
      }
    } else {
      discordDetails = 'Niciun simbol RSI nu a atins pragul ≤ 40 și VIX nu a depășit pragurile de alertă (> 35 sau creștere ≥ 20%).';
    }

    const responsePayload: AlertCheckResponse = {
      timestamp: new Date().toISOString(),
      totalChecked: results.length + 1, // RSI symbols + VIX
      totalTriggered,
      results,
      vix: vixResult,
      discordNotified,
      discordChannel: '#trading',
      discordDetails,
    };

    return res.json(responsePayload);
  } catch (err: any) {
    console.error('Eroare in /api/alerts/check:', err?.message || err);
    return res.status(500).json({ error: 'ALERT_CHECK_ERROR', details: err?.message || String(err) });
  }
};

app.get('/api/alerts/check', handleAlertCheck);
app.post('/api/alerts/check', handleAlertCheck);
app.get('/api/rsi/check', handleAlertCheck);
app.post('/api/rsi/check', handleAlertCheck);


/**
 * GET /api/backfill-month
 * Trigger manual (protejat de acelasi secret) care extrage datele lipsa
 * pentru luna curenta, daca inca nu exista nicio intrare in istoric pentru ea.
 * Util la prima rulare intr-o luna noua, fara sa astepti fetch-urile zilnice.
 */
app.get('/api/backfill-month', async (req, res) => {
  try {
    const secretFromQuery = req.query.secret;
    const secretFromHeader = req.headers['x-cron-secret'];
    const providedSecret = secretFromQuery ?? secretFromHeader;

    if (CRON_SECRET && providedSecret !== CRON_SECRET) {
      return res.status(401).json({ error: 'Unauthorized: secret invalid sau lipsa.' });
    }

    const result = await backfillCurrentMonthIfNeeded();
    return res.json(result);
  } catch (err) {
    console.error('Eroare in /api/backfill-month:', err);
    return res.status(500).json({ error: 'Backfill esuat. Vezi log-urile pentru detalii.' });
  }
});

/**
 * GET /api/backfill-10-years
 * Trigger manual (protejat de acelasi secret) care extrage toate datele lipsa
 * pentru ultimii 10 ani.
 */
app.get('/api/backfill-10-years', async (req, res) => {
  try {
    const secretFromQuery = req.query.secret;
    const secretFromHeader = req.headers['x-cron-secret'];
    const providedSecret = secretFromQuery ?? secretFromHeader;

    if (CRON_SECRET && providedSecret !== CRON_SECRET) {
      return res.status(401).json({ error: 'Unauthorized: secret invalid sau lipsa.' });
    }

    // Rulam asincron ca sa nu blocheze request-ul de HTTP (poate dura mai mult de 30 secunde)
    backfill10YearsIfNeeded()
      .then(() => console.log('Backfill 10 ani manual rulat cu succes.'))
      .catch((err) => console.error('Eroare in backfill-ul de 10 ani manual:', err));

    return res.json({ success: true, message: 'Procesul de backfill de 10 ani a fost pornit in fundal.' });
  } catch (err) {
    console.error('Eroare in /api/backfill-10-years:', err);
    return res.status(500).json({ error: 'Eroare la pornirea backfill-ului.' });
  }
});


export async function fetchAndSaveRates() {
  recordSchedulerStart('bnr_daily_fetch');
  const fetchStartedAt = Date.now();
  try {
    const [bnrDetails, eurUsdYahoo] = await Promise.all([
      fetchBnrEurRonDetails(),
      fetchEurUsd(),
    ]);
    const ronEurQuote = await fetchRonEurTradingView(bnrDetails.rate);

    const eurRonBnr = bnrDetails.rate;
    // BNR nu actualizeaza cursul in weekend, pastrandu-l pe cel de vineri.
    // Folosim data oficiala furnizata de BNR pentru a evita crearea de intrari false de weekend in istoric.
    const rateDate = bnrDetails.date || new Date().toISOString().split('T')[0];
    const newRates: ExchangeRates = {
      date: rateDate,
      eurRonBnr,
      eurUsdYahoo,
      ...(ronEurQuote.source === 'tradingview' && ronEurQuote.ronEur > 0
        ? { ronEurTradingView: ronEurQuote.ronEur }
        : {}),
      fetchedAt: new Date().toISOString(),
    };

    writeRates(newRates);

    // Daca luna curenta nu are inca niciun istoric (ex: prima rulare dintr-o
    // luna noua), completam automat zilele anterioare din arhiva BNR/Frankfurter.
    await backfillCurrentMonthIfNeeded();

    const history = appendHistory(newRates);
    const monthlyStats = computeMonthlyStats(history);
    writeMonthlyStats(monthlyStats);

    recordSchedulerSuccess('bnr_daily_fetch', {
      durationMs: Date.now() - fetchStartedAt,
      nextRunAt: getNextBucharestRunIso(13, 0, { weekdaysOnly: true }),
      result: `EUR/RON ${eurRonBnr.toFixed(4)} (${rateDate})`,
    });

    //const tokens = readTokens();
    //let notified = 0;

    //if (tokens.length > 0) {
    const message = `Curs nou disponibil! EUR/RON: ${eurRonBnr.toFixed(4)} | EUR/USD: ${eurUsdYahoo.toFixed(4)}`;
    //await sendPushToAll(tokens, message);
    //notified = tokens.length;
    //}
    return newRates;
  } catch (err) {
    recordSchedulerError('bnr_daily_fetch', err, {
      durationMs: Date.now() - fetchStartedAt,
      nextRunAt: getNextBucharestRunIso(13, 0, { weekdaysOnly: true }),
    });
    throw err;
  }
}

/**
 * GET /api/fetch-rates
 * Endpoint apelat de un serviciu extern de cron (ex: Cron-Job.org).
 * Protejat printr-un secret trimis ca query param (?secret=...) sau header (x-cron-secret).
 *
 * Pasi:
 *  1. Descarca si parseaza XML-ul BNR -> EUR/RON
 *  2. Ia cursul EUR/USD de la Frankfurter.app
 *  3. Salveaza rezultatul
 *  4. Trimite notificare push catre toate device-urile inregistrate
 */
app.get('/api/fetch-rates', async (req, res) => {
  try {
    const secretFromQuery = req.query.secret;
    const secretFromHeader = req.headers['x-cron-secret'];
    const providedSecret = secretFromQuery ?? secretFromHeader;

    if (CRON_SECRET && providedSecret !== CRON_SECRET) {
      return res.status(401).json({ error: 'Unauthorized: secret invalid sau lipsa.' });
    }

    await fetchAndSaveRates();

    return res.json({ success: true });
  } catch (err) {
    console.error('Eroare in /api/fetch-rates:', err);
    return res.status(500).json({ error: 'Actualizarea cursului a esuat' });
  }
});

/**
 * GET /api/macro/yield-curve/status
 * Returneaza indicatorul compus de risc de recesiune (Recession Proximity Indicator),
 * regimul curent al curbei de randamente, metricile in bps si seriile recente.
 * Foloseste cache in memorie (TTL 6 ore) si fallback pe ultima stare valida/snapshot local.
 */
app.get('/api/macro/yield-curve/status', async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === 'true';
    const historyDays = req.query.days ? parseInt(req.query.days as string, 10) : undefined;

    const status = await getYieldCurveStatus(forceRefresh, historyDays);
    return res.json(status);
  } catch (err: any) {
    console.error('Eroare la /api/macro/yield-curve/status:', err);
    return res.status(500).json({
      error: 'Eroare la calcularea indicatorului de risc de recesiune.',
      message: err?.message || String(err),
    });
  }
});

/**
 * POST /api/macro/yield-curve/refresh
 * Forteaza actualizarea datelor de la FRED si recalcularea indicatorului.
 */
app.post('/api/macro/yield-curve/refresh', async (req, res) => {
  try {
    const historyDays = req.body?.days ? parseInt(req.body.days, 10) : undefined;
    const status = await getYieldCurveStatus(true, historyDays);
    return res.json(status);
  } catch (err: any) {
    console.error('Eroare la /api/macro/yield-curve/refresh:', err);
    return res.status(500).json({
      error: 'Eroare la actualizarea fortata a indicatorului de recesiune.',
      message: err?.message || String(err),
    });
  }
});

/**
 * GET /api/macro/central-banks/yields
 * Returneaza ratele curente, media inflatiei pe 12 luni si istoricul pe ultimele N luni (implicit 12)
 * pentru Fed, BCE si celelalte banci centrale majore (BoE, BoJ, SNB, BoC, RBA, BNR).
 */
app.get('/api/macro/central-banks/yields', async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === 'true';
    const rawMonths = req.query.months ? parseInt(req.query.months as string, 10) : 12;
    const months = Number.isFinite(rawMonths) && rawMonths > 0 ? Math.min(rawMonths, 36) : 12;

    const data = await getCentralBankYields(forceRefresh, months);
    return res.json(data);
  } catch (err: any) {
    console.error('Eroare la /api/macro/central-banks/yields:', err);
    return res.status(500).json({
      error: 'Eroare la preluarea randamentelor băncilor centrale.',
      message: err?.message || String(err),
    });
  }
});

/**
 * POST /api/macro/central-banks/yields/refresh
 * Forteaza actualizarea ratelor bancilor centrale si a inflatiei de la BIS.
 */
app.post('/api/macro/central-banks/yields/refresh', async (req, res) => {
  try {
    const rawMonths = req.body?.months ? parseInt(req.body.months, 10) : 12;
    const months = Number.isFinite(rawMonths) && rawMonths > 0 ? Math.min(rawMonths, 36) : 12;

    const data = await getCentralBankYields(true, months);
    return res.json(data);
  } catch (err: any) {
    console.error('Eroare la /api/macro/central-banks/yields/refresh:', err);
    return res.status(500).json({
      error: 'Eroare la actualizarea forțată a ratelor băncilor centrale.',
      message: err?.message || String(err),
    });
  }
});

/**
 * GET /api/watchlist/symbols
 * Returneaza catalogul complet de simboluri din watchlist.csv (normalizate si deduplicate).
 */
app.get('/api/watchlist/symbols', (_req, res) => {
  try {
    const symbols = loadWatchlistSymbols();
    return res.json({
      symbols,
      count: symbols.length,
    });
  } catch (err: any) {
    console.error('Eroare la /api/watchlist/symbols:', err);
    return res.status(500).json({
      error: 'Eroare la incarcarea simbolurilor din watchlist.csv',
      message: err?.message || String(err),
    });
  }
});

/**
 * GET /api/watchlist/search?q=AAPL
 * Cauta actiuni, ETF-uri si indici online (Yahoo Finance / Finnhub) pentru adaugare in watchlist.
 */
app.get('/api/watchlist/search', async (req, res) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const symbols = await searchMarketSymbols(q);
    return res.json({
      query: q.trim(),
      symbols,
      count: symbols.length,
    });
  } catch (err: any) {
    console.error('Eroare la /api/watchlist/search:', err);
    return res.status(500).json({
      error: 'Eroare la cautarea simbolurilor.',
      message: err?.message || String(err),
    });
  }
});

/**
 * GET /api/watchlist/quotes
 * Query: ?symbols=EMIM.AS,VWCE.DE,AAPL
 * Returneaza cotatiile curente cu Finnhub primary + Yahoo fallback + server-side caching.
 */
app.get('/api/watchlist/quotes', async (req, res) => {
  try {
    let symbolsToFetch: string[] = [];
    const querySymbols = req.query.symbols;

    if (typeof querySymbols === 'string' && querySymbols.trim()) {
      symbolsToFetch = querySymbols.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
    } else {
      // Daca nu se specifica simboluri, incarcam primele 10 din catalog
      const catalog = loadWatchlistSymbols();
      symbolsToFetch = catalog.slice(0, 10).map((s) => s.symbol);
    }

    const forceRefresh = req.query.refresh === 'true' || req.query.force === 'true';
    const quotes = await getQuotesForSymbols(symbolsToFetch, forceRefresh);
    return res.json({
      timestamp: new Date().toISOString(),
      quotes,
      total: Object.keys(quotes).length,
    });
  } catch (err: any) {
    console.error('Eroare la /api/watchlist/quotes:', err);
    return res.status(500).json({
      error: 'Eroare la obtinerea cotatiilor.',
      message: err?.message || String(err),
    });
  }
});

/**
 * GET /api/watchlist/history/:symbol
 * Query: ?range=1d&interval=5m&includeVolume=true
 * Returneaza lumanari/serii istorice pentru graficul activ.
 */
app.get('/api/watchlist/history/:symbol', async (req, res) => {
  try {
    const symbol = req.params.symbol;
    if (!symbol) {
      return res.status(400).json({ error: 'Parametrul symbol este obligatoriu.' });
    }

    const range = (req.query.range as string) || '1d';
    const interval = (req.query.interval as string) || '5m';
    const forceRefresh = req.query.refresh === 'true' || req.query.force === 'true';

    const includeVolume = req.query.includeVolume === 'true' && (range === '1d' || range === '5d');
    const includeEvents = range === '1mo' || range === '1y';
    const [history, volumeSummary, eventsData] = await Promise.all([
      fetchWatchlistCandles(symbol, range, interval, forceRefresh),
      includeVolume ? fetchWatchlistVolumeSummary(symbol, forceRefresh) : Promise.resolve(undefined),
      includeEvents ? getMarketEvents(symbol) : Promise.resolve(undefined),
    ]);
    const response: Record<string, any> = { ...history };
    if (includeVolume) response.volumeSummary = volumeSummary;
    if (eventsData && eventsData.events.length > 0) response.events = eventsData.events;
    return res.json(response);
  } catch (err: any) {
    console.error(`Eroare la /api/watchlist/history/${req.params.symbol}:`, err);
    return res.status(500).json({
      error: 'Eroare la obtinerea istoricului graficului.',
      message: err?.message || String(err),
    });
  }
});

/**
 * GET /api/watchlist/composite-score/:symbol
 * Query: ?refresh=true
 * Calculeaza scorul compus (0-100) din date fundamentale SEC EDGAR + indicatori tehnici Yahoo.
 */
app.get('/api/watchlist/composite-score/:symbol', async (req, res) => {
  try {
    const symbol = req.params.symbol;
    if (!symbol) {
      return res.status(400).json({ error: 'Parametrul symbol este obligatoriu.' });
    }

    const forceRefresh = req.query.refresh === 'true' || req.query.force === 'true';
    const scoreData = await getCompositeScore(symbol, forceRefresh);
    return res.json(scoreData);
  } catch (err: any) {
    console.error(`Eroare la /api/watchlist/composite-score/${req.params.symbol}:`, err);
    return res.status(500).json({
      error: 'Eroare la calcularea scorului compus.',
      message: err?.message || String(err),
    });
  }
});

/**
 * GET /api/global-signals
 * Returneaza evaluarea curenta a indicatorilor pietelor globale:
 * S&P 500, Nasdaq 100, Dow Jones, Nikkei 225 (CME & Osaka), TOPIX, Bursa Tokyo, USD/JPY,
 * impreuna cu impactul (POZITIV / NEUTRU / NEGATIV) si scorul agregat de sentiment.
 */
app.get('/api/global-signals', async (_req, res) => {
  try {
    const result = await evaluateGlobalSignals();
    return res.json(result);
  } catch (err: any) {
    console.error('Eroare la /api/global-signals:', err);
    return res.status(500).json({
      error: 'Eroare la evaluarea semnalelor pietelor globale.',
      message: err?.message || String(err),
    });
  }
});

/**
 * POST /api/trigger-global-signals-webhook & POST /api/global-signals/discord
 * Trimite sumarul si analiza pietelor globale pe canalul Discord #trading.
 * Poate primi optional { webhookUrl: string } in body sau query.
 */
const handleGlobalSignalsDiscord = async (req: express.Request, res: express.Response) => {
  try {
    const webhookUrl =
      req.body?.webhookUrl ||
      (req.query?.webhookUrl as string) ||
      process.env.DISCORD_TRADING_WEBHOOK_URL ||
      process.env.TRADING_WEBHOOK_URL ||
      process.env.DISCORD_WEBHOOK_URL;

    const alertRes = await sendGlobalSignalsDiscordAlert(webhookUrl);
    if (!alertRes.success) {
      return res.status(500).json({
        success: false,
        error: alertRes.error || 'Eroare la trimiterea notificarii pe Discord.',
      });
    }

    return res.json({
      success: true,
      message: 'Raportul semnalelor globale a fost trimis pe canalul #trading.',
      status: alertRes.status,
      result: alertRes.result,
    });
  } catch (err: any) {
    console.error('Eroare la trimiterea webhook-ului de semnale globale:', err);
    return res.status(500).json({
      error: 'Eroare la trimiterea alertei Discord.',
      message: err?.message || String(err),
    });
  }
};

app.post('/api/trigger-global-signals-webhook', handleGlobalSignalsDiscord);
app.post('/api/global-signals/discord', handleGlobalSignalsDiscord);

/**
 * GET /api/cron/global-signals
 * Endpoint dedicat pentru apeluri automate cron (ex: cron-job.org la ora 08:00).
 * Protejat prin CRON_SECRET.
 */
app.get('/api/cron/global-signals', async (req, res) => {
  try {
    const secretFromQuery = req.query.secret;
    const secretFromHeader = req.headers['x-cron-secret'];
    const providedSecret = secretFromQuery ?? secretFromHeader;

    if (CRON_SECRET && providedSecret !== CRON_SECRET) {
      return res.status(401).json({ error: 'Unauthorized: secret invalid sau lipsa.' });
    }

    const alertRes = await sendGlobalSignalsDiscordAlert();
    return res.json({
      success: alertRes.success,
      status: alertRes.status,
      error: alertRes.error,
      result: alertRes.result,
    });
  } catch (err: any) {
    console.error('Eroare in /api/cron/global-signals:', err);
    return res.status(500).json({ error: err?.message || String(err) });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// Multi-Favorite Lists (GitHub-backed)
// ═══════════════════════════════════════════════════════════════════════════

/**
 * GET /api/favorites/lists
 * Returns all favorite lists from the GitHub repo.
 */
app.get('/api/favorites/lists', async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === 'true' || req.query.force === 'true';
    const data = await getAllLists(forceRefresh);
    return res.json(data);
  } catch (err: any) {
    console.error('Eroare la /api/favorites/lists:', err);
    return res.status(500).json({
      error: 'Eroare la preluarea listelor de favorite.',
      message: err?.message || String(err),
    });
  }
});

/**
 * GET /api/favorites/lists/:listId
 * Returns a single favorite list by ID.
 */
app.get('/api/favorites/lists/:listId', async (req, res) => {
  try {
    const list = await getListById(req.params.listId);
    if (!list) {
      return res.status(404).json({ error: `Lista "${req.params.listId}" nu a fost gasita.` });
    }
    return res.json(list);
  } catch (err: any) {
    console.error(`Eroare la /api/favorites/lists/${req.params.listId}:`, err);
    return res.status(500).json({
      error: 'Eroare la preluarea listei.',
      message: err?.message || String(err),
    });
  }
});

/**
 * POST /api/favorites/lists
 * Creates a new favorite list.
 * Body: { name: string, symbols?: string[], pinned?: string[], icon?: string, color?: string }
 */
app.post('/api/favorites/lists', async (req, res) => {
  try {
    const { name, symbols, pinned, icon, color } = req.body ?? {};
    if (!name || typeof name !== 'string') {
      return res.status(400).json({ error: 'Campul "name" (string) este obligatoriu.' });
    }
    const newList = await createList({ name, symbols, pinned, icon, color });
    return res.status(201).json(newList);
  } catch (err: any) {
    console.error('Eroare la POST /api/favorites/lists:', err);
    return res.status(500).json({
      error: 'Eroare la crearea listei.',
      message: err?.message || String(err),
    });
  }
});

/**
 * PUT /api/favorites/lists/:listId
 * Updates an existing list's metadata, symbols, and/or pinned symbols.
 * Body: { name?: string, icon?: string, color?: string, symbols?: string[], pinned?: string[] }
 */
app.put('/api/favorites/lists/:listId', async (req, res) => {
  try {
    const { name, icon, color, symbols, pinned } = req.body ?? {};
    const updated = await updateList(req.params.listId, { name, icon, color, symbols, pinned });
    return res.json(updated);
  } catch (err: any) {
    if (err.message?.includes('not found')) {
      return res.status(404).json({ error: err.message });
    }
    console.error(`Eroare la PUT /api/favorites/lists/${req.params.listId}:`, err);
    return res.status(500).json({
      error: 'Eroare la actualizarea listei.',
      message: err?.message || String(err),
    });
  }
});

/**
 * DELETE /api/favorites/lists/:listId
 * Deletes a list by ID. Refuses to delete the default list.
 */
app.delete('/api/favorites/lists/:listId', async (req, res) => {
  try {
    await deleteList(req.params.listId);
    return res.json({ success: true, message: `Lista "${req.params.listId}" a fost stearsa.` });
  } catch (err: any) {
    if (err.message?.includes('not found')) {
      return res.status(404).json({ error: err.message });
    }
    if (err.message?.includes('Cannot delete')) {
      return res.status(400).json({ error: err.message });
    }
    console.error(`Eroare la DELETE /api/favorites/lists/${req.params.listId}:`, err);
    return res.status(500).json({
      error: 'Eroare la stergerea listei.',
      message: err?.message || String(err),
    });
  }
});

/**
 * POST /api/favorites/lists/:listId/symbols
 * Adds symbols to a list (deduplicating).
 * Body: { symbols: string[] }
 */
app.post('/api/favorites/lists/:listId/symbols', async (req, res) => {
  try {
    const { symbols } = req.body ?? {};
    if (!Array.isArray(symbols) || symbols.length === 0) {
      return res.status(400).json({ error: 'Campul "symbols" (string[]) este obligatoriu si nu poate fi gol.' });
    }
    const updated = await addSymbolsToList(req.params.listId, symbols);
    return res.json(updated);
  } catch (err: any) {
    if (err.message?.includes('not found')) {
      return res.status(404).json({ error: err.message });
    }
    console.error(`Eroare la POST /api/favorites/lists/${req.params.listId}/symbols:`, err);
    return res.status(500).json({
      error: 'Eroare la adaugarea simbolurilor.',
      message: err?.message || String(err),
    });
  }
});

/**
 * DELETE /api/favorites/lists/:listId/symbols
 * Removes symbols from a list.
 * Body: { symbols: string[] }
 */
app.delete('/api/favorites/lists/:listId/symbols', async (req, res) => {
  try {
    const { symbols } = req.body ?? {};
    if (!Array.isArray(symbols) || symbols.length === 0) {
      return res.status(400).json({ error: 'Campul "symbols" (string[]) este obligatoriu si nu poate fi gol.' });
    }
    const updated = await removeSymbolsFromList(req.params.listId, symbols);
    return res.json(updated);
  } catch (err: any) {
    if (err.message?.includes('not found')) {
      return res.status(404).json({ error: err.message });
    }
    console.error(`Eroare la DELETE /api/favorites/lists/${req.params.listId}/symbols:`, err);
    return res.status(500).json({
      error: 'Eroare la stergerea simbolurilor.',
      message: err?.message || String(err),
    });
  }
});

/**
 * PUT /api/favorites/default
 * Sets the default list.
 * Body: { listId: string }
 */
app.put('/api/favorites/default', async (req, res) => {
  try {
    const { listId } = req.body ?? {};
    if (!listId || typeof listId !== 'string') {
      return res.status(400).json({ error: 'Campul "listId" (string) este obligatoriu.' });
    }
    const data = await setDefaultList(listId);
    return res.json({ success: true, defaultListId: data.defaultListId });
  } catch (err: any) {
    if (err.message?.includes('not found')) {
      return res.status(404).json({ error: err.message });
    }
    console.error('Eroare la PUT /api/favorites/default:', err);
    return res.status(500).json({
      error: 'Eroare la setarea listei implicite.',
      message: err?.message || String(err),
    });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// Price & RSI Triggers (GitHub-backed + 10-min Scheduler)
// ═══════════════════════════════════════════════════════════════════════════

/**
 * GET /api/triggers
 * Returns all persisted price/RSI triggers.
 */
app.get('/api/triggers', async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === 'true' || req.query.force === 'true';
    const [triggers, config] = await Promise.all([
      getAllTriggers(forceRefresh),
      getTriggersConfigInfo(false),
    ]);
    return res.json({
      triggers: enrichTriggersWithMarketStatus(triggers),
      total: triggers.length,
      config,
    });
  } catch (err: any) {
    console.error('Eroare la GET /api/triggers:', err);
    return res.status(500).json({
      error: 'Eroare la preluarea triggerelor.',
      message: err?.message || String(err),
    });
  }
});

/**
 * PUT /api/triggers/config
 * Updates the GitHub-persisted default auto-rearm interval (in seconds).
 */
app.put('/api/triggers/config', async (req, res) => {
  try {
    const rawSeconds = Number(req.body?.defaultRearmIntervalSeconds);
    if (!Number.isFinite(rawSeconds) || rawSeconds <= 0) {
      return res.status(400).json({
        error: 'Campul "defaultRearmIntervalSeconds" trebuie sa fie un numar pozitiv.',
      });
    }
    const config = await updateTriggersDefaultRearmInterval(rawSeconds);
    return res.json({ config });
  } catch (err: any) {
    console.error('Eroare la PUT /api/triggers/config:', err);
    return res.status(500).json({
      error: 'Eroare la actualizarea configuratiei triggerelor.',
      message: err?.message || String(err),
    });
  }
});

/**
 * POST /api/triggers
 * Creates a new price/RSI trigger (persisted on GitHub).
 */
app.post('/api/triggers', async (req, res) => {
  try {
    const {
      symbol,
      name,
      currency,
      exchange,
      metric,
      valueMode,
      condition,
      targetValue,
      referenceValue,
      sendToDiscord,
      enabled,
      autoRearm,
      rearmIntervalSeconds,
      note,
    } = req.body ?? {};

    if (!symbol || typeof symbol !== 'string' || !symbol.trim()) {
      return res.status(400).json({ error: 'Campul "symbol" este obligatoriu.' });
    }
    if (metric !== 'price' && metric !== 'rsi') {
      return res.status(400).json({ error: 'Campul "metric" trebuie sa fie "price" sau "rsi".' });
    }
    if (valueMode !== 'absolute' && valueMode !== 'percentage') {
      return res.status(400).json({ error: 'Campul "valueMode" trebuie sa fie "absolute" sau "percentage".' });
    }
    if (condition !== 'above' && condition !== 'below') {
      return res.status(400).json({ error: 'Campul "condition" trebuie sa fie "above" sau "below".' });
    }
    const numericTarget = Number(targetValue);
    if (!Number.isFinite(numericTarget) || (valueMode === 'percentage' && numericTarget <= 0)) {
      return res.status(400).json({ error: 'Campul "targetValue" trebuie sa fie un numar valid.' });
    }

    const cleanSymbol = symbol.trim().toUpperCase();
    let resolvedName = typeof name === 'string' ? name.trim() : undefined;
    let resolvedCurrency = typeof currency === 'string' ? currency.trim() : undefined;
    let resolvedExchange = typeof exchange === 'string' ? exchange.trim() : undefined;
    let resolvedRef: number | null =
      typeof referenceValue === 'number' && Number.isFinite(referenceValue) ? referenceValue : null;

    // Fetch live quote if we need referenceValue for percentage mode or metadata
    if (
      (valueMode === 'percentage' && resolvedRef === null) ||
      !resolvedName ||
      !resolvedCurrency ||
      !resolvedExchange
    ) {
      try {
        const quotes = await getQuotesForSymbols([cleanSymbol], false);
        const q = quotes[cleanSymbol];
        if (q && typeof q.price === 'number' && q.price > 0) {
          if (!resolvedName && q.name) resolvedName = q.name;
          if (!resolvedCurrency && q.currency) resolvedCurrency = q.currency;
          if (!resolvedExchange && q.exchange) resolvedExchange = q.exchange;
          if (valueMode === 'percentage' && resolvedRef === null) {
            resolvedRef = metric === 'rsi' ? (q.rsi14 ?? null) : q.price;
          }
        }
      } catch {
        // Non-fatal if metadata lookup fails
      }
    }

    if (valueMode === 'percentage' && (resolvedRef === null || resolvedRef <= 0)) {
      return res.status(400).json({
        error: 'Nu s-a putut determina valoarea de referinta pentru triggerul procentual.',
      });
    }

    const created = await createTrigger({
      symbol: cleanSymbol,
      name: resolvedName,
      currency: resolvedCurrency,
      exchange: resolvedExchange,
      metric,
      valueMode,
      condition,
      targetValue: numericTarget,
      referenceValue: resolvedRef,
      sendToDiscord: sendToDiscord !== undefined ? Boolean(sendToDiscord) : true,
      enabled: enabled !== undefined ? Boolean(enabled) : true,
      autoRearm: autoRearm !== undefined ? Boolean(autoRearm) : false,
      rearmIntervalSeconds:
        rearmIntervalSeconds !== undefined && Number.isFinite(Number(rearmIntervalSeconds))
          ? Number(rearmIntervalSeconds)
          : undefined,
      note: typeof note === 'string' ? note : undefined,
    });

    return res.status(201).json(enrichTriggerWithMarketStatus(created));
  } catch (err: any) {
    console.error('Eroare la POST /api/triggers:', err);
    return res.status(500).json({
      error: 'Eroare la crearea triggerului.',
      message: err?.message || String(err),
    });
  }
});

/**
 * PUT /api/triggers/:id
 * Updates an existing trigger (enable/disable, Discord toggle, target, re-arm).
 */
app.put('/api/triggers/:id', async (req, res) => {
  try {
    const body = req.body ?? {};
    const updated = await updateTrigger(req.params.id, {
      metric: body.metric,
      valueMode: body.valueMode,
      condition: body.condition,
      targetValue: body.targetValue !== undefined ? Number(body.targetValue) : undefined,
      referenceValue: body.referenceValue,
      sendToDiscord: body.sendToDiscord,
      enabled: body.enabled,
      autoRearm: body.autoRearm,
      rearmIntervalSeconds:
        body.rearmIntervalSeconds !== undefined && Number.isFinite(Number(body.rearmIntervalSeconds))
          ? Number(body.rearmIntervalSeconds)
          : undefined,
      note: body.note,
      resetTriggered: Boolean(body.resetTriggered),
    });
    await scheduleNextAutoRearm();
    return res.json(enrichTriggerWithMarketStatus(updated));
  } catch (err: any) {
    if (err.message?.includes('not found')) {
      return res.status(404).json({ error: err.message });
    }
    console.error(`Eroare la PUT /api/triggers/${req.params.id}:`, err);
    return res.status(500).json({
      error: 'Eroare la actualizarea triggerului.',
      message: err?.message || String(err),
    });
  }
});

/**
 * DELETE /api/triggers/:id
 * Deletes a trigger by ID.
 */
app.delete('/api/triggers/:id', async (req, res) => {
  try {
    await deleteTrigger(req.params.id);
    return res.json({ success: true, id: req.params.id });
  } catch (err: any) {
    if (err.message?.includes('not found')) {
      return res.status(404).json({ error: err.message });
    }
    console.error(`Eroare la DELETE /api/triggers/${req.params.id}:`, err);
    return res.status(500).json({
      error: 'Eroare la stergerea triggerului.',
      message: err?.message || String(err),
    });
  }
});

/**
 * POST /api/triggers/check
 * Evaluates all enabled triggers immediately and returns summary + notifications.
 */
app.post('/api/triggers/check', async (req, res) => {
  try {
    const webhookUrl =
      (req.query.webhookUrl as string) ||
      req.body?.webhookUrl ||
      undefined;
    const summary = await checkAllTriggers({ forceRefresh: false, webhookUrl });
    return res.json(summary);
  } catch (err: any) {
    console.error('Eroare la POST /api/triggers/check:', err);
    return res.status(500).json({
      error: 'Eroare la verificarea triggerelor.',
      message: err?.message || String(err),
    });
  }
});

/**
 * GET /api/triggers/notifications?since=<ISO>
 * Returns recently fired trigger notifications for in-app client popups.
 */
app.get('/api/triggers/notifications', (req, res) => {
  const since = typeof req.query.since === 'string' ? req.query.since : undefined;
  const notifications = getRecentTriggerNotifications(since);
  return res.json({
    timestamp: new Date().toISOString(),
    notifications,
  });
});

/**
 * GET /api/cron/triggers
 * Cron-protected endpoint to evaluate triggers externally if needed.
 */
app.get('/api/cron/triggers', async (req, res) => {
  try {
    const secretFromQuery = req.query.secret;
    const secretFromHeader = req.headers['x-cron-secret'];
    const providedSecret = secretFromQuery ?? secretFromHeader;

    if (CRON_SECRET && providedSecret !== CRON_SECRET) {
      return res.status(401).json({ error: 'Unauthorized: secret invalid sau lipsa.' });
    }

    const summary = await checkAllTriggers({ forceRefresh: false });
    return res.json(summary);
  } catch (err: any) {
    console.error('Eroare la GET /api/cron/triggers:', err);
    return res.status(500).json({ error: err?.message || String(err) });
  }
});

/**
 * GET /api/system/health
 * Returnează starea surselor de date (Yahoo, iTick, BNR, FRED, BIS, SEC EDGAR, GitHub)
 * și statusul scheduler-elor (10m trigger check, 08:00 Global Signals, 13:00 BNR fetch).
 */
app.get('/api/system/health', (_req, res) => {
  return res.json(getSystemHealthSnapshot());
});

/**
 * GET /api/calendar?symbols=AAPL,NVDA&days=45&corporate=true
 * Returnează calendarul unificat: decizii bănci centrale (BNR, BCE, Fed),
 * countdown-uri CPI/NFP și date viitoare ex-dividend/earnings.
 */
app.get('/api/calendar', async (req, res) => {
  try {
    const rawSymbols = typeof req.query.symbols === 'string' ? req.query.symbols : '';
    const daysRaw = typeof req.query.days === 'string' ? parseInt(req.query.days, 10) : 45;
    const daysAhead = Number.isFinite(daysRaw) ? daysRaw : 45;
    const includeCorporate = req.query.corporate !== 'false';

    let symbols = rawSymbols
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);

    if (symbols.length === 0 && includeCorporate) {
      try {
        const listsFile = await getAllLists(false);
        const defaultList =
          listsFile.lists.find((l) => l.id === listsFile.defaultListId) || listsFile.lists[0];
        if (defaultList?.symbols?.length) {
          symbols = defaultList.symbols.slice(0, 15);
        }
      } catch {
        // Fallback to DEFAULT_RSI_SYMBOLS if GitHub is unavailable
      }
      if (symbols.length === 0) {
        symbols = (process.env.DEFAULT_RSI_SYMBOLS || '')
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean);
      }
    }

    const calendar = await getMacroCalendar(symbols, { daysAhead, includeCorporate });
    return res.json(calendar);
  } catch (err: any) {
    console.error('Eroare la GET /api/calendar:', err);
    return res.status(500).json({ error: err?.message || String(err) });
  }
});

app.listen(PORT, () => {
  console.log(`Serverul ruleaza pe portul ${PORT}`);
  console.log(`[Auth] emailRoleStore loaded. Google OAuth PKCE: ON`);

  recordSchedulerNextRun('bnr_daily_fetch', getNextBucharestRunIso(13, 0, { weekdaysOnly: true }));

  // Pornim scheduler-ul automat pentru raportul matinal de la 08:00
  startGlobalSignalsScheduler();
  // Pornim scheduler-ul automat pentru verificarea triggerelor la fiecare 10 minute
  startTriggersScheduler();

  backfill10YearsIfNeeded()
    .then(() => backfillCurrentMonthIfNeeded())
    .then((result) => {
      if (result && result.backfilled) {
        console.log(`Backfill automat la pornire: ${result.addedDays} zile adaugate pentru ${result.month}`);
      }
    })
    .then(() => {
      console.log('Executam fetch-rates automat la pornire...');
      return fetchAndSaveRates();
    })
    .then((rates) => {
      console.log(`Fetch-rates rulat cu succes la pornire. Curs curent: EUR/RON: ${rates.eurRonBnr.toFixed(4)} | EUR/USD: ${rates.eurUsdYahoo.toFixed(4)}`);
    })
    .catch((err) => console.error('Eroare la initializarea datelor sau fetch-rates la pornire:', err));
});
