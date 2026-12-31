import { BeatPresets, BotSettings, RawTweet } from '../../shared/types.js';
import { CURATED_BEAT_FEEDS } from '../config.js';
import { LogFn } from './playwrightScraper.js';

export const SCRAPE_BADGER_TWEETS_ACTOR = 'scrape.badger/twitter-tweets-scraper';
export const SCRAPE_BADGER_USER_ACTOR = 'scrape.badger/twitter-user-scraper';
export const SCRAPE_BADGER_LISTS_ACTOR = 'scrape.badger/twitter-lists-scraper';

const MAX_X_QUERY_LENGTH = 490;

/**
 * Targeted negative search terms that strip holiday/New-Year fluff and countdown spam
 * WITHOUT excluding genuine "effective January 1" / "new 2027 law" news reports.
 */
const HOLIDAY_DISTRACTION_EXCLUSIONS = [
  '-"happy new year"',
  '-"new year\'s eve"',
  '-"new years eve"',
  '-"happy 2027"',
  '-fireworks',
  '-"new year resolution"',
  '-"new year gift"',
  '-"ring in"',
];

interface ApifyRunStartResponse {
  data?: {
    id: string;
    status: string;
    defaultDatasetId: string;
    usageTotalUsd?: number;
  };
  error?: { message?: string };
}

