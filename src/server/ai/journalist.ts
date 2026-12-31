import crypto from 'node:crypto';
import {
  BotSettings,
  Edition,
  JargonTerm,
  MarketIndicator,
  PriorityTier,
  RawTweet,
  SchematicStep,
  Story,
  StoryExplainer,
  StoryScope,
  UrgencyLevel,
} from '../../shared/types.js';
import { RuntimeSecrets } from '../config.js';
import { cleanAndRankTweets, type CleaningReport } from '../pipeline/cleaner.js';
import { formatMarketContextForPrompt } from '../scrapers/marketDataScraper.js';
import { LogFn } from '../scrapers/playwrightScraper.js';
import { generateStructuredJson } from './llmClient.js';

export { cleanAndRankTweets, type CleaningReport };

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

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
}

/**
 * Generates a deterministic, bookmark- & deep-link-stable story ID for a given edition date + slug
 * so 6-hour same-day refreshes preserve localStorage bookmarks, read checkmarks, and audio cache.
 */
function makeStableStoryId(editionDate: string, slug: string, usedIds: Set<string>): string {
  const hash = crypto.createHash('sha1').update(`${editionDate}:${slug}`).digest('hex').slice(0, 10);
  let candidate = `story-${editionDate}-${hash}`;
  let suffix = 2;
  while (usedIds.has(candidate)) {
    candidate = `story-${editionDate}-${hash}-${suffix}`;
    suffix += 1;
  }
  usedIds.add(candidate);
  return candidate;
}

function estimateReadMinutes(paragraphs: string[]): number {
  const words = paragraphs.join(' ').split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.min(8, Math.ceil(words / 180)));
}

export function scoreAndFilterTweets(
  tweets: RawTweet[],
  settings: BotSettings,
): CleaningReport {
  return cleanAndRankTweets(tweets, settings);
}

interface LlmStoryOutput {
  headline: string;
  dek: string;
  summary: string;
  bodyParagraphs: string[];
  whyItMatters: string;
  keyPoints: string[];
  explainer?: {
    simpleExplanation?: string;
    analogy?: string;
    schematicSteps?: Array<{ label?: string; detail?: string }>;
    jargonBuster?: Array<{ term?: string; meaning?: string }>;
  };
  category: string;
  scope?: StoryScope;
  isImportant: boolean;
  importanceScore: number;
  priorityTier?: PriorityTier;
  priorityReason?: string;
  urgency: UrgencyLevel;
  tags: string[];
  sourceTweetIds: string[];
}

function inferPriorityTier(importanceScore: number, isImportant: boolean, urgency: UrgencyLevel): PriorityTier {
  if (urgency === 'breaking' || importanceScore >= 90) return 'must_read';
  if (isImportant || importanceScore >= 80) return 'should_read';
  if (importanceScore >= 65) return 'worth_scanning';
  return 'optional';
}

function normalizeExplainer(raw: LlmStoryOutput['explainer']): StoryExplainer | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const simpleExplanation = String(raw.simpleExplanation || '').trim();
  const analogy = String(raw.analogy || '').trim();
  const schematicSteps: SchematicStep[] = Array.isArray(raw.schematicSteps)
    ? raw.schematicSteps
        .map((step) => ({
          label: String(step?.label || '').trim(),
          detail: String(step?.detail || '').trim(),
        }))
        .filter((step) => step.label.length > 0)
        .slice(0, 5)
    : [];
  const jargonBuster: JargonTerm[] = Array.isArray(raw.jargonBuster)
    ? raw.jargonBuster
        .map((j) => ({
          term: String(j?.term || '').trim(),
          meaning: String(j?.meaning || '').trim(),
        }))
        .filter((j) => j.term.length > 0 && j.meaning.length > 0)
        .slice(0, 4)
    : [];

  if (!simpleExplanation && !analogy && schematicSteps.length === 0) return undefined;
  return {
    simpleExplanation,
    analogy,
    schematicSteps,
    jargonBuster,
  };
}

