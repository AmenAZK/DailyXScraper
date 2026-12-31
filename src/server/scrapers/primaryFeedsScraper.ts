import crypto from 'node:crypto';
import { BotSettings, RawTweet } from '../../shared/types.js';
import { decodeHtmlEntities } from '../pipeline/cleaner.js';
import { LogFn } from './playwrightScraper.js';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface PrimaryFeedDef {
  id: string;
  label: string;
  handle: string;
  url: string;
  scope: 'national' | 'international';
  kind: 'rss' | 'federal_register_json' | 'hn_algolia_json';
  country?: string;
  authority: 'official' | 'wire';
  maxItems: number;
  maxAgeHours: number;
}

/**
 * Verified $0 official legislative, central-bank, macro-statistics, and tier-1 wire feeds.
 * Gives high quantity + ground-truth primary facts in ~3 seconds with zero API cost.
 */
const PRIMARY_FEEDS: PrimaryFeedDef[] = [
  // ---------- NATIONAL (FRANCE & EU) ----------
  {
    id: 'fr-vie-publique-lois',
    label: 'Vie-Publique (Lois & Décrets)',
    handle: 'viepubliquefr',
    url: 'https://www.vie-publique.fr/lois-feeds.xml',
    scope: 'national',
    kind: 'rss',
    country: 'FR',
    authority: 'official',
    maxItems: 14,
    maxAgeHours: 96,
  },
  {
    id: 'fr-vie-publique-actu',
    label: 'Vie-Publique (Politiques Publiques)',
    handle: 'viepubliquefr',
    url: 'https://www.vie-publique.fr/actualites-feeds.xml',
    scope: 'national',
    kind: 'rss',
    country: 'FR',
    authority: 'official',
    maxItems: 10,
    maxAgeHours: 72,
  },
  {
    id: 'fr-senat',
    label: 'Sénat (Textes & Lois)',
    handle: 'Senat',
    url: 'https://www.senat.fr/rss/textes.xml',
    scope: 'national',
    kind: 'rss',
    country: 'FR',
    authority: 'official',
    maxItems: 12,
    maxAgeHours: 96,
  },
  {
    id: 'fr-insee',
    label: 'INSEE (Macro & Statistiques)',
    handle: 'INSEE_fr',
    url: 'https://www.insee.fr/fr/flux/10',
    scope: 'national',
    kind: 'rss',
    country: 'FR',
    authority: 'official',
    maxItems: 10,
    maxAgeHours: 96,
  },
  {
    id: 'fr-cnil',
    label: 'CNIL (Régulation Numérique & IA)',
    handle: 'CNIL',
    url: 'https://www.cnil.fr/fr/rss.xml',
    scope: 'national',
    kind: 'rss',
    country: 'FR',
    authority: 'official',
    maxItems: 8,
    maxAgeHours: 120,
  },
  {
    id: 'eu-eurlex',
    label: 'EUR-Lex (Journal Officiel UE)',
    handle: 'EURLex',
    url: 'https://eur-lex.europa.eu/EN/display-feed.rss?rssId=161',
    scope: 'national',
    kind: 'rss',
    country: 'FR',
    authority: 'official',
    maxItems: 12,
    maxAgeHours: 72,
  },
  {
    id: 'eu-ecb',
    label: 'European Central Bank (ECB)',
    handle: 'ecb',
    url: 'https://www.ecb.europa.eu/rss/press.html',
    scope: 'national',
    kind: 'rss',
    country: 'FR',
    authority: 'official',
    maxItems: 8,
    maxAgeHours: 96,
  },
  {
    id: 'fr-lemonde-eco',
    label: 'Le Monde Économie',
    handle: 'lemonde_eco',
    url: 'https://www.lemonde.fr/economie/rss_full.xml',
    scope: 'national',
    kind: 'rss',
    country: 'FR',
    authority: 'wire',
    maxItems: 14,
    maxAgeHours: 36,
  },
  {
    id: 'fr-lemonde-pol',
    label: 'Le Monde Politique',
    handle: 'lemonde_pol',
    url: 'https://www.lemonde.fr/politique/rss_full.xml',
    scope: 'national',
    kind: 'rss',
    country: 'FR',
    authority: 'wire',
    maxItems: 12,
    maxAgeHours: 36,
  },
  {
    id: 'fr-france24-fr',
    label: 'France 24 — France',
    handle: 'FRANCE24',
    url: 'https://www.france24.com/fr/france/rss',
    scope: 'national',
    kind: 'rss',
    country: 'FR',
    authority: 'wire',
    maxItems: 12,
    maxAgeHours: 36,
  },
  {
    id: 'fr-france24-eco',
    label: 'France 24 — Éco & Tech',
    handle: 'FRANCE24',
    url: 'https://www.france24.com/fr/%C3%A9co-tech/rss',
    scope: 'national',
    kind: 'rss',
    country: 'FR',
    authority: 'wire',
    maxItems: 12,
    maxAgeHours: 36,
  },

  // ---------- INTERNATIONAL (LAWS, CENTRAL BANKS, MARKETS, GEOPOLITICS) ----------
  {
    id: 'us-federal-register',
    label: 'US Federal Register (Rules & Orders)',
    handle: 'FedRegister',
    url: 'https://www.federalregister.gov/api/v1/documents.json?per_page=15&order=newest',
    scope: 'international',
    kind: 'federal_register_json',
    authority: 'official',
    maxItems: 12,
    maxAgeHours: 96,
  },
  {
    id: 'us-fed-press',
    label: 'Federal Reserve Press Releases',
    handle: 'federalreserve',
    url: 'https://www.federalreserve.gov/feeds/press_all.xml',
    scope: 'international',
    kind: 'rss',
    authority: 'official',
    maxItems: 8,
    maxAgeHours: 96,
  },
  {
    id: 'intl-cnbc-markets',
    label: 'CNBC Markets & Macro',
    handle: 'CNBC',
    url: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=10000664',
    scope: 'international',
    kind: 'rss',
    authority: 'wire',
    maxItems: 16,
    maxAgeHours: 36,
  },
  {
    id: 'intl-cnbc-world',
    label: 'CNBC World Economy & Policy',
    handle: 'CNBCWorld',
    url: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100727362',
    scope: 'international',
    kind: 'rss',
    authority: 'wire',
    maxItems: 14,
    maxAgeHours: 36,
  },
  {
    id: 'intl-bbc-business',
    label: 'BBC Business & Economy',
    handle: 'BBCBusiness',
    url: 'https://feeds.bbci.co.uk/news/business/rss.xml',
    scope: 'international',
    kind: 'rss',
    authority: 'wire',
    maxItems: 14,
    maxAgeHours: 36,
  },
  {
    id: 'intl-bbc-world',
    label: 'BBC World & Geopolitics',
    handle: 'BBCWorld',
    url: 'https://feeds.bbci.co.uk/news/world/rss.xml',
    scope: 'international',
    kind: 'rss',
    authority: 'wire',
    maxItems: 14,
    maxAgeHours: 36,
  },

  // ---------- ALWAYS-ON $0 GOOGLE NEWS FR & EN RADARS + HACKER NEWS ----------
  {
    id: 'gnews-fr-laws',
    label: 'France Radar — Lois, Décrets & Budget',
    handle: 'FranceLoisRadar',
    url:
      'https://news.google.com/rss/search?q=' +
      encodeURIComponent(
        '("Journal officiel" OR décret OR "entre en vigueur" OR loi OR budget OR impôt OR Sénat OR Assemblée) when:2d',
      ) +
      '&hl=fr&gl=FR&ceid=FR:fr',
    scope: 'national',
    kind: 'rss',
    country: 'FR',
    authority: 'wire',
    maxItems: 16,
    maxAgeHours: 48,
  },
  {
    id: 'gnews-fr-eco',
    label: 'France Radar — Économie, CAC 40, OAT & Taxes',
    handle: 'FranceEcoRadar',
    url:
      'https://news.google.com/rss/search?q=' +
      encodeURIComponent(
        '("CAC 40" OR INSEE OR inflation OR BCE OR OAT OR Bercy OR taxe OR immobilier OR SMIC) when:2d',
      ) +
      '&hl=fr&gl=FR&ceid=FR:fr',
    scope: 'national',
    kind: 'rss',
    country: 'FR',
    authority: 'wire',
    maxItems: 14,
    maxAgeHours: 48,
  },
  {
    id: 'gnews-en-laws',
    label: 'Global Radar — Quiet Laws, Orders & Regulations',
    handle: 'GlobalLawRadar',
    url:
      'https://news.google.com/rss/search?q=' +
      encodeURIComponent(
        '("takes effect" OR "signed into law" OR "executive order" OR "new law" OR regulation OR sanctions) when:1d',
      ) +
      '&hl=en-US&gl=US&ceid=US:en',
    scope: 'international',
    kind: 'rss',
    authority: 'wire',
    maxItems: 16,
    maxAgeHours: 36,
  },
  {
    id: 'gnews-en-markets',
    label: 'Global Radar — Yields, Central Banks, Oil & Tariffs',
    handle: 'GlobalMacroRadar',
    url:
      'https://news.google.com/rss/search?q=' +
      encodeURIComponent(
        '("Treasury yield" OR "Federal Reserve" OR "central bank" OR "oil prices" OR tariffs OR Nasdaq OR selloff) when:1d',
      ) +
      '&hl=en-US&gl=US&ceid=US:en',
    scope: 'international',
    kind: 'rss',
    authority: 'wire',
    maxItems: 16,
    maxAgeHours: 36,
  },
  {
    id: 'gnews-en-geo',
    label: 'Global Radar — Geopolitics, Military & Conflicts',
    handle: 'GlobalGeoRadar',
    url:
      'https://news.google.com/rss/search?q=' +
      encodeURIComponent(
        '(sanctions OR airstrike OR military OR ceasefire OR NATO OR Iran OR Ukraine OR China OR treaty) when:1d',
      ) +
      '&hl=en-US&gl=US&ceid=US:en',
    scope: 'international',
    kind: 'rss',
    authority: 'wire',
    maxItems: 14,
    maxAgeHours: 36,
  },
  {
    id: 'gnews-en-ai',
    label: 'Global Radar — AI Industry, Security & Export Controls',
    handle: 'GlobalAIRadar',
    url:
      'https://news.google.com/rss/search?q=' +
      encodeURIComponent(
        '(OpenAI OR Anthropic OR DeepSeek OR Gemini OR NVIDIA OR "AI regulation" OR "export controls") when:1d',
      ) +
      '&hl=en-US&gl=US&ceid=US:en',
    scope: 'international',
    kind: 'rss',
    authority: 'wire',
    maxItems: 14,
    maxAgeHours: 36,
  },
  {
    id: 'hn-top-tech',
    label: 'Hacker News (Tech, AI & Security Velocity)',
    handle: 'HackerNews',
    url: 'https://hn.algolia.com/api/v1/search_by_date?tags=story&numericFilters=points>80&hitsPerPage=18',
    scope: 'international',
    kind: 'hn_algolia_json',
    authority: 'wire',
    maxItems: 12,
    maxAgeHours: 36,
  },
];

