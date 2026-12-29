import { BotSettings, RawTweet } from '../../shared/types.js';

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
  'diffusion',
  'multimodal',
  'robotics',
  'embodied',
  'alignment',
  'interpretability',
  'arxiv',
  'agi',
  'mcp',
  'cursor',
  'copilot',
  'coding model',
  'fine-tune',
  'quantization',
  'datacent',
  'data center',
];

const SPAM_AND_BAIT_PATTERNS = [
  // Ultra-low-value reactions
  /^(gm|gn|good morning|good night|lol|lmao|lmfao|this|facts|real|agree|agreed|true|same|fr|wow|nice|huge|wild|insane|cooking|based|w|l|rip|bro|literally me)[\s!?.🙏🔥💯👀🚀]*$/i,
  // Engagement farming & lead magnets
  /\b(giveaway|airdrop|drop your wallet|retweet to win|like \+ rt|follow \+ rt|follow me and reply)\b/i,
  /\b(comment\s+["'“”]?[a-z0-9 ]{1,16}["'“”]?\s+(and|to)\s+(i'?ll|get|receive))\b/i,
  /\b(reply\s+["'“”]?[a-z0-9 ]{1,16}["'“”]?\s+(and|to)\s+i'?ll\s+dm)\b/i,
  /\b(dm me\s+["'“”]?|free prompt pack|free notion template|bookmark this before it'?s gone)\b/i,
  /\b(\d+\s+(insane\s+)?ai tools\s+(that will|you need|to replace|nobody talks about))\b/i,
  /\b(stop using chatgpt|you'?re using chatgpt wrong|99% of people don'?t know)\b/i,
  /\b(join my newsletter|subscribe to my telegram|referral code|use code\s+[A-Z0-9]{4,})\b/i,
];

const PRIMARY_SOURCE_DOMAINS =
  /arxiv\.org|github\.com|huggingface\.co|openai\.com|anthropic\.com|deepmind\.google|ai\.meta\.com|blog\.google|nvidia\.com|x\.ai|mistral\.ai|deepseek\.com|techcrunch\.com|theinformation\.com|reuters\.com|bloomberg\.com|ft\.com/i;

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

export interface CleaningReport {
  selected: RawTweet[];
  filtered: RawTweet[];
  stats: {
    inputCount: number;
    spamDropped: number;
    shortOrReplyDropped: number;
    duplicatesCollapsed: number;
    selectedCount: number;
  };
}

/**
 * Full cleaning, noise removal, near-duplicate collapsing, and multi-signal ranking pipeline.
 */
export function cleanAndRankTweets(
  rawTweets: RawTweet[],
  settings: BotSettings,
): CleaningReport {
  const focusTokens = settings.editorialFocus
    .toLowerCase()
    .split(/[,\s]+/)
    .filter((w) => w.length > 3);

  const filtered: RawTweet[] = [];
  const candidates: Array<{
    tweet: RawTweet;
    normText: string;
    tokens: Set<string>;
    canonicalLinks: string[];
    baseScore: number;
    aiHits: number;
    echoCount: number;
  }> = [];

  let spamDropped = 0;
  let shortOrReplyDropped = 0;
  let duplicatesCollapsed = 0;

  // Step 1: Sanitize text & drop junk / spam / low-substance noise
  for (const orig of rawTweets) {
    const cleanedText = cleanTweetText(orig.text);
    const cleanedQuote = orig.quotedText ? cleanTweetText(orig.quotedText) : undefined;
    const tweet: RawTweet = {
      ...orig,
      text: cleanedText,
      quotedText: cleanedQuote,
    };

    const combinedLower = `${cleanedText} ${cleanedQuote || ''}`.toLowerCase();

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
    const engagementScore = Math.min(38, Math.log10(Math.max(1, engagementRaw + 1)) * 9.2);

    const ageHours = Math.max(
      0,
      (Date.now() - new Date(tweet.postedAt).getTime()) / (3600 * 1000),
    );
    const recencyScore = Math.max(0, 15 - ageHours * 0.55);

    let aiHits = 0;
    for (const kw of AI_PRIORITY_KEYWORDS) {
      if (combinedLower.includes(kw)) aiHits += 1;
    }
    let focusHits = 0;
    for (const tok of focusTokens) {
      if (combinedLower.includes(tok)) focusHits += 1;
    }
    const topicScore = Math.min(28, aiHits * 6 + Math.min(8, focusHits * 2));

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
      Math.round(engagementScore + recencyScore + topicScore + substanceScore),
    );

    const normText = normalizeForDedupe(cleanedText);
    candidates.push({
      tweet,
      normText,
      tokens: tokenSet(normText),
      canonicalLinks: tweet.externalUrls.map(canonicalExternalUrl),
      baseScore,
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
        item.aiHits >= 2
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

  // Keep top 75 cleanly ranked posts for the AI Editorial Desk
  const MAX_FOR_DESK = 75;
  if (selected.length > MAX_FOR_DESK) {
    const overflow = selected.splice(MAX_FOR_DESK).map((t) => ({
      ...t,
      filterNote: `Ranked below top ${MAX_FOR_DESK} cut (${t.preScore}/100)`,
    }));
    filtered.push(...overflow);
  }

  return {
    selected,
    filtered,
    stats: {
      inputCount: rawTweets.length,
      spamDropped,
      shortOrReplyDropped,
      duplicatesCollapsed,
      selectedCount: selected.length,
    },
  };
}
