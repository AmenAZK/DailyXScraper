import fs from 'node:fs';
import { chromium, type BrowserContext, type Page, type Response } from 'playwright';
import { BotSettings, RawTweet } from '../../shared/types.js';
import {
  PLAYWRIGHT_PROFILE_DIR,
  PLAYWRIGHT_SESSION_MARKER,
  ensureDataDir,
} from '../config.js';

export type LogFn = (message: string) => void;

async function launchBrowserContext(headless: boolean, log?: LogFn): Promise<BrowserContext> {
  ensureDataDir();
  const baseOptions = {
    headless,
    viewport: { width: 1320, height: 920 },
    locale: 'en-US',
    args: ['--disable-blink-features=AutomationControlled'],
  };

  // Try bundled Playwright Chromium first, then fall back to system Chrome/Edge on Windows
  const attempts: Array<{ label: string; channel?: 'chrome' | 'msedge' }> = [
    { label: 'Playwright Chromium' },
    { label: 'System Chrome', channel: 'chrome' },
    { label: 'Microsoft Edge', channel: 'msedge' },
  ];

  let lastError: unknown = null;
  for (const attempt of attempts) {
    try {
      const ctx = await chromium.launchPersistentContext(PLAYWRIGHT_PROFILE_DIR, {
        ...baseOptions,
        ...(attempt.channel ? { channel: attempt.channel } : {}),
      });
      log?.(`Launched browser via ${attempt.label} (headless=${headless})`);
      return ctx;
    } catch (err) {
      lastError = err;
    }
  }

  const msg = lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(
    `Could not launch Chromium/Chrome/Edge for Playwright (${msg}). Run "npx playwright install chromium" and try again.`,
  );
}

function parseCompactCount(raw: string | null | undefined): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/,/g, '').trim().toUpperCase();
  const match = cleaned.match(/^([\d.]+)\s*([KMB])?$/);
  if (!match) return Number(cleaned.replace(/[^\d]/g, '')) || 0;
  const num = parseFloat(match[1]);
  const suffix = match[2];
  if (suffix === 'K') return Math.round(num * 1_000);
  if (suffix === 'M') return Math.round(num * 1_000_000);
  if (suffix === 'B') return Math.round(num * 1_000_000_000);
  return Math.round(num);
}

function safeIsoDate(input: unknown): string {
  if (typeof input === 'string' && input.trim()) {
    const parsed = new Date(input);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return new Date().toISOString();
}

/**
 * Recursively walk X's GraphQL JSON payload and extract any Tweet result nodes.
 */
function extractTweetsFromGraphQL(
  payload: unknown,
  sourceChannel: string,
  out: Map<string, RawTweet>,
): void {
  if (!payload || typeof payload !== 'object') return;
  if (Array.isArray(payload)) {
    for (const item of payload) {
      extractTweetsFromGraphQL(item, sourceChannel, out);
    }
    return;
  }

  const obj = payload as Record<string, unknown>;

  // Unwrap TweetWithVisibilityResults if present
  const candidate =
    obj.__typename === 'TweetWithVisibilityResults' && obj.tweet && typeof obj.tweet === 'object'
      ? (obj.tweet as Record<string, unknown>)
      : obj;

  if (
    typeof candidate.rest_id === 'string' &&
    candidate.legacy &&
    typeof candidate.legacy === 'object' &&
    candidate.core &&
    typeof candidate.core === 'object'
  ) {
    const parsed = normalizeGraphQLTweet(candidate, sourceChannel);
    if (parsed) {
      const existing = out.get(parsed.id);
      if (!existing || parsed.text.length > existing.text.length) {
        out.set(parsed.id, parsed);
      }
    }
  }

  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object') {
      extractTweetsFromGraphQL(val, sourceChannel, out);
    }
  }
}

