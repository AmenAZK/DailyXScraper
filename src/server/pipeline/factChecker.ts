import {
  BotSettings,
  RawTweet,
  Story,
  VerificationSource,
  VerificationStatus,
} from '../../shared/types.js';
import { RuntimeSecrets } from '../config.js';
import { generateStructuredJson } from '../ai/llmClient.js';
import { LogFn } from '../scrapers/playwrightScraper.js';
import { decodeHtmlEntities } from './cleaner.js';

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'been', 'were',
  'will', 'would', 'could', 'should', 'about', 'after', 'before', 'their', 'there',
  'they', 'them', 'what', 'when', 'where', 'which', 'while', 'into', 'over', 'more',
  'most', 'just', 'breaking', 'report', 'reports', 'reportedly', 'update', 'alert',
  'news', 'today', 'says', 'said', 'claims', 'here', 'now', 'very', 'really', 'only',
  'also', 'your', 'our', 'his', 'her', 'its', 'are', 'was', 'has', 'had', 'not',
  'but', 'you', 'all', 'can', 'out', 'new', 'how', 'why', 'who', 'than', 'then',
  'some', 'many', 'much', 'still', 'even', 'being', 'make', 'made', 'does', 'did',
]);

const SENSATIONAL_CLAIM_RE =
  /\b(just in|breaking|confirmed|confirms|hacked|breach|breached|stole|stolen|leaked|leak|arrested|indicted|dead|died|killed|canceling|cancelling|boycott|hidden tracking|bankrupt|insolvent|outperformed|rumored|rumor|banned|shuts down|shutting down|acquired|acquiring|invasion|missile|strike|resigns|fired|lawsuit|sued)\b/i;

const DEBUNK_RE =
  /\b(hoax|debunk|debunked|fake news|false claim|fabricated|satire|parody|not true|no evidence|fact[- ]check|misleading|falsely claims|denies claim|rumor false)\b/i;

const PRIMARY_OFFICIAL_HANDLES = new Set([
  'openai',
  'anthropicai',
  'googledeepmind',
  'googleai',
  'xai',
  'huggingface',
  'nvidia',
  'nvidiaai',
  'metaai',
  'mistralai',
  'deepseek_ai',
  'reuters',
  'ft',
  'wsj',
  'business',
  'bloomberg',
  'ap',
  'bbcbreaking',
  'politico',
  'politicoeurope',
  'axios',
  'economist',
  'deitaone',
  'firstsquawk',
  'livesquawk',
  'kobeissiletter',
  'unusual_whales',
  'zerohedge',
  'faytuks',
  'osinttechnical',
  'conflicts',
  'spectatorindex',
  'disclosetv',
  'polymarket',
  'sama',
  'karpathy',
  'ylecun',
  'demishassabis',
  'drjimfan',
  'nicktimiraos',
  'ianbremmer',
  'elerianm',
  'viepubliquefr',
  'senat',
  'insee_fr',
  'cnil',
  'eurlex',
  'ecb',
  'fedregister',
  'federalreserve',
  'lemonde_eco',
  'lemonde_pol',
  'france24',
  'cnbc',
  'cnbcworld',
  'bbcbusiness',
  'bbcworld',
  'afpfr',
  'lesechos',
  'lemondefr',
  'publicsenat',
  'banquedefrance',
  'l_assemblee',
]);

const PRIMARY_TRUSTED_DOMAINS =
  /vie-publique\.fr|legifrance\.gouv\.fr|senat\.fr|assemblee-nationale\.fr|insee\.fr|cnil\.fr|amf-france\.org|banque-france\.fr|economie\.gouv\.fr|eur-lex\.europa\.eu|lemonde\.fr|lesechos\.fr|france24\.com|openai\.com|anthropic\.com|deepmind\.google|blog\.google|ai\.meta\.com|huggingface\.co|github\.com|arxiv\.org|nvidia\.com|reuters\.com|bloomberg\.com|ft\.com|wsj\.com|cnbc\.com|barrons\.com|economist\.com|politico\.com|politico\.eu|axios\.com|techcrunch\.com|theverge\.com|wired\.com|theinformation\.com|apnews\.com|bbc\.com|bbc\.co\.uk|sec\.gov|federalreserve\.gov|congress\.gov|federalregister\.gov|whitehouse\.gov|treasury\.gov|europa\.eu|ecb\.europa\.eu|imf\.org|bis\.org|dexerto\.com/i;

