import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  AudioChapter,
  BotSettings,
  Edition,
  EditionTranslation,
  EditionWithStories,
  MarketIndicator,
  RawTweet,
  ScrapeRun,
  Story,
  StoryDeepAnalysis,
  StoryExplainer,
  StoryScope,
  StoryTranslation,
  VerificationSource,
  VerificationStatus,
} from '../shared/types.js';
import {
  DB_PATH,
  DB_SNAPSHOT_PATH,
  RuntimeSecrets,
  ensureDataDir,
  getCiEnvSettingsOverrides,
  getDefaultSettings,
  getEnvSecrets,
} from './config.js';

let dbInstance: DatabaseSync | null = null;

function runInTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // Ignore rollback errors if connection is already broken
    }
    throw err;
  }
}

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  ensureDataDir();
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  initializeSchema(db);
  dbInstance = db;
  return db;
}

export function closeDbCleanly(): void {
  if (!dbInstance) return;
  try {
    dbInstance.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch {
    // Ignore if already closed
  }
  try {
    dbInstance.close();
  } catch {
    // Ignore
  }
  dbInstance = null;
}

const SECRET_TOKEN_RE = /(apify_api_[A-Za-z0-9]{10,}|AIza[0-9A-Za-z\-_]{20,}|sk-ant-[A-Za-z0-9\-_]{15,}|sk-proj-[A-Za-z0-9\-_]{15,})/;

export interface DbIntegrityResult {
  ok: boolean;
  dbPath: string;
  sizeBytes: number;
  integrityOutput: string;
  editionCount: number;
  storyCount: number;
  tweetCount: number;
  hasRuntimeSecrets: boolean;
  error?: string;
}

/**
 * Verifies a SQLite database file opens cleanly, passes `PRAGMA integrity_check`,
 * and contains the expected schema tables.
 */
export function verifyDatabaseIntegrity(dbPath = DB_PATH): DbIntegrityResult {
  if (!fs.existsSync(dbPath)) {
    return {
      ok: false,
      dbPath,
      sizeBytes: 0,
      integrityOutput: 'missing',
      editionCount: 0,
      storyCount: 0,
      tweetCount: 0,
      hasRuntimeSecrets: false,
      error: `Database file does not exist: ${dbPath}`,
    };
  }

  const stat = fs.statSync(dbPath);
  if (stat.size === 0) {
    return {
      ok: false,
      dbPath,
      sizeBytes: 0,
      integrityOutput: 'empty',
      editionCount: 0,
      storyCount: 0,
      tweetCount: 0,
      hasRuntimeSecrets: false,
      error: `Database file is 0 bytes: ${dbPath}`,
    };
  }

  let checkDb: DatabaseSync | null = null;
  try {
    checkDb = new DatabaseSync(dbPath, { readOnly: true });
    checkDb.exec('PRAGMA busy_timeout = 5000;');
    const rows = checkDb.prepare('PRAGMA integrity_check;').all() as Array<{
      integrity_check?: string;
    }>;
    const messages = rows.map((r) => String(r.integrity_check || '')).filter(Boolean);
    const integrityOutput = messages.join('; ') || 'unknown';
    if (messages.length !== 1 || messages[0].toLowerCase() !== 'ok') {
      return {
        ok: false,
        dbPath,
        sizeBytes: stat.size,
        integrityOutput,
        editionCount: 0,
        storyCount: 0,
        tweetCount: 0,
        hasRuntimeSecrets: false,
        error: `PRAGMA integrity_check failed: ${integrityOutput}`,
      };
    }

    const tables = checkDb
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as Array<{ name: string }>;
    const tableSet = new Set(tables.map((t) => t.name));
    const required = ['settings', 'tweets', 'editions', 'stories', 'scrape_runs'];
    const missing = required.filter((t) => !tableSet.has(t));
    if (missing.length > 0) {
      return {
        ok: false,
        dbPath,
        sizeBytes: stat.size,
        integrityOutput,
        editionCount: 0,
        storyCount: 0,
        tweetCount: 0,
        hasRuntimeSecrets: false,
        error: `Missing required tables: ${missing.join(', ')}`,
      };
    }

    const ed = checkDb.prepare('SELECT COUNT(*) as c FROM editions').get() as { c: number };
    const st = checkDb.prepare('SELECT COUNT(*) as c FROM stories').get() as { c: number };
    const tw = checkDb.prepare('SELECT COUNT(*) as c FROM tweets').get() as { c: number };
    const sec = checkDb
      .prepare("SELECT COUNT(*) as c FROM settings WHERE key = 'runtime_secrets'")
      .get() as { c: number };

    return {
      ok: true,
      dbPath,
      sizeBytes: stat.size,
      integrityOutput: 'ok',
      editionCount: Number(ed.c || 0),
      storyCount: Number(st.c || 0),
      tweetCount: Number(tw.c || 0),
      hasRuntimeSecrets: Number(sec.c || 0) > 0,
    };
  } catch (err) {
    return {
      ok: false,
      dbPath,
      sizeBytes: stat.size,
      integrityOutput: 'error',
      editionCount: 0,
      storyCount: 0,
      tweetCount: 0,
      hasRuntimeSecrets: false,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    try {
      checkDb?.close();
    } catch {
      // Ignore
    }
  }
}

/**
 * Produces an atomic, self-contained SQLite snapshot using `VACUUM INTO` (no -wal/-shm dependency),
 * physically scrubs `runtime_secrets` (and re-VACUUMs freed pages), verifies zero leaked tokens,
 * and asserts `PRAGMA integrity_check === 'ok'`.
 */
export function createVerifiedSnapshot(outputPath = DB_SNAPSHOT_PATH): DbIntegrityResult {
  const db = getDb();
  const resolvedOut = path.resolve(outputPath);
  const outDir = path.dirname(resolvedOut);
  fs.mkdirSync(outDir, { recursive: true });

  const tmpPath = `${resolvedOut}.${process.pid}.${Date.now()}.tmp`;
  if (fs.existsSync(tmpPath)) {
    fs.unlinkSync(tmpPath);
  }

  try {
    // 1. Flush WAL and create atomic self-contained single-file snapshot
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    const escapedPath = tmpPath.replace(/'/g, "''");
    db.exec(`VACUUM INTO '${escapedPath}';`);

    // 2. Scrub any persisted runtime_secrets from the snapshot copy and overwrite freed pages via VACUUM
    const snapDb = new DatabaseSync(tmpPath);
    try {
      snapDb.exec('PRAGMA journal_mode = DELETE;');
      snapDb.exec('PRAGMA secure_delete = ON;');
      snapDb.prepare("DELETE FROM settings WHERE key = 'runtime_secrets'").run();

      // Verify zero secret tokens remain anywhere in settings
      const settingRows = snapDb.prepare('SELECT key, value FROM settings').all() as Array<{
        key: string;
        value: string;
      }>;
      for (const row of settingRows) {
        if (row.key === 'runtime_secrets') {
          throw new Error('Refusing to emit snapshot: runtime_secrets row still present.');
        }
        if (SECRET_TOKEN_RE.test(row.value)) {
          throw new Error(
            `Refusing to emit snapshot: detected secret token pattern in settings.${row.key}.`,
          );
        }
      }

      snapDb.exec('VACUUM;');
    } finally {
      snapDb.close();
    }

    // Remove any auxiliary journal files if created
    for (const suffix of ['-wal', '-shm', '-journal']) {
      const aux = `${tmpPath}${suffix}`;
      if (fs.existsSync(aux)) fs.unlinkSync(aux);
    }

    // 3. Verify integrity of the final snapshot before moving into place
    const report = verifyDatabaseIntegrity(tmpPath);
    if (!report.ok) {
      throw new Error(`Snapshot integrity verification failed: ${report.error || report.integrityOutput}`);
    }
    if (report.hasRuntimeSecrets) {
      throw new Error('Refusing to emit snapshot: runtime_secrets detected after scrubbing.');
    }

    fs.renameSync(tmpPath, resolvedOut);
    return { ...report, dbPath: resolvedOut };
  } catch (err) {
    if (fs.existsSync(tmpPath)) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup error
      }
    }
    throw err;
  }
}

function initializeSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tweets (
      id TEXT PRIMARY KEY,
      author_handle TEXT NOT NULL,
      author_name TEXT NOT NULL,
      author_avatar TEXT,
      author_verified INTEGER NOT NULL DEFAULT 0,
      author_followers INTEGER,
      text TEXT NOT NULL,
      url TEXT NOT NULL,
      posted_at TEXT NOT NULL,
      scraped_at TEXT NOT NULL,
      likes INTEGER NOT NULL DEFAULT 0,
      reposts INTEGER NOT NULL DEFAULT 0,
      replies INTEGER NOT NULL DEFAULT 0,
      quotes INTEGER NOT NULL DEFAULT 0,
      bookmarks INTEGER NOT NULL DEFAULT 0,
      views INTEGER NOT NULL DEFAULT 0,
      media_urls TEXT NOT NULL DEFAULT '[]',
      external_urls TEXT NOT NULL DEFAULT '[]',
      quoted_author TEXT,
      quoted_text TEXT,
      is_reply INTEGER NOT NULL DEFAULT 0,
      is_repost INTEGER NOT NULL DEFAULT 0,
      source TEXT NOT NULL,
      source_channel TEXT NOT NULL DEFAULT 'home',
      pre_score REAL NOT NULL DEFAULT 0,
      used_in_story_id TEXT,
      filter_note TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_tweets_scraped_at ON tweets(scraped_at DESC);
    CREATE INDEX IF NOT EXISTS idx_tweets_posted_at ON tweets(posted_at DESC);
    CREATE INDEX IF NOT EXISTS idx_tweets_pre_score ON tweets(pre_score DESC);

    CREATE TABLE IF NOT EXISTS editions (
      date TEXT PRIMARY KEY,
      edition_number INTEGER NOT NULL,
      title TEXT NOT NULL,
      executive_brief TEXT NOT NULL,
      top_themes TEXT NOT NULL DEFAULT '[]',
      editorial_note TEXT NOT NULL DEFAULT '',
      is_demo INTEGER NOT NULL DEFAULT 0,
      story_count INTEGER NOT NULL DEFAULT 0,
      important_count INTEGER NOT NULL DEFAULT 0,
      tweet_count INTEGER NOT NULL DEFAULT 0,
      ai_provider_used TEXT NOT NULL DEFAULT 'heuristic',
      translations TEXT,
      audio_url_en TEXT,
      audio_url_fr TEXT,
      audio_duration_sec INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS stories (
      id TEXT PRIMARY KEY,
      edition_date TEXT NOT NULL,
      slug TEXT NOT NULL,
      headline TEXT NOT NULL,
      dek TEXT NOT NULL,
      summary TEXT NOT NULL,
      body_paragraphs TEXT NOT NULL DEFAULT '[]',
      why_it_matters TEXT NOT NULL DEFAULT '',
      key_points TEXT NOT NULL DEFAULT '[]',
      explainer TEXT,
      deep_analysis TEXT,
      category TEXT NOT NULL,
      is_important INTEGER NOT NULL DEFAULT 0,
      importance_score INTEGER NOT NULL DEFAULT 50,
      reading_rank INTEGER NOT NULL DEFAULT 99,
      priority_tier TEXT NOT NULL DEFAULT 'worth_scanning',
      priority_reason TEXT NOT NULL DEFAULT '',
      urgency TEXT NOT NULL DEFAULT 'standard',
      tags TEXT NOT NULL DEFAULT '[]',
      read_time_minutes INTEGER NOT NULL DEFAULT 2,
      source_tweet_ids TEXT NOT NULL DEFAULT '[]',
      verification_status TEXT NOT NULL DEFAULT 'corroborated',
      verification_confidence INTEGER NOT NULL DEFAULT 75,
      verification_summary TEXT NOT NULL DEFAULT '',
      verification_query TEXT NOT NULL DEFAULT '',
      verification_sources TEXT NOT NULL DEFAULT '[]',
      is_published INTEGER NOT NULL DEFAULT 1,
      translations TEXT,
      audio_url_en TEXT,
      audio_url_fr TEXT,
      audio_duration_sec INTEGER,
      audio_chapters_en TEXT,
      audio_chapters_fr TEXT,
      bookmarked INTEGER NOT NULL DEFAULT 0,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (edition_date) REFERENCES editions(date) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_stories_edition ON stories(edition_date, importance_score DESC);
    CREATE INDEX IF NOT EXISTS idx_stories_category ON stories(category);
    CREATE INDEX IF NOT EXISTS idx_stories_important ON stories(is_important, importance_score DESC);

    CREATE TABLE IF NOT EXISTS scrape_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      status TEXT NOT NULL,
      trigger TEXT NOT NULL,
      scraper_mode TEXT NOT NULL,
      tweets_fetched INTEGER NOT NULL DEFAULT 0,
      new_tweets INTEGER NOT NULL DEFAULT 0,
      stories_generated INTEGER NOT NULL DEFAULT 0,
      ai_provider TEXT NOT NULL DEFAULT 'auto',
      estimated_cost_usd REAL NOT NULL DEFAULT 0,
      error_message TEXT,
      logs TEXT NOT NULL DEFAULT '[]'
    );
  `);

  // Safe schema migrations for existing SQLite databases
  const storyCols = db.prepare('PRAGMA table_info(stories)').all() as Array<{ name: string }>;
  const colNames = new Set(storyCols.map((c) => c.name));
  if (!colNames.has('reading_rank')) {
    db.exec('ALTER TABLE stories ADD COLUMN reading_rank INTEGER NOT NULL DEFAULT 99;');
  }
  if (!colNames.has('priority_tier')) {
    db.exec("ALTER TABLE stories ADD COLUMN priority_tier TEXT NOT NULL DEFAULT 'worth_scanning';");
  }
  if (!colNames.has('priority_reason')) {
    db.exec("ALTER TABLE stories ADD COLUMN priority_reason TEXT NOT NULL DEFAULT '';");
  }
  if (!colNames.has('verification_status')) {
    db.exec("ALTER TABLE stories ADD COLUMN verification_status TEXT NOT NULL DEFAULT 'corroborated';");
  }
  if (!colNames.has('verification_confidence')) {
    db.exec('ALTER TABLE stories ADD COLUMN verification_confidence INTEGER NOT NULL DEFAULT 75;');
  }
  if (!colNames.has('verification_summary')) {
    db.exec("ALTER TABLE stories ADD COLUMN verification_summary TEXT NOT NULL DEFAULT '';");
  }
  if (!colNames.has('verification_query')) {
    db.exec("ALTER TABLE stories ADD COLUMN verification_query TEXT NOT NULL DEFAULT '';");
  }
  if (!colNames.has('verification_sources')) {
    db.exec("ALTER TABLE stories ADD COLUMN verification_sources TEXT NOT NULL DEFAULT '[]';");
  }
  if (!colNames.has('is_published')) {
    db.exec('ALTER TABLE stories ADD COLUMN is_published INTEGER NOT NULL DEFAULT 1;');
  }
  if (!colNames.has('explainer')) {
    db.exec('ALTER TABLE stories ADD COLUMN explainer TEXT;');
  }
  if (!colNames.has('deep_analysis')) {
    db.exec('ALTER TABLE stories ADD COLUMN deep_analysis TEXT;');
  }
  if (!colNames.has('translations')) {
    db.exec('ALTER TABLE stories ADD COLUMN translations TEXT;');
  }
  if (!colNames.has('audio_url_en')) {
    db.exec('ALTER TABLE stories ADD COLUMN audio_url_en TEXT;');
  }
  if (!colNames.has('audio_url_fr')) {
    db.exec('ALTER TABLE stories ADD COLUMN audio_url_fr TEXT;');
  }
  if (!colNames.has('audio_duration_sec')) {
    db.exec('ALTER TABLE stories ADD COLUMN audio_duration_sec INTEGER;');
  }
  if (!colNames.has('audio_chapters_en')) {
    db.exec('ALTER TABLE stories ADD COLUMN audio_chapters_en TEXT;');
  }
  if (!colNames.has('audio_chapters_fr')) {
    db.exec('ALTER TABLE stories ADD COLUMN audio_chapters_fr TEXT;');
  }
  if (!colNames.has('scope')) {
    db.exec("ALTER TABLE stories ADD COLUMN scope TEXT NOT NULL DEFAULT 'international';");
  }

  const editionCols = db.prepare('PRAGMA table_info(editions)').all() as Array<{ name: string }>;
  const edColNames = new Set(editionCols.map((c) => c.name));
  if (!edColNames.has('translations')) {
    db.exec('ALTER TABLE editions ADD COLUMN translations TEXT;');
  }
  if (!edColNames.has('audio_url_en')) {
    db.exec('ALTER TABLE editions ADD COLUMN audio_url_en TEXT;');
  }
  if (!edColNames.has('audio_url_fr')) {
    db.exec('ALTER TABLE editions ADD COLUMN audio_url_fr TEXT;');
  }
  if (!edColNames.has('audio_duration_sec')) {
    db.exec('ALTER TABLE editions ADD COLUMN audio_duration_sec INTEGER;');
  }
  if (!edColNames.has('market_pulse')) {
    db.exec('ALTER TABLE editions ADD COLUMN market_pulse TEXT;');
  }
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

// ---------- SETTINGS & SECRETS ----------

export function loadSettings(): BotSettings {
  const db = getDb();
  const defaults = getDefaultSettings();
  const ciOverrides = getCiEnvSettingsOverrides();
  const row = db
    .prepare('SELECT value FROM settings WHERE key = ?')
    .get('bot_settings') as { value?: string } | undefined;

  if (!row?.value) {
    return { ...defaults, ...ciOverrides };
  }
  const saved = safeJsonParse<Partial<BotSettings>>(row.value, {});
  const mergedCategories =
    Array.isArray(saved.categories) && saved.categories.length > 0
      ? (() => {
          const hasLawCategory = saved.categories.some(
            (c) => c.name.toLowerCase() === 'law, policy & regulation',
          );
          if (hasLawCategory) return saved.categories;
          const lawCat = defaults.categories.find((c) => c.id === 'Law, Policy & Regulation');
          return lawCat ? [lawCat, ...saved.categories] : saved.categories;
        })()
      : defaults.categories;

  return {
    ...defaults,
    ...saved,
    ...ciOverrides,
    beatPresets: {
      ...defaults.beatPresets,
      ...(saved.beatPresets || {}),
      ...(ciOverrides.beatPresets || {}),
    },
    categories: mergedCategories,
  };
}

export function saveSettings(partial: Partial<BotSettings>): BotSettings {
  const db = getDb();
  const merged: BotSettings = {
    ...loadSettings(),
    ...partial,
  };
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO settings (key, value, updated_at)
     VALUES ('bot_settings', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(JSON.stringify(merged), now);
  return merged;
}

export function loadSecrets(): RuntimeSecrets {
  const db = getDb();
  const env = getEnvSecrets();
  const preferEnv = process.env.CI === 'true' || process.env.ENV_OVERRIDES_DB === 'true';
  const row = db
    .prepare('SELECT value FROM settings WHERE key = ?')
    .get('runtime_secrets') as { value?: string } | undefined;

  const stored = safeJsonParse<Partial<RuntimeSecrets>>(row?.value, {});
  if (preferEnv) {
    return {
      apifyToken: env.apifyToken || stored.apifyToken?.trim() || '',
      geminiApiKey: env.geminiApiKey || stored.geminiApiKey?.trim() || '',
      openaiApiKey: env.openaiApiKey || stored.openaiApiKey?.trim() || '',
      anthropicApiKey: env.anthropicApiKey || stored.anthropicApiKey?.trim() || '',
    };
  }
  return {
    apifyToken: stored.apifyToken?.trim() || env.apifyToken,
    geminiApiKey: stored.geminiApiKey?.trim() || env.geminiApiKey,
    openaiApiKey: stored.openaiApiKey?.trim() || env.openaiApiKey,
    anthropicApiKey: stored.anthropicApiKey?.trim() || env.anthropicApiKey,
  };
}

export function saveSecrets(partial: Partial<RuntimeSecrets>): void {
  const db = getDb();
  const existingRow = db
    .prepare('SELECT value FROM settings WHERE key = ?')
    .get('runtime_secrets') as { value?: string } | undefined;
  const existing = safeJsonParse<Partial<RuntimeSecrets>>(existingRow?.value, {});
  const updated: Partial<RuntimeSecrets> = { ...existing };

  for (const key of [
    'apifyToken',
    'geminiApiKey',
    'openaiApiKey',
    'anthropicApiKey',
  ] as const) {
    if (partial[key] !== undefined) {
      const trimmed = partial[key]!.trim();
      if (trimmed === '__CLEAR__') {
        delete updated[key];
      } else if (trimmed.length > 0) {
        updated[key] = trimmed;
      }
    }
  }

  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO settings (key, value, updated_at)
     VALUES ('runtime_secrets', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(JSON.stringify(updated), now);
}

// ---------- TWEETS ----------

function mapRowToTweet(row: Record<string, unknown>): RawTweet {
  return {
    id: String(row.id),
    authorHandle: String(row.author_handle),
    authorName: String(row.author_name),
    authorAvatar: row.author_avatar ? String(row.author_avatar) : undefined,
    authorVerified: Boolean(row.author_verified),
    authorFollowers:
      row.author_followers !== null && row.author_followers !== undefined
        ? Number(row.author_followers)
        : undefined,
    text: String(row.text),
    url: String(row.url),
    postedAt: String(row.posted_at),
    scrapedAt: String(row.scraped_at),
    likes: Number(row.likes || 0),
    reposts: Number(row.reposts || 0),
    replies: Number(row.replies || 0),
    quotes: Number(row.quotes || 0),
    bookmarks: Number(row.bookmarks || 0),
    views: Number(row.views || 0),
    mediaUrls: safeJsonParse<string[]>(row.media_urls, []),
    externalUrls: safeJsonParse<string[]>(row.external_urls, []),
    quotedAuthor: row.quoted_author ? String(row.quoted_author) : undefined,
    quotedText: row.quoted_text ? String(row.quoted_text) : undefined,
    isReply: Boolean(row.is_reply),
    isRepost: Boolean(row.is_repost),
    source: (row.source as RawTweet['source']) || 'playwright',
    sourceChannel: String(row.source_channel || 'home'),
    preScore: Number(row.pre_score || 0),
    usedInStoryId: row.used_in_story_id ? String(row.used_in_story_id) : null,
    filterNote: row.filter_note ? String(row.filter_note) : null,
  };
}

export function upsertTweets(tweets: RawTweet[]): { total: number; inserted: number } {
  const db = getDb();
  let inserted = 0;

  const checkStmt = db.prepare('SELECT id FROM tweets WHERE id = ?');
  const upsertStmt = db.prepare(`
    INSERT INTO tweets (
      id, author_handle, author_name, author_avatar, author_verified, author_followers,
      text, url, posted_at, scraped_at, likes, reposts, replies, quotes, bookmarks, views,
      media_urls, external_urls, quoted_author, quoted_text, is_reply, is_repost,
      source, source_channel, pre_score, used_in_story_id, filter_note
    ) VALUES (
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?
    )
    ON CONFLICT(id) DO UPDATE SET
      likes = MAX(tweets.likes, excluded.likes),
      reposts = MAX(tweets.reposts, excluded.reposts),
      replies = MAX(tweets.replies, excluded.replies),
      quotes = MAX(tweets.quotes, excluded.quotes),
      bookmarks = MAX(tweets.bookmarks, excluded.bookmarks),
      views = MAX(tweets.views, excluded.views),
      pre_score = MAX(tweets.pre_score, excluded.pre_score),
      scraped_at = excluded.scraped_at
  `);

  return runInTransaction(db, () => {
    for (const t of tweets) {
      const exists = checkStmt.get(t.id);
      if (!exists) inserted += 1;
      upsertStmt.run(
        t.id,
        t.authorHandle,
        t.authorName,
        t.authorAvatar ?? null,
        t.authorVerified ? 1 : 0,
        t.authorFollowers ?? null,
        t.text,
        t.url,
        t.postedAt,
        t.scrapedAt,
        t.likes,
        t.reposts,
        t.replies,
        t.quotes,
        t.bookmarks,
        t.views,
        JSON.stringify(t.mediaUrls || []),
        JSON.stringify(t.externalUrls || []),
        t.quotedAuthor ?? null,
        t.quotedText ?? null,
        t.isReply ? 1 : 0,
        t.isRepost ? 1 : 0,
        t.source,
        t.sourceChannel,
        t.preScore,
        t.usedInStoryId ?? null,
        t.filterNote ?? null,
      );
    }

    return { total: tweets.length, inserted };
  });
}

export function getRecentTweets(hours = 24, includeDemo = false, limit = 600): RawTweet[] {
  const db = getDb();
  const cutoff = new Date(Date.now() - hours * 3600 * 1000).toISOString();
  // Order by recency first (NOT pre_score) so newly inserted tweets with pre_score=0
  // are never starved out before scoreAndFilterTweets() evaluates them.
  const sql = includeDemo
    ? `SELECT * FROM tweets WHERE scraped_at >= ? ORDER BY scraped_at DESC, posted_at DESC LIMIT ?`
    : `SELECT * FROM tweets WHERE source != 'demo' AND scraped_at >= ? ORDER BY scraped_at DESC, posted_at DESC LIMIT ?`;

  const rows = db.prepare(sql).all(cutoff, limit) as Record<string, unknown>[];
  return rows.map(mapRowToTweet);
}

export function getAllRecentTweetsForWire(limit = 200, search?: string): RawTweet[] {
  const db = getDb();
  if (search && search.trim()) {
    const pattern = `%${search.trim()}%`;
    const rows = db
      .prepare(
        `SELECT * FROM tweets
         WHERE text LIKE ? OR author_handle LIKE ? OR author_name LIKE ?
         ORDER BY scraped_at DESC, pre_score DESC
         LIMIT ?`,
      )
      .all(pattern, pattern, pattern, limit) as Record<string, unknown>[];
    return rows.map(mapRowToTweet);
  }
  const rows = db
    .prepare(`SELECT * FROM tweets ORDER BY scraped_at DESC, pre_score DESC LIMIT ?`)
    .all(limit) as Record<string, unknown>[];
  return rows.map(mapRowToTweet);
}

export function getTweetsByIds(ids: string[]): RawTweet[] {
  if (ids.length === 0) return [];
  const db = getDb();
  const placeholders = ids.map(() => '?').join(',');
  const rows = db
    .prepare(`SELECT * FROM tweets WHERE id IN (${placeholders})`)
    .all(...ids) as Record<string, unknown>[];
  const map = new Map(rows.map((r) => [String(r.id), mapRowToTweet(r)]));
  return ids.map((id) => map.get(id)).filter((t): t is RawTweet => Boolean(t));
}

export function updateTweetScoring(
  tweetId: string,
  preScore: number,
  filterNote: string | null,
  usedInStoryId?: string | null,
  cleanedText?: string,
): void {
  const db = getDb();
  if (usedInStoryId !== undefined) {
    db.prepare(
      `UPDATE tweets SET pre_score = ?, filter_note = ?, used_in_story_id = ?, text = COALESCE(?, text) WHERE id = ?`,
    ).run(preScore, filterNote, usedInStoryId, cleanedText ?? null, tweetId);
  } else {
    db.prepare(
      `UPDATE tweets SET pre_score = ?, filter_note = ?, text = COALESCE(?, text) WHERE id = ?`,
    ).run(preScore, filterNote, cleanedText ?? null, tweetId);
  }
}

export function deleteDemoData(): void {
  const db = getDb();
  runInTransaction(db, () => {
    db.prepare(`DELETE FROM editions WHERE is_demo = 1`).run();
    db.prepare(`DELETE FROM tweets WHERE source = 'demo'`).run();
  });
}

// ---------- EDITIONS & STORIES ----------

function mapRowToEdition(row: Record<string, unknown>): Edition {
  return {
    date: String(row.date),
    editionNumber: Number(row.edition_number),
    title: String(row.title),
    executiveBrief: String(row.executive_brief),
    topThemes: safeJsonParse<string[]>(row.top_themes, []),
    editorialNote: String(row.editorial_note || ''),
    isDemo: Boolean(row.is_demo),
    storyCount: Number(row.story_count || 0),
    importantCount: Number(row.important_count || 0),
    tweetCount: Number(row.tweet_count || 0),
    aiProviderUsed: String(row.ai_provider_used || 'heuristic'),
    marketPulse: row.market_pulse
      ? safeJsonParse<MarketIndicator[] | undefined>(row.market_pulse, undefined)
      : undefined,
    translations: row.translations
      ? safeJsonParse<{ fr?: EditionTranslation } | undefined>(row.translations, undefined)
      : undefined,
    audioUrlEn: row.audio_url_en ? String(row.audio_url_en) : undefined,
    audioUrlFr: row.audio_url_fr ? String(row.audio_url_fr) : undefined,
    audioDurationSec:
      row.audio_duration_sec !== null && row.audio_duration_sec !== undefined
        ? Number(row.audio_duration_sec)
        : undefined,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapRowToStory(row: Record<string, unknown>, hydrateSources = true): Story {
  const sourceTweetIds = safeJsonParse<string[]>(row.source_tweet_ids, []);
  return {
    id: String(row.id),
    editionDate: String(row.edition_date),
    slug: String(row.slug),
    headline: String(row.headline),
    dek: String(row.dek),
    summary: String(row.summary),
    bodyParagraphs: safeJsonParse<string[]>(row.body_paragraphs, []),
    whyItMatters: String(row.why_it_matters || ''),
    keyPoints: safeJsonParse<string[]>(row.key_points, []),
    explainer: row.explainer ? safeJsonParse<StoryExplainer | undefined>(row.explainer, undefined) : undefined,
    deepAnalysis: row.deep_analysis
      ? safeJsonParse<StoryDeepAnalysis | undefined>(row.deep_analysis, undefined)
      : undefined,
    category: String(row.category),
    scope: (row.scope === 'national' ? 'national' : 'international') as StoryScope,
    isImportant: Boolean(row.is_important),
    importanceScore: Number(row.importance_score || 50),
    readingRank: Number(row.reading_rank || 99),
    priorityTier:
      row.priority_tier === 'must_read' ||
      row.priority_tier === 'should_read' ||
      row.priority_tier === 'worth_scanning' ||
      row.priority_tier === 'optional'
        ? row.priority_tier
        : Boolean(row.is_important)
          ? 'must_read'
          : 'worth_scanning',
    priorityReason: String(row.priority_reason || ''),
    urgency: (row.urgency as Story['urgency']) || 'standard',
    tags: safeJsonParse<string[]>(row.tags, []),
    readTimeMinutes: Number(row.read_time_minutes || 2),
    sourceTweetIds,
    sources: hydrateSources ? getTweetsByIds(sourceTweetIds) : undefined,
    verificationStatus: (
      ['verified', 'corroborated', 'developing', 'recycled', 'fake_or_unverified'].includes(
        String(row.verification_status),
      )
        ? String(row.verification_status)
        : 'corroborated'
    ) as VerificationStatus,
    verificationConfidence: Number(row.verification_confidence ?? 75),
    verificationSummary: String(row.verification_summary || ''),
    verificationQuery: String(row.verification_query || ''),
    verificationSources: safeJsonParse<VerificationSource[]>(row.verification_sources, []),
    isPublished: row.is_published === undefined ? true : Boolean(row.is_published),
    translations: row.translations
      ? safeJsonParse<{ fr?: StoryTranslation } | undefined>(row.translations, undefined)
      : undefined,
    audioUrlEn: row.audio_url_en ? String(row.audio_url_en) : undefined,
    audioUrlFr: row.audio_url_fr ? String(row.audio_url_fr) : undefined,
    audioDurationSec:
      row.audio_duration_sec !== null && row.audio_duration_sec !== undefined
        ? Number(row.audio_duration_sec)
        : undefined,
    audioChaptersEn: row.audio_chapters_en
      ? safeJsonParse<AudioChapter[] | undefined>(row.audio_chapters_en, undefined)
      : undefined,
    audioChaptersFr: row.audio_chapters_fr
      ? safeJsonParse<AudioChapter[] | undefined>(row.audio_chapters_fr, undefined)
      : undefined,
    bookmarked: Boolean(row.bookmarked),
    isRead: Boolean(row.is_read),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function getNextEditionNumber(date: string): number {
  const db = getDb();
  const existing = db
    .prepare('SELECT edition_number FROM editions WHERE date = ?')
    .get(date) as { edition_number?: number } | undefined;
  if (existing?.edition_number) return existing.edition_number;

  const maxRow = db
    .prepare('SELECT MAX(edition_number) as max_num FROM editions')
    .get() as { max_num?: number | null } | undefined;
  return (maxRow?.max_num || 0) + 1;
}

export function saveEditionAndStories(
  edition: Edition,
  publishedStories: Story[],
  rejectedStories: Story[] = [],
): void {
  const db = getDb();

  runInTransaction(db, () => {
    // Preserve bookmarks/read flags for matching headlines on incremental daily refresh
    const prevRows = db
      .prepare('SELECT id, slug, bookmarked, is_read FROM stories WHERE edition_date = ?')
      .all(edition.date) as { id: string; slug: string; bookmarked: number; is_read: number }[];
    const prevState = new Map(
      prevRows.map((r) => [r.slug, { bookmarked: Boolean(r.bookmarked), isRead: Boolean(r.is_read) }]),
    );

    // Clear stale used_in_story_id references pointing to stories being replaced for this edition
    if (prevRows.length > 0) {
      const clearTweetRef = db.prepare(
        'UPDATE tweets SET used_in_story_id = NULL WHERE used_in_story_id = ?',
      );
      for (const prev of prevRows) {
        clearTweetRef.run(prev.id);
      }
    }

    db.prepare(`
      INSERT INTO editions (
        date, edition_number, title, executive_brief, top_themes, editorial_note,
        is_demo, story_count, important_count, tweet_count, ai_provider_used, market_pulse, translations,
        audio_url_en, audio_url_fr, audio_duration_sec, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(date) DO UPDATE SET
        title = excluded.title,
        executive_brief = excluded.executive_brief,
        top_themes = excluded.top_themes,
        editorial_note = excluded.editorial_note,
        is_demo = excluded.is_demo,
        story_count = excluded.story_count,
        important_count = excluded.important_count,
        tweet_count = excluded.tweet_count,
        ai_provider_used = excluded.ai_provider_used,
        market_pulse = excluded.market_pulse,
        translations = excluded.translations,
        audio_url_en = excluded.audio_url_en,
        audio_url_fr = excluded.audio_url_fr,
        audio_duration_sec = excluded.audio_duration_sec,
        updated_at = excluded.updated_at
    `).run(
      edition.date,
      edition.editionNumber,
      edition.title,
      edition.executiveBrief,
      JSON.stringify(edition.topThemes),
      edition.editorialNote,
      edition.isDemo ? 1 : 0,
      publishedStories.length,
      publishedStories.filter((s) => s.isImportant).length,
      edition.tweetCount,
      edition.aiProviderUsed,
      edition.marketPulse ? JSON.stringify(edition.marketPulse) : null,
      edition.translations ? JSON.stringify(edition.translations) : null,
      edition.audioUrlEn ?? null,
      edition.audioUrlFr ?? null,
      edition.audioDurationSec ?? null,
      edition.createdAt,
      edition.updatedAt,
    );

    db.prepare('DELETE FROM stories WHERE edition_date = ?').run(edition.date);

    const insertStory = db.prepare(`
      INSERT INTO stories (
        id, edition_date, slug, headline, dek, summary, body_paragraphs, why_it_matters,
        key_points, explainer, deep_analysis, category, scope, is_important, importance_score, reading_rank, priority_tier, priority_reason,
        urgency, tags, read_time_minutes, source_tweet_ids,
        verification_status, verification_confidence, verification_summary, verification_query, verification_sources, is_published,
        translations, audio_url_en, audio_url_fr, audio_duration_sec, audio_chapters_en, audio_chapters_fr, bookmarked, is_read, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const updateTweetRef = db.prepare('UPDATE tweets SET used_in_story_id = ? WHERE id = ?');

    const allStories = [
      ...publishedStories.map((s) => ({ ...s, isPublished: true })),
      ...rejectedStories.map((s) => ({ ...s, isPublished: false })),
    ];

    for (const s of allStories) {
      const saved = prevState.get(s.slug);
      insertStory.run(
        s.id,
        edition.date,
        s.slug,
        s.headline,
        s.dek,
        s.summary,
        JSON.stringify(s.bodyParagraphs),
        s.whyItMatters,
        JSON.stringify(s.keyPoints),
        s.explainer ? JSON.stringify(s.explainer) : null,
        s.deepAnalysis ? JSON.stringify(s.deepAnalysis) : null,
        s.category,
        s.scope === 'national' ? 'national' : 'international',
        s.isImportant ? 1 : 0,
        s.importanceScore,
        s.readingRank,
        s.priorityTier,
        s.priorityReason,
        s.urgency,
        JSON.stringify(s.tags),
        s.readTimeMinutes,
        JSON.stringify(s.sourceTweetIds),
        s.verificationStatus,
        s.verificationConfidence,
        s.verificationSummary,
        s.verificationQuery,
        JSON.stringify(s.verificationSources || []),
        s.isPublished ? 1 : 0,
        s.translations ? JSON.stringify(s.translations) : null,
        s.audioUrlEn ?? null,
        s.audioUrlFr ?? null,
        s.audioDurationSec ?? null,
        s.audioChaptersEn ? JSON.stringify(s.audioChaptersEn) : null,
        s.audioChaptersFr ? JSON.stringify(s.audioChaptersFr) : null,
        saved?.bookmarked || s.bookmarked ? 1 : 0,
        saved?.isRead || s.isRead ? 1 : 0,
        s.createdAt,
        s.updatedAt,
      );

      if (s.isPublished) {
        for (const tweetId of s.sourceTweetIds) {
          updateTweetRef.run(s.id, tweetId);
        }
      }
    }
  });
}

export function listEditions(limit = 60): Edition[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM editions ORDER BY date DESC LIMIT ?')
    .all(limit) as Record<string, unknown>[];
  return rows.map(mapRowToEdition);
}

export function getEditionWithStories(date?: string): EditionWithStories | null {
  const db = getDb();
  const editionRow = date
    ? (db.prepare('SELECT * FROM editions WHERE date = ?').get(date) as
        | Record<string, unknown>
        | undefined)
    : (db.prepare('SELECT * FROM editions ORDER BY date DESC LIMIT 1').get() as
        | Record<string, unknown>
        | undefined);

  if (!editionRow) return null;
  const edition = mapRowToEdition(editionRow);
  const storyRows = db
    .prepare(
      `SELECT * FROM stories
       WHERE edition_date = ? AND is_published = 1
       ORDER BY reading_rank ASC, importance_score DESC, created_at DESC`,
    )
    .all(edition.date) as Record<string, unknown>[];

  const rejectedRows = db
    .prepare(
      `SELECT * FROM stories
       WHERE edition_date = ? AND is_published = 0
       ORDER BY importance_score DESC, created_at DESC`,
    )
    .all(edition.date) as Record<string, unknown>[];

  return {
    ...edition,
    stories: storyRows.map((r) => mapRowToStory(r, true)),
    rejectedStories: rejectedRows.map((r) => mapRowToStory(r, true)),
  };
}

export function getAllEditionsWithStories(limit = 30): EditionWithStories[] {
  const editions = listEditions(limit);
  return editions
    .map((ed) => getEditionWithStories(ed.date))
    .filter((e): e is EditionWithStories => Boolean(e));
}

export function searchStories(query: string, limit = 40): Story[] {
  const db = getDb();
  const pattern = `%${query.trim()}%`;
  const rows = db
    .prepare(
      `SELECT * FROM stories
       WHERE is_published = 1
         AND (
           headline LIKE ? OR dek LIKE ? OR summary LIKE ?
           OR tags LIKE ? OR category LIKE ? OR COALESCE(translations, '') LIKE ?
         )
       ORDER BY edition_date DESC, importance_score DESC
       LIMIT ?`,
    )
    .all(pattern, pattern, pattern, pattern, pattern, pattern, limit) as Record<string, unknown>[];
  return rows.map((r) => mapRowToStory(r, true));
}

export function getBookmarkedStories(): Story[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM stories WHERE bookmarked = 1 ORDER BY edition_date DESC, importance_score DESC`,
    )
    .all() as Record<string, unknown>[];
  return rows.map((r) => mapRowToStory(r, true));
}

export function updateStoryFlags(
  storyId: string,
  updates: { bookmarked?: boolean; isRead?: boolean },
): Story | null {
  const db = getDb();
  const existing = db.prepare('SELECT * FROM stories WHERE id = ?').get(storyId) as
    | Record<string, unknown>
    | undefined;
  if (!existing) return null;

  const bookmarked =
    updates.bookmarked !== undefined ? (updates.bookmarked ? 1 : 0) : Number(existing.bookmarked);
  const isRead =
    updates.isRead !== undefined ? (updates.isRead ? 1 : 0) : Number(existing.is_read);

  db.prepare('UPDATE stories SET bookmarked = ?, is_read = ?, updated_at = ? WHERE id = ?').run(
    bookmarked,
    isRead,
    new Date().toISOString(),
    storyId,
  );

  const refreshed = db.prepare('SELECT * FROM stories WHERE id = ?').get(storyId) as Record<
    string,
    unknown
  >;
  return mapRowToStory(refreshed, true);
}

// ---------- SCRAPE RUNS ----------

function mapRowToRun(row: Record<string, unknown>): ScrapeRun {
  return {
    id: Number(row.id),
    startedAt: String(row.started_at),
    finishedAt: row.finished_at ? String(row.finished_at) : null,
    status: row.status as ScrapeRun['status'],
    trigger: row.trigger as ScrapeRun['trigger'],
    scraperMode: row.scraper_mode as ScrapeRun['scraperMode'],
    tweetsFetched: Number(row.tweets_fetched || 0),
    newTweets: Number(row.new_tweets || 0),
    storiesGenerated: Number(row.stories_generated || 0),
    aiProvider: String(row.ai_provider || 'auto'),
    estimatedCostUsd: Number(row.estimated_cost_usd || 0),
    errorMessage: row.error_message ? String(row.error_message) : null,
    logs: safeJsonParse<string[]>(row.logs, []),
  };
}

export function createScrapeRun(
  trigger: ScrapeRun['trigger'],
  scraperMode: ScrapeRun['scraperMode'],
  aiProvider: string,
): ScrapeRun {
  const db = getDb();
  const now = new Date().toISOString();
  const res = db
    .prepare(
      `INSERT INTO scrape_runs (started_at, status, trigger, scraper_mode, ai_provider, logs)
       VALUES (?, 'running', ?, ?, ?, '[]')`,
    )
    .run(now, trigger, scraperMode, aiProvider);

  const id = Number(res.lastInsertRowid);
  const row = db.prepare('SELECT * FROM scrape_runs WHERE id = ?').get(id) as Record<
    string,
    unknown
  >;
  return mapRowToRun(row);
}

export function finishScrapeRun(
  id: number,
  updates: {
    status: 'completed' | 'failed';
    tweetsFetched?: number;
    newTweets?: number;
    storiesGenerated?: number;
    aiProvider?: string;
    estimatedCostUsd?: number;
    errorMessage?: string | null;
    logs?: string[];
  },
): void {
  const db = getDb();
  db.prepare(
    `UPDATE scrape_runs SET
      finished_at = ?,
      status = ?,
      tweets_fetched = COALESCE(?, tweets_fetched),
      new_tweets = COALESCE(?, new_tweets),
      stories_generated = COALESCE(?, stories_generated),
      ai_provider = COALESCE(?, ai_provider),
      estimated_cost_usd = COALESCE(?, estimated_cost_usd),
      error_message = ?,
      logs = COALESCE(?, logs)
     WHERE id = ?`,
  ).run(
    new Date().toISOString(),
    updates.status,
    updates.tweetsFetched ?? null,
    updates.newTweets ?? null,
    updates.storiesGenerated ?? null,
    updates.aiProvider ?? null,
    updates.estimatedCostUsd ?? null,
    updates.errorMessage ?? null,
    updates.logs ? JSON.stringify(updates.logs) : null,
    id,
  );
}

export function listScrapeRuns(limit = 25): ScrapeRun[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM scrape_runs ORDER BY id DESC LIMIT ?')
    .all(limit) as Record<string, unknown>[];
  return rows.map(mapRowToRun);
}

/**
 * Cleans up orphaned 'running' scrape_runs left behind by crashes or kills.
 */
export function markInterruptedRunsFailed(): number {
  const db = getDb();
  const now = new Date().toISOString();
  const res = db
    .prepare(
      `UPDATE scrape_runs
       SET status = 'failed',
           finished_at = ?,
           error_message = COALESCE(error_message, 'Interrupted by process exit before completion.')
       WHERE status = 'running'`,
    )
    .run(now);
  return Number(res.changes || 0);
}

export function getLastLiveScrapeTimestamp(): string | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT finished_at, started_at FROM scrape_runs
       WHERE status = 'completed' AND tweets_fetched > 0
       ORDER BY id DESC LIMIT 1`,
    )
    .get() as { finished_at?: string | null; started_at?: string | null } | undefined;
  return row?.finished_at || row?.started_at || null;
}

export function getStatsSummary(): {
  totalEditions: number;
  totalStories: number;
  totalTweets: number;
  totalApifySpendUsd: number;
} {
  const db = getDb();
  const ed = db.prepare('SELECT COUNT(*) as c FROM editions').get() as { c: number };
  const st = db.prepare('SELECT COUNT(*) as c FROM stories').get() as { c: number };
  const tw = db.prepare('SELECT COUNT(*) as c FROM tweets').get() as { c: number };
  const cost = db.prepare('SELECT COALESCE(SUM(estimated_cost_usd), 0) as s FROM scrape_runs').get() as {
    s: number;
  };
  return {
    totalEditions: Number(ed.c || 0),
    totalStories: Number(st.c || 0),
    totalTweets: Number(tw.c || 0),
    totalApifySpendUsd: Number(Number(cost.s || 0).toFixed(4)),
  };
}

export interface MergeArchiveResult {
  mergedEditions: string[];
  mergedStories: number;
  mergedTweets: number;
  copiedAudioFiles: number;
  skippedExistingEditions: string[];
}

/**
 * Safely merges missing non-demo past editions, stories, tweets, and audio files from another
 * SQLite database (e.g. a legacy actions/cache DB or backup) into the active database WITHOUT
 * ever overwriting existing dates in the active database.
 */
export function mergeMissingEditionsFromDb(
  sourceDbPath: string,
  targetAudioDir = path.join(path.dirname(DB_PATH), 'audio'),
): MergeArchiveResult {
  const resolvedSrc = path.resolve(sourceDbPath);
  const check = verifyDatabaseIntegrity(resolvedSrc);
  if (!check.ok) {
    throw new Error(`Cannot merge source DB "${resolvedSrc}": ${check.error || check.integrityOutput}`);
  }

  const targetDb = getDb();
  const srcDb = new DatabaseSync(resolvedSrc, { readOnly: true });

  const mergedEditions: string[] = [];
  const skippedExistingEditions: string[] = [];
  let mergedStories = 0;
  let mergedTweets = 0;
  let copiedAudioFiles = 0;

  try {
    const existingDates = new Set(
      (targetDb.prepare('SELECT date FROM editions WHERE is_demo = 0').all() as Array<{ date: string }>).map(
        (r) => r.date,
      ),
    );

    const srcEditions = srcDb
      .prepare('SELECT * FROM editions WHERE is_demo = 0 ORDER BY date ASC')
      .all() as Record<string, unknown>[];

    const audioToCopy = new Set<string>();

    runInTransaction(targetDb, () => {
      // Remove demo placeholder if we're importing real past editions
      if (srcEditions.length > 0) {
        targetDb.prepare('DELETE FROM editions WHERE is_demo = 1').run();
      }

      const insertEd = targetDb.prepare(`
        INSERT INTO editions (
          date, edition_number, title, executive_brief, top_themes, editorial_note,
          is_demo, story_count, important_count, tweet_count, ai_provider_used, market_pulse, translations,
          audio_url_en, audio_url_fr, audio_duration_sec, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const insertStory = targetDb.prepare(`
        INSERT OR IGNORE INTO stories (
          id, edition_date, slug, headline, dek, summary, body_paragraphs, why_it_matters,
          key_points, explainer, deep_analysis, category, scope, is_important, importance_score,
          reading_rank, priority_tier, priority_reason, urgency, tags, read_time_minutes,
          source_tweet_ids, verification_status, verification_confidence, verification_summary,
          verification_query, verification_sources, is_published, translations,
          audio_url_en, audio_url_fr, audio_duration_sec, audio_chapters_en, audio_chapters_fr,
          bookmarked, is_read, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const insertTweet = targetDb.prepare(`
        INSERT OR IGNORE INTO tweets (
          id, author_handle, author_name, author_avatar, author_verified, author_followers,
          text, url, posted_at, scraped_at, likes, reposts, replies, quotes, bookmarks, views,
          media_urls, external_urls, quoted_author, quoted_text, is_reply, is_repost,
          source, source_channel, pre_score, used_in_story_id, filter_note
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const ed of srcEditions) {
        const date = String(ed.date);
        if (existingDates.has(date)) {
          skippedExistingEditions.push(date);
          continue;
        }

        insertEd.run(
          date,
          Number(ed.edition_number || 1),
          String(ed.title || `Edition — ${date}`),
          String(ed.executive_brief || ''),
          String(ed.top_themes || '[]'),
          String(ed.editorial_note || ''),
          Number(ed.story_count || 0),
          Number(ed.important_count || 0),
          Number(ed.tweet_count || 0),
          String(ed.ai_provider_used || 'heuristic'),
          ed.market_pulse !== undefined ? (ed.market_pulse as string | null) : null,
          ed.translations !== undefined ? (ed.translations as string | null) : null,
          ed.audio_url_en ? String(ed.audio_url_en) : null,
          ed.audio_url_fr ? String(ed.audio_url_fr) : null,
          ed.audio_duration_sec !== null && ed.audio_duration_sec !== undefined
            ? Number(ed.audio_duration_sec)
            : null,
          String(ed.created_at || new Date().toISOString()),
          String(ed.updated_at || new Date().toISOString()),
        );
        mergedEditions.push(date);

        if (ed.audio_url_en) audioToCopy.add(path.basename(String(ed.audio_url_en)));
        if (ed.audio_url_fr) audioToCopy.add(path.basename(String(ed.audio_url_fr)));

        const srcStories = srcDb
          .prepare('SELECT * FROM stories WHERE edition_date = ?')
          .all(date) as Record<string, unknown>[];

        const referencedTweetIds = new Set<string>();
        for (const s of srcStories) {
          const res = insertStory.run(
            String(s.id),
            date,
            String(s.slug),
            String(s.headline),
            String(s.dek || ''),
            String(s.summary || ''),
            String(s.body_paragraphs || '[]'),
            String(s.why_it_matters || ''),
            String(s.key_points || '[]'),
            s.explainer ? String(s.explainer) : null,
            s.deep_analysis ? String(s.deep_analysis) : null,
            String(s.category || 'AI Industry'),
            s.scope === 'national' ? 'national' : 'international',
            Number(s.is_important || 0),
            Number(s.importance_score || 50),
            Number(s.reading_rank || 99),
            String(s.priority_tier || 'worth_scanning'),
            String(s.priority_reason || ''),
            String(s.urgency || 'standard'),
            String(s.tags || '[]'),
            Number(s.read_time_minutes || 2),
            String(s.source_tweet_ids || '[]'),
            String(s.verification_status || 'corroborated'),
            Number(s.verification_confidence ?? 75),
            String(s.verification_summary || ''),
            String(s.verification_query || ''),
            String(s.verification_sources || '[]'),
            s.is_published === undefined ? 1 : Number(s.is_published),
            s.translations ? String(s.translations) : null,
            s.audio_url_en ? String(s.audio_url_en) : null,
            s.audio_url_fr ? String(s.audio_url_fr) : null,
            s.audio_duration_sec !== null && s.audio_duration_sec !== undefined
              ? Number(s.audio_duration_sec)
              : null,
            s.audio_chapters_en ? String(s.audio_chapters_en) : null,
            s.audio_chapters_fr ? String(s.audio_chapters_fr) : null,
            Number(s.bookmarked || 0),
            Number(s.is_read || 0),
            String(s.created_at || new Date().toISOString()),
            String(s.updated_at || new Date().toISOString()),
          );
          if (Number(res.changes || 0) > 0) mergedStories += 1;
          if (s.audio_url_en) audioToCopy.add(path.basename(String(s.audio_url_en)));
          if (s.audio_url_fr) audioToCopy.add(path.basename(String(s.audio_url_fr)));
          for (const tid of safeJsonParse<string[]>(s.source_tweet_ids, [])) {
            referencedTweetIds.add(tid);
          }
        }

        for (const tid of referencedTweetIds) {
          const tw = srcDb.prepare('SELECT * FROM tweets WHERE id = ?').get(tid) as
            | Record<string, unknown>
            | undefined;
          if (!tw) continue;
          const tRes = insertTweet.run(
            String(tw.id),
            String(tw.author_handle),
            String(tw.author_name),
            tw.author_avatar ? String(tw.author_avatar) : null,
            Number(tw.author_verified || 0),
            tw.author_followers !== null && tw.author_followers !== undefined
              ? Number(tw.author_followers)
              : null,
            String(tw.text),
            String(tw.url),
            String(tw.posted_at),
            String(tw.scraped_at),
            Number(tw.likes || 0),
            Number(tw.reposts || 0),
            Number(tw.replies || 0),
            Number(tw.quotes || 0),
            Number(tw.bookmarks || 0),
            Number(tw.views || 0),
            String(tw.media_urls || '[]'),
            String(tw.external_urls || '[]'),
            tw.quoted_author ? String(tw.quoted_author) : null,
            tw.quoted_text ? String(tw.quoted_text) : null,
            Number(tw.is_reply || 0),
            Number(tw.is_repost || 0),
            String(tw.source || 'apify'),
            String(tw.source_channel || 'home'),
            Number(tw.pre_score || 0),
            tw.used_in_story_id ? String(tw.used_in_story_id) : null,
            tw.filter_note ? String(tw.filter_note) : null,
          );
          if (Number(tRes.changes || 0) > 0) mergedTweets += 1;
        }
      }

      // Re-sequence edition_number cleanly in chronological order (1..N) when new past dates were merged
      if (mergedEditions.length > 0) {
        const ordered = targetDb
          .prepare('SELECT date FROM editions WHERE is_demo = 0 ORDER BY date ASC')
          .all() as Array<{ date: string }>;
        const renum = targetDb.prepare('UPDATE editions SET edition_number = ? WHERE date = ?');
        ordered.forEach((row, idx) => renum.run(idx + 1, row.date));
      }
    });

    // Copy any missing referenced audio files from source audio folder
    const srcAudioDir = path.join(path.dirname(resolvedSrc), 'audio');
    if (audioToCopy.size > 0 && fs.existsSync(srcAudioDir)) {
      fs.mkdirSync(targetAudioDir, { recursive: true });
      for (const fileName of audioToCopy) {
        const srcFile = path.join(srcAudioDir, fileName);
        const destFile = path.join(targetAudioDir, fileName);
        if (fs.existsSync(srcFile) && !fs.existsSync(destFile)) {
          fs.copyFileSync(srcFile, destFile);
          copiedAudioFiles += 1;
        }
      }
    }
  } finally {
    try {
      srcDb.close();
    } catch {
      // Ignore
    }
  }

  return {
    mergedEditions,
    mergedStories,
    mergedTweets,
    copiedAudioFiles,
    skippedExistingEditions,
  };
}
