import { MarketIndicator, MarketSeriesPoint, Story, StoryChart } from '../../shared/types.js';
import { LogFn } from './playwrightScraper.js';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface MarketSymbolDef {
  symbol: string;
  label: string;
  unit: string;
  category: MarketIndicator['category'];
  tvSymbol: string;
  matchRe: RegExp;
}

export const TRACKED_MARKET_SYMBOLS: MarketSymbolDef[] = [
  {
    symbol: '^FCHI',
    label: 'CAC 40 (France)',
    unit: 'pts',
    category: 'equity',
    tvSymbol: 'EURONEXT:PX1',
    matchRe: /\b(cac\s?40|bourse de paris|euronext paris|france.*equit|french stocks|économie française|oat)\b/i,
  },
  {
    symbol: '^TNX',
    label: 'US 10Y Yield',
    unit: '%',
    category: 'rates',
    tvSymbol: 'TVC:US10Y',
    matchRe: /\b(10-?year|10y|treasury|yield|bond|fed |federal reserve|fomc|rate cut|rate hike|interest rate|inflation|cpi|deficit|oat)\b/i,
  },
  {
    symbol: 'BZ=F',
    label: 'Brent Crude Oil',
    unit: '$/bbl',
    category: 'commodity',
    tvSymbol: 'TVC:UKOIL',
    matchRe: /\b(oil|brent|crude|opec|iran|strait of hormuz|energy price|gasoline|pétrole|carburant)\b/i,
  },
  {
    symbol: '^NDX',
    label: 'Nasdaq 100',
    unit: 'pts',
    category: 'equity',
    tvSymbol: 'NASDAQ:NDX',
    matchRe: /\b(nasdaq|big tech|nvidia|semiconductor|chip|ai stocks|openai|anthropic|google|microsoft|apple|meta)\b/i,
  },
  {
    symbol: '^GSPC',
    label: 'S&P 500',
    unit: 'pts',
    category: 'equity',
    tvSymbol: 'SP:SPX',
    matchRe: /\b(s&p\s?500|wall street|us stocks|equities|tariff|tariffs|recession|gdp|market selloff)\b/i,
  },
  {
    symbol: 'EURUSD=X',
    label: 'EUR / USD',
    unit: '$',
    category: 'fx',
    tvSymbol: 'FX:EURUSD',
    matchRe: /\b(euro|eur\/usd|ecb|bce|eurozone|zone euro|dollar|forex|currency|devaluation)\b/i,
  },
  {
    symbol: 'GC=F',
    label: 'Gold',
    unit: '$/oz',
    category: 'commodity',
    tvSymbol: 'TVC:GOLD',
    matchRe: /\b(gold|bullion|precious metal|safe haven|or |central bank reserve)\b/i,
  },
  {
    symbol: 'BTC-USD',
    label: 'Bitcoin',
    unit: '$',
    category: 'crypto',
    tvSymbol: 'BITSTAMP:BTCUSD',
    matchRe: /\b(bitcoin|btc|crypto|cryptocurrency|stablecoin|cbdc|digital asset|blockchain)\b/i,
  },
  {
    symbol: '^VIX',
    label: 'VIX Volatility',
    unit: 'pts',
    category: 'volatility',
    tvSymbol: 'TVC:VIX',
    matchRe: /\b(volatility|vix|panic|crash|selloff|market fear|tail risk)\b/i,
  },
];

function pctChange(current: number, prev: number): number {
  if (!prev || !Number.isFinite(prev) || !Number.isFinite(current)) return 0;
  return Number((((current - prev) / prev) * 100).toFixed(2));
}