const FETCH_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/rss+xml, application/xml, text/xml, text/html;q=0.9, */*;q=0.8',
};

function stripEmojisAndNoise(text: string): string {
  return decodeHtmlEntities(text)
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\b(JUST IN|BREAKING|ALERT|UPDATE|RUMOR|REPORT)\s*[:\-–—]/gi, ' ')
    .replace(/[^\p{L}\p{N}\s.\-'$%]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractClaimTokens(text: string): string[] {
  const cleaned = stripEmojisAndNoise(text);
  const rawTokens = cleaned.split(/\s+/).filter(Boolean);
  const seen = new Set<string>();
  const scored: Array<{ token: string; weight: number }> = [];

  for (const tok of rawTokens) {
    const cleanTok = tok.replace(/^['.-]+|['.-]+$/g, '');
    const lower = cleanTok.toLowerCase();
    if (cleanTok.length < 2 || STOP_WORDS.has(lower) || seen.has(lower)) continue;
    seen.add(lower);

    let weight = 1;
    // Prioritize Proper Nouns, version numbers (v0.2, GPT-5, Gemini 4), and money/stats
    if (/^[A-Z]/.test(cleanTok)) weight += 2.2;
    if (/\d/.test(cleanTok)) weight += 2;
    if (cleanTok.length >= 6) weight += 1;
    scored.push({ token: cleanTok, weight });
  }

  scored.sort((a, b) => b.weight - a.weight);
  return scored.slice(0, 8).map((s) => s.token);
}

export function buildReverseSearchQuery(story: Story): string {
  const baseText = `${story.headline} ${story.tags.slice(0, 2).join(' ')}`;
  const tokens = extractClaimTokens(baseText);
  return tokens.slice(0, 6).join(' ').trim() || stripEmojisAndNoise(story.headline).slice(0, 70);
}

function buildFallbackSubQuery(story: Story): string | null {
  const subParts = story.headline
    .split(/[:;—–]|,\s+/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 16);
  const candidate = subParts.length > 1 ? subParts[subParts.length - 1] : story.keyPoints[0] || '';
  if (!candidate) return null;
  const tokens = extractClaimTokens(candidate).slice(0, 5);
  return tokens.length >= 3 ? tokens.join(' ') : null;
}

function parseRssItems(
  xml: string,
  engine: 'google_news' | 'bing_news',
  limit = 12,
): VerificationSource[] {
  const items: VerificationSource[] = [];
  const itemMatches = xml.matchAll(/<item>([\s\S]*?)<\/item>/gi);

  for (const m of itemMatches) {
    if (items.length >= limit) break;
    const block = m[1];
    const titleRaw =
      (block.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i) || [])[1] || '';
    const linkRaw =
      (block.match(/<link>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/link>/i) || [])[1] || '';
    const pubDateRaw =
      (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1] || '';
    const sourceRaw =
      (block.match(/<source[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/source>/i) || [])[1] ||
      (block.match(/<News:Source>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/News:Source>/i) || [])[1] ||
      '';

    const title = decodeHtmlEntities(titleRaw).trim();
    const url = decodeHtmlEntities(linkRaw).trim();
    if (!title || !url) continue;

    let outlet = decodeHtmlEntities(sourceRaw).trim();
    if (!outlet && title.includes(' - ')) {
      outlet = title.split(' - ').pop()?.trim() || '';
    }
    if (!outlet) outlet = engine === 'google_news' ? 'Google News' : 'Bing News';

    let publishedAt: string | null = null;
    let ageDays: number | null = null;
    if (pubDateRaw.trim()) {
      const parsed = new Date(pubDateRaw.trim());
      if (!Number.isNaN(parsed.getTime())) {
        publishedAt = parsed.toISOString();
        ageDays = Number(
          Math.max(0, (Date.now() - parsed.getTime()) / (86_400 * 1000)).toFixed(1),
        );
      }
    }

    items.push({
      title,
      outlet,
      url,
      publishedAt,
      ageDays,
      engine,
    });
  }

  return items;
}

async function fetchWithTimeout(url: string, timeoutMs = 6000): Promise<Response | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      headers: FETCH_HEADERS,
      redirect: 'follow',
      signal: controller.signal,
    });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function searchGoogleNews(query: string, recentOnly: boolean): Promise<VerificationSource[]> {
  const q = recentOnly ? `${query} when:4d` : query;
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`;
  const res = await fetchWithTimeout(url, 6000);
  if (!res || !res.ok) return [];
  const xml = await res.text();
  return parseRssItems(xml, 'google_news', 10);
}

async function searchBingNews(query: string): Promise<VerificationSource[]> {
  const url = `https://www.bing.com/news/search?q=${encodeURIComponent(query)}&format=rss&mkt=en-US&setlang=en`;
  const res = await fetchWithTimeout(url, 6000);
  if (!res || !res.ok) return [];
  const xml = await res.text();
  return parseRssItems(xml, 'bing_news', 8);
}

async function inspectPrimarySourceUrl(url: string): Promise<VerificationSource | null> {
  if (!PRIMARY_TRUSTED_DOMAINS.test(url)) return null;
  const res = await fetchWithTimeout(url, 5000);
  if (!res || !res.ok) return null;

  const html = (await res.text()).slice(0, 36_000);
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = decodeHtmlEntities(titleMatch?.[1] || url).replace(/\s+/g, ' ').trim();

  // Check standard publish-date meta tags to verify recency
  const dateMatch =
    html.match(
      /(?:article:published_time|datePublished|publishdate|pubdate)["'][^>]*content=["']([^"']+)["']/i,
    ) ||
    html.match(/"datePublished"\s*:\s*"([^"]+)"/i);

  let publishedAt: string | null = null;
  let ageDays: number | null = null;
  if (dateMatch?.[1]) {
    const parsed = new Date(dateMatch[1]);
    if (!Number.isNaN(parsed.getTime())) {
      publishedAt = parsed.toISOString();
      ageDays = Number(
        Math.max(0, (Date.now() - parsed.getTime()) / (86_400 * 1000)).toFixed(1),
      );
    }
  }

  let outlet = 'Primary Source';
  try {
    outlet = new URL(url).hostname.replace(/^www\./, '');
  } catch {
    // ignore
  }

  return {
    title: title.slice(0, 140),
    outlet,
    url,
    publishedAt,
    ageDays,
    engine: 'primary_url',
  };
}

function scoreHitRelevance(hit: VerificationSource, queryTokens: string[]): number {
  if (hit.engine === 'primary_url') return 1;
  if (queryTokens.length === 0) return 0;
  const titleLower = hit.title.toLowerCase();
  let matched = 0;
  for (const tok of queryTokens) {
    if (titleLower.includes(tok.toLowerCase())) matched += 1;
  }
  return matched / Math.min(6, queryTokens.length);
}

function deduplicateSources(sources: VerificationSource[]): VerificationSource[] {
  const seen = new Set<string>();
  const out: VerificationSource[] = [];
  for (const s of sources) {
    const key = `${s.outlet.toLowerCase()}|${s.title.toLowerCase().slice(0, 50)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

interface RawVerificationEvidence {
  story: Story;
  query: string;
  queryTokens: string[];
  recentMatches: VerificationSource[];
  oldMatches: VerificationSource[];
  primarySources: VerificationSource[];
  debunkHits: VerificationSource[];
  hasSensationalClaim: boolean;
  fromOfficialPrimaryAccount: boolean;
  isFirsthandOpinionOrUpdate: boolean;
}

async function gatherStoryEvidence(
  story: Story,
  tweetMap: Map<string, RawTweet>,
): Promise<RawVerificationEvidence> {
  const query = buildReverseSearchQuery(story);
  const queryTokens = extractClaimTokens(query);

  const sourceTweets = story.sourceTweetIds
    .map((id) => tweetMap.get(id))
    .filter((t): t is RawTweet => Boolean(t));

  // Official/wire primary_feed items already carry direct verified URLs & timestamps
  const feedPrimarySources: VerificationSource[] = sourceTweets
    .filter((t) => t.source === 'primary_feed')
    .slice(0, 3)
    .map((t) => {
      const ageMs = Math.max(0, Date.now() - new Date(t.postedAt).getTime());
      return {
        title: t.text.slice(0, 140),
        outlet: t.authorName,
        url: t.url,
        publishedAt: t.postedAt,
        ageDays: Number((ageMs / (86_400 * 1000)).toFixed(1)),
        engine: 'primary_url' as const,
      };
    });

  const externalPrimaryUrls = Array.from(
    new Set(
      sourceTweets
        .filter((t) => t.source !== 'primary_feed')
        .flatMap((t) => t.externalUrls || [])
        .filter((u) => PRIMARY_TRUSTED_DOMAINS.test(u)),
    ),
  ).slice(0, 2);

  const [gAll, gRecent, bingHits, primaryResults] = await Promise.all([
    searchGoogleNews(query, false),
    searchGoogleNews(query, true),
    searchBingNews(query),
    Promise.all(externalPrimaryUrls.map((u) => inspectPrimarySourceUrl(u))),
  ]);

  const primarySources = deduplicateSources([
    ...feedPrimarySources,
    ...primaryResults.filter((x): x is VerificationSource => Boolean(x)),
  ]);
  let combinedNews = deduplicateSources([...gRecent, ...bingHits, ...gAll]);
  let activeTokens = queryTokens;

  // Require real token overlap (>= 2 matching claim words or >= 34% overlap) so unrelated noise is ignored
  let matchedNews = combinedNews.filter((hit) => {
    const titleLower = hit.title.toLowerCase();
    const matchedCount = activeTokens.filter((t) => titleLower.includes(t.toLowerCase())).length;
    const ratio = scoreHitRelevance(hit, activeTokens);
    return matchedCount >= 2 && ratio >= 0.34;
  });

  // Fallback sub-query for compound headlines (e.g. "Jan 1 Laws: <specific law>") if full headline was too narrow
  if (matchedNews.length === 0) {
    const subQuery = buildFallbackSubQuery(story);
    if (subQuery && subQuery.toLowerCase() !== query.toLowerCase()) {
      const subTokens = extractClaimTokens(subQuery);
      const [subG, subBing] = await Promise.all([
        searchGoogleNews(subQuery, true),
        searchBingNews(subQuery),
      ]);
      const subCombined = deduplicateSources([...subG, ...subBing]);
      const subMatched = subCombined.filter((hit) => {
        const titleLower = hit.title.toLowerCase();
        const matchedCount = subTokens.filter((t) => titleLower.includes(t.toLowerCase())).length;
        const ratio = scoreHitRelevance(hit, subTokens);
        return matchedCount >= 2 && ratio >= 0.38;
      });
      if (subMatched.length > 0) {
        combinedNews = subCombined;
        matchedNews = subMatched;
        activeTokens = subTokens;
      }
    }
  }

  const recentMatches = matchedNews.filter((h) => h.ageDays !== null && h.ageDays <= 7);
  const oldMatches = matchedNews.filter((h) => h.ageDays !== null && h.ageDays > 14);
  const debunkHits = matchedNews.filter((h) => DEBUNK_RE.test(h.title));

  const fullText = `${story.headline} ${story.summary} ${sourceTweets.map((t) => t.text).join(' ')}`;
  const hasSensationalClaim = SENSATIONAL_CLAIM_RE.test(fullText);

  const fromOfficialPrimaryAccount = sourceTweets.some((t) =>
    PRIMARY_OFFICIAL_HANDLES.has(t.authorHandle.toLowerCase()),
  );

  const isFirsthandOpinionOrUpdate =
    !hasSensationalClaim &&
    (/\b(my experience|i built|we built|we are launching|i think|opinion|thread|history of my|here is how|why i)\b/i.test(
      fullText,
    ) ||
      sourceTweets.some((t) => /\b(v\d+\.\d+|release|changelog|github\.com)\b/i.test(t.text)));

  return {
    story,
    query,
    queryTokens,
    recentMatches,
    oldMatches,
    primarySources,
    debunkHits,
    hasSensationalClaim,
    fromOfficialPrimaryAccount,
    isFirsthandOpinionOrUpdate,
  };
}

function judgeDeterministic(ev: RawVerificationEvidence): {
  status: VerificationStatus;
  confidence: number;
  summary: string;
  sources: VerificationSource[];
} {
  const uniqueRecentOutlets = new Set(ev.recentMatches.map((m) => m.outlet.toLowerCase()));
  const recentPrimary = ev.primarySources.filter(
    (p) => p.ageDays === null || p.ageDays <= 14,
  );
  const stalePrimary = ev.primarySources.filter(
    (p) => p.ageDays !== null && p.ageDays > 14,
  );

  // 1. Explicit debunking articles found on Google/Bing News
  if (ev.debunkHits.length > 0) {
    return {
      status: 'fake_or_unverified',
      confidence: 88,
      summary: `Blocked (Debunked / Fake News): Reverse search matched debunk/hoax reporting (${ev.debunkHits[0].outlet}: "${ev.debunkHits[0].title.slice(0, 75)}").`,
      sources: ev.debunkHits.slice(0, 4),
    };
  }

  // 2. Recycled / Old news detector: 0 fresh news matches, but strong matches from >14 days ago (or stale primary URL)
  if (
    ev.recentMatches.length === 0 &&
    recentPrimary.length === 0 &&
    (ev.oldMatches.length > 0 || stalePrimary.length > 0)
  ) {
    const oldestExample = stalePrimary[0] || ev.oldMatches[0];
    const ageLabel =
      oldestExample.ageDays !== null ? `${Math.round(oldestExample.ageDays)} days old` : 'outdated';
    return {
      status: 'recycled',
      confidence: 84,
      summary: `Blocked (Recycled / Old Slop): No fresh coverage in the last 7 days; matching source (${oldestExample.outlet}) is ${ageLabel}.`,
      sources: [...stalePrimary, ...ev.oldMatches].slice(0, 4),
    };
  }

  // 3. Verified recent by >= 2 independent outlets or recent official primary URL + news
  if (uniqueRecentOutlets.size >= 2 || (recentPrimary.length > 0 && ev.recentMatches.length >= 1)) {
    const allSources = deduplicateSources([...recentPrimary, ...ev.recentMatches]).slice(0, 5);
    const outletNames = Array.from(new Set(allSources.map((s) => s.outlet))).slice(0, 3).join(', ');
    return {
      status: 'verified',
      confidence: Math.min(98, 84 + uniqueRecentOutlets.size * 4 + recentPrimary.length * 4),
      summary: `Verified Recent: Corroborated by ${allSources.length} independent sources (${outletNames}) within the last 7 days.`,
      sources: allSources,
    };
  }

  // 4. Corroborated by 1 recent news outlet or direct official primary URL/account
  if (ev.recentMatches.length === 1 || recentPrimary.length > 0) {
    const allSources = deduplicateSources([...recentPrimary, ...ev.recentMatches]).slice(0, 4);
    return {
      status: 'corroborated',
      confidence: 78,
      summary: `Corroborated Recent: Confirmed by ${allSources[0].outlet}${allSources[0].ageDays !== null ? ` (${allSources[0].ageDays}d ago)` : ''}.`,
      sources: allSources,
    };
  }

  // 5. High-claim sensational breaking news / rumor with ZERO independent corroboration anywhere on the web -> BLOCK!
  if (ev.hasSensationalClaim && !ev.fromOfficialPrimaryAccount) {
    return {
      status: 'fake_or_unverified',
      confidence: 82,
      summary: `Blocked (Unverified Breaking Claim / Possible Fake News): Sensational claim returned 0 independent corroborating reports across Google News & Bing News for "${ev.query}".`,
      sources: [],
    };
  }

  // 6. Direct post from an official tracked lab/news/researcher account (e.g. @OpenAI, @karpathy, @Reuters)
  if (ev.fromOfficialPrimaryAccount) {
    return {
      status: 'corroborated',
      confidence: 80,
      summary: 'Primary Source Post: Published directly by a verified official lab, researcher, or tier-1 news handle.',
      sources: [],
    };
  }

  // 7. Firsthand builder release / opinion / essay or viral internet culture discussion (not a disputed breaking claim, not recycled)
  if (ev.isFirsthandOpinionOrUpdate || ev.story.category === 'Internet Culture & Viral') {
    return {
      status: 'developing',
      confidence: 65,
      summary:
        ev.story.category === 'Internet Culture & Viral'
          ? 'Developing Viral Trend: Active online culture/streamer discussion (no recycled old reports detected).'
          : 'Developing / Firsthand Update: Original builder/practitioner post (not a disputed third-party breaking claim).',
      sources: [],
    };
  }

  // 8. Anything else claiming news with zero web corroboration
  return {
    status: 'fake_or_unverified',
    confidence: 70,
    summary: `Blocked (Unverified X Claim): Could not verify via reverse search on Google News or Bing News ("${ev.query}").`,
    sources: [],
  };
}

interface LlmFactCheckVerdict {
  verdicts: Array<{
    storyId: string;
    status: VerificationStatus;
    confidence: number;
    summary: string;
  }>;
}

export interface FactCheckGateResult {
  published: Story[];
  rejected: Story[];
  summary: {
    checked: number;
    verified: number;
    corroborated: number;
    developing: number;
    recycledBlocked: number;
    fakeOrUnverifiedBlocked: number;
  };
}

/**
 * Reverse-search fact-checking & recency gate.
 * Checks each drafted story against Google News RSS, Bing News RSS, and primary source URLs
 * BEFORE allowing it onto the journalism website.
 */
