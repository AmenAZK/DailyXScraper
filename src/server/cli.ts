import { loginToXInteractive } from './scrapers/playwrightScraper.js';
import { syncFollowingViaApify } from './scrapers/apifyScraper.js';
import {
  closeDbCleanly,
  getEditionWithStories,
  getRecentTweets,
  loadSecrets,
  loadSettings,
  saveSettings,
} from './db.js';
import { rebuildEditionFromStoredTweets, runFullPipeline } from './pipeline.js';
import { exportStaticWebsite } from './exportStatic.js';

const command = process.argv[2] || 'help';

async function main(): Promise<void> {
  if (command === 'login') {
    await loginToXInteractive();
    process.exit(0);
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
    closeDbCleanly();
    process.exit(0);
  }

  if (command === 'run' || command === 'scrape') {
    const result = await runFullPipeline('cli');
    console.log('\nPipeline complete:', JSON.stringify(result, null, 2));
    closeDbCleanly();
    process.exit(0);
  }

  if (command === 'rebuild') {
    const result = await rebuildEditionFromStoredTweets();
    console.log('\nEditorial rebuild complete ($0 Apify):', JSON.stringify(result, null, 2));
    closeDbCleanly();
    process.exit(0);
  }

  if (command === 'smart-export') {
    const forceRebuild = process.argv.includes('--force-rebuild');
    const latest = getEditionWithStories();
    const storedRealTweets = getRecentTweets(72, false, 50);
    const missingNewFeatures =
      !latest ||
      latest.stories.length === 0 ||
      latest.stories.some(
        (s) => !s.deepAnalysis || !s.translations?.fr?.headline || !s.audioUrlEn,
      );

    if (storedRealTweets.length > 0 && (forceRebuild || missingNewFeatures)) {
      console.log(
        `[SmartExport] Rebuilding latest edition from ${storedRealTweets.length} cached posts ($0 Apify) to apply latest AI features (Deep Analysis, Schematics, French)...`,
      );
      await rebuildEditionFromStoredTweets();
    } else {
      console.log('[SmartExport] Cached edition already up to date — exporting new UI bundle directly ($0 Apify, $0 AI).');
      exportStaticWebsite();
    }
    closeDbCleanly();
    process.exit(0);
  }

  if (command === 'export') {
    const res = exportStaticWebsite();
    console.log(
      `\nStatic journalism website exported to: ${res.outputDir}\n` +
        `Editions: ${res.editionCount}, Stories: ${res.storyCount}\n` +
        `Deploy this folder directly to Vercel, Netlify, Cloudflare Pages, or GitHub Pages.`,
    );
    closeDbCleanly();
    process.exit(0);
  }

  console.log(`Usage:
  npm run login          - Open a visible browser window to sign into your X account (saved locally)
  npm run sync-following - Import everyone your public X @username follows into Apify
  npm run scrape         - Run one immediate scrape + clean + fact-check + journalism build + export
  npm run export         - Build & export standalone static website to dist-static/`);
}

main().catch((err) => {
  console.error('\nError:', err instanceof Error ? err.message : err);
  process.exit(1);
});
