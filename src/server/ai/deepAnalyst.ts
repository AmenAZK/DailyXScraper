import {
  ActionStep,
  AnalystQuestion,
  BotSettings,
  MarketImpactItem,
  MarketIndicator,
  PolicyDiffRow,
  RawTweet,
  Story,
  StoryDeepAnalysis,
  StoryExplainer,
  TimelineMilestone,
} from '../../shared/types.js';
import { RuntimeSecrets } from '../config.js';
import {
  formatMarketContextForPrompt,
  resolveStoryChartFromMarketData,
} from '../scrapers/marketDataScraper.js';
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
      historicalTimeline?: Array<{ date?: string; event?: string }>;
      historicalParallel?: string;
      policyDiff?: Array<{
        dimension?: string;
        before?: string;
        after?: string;
        effectiveDate?: string;
        whoIsAffected?: string;
      }>;
      localImpact?: string;
      chartHint?: {
        symbol?: string;
        title?: string;
        interpretation?: string;
        keyLevelNote?: string;
      };
      actionPlaybook?: Array<{
        horizon?: 'immediate' | 'this_week' | 'this_month' | 'watch';
        type?: 'market' | 'legal_tax' | 'strategy' | 'monitor';
        action?: string;
        trigger?: string;
        tickers?: string[];
      }>;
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
    story.deepAnalysis?.historicalParallel || '',
    story.deepAnalysis?.localImpact || '',
    ...(story.deepAnalysis?.keyQuestions || []).map((q) => `${q.question} ${q.analysis}`),
  ];
  const words = parts.join(' ').split(/\s+/).filter(Boolean).length;
  return Math.max(2, Math.min(12, Math.ceil(words / 190)));
}

function normalizeDeepAnalysis(
  story: Story,
  raw: DeepDiveBatchOutput['articles'][number]['deepAnalysis'],
  marketPulse: MarketIndicator[],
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

  const historicalTimeline: TimelineMilestone[] = Array.isArray(raw.historicalTimeline)
    ? raw.historicalTimeline
        .map((m) => ({
          date: String(m?.date || '').trim(),
          event: String(m?.event || '').trim(),
        }))
        .filter((m) => m.date && m.event)
        .slice(0, 5)
    : [];

  const historicalParallel = String(raw.historicalParallel || '').trim() || undefined;

  const policyDiff: PolicyDiffRow[] = Array.isArray(raw.policyDiff)
    ? raw.policyDiff
        .map((row) => ({
          dimension: String(row?.dimension || '').trim(),
          before: String(row?.before || '').trim(),
          after: String(row?.after || '').trim(),
          effectiveDate: String(row?.effectiveDate || '').trim() || undefined,
          whoIsAffected: String(row?.whoIsAffected || '').trim() || undefined,
        }))
        .filter((row) => row.dimension && row.before && row.after)
        .slice(0, 4)
    : [];

  const localImpact = String(raw.localImpact || '').trim() || undefined;

  const actionPlaybook: ActionStep[] = Array.isArray(raw.actionPlaybook)
    ? raw.actionPlaybook
        .map((step) => {
          const horizon =
            step?.horizon === 'immediate' ||
            step?.horizon === 'this_week' ||
            step?.horizon === 'this_month' ||
            step?.horizon === 'watch'
              ? step.horizon
              : 'this_week';
          const type =
            step?.type === 'market' ||
            step?.type === 'legal_tax' ||
            step?.type === 'strategy' ||
            step?.type === 'monitor'
              ? step.type
              : 'monitor';
          const tickers = Array.isArray(step?.tickers)
            ? step.tickers
                .map((tk) => String(tk).trim().toUpperCase())
                .filter((tk) => tk.length >= 1 && tk.length <= 16)
                .slice(0, 4)
            : undefined;
          return {
            horizon: horizon as ActionStep['horizon'],
            type: type as ActionStep['type'],
            action: String(step?.action || '').trim(),
            trigger: String(step?.trigger || '').trim() || undefined,
            tickers: tickers && tickers.length > 0 ? tickers : undefined,
          };
        })
        .filter((s) => s.action.length > 0)
        .slice(0, 4)
    : [];

  const chart = resolveStoryChartFromMarketData(story, marketPulse, raw.chartHint);

  if (
    rootCauses.length === 0 &&
    !shortTermConsequences &&
    marketImpacts.length === 0 &&
    keyQuestions.length === 0 &&
    actionPlaybook.length === 0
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
    ...(historicalTimeline.length > 0 ? { historicalTimeline } : {}),
    ...(historicalParallel ? { historicalParallel } : {}),
    ...(policyDiff.length > 0 ? { policyDiff } : {}),
    ...(localImpact ? { localImpact } : {}),
    ...(chart ? { chart } : {}),
    ...(actionPlaybook.length > 0 ? { actionPlaybook } : {}),
  };
}

/**
 * Enriches verified stories IN PARALLEL batches (concurrency=3 -> ~3x faster!) so every published
 * article delivers true learning + fast-action intelligence: 5-6 detailed paragraphs, historical
 * timeline & parallel, Before/After policy diff, France/EU local impact, real market chart
 * interpretation, causal schematic, inline-ready glossary, and a concrete Action Playbook.
 */