function stripHtml(raw: string): string {
  return decodeHtmlEntities(raw || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stableFeedItemId(feedId: string, linkOrTitle: string): string {
  const hash = crypto
    .createHash('sha1')
    .update(`${feedId}:${linkOrTitle.trim().toLowerCase()}`)
    .digest('hex')
    .slice(0, 14);
  return `pf_${feedId.replace(/[^a-z0-9]/gi, '').slice(0, 10)}_${hash}`;
}

function extractTag(block: string, tagName: string): string {
  const re = new RegExp(
    `<${tagName}[^>]*>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?<\\/${tagName}>`,
    'i',
  );
  return (block.match(re) || [])[1] || '';
}

function parseRssOrAtom(xml: string, feed: PrimaryFeedDef, nowMs: number): RawTweet[] {
  const out: RawTweet[] = [];
  const blocks: string[] = [];

  for (const m of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    blocks.push(m[1]);
  }
  if (blocks.length === 0) {
    for (const m of xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)) {
      blocks.push(m[1]);
    }
  }

  const maxAgeMs = feed.maxAgeHours * 3600 * 1000;
  const scrapedAt = new Date(nowMs).toISOString();

  for (const block of blocks) {
    if (out.length >= feed.maxItems) break;

    const title = stripHtml(extractTag(block, 'title'));
    if (!title || title.length < 14) continue;

    let link = stripHtml(extractTag(block, 'link'));
    if (!link) {
      const hrefMatch = block.match(/<link[^>]+href=["']([^"']+)["']/i);
      link = hrefMatch ? decodeHtmlEntities(hrefMatch[1]).trim() : feed.url;
    }

    const descRaw =
      extractTag(block, 'description') ||
      extractTag(block, 'summary') ||
      extractTag(block, 'content:encoded') ||
      extractTag(block, 'content');
    const desc = stripHtml(descRaw).slice(0, 420);

    const dateRaw =
      extractTag(block, 'pubDate') ||
      extractTag(block, 'dc:date') ||
      extractTag(block, 'updated') ||
      extractTag(block, 'published');

    let postedAt = scrapedAt;
    if (dateRaw.trim()) {
      const parsed = new Date(dateRaw.trim());
      if (!Number.isNaN(parsed.getTime())) {
        if (nowMs - parsed.getTime() > maxAgeMs) continue;
        postedAt = parsed.toISOString();
      }
    }

    const bodyText =
      desc && !desc.toLowerCase().startsWith(title.toLowerCase().slice(0, 35))
        ? `[${feed.label}] ${title} — ${desc}`
        : `[${feed.label}] ${title}`;

    const channelPrefix =
      feed.scope === 'national' ? `national:${(feed.country || 'FR').toLowerCase()}` : 'intl';

    out.push({
      id: stableFeedItemId(feed.id, link || title),
      authorHandle: feed.handle,
      authorName: feed.label,
      authorVerified: true,
      authorFollowers: feed.authority === 'official' ? 500_000 : 250_000,
      text: bodyText.slice(0, 700),
      url: link || feed.url,
      postedAt,
      scrapedAt,
      // Give official/wire items synthetic engagement baseline so they aren't buried by 0-like metrics
      likes: feed.authority === 'official' ? 650 : 380,
      reposts: feed.authority === 'official' ? 180 : 95,
      replies: 20,
      quotes: 25,
      bookmarks: 110,
      views: 45_000,
      mediaUrls: [],
      externalUrls: link && /^https?:\/\//i.test(link) ? [link] : [],
      isReply: false,
      isRepost: false,
      source: 'primary_feed',
      sourceChannel: `${channelPrefix}:${feed.id}`,
      preScore: 0,
    });
  }

  return out;
}

interface FederalRegisterDoc {
  document_number?: string;
  title?: string;
  type?: string;
  abstract?: string;
  html_url?: string;
  publication_date?: string;
  effective_on?: string | null;
  agencies?: Array<{ name?: string }>;
}

function parseFederalRegisterJson(rawText: string, feed: PrimaryFeedDef, nowMs: number): RawTweet[] {
  let parsed: { results?: FederalRegisterDoc[] };
  try {
    parsed = JSON.parse(rawText) as { results?: FederalRegisterDoc[] };
  } catch {
    return [];
  }
  const results = Array.isArray(parsed.results) ? parsed.results : [];
  const out: RawTweet[] = [];
  const maxAgeMs = feed.maxAgeHours * 3600 * 1000;
  const scrapedAt = new Date(nowMs).toISOString();

  for (const doc of results) {
    if (out.length >= feed.maxItems) break;
    const title = String(doc.title || '').trim();
    if (!title) continue;

    // Focus on substantive rules, presidential documents, and proposed rules (skip trivial routine notices)
    const docType = String(doc.type || '');
    if (
      !/rule|presidential|order/i.test(docType) &&
      !/tariff|sanction|tax|bank|ai|export|energy|crypto|immigration|security|trade/i.test(
        `${title} ${doc.abstract || ''}`,
      )
    ) {
      continue;
    }

    let postedAt = scrapedAt;
    if (doc.publication_date) {
      const d = new Date(`${doc.publication_date}T12:00:00Z`);
      if (!Number.isNaN(d.getTime())) {
        if (nowMs - d.getTime() > maxAgeMs) continue;
        postedAt = d.toISOString();
      }
    }

    const agency = doc.agencies?.[0]?.name || 'US Federal Agency';
    const eff = doc.effective_on ? ` (Effective: ${doc.effective_on})` : '';
    const summary = String(doc.abstract || '').replace(/\s+/g, ' ').trim().slice(0, 340);
    const link = doc.html_url || feed.url;

    out.push({
      id: stableFeedItemId(feed.id, doc.document_number || link || title),
      authorHandle: feed.handle,
      authorName: `${agency} (Federal Register)`,
      authorVerified: true,
      authorFollowers: 500_000,
      text: `[Federal Register • ${docType}${eff}] ${title}${summary ? ` — ${summary}` : ''}`.slice(0, 700),
      url: link,
      postedAt,
      scrapedAt,
      likes: 700,
      reposts: 200,
      replies: 20,
      quotes: 30,
      bookmarks: 140,
      views: 50_000,
      mediaUrls: [],
      externalUrls: [link],
      isReply: false,
      isRepost: false,
      source: 'primary_feed',
      sourceChannel: `intl:${feed.id}`,
      preScore: 0,
    });
  }

  return out;
}

interface HnHit {
  objectID?: string;
  title?: string;
  url?: string | null;
  points?: number;
  num_comments?: number;
  created_at?: string;
  author?: string;
}

function parseHnAlgoliaJson(rawText: string, feed: PrimaryFeedDef, nowMs: number): RawTweet[] {
  let parsed: { hits?: HnHit[] };
  try {
    parsed = JSON.parse(rawText) as { hits?: HnHit[] };
  } catch {
    return [];
  }
  const hits = Array.isArray(parsed.hits) ? parsed.hits : [];
  const out: RawTweet[] = [];
  const maxAgeMs = feed.maxAgeHours * 3600 * 1000;
  const scrapedAt = new Date(nowMs).toISOString();

  for (const hit of hits) {
    if (out.length >= feed.maxItems) break;
    const title = String(hit.title || '').trim();
    if (!title || title.length < 12) continue;

    let postedAt = scrapedAt;
    if (hit.created_at) {
      const d = new Date(hit.created_at);
      if (!Number.isNaN(d.getTime())) {
        if (nowMs - d.getTime() > maxAgeMs) continue;
        postedAt = d.toISOString();
      }
    }

    const link =
      hit.url && /^https?:\/\//i.test(hit.url)
        ? hit.url
        : `https://news.ycombinator.com/item?id=${hit.objectID || ''}`;
    const pts = Number(hit.points || 100);
    const comments = Number(hit.num_comments || 20);

    out.push({
      id: stableFeedItemId(feed.id, hit.objectID || link || title),
      authorHandle: feed.handle,
      authorName: `Hacker News (${pts} pts, ${comments} comments)`,
      authorVerified: true,
      authorFollowers: 300_000,
      text: `[Hacker News • ${pts} pts] ${title}`,
      url: link,
      postedAt,
      scrapedAt,
      likes: Math.max(250, pts * 2),
      reposts: Math.round(comments * 0.8),
      replies: comments,
      quotes: 10,
      bookmarks: Math.round(pts * 0.5),
      views: pts * 150,
      mediaUrls: [],
      externalUrls: [link],
      isReply: false,
      isRepost: false,
      source: 'primary_feed',
      sourceChannel: `intl:${feed.id}`,
      preScore: 0,
    });
  }

  return out;
}

async function fetchOneFeed(feed: PrimaryFeedDef, nowMs: number): Promise<RawTweet[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7500);
  try {
    const res = await fetch(feed.url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/rss+xml, application/xml, application/json, text/xml, */*' },
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const text = await res.text();
    if (feed.kind === 'federal_register_json') {
      return parseFederalRegisterJson(text, feed, nowMs);
    }
    if (feed.kind === 'hn_algolia_json') {
      return parseHnAlgoliaJson(text, feed, nowMs);
    }
    return parseRssOrAtom(text, feed, nowMs);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches all verified $0 official & tier-1 National (France/EU) + International primary feeds
 * in parallel (~3-4 seconds total, $0 cost).
 */
export async function scrapePrimaryFeeds(
  settings: BotSettings,
  log: LogFn,
): Promise<{ items: RawTweet[]; nationalCount: number; internationalCount: number }> {
  if (settings.enablePrimaryFeeds === false) {
    return { items: [], nationalCount: 0, internationalCount: 0 };
  }

  const includeFrance =
    (settings.homeCountry || 'FR').toUpperCase() === 'FR' &&
    settings.beatPresets?.franceNational !== false;

  const activeFeeds = PRIMARY_FEEDS.filter(
    (f) => f.scope === 'international' || (f.scope === 'national' && includeFrance),
  );

  const nowMs = Date.now();
  const results = await Promise.all(activeFeeds.map((f) => fetchOneFeed(f, nowMs)));

  const deduped = new Map<string, RawTweet>();
  let nationalCount = 0;
  let internationalCount = 0;

  for (let i = 0; i < activeFeeds.length; i++) {
    const feed = activeFeeds[i];
    const items = results[i];
    for (const item of items) {
      if (!deduped.has(item.id)) {
        deduped.set(item.id, item);
        if (feed.scope === 'national') nationalCount += 1;
        else internationalCount += 1;
      }
    }
  }

  const all = Array.from(deduped.values());
  log(
    `Primary Feeds ($0, ${activeFeeds.length} official/wire feeds) returned ${all.length} fresh items (${nationalCount} France/EU National, ${internationalCount} International).`,
  );
  return { items: all, nationalCount, internationalCount };
}