export async function factCheckAndGateStories(
  candidateStories: Story[],
  tweets: RawTweet[],
  settings: BotSettings,
  secrets: RuntimeSecrets,
  log: LogFn,
): Promise<FactCheckGateResult> {
  if (!settings.enableFactCheckGate) {
    const passAll = candidateStories.map((s, idx) => ({
      ...s,
      readingRank: idx + 1,
      verificationStatus: 'developing' as VerificationStatus,
      verificationConfidence: 60,
      verificationSummary: 'Fact-check gate disabled in Newsroom Setup.',
      verificationQuery: '',
      verificationSources: [],
      isPublished: true,
    }));
    return {
      published: passAll,
      rejected: [],
      summary: {
        checked: passAll.length,
        verified: 0,
        corroborated: 0,
        developing: passAll.length,
        recycledBlocked: 0,
        fakeOrUnverifiedBlocked: 0,
      },
    };
  }

  const tweetMap = new Map(tweets.map((t) => [t.id, t]));
  log(`Reverse-searching ${candidateStories.length} stories across Google News, Bing News & primary URLs...`);

  // Run reverse searches in polite batches of 4 to stay fast (~3-6s total) without hammering RSS endpoints
  const evidences: RawVerificationEvidence[] = [];
  const BATCH_SIZE = 4;
  for (let i = 0; i < candidateStories.length; i += BATCH_SIZE) {
    const chunk = candidateStories.slice(i, i + BATCH_SIZE);
    const results = await Promise.all(chunk.map((s) => gatherStoryEvidence(s, tweetMap)));
    evidences.push(...results);
  }

  // First compute deterministic judgments as baseline + fallback
  const verdictMap = new Map<
    string,
    { status: VerificationStatus; confidence: number; summary: string; sources: VerificationSource[]; query: string }
  >();

  for (const ev of evidences) {
    const d = judgeDeterministic(ev);
    verdictMap.set(ev.story.id, { ...d, query: ev.query });
  }

  // If an LLM provider is configured, let the AI Fact-Check Editor review the live web search evidence too!
  try {
    const compactPayload = evidences.map((ev) => ({
      storyId: ev.story.id,
      headline: ev.story.headline,
      summary: ev.story.summary,
      category: ev.story.category,
      searchQuery: ev.query,
      fromOfficialAccount: ev.fromOfficialPrimaryAccount,
      hasSensationalClaim: ev.hasSensationalClaim,
      recentWebHits: ev.recentMatches.slice(0, 4).map((h) => ({
        outlet: h.outlet,
        title: h.title,
        ageDays: h.ageDays,
      })),
      oldWebHitsOver14Days: ev.oldMatches.slice(0, 3).map((h) => ({
        outlet: h.outlet,
        title: h.title,
        ageDays: h.ageDays,
      })),
      primarySourceUrls: ev.primarySources.map((p) => ({
        outlet: p.outlet,
        title: p.title,
        ageDays: p.ageDays,
      })),
      debunkHits: ev.debunkHits.slice(0, 2).map((d) => ({ outlet: d.outlet, title: d.title })),
    }));

    const llmVerdict = await generateStructuredJson<LlmFactCheckVerdict>(
      {
        systemPrompt: `You are the Senior Fact-Checking & Verification Editor of a journalism newsroom.
Your job is to inspect candidate stories extracted from X (Twitter) alongside LIVE reverse-search evidence from Google News, Bing News, and primary source URLs.
Reject recycled old slop and fake/fabricated X rumors BEFORE publication.

Classify each storyId into ONE status:
- "verified": Confirmed recent (<=7 days) by >=2 independent outlets OR an official primary source + corroboration.
- "corroborated": Confirmed recent by 1 credible source OR direct statement from an official primary account/repo.
- "developing": Genuine fresh firsthand builder update, analysis, or live internet/streamer culture trend with no debunk/recycled evidence.
- "recycled": Matching articles are >14 days old with no fresh news — recycled old story pretending to be new.
- "fake_or_unverified": Fake news, fabricated benchmark/breach rumor, hoax, satire, or sensational breaking claim with zero corroborating web evidence.

Return ONLY valid JSON:
{
  "verdicts": [
    {
      "storyId": "...",
      "status": "verified" | "corroborated" | "developing" | "recycled" | "fake_or_unverified",
      "confidence": 85,
      "summary": "Crisp 1-sentence fact-check verdict citing outlets/dates or why it was rejected."
    }
  ]
}`,
        userPrompt: `Current UTC date: ${new Date().toISOString().slice(0, 10)}.
Evaluate these ${compactPayload.length} stories and their live reverse-search hits:
${JSON.stringify(compactPayload)}`,
        maxTokens: 3500,
      },
      settings,
      secrets,
    );

    if (llmVerdict?.data?.verdicts?.length) {
      log(`AI Fact-Check Judge (${llmVerdict.providerLabel}) reviewed ${llmVerdict.data.verdicts.length} stories.`);
      for (const v of llmVerdict.data.verdicts) {
        const existing = verdictMap.get(v.storyId);
        if (!existing) continue;
        if (
          v.status === 'verified' ||
          v.status === 'corroborated' ||
          v.status === 'developing' ||
          v.status === 'recycled' ||
          v.status === 'fake_or_unverified'
        ) {
          verdictMap.set(v.storyId, {
            ...existing,
            status: v.status,
            confidence: Math.max(10, Math.min(99, Math.round(Number(v.confidence) || existing.confidence))),
            summary: String(v.summary || existing.summary).trim(),
          });
        }
      }
    }
  } catch (err) {
    log(
      `AI Fact-Check Judge skipped (${err instanceof Error ? err.message : String(err)}); using reverse-search verification rules.`,
    );
  }

  const published: Story[] = [];
  const rejected: Story[] = [];

  for (const story of candidateStories) {
    const v = verdictMap.get(story.id) || {
      status: 'developing' as VerificationStatus,
      confidence: 60,
      summary: 'Verification unavailable.',
      sources: [],
      query: '',
    };

    const isRejectedStatus = v.status === 'recycled' || v.status === 'fake_or_unverified';
    const shouldBlock = settings.strictFactCheck && isRejectedStatus;

    const enriched: Story = {
      ...story,
      verificationStatus: v.status,
      verificationConfidence: v.confidence,
      verificationSummary: v.summary,
      verificationQuery: v.query,
      verificationSources: v.sources,
      isPublished: !shouldBlock,
    };

    if (shouldBlock) {
      rejected.push(enriched);
    } else {
      published.push(enriched);
    }
  }

  // Re-assign clean sequential #1..#N reading ranks on surviving published stories
  const rankedPublished = published
    .sort((a, b) => a.readingRank - b.readingRank || b.importanceScore - a.importanceScore)
    .map((s, idx) => ({ ...s, readingRank: idx + 1 }));

  const summary = {
    checked: candidateStories.length,
    verified: rankedPublished.filter((s) => s.verificationStatus === 'verified').length,
    corroborated: rankedPublished.filter((s) => s.verificationStatus === 'corroborated').length,
    developing: rankedPublished.filter((s) => s.verificationStatus === 'developing').length,
    recycledBlocked: rejected.filter((s) => s.verificationStatus === 'recycled').length,
    fakeOrUnverifiedBlocked: rejected.filter((s) => s.verificationStatus === 'fake_or_unverified')
      .length,
  };

  log(
    `Fact-Check Gate complete: ${rankedPublished.length} passed (${summary.verified} verified, ${summary.corroborated} corroborated, ${summary.developing} developing) | ${rejected.length} BLOCKED (${summary.recycledBlocked} recycled slop, ${summary.fakeOrUnverifiedBlocked} fake/unverified).`,
  );

  return { published: rankedPublished, rejected, summary };
}
