import { BotSettings, RawTweet } from '../../shared/types.js';

const POLICY_LAW_KEYWORDS = [
  'new law',
  'signed into law',
  'takes effect',
  'taking effect',
  'effective jan',
  'effective january',
  'quietly passed',
  'legislation',
  'passed bill',
  'senate passed',
  'house passed',
  'parliament',
  'executive order',
  'presidential decree',
  'decree',
  'regulation',
  'regulatory',
  'crackdown',
  'tax hike',
  'tax cut',
  'new tax',
  'capital gains',
  'wealth tax',
  'digital id',
  'surveillance',
  'cbdc',
  'capital controls',
  'antitrust',
  'supreme court',
  'court ruled',
  'court ruling',
  'ban takes effect',
  'banned',
  'export controls',
  'privacy law',
  'ai act',
  'crypto regulation',
  'statutory',
  'enforcement',
  'directive',
  'amendment',
  'referendum',
  'subsidy',
  'deregulation',
  'price cap',
  'minimum wage',
  'immigration law',
  'labor law',
  'energy bill',
  'budget bill',
  'spending bill',
  'defense bill',
  'journal officiel',
  'décret',
  'decret',
  'entre en vigueur',
  'entrée en vigueur',
  'loi de finances',
  'plf',
  'plfss',
  '49.3',
  'assemblée nationale',
  'sénat',
  'conseil constitutionnel',
  'impôt',
  'impots',
  'fiscalité',
  'taxe',
  'smic',
  'retraite',
  'cnil',
  'amf',
  'bercy',
  'directive européenne',
  'règlement européen',
];

const MARKET_MACRO_KEYWORDS = [
  'yield',
  'yields',
  'treasury',
  'treasuries',
  'bond',
  'bonds',
  'fed ',
  'federal reserve',
  'fomc',
  'ecb',
  'boj',
  'pboc',
  'central bank',
  'interest rate',
  'rate cut',
  'rate hike',
  'inflation',
  'cpi',
  'pce',
  'gdp',
  'recession',
  'tariff',
  'tariffs',
  'trade war',
  'selloff',
  'sell-off',
  'market crash',
  'plunge',
  'surges',
  'nasdaq',
  's&p 500',
  's&p500',
  'dow jones',
  'oil price',
  'crude oil',
  'brent',
  'wti',
  'opec',
  'gold',
  'silver',
  'bitcoin',
  'liquidity',
  'debt ceiling',
  'sovereign debt',
  'default',
  'devaluation',
  'currency',
  'forex',
  'dollar',
  'yen',
  'yuan',
  'euro',
  'ipo',
  'acquisition',
  'merger',
  'bankruptcy',
  'insolvent',
  'hedge fund',
  'wall street',
  'basis points',
  '10y',
  '10-year',
  'cac 40',
  'cac40',
  'oat',
  'bce',
  'insee',
  'pouvoir d\'achat',
  'dette publique',
  'déficit',
  'taux directeur',
  'taux d\'intérêt',
  'banque centrale',
  'bourse de paris',
];

const GEOPOLITICS_KEYWORDS = [
  'sanctions',
  'airstrike',
  'strikes',
  'missile',
  'military',
  'ceasefire',
  'invasion',
  'nato',
  'brics',
  'coup',
  'martial law',
  'state of emergency',
  'protest',
  'protests',
  'election',
  'elections',
  'prime minister',
  'chancellor',
  'foreign minister',
  'diplomatic',
  'embargo',
  'pipeline',
  'strait of hormuz',
  'red sea',
  'south china sea',
  'taiwan',
  'ukraine',
  'russia',
  'iran',
  'israel',
  'china',
  'european union',
  'g7',
  'g20',
  'imf',
  'world bank',
  'pentagon',
  'kremlin',
  'beijing',
  'brussels',
  'geopolit',
  'sovereign',
  'border',
  'treaty',
  'coalition',
];

const AI_PRIORITY_KEYWORDS = [
  'ai',
  'llm',
  'gpt',
  'openai',
  'anthropic',
  'claude',
  'gemini',
  'deepmind',
  'deepseek',
  'llama',
  'qwen',
  'mistral',
  'xai',
  'grok',
  'nvidia',
  'cuda',
  'tpu',
  'gpu',
  'agent',
  'agentic',
  'open weights',
  'open-weight',
  'open source',
  'benchmark',
  'reasoning',
  'inference',
  'rlhf',
  'transformer',
  'multimodal',
  'robotics',
  'alignment',
  'arxiv',
  'agi',
  'mcp',
  'datacent',
  'data center',
];

