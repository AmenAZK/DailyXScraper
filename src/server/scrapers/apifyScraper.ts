import { BeatPresets, BotSettings, RawTweet } from '../../shared/types.js';
import { CURATED_BEAT_FEEDS } from '../config.js';
import { LogFn } from './playwrightScraper.js';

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

function normalizeApifyItem(item: Record<string, unknown>): RawTweet | null {
  const tweetObj = (item.tweet && typeof item.tweet === 'object'
    ? item.tweet
    : {}) as Record<string, unknown>;
  const userObj = (item.user && typeof item.user === 'object'
    ? item.user
    : {}) as Record<string, unknown>;

  const id = String(item.id || tweetObj.id_str || tweetObj.rest_id || '').trim();
  const text = String(item.text || tweetObj.full_text || item.full_text || '').trim();
  if (!id || !text) return null;

  const rawHandle = String(
    item.handle ||
      userObj.screen_name ||
      userObj.username ||
      item.username ||
      'unknown',
  ).replace(/^@/, '');

  const authorName = String(userObj.name || item.author_name || rawHandle);
  const authorAvatar =
    typeof userObj.profile_image_url_https === 'string'
      ? userObj.profile_image_url_https
      : typeof userObj.profileImageUrl === 'string'
        ? userObj.profileImageUrl
        : undefined;
  const authorVerified = Boolean(
    userObj.is_blue_verified || userObj.verified || item.verified,
  );
  const authorFollowers =
    userObj.followers_count !== undefined
      ? toNumber(userObj.followers_count)
      : undefined;

  const url = String(
    item.tweet_url || item.url || `https://x.com/${rawHandle}/status/${id}`,
  );

  const mediaUrls: string[] = [];
  const externalUrls: string[] = [];
  const entities = tweetObj.entities as Record<string, unknown> | undefined;
  if (Array.isArray(entities?.urls)) {
    for (const u of entities.urls as Record<string, unknown>[]) {
      const expanded = typeof u.expanded_url === 'string' ? u.expanded_url : '';
      if (expanded && !expanded.includes('x.com/') && !expanded.includes('twitter.com/')) {
        externalUrls.push(expanded);
      }
    }
  }
  const extEntities = tweetObj.extended_entities as Record<string, unknown> | undefined;
  const mediaList = Array.isArray(extEntities?.media)
    ? (extEntities.media as Record<string, unknown>[])
    : [];
  for (const m of mediaList) {
    if (typeof m.media_url_https === 'string') mediaUrls.push(m.media_url_https);
  }

  const sourceChannel = item.requested_search
    ? String(item.requested_search).startsWith('(from:')
      ? 'my-following'
      : `search:${String(item.requested_search).slice(0, 36)}`
    : item.requested_profile
      ? `profile:${String(item.requested_profile)}`
      : String(item.source_root || 'apify');

  return {
    id,
    authorHandle: rawHandle,
    authorName,
    authorAvatar,
    authorVerified,
    authorFollowers,
    text,
    url,
    postedAt: safeIso(item.created_at || tweetObj.created_at),
    scrapedAt: new Date().toISOString(),
    likes: toNumber(item.favorite_count ?? item.likeCount ?? tweetObj.favorite_count),
    reposts: toNumber(item.retweet_count ?? item.retweetCount ?? tweetObj.retweet_count),
    replies: toNumber(item.reply_count ?? item.replyCount ?? tweetObj.reply_count),
    quotes: toNumber(item.quote_count ?? item.quoteCount ?? tweetObj.quote_count),
    bookmarks: toNumber(item.bookmark_count ?? tweetObj.bookmark_count),
    views: toNumber(item.view_count ?? item.viewCount),
    mediaUrls,
    externalUrls,
    isReply: Boolean(item.is_reply),
    isRepost: String(item.tweet_display_type || '').toLowerCase().includes('retweet'),
    source: 'apify',
    sourceChannel,
    preScore: 0,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runApifyActorAndFetchItems(
  actorId: string,
  apifyToken: string,
  inputPayload: Record<string, unknown>,
  maxItems: number,
  log: LogFn,
): Promise<{ items: Record<string, unknown>[]; estimatedCostUsd: number }> {
  const actorPath = actorId.replace('/', '~');

  const startRes = await fetch(
    `https://api.apify.com/v2/acts/${encodeURIComponent(actorPath)}/runs?token=${encodeURIComponent(apifyToken)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(inputPayload),
    },
  );

  const startJson = (await startRes.json()) as ApifyRunStartResponse;
  if (!startRes.ok || !startJson.data?.id) {
    const hint = apifyToken.startsWith('AIza')
      ? ' (Looks like a Gemini AIza... key was pasted into APIFY_TOKEN instead of apify_api_...!)'
      : !apifyToken.startsWith('apify_api_')
        ? ` (Token length=${apifyToken.length}, expected prefix "apify_api_" — double-check your APIFY_TOKEN secret has only the raw value without extra text.)`
        : '';
    throw new Error(
      `Apify failed to start Actor: ${startJson.error?.message || startRes.statusText}${hint}`,
    );
  }

  const runId = startJson.data.id;
  let datasetId = startJson.data.defaultDatasetId;
  let status = startJson.data.status;
  let usageTotalUsd: number | undefined = startJson.data.usageTotalUsd;

  log(`Apify run ${runId} started (status=${status}). Waiting for completion...`);

  const deadline = Date.now() + 4 * 60 * 1000;
  while (
    Date.now() < deadline &&
    (status === 'READY' || status === 'RUNNING' || status === 'ABORTING')
  ) {
    await sleep(4000);
    const pollRes = await fetch(
      `https://api.apify.com/v2/actor-runs/${encodeURIComponent(runId)}?token=${encodeURIComponent(apifyToken)}`,
    );
    const pollJson = (await pollRes.json()) as ApifyRunStartResponse;
    if (pollJson.data) {
      status = pollJson.data.status;
      datasetId = pollJson.data.defaultDatasetId || datasetId;
      usageTotalUsd = pollJson.data.usageTotalUsd ?? usageTotalUsd;
    }
  }

  if (status !== 'SUCCEEDED') {
    throw new Error(`Apify run ${runId} ended with status "${status}".`);
  }

  log(`Apify run succeeded. Downloading dataset ${datasetId}...`);

  const itemsRes = await fetch(
    `https://api.apify.com/v2/datasets/${encodeURIComponent(datasetId)}/items?clean=true&format=json&limit=${maxItems}&token=${encodeURIComponent(apifyToken)}`,
  );

  if (!itemsRes.ok) {
    throw new Error(`Failed to fetch Apify dataset items: ${itemsRes.statusText}`);
  }

  const items = (await itemsRes.json()) as Record<string, unknown>[];
  const estimatedCostUsd =
    typeof usageTotalUsd === 'number' && usageTotalUsd > 0
      ? Number(usageTotalUsd.toFixed(4))
      : Number((0.006 + items.length * 0.0003).toFixed(4));

  return { items, estimatedCostUsd };
}

/**
 * Extract a plain X handle if the entry is "@foo", "foo", or "https://x.com/foo".
 * Returns null for List URLs, status URLs, or search URLs so they stay in `urls`.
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
  if (profileMatch && !['home', 'explore', 'search', 'i', 'notifications'].includes(profileMatch[1].toLowerCase())) {
    return profileMatch[1];
  }
  return null;
}

/**
 * Batch followed @handles into compact `(from:a OR from:b ...)` search queries
 * (<= 380 chars each) so altimis/scweet respects `since:` (last 24h), `exclude_replies`,
 * and `Top` sorting across the user's actual Following list without stale tweets.
 */
export function batchHandlesIntoFromQueries(handles: string[], maxQueryLength = 380): string[] {
  const unique = Array.from(new Set(handles.map((h) => h.replace(/^@/, '').trim()).filter(Boolean)));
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
 * Pull the real list of accounts a public X user follows via altimis/scweet (`scrape: "followers"`),
 * with zero login and zero cookies, so Apify scrapes YOUR personal Following feed instead of random tweets.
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

  const effectiveLimit = Math.max(100, Math.min(2000, maxAccounts || 250));
  log(`Syncing Following list of @${cleanHandle} via Apify (${actorId}, max=${effectiveLimit})...`);

  const { items, estimatedCostUsd } = await runApifyActorAndFetchItems(
    actorId,
    apifyToken,
    {
      scrape: 'followers',
      urls: [`https://x.com/${cleanHandle}`],
      relationships: ['following'],
      max_items: effectiveLimit,
    },
    effectiveLimit,
    log,
  );

  const handlesSet = new Set<string>();
  for (const row of items) {
    const userObj = (row.user && typeof row.user === 'object'
      ? row.user
      : {}) as Record<string, unknown>;
    const raw = String(
      row.handle ||
        row.screen_name ||
        row.username ||
        userObj.screen_name ||
        userObj.username ||
        '',
    )
      .replace(/^@/, '')
      .trim();

    if (raw && raw.toLowerCase() !== cleanHandle.toLowerCase() && /^[A-Za-z0-9_]{1,20}$/.test(raw)) {
      handlesSet.add(raw);
    }
  }

  const handles = Array.from(handlesSet);
  if (handles.length === 0) {
    throw new Error(
      `Apify returned 0 followed accounts for @${cleanHandle}. Make sure the account exists and is public (not protected), or use "Import via Playwright ($0)" for private accounts.`,
    );
  }

  log(
    `Synced ${handles.length} accounts you follow from @${cleanHandle} (est. cost $${estimatedCostUsd.toFixed(4)}).`,
  );
  return { handles, estimatedCostUsd };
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

  const maxItems = Math.max(100, settings.apifyMaxItems || 100);
  const sinceIso = new Date(Date.now() - settings.lookbackHours * 3600 * 1000)
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z');

  // Split configured URLs into direct List/Tweet URLs vs @handles so handles get
  // batched into `(from:a OR from:b)` queries that honor `since:` and `exclude_replies`!
  const directUrls: string[] = [];
  const plainHandles: string[] = [];
  for (const entry of settings.apifyUrls) {
    const handle = extractPlainHandle(entry);
    if (handle) plainHandles.push(handle);
    else if (entry.trim()) directUrls.push(entry.trim());
  }

  // Merge enabled curated beat handles & searches (AI, Economics, Geopolitics, Internet Culture)
  // unless user explicitly checked "Personal Feed Only"
  const beatSearchTerms: string[] = [];
  if (!settings.apifyPersonalOnly && settings.beatPresets) {
    for (const key of Object.keys(CURATED_BEAT_FEEDS) as Array<keyof BeatPresets>) {
      if (!settings.beatPresets[key]) continue;
      const beat = CURATED_BEAT_FEEDS[key];
      plainHandles.push(...beat.handles);
      beatSearchTerms.push(...beat.searchTerms);
    }
  }

  // Deduplicate handles & cap sensibly so one 100-item run stays fast & balanced
  const dedupedHandles = Array.from(new Set(plainHandles.map((h) => h.trim()).filter(Boolean)));
  const batchedHandleQueries = batchHandlesIntoFromQueries(dedupedHandles.slice(0, 220));
  const extraSearchTerms = settings.apifyPersonalOnly
    ? []
    : Array.from(new Set([...settings.apifySearchTerms, ...beatSearchTerms]));
  const searchTerms = [...batchedHandleQueries, ...extraSearchTerms];

  if (directUrls.length === 0 && searchTerms.length === 0) {
    throw new Error(
      'Configure your X Following handles, a public X List URL, or enable at least one beat preset before running Apify.',
    );
  }

  const inputPayload: Record<string, unknown> = {
    scrape: 'tweets',
    max_items: maxItems,
    search_sort: 'Top',
    since: sinceIso,
    tweet_type: 'exclude_replies',
  };

  if (directUrls.length > 0) inputPayload.urls = directUrls;
  if (searchTerms.length > 0) inputPayload.search_terms = searchTerms;

  log(
    `Starting Apify "${settings.apifyActorId}" (max_items=${maxItems}, handles=${dedupedHandles.length} in ${batchedHandleQueries.length} batches, lists=${directUrls.length}, beat_searches=${extraSearchTerms.length})...`,
  );

  const { items: rawItems, estimatedCostUsd } = await runApifyActorAndFetchItems(
    settings.apifyActorId,
    apifyToken,
    inputPayload,
    maxItems,
    log,
  );

  const deduped = new Map<string, RawTweet>();
  for (const row of rawItems) {
    const tweet = normalizeApifyItem(row);
    if (tweet) deduped.set(tweet.id, tweet);
  }

  const tweets = Array.from(deduped.values());
  log(
    `Apify returned ${tweets.length} normalized posts from your feed (est. cost $${estimatedCostUsd.toFixed(4)}).`,
  );

  return { tweets, estimatedCostUsd };
}
