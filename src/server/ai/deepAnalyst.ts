import {
  AnalystQuestion,
  BotSettings,
  MarketImpactItem,
  RawTweet,
  Story,
  StoryDeepAnalysis,
  StoryExplainer,
} from '../../shared/types.js';
import { RuntimeSecrets } from '../config.js';
import { LogFn } from '../scrapers/playwrightScraper.js';
import { generateStructuredJson } from './llmClient.js';

interface DeepDiveBatchOutput {
  articles: Array<{
    id: string;
    bodyParagraphs: string[];
    explainer?: StoryExplainer;
    deepAnalysis?: {
      rootCauses?: string[];
      shortTermConsequences?: string;
      longTermConsequences?: string;
      marketImpacts?: Array<{
        market?: string;
        direction?: 'bullish' | 'bearish' | 'mixed' | 'watch';
        impact?: string;
      }>;
      keyQuestions?: Array<{
        question?: string;
        analysis?: string;
      }>;
      whatToWatch?: string[];
    };
  }>;
}

function estimateReadMinutes(story: Story): number {
  const parts: string[] = [
    ...story.bodyParagraphs,
    story.explainer?.simpleExplanation || '',
    story.explainer?.analogy || '',
    story.deepAnalysis?.shortTermConsequences || '',
    story.deepAnalysis?.longTermConsequences || '',
    ...(story.deepAnalysis?.keyQuestions || []).map((q) => `${q.question} ${q.analysis}`),
  ];
  const words = parts.join(' ').split(/\s+/).filter(Boolean).length;
  return Math.max(2, Math.min(12, Math.ceil(words / 190)));
}

function normalizeDeepAnalysis(
  raw: DeepDiveBatchOutput['articles'][number]['deepAnalysis'],
): StoryDeepAnalysis | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const rootCauses = Array.isArray(raw.rootCauses)
    ? raw.rootCauses.map((s) => String(s).trim()).filter(Boolean).slice(0, 4)
    : [];
  const shortTermConsequences = String(raw.shortTermConsequences || '').trim();
  const longTermConsequences = String(raw.longTermConsequences || '').trim();
  const marketImpacts: MarketImpactItem[] = Array.isArray(raw.marketImpacts)
    ? raw.marketImpacts
        .map((m) => {
          const dir =
            m?.direction === 'bullish' ||
            m?.direction === 'bearish' ||
            m?.direction === 'mixed' ||
            m?.direction === 'watch'
              ? m.direction
              : 'watch';
          return {
            market: String(m?.market || '').trim(),
            direction: dir as MarketImpactItem['direction'],
            impact: String(m?.impact || '').trim(),
          };
        })
        .filter((m) => m.market && m.impact)
        .slice(0, 5)
    : [];
  const keyQuestions: AnalystQuestion[] = Array.isArray(raw.keyQuestions)
    ? raw.keyQuestions
        .map((q) => ({
          question: String(q?.question || '').trim(),
          analysis: String(q?.analysis || '').trim(),
        }))
        .filter((q) => q.question && q.analysis)
        .slice(0, 4)
    : [];
  const whatToWatch = Array.isArray(raw.whatToWatch)
    ? raw.whatToWatch.map((s) => String(s).trim()).filter(Boolean).slice(0, 4)
    : [];

  if (
    rootCauses.length === 0 &&
    !shortTermConsequences &&
    marketImpacts.length === 0 &&
    keyQuestions.length === 0
  ) {
    return undefined;
  }

  return {
    rootCauses,
    shortTermConsequences,
    longTermConsequences,
    marketImpacts,
    keyQuestions,
    whatToWatch,
  };
}

/**
 * Enriches verified stories in compact batches of 3 so every published article delivers
 * true Stratechery / Economist-depth reporting: 5-6 detailed paragraphs, root causes,
 * short/long consequences, cross-market ripple impacts, smart questions & answers,
 * vivid analogies, and a full 4-step causal schematic.
 */