function normalizeGraphQLTweet(
  node: Record<string, unknown>,
  sourceChannel: string,
): RawTweet | null {
  try {
    const legacy = node.legacy as Record<string, unknown>;
    const core = node.core as Record<string, unknown>;
    const userResults = core.user_results as Record<string, unknown> | undefined;
    const userResult = userResults?.result as Record<string, unknown> | undefined;
    const userLegacy = userResult?.legacy as Record<string, unknown> | undefined;
    const userCore = userResult?.core as Record<string, unknown> | undefined;

    const id = String(node.rest_id || legacy.id_str || '').trim();
    if (!id) return null;

    // Handle retweets: prefer the underlying retweeted tweet's full text if present
    const rtResult = (
      (legacy.retweeted_status_result as Record<string, unknown> | undefined)?.result as
        | Record<string, unknown>
        | undefined
    );
    const isRepost = Boolean(rtResult);

    // Note tweet (long-form X post) overrides truncated legacy full_text
    const noteText = (
      ((node.note_tweet as Record<string, unknown> | undefined)?.note_tweet_results as
        | Record<string, unknown>
        | undefined)?.result as Record<string, unknown> | undefined
    )?.text;

    const text = String(noteText || legacy.full_text || '').trim();
    if (!text) return null;

    const handle = String(
      userLegacy?.screen_name || userCore?.screen_name || 'unknown',
    ).replace(/^@/, '');
    const authorName = String(userLegacy?.name || userCore?.name || handle);
    const authorAvatar =
      typeof userLegacy?.profile_image_url_https === 'string'
        ? userLegacy.profile_image_url_https
        : undefined;
    const authorVerified = Boolean(
      userResult?.is_blue_verified || userLegacy?.verified,
    );
    const authorFollowers =
      typeof userLegacy?.followers_count === 'number'
        ? userLegacy.followers_count
        : undefined;

    const viewsObj = node.views as Record<string, unknown> | undefined;
    const views = Number(viewsObj?.count || 0) || 0;

    const entities = legacy.entities as Record<string, unknown> | undefined;
    const extEntities = legacy.extended_entities as Record<string, unknown> | undefined;

    const externalUrls: string[] = [];
    if (Array.isArray(entities?.urls)) {
      for (const u of entities.urls as Record<string, unknown>[]) {
        const expanded = typeof u.expanded_url === 'string' ? u.expanded_url : '';
        if (expanded && !expanded.includes('x.com/') && !expanded.includes('twitter.com/')) {
          externalUrls.push(expanded);
        }
      }
    }

    const mediaUrls: string[] = [];
    const mediaList = Array.isArray(extEntities?.media)
      ? (extEntities.media as Record<string, unknown>[])
      : Array.isArray(entities?.media)
        ? (entities.media as Record<string, unknown>[])
        : [];
    for (const m of mediaList) {
      if (typeof m.media_url_https === 'string') {
        mediaUrls.push(m.media_url_https);
      }
    }

    // Extract quoted tweet if present
    let quotedAuthor: string | undefined;
    let quotedText: string | undefined;
    const quotedWrapper = (
      node.quoted_status_result as Record<string, unknown> | undefined
    )?.result as Record<string, unknown> | undefined;
    const quotedNode =
      quotedWrapper?.__typename === 'TweetWithVisibilityResults' && quotedWrapper.tweet
        ? (quotedWrapper.tweet as Record<string, unknown>)
        : quotedWrapper;
    if (quotedNode?.legacy && typeof quotedNode.legacy === 'object') {
      const qLegacy = quotedNode.legacy as Record<string, unknown>;
      const qUser = (
        (quotedNode.core as Record<string, unknown> | undefined)?.user_results as
          | Record<string, unknown>
          | undefined
      )?.result as Record<string, unknown> | undefined;
      const qUserLegacy = qUser?.legacy as Record<string, unknown> | undefined;
      quotedAuthor = qUserLegacy?.screen_name
        ? `@${String(qUserLegacy.screen_name)}`
        : undefined;
      quotedText =
        typeof qLegacy.full_text === 'string' ? qLegacy.full_text.trim() : undefined;
    }

    return {
      id,
      authorHandle: handle,
      authorName,
      authorAvatar,
      authorVerified,
      authorFollowers,
      text,
      url: `https://x.com/${handle}/status/${id}`,
      postedAt: safeIsoDate(legacy.created_at),
      scrapedAt: new Date().toISOString(),
      likes: Number(legacy.favorite_count || 0) || 0,
      reposts: Number(legacy.retweet_count || 0) || 0,
      replies: Number(legacy.reply_count || 0) || 0,
      quotes: Number(legacy.quote_count || 0) || 0,
      bookmarks: Number(legacy.bookmark_count || 0) || 0,
      views,
      mediaUrls,
      externalUrls,
      quotedAuthor,
      quotedText,
      isReply: Boolean(legacy.in_reply_to_status_id_str),
      isRepost,
      source: 'playwright',
      sourceChannel,
      preScore: 0,
    };
  } catch {
    return null;
  }
}