const SPAM_AND_BAIT_PATTERNS = [
  // Ultra-low-value reactions
  /^(gm|gn|good morning|good night|lol|lmao|lmfao|this|facts|real|agree|agreed|true|same|fr|wow|nice|huge|wild|insane|cooking|based|w|l|rip|bro|literally me)[\s!?.🙏🔥💯👀🚀🎉🥂]*$/i,
  // Engagement farming & lead magnets
  /\b(giveaway|airdrop|drop your wallet|retweet to win|like \+ rt|follow \+ rt|follow me and reply)\b/i,
  /\b(comment\s+["'“”]?[a-z0-9 ]{1,16}["'“”]?\s+(and|to)\s+(i'?ll|get|receive))\b/i,
  /\b(reply\s+["'“”]?[a-z0-9 ]{1,16}["'“”]?\s+(and|to)\s+i'?ll\s+dm)\b/i,
  /\b(dm me\s+["'“”]?|free prompt pack|free notion template|bookmark this before it'?s gone)\b/i,
  /\b(\d+\s+(insane\s+)?ai tools\s+(that will|you need|to replace|nobody talks about))\b/i,
  /\b(stop using chatgpt|you'?re using chatgpt wrong|99% of people don'?t know)\b/i,
  /\b(join my newsletter|subscribe to my telegram|referral code|use code\s+[A-Z0-9]{4,})\b/i,
];

/**
 * Holiday / New Year distraction fluff, celebration ceremonies, personal recaps, and celebrity
 * gossip that flood feeds during holiday news-dump windows.
 * Only applied when a post lacks substantive policy/law/market/geopolitics signals!
 */
const DISTRACTION_AND_HOLIDAY_PATTERNS = [
  /\b(happy new year|happy 202[678]|new year'?s eve party|new year'?s eve countdown|nye party|nye countdown)\b/i,
  /\b(rings? in (?:the )?new year|ringing in (?:the )?new year|bell-ringing|drum ceremony|ball drop|times square ball|fireworks? (?:light up|display|show|over|celebration))\b/i,
  /\b(new year'?s? resolutions?|cheers to 202[678]|here'?s to 202[678]|wishing (?:you|everyone|all) a (?:happy|wonderful|blessed|prosperous) new year)\b/i,
  /\b(my new year gift|new year gift for you|end[- ]of[- ]year gift|holiday giveaway)\b/i,
  /\b(2026 wrapped|my 2026 recap|our 2026 recap|what a year 2026 has been|thank you for an amazing 2026|see you in 2027|goodbye 2026|hello 2027|entering 2027 like)\b/i,
  /\b(merry christmas|happy holidays to all|festive greetings|santa tracker)\b/i,
  /\b(bonne année|meilleurs v[oœ]ux|bon réveillon|feux? d'?artifice|v[oœ]ux 202[678]|réveillon du nouvel an)\b/i,
  /\b(red carpet|met gala|celebrity stylist|invoiced zendaya|wardrobe malfunction|horoscope|zodiac sign)\b/i,
];

const PRIMARY_SOURCE_DOMAINS =
  /vie-publique\.fr|legifrance\.gouv\.fr|senat\.fr|assemblee-nationale\.fr|insee\.fr|cnil\.fr|amf-france\.org|banque-france\.fr|economie\.gouv\.fr|eur-lex\.europa\.eu|lemonde\.fr|lesechos\.fr|france24\.com|reuters\.com|bloomberg\.com|ft\.com|wsj\.com|economist\.com|apnews\.com|politico\.com|politico\.eu|axios\.com|cnbc\.com|barrons\.com|congress\.gov|federalregister\.gov|whitehouse\.gov|europa\.eu|ecb\.europa\.eu|federalreserve\.gov|sec\.gov|treasury\.gov|imf\.org|bis\.org|bbc\.co\.uk|bbc\.com|arxiv\.org|github\.com|huggingface\.co|openai\.com|anthropic\.com|deepmind\.google|ai\.meta\.com|blog\.google|nvidia\.com|x\.ai|mistral\.ai|deepseek\.com|techcrunch\.com|theinformation\.com/i;

export function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

/**
 * Clean raw scraped X text so journalists & readers never see HTML entities,
 * tracking t.co links, trailing hashtag spam walls, or invisible unicode junk.
 */
export function cleanTweetText(raw: string): string {
  let text = decodeHtmlEntities(raw || '');

  // Remove invisible zero-width / bidi characters
  text = text.replace(/[\u200B-\u200F\uFEFF]/g, '');

  // Strip classic RT wrapper prefix when present
  text = text.replace(/^RT\s+@[A-Za-z0-9_]+:\s*/i, '');

  // Strip t.co tracking URLs (real expanded URLs are preserved in externalUrls)
  text = text.replace(/https?:\/\/t\.co\/[A-Za-z0-9]+/gi, '');

  // Strip trailing hashtag spam walls (3 or more consecutive hashtags at the very end)
  text = text.replace(/(?:\s+#[A-Za-z0-9_]+){3,}\s*$/g, '');

  // Collapse excessive blank lines and stray spaces
  text = text
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();

  return text;
}

function normalizeForDedupe(text: string): string {
  return text
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, '')
    .replace(/@[a-z0-9_]+/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenSet(normalized: string): Set<string> {
  return new Set(normalized.split(' ').filter((w) => w.length >= 4));
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function canonicalExternalUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    // Drop tracking query params
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (/^(utm_|ref|source|s|t|fbclid|gclid)/i.test(key)) {
        parsed.searchParams.delete(key);
      }
    }
    return `${parsed.hostname.replace(/^www\./, '')}${parsed.pathname.replace(/\/+$/, '')}${parsed.search}`.toLowerCase();
  } catch {
    return url.trim().toLowerCase();
  }
}

function countKeywordHits(textLower: string, keywords: string[]): number {
  let hits = 0;
  for (const kw of keywords) {
    if (textLower.includes(kw)) hits += 1;
  }
  return hits;
}

export interface CleaningReport {
  selected: RawTweet[];
  filtered: RawTweet[];
  stats: {
    inputCount: number;
    spamDropped: number;
    distractionDropped: number;
    shortOrReplyDropped: number;
    duplicatesCollapsed: number;
    selectedCount: number;
  };
}

/**
 * Full cleaning, holiday/distraction noise removal, near-duplicate collapsing,
 * and multi-signal ranking pipeline focused on laws, macro/markets, geopolitics, and AI.
 */
export function cleanAndRankTweets(
  rawTweets: RawTweet[],
  settings: BotSettings,
): CleaningReport {
  const focusTokens = settings.editorialFocus
    .toLowerCase()
    .split(/[,\s/—-]+/)
    .filter((w) => w.length > 3);

  const filterDistraction = settings.filterDistractionNoise !== false;
  const filtered: RawTweet[] = [];
  const candidates: Array<{
    tweet: RawTweet;
    normText: string;
    tokens: Set<string>;
    canonicalLinks: string[];
    baseScore: number;
    policyHits: number;
    marketHits: number;
    geoHits: number;
    aiHits: number;
    echoCount: number;
  }> = [];

  let spamDropped = 0;
  let distractionDropped = 0;
  let shortOrReplyDropped = 0;
  let duplicatesCollapsed = 0;

  // Step 1: Sanitize text & drop junk / spam / holiday distraction / low-substance noise
  for (const orig of rawTweets) {
    const cleanedText = cleanTweetText(orig.text);
    const cleanedQuote = orig.quotedText ? cleanTweetText(orig.quotedText) : undefined;
    const tweet: RawTweet = {
      ...orig,
      text: cleanedText,
      quotedText: cleanedQuote,
    };

    const combinedLower = `${cleanedText} ${cleanedQuote || ''}`.toLowerCase();
    const policyHits = countKeywordHits(combinedLower, POLICY_LAW_KEYWORDS);
    const marketHits = countKeywordHits(combinedLower, MARKET_MACRO_KEYWORDS);
    const geoHits = countKeywordHits(combinedLower, GEOPOLITICS_KEYWORDS);
    const aiHits = countKeywordHits(combinedLower, AI_PRIORITY_KEYWORDS);
    const hasSubstantiveEventSignal = policyHits >= 1 || marketHits >= 2 || geoHits >= 2;

    // Drop spam / engagement farming / thread-bro bait
    if (SPAM_AND_BAIT_PATTERNS.some((re) => re.test(cleanedText))) {
      spamDropped += 1;
      filtered.push({
        ...tweet,
        preScore: 2,
        filterNote: 'Cleaned out: spam / engagement bait',
      });
      continue;
    }

    // Drop holiday / New Year fluff & celebrity distraction UNLESS it carries substantive policy/market/geo news
    if (
      filterDistraction &&
      !hasSubstantiveEventSignal &&
      DISTRACTION_AND_HOLIDAY_PATTERNS.some((re) => re.test(combinedLower))
    ) {
      distractionDropped += 1;
      filtered.push({
        ...tweet,
        preScore: 3,
        filterNote: 'Cleaned out: holiday / distraction noise',
      });
      continue;
    }

    // Drop truncated RT shells that add no original text
    if (tweet.isRepost && cleanedText.endsWith('…') && cleanedText.length < 135) {
      shortOrReplyDropped += 1;
      filtered.push({
        ...tweet,
        preScore: 4,
        filterNote: 'Cleaned out: truncated repost shell',
      });
      continue;
    }

    // Drop ultra-short / low-context posts unless backed by link or quote
    const textWithoutMentions = cleanedText.replace(/@[A-Za-z0-9_]+/g, '').trim();
    if (textWithoutMentions.length < 35 && tweet.externalUrls.length === 0 && !cleanedQuote) {
      shortOrReplyDropped += 1;
      filtered.push({
        ...tweet,
        preScore: 5,
        filterNote: 'Cleaned out: too short / no context',
      });
      continue;
    }

    // Drop casual low-engagement replies
    if (tweet.isReply && tweet.likes < 50 && tweet.reposts < 10 && textWithoutMentions.length < 140) {
      shortOrReplyDropped += 1;
      filtered.push({
        ...tweet,
        preScore: 8,
        filterNote: 'Cleaned out: casual reply',
      });
      continue;
    }

    // Step 2: Compute multi-factor ranking score (0-100)
    const engagementRaw =
      tweet.likes +
      tweet.reposts * 2.6 +
      tweet.bookmarks * 2.4 +
      tweet.quotes * 2.1 +
      tweet.replies * 0.7 +
      tweet.views * 0.002;
    const engagementScore = Math.min(34, Math.log10(Math.max(1, engagementRaw + 1)) * 8.6);

    const ageHours = Math.max(
      0,
      (Date.now() - new Date(tweet.postedAt).getTime()) / (3600 * 1000),
    );
    const recencyScore = Math.max(0, 15 - ageHours * 0.55);

    let focusHits = 0;
    for (const tok of focusTokens) {
      if (combinedLower.includes(tok)) focusHits += 1;
    }

    // Prioritize quiet laws/policy, macro/market shocks, and geopolitical events alongside AI
    const policyScore = Math.min(18, policyHits * 8);
    const marketScore = Math.min(16, marketHits * 6.5);
    const geoScore = Math.min(14, geoHits * 6);
    const aiScore = Math.min(12, aiHits * 4.5);
    const topicScore = Math.min(
      34,
      Math.max(policyScore, marketScore, geoScore, aiScore) +
        Math.min(10, (policyHits > 0 ? 4 : 0) + (marketHits > 0 ? 3 : 0) + (geoHits > 0 ? 3 : 0)) +
        Math.min(6, focusHits * 1.5),
    );

    // Extra boost for explicit "quietly passed / takes effect Jan 1 / breaking yield/tariff/law" shadow-dump signals
    const shadowDumpBonus =
      /\b(takes effect|taking effect|effective jan|signed into law|quietly passed|executive order|decree|tariff deadline|yield surges?|rate (?:cut|hike)|martial law|state of emergency|journal officiel|entre en vigueur|décret|loi de finances|49\.3)\b/i.test(
        combinedLower,
      )
        ? 8
        : 0;

    // Official primary government/central-bank/wire feed authority boost (RSS items don't have X likes)
    const primaryFeedBonus =
      tweet.source === 'primary_feed'
        ? /vie-publique|senat|insee|cnil|eurlex|ecb|federal-register|fed-press/i.test(
            tweet.sourceChannel,
          )
          ? 10
          : 5
        : 0;

    let substanceScore = 0;
    if (cleanedText.length >= 140) substanceScore += 4;
    if (cleanedText.length >= 280) substanceScore += 3;
    if (tweet.externalUrls.some((u) => PRIMARY_SOURCE_DOMAINS.test(u))) {
      substanceScore += 7;
    } else if (tweet.externalUrls.length > 0) {
      substanceScore += 3;
    }
    if (tweet.authorVerified) substanceScore += 2;
    if ((tweet.authorFollowers || 0) >= 50_000) substanceScore += 2;
    substanceScore = Math.min(15, substanceScore);

    const baseScore = Math.min(
      95,
      Math.round(
        engagementScore +
          recencyScore +
          topicScore +
          shadowDumpBonus +
          primaryFeedBonus +
          substanceScore,
      ),
    );

    const normText = normalizeForDedupe(cleanedText);
    candidates.push({
      tweet,
      normText,
      tokens: tokenSet(normText),
      canonicalLinks: tweet.externalUrls.map(canonicalExternalUrl),
      baseScore,
      policyHits,
      marketHits,
      geoHits,
      aiHits,
      echoCount: 1,
    });
  }

  // Sort highest-signal candidates first so when we collapse near-duplicates we keep the strongest primary post
  candidates.sort((a, b) => b.baseScore - a.baseScore);

  // Step 3: Collapse copy-paste duplicates & boost posts echoed across multiple accounts
  const kept: typeof candidates = [];
  for (const cand of candidates) {
    let duplicateOf: (typeof candidates)[number] | null = null;

    for (const existing of kept) {
      // Exact prefix match or high Jaccard lexical overlap (>= 0.76)
      if (
        cand.normText.length >= 45 &&
        existing.normText.length >= 45 &&
        (cand.normText === existing.normText ||
          jaccardSimilarity(cand.tokens, existing.tokens) >= 0.76)
      ) {
        duplicateOf = existing;
        break;
      }

      // Same primary-source article/paper/repo link with low added commentary
      if (
        cand.canonicalLinks.length > 0 &&
        existing.canonicalLinks.some((u) => cand.canonicalLinks.includes(u)) &&
        cand.tweet.text.length < 180
      ) {
        duplicateOf = existing;
        break;
      }
    }

    if (duplicateOf) {
      duplicatesCollapsed += 1;
      duplicateOf.echoCount += 1;
      filtered.push({
        ...cand.tweet,
        preScore: Math.max(10, cand.baseScore - 15),
        filterNote: `Collapsed duplicate of @${duplicateOf.tweet.authorHandle}`,
      });
    } else {
      kept.push(cand);
    }
  }

  // Step 4: Finalize score with cross-account echo boost (up to +12 pts)
  const selected: RawTweet[] = kept
    .map((item) => {
      const echoBoost = Math.min(12, (item.echoCount - 1) * 4);
      const finalScore = Math.min(100, item.baseScore + echoBoost);
      const echoSuffix =
        item.echoCount > 1 ? ` • echoed by ${item.echoCount} posts` : '';
      const label =
        item.policyHits >= 1
          ? `Law & Policy signal (${finalScore}/100${echoSuffix})`
          : item.marketHits >= 2
            ? `Macro & Market shock (${finalScore}/100${echoSuffix})`
            : item.geoHits >= 2
              ? `Geopolitics signal (${finalScore}/100${echoSuffix})`
              : item.aiHits >= 2
                ? `High-signal AI (${finalScore}/100${echoSuffix})`
                : finalScore >= 65
                  ? `Top signal (${finalScore}/100${echoSuffix})`
                  : `Feed signal (${finalScore}/100${echoSuffix})`;

      return {
        ...item.tweet,
        preScore: finalScore,
        filterNote: label,
      };
    })
    .sort((a, b) => b.preScore - a.preScore);

  // Keep top 90 cleanly ranked posts with guaranteed National (France/EU) + International balance
  const MAX_FOR_DESK = 90;
  if (selected.length > MAX_FOR_DESK) {
    const isNational = (t: RawTweet) => t.sourceChannel.startsWith('national:');
    const nationalPool = selected.filter(isNational);
    const intlPool = selected.filter((t) => !isNational(t));

    const keptNational = nationalPool.slice(0, 32);
    const keptIntl = intlPool.slice(0, MAX_FOR_DESK - keptNational.length);
    const keptIds = new Set([...keptNational, ...keptIntl].map((t) => t.id));

    // Fill any spare slots if one bucket had fewer items
    const balanced = [...keptNational, ...keptIntl];
    for (const item of selected) {
      if (balanced.length >= MAX_FOR_DESK) break;
      if (!keptIds.has(item.id)) {
        balanced.push(item);
        keptIds.add(item.id);
      }
    }
    balanced.sort((a, b) => b.preScore - a.preScore);

    const overflow = selected
      .filter((t) => !keptIds.has(t.id))
      .map((t) => ({
        ...t,
        filterNote: `Ranked below top ${MAX_FOR_DESK} cut (${t.preScore}/100)`,
      }));
    filtered.push(...overflow);
    selected.length = 0;
    selected.push(...balanced);
  }

  return {
    selected,
    filtered,
    stats: {
      inputCount: rawTweets.length,
      spamDropped,
      distractionDropped,
      shortOrReplyDropped,
      duplicatesCollapsed,
      selectedCount: selected.length,
    },
  };
}
