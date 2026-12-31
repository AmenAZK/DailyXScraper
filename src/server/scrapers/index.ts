import { BotSettings, MarketIndicator, RawTweet } from '../../shared/types.js';
import { RuntimeSecrets } from '../config.js';
import { scrapeWithApify } from './apifyScraper.js';
import { fetchLiveMarketPulse } from './marketDataScraper.js';
import { LogFn, scrapeWithPlaywright } from './playwrightScraper.js';
import { scrapePrimaryFeeds } from './primaryFeedsScraper.js';

export interface ScrapeResult {
  tweets: RawTweet[];
  marketPulse: MarketIndicator[];
  estimatedCostUsd: number;
}

/**
 * Runs X scraper (Apify/Playwright), $0 Primary Official/Wire Feeds (France/EU + Global),
 * and $0 Live Market Pulse IN PARALLEL so total ingestion stays ~15-20s while multiplying
 * raw signal quality and quantity 3x+.
 */
export async function runScrapers(
  settings: BotSettings,
  secrets: RuntimeSecrets,
  log: LogFn,
): Promise<ScrapeResult> {
  const merged = new Map<string, RawTweet>();
  let totalCost = 0;

  const xPromise = (async (): Promise<{ tweets: RawTweet[]; cost: number }> => {
    const xMap = new Map<string, RawTweet>();
    let cost = 0;

    if (settings.scraperMode === 'primary') {
      log('Scraper mode is "primary" ($0 Always-On Official + Google News FR/EN + HN + Live Markets — skipping Apify X).');
      return { tweets: [], cost: 0 };
    }

    if (settings.scraperMode === 'playwright' || settings.scraperMode === 'both') {
      const pwTweets = await scrapeWithPlaywright(settings, log);
      for (const t of pwTweets) xMap.set(t.id, t);
    }

    if (settings.scraperMode === 'apify' || settings.scraperMode === 'both') {
      const { tweets: apifyTweets, estimatedCostUsd } = await scrapeWithApify(
        settings,
        secrets.apifyToken,
        log,
      );
      cost += estimatedCostUsd;
      for (const t of apifyTweets) {
        if (!xMap.has(t.id)) xMap.set(t.id, t);
      }
    }

    return { tweets: Array.from(xMap.values()), cost };
  })();

  const primaryFeedsPromise = scrapePrimaryFeeds(settings, log).catch((err) => {
    log(
      `Primary feeds warning (${err instanceof Error ? err.message : String(err)}); continuing with X wire.`,
    );
    return { items: [] as RawTweet[], nationalCount: 0, internationalCount: 0 };
  });

  const marketPulsePromise =
    settings.enableMarketData === false
      ? Promise.resolve([] as MarketIndicator[])
      : fetchLiveMarketPulse(log).catch((err) => {
          log(
            `Market pulse warning (${err instanceof Error ? err.message : String(err)}); continuing without live charts.`,
          );
          return [] as MarketIndicator[];
        });

  // Execute X scrape, primary feeds, and market pulse concurrently!
  const [xOutcome, primaryOutcome, marketPulse] = await Promise.all([
    xPromise.catch((err) => {
      // If X fails completely but primary feeds succeed, don't lose primary feeds — rethrow only if both empty
      return { error: err as Error, tweets: [] as RawTweet[], cost: 0 };
    }),
    primaryFeedsPromise,
    marketPulsePromise,
  ]);

  if ('error' in xOutcome && xOutcome.error) {
    if (primaryOutcome.items.length === 0) {
      throw xOutcome.error;
    }
    log(
      `X scraper error (${xOutcome.error.message}) — gracefully continuing with ${primaryOutcome.items.length} official/wire primary feed items!`,
    );
  } else {
    totalCost += xOutcome.cost;
    for (const t of xOutcome.tweets) merged.set(t.id, t);
  }

  for (const item of primaryOutcome.items) {
    if (!merged.has(item.id)) {
      merged.set(item.id, item);
    }
  }

  return {
    tweets: Array.from(merged.values()),
    marketPulse,
    estimatedCostUsd: Number(totalCost.toFixed(4)),
  };
}
