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

  // 11. Dual-scope balance & verified chart resolution
  await test('Cleaner balances France National + International feeds & chart resolver uses only real series', async () => {
    const { cleanAndRankTweets } = await import('../dist-server/server/pipeline/cleaner.js');
    const { resolveStoryChartFromMarketData } = await import(
      '../dist-server/server/scrapers/marketDataScraper.js'
    );
    const { getDefaultSettings } = await import('../dist-server/server/config.js');
    const settings = getDefaultSettings();
    const now = new Date().toISOString();

    const intlTopics = [
      'US Treasury 10-year yield', 'Brent crude oil embargo', 'Federal Reserve rate decision',
      'China semiconductor export controls', 'Bank of Japan yen intervention', 'Nasdaq AI valuation selloff',
      'US Senate tariff legislation', 'IMF sovereign debt warning', 'OPEC production cut shock',
      'UK gilt market volatility', 'German industrial recession', 'India central bank liquidity',
    ];
    const pool = [];
    for (let i = 0; i < 85; i++) {
      const topic = intlTopics[i % intlTopics.length];
      pool.push({
        id: `intl_${i}`,
        authorHandle: 'CNBC',
        authorName: 'CNBC',
        authorVerified: true,
        authorFollowers: 500000,
        text: `${topic} triggers global market repricing in sector_${i} alpha_${i * 7} beta_${i * 13} with sharp institutional flows.`,
        url: `https://cnbc.com/story/${i}`,
        postedAt: now,
        scrapedAt: now,
        likes: 2000 + i,
        reposts: 300,
        replies: 40,
        quotes: 10,
        bookmarks: 100,
        views: 50000,
        mediaUrls: [],
        externalUrls: [`https://cnbc.com/story/${i}`],
        isReply: false,
        isRepost: false,
        source: 'apify',
        sourceChannel: 'radar:economics-markets',
        preScore: 0,
      });
    }
    const frTopics = [
      'revalorisation du SMIC et cotisations sociales',
      'sanction CNIL contre le profilage biométrique',
      'décret au Journal officiel sur la fiscalité immobilière',
      'vote au Sénat sur la loi de finances PLF',
      'publication INSEE sur l inflation alimentaire',
      'réforme des retraites complémentaires AGIRC',
      'encadrement des loyers et diagnostic énergétique DPE',
      'taxation des transactions financières à la Bourse de Paris',
      'nouvelle directive européenne sur les crypto-actifs MiCA',
      'décision de la BCE sur le taux directeur européen',
      'barème de l impôt sur le revenu à Bercy',
      'plan national de souveraineté nucléaire EDF',
      'règlementation AMF sur les courtiers en ligne',
      'déficit public et écart OAT Bund à dix ans',
      'contrôle des investissements étrangers stratégiques',
    ];
    for (let i = 0; i < frTopics.length; i++) {
      pool.push({
        id: `fr_${i}`,
        authorHandle: 'viepubliquefr',
        authorName: 'Vie-Publique',
        authorVerified: true,
        authorFollowers: 500000,
        text: `[Vie-Publique] Entrée en vigueur au 1er janvier : ${frTopics[i]} (référence officielle JORF-${202700 + i}).`,
        url: `https://www.vie-publique.fr/loi/${i}`,
        postedAt: now,
        scrapedAt: now,
        likes: 500,
        reposts: 120,
        replies: 10,
        quotes: 10,
        bookmarks: 60,
        views: 25000,
        mediaUrls: [],
        externalUrls: [`https://www.vie-publique.fr/loi/${i}`],
        isReply: false,
        isRepost: false,
        source: 'primary_feed',
        sourceChannel: 'national:fr:fr-vie-publique-lois',
        preScore: 0,
      });
    }
    // French NYE fluff must be stripped
    pool.push({
      id: 'fr_fluff',
      authorHandle: 'random',
      authorName: 'Random',
      authorVerified: false,
      text: 'Bonne année 2027 à tous ! Superbe feu d\'artifice et meilleur réveillon sur les Champs-Élysées !',
      url: 'https://x.com/random/status/999',
      postedAt: now,
      scrapedAt: now,
      likes: 5000,
      reposts: 500,
      replies: 50,
      quotes: 10,
      bookmarks: 10,
      views: 100000,
      mediaUrls: [],
      externalUrls: [],
      isReply: false,
      isRepost: false,
      source: 'apify',
      sourceChannel: 'national:fr:x-radar',
      preScore: 0,
    });

    const report = cleanAndRankTweets(pool, settings);
    const frKept = report.selected.filter((t) => t.sourceChannel.startsWith('national:'));
    assert.ok(frKept.length >= 10, `Expected >=10 France national items preserved, got ${frKept.length}`);
    assert.equal(
      report.selected.some((t) => t.id === 'fr_fluff'),
      false,
      'French NYE fireworks fluff must be filtered out',
    );

    const chart = resolveStoryChartFromMarketData(
      {
        id: 'st_1',
        editionDate: '2026-12-31',
        slug: 'yields',
        headline: 'US 10Y Treasury Yield Hits 5.21%',
        dek: '',
        summary: 'Yields surge',
        bodyParagraphs: [],
        whyItMatters: '',
        keyPoints: [],
        category: 'Economics & Markets',
        scope: 'international',
        isImportant: true,
        importanceScore: 95,
        readingRank: 1,
        priorityTier: 'must_read',
        priorityReason: '',
        urgency: 'high',
        tags: ['US10Y'],
        readTimeMinutes: 3,
        sourceTweetIds: [],
        verificationStatus: 'verified',
        verificationConfidence: 95,
        verificationSummary: '',
        verificationQuery: '',
        verificationSources: [],
        isPublished: true,
        bookmarked: false,
        isRead: false,
        createdAt: now,
        updatedAt: now,
      },
      [
        {
          symbol: '^TNX',
          label: 'US 10Y Yield',
          unit: '%',
          category: 'rates',
          tvSymbol: 'TVC:US10Y',
          price: 5.21,
          change1dPct: 1.4,
          change5dPct: 3.1,
          change1mPct: 6.2,
          high3m: 5.29,
          low3m: 4.55,
          updatedAt: now,
          points: [
            { date: '2026-12-29', value: 5.1 },
            { date: '2026-12-30', value: 5.14 },
            { date: '2026-12-31', value: 5.21 },
          ],
        },
      ],
      { symbol: 'US10Y', interpretation: 'Yields broke 5.20% on inflation risk.' },
    );
    assert.ok(chart, 'Expected real chart resolved via US10Y alias');
    assert.equal(chart.symbol, '^TNX');
    assert.equal(chart.latestValue, 5.21);
    assert.equal(chart.points.length, 3);
  });

  // 12. db-merge recovers missing past editions & anti-history-loss guard blocks shrinking DB
  await test('db-merge recovers missing past editions without overwriting current ones & detects paid_plan_required', async () => {
    const { isFreePlanLimitDiagnostic, normalizeApifyItem } = await import(
      '../dist-server/server/scrapers/apifyScraper.js'
    );
    assert.equal(
      isFreePlanLimitDiagnostic(
        'This Actor needs a paid Apify plan. The limit is set by the Actor developer.',
      ),
      true,
    );
    assert.equal(
      normalizeApifyItem({
        status: 'paid_plan_required',
        message: 'This Actor needs a paid Apify plan.',
      }),
      null,
    );

    // Create a legacy DB containing 2026-12-29 + 2026-12-30 in an isolated directory
    const legacyDir = path.join(tmpRoot, 'legacy-src');
    fs.mkdirSync(legacyDir, { recursive: true });
    const legacyDbPath = path.join(legacyDir, 'daily-signal.db');
    const { DatabaseSync } = await import('node:sqlite');
    const ldb = new DatabaseSync(legacyDbPath);
    const now = new Date().toISOString();
    ldb.exec(`
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE tweets (
        id TEXT PRIMARY KEY, author_handle TEXT NOT NULL, author_name TEXT NOT NULL, author_avatar TEXT,
        author_verified INTEGER NOT NULL DEFAULT 0, author_followers INTEGER, text TEXT NOT NULL, url TEXT NOT NULL,
        posted_at TEXT NOT NULL, scraped_at TEXT NOT NULL, likes INTEGER NOT NULL DEFAULT 0, reposts INTEGER NOT NULL DEFAULT 0,
        replies INTEGER NOT NULL DEFAULT 0, quotes INTEGER NOT NULL DEFAULT 0, bookmarks INTEGER NOT NULL DEFAULT 0, views INTEGER NOT NULL DEFAULT 0,
        media_urls TEXT NOT NULL DEFAULT '[]', external_urls TEXT NOT NULL DEFAULT '[]', quoted_author TEXT, quoted_text TEXT,
        is_reply INTEGER NOT NULL DEFAULT 0, is_repost INTEGER NOT NULL DEFAULT 0, source TEXT NOT NULL, source_channel TEXT NOT NULL DEFAULT 'home',
        pre_score REAL NOT NULL DEFAULT 0, used_in_story_id TEXT, filter_note TEXT
      );
      CREATE TABLE editions (
        date TEXT PRIMARY KEY, edition_number INTEGER NOT NULL, title TEXT NOT NULL, executive_brief TEXT NOT NULL,
        top_themes TEXT NOT NULL DEFAULT '[]', editorial_note TEXT NOT NULL DEFAULT '', is_demo INTEGER NOT NULL DEFAULT 0,
        story_count INTEGER NOT NULL DEFAULT 0, important_count INTEGER NOT NULL DEFAULT 0, tweet_count INTEGER NOT NULL DEFAULT 0,
        ai_provider_used TEXT NOT NULL DEFAULT 'heuristic', translations TEXT, audio_url_en TEXT, audio_url_fr TEXT,
        audio_duration_sec INTEGER, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE stories (
        id TEXT PRIMARY KEY, edition_date TEXT NOT NULL, slug TEXT NOT NULL, headline TEXT NOT NULL, dek TEXT NOT NULL,
        summary TEXT NOT NULL, body_paragraphs TEXT NOT NULL DEFAULT '[]', why_it_matters TEXT NOT NULL DEFAULT '',
        key_points TEXT NOT NULL DEFAULT '[]', explainer TEXT, deep_analysis TEXT, category TEXT NOT NULL,
        is_important INTEGER NOT NULL DEFAULT 0, importance_score INTEGER NOT NULL DEFAULT 50, reading_rank INTEGER NOT NULL DEFAULT 99,
        priority_tier TEXT NOT NULL DEFAULT 'worth_scanning', priority_reason TEXT NOT NULL DEFAULT '', urgency TEXT NOT NULL DEFAULT 'standard',
        tags TEXT NOT NULL DEFAULT '[]', read_time_minutes INTEGER NOT NULL DEFAULT 2, source_tweet_ids TEXT NOT NULL DEFAULT '[]',
        verification_status TEXT NOT NULL DEFAULT 'corroborated', verification_confidence INTEGER NOT NULL DEFAULT 75,
        verification_summary TEXT NOT NULL DEFAULT '', verification_query TEXT NOT NULL DEFAULT '', verification_sources TEXT NOT NULL DEFAULT '[]',
        is_published INTEGER NOT NULL DEFAULT 1, translations TEXT, audio_url_en TEXT, audio_url_fr TEXT, audio_duration_sec INTEGER,
        audio_chapters_en TEXT, audio_chapters_fr TEXT, bookmarked INTEGER NOT NULL DEFAULT 0, is_read INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE scrape_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT, started_at TEXT NOT NULL, finished_at TEXT, status TEXT NOT NULL,
        trigger TEXT NOT NULL, scraper_mode TEXT NOT NULL, tweets_fetched INTEGER NOT NULL DEFAULT 0, new_tweets INTEGER NOT NULL DEFAULT 0,
        stories_generated INTEGER NOT NULL DEFAULT 0, ai_provider TEXT NOT NULL DEFAULT 'auto', estimated_cost_usd REAL NOT NULL DEFAULT 0,
        error_message TEXT, logs TEXT NOT NULL DEFAULT '[]'
      );
    `);
    ldb.prepare(
      `INSERT INTO editions (date, edition_number, title, executive_brief, story_count, important_count, tweet_count, created_at, updated_at)
       VALUES ('2026-12-29', 1, 'Legacy Dec 29 Edition', 'Recovered brief', 1, 1, 1, ?, ?)`
    ).run(now, now);
    ldb.prepare(
      `INSERT INTO stories (id, edition_date, slug, headline, dek, summary, category, is_important, importance_score, reading_rank, created_at, updated_at)
       VALUES ('legacy-story-29', '2026-12-29', 'legacy-story-29', 'Recovered Dec 29 Story', 'Dek', 'Summary', 'AI Industry', 1, 90, 1, ?, ?)`
    ).run(now, now);
    ldb.close();

    // Ensure active dataDir has 2026-12-30 (already created earlier in test suite) -> run cli db-merge
    const mergeRes = runCli(['db-merge', legacyDbPath]);
    assert.equal(mergeRes.status, 0, `db-merge failed: ${mergeRes.stderr}\n${mergeRes.stdout}`);
    assert.match(mergeRes.stdout, /2026-12-29/);

    // Verify both 2026-12-29 and 2026-12-30 now exist in active DB
    const check = verifyDatabaseIntegrity(path.join(dataDir, 'daily-signal.db'));
    assert.equal(check.ok, true);
    assert.equal(check.editionCount, 2, `Expected 2 merged editions, got ${check.editionCount}`);

    // Verify anti-history-loss guard blocks persisting if baseline > current edition count
    fs.writeFileSync(
      path.join(dataDir, '.restored-baseline.json'),
      JSON.stringify({ editionCount: 5, restoredAt: now }),
      'utf-8',
    );
    const shrinkRes = runCli(['db-persist']);
    assert.notEqual(shrinkRes.status, 0, 'Expected anti-history-loss guard to block shrinking DB');
    assert.match(shrinkRes.stderr + shrinkRes.stdout, /ANTI-HISTORY-LOSS GUARD/i);
  });

  console.log(`\nAll ${passed} durability & regression tests passed.\n`);
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
