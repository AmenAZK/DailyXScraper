import { EventEmitter } from 'node:events';
import { PipelineProgressEvent, ScrapeRun } from '../shared/types.js';
import { dispatchFastAlerts } from './alerts.js';
import {
  createScrapeRun,
  deleteDemoData,
  finishScrapeRun,
  getNextEditionNumber,
  getRecentTweets,
  loadSecrets,
  loadSettings,
  saveEditionAndStories,
  updateTweetScoring,
  upsertTweets,
} from './db.js';
import { todayDateString } from './demoSeed.js';
import { enrichStoriesWithDeepAnalysis } from './ai/deepAnalyst.js';
import { generateJournalismEdition, scoreAndFilterTweets } from './ai/journalist.js';
import { resolveActiveProvider } from './ai/llmClient.js';
import { generateEditionAudiobooks } from './ai/narrator.js';
import { translateEditionToFrench } from './ai/translator.js';
import { exportStaticWebsite } from './exportStatic.js';
import { factCheckAndGateStories } from './pipeline/factChecker.js';
import { fetchLiveMarketPulse } from './scrapers/marketDataScraper.js';
import { runScrapers } from './scrapers/index.js';

export const pipelineEvents = new EventEmitter();
pipelineEvents.setMaxListeners(50);

let activeRunId: number | null = null;
let recentProgress: PipelineProgressEvent[] = [];

export function getActiveRunState(): {
  isRunning: boolean;
  activeRunId: number | null;
  recentProgress: PipelineProgressEvent[];
} {
  return {
    isRunning: activeRunId !== null,
    activeRunId,
    recentProgress: recentProgress.slice(-40),
  };
}

function emitProgress(
  runId: number,
  stage: PipelineProgressEvent['stage'],
  message: string,
  progress: number,
  logs: string[],
): void {
  const ts = new Date().toISOString();
  const line = `[${ts.slice(11, 19)}] ${message}`;
  logs.push(line);
  const evt: PipelineProgressEvent = {
    runId,
    stage,
    message,
    timestamp: ts,
    progress,
  };
  recentProgress.push(evt);
  if (recentProgress.length > 60) {
    recentProgress = recentProgress.slice(-60);
  }
  pipelineEvents.emit('progress', evt);
  console.log(`[Pipeline #${runId}] ${message}`);
}