export async function enrichStoriesWithDeepAnalysis(
  publishedStories: Story[],
  tweets: RawTweet[],
  settings: BotSettings,
  secrets: RuntimeSecrets,
  log: LogFn,
): Promise<Story[]> {
  if (publishedStories.length === 0) return publishedStories;

  const tweetMap = new Map(tweets.map((t) => [t.id, t]));
  const enrichedMap = new Map<string, Story>(publishedStories.map((s) => [s.id, s]));

  // Process in batches of 3 stories so Gemini writes deep, rich journalism without JSON truncation
  const BATCH_SIZE = 3;
  for (let i = 0; i < publishedStories.length; i += BATCH_SIZE) {
    const batch = publishedStories.slice(i, i + BATCH_SIZE);
    const payload = batch.map((s) => {
      const srcTweets = s.sourceTweetIds
        .map((id) => tweetMap.get(id))
        .filter((t): t is RawTweet => Boolean(t))
        .map((t) => ({
          handle: `@${t.authorHandle}`,
          text: t.text.slice(0, 700),
          likes: t.likes,
          reposts: t.reposts,
        }));
      return {
        id: s.id,
        headline: s.headline,
        dek: s.dek,
        category: s.category,
        currentBody: s.bodyParagraphs,
        verificationStatus: s.verificationStatus,
        verificationSummary: s.verificationSummary,
        corroboratingHeadlines: (s.verificationSources || [])
          .slice(0, 4)
          .map((v) => `${v.outlet}: ${v.title}`),
        sourceTweets: srcTweets,
      };
    });

    try {
      log(
        `Deep Analyst expanding stories ${i + 1}–${Math.min(i + BATCH_SIZE, publishedStories.length)} of ${publishedStories.length} (causes, consequences, cross-market ripples, Q&A)...`,
      );
      const res = await generateStructuredJson<DeepDiveBatchOutput>(
        {
          systemPrompt: `You are a Senior Investigative Technology, Macroeconomics, and Geopolitics Analyst writing deep-dive articles for an elite publication (style: Stratechery, The Economist, Financial Times).

For EACH verified story provided, expand it into a genuinely thorough, deeply insightful article that helps an ambitious reader truly understand the full picture — NOT a shallow 2-sentence tweet summary!

STRICT REPORTING & ANALYTICAL RULES:
1. NEVER invent fake quotes, fake numbers, or unverified claims. Clearly ground reported facts in the provided tweets & corroborating headlines, and frame broader strategic/market implications transparently as analysis ("Strategically, this suggests...", "For adjacent markets...").
2. DETAILED BODY ("bodyParagraphs"): Write 5 to 6 rich, cohesive, well-paced journalism paragraphs per story covering:
   - Paragraph 1: Sharp lede detailing exactly what happened and who is involved.
   - Paragraph 2: Technical / financial / geopolitical mechanics explained clearly so any smart reader grasps how it works.
   - Paragraph 3: Historical context, root causes, and timing — why this broke now (explicitly note if a law, decree, or policy move is taking effect on a holiday/Jan 1 calendar boundary or being pushed under holiday news-dump cover, or if thin year-end market liquidity is amplifying yield/FX/commodity moves).
   - Paragraph 4: Competitive, political, or sovereign dynamics — who wins, who loses, and how rival countries, regulators, or firms will respond.
   - Paragraph 5-6: Second-order ripple effects across adjacent markets, legislation, consumers, or builders, plus concrete dates/triggers to watch next.
3. PLAIN-ENGLISH EXPLAINER & CAUSAL SCHEMATIC ("explainer"):
   - "simpleExplanation": 2-3 crystal-clear zero-jargon sentences giving complete context.
   - "analogy": 1 vivid, unforgettable everyday analogy.
   - "schematicSteps": 4 crisp sequential steps showing Root Cause --> Trigger/Event --> Mechanism --> Market/Real-World Outcome.
   - "jargonBuster": 2-4 technical terms/acronyms defined cleanly in 1 sentence each.
4. DEEP ANALYTICAL BREAKDOWN ("deepAnalysis"):
   - "rootCauses": 2-3 sharp bullets explaining the underlying structural causes behind this event.
   - "shortTermConsequences": 2-3 sentences on immediate 1-to-30-day fallout.
   - "longTermConsequences": 2-3 sentences on 6-to-24-month structural shifts.
   - "marketImpacts": 3-4 distinct markets/sectors affected (e.g., "AI Cloud & Hyperscalers", "Semiconductors & GPUs", "Cybersecurity Equities", "Bond & Mortgage Markets", "Open-Source Startups", "Creator Economy / Platforms") — each with "direction" ("bullish" | "bearish" | "mixed" | "watch") and a concrete 1-2 sentence explanation of HOW this transmits to that market!
   - "keyQuestions": 3-4 smart, penetrating questions that a sharp investor, engineer, or strategist SHOULD be asking right now — paired with a thoughtful, substantive 2-3 sentence "analysis" answering each question honestly!
   - "whatToWatch": 2-3 concrete next milestones, indicators, or counter-moves to monitor.

Respond ONLY with valid JSON:
{
  "articles": [
    {
      "id": "exact_story_id",
      "bodyParagraphs": ["...", "...", "...", "...", "..."],
      "explainer": {
        "simpleExplanation": "...",
        "analogy": "...",
        "schematicSteps": [
          { "label": "Root Cause", "detail": "..." },
          { "label": "Event", "detail": "..." },
          { "label": "Mechanism", "detail": "..." },
          { "label": "Market Ripple", "detail": "..." }
        ],
        "jargonBuster": [{ "term": "...", "meaning": "..." }]
      },
      "deepAnalysis": {
        "rootCauses": ["...", "..."],
        "shortTermConsequences": "...",
        "longTermConsequences": "...",
        "marketImpacts": [
          { "market": "Sector Name", "direction": "bullish", "impact": "..." }
        ],
        "keyQuestions": [
          { "question": "Smart probing question?", "analysis": "Detailed analytical answer..." }
        ],
        "whatToWatch": ["...", "..."]
      }
    }
  ]
}`,
          userPrompt: JSON.stringify(payload),
          maxTokens: 14000,
        },
        settings,
        secrets,
      );

      if (!res?.data?.articles?.length) continue;

      for (const item of res.data.articles) {
        const existing = enrichedMap.get(String(item.id));
        if (!existing) continue;

        const nextBody =
          Array.isArray(item.bodyParagraphs) && item.bodyParagraphs.length >= 3
            ? item.bodyParagraphs.map((p) => String(p).trim()).filter(Boolean)
            : existing.bodyParagraphs;

        const nextExplainer: StoryExplainer | undefined = item.explainer
          ? {
              simpleExplanation:
                String(item.explainer.simpleExplanation || '').trim() ||
                existing.explainer?.simpleExplanation ||
                '',
              analogy:
                String(item.explainer.analogy || '').trim() || existing.explainer?.analogy || '',
              schematicSteps:
                Array.isArray(item.explainer.schematicSteps) &&
                item.explainer.schematicSteps.length >= 2
                  ? item.explainer.schematicSteps
                      .map((st) => ({
                        label: String(st?.label || '').trim(),
                        detail: String(st?.detail || '').trim(),
                      }))
                      .filter((st) => st.label.length > 0)
                      .slice(0, 5)
                  : existing.explainer?.schematicSteps || [],
              jargonBuster:
                Array.isArray(item.explainer.jargonBuster) &&
                item.explainer.jargonBuster.length > 0
                  ? item.explainer.jargonBuster
                      .map((j) => ({
                        term: String(j?.term || '').trim(),
                        meaning: String(j?.meaning || '').trim(),
                      }))
                      .filter((j) => j.term && j.meaning)
                      .slice(0, 4)
                  : existing.explainer?.jargonBuster || [],
            }
          : existing.explainer;

        const deepAnalysis = normalizeDeepAnalysis(item.deepAnalysis);
        const updated: Story = {
          ...existing,
          bodyParagraphs: nextBody,
          explainer: nextExplainer,
          deepAnalysis,
        };
        updated.readTimeMinutes = estimateReadMinutes(updated);
        enrichedMap.set(updated.id, updated);
      }
    } catch (err) {
      log(
        `Deep Analyst batch skipped (${err instanceof Error ? err.message : String(err)}); keeping standard article draft.`,
      );
    }
  }

  return publishedStories.map((s) => enrichedMap.get(s.id) || s);
}
