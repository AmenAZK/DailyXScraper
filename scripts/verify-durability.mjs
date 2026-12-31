import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const projectRoot = process.cwd();
const cliPath = path.join(projectRoot, 'dist-server', 'server', 'cli.js');

if (!fs.existsSync(cliPath)) {
  console.error('dist-server/server/cli.js not found. Run "npm run build" first.');
  process.exit(1);
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-signal-verify-'));
const dataDir = path.join(tmpRoot, 'data');
const backupDir = path.join(tmpRoot, 'remote-backup');
const ghOutputPath = path.join(tmpRoot, 'github-output.txt');

function runCli(args, extraEnv = {}) {
  return spawnSync(process.execPath, [cliPath, ...args], {
    cwd: projectRoot,
    encoding: 'utf-8',
    env: {
      ...process.env,
      DAILY_SIGNAL_DATA_DIR: dataDir,
      DB_STORAGE_BACKEND: 'local-dir',
      DB_LOCAL_BACKUP_DIR: backupDir,
      GITHUB_OUTPUT: ghOutputPath,
      ...extraEnv,
    },
  });
}

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    console.error(`  FAIL  ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

console.log('\nRunning The Daily Signal durability & regression verification suite...\n');

try {
  // 1. Fail-closed restore gate when remote snapshot is missing (bootstrap_fresh_db=false)
  await test('Fail-closed restore gate blocks missing DB with exit code 1 ($0 API spend)', () => {
    fs.mkdirSync(backupDir, { recursive: true });
    fs.writeFileSync(ghOutputPath, '', 'utf-8');

    const res = runCli(['db-restore']);
    assert.notEqual(res.status, 0, 'Expected non-zero exit when remote snapshot is missing');
    assert.match(res.stderr + res.stdout, /FAIL-CLOSED RESTORE GATE/i);
    assert.equal(
      fs.existsSync(path.join(dataDir, 'daily-signal.db')),
      false,
      'Must NOT create a fresh SQLite DB on fail-closed abort',
    );
  });

  // 2. Explicit bootstrap_fresh_db=true (--allow-bootstrap) allows first-run initialization
  await test('Explicit --allow-bootstrap permits intentional first-run initialization', () => {
    fs.writeFileSync(ghOutputPath, '', 'utf-8');
    const res = runCli(['db-restore', '--allow-bootstrap']);
    assert.equal(res.status, 0, `Expected exit 0, got ${res.status}: ${res.stderr}`);
    const outputs = fs.readFileSync(ghOutputPath, 'utf-8');
    assert.match(outputs, /restored=false/);
    assert.match(outputs, /needs_bootstrap=true/);
  });

  // Set data dir before dynamically importing built server modules
  process.env.DAILY_SIGNAL_DATA_DIR = dataDir;
  const dbMod = await import('../dist-server/server/db.js');
  const {
    closeDbCleanly,
    getRecentTweets,
    loadSecrets,
    loadSettings,
    saveEditionAndStories,
    saveSecrets,
    saveSettings,
    upsertTweets,
    verifyDatabaseIntegrity,
  } = dbMod;

  const FAKE_APIFY = ['apify_api', 'SUPERSECRET_TEST_TOKEN_9876543210'].join('_');
  const FAKE_GEMINI = ['AIza', 'SyFakeSecretKeyForTestingOnly1234567890'].join('');

  // 3. Populate DB with tweets, edition, story, audio file, AND secrets -> persist -> verify scrubbing
  await test('Atomic VACUUM INTO snapshot physically scrubs runtime_secrets and passes integrity_check', () => {
    saveSettings({
      scraperMode: 'playwright',
      geminiModel: 'stale-local-model',
      apifyUrls: ['OpenAI', 'karpathy'],
    });
    saveSecrets({
      apifyToken: FAKE_APIFY,
      geminiApiKey: FAKE_GEMINI,
    });

    const now = new Date().toISOString();
    const res = upsertTweets([
      {
        id: 'tw_1001',
        authorHandle: 'OpenAI',
        authorName: 'OpenAI',
        authorVerified: true,
        text: 'Major benchmark release for testing durability.',
        url: 'https://x.com/OpenAI/status/1001',
        postedAt: now,
        scrapedAt: now,
        likes: 5000,
        reposts: 1200,
        replies: 200,
        quotes: 100,
        bookmarks: 800,
        views: 250000,
        mediaUrls: [],
        externalUrls: [],
        isReply: false,
        isRepost: false,
        source: 'apify',
        sourceChannel: 'my-following',
        preScore: 91,
      },
    ]);
    assert.equal(res.inserted, 1);

    // Create dummy active audio file referenced by the edition
    const audioDir = path.join(dataDir, 'audio');
    fs.mkdirSync(audioDir, { recursive: true });
    fs.writeFileSync(path.join(audioDir, 'briefing-2026-12-30-en.mp3'), Buffer.from('FAKE_MP3_DATA_OK'));

    saveEditionAndStories(
      {
        date: '2026-12-30',
        editionNumber: 1,
        title: 'Durability Test Edition',
        executiveBrief: 'Testing atomic persistence and secret scrubbing.',
        topThemes: ['Durability'],
        editorialNote: 'Test note',
        isDemo: false,
        storyCount: 1,
        importantCount: 1,
        tweetCount: 1,
        aiProviderUsed: 'test',
        audioUrlEn: './audio/briefing-2026-12-30-en.mp3',
        createdAt: now,
        updatedAt: now,
      },
      [
        {
          id: 'story-2026-12-30-abc1234567',
          editionDate: '2026-12-30',
          slug: 'durability-test-story',
          headline: 'Durability Test Story',
          dek: 'Testing atomic DB snapshots',
          summary: 'Summary text',
          bodyParagraphs: ['Paragraph 1'],
          whyItMatters: 'Prevents silent data loss.',
          keyPoints: ['Point 1'],
          category: 'AI Industry',
          isImportant: true,
          importanceScore: 95,
          readingRank: 1,
          priorityTier: 'must_read',
          priorityReason: 'Critical',
          urgency: 'high',
          tags: ['SQLite'],
          readTimeMinutes: 2,
          sourceTweetIds: ['tw_1001'],
          verificationStatus: 'verified',
          verificationConfidence: 95,
          verificationSummary: 'Verified in test',
          verificationQuery: 'durability',
          verificationSources: [],
          isPublished: true,
          bookmarked: false,
          isRead: false,
          createdAt: now,
          updatedAt: now,
        },
      ],
    );

    closeDbCleanly();

    // Persist snapshot via CLI (simulating workflow persist_db step even after a Pages deploy failure)
    const persistRes = runCli(['db-persist']);
    assert.equal(persistRes.status, 0, `db-persist failed: ${persistRes.stderr}\n${persistRes.stdout}`);

    const snapPath = path.join(dataDir, 'snapshot.db');
    assert.equal(fs.existsSync(snapPath), true, 'Expected data/snapshot.db to be created');

    const check = verifyDatabaseIntegrity(snapPath);
    assert.equal(check.ok, true, `Snapshot integrity failed: ${check.error}`);
    assert.equal(check.hasRuntimeSecrets, false, 'Snapshot must have 0 runtime_secrets rows');
    assert.equal(check.editionCount, 1);
    assert.equal(check.storyCount, 1);
    assert.equal(check.tweetCount, 1);

    // Physical binary byte scan to guarantee deleted secret bytes were overwritten by VACUUM
    const rawBytes = fs.readFileSync(snapPath).toString('latin1');
    assert.equal(rawBytes.includes(FAKE_APIFY), false, 'APIFY secret leaked into raw SQLite bytes!');
    assert.equal(rawBytes.includes(FAKE_GEMINI), false, 'GEMINI secret leaked into raw SQLite bytes!');
  });

  // 4. Wipe local data/ (fresh runner) -> restore -> verify full recovery & zero-duplicate dedup
  await test('Fresh runner restores persisted DB + audio after partial failure and deduplicates cleanly', () => {
    closeDbCleanly();
    fs.rmSync(dataDir, { recursive: true, force: true });
    assert.equal(fs.existsSync(dataDir), false);

    fs.writeFileSync(ghOutputPath, '', 'utf-8');
    const restoreRes = runCli(['db-restore']);
    assert.equal(restoreRes.status, 0, `db-restore failed: ${restoreRes.stderr}\n${restoreRes.stdout}`);

    const outputs = fs.readFileSync(ghOutputPath, 'utf-8');
    assert.match(outputs, /restored=true/);
    assert.match(outputs, /needs_bootstrap=false/);

    // Verify audio bundle restored
    const restoredAudio = path.join(dataDir, 'audio', 'briefing-2026-12-30-en.mp3');
    assert.equal(fs.existsSync(restoredAudio), true, 'Expected active audio file to be restored');
    assert.equal(fs.readFileSync(restoredAudio, 'utf-8'), 'FAKE_MP3_DATA_OK');

    // Verify deduplication: re-upserting tw_1001 must insert 0 new rows
    const now = new Date().toISOString();
    const dedup = upsertTweets([
      {
        id: 'tw_1001',
        authorHandle: 'OpenAI',
        authorName: 'OpenAI',
        authorVerified: true,
        text: 'Major benchmark release for testing durability.',
        url: 'https://x.com/OpenAI/status/1001',
        postedAt: now,
        scrapedAt: now,
        likes: 5100,
        reposts: 1200,
        replies: 200,
        quotes: 100,
        bookmarks: 800,
        views: 250000,
        mediaUrls: [],
        externalUrls: [],
        isReply: false,
        isRepost: false,
        source: 'apify',
        sourceChannel: 'my-following',
        preScore: 0,
      },
    ]);
    assert.equal(dedup.inserted, 0, 'Duplicate tweet should NOT be inserted as new after restore');
    closeDbCleanly();
  });

  // 5. CI env vars override stale DB runtime settings while preserving user-synced apifyUrls
  await test('CI env vars override stale DB settings & secrets while preserving apifyUrls', () => {
    const prevCI = process.env.CI;
    const prevMode = process.env.SCRAPER_MODE;
    const prevModel = process.env.GEMINI_MODEL;
    const prevKey = process.env.GEMINI_API_KEY;
    try {
      process.env.CI = 'true';
      process.env.SCRAPER_MODE = 'apify';
      process.env.GEMINI_MODEL = 'gemini-2.5-flash';
      process.env.GEMINI_API_KEY = 'ci-fresh-key';

      const settings = loadSettings();
      assert.equal(settings.scraperMode, 'apify');
      assert.equal(settings.geminiModel, 'gemini-2.5-flash');
      assert.deepEqual(settings.apifyUrls, ['OpenAI', 'karpathy']);

      const secrets = loadSecrets();
      assert.equal(secrets.geminiApiKey, 'ci-fresh-key');
    } finally {
      if (prevCI === undefined) delete process.env.CI;
      else process.env.CI = prevCI;
      if (prevMode === undefined) delete process.env.SCRAPER_MODE;
      else process.env.SCRAPER_MODE = prevMode;
      if (prevModel === undefined) delete process.env.GEMINI_MODEL;
      else process.env.GEMINI_MODEL = prevModel;
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
      closeDbCleanly();
    }
  });

  // 6. getRecentTweets must NOT starve newly inserted pre_score=0 tweets when >400 rows exist
  await test('getRecentTweets returns newly scraped pre_score=0 tweets even with >400 older high-score rows', () => {
    const olderTs = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
    const newerTs = new Date().toISOString();
    const batch = [];
    for (let i = 0; i < 420; i++) {
      batch.push({
        id: `old_${i}`,
        authorHandle: 'bench',
        authorName: 'Bench',
        authorVerified: false,
        text: `Older high score tweet number ${i}`,
        url: `https://x.com/bench/status/${i}`,
        postedAt: olderTs,
        scrapedAt: olderTs,
        likes: 1000,
        reposts: 100,
        replies: 10,
        quotes: 5,
        bookmarks: 20,
        views: 10000,
        mediaUrls: [],
        externalUrls: [],
        isReply: false,
        isRepost: false,
        source: 'apify',
        sourceChannel: 'search',
        preScore: 95,
      });
    }
    for (let i = 0; i < 10; i++) {
      batch.push({
        id: `brand_new_${i}`,
        authorHandle: 'fresh',
        authorName: 'Fresh',
        authorVerified: true,
        text: `Brand new tweet ${i} just scraped`,
        url: `https://x.com/fresh/status/${i}`,
        postedAt: newerTs,
        scrapedAt: newerTs,
        likes: 500,
        reposts: 50,
        replies: 5,
        quotes: 2,
        bookmarks: 10,
        views: 5000,
        mediaUrls: [],
        externalUrls: [],
        isReply: false,
        isRepost: false,
        source: 'apify',
        sourceChannel: 'my-following',
        preScore: 0,
      });
    }
    upsertTweets(batch);
    const recent = getRecentTweets(24, false, 400);
    const recentIds = new Set(recent.map((t) => t.id));
    for (let i = 0; i < 10; i++) {
      assert.equal(recentIds.has(`brand_new_${i}`), true, `Missing brand_new_${i} from getRecentTweets!`);
    }
    closeDbCleanly();
  });

  // 7. Corrupted remote DB must ALWAYS fail closed (even with --allow-bootstrap)
  await test('Corrupted remote snapshot fails integrity_check even when --allow-bootstrap is set', () => {
    fs.writeFileSync(
      path.join(backupDir, 'daily-signal.db.gz'),
      zlib.gzipSync(Buffer.from('NOT_A_VALID_SQLITE_FILE_CORRUPTED_BYTES')),
    );
    const res = runCli(['db-restore', '--allow-bootstrap']);
    assert.notEqual(res.status, 0, 'Expected corrupted snapshot to fail closed');
    assert.match(res.stderr + res.stdout, /integrity check/i);
  });

  // 8. CLI crash path exits 1 cleanly without hanging or leaking WAL
  await test('CLI verify-db fails cleanly with exit code 1 on invalid target', () => {
    const res = runCli(['verify-db', path.join(tmpRoot, 'does-not-exist.db')]);
    assert.equal(res.status, 1);
  });

  // 9. Anti-distraction cleaner drops NYE fluff while keeping & boosting quiet Jan-1 laws & market shocks
  await test('Anti-distraction cleaner strips New Year fluff while boosting quiet laws & market shocks', async () => {
    const { cleanAndRankTweets } = await import('../dist-server/server/pipeline/cleaner.js');
    const { getDefaultSettings } = await import('../dist-server/server/config.js');
    const settings = getDefaultSettings();
    const now = new Date().toISOString();
    const mk = (id, handle, text, likes = 800) => ({
      id,
      authorHandle: handle,
      authorName: handle,
      authorVerified: true,
      authorFollowers: 100000,
      text,
      url: `https://x.com/${handle}/status/${id}`,
      postedAt: now,
      scrapedAt: now,
      likes,
      reposts: Math.round(likes * 0.2),
      replies: 40,
      quotes: 15,
      bookmarks: 90,
      views: likes * 30,
      mediaUrls: [],
      externalUrls: [],
      isReply: false,
      isRepost: false,
      source: 'apify',
      sourceChannel: 'radar:policy-laws',
      preScore: 0,
    });

    const report = cleanAndRankTweets(
      [
        mk(
          'fluff_1',
          'Reuters',
          'LIVE: Beijing rings in New Year with bell-ringing and drum ceremony as crowds gather for fireworks.',
          4000,
        ),
        mk(
          'fluff_2',
          'PromoBro',
          'AI LOVERS, HERE IS MY NEW YEAR GIFT FOR YOU! Wishing everyone a happy 2027 full of success!',
          3500,
        ),
        mk(
          'real_law_1',
          'politico',
          'Happy New Year? At midnight Jan 1, 14 new state tax hikes, AI surveillance rules, and digital ID laws quietly take effect across the country.',
          600,
        ),
        mk(
          'real_mkt_1',
          'KobeissiLetter',
          'BREAKING: US 10Y Treasury yield surges to 5.18% as Nasdaq extends selloff and Canada faces looming tariff deadline.',
          1200,
        ),
      ],
      settings,
    );

    const selectedIds = new Set(report.selected.map((t) => t.id));
    assert.equal(report.stats.distractionDropped, 2, 'Expected both NYE fluff posts to be dropped');
    assert.equal(selectedIds.has('fluff_1'), false, 'Fireworks/bell-ringing ceremony must be dropped');
    assert.equal(selectedIds.has('fluff_2'), false, 'New Year promo wish must be dropped');
    assert.equal(
      selectedIds.has('real_law_1'),
      true,
      'Substantive Jan-1 law taking effect MUST survive even if it mentions Happy New Year',
    );
    assert.equal(selectedIds.has('real_mkt_1'), true, 'Yield surge / tariff shock must survive');
    const lawItem = report.selected.find((t) => t.id === 'real_law_1');
    assert.ok(lawItem && lawItem.preScore >= 70, `Expected high preScore for Jan-1 law, got ${lawItem?.preScore}`);
  });

  // 10. Apify multi-actor normalizer, query builder & free-tier limit detection
  await test('Apify scraper normalizes ScrapeBadger output, injects anti-NYE exclusions & detects Scweet free cap', async () => {
    const {
      buildFilteredSearchQuery,
      isFreePlanLimitDiagnostic,
      normalizeApifyItem,
    } = await import('../dist-server/server/scrapers/apifyScraper.js');

    assert.equal(
      isFreePlanLimitDiagnostic(
        'Free trial complete: you received 1,000 free tweets. Subscribe to any plan to continue',
      ),
      true,
    );
    assert.equal(isFreePlanLimitDiagnostic('Done! 100/100 tweets collected.'), false);

    const q = buildFilteredSearchQuery('(tariff OR sanctions) min_faves:150 lang:en', 1798650000, true);
    assert.match(q, /since_time:1798650000/);
    assert.match(q, /-filter:replies/);
    assert.match(q, /-"happy new year"/);
    assert.ok(q.length <= 490, `Query exceeded safe X length cap: ${q.length}`);

    assert.equal(normalizeApifyItem({ input: 'test', error: 'upstream_error' }), null);

    const sbTweet = normalizeApifyItem(
      {
        id: '2138664476333518860',
        full_text: 'Central bank quietly announces emergency capital controls taking effect Jan 1.',
        created_at: 'Thu Dec 31 15:52:00 +0000 2026',
        username: 'KobeissiLetter',
        user_name: 'The Kobeissi Letter',
        user_is_blue_verified: true,
        user_followers_count: 900000,
        favorite_count: 4200,
        retweet_count: 950,
        reply_count: 210,
        quote_count: 85,
        bookmark_count: 340,
        view_count: 185000,
        media: [{ url: 'https://pbs.twimg.com/media/test.jpg' }],
        urls: [{ expanded_url: 'https://www.reuters.com/markets/test' }],
      },
      'radar:policy-laws',
    );
    assert.ok(sbTweet);
    assert.equal(sbTweet.authorHandle, 'KobeissiLetter');
    assert.equal(sbTweet.likes, 4200);
    assert.equal(sbTweet.authorVerified, true);
    assert.deepEqual(sbTweet.externalUrls, ['https://www.reuters.com/markets/test']);
    assert.deepEqual(sbTweet.mediaUrls, ['https://pbs.twimg.com/media/test.jpg']);
    assert.equal(sbTweet.sourceChannel, 'radar:policy-laws');
  });

  console.log(`\nAll ${passed} durability & regression tests passed.\n`);
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