/**
 * Fallback DOM extractor in case GraphQL payloads miss anything or change shape.
 */
async function extractTweetsFromDom(page: Page, sourceChannel: string): Promise<RawTweet[]> {
  const scrapedAt = new Date().toISOString();
  const rawItems = await page.evaluate(() => {
    const articles = Array.from(document.querySelectorAll('article[data-testid="tweet"]'));
    return articles.map((article) => {
      const timeEl = article.querySelector('time');
      const statusLink = timeEl?.closest('a') as HTMLAnchorElement | null;
      const href = statusLink?.getAttribute('href') || '';
      const idMatch = href.match(/\/([^/]+)\/status\/(\d+)/);
      const handle = idMatch ? idMatch[1] : '';
      const id = idMatch ? idMatch[2] : '';

      const userNameBlock = article.querySelector('[data-testid="User-Name"]');
      const nameSpan = userNameBlock?.querySelector('span');
      const authorName = nameSpan?.textContent?.trim() || handle;

      const textEl = article.querySelector('[data-testid="tweetText"]');
      const text = textEl?.textContent?.trim() || '';

      const avatarImg = article.querySelector(
        '[data-testid="Tweet-User-Avatar"] img',
      ) as HTMLImageElement | null;

      const getMetric = (testId: string): string => {
        const el = article.querySelector(`[data-testid="${testId}"]`);
        return el?.textContent?.trim() || '0';
      };

      const viewsLink = article.querySelector('a[href*="/analytics"]');
      const viewsText = viewsLink?.textContent?.trim() || '0';

      const mediaImgs = Array.from(
        article.querySelectorAll('[data-testid="tweetPhoto"] img'),
      )
        .map((img) => (img as HTMLImageElement).src)
        .filter(Boolean);

      const links = Array.from(article.querySelectorAll('[data-testid="tweetText"] a'))
        .map((a) => (a as HTMLAnchorElement).href)
        .filter((u) => u && !u.includes('x.com/') && !u.includes('twitter.com/'));

      const isVerified = Boolean(
        article.querySelector('[data-testid="icon-verified"]'),
      );

      return {
        id,
        handle,
        authorName,
        authorAvatar: avatarImg?.src || undefined,
        isVerified,
        text,
        url: href ? `https://x.com${href}` : '',
        postedAt: timeEl?.getAttribute('datetime') || '',
        likesText: getMetric('like'),
        repostsText: getMetric('retweet'),
        repliesText: getMetric('reply'),
        bookmarksText: getMetric('bookmark'),
        viewsText,
        mediaUrls: mediaImgs,
        externalUrls: links,
      };
    });
  });

  const results: RawTweet[] = [];
  for (const item of rawItems) {
    if (!item.id || !item.text) continue;
    results.push({
      id: item.id,
      authorHandle: item.handle || 'unknown',
      authorName: item.authorName || item.handle || 'Unknown',
      authorAvatar: item.authorAvatar,
      authorVerified: item.isVerified,
      text: item.text,
      url: item.url || `https://x.com/${item.handle}/status/${item.id}`,
      postedAt: safeIsoDate(item.postedAt),
      scrapedAt,
      likes: parseCompactCount(item.likesText),
      reposts: parseCompactCount(item.repostsText),
      replies: parseCompactCount(item.repliesText),
      quotes: 0,
      bookmarks: parseCompactCount(item.bookmarksText),
      views: parseCompactCount(item.viewsText),
      mediaUrls: item.mediaUrls,
      externalUrls: item.externalUrls,
      isReply: false,
      isRepost: false,
      source: 'playwright',
      sourceChannel,
      preScore: 0,
    });
  }
  return results;
}

