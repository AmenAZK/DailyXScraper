import fs from 'node:fs';
import path from 'node:path';
import { loginToXInteractive } from './scrapers/playwrightScraper.js';
import { syncFollowingViaApify } from './scrapers/apifyScraper.js';
import {
  closeDbCleanly,
  createVerifiedSnapshot,
  getEditionWithStories,
  getRecentTweets,
  loadSecrets,
  loadSettings,
  markInterruptedRunsFailed,
  mergeMissingEditionsFromDb,
  saveEditionAndStories,
  saveSettings,
  verifyDatabaseIntegrity,
} from './db.js';
import { AUDIO_DIR, generateEditionAudiobooks } from './ai/narrator.js';
import { DB_PATH, DB_SNAPSHOT_PATH } from './config.js';
import { rebuildEditionFromStoredTweets, runFullPipeline } from './pipeline.js';
import { exportStaticWebsite } from './exportStatic.js';
import { persistDurableDb, restoreDurableDb } from './storage.js';

const command = process.argv[2] || 'help';

function audioFileExists(audioUrl: string | undefined): boolean {
  if (!audioUrl) return false;
  const full = path.join(AUDIO_DIR, path.basename(audioUrl));
  try {
    return fs.existsSync(full) && fs.statSync(full).size > 8000;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  if (command === 'login') {
    await loginToXInteractive();
    return;
  }

  if (command === 'db-restore') {
    const allowBootstrap =
      process.argv.includes('--allow-bootstrap') || process.env.BOOTSTRAP_FRESH_DB === 'true';
    const result = await restoreDurableDb({ allowBootstrap });
    console.log('\nDB restore result:', JSON.stringify(result, null, 2));
    return;
  }

  if (command === 'db-persist') {
    const result = await persistDurableDb();
    console.log('\nDB persist result:', JSON.stringify(result, null, 2));
    return;
  }

  if (command === 'db-merge') {
    const sourcePath = process.argv[3];
    if (!sourcePath) {
      throw new Error('Provide source SQLite path: cli db-merge <path/to/older-daily-signal.db>');
    }
    const result = mergeMissingEditionsFromDb(sourcePath);
    console.log('\nDB merge result:', JSON.stringify(result, null, 2));
    return;
  }

  if (command === 'snapshot') {
    const outPath = process.argv[3] || DB_SNAPSHOT_PATH;
    const report = createVerifiedSnapshot(outPath);
    console.log('\nVerified SQLite snapshot created:', JSON.stringify(report, null, 2));
    return;
  }

  if (command === 'verify-db') {
    const targetPath = process.argv[3] || DB_PATH;
    const report = verifyDatabaseIntegrity(targetPath);
    console.log('\nDB integrity check:', JSON.stringify(report, null, 2));
    if (!report.ok) {
      throw new Error(report.error || `Integrity check failed: ${report.integrityOutput}`);
    }
    return;
  }

  if (command === 'sync-following') {
    const settings = loadSettings();
    const secrets = loadSecrets();
    const handle = (process.argv[3] || settings.apifyMyHandle || '').replace(/^@/, '').trim();
    if (!handle) {
      throw new Error('Provide your public X @username: npm run sync-following -- your_username');
    }
    const { handles, estimatedCostUsd } = await syncFollowingViaApify(
      handle,
      secrets.apifyToken,
      settings.apifyActorId,
      200,
      (m) => console.log(`[SyncFollowing] ${m}`),
    );
    const existingLists = settings.apifyUrls.filter((u) => u.includes('/lists/'));
    saveSettings({
      apifyMyHandle: handle,
      apifyUrls: Array.from(new Set([...existingLists, ...handles])),
    });
    console.log(
      `\nSynced ${handles.length} followed accounts from @${handle} (est. cost $${estimatedCostUsd.toFixed(4)}).`,
    );
    return;
  }

  if (command === 'run' || command === 'scrape') {
    markInterruptedRunsFailed();
    const fastMode = process.argv.includes('--fast') || process.env.SKIP_AUDIO === 'true';
    const result = await runFullPipeline('cli', { fastMode });
    console.log('\nPipeline complete:', JSON.stringify(result, null, 2));
    return;
  }

  if (command === 'rebuild') {
    markInterruptedRunsFailed();
    const fastMode = process.argv.includes('--fast') || process.env.SKIP_AUDIO === 'true';
    const result = await rebuildEditionFromStoredTweets({ fastMode });
    console.log('\nEditorial rebuild complete ($0 Apify):', JSON.stringify(result, null, 2));
    return;
  }

  if (command === 'smart-export') {
    markInterruptedRunsFailed();
    const forceRebuild = process.argv.includes('--force-rebuild');
    const latest = getEditionWithStories();
    const storedRealTweets = getRecentTweets(72, false, 50);
    const missingEditorialFeatures =
      !latest ||
      latest.stories.length === 0 ||
      latest.stories.some((s) => !s.deepAnalysis || !s.translations?.fr?.headline);

    const topStories = (latest?.stories || []).slice(0, 5);
    const missingUncutAudio =
      topStories.length > 0 &&
      topStories.some(
        (s) =>
          !audioFileExists(s.audioUrlEn) ||
          !s.audioChaptersEn ||
          s.audioChaptersEn.length === 0,
      );

    if (storedRealTweets.length > 0 && (forceRebuild || missingEditorialFeatures)) {
      console.log(
        `[SmartExport] Rebuilding latest edition from ${storedRealTweets.length} cached posts ($0 Apify) to apply latest AI features (Deep Analysis, Schematics, French, Uncut Audio)...`,
      );
      await rebuildEditionFromStoredTweets();
    } else if (latest && latest.stories.length > 0 && missingUncutAudio) {
      console.log(
        `[SmartExport] Upgrading latest edition (#${latest.editionNumber}) to full uncut multi-chapter studio audiobooks ($0 Apify, keeping existing verified articles)...`,
      );
      const secrets = loadSecrets();
      const narrated = await generateEditionAudiobooks(
        latest,
        latest.stories,
        secrets,
        (msg) => console.log(`[Narrator] ${msg}`),
      );
      saveEditionAndStories(
        narrated.edition,
        narrated.publishedStories,
        latest.rejectedStories || [],
      );
      exportStaticWebsite();
    } else {
      console.log(
        '[SmartExport] Cached edition already up to date — exporting new UI bundle directly ($0 Apify, $0 AI).',
      );
      exportStaticWebsite();
    }
    return;
  }

  if (command === 'export') {
    const res = exportStaticWebsite();
    console.log(
      `\nStatic journalism website exported to: ${res.outputDir}\n` +
        `Editions: ${res.editionCount}, Stories: ${res.storyCount}\n` +
        `Deploy this folder directly to Vercel, Netlify, Cloudflare Pages, or GitHub Pages.`,
    );
    return;
  }

  console.log(`Usage:
  npm run login          - Open a visible browser window to sign into your X account (saved locally)
  npm run sync-following - Import everyone your public X @username follows into Apify
  npm run scrape         - Run one immediate scrape + clean + fact-check + journalism build + export
  npm run export         - Build & export standalone static website to dist-static/
  cli db-restore         - Fail-closed restore of durable SQLite snapshot (--allow-bootstrap for first run)
  cli db-persist         - Create atomic scrubbed VACUUM INTO snapshot, verify integrity & upload
  cli snapshot [path]    - Create an atomic, secret-scrubbed SQLite snapshot locally
  cli verify-db [path]   - Run PRAGMA integrity_check on a SQLite database file`);
}

(async () => {
  try {
    await main();
  } catch (err) {
    console.error('\nError:', err instanceof Error ? err.message : err);
    process.exitCode = 1;
  } finally {
    closeDbCleanly();
  }
})();