async function fetchOneMarketSeries(def: MarketSymbolDef): Promise<MarketIndicator | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(def.symbol)}?range=3mo&interval=1d`;
    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT },
      signal: controller.signal,
    });
    if (!res.ok) return null;

    const json = (await res.json()) as {
      chart?: {
        result?: Array<{
          meta?: { regularMarketPrice?: number; regularMarketTime?: number };
          timestamp?: number[];
          indicators?: { quote?: Array<{ close?: Array<number | null> }> };
        }>;
      };
    };

    const result = json.chart?.result?.[0];
    if (!result) return null;

    const timestamps = result.timestamp || [];
    const closes = result.indicators?.quote?.[0]?.close || [];
    const points: MarketSeriesPoint[] = [];

    for (let i = 0; i < Math.min(timestamps.length, closes.length); i++) {
      const val = closes[i];
      if (typeof val !== 'number' || !Number.isFinite(val)) continue;
      const iso = new Date(timestamps[i] * 1000).toISOString().slice(0, 10);
      points.push({ date: iso, value: Number(val.toFixed(def.symbol === 'EURUSD=X' ? 4 : 2)) });
    }

    if (points.length < 5) return null;

    const rawLatest = result.meta?.regularMarketPrice ?? points[points.length - 1].value;
    const price = Number(rawLatest.toFixed(def.symbol === 'EURUSD=X' ? 4 : 2));
    // Ensure final chart point reflects live price
    if (points[points.length - 1].value !== price) {
      points[points.length - 1] = { ...points[points.length - 1], value: price };
    }

    const prev1d = points[Math.max(0, points.length - 2)].value;
    const prev5d = points[Math.max(0, points.length - 6)].value;
    const prev1m = points[Math.max(0, points.length - 22)].value;

    const vals = points.map((p) => p.value);
    const high3m = Math.max(...vals);
    const low3m = Math.min(...vals);

    return {
      symbol: def.symbol,
      label: def.label,
      unit: def.unit,
      category: def.category,
      tvSymbol: def.tvSymbol,
      price,
      change1dPct: pctChange(price, prev1d),
      change5dPct: pctChange(price, prev5d),
      change1mPct: pctChange(price, prev1m),
      high3m,
      low3m,
      updatedAt: result.meta?.regularMarketTime
        ? new Date(result.meta.regularMarketTime * 1000).toISOString()
        : new Date().toISOString(),
      // Keep clean ~45 daily points so JSON stays lightweight while chart looks crisp
      points: points.slice(-45),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches live 3-month daily time-series for 9 macro, France/EU, equity, commodity & crypto
 * benchmarks in parallel (~2s, $0, zero API keys).
 */
export async function fetchLiveMarketPulse(log: LogFn): Promise<MarketIndicator[]> {
  const results = await Promise.all(TRACKED_MARKET_SYMBOLS.map(fetchOneMarketSeries));
  const valid = results.filter((x): x is MarketIndicator => Boolean(x));
  if (valid.length > 0) {
    const summary = valid
      .slice(0, 5)
      .map((m) => `${m.label}: ${m.price}${m.unit === '%' ? '%' : ''} (${m.change1dPct >= 0 ? '+' : ''}${m.change1dPct}%)`)
      .join(' | ');
    log(`Live Market Pulse ($0, ${valid.length}/9 series): ${summary}`);
  } else {
    log('Live Market Pulse skipped (market endpoints unavailable).');
  }
  return valid;
}

/**
 * Formats a compact grounded market context block for LLM prompts so the AI cites REAL prices
 * and picks valid symbols for StoryChart attachments.
 */
export function formatMarketContextForPrompt(indicators: MarketIndicator[]): string {
  if (indicators.length === 0) return 'No live market feed available.';
  return indicators
    .map(
      (m) =>
        `- ${m.symbol} (${m.label}): ${m.price} ${m.unit} | 1D: ${m.change1dPct >= 0 ? '+' : ''}${m.change1dPct}% | 5D: ${m.change5dPct >= 0 ? '+' : ''}${m.change5dPct}% | 1M: ${m.change1mPct >= 0 ? '+' : ''}${m.change1mPct}% | 3M Range: ${m.low3m}–${m.high3m}`,
    )
    .join('\n');
}

/**
 * Deterministically attaches REAL verified price series points to a story's deepAnalysis.chart
 * using either the LLM's requested `chartSymbol` OR entity regex matching.
 * Guarantees charts NEVER render hallucinated LLM numbers!
 */
export function resolveStoryChartFromMarketData(
  story: Story,
  indicators: MarketIndicator[],
  hint?: {
    symbol?: string;
    title?: string;
    interpretation?: string;
    keyLevelNote?: string;
  },
): StoryChart | undefined {
  if (indicators.length === 0) return undefined;

  const bySymbol = new Map(indicators.map((m) => [m.symbol.toUpperCase(), m]));
  let matched: MarketIndicator | undefined;

  if (hint?.symbol) {
    const clean = hint.symbol.trim().toUpperCase();
    matched = bySymbol.get(clean);
    if (!matched) {
      // Allow loose aliases like "US10Y", "BRENT", "CAC40", "SPX", "NDX", "BTC", "GOLD", "EURUSD", "VIX"
      const aliasMap: Record<string, string> = {
        US10Y: '^TNX',
        TNX: '^TNX',
        CAC40: '^FCHI',
        'CAC 40': '^FCHI',
        FCHI: '^FCHI',
        BRENT: 'BZ=F',
        UKOIL: 'BZ=F',
        OIL: 'BZ=F',
        SPX: '^GSPC',
        SP500: '^GSPC',
        GSPC: '^GSPC',
        NDX: '^NDX',
        NASDAQ: '^NDX',
        GOLD: 'GC=F',
        XAUUSD: 'GC=F',
        EURUSD: 'EURUSD=X',
        'EUR/USD': 'EURUSD=X',
        BTC: 'BTC-USD',
        BTCUSD: 'BTC-USD',
        BITCOIN: 'BTC-USD',
        VIX: '^VIX',
      };
      const mapped = aliasMap[clean];
      if (mapped) matched = bySymbol.get(mapped);
    }
  }

  // Fallback deterministic entity match only for Economics & Markets stories
  if (!matched && story.category === 'Economics & Markets') {
    const combined = `${story.headline} ${story.summary} ${story.tags.join(' ')}`;
    for (const def of TRACKED_MARKET_SYMBOLS) {
      if (def.matchRe.test(combined)) {
        matched = bySymbol.get(def.symbol.toUpperCase());
        if (matched) break;
      }
    }
  }

  if (!matched) return undefined;

  const dirWord = matched.change1mPct >= 0 ? 'up' : 'down';
  const defaultInterpretation = `${matched.label} is trading at ${matched.price} ${matched.unit} (${matched.change1dPct >= 0 ? '+' : ''}${matched.change1dPct}% today, ${dirWord} ${Math.abs(matched.change1mPct)}% over 1 month inside a 3-month range of ${matched.low3m}–${matched.high3m}).`;
  const defaultKeyLevel = `Watch the 3-month range boundaries (${matched.low3m} support / ${matched.high3m} resistance) for regime confirmation.`;

  return {
    symbol: matched.symbol,
    title: (hint?.title || `${matched.label} — 3-Month Trend`).trim(),
    unit: matched.unit,
    tvSymbol: matched.tvSymbol,
    interpretation: (hint?.interpretation || defaultInterpretation).trim(),
    keyLevelNote: (hint?.keyLevelNote || defaultKeyLevel).trim(),
    latestValue: matched.price,
    change1dPct: matched.change1dPct,
    change1mPct: matched.change1mPct,
    points: matched.points,
  };
}