async function isLoggedIn(page: Page): Promise<boolean> {
  const url = page.url();
  if (url.includes('/i/flow/login') || url.includes('/login')) return false;
  try {
    const hasAccountMenu = await page
      .locator('[data-testid="SideNav_AccountSwitcher_Button"]')
      .isVisible({ timeout: 3500 });
    if (hasAccountMenu) return true;
    const hasTweet = await page
      .locator('article[data-testid="tweet"]')
      .first()
      .isVisible({ timeout: 3500 });
    return hasTweet && !page.url().includes('/login');
  } catch {
    return false;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Interactive login command: opens a visible Chromium window so the user can sign
 * into their X account themselves (respecting any 2FA or verification prompts).
 */
export async function loginToXInteractive(): Promise<{ loggedIn: boolean; profileDir: string }> {
  const ctx = await launchBrowserContext(false, (m) => console.log(`[Playwright] ${m}`));
  try {
    const page = ctx.pages()[0] || (await ctx.newPage());
    console.log('\nOpening X (https://x.com/home)...');
    console.log('Please sign in manually inside the browser window if prompted.');
    console.log('Waiting up to 5 minutes for your Home timeline to appear...\n');

    await page.goto('https://x.com/home', { waitUntil: 'domcontentloaded', timeout: 45_000 });

    const deadline = Date.now() + 5 * 60 * 1000;
    while (Date.now() < deadline) {
      if (await isLoggedIn(page)) {
        fs.writeFileSync(
          PLAYWRIGHT_SESSION_MARKER,
          JSON.stringify(
            {
              loggedInAt: new Date().toISOString(),
              profileDir: PLAYWRIGHT_PROFILE_DIR,
            },
            null,
            2,
          ),
          'utf-8',
        );
        console.log('X session verified and saved! Closing browser...');
        await sleep(1500);
        return { loggedIn: true, profileDir: PLAYWRIGHT_PROFILE_DIR };
      }
      await sleep(2000);
    }

    throw new Error('Timed out waiting for X login after 5 minutes.');
  } finally {
    await ctx.close();
  }
}

export async function scrapeWithPlaywright(
  settings: BotSettings,
  log: LogFn,
): Promise<RawTweet[]> {
  const collected = new Map<string, RawTweet>();
  let currentChannel = 'for_you';

  const ctx = await launchBrowserContext(settings.playwrightHeadless, log);
  try {
    const page = ctx.pages()[0] || (await ctx.newPage());

    // Attach GraphQL interceptor for rich structured tweet metadata
    page.on('response', async (response: Response) => {
      try {
        const url = response.url();
        if (
          !url.includes('/i/api/graphql/') &&
          !url.includes('HomeTimeline') &&
          !url.includes('HomeLatestTimeline') &&
          !url.includes('ListLatestTweetsTimeline')
        ) {
          return;
        }
        const status = response.status();
        if (status < 200 || status >= 300) return;
        const ct = response.headers()['content-type'] || '';
        if (!ct.includes('application/json')) return;
        const json = await response.json();
        extractTweetsFromGraphQL(json, currentChannel, collected);
      } catch {
        // Ignore streaming/aborted responses
      }
    });

    log('Navigating to X Home feed...');
    await page.goto('https://x.com/home', { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await sleep(3000);

    if (!(await isLoggedIn(page))) {
      throw new Error(
        'X browser session is not logged in or expired. Run "npm run login" in a terminal to sign into X in a visible browser window.',
      );
    }

    const tabs = settings.playwrightTabs.length > 0 ? settings.playwrightTabs : ['following'];
    const roundsPerTab = Math.max(
      4,
      Math.ceil(settings.playwrightScrollRounds / Math.max(1, tabs.length)),
    );

    for (const tab of tabs) {
      currentChannel = tab;
      const tabLabel = tab === 'following' ? 'Following' : 'For you';
      log(`Switching to "${tabLabel}" tab...`);

      try {
        const tabLocator = page.locator('[role="tab"]', { hasText: new RegExp(`^${tabLabel}$`, 'i') });
        if ((await tabLocator.count()) > 0) {
          await tabLocator.first().click({ timeout: 5000 });
          await sleep(2200);
        }
      } catch {
        log(`Could not explicitly click "${tabLabel}" tab; scraping active feed.`);
      }

      let stagnantRounds = 0;
      for (let round = 0; round < roundsPerTab; round++) {
        if (collected.size >= settings.playwrightMaxTweets) break;

        const beforeCount = collected.size;

        // Also sweep DOM as fallback / supplement
        const domTweets = await extractTweetsFromDom(page, currentChannel);
        for (const dt of domTweets) {
          if (!collected.has(dt.id)) {
            collected.set(dt.id, dt);
          }
        }

        await page.evaluate(() => {
          window.scrollBy(0, Math.round(window.innerHeight * 0.85));
        });
        await sleep(1400 + Math.floor(Math.random() * 900));

        if (collected.size === beforeCount) {
          stagnantRounds += 1;
          if (stagnantRounds >= 3) break;
        } else {
          stagnantRounds = 0;
        }
      }

      log(`Collected ${collected.size} unique posts after "${tabLabel}" tab.`);
    }

    // Optional X Lists configured by user
    for (const listUrl of settings.playwrightListUrls) {
      if (collected.size >= settings.playwrightMaxTweets) break;
      const trimmed = listUrl.trim();
      if (!trimmed) continue;
      currentChannel = 'list';
      log(`Scraping X List: ${trimmed}`);
      await page.goto(trimmed, { waitUntil: 'domcontentloaded', timeout: 35_000 });
      await sleep(2500);

      for (let r = 0; r < 6; r++) {
        if (collected.size >= settings.playwrightMaxTweets) break;
        const domTweets = await extractTweetsFromDom(page, 'list');
        for (const dt of domTweets) {
          if (!collected.has(dt.id)) collected.set(dt.id, dt);
        }
        await page.evaluate(() => window.scrollBy(0, Math.round(window.innerHeight * 0.85)));
        await sleep(1500);
      }
    }

    const result = Array.from(collected.values()).slice(0, settings.playwrightMaxTweets);
    log(`Playwright scrape finished: ${result.length} unique tweets collected.`);
    return result;
  } finally {
    await ctx.close();
  }
}

/**
 * Pull the logged-in user's real Following list via Playwright ($0, works even on private accounts!)
 * so they can feed those exact handles into Apify 24/7.
 */
export async function syncFollowingViaPlaywright(
  myHandle: string | undefined,
  maxAccounts: number,
  log: LogFn,
): Promise<string[]> {
  const ctx = await launchBrowserContext(true, log);
  try {
    const page = ctx.pages()[0] || (await ctx.newPage());
    await page.goto('https://x.com/home', { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await sleep(2500);

    if (!(await isLoggedIn(page))) {
      throw new Error(
        'Not logged into X in Playwright yet. Click "Open X Login Browser" (or run "npm run login") first.',
      );
    }

    let handle = (myHandle || '').replace(/^@/, '').trim();
    if (!handle) {
      // Auto-detect logged-in user's own profile link from left sidebar
      const profileHref = await page
        .locator('a[data-testid="AppTabBar_Profile_Link"]')
        .first()
        .getAttribute('href')
        .catch(() => null);
      if (profileHref) {
        handle = profileHref.replace(/^\/+/, '').split('/')[0] || '';
      }
    }

    if (!handle) {
      throw new Error('Could not detect your X handle automatically. Enter your @username and try again.');
    }

    log(`Opening https://x.com/${handle}/following to collect your followed accounts...`);
    await page.goto(`https://x.com/${handle}/following`, {
      waitUntil: 'domcontentloaded',
      timeout: 45_000,
    });
    await sleep(2500);

    const handles = new Set<string>();
    const targetMax = Math.max(20, Math.min(500, maxAccounts || 200));
    let stagnant = 0;

    for (let round = 0; round < 30; round++) {
      if (handles.size >= targetMax) break;
      const before = handles.size;

      const found = await page.evaluate(() => {
        const cells = Array.from(document.querySelectorAll('[data-testid="UserCell"]'));
        const out: string[] = [];
        for (const cell of cells) {
          const links = Array.from(cell.querySelectorAll('a[href^="/"]'));
          for (const a of links) {
            const href = a.getAttribute('href') || '';
            const m = href.match(/^\/([A-Za-z0-9_]{1,20})$/);
            if (m) {
              out.push(m[1]);
              break;
            }
          }
        }
        return out;
      });

      for (const h of found) {
        if (h.toLowerCase() !== handle.toLowerCase()) handles.add(h);
      }

      await page.evaluate(() => window.scrollBy(0, Math.round(window.innerHeight * 0.85)));
      await sleep(1100);

      if (handles.size === before) {
        stagnant += 1;
        if (stagnant >= 4) break;
      } else {
        stagnant = 0;
      }
    }

    const list = Array.from(handles).slice(0, targetMax);
    log(`Imported ${list.length} followed accounts from @${handle} via Playwright ($0).`);
    return list;
  } finally {
    await ctx.close();
  }
}
