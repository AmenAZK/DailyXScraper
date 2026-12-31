import {
  ApifyCostEstimate,
  BotSettings,
  CredentialsStatus,
  Edition,
  EditionWithStories,
  RawTweet,
  ScrapeRun,
  StaticBundle,
  Story,
} from '../shared/types';

export interface SettingsPayload {
  settings: BotSettings;
  credentials: CredentialsStatus;
  scheduler: {
    enabled: boolean;
    cronExpression: string;
    isValidCron: boolean;
    isActive: boolean;
    lastScheduledAttemptAt: string | null;
  };
  apifyCost: ApifyCostEstimate;
}

export interface EditionsListPayload {
  editions: Edition[];
  stats: {
    totalEditions: number;
    totalStories: number;
    totalTweets: number;
    totalApifySpendUsd: number;
  };
}

let cachedStaticBundle: StaticBundle | null = null;
let staticBundlePromise: Promise<StaticBundle | null> | null = null;
let staticMode =
  typeof window !== 'undefined' &&
  /\.(github\.io|pages\.dev|netlify\.app)$/i.test(window.location.hostname);

export function isStaticMode(): boolean {
  return staticMode;
}

async function tryLoadStaticBundle(): Promise<StaticBundle | null> {
  if (cachedStaticBundle) return cachedStaticBundle;
  if (!staticBundlePromise) {
    staticBundlePromise = fetch(`./static-bundle.json?t=${Math.floor(Date.now() / 60_000)}`, {
      cache: 'no-cache',
    })
      .then(async (res) => {
        if (!res.ok) {
          staticBundlePromise = null;
          return null;
        }
        const bundle = (await res.json()) as StaticBundle;
        cachedStaticBundle = bundle;
        staticMode = true;
        return bundle;
      })
      .catch(() => {
        staticBundlePromise = null;
        return null;
      });
  }
  return staticBundlePromise;
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error((body as { error?: string }).error || `Request failed (${res.status})`);
  }
  return (await res.json()) as T;
}

export async function fetchEditionsList(): Promise<EditionsListPayload> {
  if (staticMode) {
    const bundle = await tryLoadStaticBundle();
    if (!bundle) throw new Error('Static journalism bundle could not be loaded.');
    const editions: Edition[] = bundle.editions.map(({ stories: _s, rejectedStories: _r, ...ed }) => ed);
    return {
      editions,
      stats: {
        totalEditions: editions.length,
        totalStories: bundle.editions.reduce((s, e) => s + e.stories.length, 0),
        totalTweets: bundle.tweets.length,
        totalApifySpendUsd: 0,
      },
    };
  }
  try {
    return await apiJson<EditionsListPayload>('/api/editions');
  } catch {
    const bundle = await tryLoadStaticBundle();
    if (!bundle) throw new Error('Backend server is unreachable and no static bundle was found.');
    const editions: Edition[] = bundle.editions.map(({ stories: _s, rejectedStories: _r, ...ed }) => ed);
    return {
      editions,
      stats: {
        totalEditions: editions.length,
        totalStories: bundle.editions.reduce((s, e) => s + e.stories.length, 0),
        totalTweets: bundle.tweets.length,
        totalApifySpendUsd: 0,
      },
    };
  }
}

export async function fetchEdition(date?: string): Promise<EditionWithStories> {
  if (staticMode) {
    const bundle = await tryLoadStaticBundle();
    if (!bundle || bundle.editions.length === 0) {
      throw new Error('Edition not found in static bundle.');
    }
    return (date ? bundle.editions.find((e) => e.date === date) : bundle.editions[0]) || bundle.editions[0];
  }

  try {
    const path = date ? `/api/editions/${encodeURIComponent(date)}` : '/api/editions/latest';
    return await apiJson<EditionWithStories>(path);
  } catch {
    const bundle = await tryLoadStaticBundle();
    if (!bundle || bundle.editions.length === 0) {
      throw new Error('Could not load journalism edition.');
    }
    return (date ? bundle.editions.find((e) => e.date === date) : bundle.editions[0]) || bundle.editions[0];
  }
}