export async function enrichStoriesWithDeepAnalysis(
  publishedStories: Story[],
  tweets: RawTweet[],
  settings: BotSettings,
  secrets: RuntimeSecrets,
  log: LogFn,
  marketPulse: MarketIndicator[] = [],
): Promise<Story[]> {
  if (publishedStories.length === 0) return publishedStories;

  const tweetMap = new Map(tweets.map((t) => [t.id, t]));
  const enrichedMap = new Map<string, Story>(publishedStories.map((s) => [s.id, s]));
  const marketBlock = formatMarketContextForPrompt(marketPulse);
  const homeCountry = (settings.homeCountry || 'FR').toUpperCase();

  const BATCH_SIZE = 3;
  const batches: Array<{ startIdx: number; items: Story[] }> = [];
  for (let i = 0; i < publishedStories.length; i += BATCH_SIZE) {
    batches.push({ startIdx: i, items: publishedStories.slice(i, i + BATCH_SIZE) });
  }

  const processBatch = async (batchObj: { startIdx: number; items: Story[] }) => {
    const { startIdx, items: batch } = batchObj;
    const payload = batch.map((s) => {
      const srcTweets = s.sourceTweetIds
        .map((id) => tweetMap.get(id))
        .filter((t): t is RawTweet => Boolean(t))
        .map((t) => ({
          source: t.source,
          handle: `@${t.authorHandle}`,
          author: t.authorName,
          text: t.text.slice(0, 650),
          likes: t.likes,
          reposts: t.reposts,
        }));
      return {
        id: s.id,
        headline: s.headline,
        dek: s.dek,
        category: s.category,
        scope: s.scope || 'international',
        currentBody: s.bodyParagraphs,
        verificationStatus: s.verificationStatus,
        verificationSummary: s.verificationSummary,
        corroboratingHeadlines: (s.verificationSources || [])
          .slice(0, 4)
          .map((v) => `${v.outlet}: ${v.title}`),
        sourceSignals: srcTweets,
      };
    });

    try {
      log(
        `Deep Analyst expanding stories ${startIdx + 1}–${Math.min(startIdx + BATCH_SIZE, publishedStories.length)} of ${publishedStories.length} (history, diffs, charts, France impact & fast-action playbook)...`,
      );
      const res = await generateStructuredJson<DeepDiveBatchOutput>(
        {
          systemPrompt: `You are a Senior Investigative Macroeconomics, Policy, Geopolitics & Technology Analyst writing ultra-clear, learn-and-act intelligence briefs (style: Stratechery + Financial Times + institutional desk memo).

LIVE VERIFIED MARKET BENCHMARKS AVAILABLE FOR REAL CHARTS (NEVER invent numbers; pick a matching symbol ONLY from this exact list if relevant):
${marketBlock}

STRICT REPORTING, LEARNING & FAST-ACTION RULES:
1. NEVER invent fake quotes, fake numbers, or unverified claims. Ground reported facts strictly in sourceSignals, corroboratingHeadlines, and the live market benchmarks above; frame implications cleanly as analysis.
2. DETAILED BODY ("bodyParagraphs"): Write 5 rich, tight, readable journalism paragraphs per story:
   - P1: Crisp lede — exactly what happened, who acted, and key verified numbers/dates.
   - P2: Mechanics — how the law, policy, financial channel, or technology actually works.
   - P3: Historical context, root causes & timing — why now (flag holiday/Jan 1 news-dump timing or thin liquidity if relevant).
   - P4: Winners, losers & power/competitive dynamics.
   - P5: Second-order ripple effects and what happens next.
3. PLAIN-ENGLISH EXPLAINER & SCHEMATIC ("explainer"):
   - "simpleExplanation": 2-3 crystal-clear zero-jargon sentences.
   - "analogy": 1 vivid, concrete everyday analogy ("Think of it like...").
   - "schematicSteps": 4 crisp sequential steps (Root Cause --> Trigger --> Mechanism --> Outcome).
   - "jargonBuster": 3-4 exact technical, legal, or financial terms/acronyms THAT LITERALLY APPEAR inside bodyParagraphs, each defined in 1 clear sentence with intuition (so the UI can render inline clickable definitions!).
4. DEEP LEARNING & FAST-ACTION ANALYSIS ("deepAnalysis"):
   - "rootCauses": 2-3 sharp bullets explaining structural causes.
   - "historicalTimeline": 3-4 dated milestones ("YYYY" or "Mon YYYY") showing "How we got here" leading up to today.
   - "historicalParallel": 1-2 sentences naming the closest past historical precedent and how markets/policy actually resolved afterward.
   - "policyDiff": For any story involving a law, decree, regulation, tax, tariff, or institutional rule change, return 2-3 rows comparing { "dimension", "before", "after", "effectiveDate", "whoIsAffected" }. (Return [] if purely a market/tech event with no rule change.)
   - "localImpact": 1-2 concrete sentences explaining how this affects a resident/investor/builder living in **${homeCountry === 'FR' ? 'France / European Union' : homeCountry}** (e.g., French OAT yields & mortgage rates, CAC 40 / Euro purchasing power, French tax/regulation, fuel/inflation, or EU compliance).
   - "chartHint": ONLY when the story is materially about financial markets, bond yields, inflation, interest rates, currencies, commodities/energy, tariffs, crypto, or major tech equities, pick ONE matching symbol from the live benchmarks above (^FCHI, ^TNX, BZ=F, ^NDX, ^GSPC, EURUSD=X, GC=F, BTC-USD, ^VIX):
     { "symbol": "exact_symbol_from_list", "title": "Short chart title", "interpretation": "2 clear sentences teaching the reader HOW to read the current 3-month price/yield trend using the real numbers above.", "keyLevelNote": "1 crisp sentence naming the key threshold/level to watch." }
     (OMIT chartHint completely for weather alerts, pure cybersecurity incidents, or social/legal bills with no direct market benchmark!)
   - "actionPlaybook": 2-4 concrete, fast-to-execute decision steps so the reader can ACT FAST:
     * "horizon": "immediate" (24-72h) | "this_week" | "this_month" | "watch"
     * "type": "market" | "legal_tax" | "strategy" | "monitor"
     * "action": Sharp, practical action item (e.g., inspect specific exposure/hedge/rate-lock, check a Jan 1 tax/compliance threshold, audit a dependency, or position around a catalyst — framed analytically, never reckless financial promises).
     * "trigger": Concrete verifiable confirmation/invalidation level, vote date, or official milestone.
     * "tickers": Optional array of 1-3 relevant market tickers (e.g. ["US10Y", "UKOIL", "CAC40", "EURUSD", "NDX", "BTCUSD"]).
   - "shortTermConsequences": 2 sentences on immediate 1-to-30-day fallout.
   - "longTermConsequences": 2 sentences on 6-to-24-month structural shifts.
   - "marketImpacts": 3-4 affected markets/sectors with direction ("bullish" | "bearish" | "mixed" | "watch") and transmission mechanism.
   - "keyQuestions": 3 sharp probing questions + substantive 2-sentence answers.
   - "whatToWatch": 2-3 concrete upcoming catalysts/dates.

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
          { "label": "Trigger", "detail": "..." },
          { "label": "Mechanism", "detail": "..." },
          { "label": "Impact", "detail": "..." }
        ],
        "jargonBuster": [{ "term": "Exact Term", "meaning": "..." }]
      },
      "deepAnalysis": {
        "rootCauses": ["...", "..."],
        "historicalTimeline": [
          { "date": "2022", "event": "..." },
          { "date": "Dec 2026", "event": "..." }
        ],
        "historicalParallel": "...",
        "policyDiff": [
          { "dimension": "Tax / Rule", "before": "...", "after": "...", "effectiveDate": "Jan 1, 2027", "whoIsAffected": "..." }
        ],
        "localImpact": "...",
        "chartHint": {
          "symbol": "^TNX",
          "title": "US 10-Year Treasury Yield — 3-Month Trend",
          "interpretation": "...",
          "keyLevelNote": "..."
        },
        "actionPlaybook": [
          {
            "horizon": "immediate",
            "type": "market",
            "action": "...",
            "trigger": "...",
            "tickers": ["US10Y", "UKOIL"]
          }
        ],
        "shortTermConsequences": "...",
        "longTermConsequences": "...",
        "marketImpacts": [{ "market": "...", "direction": "bearish", "impact": "..." }],
        "keyQuestions": [{ "question": "...", "analysis": "..." }],
        "whatToWatch": ["...", "..."]
      }
    }
  ]
}`,
          userPrompt: JSON.stringify(payload),
          maxTokens: 16000,
        },
        settings,
        secrets,
      );

      if (!res?.data?.articles?.length) return;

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
                      .slice(0, 5)
                  : existing.explainer?.jargonBuster || [],
            }
          : existing.explainer;

        const deepAnalysis = normalizeDeepAnalysis(existing, item.deepAnalysis, marketPulse);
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
        `Deep Analyst batch ${startIdx + 1} skipped (${err instanceof Error ? err.message : String(err)}); keeping standard draft.`,
      );
    }
  };

  // Run up to 3 Deep Analyst batches concurrently for ~3x faster pipeline completion!
  const CONCURRENCY = 3;
  for (let i = 0; i < batches.length; i += CONCURRENCY) {
    await Promise.all(batches.slice(i, i + CONCURRENCY).map(processBatch));
  }

  // Ensure any story without deepAnalysis still gets a real chart if strongly market-linked
  return publishedStories.map((s) => {
    const out = enrichedMap.get(s.id) || s;
    if (out.deepAnalysis && !out.deepAnalysis.chart) {
      const autoChart = resolveStoryChartFromMarketData(out, marketPulse);
      if (autoChart) {
        return { ...out, deepAnalysis: { ...out.deepAnalysis, chart: autoChart } };
      }
    }
    return out;
  });
}
