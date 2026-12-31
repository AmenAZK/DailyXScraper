import path from 'node:path';
import fs from 'node:fs';
import dotenv from 'dotenv';
import {
  AIProviderMode,
  ApifyCostEstimate,
  BeatPresets,
  BotSettings,
  DEFAULT_CATEGORIES,
  ScraperMode,
} from '../shared/types.js';

export const DEFAULT_APIFY_ACTOR_ID = 'scrape.badger/twitter-tweets-scraper';

export const CURATED_BEAT_FEEDS: Record<
  keyof BeatPresets,
  { label: string; handles: string[]; searchTerms: string[] }
> = {
  franceNational: {
    label: 'France & EU National Desk (FR)',
    handles: [
      'afpfr',
      'LesEchos',
      'lemondefr',
      'publicsenat',
      'viepubliquefr',
      'INSEE_fr',
      'banquedefrance',
      'L_Assemblee',
    ],
    searchTerms: [
      '("Journal officiel" OR "décret" OR "entre en vigueur" OR "49.3" OR "PLF" OR "impôt" OR "taxe" OR "OAT" OR "CAC 40" OR "Sénat" OR "Assemblée nationale" OR "INSEE") min_faves:35 lang:fr',
    ],
  },
  policyLaws: {
    label: 'Laws, Decrees & Shadow-Dump Policy',
    handles: [
      'Reuters',
      'AP',
      'politico',
      'POLITICOEurope',
      'unusual_whales',
      'disclosetv',
      'Polymarket',
      'WSJ',
      'FT',
    ],
    searchTerms: [
      '("new law" OR "takes effect" OR "signed into law" OR "quietly passed" OR "executive order" OR "parliament passed" OR "decree" OR "legislation" OR "tax takes effect" OR "regulation takes effect") min_faves:120 lang:en',
      '("ban takes effect" OR "effective January" OR "effective Jan" OR "digital ID" OR "surveillance bill" OR "capital controls" OR "court ruled" OR "supreme court" OR "regulatory crackdown") min_faves:120 lang:en',
    ],
  },
  economics: {
    label: 'Economics, Macro & Market Shocks',
    handles: [
      'KobeissiLetter',
      'DeItaone',
      'FirstSquawk',
      'LiveSquawk',
      'NickTimiraos',
      'unusual_whales',
      'FT',
      'business',
      'WSJ',
      'zerohedge',
      'elerianm',
    ],
    searchTerms: [
      '(yield OR treasury OR Fed OR "central bank" OR tariff OR tariffs OR inflation OR oil OR gold OR Nasdaq OR "S&P" OR selloff OR liquidity OR "rate cut" OR "rate hike" OR devaluation) min_faves:180 lang:en',
    ],
  },
  geopolitics: {
    label: 'Geopolitics & Country Political Events',
    handles: [
      'Reuters',
      'Osinttechnical',
      'Faytuks',
      'ianbremmer',
      'Conflicts',
      'disclosetv',
      'spectatorindex',
    ],
    searchTerms: [
      '(sanctions OR ceasefire OR strikes OR military OR NATO OR treaty OR "state of emergency" OR "martial law" OR parliament OR protest OR border OR summit OR embargo OR "trade war") min_faves:200 lang:en',
    ],
  },
  ai: {
    label: 'AI Industry & Tech Policy',
    handles: [
      'OpenAI',
      'AnthropicAI',
      'GoogleDeepMind',
      'xai',
      'sama',
      'karpathy',
      'ylecun',
      'DrJimFan',
      'demishassabis',
      'huggingface',
      'swyx',
      'AravSrinivas',
    ],
    searchTerms: [
      '(OpenAI OR Anthropic OR DeepSeek OR Gemini OR Claude OR NVIDIA OR "export controls" OR "AI regulation" OR "open weights") min_faves:300 lang:en',
    ],
  },
  internetCulture: {
    label: 'Internet Culture & Viral Slop',
    handles: ['Dexerto', 'DramaAlert', 'FearedBuck', 'kirawontmiss'],
    searchTerms: [
      '(clavicular OR sneako OR "Kick streamer" OR "Twitch drama" OR "YouTube drama" OR "viral clip") min_faves:250 lang:en',
    ],
  },
};

dotenv.config();

export const PROJECT_ROOT = process.cwd();
export const DATA_DIR = process.env.DAILY_SIGNAL_DATA_DIR
  ? path.resolve(process.env.DAILY_SIGNAL_DATA_DIR)
  : path.join(PROJECT_ROOT, 'data');