export async function fetchSettings(): Promise<SettingsPayload | null> {
  if (staticMode) return null;
  try {
    return await apiJson<SettingsPayload>('/api/settings');
  } catch {
    return null;
  }
}

export async function updateSettingsApi(payload: {
  settings?: Partial<BotSettings>;
  secrets?: {
    apifyToken?: string;
    geminiApiKey?: string;
    openaiApiKey?: string;
    anthropicApiKey?: string;
  };
}): Promise<SettingsPayload> {
  return apiJson<SettingsPayload>('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function fetchRuns(): Promise<{
  runs: ScrapeRun[];
  active: { isRunning: boolean; activeRunId: number | null };
}> {
  return apiJson('/api/runs');
}

export async function triggerRunNow(): Promise<{ accepted: boolean; message: string }> {
  return apiJson('/api/runs/trigger', { method: 'POST' });
}

export async function triggerRebuildNow(): Promise<{ accepted: boolean; message: string }> {
  return apiJson('/api/runs/rebuild', { method: 'POST' });
}

export async function launchPlaywrightLogin(): Promise<{ accepted: boolean; message: string }> {
  return apiJson('/api/login/launch', { method: 'POST' });
}

export async function syncFollowingApi(payload: {
  method: 'apify' | 'playwright';
  handle?: string;
  maxAccounts?: number;
}): Promise<{
  ok: boolean;
  count: number;
  estimatedCostUsd: number;
  settingsPayload: SettingsPayload;
}> {
  return apiJson('/api/sources/sync-following', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function triggerStaticExport(): Promise<{
  ok: boolean;
  outputDir: string;
  editionCount: number;
  storyCount: number;
}> {
  return apiJson('/api/export', { method: 'POST' });
}

export async function fetchWireTweets(query?: string): Promise<RawTweet[]> {
  if (staticMode && cachedStaticBundle) {
    if (!query?.trim()) return cachedStaticBundle.tweets;
    const q = query.toLowerCase();
    return cachedStaticBundle.tweets.filter(
      (t) =>
        t.text.toLowerCase().includes(q) ||
        t.authorHandle.toLowerCase().includes(q) ||
        t.authorName.toLowerCase().includes(q),
    );
  }
  const url = query?.trim()
    ? `/api/tweets?limit=250&q=${encodeURIComponent(query.trim())}`
    : '/api/tweets?limit=250';
  const res = await apiJson<{ tweets: RawTweet[] }>(url);
  return res.tweets;
}

export async function searchAllStories(query: string): Promise<Story[]> {
  if (staticMode && cachedStaticBundle) {
    const q = query.toLowerCase();
    return cachedStaticBundle.editions
      .flatMap((e) => e.stories)
      .filter((s) => {
        const fr = s.translations?.fr;
        return (
          s.headline.toLowerCase().includes(q) ||
          s.dek.toLowerCase().includes(q) ||
          s.summary.toLowerCase().includes(q) ||
          s.category.toLowerCase().includes(q) ||
          s.tags.some((tag) => tag.toLowerCase().includes(q)) ||
          Boolean(fr?.headline?.toLowerCase().includes(q)) ||
          Boolean(fr?.dek?.toLowerCase().includes(q)) ||
          Boolean(fr?.summary?.toLowerCase().includes(q))
        );
      });
  }
  const res = await apiJson<{ stories: Story[] }>(
    `/api/stories/search?q=${encodeURIComponent(query)}`,
  );
  return res.stories;
}

export async function fetchBookmarkedStories(): Promise<Story[]> {
  if (staticMode && cachedStaticBundle) {
    return cachedStaticBundle.editions.flatMap((e) => e.stories).filter((s) => s.bookmarked);
  }
  const res = await apiJson<{ stories: Story[] }>('/api/stories/bookmarks');
  return res.stories;
}

export async function toggleStoryFlagsApi(
  storyId: string,
  updates: { bookmarked?: boolean; isRead?: boolean },
): Promise<Story> {
  return apiJson<Story>(`/api/stories/${encodeURIComponent(storyId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(updates),
  });
}

export function getStaticBundleInfo(): StaticBundle | null {
  return cachedStaticBundle;
}