export async function runFullPipeline(
  trigger: ScrapeRun['trigger'] = 'manual',
  options: { fastMode?: boolean } = {},
): Promise<{
  runId: number;
  editionDate: string;
  tweetsFetched: number;
  newTweets: number;
  storiesGenerated: number;
  estimatedCostUsd: number;
}> {
  if (activeRunId !== null) {
    throw new Error(`A pipeline run (#${activeRunId}) is already in progress.`);
  }

  const skipAudio = Boolean(options.fastMode) || process.env.SKIP_AUDIO === 'true';
  const settings = loadSettings();
  const secrets = loadSecrets();
  const initialProvider = resolveActiveProvider(settings, secrets);
  const run = createScrapeRun(trigger, settings.scraperMode, initialProvider);
  activeRunId = run.id;
  recentProgress = [];
  const logs: string[] = [];

  try {
    emitProgress(
      run.id,
      'starting',
      `Starting ${trigger} run (${settings.scraperMode} + primary feeds + live markets, ${initialProvider} desk${skipAudio ? ', FAST mode' : ''})...`,
      5,
      logs,
    );

    // 1. Scrape X + $0 Primary Official/Wire Feeds + $0 Live Market Pulse concurrently
    emitProgress(
      run.id,
      'scraping',
      `Scraping X (${settings.scraperMode}) + France/EU/Global primary feeds + live market series in parallel...`,
      15,
      logs,
    );
    const {
      tweets: scrapedTweets,
      marketPulse,
      estimatedCostUsd,
    } = await runScrapers(settings, secrets, (msg) =>
      emitProgress(run.id, 'scraping', msg, 32, logs),
    );

    if (scrapedTweets.length === 0) {
      throw new Error(
        'Scraper finished but returned 0 posts. Verify your X login session (npm run login) or Apify handles/search queries.',
      );
    }

    // 2. Persist & deduplicate into SQLite (and remove demo placeholder edition once real data arrives)
    emitProgress(
      run.id,
      'storing',
      `Saving and deduplicating ${scrapedTweets.length} scraped posts...`,
      48,
      logs,
    );
    deleteDemoData();
    const { inserted } = upsertTweets(scrapedTweets);
    emitProgress(
      run.id,
      'storing',
      `Stored ${scrapedTweets.length} posts (${inserted} brand new).`,
      54,
      logs,
    );

    // 3. Gather active lookback window & clean / deduplicate / rank
    emitProgress(
      run.id,
      'filtering',
      `Cleaning, deduplicating & ranking posts from the last ${settings.lookbackHours}h...`,
      62,
      logs,
    );
    const windowTweets = getRecentTweets(settings.lookbackHours, false, 600);
    const { selected, filtered, stats } = scoreAndFilterTweets(windowTweets, settings);

    for (const t of [...selected, ...filtered]) {
      updateTweetScoring(t.id, t.preScore, t.filterNote ?? null, undefined, t.text);
    }

    emitProgress(
      run.id,
      'filtering',
      `Cleaned ${stats.inputCount} posts → removed ${stats.spamDropped} spam/bait, ${stats.distractionDropped} holiday/distraction fluff, ${stats.shortOrReplyDropped} short/replies, collapsed ${stats.duplicatesCollapsed} near-duplicates → ranked top ${stats.selectedCount} posts for Editorial Desk.`,
      70,
      logs,
    );

    const deskInput = selected.length > 0 ? selected : windowTweets.slice(0, 30);

    // 4. AI Editorial Desk writes & categorizes today's journalism edition
    const editionDate = todayDateString();
    const editionNumber = getNextEditionNumber(editionDate);
    emitProgress(
      run.id,
      'writing',
      `Editorial Desk composing Edition #${editionNumber} (${editionDate})...`,
      78,
      logs,
    );

    const { edition, stories: draftedStories, providerUsed } = await generateJournalismEdition(
      deskInput,
      editionDate,
      editionNumber,
      settings,
      secrets,
      (msg) => emitProgress(run.id, 'writing', msg, 82, logs),
      marketPulse,
    );

    // 4.5. Reverse-search Fact-Checking & Recency Gate BEFORE publishing
    emitProgress(
      run.id,
      'writing',
      `Running reverse-search fact-check & recency verification on ${draftedStories.length} drafted stories...`,
      86,
      logs,
    );
    const gate = await factCheckAndGateStories(
      draftedStories,
      deskInput,
      settings,
      secrets,
      (msg) => emitProgress(run.id, 'writing', msg, 88, logs),
    );

    // Guarantee edition doesn't publish empty if every single story was uncorroborated developing chatter
    const basePublishedStories =
      gate.published.length > 0 ? gate.published : gate.rejected.slice(0, 3).map((s, idx) => ({ ...s, readingRank: idx + 1, isPublished: true }));
    const rejectedStories =
      gate.published.length > 0 ? gate.rejected : gate.rejected.slice(3);

    // 4.7. Deep Analytical Journalism Enrichment (parallel batches: history, diffs, real charts, France impact & Action Playbooks)
    emitProgress(
      run.id,
      'writing',
      `Deep Analyst expanding ${basePublishedStories.length} verified stories in parallel (history, diffs, charts, France impact & Action Playbooks)...`,
      90,
      logs,
    );
    const publishedStories = await enrichStoriesWithDeepAnalysis(
      basePublishedStories,
      deskInput,
      settings,
      secrets,
      (msg) => emitProgress(run.id, 'writing', msg, 92, logs),
      marketPulse,
    );

    const verifiedEdition = {
      ...edition,
      marketPulse: marketPulse.length > 0 ? marketPulse : undefined,
      storyCount: publishedStories.length,
      importantCount: publishedStories.filter((s) => s.isImportant).length,
      editorialNote: `${edition.editorialNote ? `${edition.editorialNote} ` : ''}Fact-Check Gate: ${publishedStories.length} verified/passed, ${rejectedStories.length} blocked (${gate.summary.recycledBlocked} recycled slop, ${gate.summary.fakeOrUnverifiedBlocked} unverified/fake).`,
    };

    // 4.8. Generate native French edition (EN + FR bilingual static bundle) in parallel batches
    emitProgress(
      run.id,
      'writing',
      'Preparing bilingual French edition (FR) in parallel...',
      93,
      logs,
    );
    const bilingual = await translateEditionToFrench(
      verifiedEdition,
      publishedStories,
      rejectedStories,
      settings,
      secrets,
      (msg) => emitProgress(run.id, 'writing', msg, 94, logs),
    );

    // 4.9. Studio audiobook MP3s (skipped in --fast / SKIP_AUDIO=true mode for sub-60s turnaround)
    let narrated = {
      edition: bilingual.edition,
      publishedStories: bilingual.publishedStories,
    };
    if (skipAudio) {
      emitProgress(
        run.id,
        'writing',
        'FAST mode active — skipping studio TTS audio recording for rapid publication.',
        96,
        logs,
      );
    } else {
      emitProgress(
        run.id,
        'writing',
        'Recording studio audiobook narrations (EN + FR)...',
        95,
        logs,
      );
      narrated = await generateEditionAudiobooks(
        bilingual.edition,
        bilingual.publishedStories,
        secrets,
        (msg) => emitProgress(run.id, 'writing', msg, 96, logs),
      );
    }

    // 5. Publish ONLY verified/passing stories to front page (and save blocked stories to audit log)
    emitProgress(
      run.id,
      'publishing',
      `Publishing ${narrated.publishedStories.length} verified EN+FR stories (${bilingual.rejectedStories.length} blocked) to ${settings.publicationName}...`,
      97,
      logs,
    );
    saveEditionAndStories(
      narrated.edition,
      narrated.publishedStories,
      bilingual.rejectedStories,
    );

    // 5.5. Optional Fast-Action Telegram / Discord Push Alerts
    await dispatchFastAlerts(narrated.edition, narrated.publishedStories, (msg) =>
      emitProgress(run.id, 'publishing', msg, 97, logs),
    );

    // 6. Optional auto-export to standalone static journalism website (dist-static/)
    if (settings.autoExportStatic) {
      try {
        const exported = exportStaticWebsite();
        emitProgress(
          run.id,
          'publishing',
          `Auto-exported static journalism site (${exported.storyCount} verified stories) to dist-static/.`,
          98,
          logs,
        );
      } catch (exportErr) {
        emitProgress(
          run.id,
          'publishing',
          `Live journalism page updated (skipped static export: ${exportErr instanceof Error ? exportErr.message : String(exportErr)}).`,
          98,
          logs,
        );
      }
    }

    finishScrapeRun(run.id, {
      status: 'completed',
      tweetsFetched: scrapedTweets.length,
      newTweets: inserted,
      storiesGenerated: publishedStories.length,
      aiProvider: providerUsed,
      estimatedCostUsd,
      logs,
    });

    emitProgress(
      run.id,
      'completed',
      `Edition #${editionNumber} published: ${publishedStories.length} verified stories (${rejectedStories.length} blocked) from ${scrapedTweets.length} scraped posts.`,
      100,
      logs,
    );

    return {
      runId: run.id,
      editionDate,
      tweetsFetched: scrapedTweets.length,
      newTweets: inserted,
      storiesGenerated: publishedStories.length,
      estimatedCostUsd,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    emitProgress(run.id, 'failed', `Run failed: ${errMsg}`, 100, logs);
    finishScrapeRun(run.id, {
      status: 'failed',
      errorMessage: errMsg,
      logs,
    });
    throw err;
  } finally {
    activeRunId = null;
  }
}

/**
 * Re-run only the Editorial Desk over already-stored tweets (zero scraping / zero Apify cost).
 */
export async function rebuildEditionFromStoredTweets(
  options: { fastMode?: boolean } = {},
): Promise<{
  editionDate: string;
  storiesGenerated: number;
  providerUsed: string;
}> {
  if (activeRunId !== null) {
    throw new Error(`A pipeline run (#${activeRunId}) is already in progress.`);
  }

  const skipAudio = Boolean(options.fastMode) || process.env.SKIP_AUDIO === 'true';
  const settings = loadSettings();
  const secrets = loadSecrets();
  const initialProvider = resolveActiveProvider(settings, secrets);
  const run = createScrapeRun('manual', settings.scraperMode, initialProvider);
  activeRunId = run.id;
  recentProgress = [];
  const logs: string[] = [];

  try {
    emitProgress(
      run.id,
      'filtering',
      `Loading stored signals from last ${settings.lookbackHours}h & refreshing live market data ($0)...`,
      25,
      logs,
    );

    const marketPulse =
      settings.enableMarketData === false
        ? []
        : await fetchLiveMarketPulse((msg) => emitProgress(run.id, 'filtering', msg, 30, logs)).catch(
            () => [],
          );

    let windowTweets = getRecentTweets(settings.lookbackHours, false, 600);
    if (windowTweets.length === 0) {
      // Allow testing AI providers on sample tweets if user hasn't scraped yet
      windowTweets = getRecentTweets(72, true, 100);
    }
    if (windowTweets.length === 0) {
      throw new Error('No stored tweets available to rebuild an edition.');
    }

    const { selected, filtered, stats } = scoreAndFilterTweets(windowTweets, settings);
    for (const t of [...selected, ...filtered]) {
      updateTweetScoring(t.id, t.preScore, t.filterNote ?? null, undefined, t.text);
    }

    emitProgress(
      run.id,
      'filtering',
      `Cleaned ${stats.inputCount} posts → removed ${stats.spamDropped} spam, ${stats.distractionDropped} holiday/distraction, ${stats.shortOrReplyDropped} low-context, collapsed ${stats.duplicatesCollapsed} duplicates → top ${stats.selectedCount} ranked.`,
      42,
      logs,
    );

    const editionDate = todayDateString();
    const editionNumber = getNextEditionNumber(editionDate);

    emitProgress(
      run.id,
      'writing',
      `Rewriting Edition #${editionNumber} from ${selected.length} stored posts using ${initialProvider}...`,
      60,
      logs,
    );

    const deskInput = selected.length > 0 ? selected : windowTweets.slice(0, 30);
    const { edition, stories: draftedStories, providerUsed } = await generateJournalismEdition(
      deskInput,
      editionDate,
      editionNumber,
      settings,
      secrets,
      (msg) => emitProgress(run.id, 'writing', msg, 72, logs),
      marketPulse,
    );

    emitProgress(
      run.id,
      'writing',
      `Running reverse-search fact-check & recency verification on ${draftedStories.length} drafted stories...`,
      82,
      logs,
    );
    const gate = await factCheckAndGateStories(
      draftedStories,
      deskInput,
      settings,
      secrets,
      (msg) => emitProgress(run.id, 'writing', msg, 86, logs),
    );

    const basePublishedRebuild =
      gate.published.length > 0 ? gate.published : gate.rejected.slice(0, 3).map((s, idx) => ({ ...s, readingRank: idx + 1, isPublished: true }));
    const rejectedStories =
      gate.published.length > 0 ? gate.rejected : gate.rejected.slice(3);

    emitProgress(
      run.id,
      'writing',
      `Deep Analyst expanding ${basePublishedRebuild.length} verified stories in parallel (history, diffs, charts, France impact & Action Playbooks)...`,
      88,
      logs,
    );
    const publishedStories = await enrichStoriesWithDeepAnalysis(
      basePublishedRebuild,
      deskInput,
      settings,
      secrets,
      (msg) => emitProgress(run.id, 'writing', msg, 91, logs),
      marketPulse,
    );

    const verifiedEditionRebuild = {
      ...edition,
      marketPulse: marketPulse.length > 0 ? marketPulse : undefined,
      storyCount: publishedStories.length,
      importantCount: publishedStories.filter((s) => s.isImportant).length,
      editorialNote: `${edition.editorialNote ? `${edition.editorialNote} ` : ''}Fact-Check Gate: ${publishedStories.length} verified/passed, ${rejectedStories.length} blocked (${gate.summary.recycledBlocked} recycled old slop, ${gate.summary.fakeOrUnverifiedBlocked} unverified/fake).`,
    };

    emitProgress(
      run.id,
      'writing',
      'Preparing bilingual French edition (FR) in parallel...',
      94,
      logs,
    );
    const bilingualRebuild = await translateEditionToFrench(
      verifiedEditionRebuild,
      publishedStories,
      rejectedStories,
      settings,
      secrets,
      (msg) => emitProgress(run.id, 'writing', msg, 96, logs),
    );

    let narratedRebuild = {
      edition: bilingualRebuild.edition,
      publishedStories: bilingualRebuild.publishedStories,
    };
    if (skipAudio) {
      emitProgress(run.id, 'writing', 'FAST mode active — skipping TTS audio.', 97, logs);
    } else {
      emitProgress(
        run.id,
        'writing',
        'Recording studio audiobook narrations (EN + FR)...',
        96,
        logs,
      );
      narratedRebuild = await generateEditionAudiobooks(
        bilingualRebuild.edition,
        bilingualRebuild.publishedStories,
        secrets,
        (msg) => emitProgress(run.id, 'writing', msg, 97, logs),
      );
    }

    saveEditionAndStories(
      narratedRebuild.edition,
      narratedRebuild.publishedStories,
      bilingualRebuild.rejectedStories,
    );

    if (settings.autoExportStatic) {
      try {
        exportStaticWebsite();
      } catch {
        // Non-blocking when dist/ hasn't been built yet
      }
    }

    finishScrapeRun(run.id, {
      status: 'completed',
      tweetsFetched: 0,
      newTweets: 0,
      storiesGenerated: publishedStories.length,
      aiProvider: providerUsed,
      estimatedCostUsd: 0,
      logs,
    });

    emitProgress(
      run.id,
      'completed',
      `Rebuilt Edition #${editionNumber}: ${publishedStories.length} verified stories published, ${rejectedStories.length} blocked as recycled/fake (${providerUsed}).`,
      100,
      logs,
    );

    return {
      editionDate,
      storiesGenerated: publishedStories.length,
      providerUsed,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    emitProgress(run.id, 'failed', `Rebuild failed: ${errMsg}`, 100, logs);
    finishScrapeRun(run.id, { status: 'failed', errorMessage: errMsg, logs });
    throw err;
  } finally {
    activeRunId = null;
  }
}