export const DB_PATH = path.join(DATA_DIR, 'daily-signal.db');
export const DB_SNAPSHOT_PATH = path.join(DATA_DIR, 'snapshot.db');
export const PLAYWRIGHT_PROFILE_DIR = path.join(DATA_DIR, 'playwright-profile');
export const PLAYWRIGHT_SESSION_MARKER = path.join(DATA_DIR, 'playwright-session.json');

export function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export const PORT = Number(process.env.PORT || 3847);
export const HOST = process.env.HOST || '127.0.0.1';

function parseCsvList(value: string | undefined, fallback: string[]): string[] {
  if (!value || !value.trim()) return fallback;
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function parsePipeList(value: string | undefined, fallback: string[]): string[] {
  if (!value || !value.trim()) return fallback;
  return value
    .split('||')
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseScraperMode(val: string | undefined): ScraperMode {
  if (val === 'primary' || val === 'apify' || val === 'both' || val === 'playwright') return val;
  return 'primary';
}

function parseAiProvider(val: string | undefined): AIProviderMode {
  if (
    val === 'auto' ||
    val === 'gemini' ||
    val === 'openai' ||
    val === 'anthropic' ||
    val === 'ollama' ||
    val === 'heuristic'
  ) {
    return val;
  }
  return 'auto';
}

function parseTabs(val: string | undefined): ('following' | 'for_you')[] {
  const parts = parseCsvList(val, ['following', 'for_you']);
  const valid = parts.filter(
    (p): p is 'following' | 'for_you' => p === 'following' || p === 'for_you',
  );
  return valid.length > 0 ? valid : ['following', 'for_you'];
}

export function getDefaultSettings(): BotSettings {
  return {
    publicationName: process.env.PUBLICATION_NAME || 'The Daily Signal',
    publicationTagline:
      process.env.PUBLICATION_TAGLINE || 'Automated X Intelligence & AI Journalism Desk',
    scraperMode: parseScraperMode(process.env.SCRAPER_MODE),
    playwrightHeadless: process.env.PLAYWRIGHT_HEADLESS !== 'false',
    playwrightTabs: parseTabs(process.env.PLAYWRIGHT_TABS),
    playwrightMaxTweets: Math.max(20, Number(process.env.PLAYWRIGHT_MAX_TWEETS || 120)),
    playwrightScrollRounds: Math.max(3, Number(process.env.PLAYWRIGHT_SCROLL_ROUNDS || 18)),
    playwrightListUrls: parseCsvList(process.env.PLAYWRIGHT_LIST_URLS, []),
    apifyActorId: process.env.APIFY_ACTOR_ID || DEFAULT_APIFY_ACTOR_ID,
    apifyMaxItems: Math.max(40, Number(process.env.APIFY_MAX_ITEMS || 120)),
    apifyMyHandle: (process.env.APIFY_MY_HANDLE || '').replace(/^@/, '').trim(),
    apifyPersonalOnly: process.env.APIFY_PERSONAL_ONLY === 'true',
    apifyUrls: parseCsvList(process.env.APIFY_URLS, [
      ...CURATED_BEAT_FEEDS.policyLaws.handles.slice(0, 6),
      ...CURATED_BEAT_FEEDS.economics.handles.slice(0, 6),
      ...CURATED_BEAT_FEEDS.geopolitics.handles.slice(0, 5),
      ...CURATED_BEAT_FEEDS.ai.handles.slice(0, 6),
    ]),
    apifySearchTerms: parsePipeList(process.env.APIFY_SEARCH_TERMS, [
      ...CURATED_BEAT_FEEDS.policyLaws.searchTerms,
      ...CURATED_BEAT_FEEDS.economics.searchTerms,
      ...CURATED_BEAT_FEEDS.geopolitics.searchTerms,
      ...CURATED_BEAT_FEEDS.ai.searchTerms,
    ]),
    beatPresets: {
      franceNational: true,
      policyLaws: true,
      economics: true,
      geopolitics: true,
      ai: true,
      internetCulture: false,
    },
    homeCountry: (process.env.HOME_COUNTRY || 'FR').toUpperCase(),
    enablePrimaryFeeds: process.env.ENABLE_PRIMARY_FEEDS !== 'false',
    enableMarketData: process.env.ENABLE_MARKET_DATA !== 'false',
    filterDistractionNoise: process.env.FILTER_DISTRACTION_NOISE !== 'false',
    enableFactCheckGate: process.env.ENABLE_FACT_CHECK_GATE !== 'false',
    strictFactCheck: process.env.STRICT_FACT_CHECK !== 'false',
    schedulerEnabled: process.env.SCHEDULER_ENABLED !== 'false',
    scrapeCron: process.env.SCRAPE_CRON || '0 */6 * * *',
    autoExportStatic: process.env.AUTO_EXPORT_STATIC !== 'false',
    aiProvider: parseAiProvider(process.env.AI_PROVIDER),
    geminiModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
    openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
    openaiBaseUrl: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
    anthropicModel: process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-20250514',
    ollamaBaseUrl: process.env.OLLAMA_BASE_URL || 'http://localhost:11434',
    ollamaModel: process.env.OLLAMA_MODEL || 'llama3.1',
    editorialFocus:
      process.env.EDITORIAL_FOCUS ||
      'Quietly passed laws & Jan 1 effective-date regulations, major country-level economic & political events, bond yields/tariffs/central banks/market shocks, geopolitics & sanctions, and frontier AI industry moves — aggressively filtering out holiday/New Year distraction fluff',
    categories: DEFAULT_CATEGORIES,
    lookbackHours: 24,
  };
}

/**
 * In CI (or when ENV_OVERRIDES_DB=true), explicitly configured workflow env vars
 * must override stale runtime values stored in SQLite's bot_settings row while
 * preserving user-synced data like apifyUrls and categories.
 */
export function getCiEnvSettingsOverrides(): Partial<BotSettings> {
  if (process.env.CI !== 'true' && process.env.ENV_OVERRIDES_DB !== 'true') {
    return {};
  }
  const overrides: Partial<BotSettings> = {};
  if (process.env.SCRAPER_MODE?.trim()) {
    overrides.scraperMode = parseScraperMode(process.env.SCRAPER_MODE.trim());
  }
  if (process.env.APIFY_ACTOR_ID?.trim()) {
    overrides.apifyActorId = process.env.APIFY_ACTOR_ID.trim();
  }
  if (process.env.APIFY_MAX_ITEMS?.trim()) {
    const parsed = Number(process.env.APIFY_MAX_ITEMS.trim());
    if (Number.isFinite(parsed) && parsed >= 20) {
      overrides.apifyMaxItems = Math.round(parsed);
    }
  }
  if (process.env.APIFY_MY_HANDLE?.trim()) {
    overrides.apifyMyHandle = process.env.APIFY_MY_HANDLE.replace(/^@/, '').trim();
  }
  if (process.env.APIFY_PERSONAL_ONLY === 'true' || process.env.APIFY_PERSONAL_ONLY === 'false') {
    overrides.apifyPersonalOnly = process.env.APIFY_PERSONAL_ONLY === 'true';
  }
  if (
    process.env.FILTER_DISTRACTION_NOISE === 'true' ||
    process.env.FILTER_DISTRACTION_NOISE === 'false'
  ) {
    overrides.filterDistractionNoise = process.env.FILTER_DISTRACTION_NOISE === 'true';
  }
  if (process.env.EDITORIAL_FOCUS?.trim()) {
    overrides.editorialFocus = process.env.EDITORIAL_FOCUS.trim();
  }
  if (process.env.HOME_COUNTRY?.trim()) {
    overrides.homeCountry = process.env.HOME_COUNTRY.trim().toUpperCase();
  }
  if (
    process.env.ENABLE_PRIMARY_FEEDS === 'true' ||
    process.env.ENABLE_PRIMARY_FEEDS === 'false'
  ) {
    overrides.enablePrimaryFeeds = process.env.ENABLE_PRIMARY_FEEDS === 'true';
  }
  if (
    process.env.ENABLE_MARKET_DATA === 'true' ||
    process.env.ENABLE_MARKET_DATA === 'false'
  ) {
    overrides.enableMarketData = process.env.ENABLE_MARKET_DATA === 'true';
  }
  if (
    process.env.BEAT_INTERNET_CULTURE === 'true' ||
    process.env.BEAT_INTERNET_CULTURE === 'false'
  ) {
    overrides.beatPresets = {
      franceNational: true,
      policyLaws: true,
      economics: true,
      geopolitics: true,
      ai: true,
      internetCulture: process.env.BEAT_INTERNET_CULTURE === 'true',
    };
  }
  if (process.env.AI_PROVIDER?.trim()) {
    overrides.aiProvider = parseAiProvider(process.env.AI_PROVIDER.trim());
  }
  if (process.env.GEMINI_MODEL?.trim()) {
    overrides.geminiModel = process.env.GEMINI_MODEL.trim();
  }
  if (process.env.OPENAI_MODEL?.trim()) {
    overrides.openaiModel = process.env.OPENAI_MODEL.trim();
  }
  if (process.env.OPENAI_BASE_URL?.trim()) {
    overrides.openaiBaseUrl = process.env.OPENAI_BASE_URL.trim();
  }
  if (process.env.ANTHROPIC_MODEL?.trim()) {
    overrides.anthropicModel = process.env.ANTHROPIC_MODEL.trim();
  }
  if (process.env.ENABLE_FACT_CHECK_GATE === 'true' || process.env.ENABLE_FACT_CHECK_GATE === 'false') {
    overrides.enableFactCheckGate = process.env.ENABLE_FACT_CHECK_GATE === 'true';
  }
  if (process.env.STRICT_FACT_CHECK === 'true' || process.env.STRICT_FACT_CHECK === 'false') {
    overrides.strictFactCheck = process.env.STRICT_FACT_CHECK === 'true';
  }
  if (process.env.AUTO_EXPORT_STATIC === 'true' || process.env.AUTO_EXPORT_STATIC === 'false') {
    overrides.autoExportStatic = process.env.AUTO_EXPORT_STATIC === 'true';
  }
  return overrides;
}

export interface RuntimeSecrets {
  apifyToken: string;
  geminiApiKey: string;
  openaiApiKey: string;
  anthropicApiKey: string;
}

function sanitizeSecret(raw: string | undefined, envVarName: string): string {
  if (!raw) return '';
  let val = raw.trim();
  const prefixRe = new RegExp(`^${envVarName}\\s*=\\s*`, 'i');
  val = val.replace(prefixRe, '').trim();
  if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

export function getEnvSecrets(): RuntimeSecrets {
  return {
    apifyToken: sanitizeSecret(process.env.APIFY_TOKEN, 'APIFY_TOKEN'),
    geminiApiKey: sanitizeSecret(process.env.GEMINI_API_KEY, 'GEMINI_API_KEY'),
    openaiApiKey: sanitizeSecret(process.env.OPENAI_API_KEY, 'OPENAI_API_KEY'),
    anthropicApiKey: sanitizeSecret(process.env.ANTHROPIC_API_KEY, 'ANTHROPIC_API_KEY'),
  };
}

export function estimateRunsPerDayFromCron(cronExpr: string): number {
  const parts = cronExpr.trim().split(/\s+/);
  if (parts.length < 5) return 6;
  const [minPart, hourPart] = parts;

  // e.g. "*/30 * * * *"
  if (minPart.startsWith('*/') && hourPart === '*') {
    const step = Math.max(1, Number(minPart.slice(2)) || 60);
    return (24 * 60) / step;
  }
  // e.g. "0 */4 * * *"
  if (hourPart.startsWith('*/')) {
    const step = Math.max(1, Number(hourPart.slice(2)) || 4);
    return 24 / step;
  }
  if (hourPart === '*') {
    return 24;
  }
  if (hourPart.includes(',')) {
    return hourPart.split(',').filter(Boolean).length;
  }
  return 1;
}

export function calculateApifyCostEstimate(
  actorId: string,
  maxItems: number,
  cronExpr: string,
): ApifyCostEstimate {
  const isScweet = actorId.toLowerCase().includes('scweet');
  const isApidojo = actorId.toLowerCase().includes('apidojo');
  // Verified Apify Store FREE-tier pricing:
  // - scrape.badger/twitter-tweets-scraper: $0 start, $0.00015/tweet ($0.15 / 1,000 tweets)
  // - altimis/scweet: $0.006 start + $0.0003/row (NOTE: hard 1,000-tweet free-plan lifetime cap)
  // - apidojo/tweet-scraper: $0 start + $0.0004/tweet
  const pricePerStartUsd = isScweet ? 0.006 : 0;
  const pricePerRowUsd = isScweet ? 0.0003 : isApidojo ? 0.0004 : 0.00015;
  const minItems = isScweet ? 100 : 20;
  const effectiveMaxItems = Math.max(minItems, Math.round(maxItems || 120));
  const runsPerDay = estimateRunsPerDayFromCron(cronExpr);
  const costPerRunUsd = Number(
    (pricePerStartUsd + effectiveMaxItems * pricePerRowUsd).toFixed(4),
  );
  const dailyCostUsd = Number((costPerRunUsd * runsPerDay).toFixed(3));
  const monthlyCostUsd = Number((dailyCostUsd * 30).toFixed(2));
  const freeTierCreditUsd = 5;

  return {
    actorId,
    pricePerStartUsd,
    pricePerRowUsd,
    effectiveMaxItems,
    runsPerDay,
    costPerRunUsd,
    dailyCostUsd,
    monthlyCostUsd,
    fitsInFreeTier: monthlyCostUsd <= freeTierCreditUsd,
    freeTierCreditUsd,
  };
}

export function hasPlaywrightSession(): boolean {
  if (fs.existsSync(PLAYWRIGHT_SESSION_MARKER)) return true;
  if (fs.existsSync(PLAYWRIGHT_PROFILE_DIR)) {
    try {
      const files = fs.readdirSync(PLAYWRIGHT_PROFILE_DIR);
      return files.length > 0;
    } catch {
      return false;
    }
  }
  return false;
}
