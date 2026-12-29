import { BotSettings, RawTweet } from '../../shared/types.js';
import { RuntimeSecrets } from '../config.js';
import { scrapeWithApify } from './apifyScraper.js';
import { LogFn, scrapeWithPlaywright } from './playwrightScraper.js';

export interface ScrapeResult {
  tweets: RawTweet[];
  estimatedCostUsd: number;
}

export async function runScrapers(
  settings: BotSettings,
  secrets: RuntimeSecrets,
  log: LogFn,
): Promise<ScrapeResult> {
  const merged = new Map<string, RawTweet>();
  let totalCost = 0;

  if (settings.scraperMode === 'playwright' || settings.scraperMode === 'both') {
    const pwTweets = await scrapeWithPlaywright(settings, log);
    for (const t of pwTweets) merged.set(t.id, t);
  }

  if (settings.scraperMode === 'apify' || settings.scraperMode === 'both') {
    const { tweets: apifyTweets, estimatedCostUsd } = await scrapeWithApify(
      settings,
      secrets.apifyToken,
      log,
    );
    totalCost += estimatedCostUsd;
    for (const t of apifyTweets) {
      if (!merged.has(t.id)) {
        merged.set(t.id, t);
      }
    }
  }

  return {
    tweets: Array.from(merged.values()),
    estimatedCostUsd: Number(totalCost.toFixed(4)),
  };
}