function toNumber(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const n = Number(v.replace(/,/g, '').trim());
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function safeIso(v: unknown): string {
  if (typeof v === 'string' && v.trim()) {
    const d = new Date(v);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return new Date().toISOString();
}

function isExternalNonXUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  return (
    !trimmed.includes('x.com/') &&
    !trimmed.includes('twitter.com/') &&
    !trimmed.includes('t.co/')
  );
}

/**
 * Normalizes tweet records from ScrapeBadger, altimis/scweet, and apidojo Apify actors
 * into our unified RawTweet shape.
 */
export function normalizeApifyItem(
  item: Record<string, unknown>,
  fallbackChannel = 'apify',
): RawTweet | null {
  // Ignore soft error/notice/paywall rows emitted by actors (e.g. paid_plan_required)
  if ((item.error || item.status === 'paid_plan_required') && !item.id && !item.tweet_id) {
    return null;
  }

  const tweetObj = (
    item.tweet && typeof item.tweet === 'object' ? item.tweet : {}
  ) as Record<string, unknown>;
  const userObj = (
    item.user && typeof item.user === 'object'
      ? item.user
      : item.author && typeof item.author === 'object'
        ? item.author
        : item.user_info && typeof item.user_info === 'object'
          ? item.user_info
          : {}
  ) as Record<string, unknown>;

  const id = String(
    item.id || item.tweet_id || tweetObj.id_str || tweetObj.rest_id || '',
  ).trim();
  const text = String(
    item.full_text ||
      item.fullText ||
      item.text ||
      tweetObj.full_text ||
      '',
  ).trim();
  if (!id || !text) return null;

  const rawHandle = String(
    item.username ||
      item.screen_name ||
      item.handle ||
      userObj.userName ||
      userObj.screen_name ||
      userObj.username ||
      'unknown',
  ).replace(/^@/, '');

  const authorName = String(
    item.user_name ||
      userObj.name ||
      item.author_name ||
      rawHandle,
  );
  const authorAvatar =
    typeof item.user_profile_image_url === 'string'
      ? item.user_profile_image_url
      : typeof userObj.profilePicture === 'string'
        ? userObj.profilePicture
        : typeof userObj.profile_image_url_https === 'string'
          ? userObj.profile_image_url_https
          : typeof userObj.profileImageUrl === 'string'
            ? userObj.profileImageUrl
            : undefined;

  const authorVerified = Boolean(
    item.user_is_blue_verified ||
      item.user_verified ||
      userObj.isBlueVerified ||
      userObj.isVerified ||
      userObj.is_blue_verified ||
      userObj.verified ||
      item.verified,
  );

  const rawFollowers =
    item.user_followers_count ??
    userObj.followers_count ??
    userObj.followers;
  const authorFollowers =
    rawFollowers !== undefined && rawFollowers !== null
      ? toNumber(rawFollowers)
      : undefined;

  const url = String(
    item.tweet_url || item.url || `https://x.com/${rawHandle}/status/${id}`,
  );

  const mediaUrls: string[] = [];
  const externalUrls: string[] = [];

  // 1. Entities URLs (Scweet / Apidojo)
  const entities = (tweetObj.entities || item.entities) as
    | Record<string, unknown>
    | undefined;
  if (Array.isArray(entities?.urls)) {
    for (const u of entities.urls as Record<string, unknown>[]) {
      const expanded =
        typeof u.expanded_url === 'string'
          ? u.expanded_url
          : typeof u.url === 'string'
            ? u.url
            : '';
      if (expanded && isExternalNonXUrl(expanded)) {
        externalUrls.push(expanded);
      }
    }
  }

  // 2. Top-level urls array (ScrapeBadger)
  if (Array.isArray(item.urls)) {
    for (const u of item.urls as unknown[]) {
      const candidate =
        typeof u === 'string'
          ? u
          : u && typeof u === 'object'
            ? String(
                (u as Record<string, unknown>).expanded_url ||
                  (u as Record<string, unknown>).expandedUrl ||
                  (u as Record<string, unknown>).url ||
                  '',
              )
            : '';
      if (candidate && isExternalNonXUrl(candidate) && !externalUrls.includes(candidate)) {
        externalUrls.push(candidate);
      }
    }
  }

  // 3. Extended entities media (Scweet / Apidojo)
  const extEntities = (tweetObj.extended_entities || item.extendedEntities) as
    | Record<string, unknown>
    | undefined;
  const extMediaList = Array.isArray(extEntities?.media)
    ? (extEntities.media as Record<string, unknown>[])
    : [];
  for (const m of extMediaList) {
    if (typeof m.media_url_https === 'string' && !mediaUrls.includes(m.media_url_https)) {
      mediaUrls.push(m.media_url_https);
    }
  }

  // 4. Top-level media array (ScrapeBadger / Apidojo)
  if (Array.isArray(item.media)) {
    for (const m of item.media as unknown[]) {
      const mUrl =
        typeof m === 'string'
          ? m
          : m && typeof m === 'object'
            ? String(
                (m as Record<string, unknown>).url ||
                  (m as Record<string, unknown>).media_url_https ||
                  '',
              )
            : '';
      if (mUrl && !mediaUrls.includes(mUrl)) {
        mediaUrls.push(mUrl);
      }
    }
  }

  const requestedSearch = item.requested_search || item.searchTerm;
  const sourceChannel = requestedSearch
    ? String(requestedSearch).startsWith('(from:')
      ? 'my-following'
      : `search:${String(requestedSearch).slice(0, 42)}`
    : item.requested_profile
      ? `profile:${String(item.requested_profile)}`
      : String(item.source_root || fallbackChannel);

  const isReply = Boolean(
    item.is_reply ||
      item.isReply ||
      item.in_reply_to_status_id ||
      item.in_reply_to_status_id_str ||
      item.inReplyToId,
  );
  const isRepost = Boolean(
    item.is_retweet ||
      item.isRetweet ||
      String(item.tweet_display_type || '').toLowerCase().includes('retweet') ||
      /^RT\s+@[A-Za-z0-9_]+:/i.test(text),
  );

  return {
    id,
    authorHandle: rawHandle,
    authorName,
    authorAvatar,
    authorVerified,
    authorFollowers,
    text,
    url,
    postedAt: safeIso(item.created_at || item.createdAt || tweetObj.created_at),
    scrapedAt: new Date().toISOString(),
    likes: toNumber(
      item.favorite_count ?? item.likeCount ?? item.favorites ?? tweetObj.favorite_count,
    ),
    reposts: toNumber(
      item.retweet_count ?? item.retweetCount ?? item.retweets ?? tweetObj.retweet_count,
    ),
    replies: toNumber(
      item.reply_count ?? item.replyCount ?? item.replies ?? tweetObj.reply_count,
    ),
    quotes: toNumber(
      item.quote_count ?? item.quoteCount ?? item.quotes ?? tweetObj.quote_count,
    ),
    bookmarks: toNumber(
      item.bookmark_count ?? item.bookmarkCount ?? item.bookmarks ?? tweetObj.bookmark_count,
    ),
    views: toNumber(item.view_count ?? item.viewCount ?? item.views),
    mediaUrls,
    externalUrls,
    isReply,
    isRepost,
    source: 'apify',
    sourceChannel,
    preScore: 0,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 30_000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function abortApifyRunBestEffort(runId: string, apifyToken: string): Promise<void> {
  try {
    await fetchWithTimeout(
      `https://api.apify.com/v2/actor-runs/${encodeURIComponent(runId)}/abort`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${apifyToken}` },
      },
      10_000,
    );
  } catch {
    // Best-effort abort on timeout
  }
}

async function fetchApifyRunLogDiagnostic(
  runId: string,
  apifyToken: string,
): Promise<string | null> {
  try {
    const res = await fetchWithTimeout(
      `https://api.apify.com/v2/logs/${encodeURIComponent(runId)}`,
      { headers: { Authorization: `Bearer ${apifyToken}` } },
      12_000,
    );
    if (!res.ok) return null;
    const text = await res.text();
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(-30);

    const priorityLine = lines.find((l) =>
      /(free trial complete|subscribe to any plan|free apify plan|users with the free plan|allowance is used up|pool_unreachable|upstream_error|forbidden|ERROR\s)/i.test(
        l,
      ),
    );
    if (priorityLine) return priorityLine.slice(0, 260);
    return lines[lines.length - 1]?.slice(0, 260) || null;
  } catch {
    return null;
  }
}

export function isFreePlanLimitDiagnostic(diagnostic: string | null | undefined): boolean {
  if (!diagnostic) return false;
  return /(paid_plan_required|needs a paid apify plan|free trial complete|subscribe to any plan|free apify plan|users with the free plan|allowance is used up|maximum of \d+ items|free users max posts)/i.test(
    diagnostic,
  );
}

function extractPaywallNoticeFromItems(items: Record<string, unknown>[]): string | null {
  for (const row of items) {
    if (row.status === 'paid_plan_required') {
      return String(
        row.message ||
          'paid_plan_required: This Apify actor requires a paid Apify plan.',
      );
    }
    if (typeof row.message === 'string' && isFreePlanLimitDiagnostic(row.message)) {
      return row.message;
    }
    if (typeof row.error === 'string' && isFreePlanLimitDiagnostic(row.error)) {
      return row.error;
    }
  }
  return null;
}

interface ActorRunResult {
  items: Record<string, unknown>[];
  estimatedCostUsd: number;
  runId: string;
  diagnostic?: string | null;
}

async function runApifyActorAndFetchItems(
  actorId: string,
  apifyToken: string,
  inputPayload: Record<string, unknown>,
  maxItems: number,
  log: LogFn,
  quiet = false,
): Promise<ActorRunResult> {
  const actorPath = actorId.replace('/', '~');
  const authHeaders = {
    Authorization: `Bearer ${apifyToken}`,
  };

  const startRes = await fetchWithTimeout(
    `https://api.apify.com/v2/acts/${encodeURIComponent(actorPath)}/runs`,
    {
      method: 'POST',
      headers: {
        ...authHeaders,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(inputPayload),
    },
    30_000,
  );

  const startJson = (await startRes.json().catch(() => ({}))) as ApifyRunStartResponse;
  if (!startRes.ok || !startJson.data?.id) {
    const hint = apifyToken.startsWith('AIza')
      ? ' (Looks like a Gemini AIza... key was pasted into APIFY_TOKEN instead of apify_api_...!)'
      : !apifyToken.startsWith('apify_api_')
        ? ` (Token length=${apifyToken.length}, expected prefix "apify_api_" — double-check your APIFY_TOKEN secret has only the raw value without extra text.)`
        : '';
    throw new Error(
      `Apify failed to start Actor "${actorId}": ${startJson.error?.message || startRes.statusText}${hint}`,
    );
  }

  const runId = startJson.data.id;
  let datasetId = startJson.data.defaultDatasetId;
  let status = startJson.data.status;
  let usageTotalUsd: number | undefined = startJson.data.usageTotalUsd;

  if (!quiet) {
    log(`Apify run ${runId} (${actorId}) started (status=${status}). Waiting for completion...`);
  }

  const deadline = Date.now() + 4 * 60 * 1000;
  let consecutivePollErrors = 0;
  while (
    Date.now() < deadline &&
    (status === 'READY' || status === 'RUNNING' || status === 'ABORTING')
  ) {
    await sleep(3000);
    try {
      const pollRes = await fetchWithTimeout(
        `https://api.apify.com/v2/actor-runs/${encodeURIComponent(runId)}`,
        { headers: authHeaders },
        20_000,
      );
      if (!pollRes.ok) {
        consecutivePollErrors += 1;
        if (consecutivePollErrors >= 5) {
          throw new Error(
            `Apify polling failed repeatedly (${pollRes.status} ${pollRes.statusText}).`,
          );
        }
        continue;
      }
      const pollJson = (await pollRes.json()) as ApifyRunStartResponse;
      consecutivePollErrors = 0;
      if (pollJson.data) {
        status = pollJson.data.status;
        datasetId = pollJson.data.defaultDatasetId || datasetId;
        usageTotalUsd = pollJson.data.usageTotalUsd ?? usageTotalUsd;
      }
    } catch (pollErr) {
      consecutivePollErrors += 1;
      if (consecutivePollErrors >= 5) {
        throw pollErr;
      }
      log(
        `Transient Apify poll error (${consecutivePollErrors}/5): ${pollErr instanceof Error ? pollErr.message : String(pollErr)}`,
      );
    }
  }

  if (status === 'READY' || status === 'RUNNING') {
    await abortApifyRunBestEffort(runId, apifyToken);
    throw new Error(`Apify run ${runId} (${actorId}) timed out after 4 minutes (abort requested).`);
  }

  if (status !== 'SUCCEEDED') {
    const diag = await fetchApifyRunLogDiagnostic(runId, apifyToken);
    throw new Error(
      `Apify run ${runId} (${actorId}) ended with status "${status}"${diag ? `: ${diag}` : '.'}`,
    );
  }

  const itemsRes = await fetchWithTimeout(
    `https://api.apify.com/v2/datasets/${encodeURIComponent(datasetId)}/items?clean=true&format=json&limit=${Math.max(1, maxItems)}`,
    { headers: authHeaders },
    45_000,
  );

  if (!itemsRes.ok) {
    throw new Error(`Failed to fetch Apify dataset items: ${itemsRes.statusText}`);
  }

  const items = (await itemsRes.json()) as Record<string, unknown>[];
  let diagnostic: string | null = extractPaywallNoticeFromItems(items);
  if (!diagnostic && items.length === 0) {
    diagnostic = await fetchApifyRunLogDiagnostic(runId, apifyToken);
  }

  const isScweet = actorId.toLowerCase().includes('scweet');
  const estimatedCostUsd =
    typeof usageTotalUsd === 'number' && usageTotalUsd > 0
      ? Number(usageTotalUsd.toFixed(5))
      : items.length === 0
        ? 0
        : Number(
            (isScweet ? 0.006 + items.length * 0.0003 : items.length * 0.00015).toFixed(5),
          );

  return { items, estimatedCostUsd, runId, diagnostic };
}

/**
 * Extract a plain X handle if the entry is "@foo", "foo", or "https://x.com/foo".
 * Returns null for List URLs, status URLs, or search URLs so they stay in `directUrls`.
 */
function extractPlainHandle(entry: string): string | null {
  const trimmed = entry.trim();
  if (!trimmed) return null;
  if (/^@?[A-Za-z0-9_]{1,20}$/.test(trimmed)) {
    return trimmed.replace(/^@/, '');
  }
  const profileMatch = trimmed.match(
    /^https?:\/\/(?:www\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,20})\/?$/i,
  );
  if (
    profileMatch &&
    !['home', 'explore', 'search', 'i', 'notifications'].includes(profileMatch[1].toLowerCase())
  ) {
    return profileMatch[1];
  }
  return null;
}

function extractListId(entry: string): string | null {
  const match = entry.trim().match(/\/i\/lists\/(\d+)/i);
  return match ? match[1] : null;
}

/**
 * Batch followed @handles into compact `(from:a OR from:b ...)` search queries
 * staying well within X's query character limit so time bounds & exclusion filters fit.
 */
export function batchHandlesIntoFromQueries(handles: string[], maxQueryLength = 320): string[] {
  const unique = Array.from(
    new Set(handles.map((h) => h.replace(/^@/, '').trim()).filter(Boolean)),
  );
  const queries: string[] = [];
  let currentParts: string[] = [];
  let currentLen = 2; // surrounding parens

  for (const h of unique) {
    const token = `from:${h}`;
    const addition = currentParts.length === 0 ? token.length : token.length + 4; // " OR "
    if (currentParts.length > 0 && currentLen + addition > maxQueryLength) {
      queries.push(`(${currentParts.join(' OR ')})`);
      currentParts = [token];
      currentLen = 2 + token.length;
    } else {
      currentParts.push(token);
      currentLen += addition;
    }
  }
  if (currentParts.length > 0) {
    queries.push(`(${currentParts.join(' OR ')})`);
  }
  return queries;
}

/**
 * Appends `since_time:`, `-filter:replies`, and holiday/distraction exclusions to an X search
 * query while keeping the total length strictly under X's ~512-char query cap.
 */
export function buildFilteredSearchQuery(
  rawQuery: string,
  sinceUnixSec: number,
  filterDistractionNoise: boolean,
): string {
  let q = rawQuery.trim();
  if (!/\bsince(?:_time)?:/i.test(q)) {
    q = `${q} since_time:${sinceUnixSec}`;
  }
  if (!/-filter:replies\b/i.test(q)) {
    q = `${q} -filter:replies`;
  }
  if (filterDistractionNoise) {
    for (const excl of HOLIDAY_DISTRACTION_EXCLUSIONS) {
      if (q.toLowerCase().includes(excl.toLowerCase())) continue;
      if (q.length + 1 + excl.length <= MAX_X_QUERY_LENGTH) {
        q = `${q} ${excl}`;
      }
    }
  }
  return q;
}

async function runWithConcurrency<T, R>(
  tasks: T[],
  concurrency: number,
  worker: (task: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(tasks.length);
  let nextIdx = 0;

  async function loop(): Promise<void> {
    while (nextIdx < tasks.length) {
      const idx = nextIdx++;
      results[idx] = await worker(tasks[idx], idx);
    }
  }

  const workers = Array.from(
    { length: Math.min(Math.max(1, concurrency), tasks.length) },
    () => loop(),
  );
  await Promise.all(workers);
  return results;
}

interface PlannedQuery {
  label: string;
  channel: string;
  query: string;
  maxResults: number;
  queryType: 'Top' | 'Latest';
}

function buildScrapeBadgerQueryPlan(
  settings: BotSettings,
  personalHandles: string[],
  sinceUnixSec: number,
  totalBudget: number,
): PlannedQuery[] {
  const filterNoise = settings.filterDistractionNoise !== false;
  const plan: PlannedQuery[] = [];
  const seenQueries = new Set<string>();

  const pushQuery = (
    label: string,
    channel: string,
    rawQuery: string,
    weight: number,
    queryType: 'Top' | 'Latest' = 'Top',
  ) => {
    const filtered = buildFilteredSearchQuery(rawQuery, sinceUnixSec, filterNoise);
    const key = filtered.toLowerCase();
    if (seenQueries.has(key)) return;
    seenQueries.add(key);
    plan.push({ label, channel, query: filtered, maxResults: weight, queryType });
  };

  if (!settings.apifyPersonalOnly) {
    const beats = settings.beatPresets || {
      franceNational: true,
      policyLaws: true,
      economics: true,
      geopolitics: true,
      ai: true,
      internetCulture: false,
    };

    // Priority 0: National (France & EU) Shadow-Law, Decree & Economic Radar (lang:fr)
    if (
      beats.franceNational !== false &&
      (settings.homeCountry || 'FR').toUpperCase() === 'FR'
    ) {
      for (const term of CURATED_BEAT_FEEDS.franceNational.searchTerms) {
        pushQuery('France National Laws & Macro (FR)', 'national:fr:x-radar', term, 20);
      }
    }

    // Priority 1: Quiet laws, decrees, macro/market shocks & geopolitical events
    if (beats.policyLaws !== false) {
      for (let i = 0; i < CURATED_BEAT_FEEDS.policyLaws.searchTerms.length; i++) {
        pushQuery(
          `Laws & Policy Shadow-Dump #${i + 1}`,
          'radar:policy-laws',
          CURATED_BEAT_FEEDS.policyLaws.searchTerms[i],
          22,
        );
      }
    }
    if (beats.economics !== false) {
      for (const term of CURATED_BEAT_FEEDS.economics.searchTerms) {
        pushQuery('Macro, Yields & Market Shocks', 'radar:economics-markets', term, 24);
      }
    }
    if (beats.geopolitics !== false) {
      for (const term of CURATED_BEAT_FEEDS.geopolitics.searchTerms) {
        pushQuery('Geopolitics & Country Events', 'radar:geopolitics', term, 20);
      }
    }

    // Priority 2: High-signal curated wire & macro/policy/geopolitics handles
    const curatedHandles: string[] = [];
    if (beats.franceNational !== false && (settings.homeCountry || 'FR').toUpperCase() === 'FR') {
      curatedHandles.push(...CURATED_BEAT_FEEDS.franceNational.handles.slice(0, 5));
    }
    if (beats.policyLaws !== false) curatedHandles.push(...CURATED_BEAT_FEEDS.policyLaws.handles);
    if (beats.economics !== false) curatedHandles.push(...CURATED_BEAT_FEEDS.economics.handles);
    if (beats.geopolitics !== false) curatedHandles.push(...CURATED_BEAT_FEEDS.geopolitics.handles);
    if (beats.ai !== false) curatedHandles.push(...CURATED_BEAT_FEEDS.ai.handles.slice(0, 5));

    const wireBatches = batchHandlesIntoFromQueries(curatedHandles, 290);
    for (let i = 0; i < Math.min(2, wireBatches.length); i++) {
      pushQuery(
        `Tier-1 Wire & Macro Desk #${i + 1}`,
        'wire:curated-macro-policy',
        wireBatches[i],
        20,
      );
    }

    // Priority 3: AI Industry & Tech Policy
    if (beats.ai !== false) {
      for (const term of CURATED_BEAT_FEEDS.ai.searchTerms) {
        pushQuery('AI Industry & Tech Policy', 'radar:ai-tech', term, 16);
      }
    }

    // Optional Internet Culture beat (only if explicitly enabled)
    if (beats.internetCulture === true) {
      for (const term of CURATED_BEAT_FEEDS.internetCulture.searchTerms) {
        pushQuery('Internet Culture', 'radar:internet-culture', term, 12);
      }
    }

    // Any extra custom user search terms not already covered
    const curatedSearchSet = new Set(
      Object.values(CURATED_BEAT_FEEDS).flatMap((b) =>
        b.searchTerms.map((t) => t.trim().toLowerCase()),
      ),
    );
    for (const customTerm of settings.apifySearchTerms || []) {
      const trimmed = customTerm.trim();
      if (!trimmed || curatedSearchSet.has(trimmed.toLowerCase())) continue;
      // Avoid duplicating old AI-only default queries if AI radar already added
      if (
        beats.ai !== false &&
        /\(AI OR LLM OR "open weights"/i.test(trimmed)
      ) {
        continue;
      }
      pushQuery('Custom Search Radar', `search:${trimmed.slice(0, 32)}`, trimmed, 14);
      if (plan.length >= 9) break;
    }

    // Priority 4: Rotating slice of the user's personal Following handles
    if (personalHandles.length > 0) {
      const personalBatches = batchHandlesIntoFromQueries(personalHandles.slice(0, 220), 290);
      if (personalBatches.length > 0) {
        const rotationSlot = Math.floor(Date.now() / (6 * 3600 * 1000)) % personalBatches.length;
        const batchCount = Math.min(2, personalBatches.length);
        for (let i = 0; i < batchCount; i++) {
          const idx = (rotationSlot + i) % personalBatches.length;
          pushQuery(
            `Personal Following Slice #${idx + 1}/${personalBatches.length}`,
            'my-following',
            personalBatches[idx],
            14,
          );
        }
      }
    }
  } else {
    // Personal Feed Only mode: focus strictly on user's followed handles (rotating cleanly across runs)
    const personalBatches = batchHandlesIntoFromQueries(personalHandles.slice(0, 220), 290);
    const maxBatches = Math.min(6, personalBatches.length);
    const rotationSlot =
      personalBatches.length > maxBatches
        ? Math.floor(Date.now() / (6 * 3600 * 1000)) % personalBatches.length
        : 0;
    for (let i = 0; i < maxBatches; i++) {
      const idx = (rotationSlot + i) % personalBatches.length;
      pushQuery(
        `Personal Following Batch #${idx + 1}/${personalBatches.length}`,
        'my-following',
        personalBatches[idx],
        Math.max(15, Math.ceil(totalBudget / Math.max(1, maxBatches))),
      );
    }
  }

  if (plan.length === 0) return [];

  // Normalize per-query budgets so total requested items aligns with totalBudget (with small dedup headroom)
  const effectiveBudget = Math.max(20, Math.round(totalBudget * 1.15));
  const totalWeight = plan.reduce((sum, p) => sum + p.maxResults, 0);
  return plan.map((p) => ({
    ...p,
    maxResults: Math.max(8, Math.round((p.maxResults / totalWeight) * effectiveBudget)),
  }));
}

async function scrapeViaScrapeBadger(
  settings: BotSettings,
  apifyToken: string,
  personalHandles: string[],
  directUrls: string[],
  maxItems: number,
  sinceUnixSec: number,
  log: LogFn,
): Promise<{ tweets: RawTweet[]; estimatedCostUsd: number }> {
  const listIds = directUrls.map(extractListId).filter((x): x is string => Boolean(x));
  const listBudget = listIds.length > 0 ? Math.min(30, Math.round(maxItems * 0.25)) : 0;
  const searchBudget = Math.max(20, maxItems - listBudget);

  const plan = buildScrapeBadgerQueryPlan(settings, personalHandles, sinceUnixSec, searchBudget);

  if (plan.length === 0 && listIds.length === 0) {
    throw new Error(
      'Configure your X Following handles, a public X List URL, or enable at least one beat preset before running Apify.',
    );
  }

  log(
    `Starting Apify "${SCRAPE_BADGER_TWEETS_ACTOR}" across ${plan.length} filtered radar queries` +
      `${listIds.length > 0 ? ` + ${listIds.length} X List(s)` : ''} ` +
      `(target=${maxItems} posts, lookback=${settings.lookbackHours}h, anti-distraction=${settings.filterDistractionNoise !== false ? 'ON' : 'OFF'})...`,
  );

  const deduped = new Map<string, RawTweet>();
  let totalCostUsd = 0;
  let failedQueries = 0;
  let paywallBlockedMsg: string | null = null;
  const diagnostics: string[] = [];

  // Probe the FIRST query before fanning out in parallel so if the Apify Free Plan is blocked
  // ("paid_plan_required"), we fail fast after 1 probe instead of burning 10 wasted actor runs!
  const runOneQuery = async (task: PlannedQuery): Promise<void> => {
    if (paywallBlockedMsg) return;
    try {
      const res = await runApifyActorAndFetchItems(
        SCRAPE_BADGER_TWEETS_ACTOR,
        apifyToken,
        {
          mode: 'Advanced Search',
          query: task.query,
          query_type: task.queryType,
          max_results: task.maxResults,
        },
        task.maxResults,
        log,
        true,
      );
      totalCostUsd += res.estimatedCostUsd;
      if (res.diagnostic && isFreePlanLimitDiagnostic(res.diagnostic)) {
        paywallBlockedMsg = res.diagnostic;
        diagnostics.push(`${task.label}: ${res.diagnostic}`);
        log(`  [${task.label}] Apify Free Plan blocked by actor: ${res.diagnostic}`);
        return;
      }
      let added = 0;
      for (const row of res.items) {
        const tweet = normalizeApifyItem(row, task.channel);
        if (tweet && !deduped.has(tweet.id)) {
          deduped.set(tweet.id, tweet);
          added += 1;
        }
      }
      if (added === 0 && res.diagnostic) {
        diagnostics.push(`${task.label}: ${res.diagnostic}`);
      }
      log(
        `  [${task.label}] +${added} posts (${res.items.length} fetched, ~$${res.estimatedCostUsd.toFixed(4)})`,
      );
    } catch (err) {
      failedQueries += 1;
      const msg = err instanceof Error ? err.message : String(err);
      if (isFreePlanLimitDiagnostic(msg)) paywallBlockedMsg = msg;
      diagnostics.push(`${task.label}: ${msg}`);
      log(`  [${task.label}] query error: ${msg}`);
    }
  };

  if (plan.length > 0) {
    await runOneQuery(plan[0]);
    if (!paywallBlockedMsg && plan.length > 1) {
      await runWithConcurrency(plan.slice(1), 4, runOneQuery);
    }
  }

  // Scrape any configured public X List URLs via scrape.badger/twitter-lists-scraper
  if (!paywallBlockedMsg && listIds.length > 0) {
    const perListLimit = Math.max(10, Math.ceil(listBudget / listIds.length));
    for (const listId of listIds) {
      try {
        const res = await runApifyActorAndFetchItems(
          SCRAPE_BADGER_LISTS_ACTOR,
          apifyToken,
          {
            mode: 'Get List Tweets',
            id: listId,
            max_results: perListLimit,
          },
          perListLimit,
          log,
          true,
        );
        totalCostUsd += res.estimatedCostUsd;
        let added = 0;
        for (const row of res.items) {
          const tweet = normalizeApifyItem(row, `list:${listId}`);
          if (tweet && !deduped.has(tweet.id)) {
            deduped.set(tweet.id, tweet);
            added += 1;
          }
        }
        log(`  [X List ${listId}] +${added} posts (~$${res.estimatedCostUsd.toFixed(4)})`);
      } catch (err) {
        log(
          `  [X List ${listId}] skipped: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  const tweets = Array.from(deduped.values());
  if (tweets.length === 0 && diagnostics.length > 0) {
    throw new Error(
      `Apify "${SCRAPE_BADGER_TWEETS_ACTOR}" returned 0 posts (${failedQueries}/${plan.length} failed). Last diagnostic: ${diagnostics[0]}`,
    );
  }

  const roundedCost = Number(totalCostUsd.toFixed(4));
  log(
    `Apify "${SCRAPE_BADGER_TWEETS_ACTOR}" returned ${tweets.length} unique normalized posts (est. cost $${roundedCost.toFixed(4)}).`,
  );
  return { tweets, estimatedCostUsd: roundedCost };
}

async function scrapeViaScweet(
  settings: BotSettings,
  apifyToken: string,
  personalHandles: string[],
  directUrls: string[],
  maxItems: number,
  sinceIso: string,
  log: LogFn,
): Promise<{ tweets: RawTweet[]; estimatedCostUsd: number; diagnostic?: string | null }> {
  const plainHandles = [...personalHandles];
  const beatSearchTerms: string[] = [];

  if (!settings.apifyPersonalOnly && settings.beatPresets) {
    for (const key of Object.keys(CURATED_BEAT_FEEDS) as Array<keyof BeatPresets>) {
      if (!settings.beatPresets[key]) continue;
      const beat = CURATED_BEAT_FEEDS[key];
      plainHandles.push(...beat.handles);
      beatSearchTerms.push(...beat.searchTerms);
    }
  }

  const dedupedHandles = Array.from(new Set(plainHandles.map((h) => h.trim()).filter(Boolean)));
  if (dedupedHandles.length > 220) {
    log(
      `Capping Apify handle list from ${dedupedHandles.length} to 220 handles to stay within query limits.`,
    );
  }

  const filterNoise = settings.filterDistractionNoise !== false;
  const exclusionSuffix = filterNoise ? ` ${HOLIDAY_DISTRACTION_EXCLUSIONS.slice(0, 5).join(' ')}` : '';
  const batchedHandleQueries = batchHandlesIntoFromQueries(dedupedHandles.slice(0, 220), 340).map(
    (q) => (q.length + exclusionSuffix.length <= MAX_X_QUERY_LENGTH ? `${q}${exclusionSuffix}` : q),
  );
  const extraSearchTerms = settings.apifyPersonalOnly
    ? []
    : Array.from(new Set([...beatSearchTerms, ...settings.apifySearchTerms])).map((q) =>
        q.length + exclusionSuffix.length <= MAX_X_QUERY_LENGTH ? `${q}${exclusionSuffix}` : q,
      );
  const searchTerms = [...extraSearchTerms, ...batchedHandleQueries];

  if (directUrls.length === 0 && searchTerms.length === 0) {
    throw new Error(
      'Configure your X Following handles, a public X List URL, or enable at least one beat preset before running Apify.',
    );
  }

  const inputPayload: Record<string, unknown> = {
    scrape: 'tweets',
    max_items: Math.max(100, maxItems),
    search_sort: 'Top',
    since: sinceIso,
    tweet_type: 'exclude_replies',
  };

  if (directUrls.length > 0) inputPayload.urls = directUrls;
  if (searchTerms.length > 0) inputPayload.search_terms = searchTerms;

  log(
    `Starting Apify "${settings.apifyActorId}" (max_items=${Math.max(100, maxItems)}, handles=${dedupedHandles.length} in ${batchedHandleQueries.length} batches, lists=${directUrls.length}, radar_searches=${extraSearchTerms.length})...`,
  );

  const { items: rawItems, estimatedCostUsd, diagnostic } = await runApifyActorAndFetchItems(
    settings.apifyActorId,
    apifyToken,
    inputPayload,
    Math.max(100, maxItems),
    log,
  );

  const deduped = new Map<string, RawTweet>();
  for (const row of rawItems) {
    const tweet = normalizeApifyItem(row);
    if (tweet) deduped.set(tweet.id, tweet);
  }

  const tweets = Array.from(deduped.values());
  return { tweets, estimatedCostUsd, diagnostic };
}

function extractHandlesFromUserRows(
  items: Record<string, unknown>[],
  cleanHandle: string,
): string[] {
  const handlesSet = new Set<string>();
  for (const row of items) {
    const userObj = (
      row.user && typeof row.user === 'object' ? row.user : {}
    ) as Record<string, unknown>;
    const raw = String(
      row.username ||
        row.screen_name ||
        row.handle ||
        row.userName ||
        userObj.screen_name ||
        userObj.username ||
        '',
    )
      .replace(/^@/, '')
      .trim();

    if (
      raw &&
      raw.toLowerCase() !== cleanHandle.toLowerCase() &&
      /^[A-Za-z0-9_]{1,20}$/.test(raw)
    ) {
      handlesSet.add(raw);
    }
  }
  return Array.from(handlesSet);
}

/**
 * Pull the real list of accounts a public X user follows via Apify (ScrapeBadger User Scraper by
 * default, with automatic fallback if altimis/scweet hits its free-plan limit).
 */
export async function syncFollowingViaApify(
  myHandle: string,
  apifyToken: string,
  actorId: string,
  maxAccounts: number,
  log: LogFn,
): Promise<{ handles: string[]; estimatedCostUsd: number }> {
  if (!apifyToken) {
    throw new Error('APIFY_TOKEN is required to sync your Following list via Apify.');
  }
  const cleanHandle = myHandle.replace(/^@/, '').trim();
  if (!cleanHandle) {
    throw new Error('Enter your X @username first (e.g. "karpathy" without @).');
  }

  const effectiveLimit = Math.max(50, Math.min(2000, maxAccounts || 250));
  const useScweetFirst = actorId.toLowerCase().includes('scweet');

  if (useScweetFirst) {
    log(`Syncing Following list of @${cleanHandle} via Apify (${actorId}, max=${effectiveLimit})...`);
    const scweetRes = await runApifyActorAndFetchItems(
      actorId,
      apifyToken,
      {
        scrape: 'followers',
        urls: [`https://x.com/${cleanHandle}`],
        relationships: ['following'],
        max_items: Math.max(100, effectiveLimit),
      },
      Math.max(100, effectiveLimit),
      log,
    );
    const scweetHandles = extractHandlesFromUserRows(scweetRes.items, cleanHandle);
    if (scweetHandles.length > 0) {
      log(
        `Synced ${scweetHandles.length} accounts you follow from @${cleanHandle} (est. cost $${scweetRes.estimatedCostUsd.toFixed(4)}).`,
      );
      return { handles: scweetHandles, estimatedCostUsd: scweetRes.estimatedCostUsd };
    }
    log(
      `Actor "${actorId}" returned 0 followed accounts${scweetRes.diagnostic ? ` (${scweetRes.diagnostic})` : ''}. Falling back to "${SCRAPE_BADGER_USER_ACTOR}"...`,
    );
  }

  log(
    `Syncing Following list of @${cleanHandle} via Apify (${SCRAPE_BADGER_USER_ACTOR}, max=${effectiveLimit})...`,
  );
  const sbRes = await runApifyActorAndFetchItems(
    SCRAPE_BADGER_USER_ACTOR,
    apifyToken,
    {
      mode: 'Get User Followings',
      username: cleanHandle,
      max_results: effectiveLimit,
    },
    effectiveLimit,
    log,
  );

  const handles = extractHandlesFromUserRows(sbRes.items, cleanHandle);
  if (handles.length === 0) {
    throw new Error(
      `Apify returned 0 followed accounts for @${cleanHandle}${sbRes.diagnostic ? ` (${sbRes.diagnostic})` : ''}. Make sure the account exists and is public (not protected), or use "Sync via Playwright ($0)" for private accounts.`,
    );
  }

  log(
    `Synced ${handles.length} accounts you follow from @${cleanHandle} (est. cost $${sbRes.estimatedCostUsd.toFixed(4)}).`,
  );
  return { handles, estimatedCostUsd: sbRes.estimatedCostUsd };
}

export async function scrapeWithApify(
  settings: BotSettings,
  apifyToken: string,
  log: LogFn,
): Promise<{ tweets: RawTweet[]; estimatedCostUsd: number }> {
  if (!apifyToken) {
    throw new Error(
      'APIFY_TOKEN is not configured. Add your Apify API token in .env or the Newsroom Setup panel.',
    );
  }

  const maxItems = Math.max(40, settings.apifyMaxItems || 120);
  const sinceMs = Date.now() - settings.lookbackHours * 3600 * 1000;
  const sinceIso = new Date(sinceMs).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const sinceUnixSec = Math.floor(sinceMs / 1000);

  // Split configured URLs into direct List/Tweet URLs vs @handles
  const directUrls: string[] = [];
  const personalHandles: string[] = [];
  for (const entry of settings.apifyUrls || []) {
    const handle = extractPlainHandle(entry);
    if (handle) personalHandles.push(handle);
    else if (entry.trim()) directUrls.push(entry.trim());
  }

  const actorId = (settings.apifyActorId || SCRAPE_BADGER_TWEETS_ACTOR).trim();
  const isScweet = actorId.toLowerCase().includes('scweet');

  // Default / recommended engine: ScrapeBadger (works on Apify FREE tier at $0.15/1K, $0 start fee)
  if (!isScweet) {
    return scrapeViaScrapeBadger(
      settings,
      apifyToken,
      personalHandles,
      directUrls,
      maxItems,
      sinceUnixSec,
      log,
    );
  }

  // Legacy altimis/scweet path with automatic free-tier limit detection & seamless fallback
  try {
    const scweetResult = await scrapeViaScweet(
      settings,
      apifyToken,
      personalHandles,
      directUrls,
      maxItems,
      sinceIso,
      log,
    );
    if (scweetResult.tweets.length > 0) {
      log(
        `Apify returned ${scweetResult.tweets.length} normalized posts from your feed (est. cost $${scweetResult.estimatedCostUsd.toFixed(4)}).`,
      );
      return {
        tweets: scweetResult.tweets,
        estimatedCostUsd: scweetResult.estimatedCostUsd,
      };
    }

    const reason = scweetResult.diagnostic || 'returned 0 items';
    if (isFreePlanLimitDiagnostic(scweetResult.diagnostic)) {
      log(
        `Apify "${actorId}" hit its Free Plan trial limit (${reason}). Automatically falling back to "${SCRAPE_BADGER_TWEETS_ACTOR}"...`,
      );
    } else {
      log(
        `Apify "${actorId}" returned 0 posts (${reason}). Automatically falling back to "${SCRAPE_BADGER_TWEETS_ACTOR}"...`,
      );
    }
  } catch (scweetErr) {
    log(
      `Apify "${actorId}" failed (${scweetErr instanceof Error ? scweetErr.message : String(scweetErr)}). Automatically falling back to "${SCRAPE_BADGER_TWEETS_ACTOR}"...`,
    );
  }

  return scrapeViaScrapeBadger(
    settings,
    apifyToken,
    personalHandles,
    directUrls,
    maxItems,
    sinceUnixSec,
    log,
  );
}