function defaultPriorityReason(tier: PriorityTier, category: string, score: number): string {
  if (tier === 'must_read') {
    return `Top priority (${score}/100): Major ${category} development worth reading in full right away.`;
  }
  if (tier === 'should_read') {
    return `Important to go through (${score}/100): High-signal update shaping today's ${category} conversation.`;
  }
  if (tier === 'worth_scanning') {
    return `Worth scanning (${score}/100): Useful ${category} context—skim takeaways unless you track this niche closely.`;
  }
  return `Optional digest (${score}/100): Lower-urgency ${category} item you can skip when short on time.`;
}

interface LlmEditionOutput {
  editionTitle: string;
  executiveBrief: string;
  topThemes: string[];
  editorialNote: string;
  stories: LlmStoryOutput[];
}

function inferScopeFromTweets(tweets: RawTweet[], headline: string): StoryScope {
  if (tweets.some((t) => t.sourceChannel.startsWith('national:'))) return 'national';
  if (
    /\b(france|french|macron|paris|sénat|senat|assemblée nationale|journal officiel|bercy|insee|cac\s?40|oat\b|cnil|amf|matignon|élysée|elysee|49\.3|plf|plfss|vie-publique)\b/i.test(
      `${headline} ${tweets.map((t) => t.text).join(' ')}`,
    )
  ) {
    return 'national';
  }
  return 'international';
}

function classifyCategoryHeuristic(text: string, categories: string[]): string {
  const lower = text.toLowerCase();
  const has = (name: string) =>
    categories.find((c) => c.toLowerCase() === name.toLowerCase());

  if (
    /\b(signed into law|new law|takes effect|effective jan|legislation|executive order|decree|regulation|regulatory|supreme court|court ruled|parliament passed|senate passed|antitrust|digital id|surveillance bill|capital controls|tax hike|tax cut|privacy law|ai act|export controls|ban takes effect)\b/i.test(
      lower,
    )
  ) {
    return has('Law, Policy & Regulation') || has('Geopolitics & World') || categories[0];
  }
  if (
    /\b(clavicular|sneako|kick streamer|twitch|streamer|drama|youtuber|viral clip|podcast|beef|cancel|cancelled|influencer|slop|adin ross|mrbeast|xqc|kai cenat|asmon|destiny|hasan|meme)\b/i.test(
      lower,
    )
  ) {
    return has('Internet Culture & Viral') || categories[categories.length - 1];
  }
  if (
    /\b(geopolit|sanction|ceasefire|nato|missile|ukraine|russia|china|taiwan|iran|israel|gaza|pentagon|diplomac|tariff|border|election|summit|military|treaty|grid|nuclear|energy|parliament|prime minister|president)\b/i.test(
      lower,
    )
  ) {
    return has('Geopolitics & World') || categories[categories.length - 1];
  }
  if (
    /\b(fed |federal reserve|inflation|cpi|gdp|recession|treasury|yield|stocks|s&p|nasdaq|earnings|funding|raised|valuation|series [a-d]|acquir|ipo|revenue|arr|enterprise|sec |antitrust|economy|economic|market|markets|billion|million|startup)\b/i.test(
      lower,
    )
  ) {
    return has('Economics & Markets') || categories[0];
  }
  if (
    /\b(arxiv|paper|benchmark|weights|quantiz|interpretability|github|open-source|open source|eval|dataset|cuda|kernel|rlhf|programming|compiler|v\d+\.\d+)\b/i.test(
      lower,
    )
  ) {
    return has('Research & Engineering') || categories[0];
  }
  if (
    /\b(openai|anthropic|claude|gemini|deepmind|deepseek|xai|grok|llm|ai agent|agentic|agi|nvidia|gpu|model release|robotics|frontier model|chatgpt|ai )\b/i.test(
      lower,
    )
  ) {
    return has('AI Industry') || categories[0];
  }
  return has('AI Industry') || categories[0];
}

function buildHeadlineFromTweet(t: RawTweet): string {
  const cleaned = t.text
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^[\p{Emoji_Presentation}\p{Extended_Pictographic}\s]+/gu, '')
    .replace(/^(JUST IN|BREAKING|ALERT|UPDATE)\s*[:\-–—]\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  const firstSentence = cleaned.split(/(?<=[.!?])\s+/)[0] || cleaned;
  const trimmed =
    firstSentence.length > 108 ? `${firstSentence.slice(0, 105).trim()}...` : firstSentence;
  if (trimmed.length < 25) {
    return `@${t.authorHandle} highlights key update: ${cleaned.slice(0, 90)}`;
  }
  return trimmed;
}

/**
 * Deterministic fallback journalism builder when no LLM key is configured yet.
 * Clusters overlapping tweets by shared salient terms and formats a crisp edition.
 */
function buildHeuristicEdition(
  tweets: RawTweet[],
  editionDate: string,
  editionNumber: number,
  settings: BotSettings,
  fallbackReason?: string,
): { edition: Edition; stories: Story[] } {
  const now = new Date().toISOString();
  const categoryNames = settings.categories.map((c) => c.name);

  // Simple lexical clustering of similar tweets
  const clusters: RawTweet[][] = [];
  const tokenize = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .replace(/https?:\/\/\S+/g, '')
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 5),
    );

  for (const tweet of tweets.slice(0, 40)) {
    const tokens = tokenize(tweet.text);
    let placed = false;
    for (const cluster of clusters) {
      if (cluster.length >= 4) continue;
      const anchorTokens = tokenize(cluster[0].text);
      let overlap = 0;
      for (const tok of tokens) {
        if (anchorTokens.has(tok)) overlap += 1;
      }
      if (overlap >= 3) {
        cluster.push(tweet);
        placed = true;
        break;
      }
    }
    if (!placed) clusters.push([tweet]);
  }

  const usedHeuristicIds = new Set<string>();
  const stories: Story[] = clusters.slice(0, 14).map((cluster, idx) => {
    const lead = cluster[0];
    const combinedText = cluster.map((c) => c.text).join(' ');
    const category = classifyCategoryHeuristic(combinedText, categoryNames);
    const maxScore = Math.max(...cluster.map((c) => c.preScore));
    const importanceScore = Math.min(98, Math.max(48, Math.round(maxScore + (cluster.length - 1) * 4)));
    const isImportant = idx < 3 || importanceScore >= 85;
    const urgency: UrgencyLevel =
      idx === 0 && importanceScore >= 82
        ? 'breaking'
        : isImportant
          ? 'high'
          : importanceScore >= 65
            ? 'standard'
            : 'digest';

    const headline = buildHeadlineFromTweet(lead);
    const handles = Array.from(new Set(cluster.map((c) => `@${c.authorHandle}`)));

    const bodyParagraphs = cluster.map((c) => {
      const clean = c.text.replace(/\s+/g, ' ').trim();
      const engagementBits: string[] = [];
      if (c.likes > 0) engagementBits.push(`${c.likes.toLocaleString()} likes`);
      if (c.reposts > 0) engagementBits.push(`${c.reposts.toLocaleString()} reposts`);
      const metricText =
        engagementBits.length > 0 ? ` (${engagementBits.join(', ')})` : '';
      return `@${c.authorHandle} (${c.authorName}) posted on X${metricText}: "${clean}"`;
    });

    const summary =
      cluster.length > 1
        ? `Reported across ${cluster.length} X posts led by ${handles.slice(0, 3).join(', ')}. ${lead.text.replace(/https?:\/\/\S+/g, '').slice(0, 175).trim()}`
        : `@${lead.authorHandle} shared a notable update in ${category}: ${lead.text.replace(/https?:\/\/\S+/g, '').slice(0, 185).trim()}`;

    const keyPoints = cluster.slice(0, 3).map((c) => {
      const snippet = c.text.replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();
      return `@${c.authorHandle}: ${snippet.length > 125 ? `${snippet.slice(0, 122)}...` : snippet}`;
    });

    const tags = Array.from(
      new Set(
        AI_PRIORITY_KEYWORDS.filter((kw) => combinedText.toLowerCase().includes(kw))
          .slice(0, 4)
          .map((kw) => kw.toUpperCase().length <= 4 ? kw.toUpperCase() : kw[0].toUpperCase() + kw.slice(1)),
      ),
    );
    if (tags.length === 0) tags.push(category);

    const priorityTier = inferPriorityTier(importanceScore, isImportant, urgency);
    const priorityReason = defaultPriorityReason(priorityTier, category, importanceScore);

    const storySlug = slugify(headline) || `story-${idx + 1}`;
    return {
      id: makeStableStoryId(editionDate, storySlug, usedHeuristicIds),
      editionDate,
      slug: storySlug,
      headline,
      dek: `Synthesized from ${cluster.length} X ${cluster.length === 1 ? 'post' : 'posts'} by ${handles.slice(0, 3).join(', ')}.`,
      summary,
      bodyParagraphs,
      whyItMatters: `Flagged with an importance score of ${importanceScore}/100 based on engagement velocity, author signal, and relevance to ${category}. Connect a Gemini, OpenAI, Anthropic, or Ollama model in Newsroom Setup for full narrative journalism synthesis.`,
      keyPoints,
      explainer: {
        simpleExplanation: summary,
        analogy: `Connect Gemini (free tier) to generate a custom everyday analogy explaining this ${category} story without jargon.`,
        schematicSteps: [
          { label: `Signal on X`, detail: `${handles[0] || 'Feed'} posted an update` },
          { label: category, detail: `Ranked ${importanceScore}/100` },
          { label: 'Takeaway', detail: headline.slice(0, 72) },
        ],
        jargonBuster: [],
      },
      category,
      scope: inferScopeFromTweets(cluster, headline),
      isImportant,
      importanceScore,
      readingRank: idx + 1,
      priorityTier,
      priorityReason,
      urgency,
      tags,
      readTimeMinutes: estimateReadMinutes(bodyParagraphs),
      sourceTweetIds: cluster.map((c) => c.id),
      verificationStatus: 'developing' as const,
      verificationConfidence: 60,
      verificationSummary: 'Pending reverse-search verification.',
      verificationQuery: '',
      verificationSources: [],
      isPublished: true,
      bookmarked: false,
      isRead: false,
      createdAt: now,
      updatedAt: now,
    };
  })
    .sort((a, b) => b.importanceScore - a.importanceScore)
    .map((s, rankIdx) => ({ ...s, readingRank: rankIdx + 1 }));

  const topCategories = Array.from(new Set(stories.slice(0, 5).map((s) => s.category)));
  const edition: Edition = {
    date: editionDate,
    editionNumber,
    title: stories[0]
      ? `${stories[0].headline.slice(0, 78)}${stories[0].headline.length > 78 ? '...' : ''}`
      : `Daily Dispatch — ${editionDate}`,
    executiveBrief: `Compiled ${stories.length} stories from ${tweets.length} high-signal posts across your X wire, led by ${stories.filter((s) => s.isImportant).length} priority developments across ${topCategories.join(', ')}.`,
    topThemes: topCategories.slice(0, 3).map((cat) => `${cat} Updates`),
    editorialNote:
      fallbackReason ||
      'Generated with built-in Heuristic Editor. Add a Gemini, OpenAI, Anthropic, or local Ollama configuration in Newsroom Setup for full AI-authored journalism articles.',
    isDemo: false,
    storyCount: stories.length,
    importantCount: stories.filter((s) => s.isImportant).length,
    tweetCount: tweets.length,
    aiProviderUsed: 'heuristic',
    createdAt: now,
    updatedAt: now,
  };

  return { edition, stories };
}

export async function generateJournalismEdition(
  tweets: RawTweet[],
  editionDate: string,
  editionNumber: number,
  settings: BotSettings,
  secrets: RuntimeSecrets,
  log: LogFn,
  marketPulse: MarketIndicator[] = [],
): Promise<{ edition: Edition; stories: Story[]; providerUsed: string }> {
  if (tweets.length === 0) {
    throw new Error('No high-signal tweets available to build an edition.');
  }

  const categoryList = settings.categories
    .map((c) => `- "${c.name}": ${c.description}`)
    .join('\n');

  const validCategoryNames = new Set(settings.categories.map((c) => c.name));
  const fallbackCategory = settings.categories[0]?.name || 'Law, Policy & Regulation';

  const tweetIndex = tweets.slice(0, 75).map((t) => ({
    id: t.id,
    source: t.source,
    handle: `@${t.authorHandle}`,
    author: t.authorName,
    verified: t.authorVerified,
    postedAt: t.postedAt,
    channel: t.sourceChannel,
    metrics: {
      likes: t.likes,
      reposts: t.reposts,
      bookmarks: t.bookmarks,
      views: t.views,
    },
    preScore: t.preScore,
    text: t.text.slice(0, 560),
    quoted: t.quotedText ? `${t.quotedAuthor || ''}: ${t.quotedText.slice(0, 220)}` : undefined,
    links: t.externalUrls.slice(0, 2),
  }));

  const marketBlock = formatMarketContextForPrompt(marketPulse);
  const homeCountry = (settings.homeCountry || 'FR').toUpperCase();

  const systemPrompt = `You are the Managing Editor and Lead Intelligence Journalist of "${settings.publicationName}", a high-velocity digital broadsheet modeled after the Financial Times, The Economist, and Stratechery.

Your mission: Turn raw X posts AND official primary government/central-bank/wire dispatches into fast, crystal-clear, actionable daily intelligence covering BOTH National (${homeCountry === 'FR' ? 'France & EU' : homeCountry}) AND International developments.

LIVE VERIFIED MARKET DATA (cite ONLY these real numbers if referencing current market levels):
${marketBlock}

EDITORIAL STANDARDS:
1. FOCUS & PRIORITY: The reader primarily tracks: ${settings.editorialFocus}.
   - SHADOW-DUMP & REAL-WORLD SIGNAL PRIORITY: Governments, parliaments, regulators, and markets frequently push major laws (especially January 1 effective-date laws, tax/regulatory changes, executive decrees, surveillance/digital-ID bills, court rulings), sovereign economic/political moves, tariffs, sanctions, and bond/FX/commodity shocks under the cover of holidays and media noise. Actively hunt for and elevate those real-world legislative, macroeconomic, market-moving, and geopolitical developments to the top of the paper alongside major frontier AI moves.
   - DUAL-SCOPE MANDATE (NATIONAL vs INTERNATIONAL): Every story MUST set "scope":
     * "national": Stories centered on ${homeCountry === 'FR' ? 'France (French laws, Journal Officiel decrees, Assemblée/Sénat, taxes/budget/PLF, INSEE, CAC 40, OAT yields, CNIL/AMF, French politics) or EU-wide rules directly affecting France' : homeCountry}. Aim to include **3 to 5 high-signal National stories** whenever national signals are present in the input wire!
     * "international": Global macro, US/Asia/Middle East/Europe geopolitics, global markets, central banks, and international AI/tech industry moves.
   - Always write the primary edition output in clear, authoritative **English** (even when synthesizing French primary sources from Vie-Publique, Sénat, INSEE, Le Monde, or French X posts — a dedicated French translation pass follows).
2. CLUSTER RELATED POSTS (BUT NEVER BUNDLE UNRELATED LAWS): If multiple items discuss the EXACT same law, decree, market move, geopolitical event, or release, merge them into ONE comprehensive multi-source story citing all relevant item IDs. However, NEVER lump unrelated laws or separate countries/states into one grab-bag roundup headline — give each distinct law, decree, or country event its own focused, independently verifiable story naming the exact bill, country/state, or agency in the headline!
3. RUTHLESSLY FILTER DISTRACTIONS & HOLIDAY NOISE: Completely ignore New Year's Eve celebrations, fireworks, countdowns, "Happy New Year / 2026 wrapped" nostalgia, ceremonial greetings, celebrity gossip, memes, vague engagement bait, self-promo giveaways, or low-substance banter.
4. PRIORITY RANKING & IMPORTANT TIER: Rank EVERY story cleanly from MOST important (score 95-100) down to LEAST important (score 45-65). Assign "priorityTier":
   - "must_read": Top 2-4 truly pivotal, act-fast stories today (score 88-100, isImportant: true, urgency: "breaking" or "high")
   - "should_read": Next 3-5 important stories worth reading carefully (score 78-87, isImportant: true, urgency: "high")
   - "worth_scanning": Solid updates worth skimming (score 62-77, isImportant: false, urgency: "standard")
   - "optional": Lower-priority items safe to skip when busy (score 40-61, isImportant: false, urgency: "digest")
   Write a crisp 1-sentence "priorityReason" directly advising WHY to read/act now.
5. CATEGORIES: Assign EVERY story to EXACTLY ONE of these categories:
${categoryList}
6. FACTUAL ATTRIBUTION: Only report facts supported by the provided items and live market data. Attribute statements accurately to official agencies, outlets, or @handles.
7. JOURNALISTIC TONE: Crisp broadsheet headlines (no clickbait, no emojis), tight subheads ("dek"), 2-4 clean reporting paragraphs per story, a sharp "whyItMatters" insight, and 2-4 bullet "keyPoints".
8. PLAIN-ENGLISH EXPLAINER, ANALOGY, VISUAL SCHEMATIC & GLOSSARY (REQUIRED ON EVERY STORY):
   - "simpleExplanation": 2 plain-English sentences explaining background context and what happened, zero unexplained jargon.
   - "analogy": 1 vivid everyday real-world analogy ("Think of it like...") that makes a non-expert instantly get the core mechanism.
   - "schematicSteps": An ordered 3-to-4 step causal flow (Step 1 --> Step 2 --> Step 3 --> Outcome), each with a crisp "label" (2-5 words) and short "detail" (5-12 words).
   - "jargonBuster": 2 to 4 technical, legal, or financial terms/acronyms that ACTUALLY APPEAR in the story text, defined in one plain sentence each (so the reader UI can highlight them inline!).

Respond ONLY with valid JSON matching this exact schema:
{
  "editionTitle": "Short punchy broadsheet banner title (max 95 chars)",
  "executiveBrief": "Cohesive 3-4 sentence 60-second briefing covering today's biggest National (France/EU) AND International developments.",
  "topThemes": ["Theme 1 (3-6 words)", "Theme 2", "Theme 3"],
  "editorialNote": "One concise sentence on today's wire volume (X + primary official feeds) and curation.",
  "stories": [
    {
      "headline": "Broadsheet headline without emojis",
      "dek": "1-2 sentence editorial subhead",
      "summary": "2 concise sentences for front-page card preview",
      "bodyParagraphs": ["Paragraph 1...", "Paragraph 2...", "Paragraph 3..."],
      "whyItMatters": "1-2 sentence sharp analytical takeaway",
      "keyPoints": ["Bullet 1", "Bullet 2", "Bullet 3"],
      "explainer": {
        "simpleExplanation": "Plain-English context explaining what happened and why people care.",
        "analogy": "Think of this like...",
        "schematicSteps": [
          { "label": "Trigger / Input", "detail": "Short clear cause or mechanism" },
          { "label": "Mechanism", "detail": "What changes under the hood" },
          { "label": "Real-World Impact", "detail": "What this means for citizens or markets" }
        ],
        "jargonBuster": [
          { "term": "Exact Term Used In Text", "meaning": "Simple 1-sentence definition with concrete intuition." }
        ]
      },
      "category": "Exact category name from the allowed list",
      "scope": "national" | "international",
      "isImportant": true,
      "importanceScore": 95,
      "priorityTier": "must_read",
      "priorityReason": "Read #1 today: major policy/market shift with immediate impact.",
      "urgency": "breaking",
      "tags": ["Tag1", "Tag2", "Tag3"],
      "sourceTweetIds": ["exact_item_id_1", "exact_item_id_2"]
    }
  ]
}`;

  const userPrompt = `Today's edition date: ${editionDate} (Edition #${editionNumber}).
Below are ${tweetIndex.length} pre-scored signals collected from X + official France/EU/US primary feeds over the last ${settings.lookbackHours} hours.
Produce between 8 and 14 high-signal, non-overlapping stories (targeting 3-5 National France/EU stories + 5-9 International stories), sorted by importanceScore descending.

SIGNALS JSON:
${JSON.stringify(tweetIndex)}`;

  try {
    log('Sending curated X wire to AI Editorial Desk...');
    const llmResult = await generateStructuredJson<LlmEditionOutput>(
      { systemPrompt, userPrompt, maxTokens: 8192 },
      settings,
      secrets,
    );

    if (!llmResult) {
      log('No LLM API key configured — generating edition with built-in Heuristic Editor.');
      const heuristic = buildHeuristicEdition(tweets, editionDate, editionNumber, settings);
      return { ...heuristic, providerUsed: 'heuristic' };
    }

    const validTweetIds = new Set(tweets.map((t) => t.id));
    const tweetLookup = new Map(tweets.map((t) => [t.id, t]));
    const rawStories = Array.isArray(llmResult.data.stories) ? llmResult.data.stories : [];
    if (rawStories.length === 0) {
      throw new Error('AI Editorial Desk returned 0 stories.');
    }

    const now = new Date().toISOString();
    const usedStoryIds = new Set<string>();
    const stories: Story[] = rawStories
      .map((s, idx): Story | null => {
        const headline = String(s.headline || '').trim();
        if (!headline) return null;

        const category = validCategoryNames.has(s.category) ? s.category : fallbackCategory;
        const sourceIds = Array.isArray(s.sourceTweetIds)
          ? s.sourceTweetIds.map(String).filter((id) => validTweetIds.has(id))
          : [];
        const bodyParagraphs =
          Array.isArray(s.bodyParagraphs) && s.bodyParagraphs.length > 0
            ? s.bodyParagraphs.map((p) => String(p).trim()).filter(Boolean)
            : [String(s.summary || s.dek || headline)];

        const importanceScore = Math.max(
          1,
          Math.min(100, Math.round(Number(s.importanceScore) || 70)),
        );
        const urgency: UrgencyLevel =
          s.urgency === 'breaking' ||
          s.urgency === 'high' ||
          s.urgency === 'standard' ||
          s.urgency === 'digest'
            ? s.urgency
            : s.isImportant
              ? 'high'
              : 'standard';

        const isImportant = Boolean(s.isImportant) || urgency === 'breaking';
        const priorityTier: PriorityTier =
          s.priorityTier === 'must_read' ||
          s.priorityTier === 'should_read' ||
          s.priorityTier === 'worth_scanning' ||
          s.priorityTier === 'optional'
            ? s.priorityTier
            : inferPriorityTier(importanceScore, isImportant, urgency);
        const priorityReason =
          String(s.priorityReason || '').trim() ||
          defaultPriorityReason(priorityTier, category, importanceScore);

        const storySlug = slugify(headline) || `story-${idx + 1}`;
        const matchedSourceTweets = sourceIds
          .map((id) => tweetLookup.get(id))
          .filter((t): t is RawTweet => Boolean(t));
        const scope: StoryScope =
          s.scope === 'national' || s.scope === 'international'
            ? s.scope
            : inferScopeFromTweets(matchedSourceTweets, headline);
        return {
          id: makeStableStoryId(editionDate, storySlug, usedStoryIds),
          editionDate,
          slug: storySlug,
          headline,
          dek: String(s.dek || s.summary || '').trim(),
          summary: String(s.summary || s.dek || bodyParagraphs[0] || '').trim(),
          bodyParagraphs,
          whyItMatters: String(s.whyItMatters || '').trim(),
          keyPoints: Array.isArray(s.keyPoints)
            ? s.keyPoints.map((k) => String(k).trim()).filter(Boolean).slice(0, 5)
            : [],
          explainer: normalizeExplainer(s.explainer),
          category,
          scope,
          isImportant: isImportant || priorityTier === 'must_read',
          importanceScore,
          readingRank: idx + 1,
          priorityTier,
          priorityReason,
          urgency,
          tags: Array.isArray(s.tags)
            ? s.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 5)
            : [category],
          readTimeMinutes: estimateReadMinutes(bodyParagraphs),
          sourceTweetIds: sourceIds,
          verificationStatus: 'developing',
          verificationConfidence: 60,
          verificationSummary: 'Pending reverse-search verification.',
          verificationQuery: '',
          verificationSources: [],
          isPublished: true,
          bookmarked: false,
          isRead: false,
          createdAt: now,
          updatedAt: now,
        };
      })
      .filter((s): s is Story => Boolean(s))
      .sort((a, b) => {
        const tierWeight: Record<PriorityTier, number> = {
          must_read: 4,
          should_read: 3,
          worth_scanning: 2,
          optional: 1,
        };
        if (tierWeight[a.priorityTier] !== tierWeight[b.priorityTier]) {
          return tierWeight[b.priorityTier] - tierWeight[a.priorityTier];
        }
        return b.importanceScore - a.importanceScore;
      })
      .map((s, rankIdx) => ({ ...s, readingRank: rankIdx + 1 }));

    // Guarantee at least 1 story is flagged important if we have stories
    if (stories.length > 0 && !stories.some((s) => s.isImportant)) {
      stories[0].isImportant = true;
      stories[0].urgency = 'high';
    }

    const edition: Edition = {
      date: editionDate,
      editionNumber,
      title: String(llmResult.data.editionTitle || stories[0]?.headline || `Edition #${editionNumber}`).trim(),
      executiveBrief: String(
        llmResult.data.executiveBrief ||
          `Curated ${stories.length} stories from ${tweets.length} posts on your X wire.`,
      ).trim(),
      topThemes: Array.isArray(llmResult.data.topThemes)
        ? llmResult.data.topThemes.map(String).slice(0, 5)
        : [],
      editorialNote: String(llmResult.data.editorialNote || '').trim(),
      isDemo: false,
      storyCount: stories.length,
      importantCount: stories.filter((s) => s.isImportant).length,
      tweetCount: tweets.length,
      aiProviderUsed: llmResult.providerLabel,
      createdAt: now,
      updatedAt: now,
    };

    log(
      `AI Editorial Desk (${llmResult.providerLabel}) authored ${stories.length} stories (${edition.importantCount} marked Important).`,
    );
    return { edition, stories, providerUsed: llmResult.providerLabel };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    log(`AI provider failed (${errMsg}) — falling back to built-in Heuristic Editor.`);
    const heuristic = buildHeuristicEdition(
      tweets,
      editionDate,
      editionNumber,
      settings,
      `Fallback to Heuristic Editor because AI provider returned an error: ${errMsg}`,
    );
    return { ...heuristic, providerUsed: 'heuristic-fallback' };
  }
}
