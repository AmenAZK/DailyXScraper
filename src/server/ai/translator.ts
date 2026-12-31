import {
  ActionStep,
  BotSettings,
  Edition,
  EditionTranslation,
  MarketImpactItem,
  PolicyDiffRow,
  Story,
  StoryDeepAnalysis,
  StoryExplainer,
  StoryTranslation,
  TimelineMilestone,
} from '../../shared/types.js';
import { RuntimeSecrets } from '../config.js';
import { LogFn } from '../scrapers/playwrightScraper.js';
import { generateStructuredJson } from './llmClient.js';

interface FrenchBatchOutput {
  edition?: {
    title: string;
    executiveBrief: string;
    topThemes: string[];
    editorialNote: string;
  };
  stories: Array<{
    id: string;
    headline: string;
    dek: string;
    summary: string;
    bodyParagraphs: string[];
    whyItMatters: string;
    keyPoints: string[];
    priorityReason: string;
    verificationSummary: string;
    explainer?: StoryExplainer;
    deepAnalysis?: StoryDeepAnalysis;
  }>;
}

function normalizeTranslatedDeepAnalysis(
  raw: StoryDeepAnalysis | undefined,
  fallback: StoryDeepAnalysis | undefined,
): StoryDeepAnalysis | undefined {
  if (!raw && !fallback) return undefined;
  const src = raw || fallback!;

  const historicalTimeline: TimelineMilestone[] = Array.isArray(src.historicalTimeline)
    ? src.historicalTimeline
        .map((m) => ({
          date: String(m?.date || '').trim(),
          event: String(m?.event || '').trim(),
        }))
        .filter((m) => m.date && m.event)
    : fallback?.historicalTimeline || [];

  const policyDiff: PolicyDiffRow[] = Array.isArray(src.policyDiff)
    ? src.policyDiff
        .map((r) => ({
          dimension: String(r?.dimension || '').trim(),
          before: String(r?.before || '').trim(),
          after: String(r?.after || '').trim(),
          effectiveDate: r?.effectiveDate ? String(r.effectiveDate).trim() : undefined,
          whoIsAffected: r?.whoIsAffected ? String(r.whoIsAffected).trim() : undefined,
        }))
        .filter((r) => r.dimension && r.before && r.after)
    : fallback?.policyDiff || [];

  const actionPlaybook: ActionStep[] = Array.isArray(src.actionPlaybook)
    ? src.actionPlaybook
        .map((step, idx) => {
          const origStep = fallback?.actionPlaybook?.[idx];
          const horizon =
            step?.horizon === 'immediate' ||
            step?.horizon === 'this_week' ||
            step?.horizon === 'this_month' ||
            step?.horizon === 'watch'
              ? step.horizon
              : origStep?.horizon || 'this_week';
          const type =
            step?.type === 'market' ||
            step?.type === 'legal_tax' ||
            step?.type === 'strategy' ||
            step?.type === 'monitor'
              ? step.type
              : origStep?.type || 'monitor';
          return {
            horizon: horizon as ActionStep['horizon'],
            type: type as ActionStep['type'],
            action: String(step?.action || origStep?.action || '').trim(),
            trigger: String(step?.trigger || origStep?.trigger || '').trim() || undefined,
            tickers: origStep?.tickers || step?.tickers,
          };
        })
        .filter((s) => s.action.length > 0)
    : fallback?.actionPlaybook || [];

  // Always preserve REAL chart points, latestValue, symbol & tvSymbol from fallback while translating chart labels
  const chart = fallback?.chart
    ? {
        ...fallback.chart,
        title: String(src.chart?.title || fallback.chart.title).trim(),
        interpretation: String(
          src.chart?.interpretation || fallback.chart.interpretation,
        ).trim(),
        keyLevelNote:
          String(src.chart?.keyLevelNote || fallback.chart.keyLevelNote || '').trim() || undefined,
      }
    : undefined;

  return {
    rootCauses: Array.isArray(src.rootCauses)
      ? src.rootCauses.map(String).filter(Boolean)
      : fallback?.rootCauses || [],
    shortTermConsequences:
      String(src.shortTermConsequences || '').trim() || fallback?.shortTermConsequences || '',
    longTermConsequences:
      String(src.longTermConsequences || '').trim() || fallback?.longTermConsequences || '',
    marketImpacts: Array.isArray(src.marketImpacts)
      ? src.marketImpacts
          .map((m): MarketImpactItem => ({
            market: String(m?.market || '').trim(),
            direction:
              m?.direction === 'bullish' ||
              m?.direction === 'bearish' ||
              m?.direction === 'mixed' ||
              m?.direction === 'watch'
                ? m.direction
                : 'watch',
            impact: String(m?.impact || '').trim(),
          }))
          .filter((m) => m.market && m.impact)
      : fallback?.marketImpacts || [],
    keyQuestions: Array.isArray(src.keyQuestions)
      ? src.keyQuestions
          .map((q) => ({
            question: String(q?.question || '').trim(),
            analysis: String(q?.analysis || '').trim(),
          }))
          .filter((q) => q.question && q.analysis)
      : fallback?.keyQuestions || [],
    whatToWatch: Array.isArray(src.whatToWatch)
      ? src.whatToWatch.map(String).filter(Boolean)
      : fallback?.whatToWatch || [],
    ...(historicalTimeline.length > 0 ? { historicalTimeline } : {}),
    ...(src.historicalParallel || fallback?.historicalParallel
      ? {
          historicalParallel: String(
            src.historicalParallel || fallback?.historicalParallel || '',
          ).trim(),
        }
      : {}),
    ...(policyDiff.length > 0 ? { policyDiff } : {}),
    ...(src.localImpact || fallback?.localImpact
      ? { localImpact: String(src.localImpact || fallback?.localImpact || '').trim() }
      : {}),
    ...(chart ? { chart } : {}),
    ...(actionPlaybook.length > 0 ? { actionPlaybook } : {}),
  };
}

/**
 * Translates the edition briefing and all deep-dive stories into natural French
 * in PARALLEL batches (concurrency=3 -> ~3x faster!).
 */
export async function translateEditionToFrench(
  edition: Edition,
  publishedStories: Story[],
  rejectedStories: Story[],
  settings: BotSettings,
  secrets: RuntimeSecrets,
  log: LogFn,
): Promise<{
  edition: Edition;
  publishedStories: Story[];
  rejectedStories: Story[];
}> {
  const allStories = [...publishedStories, ...rejectedStories];
  if (allStories.length === 0) {
    return { edition, publishedStories, rejectedStories };
  }

  let editionFr: EditionTranslation | undefined;
  const storyFrMap = new Map<string, StoryTranslation>();
  let lastProvider = '';

  const BATCH_SIZE = 2;
  const batches: Array<{ startIdx: number; items: Story[] }> = [];
  for (let i = 0; i < allStories.length; i += BATCH_SIZE) {
    batches.push({ startIdx: i, items: allStories.slice(i, i + BATCH_SIZE) });
  }

  const processBatch = async (batchObj: { startIdx: number; items: Story[] }) => {
    const { startIdx, items: batch } = batchObj;
    const includeEdition = startIdx === 0;

    // Strip heavy numeric chart points array from LLM translation payload (re-attached from real data!)
    const stripChartPoints = (deep?: StoryDeepAnalysis) => {
      if (!deep) return undefined;
      if (!deep.chart) return deep;
      return {
        ...deep,
        chart: {
          title: deep.chart.title,
          interpretation: deep.chart.interpretation,
          keyLevelNote: deep.chart.keyLevelNote,
        },
      };
    };

    const inputPayload: Record<string, unknown> = {
      ...(includeEdition
        ? {
            edition: {
              title: edition.title,
              executiveBrief: edition.executiveBrief,
              topThemes: edition.topThemes,
              editorialNote: edition.editorialNote,
            },
          }
        : {}),
      stories: batch.map((s) => ({
        id: s.id,
        headline: s.headline,
        dek: s.dek,
        summary: s.summary,
        bodyParagraphs: s.bodyParagraphs,
        whyItMatters: s.whyItMatters,
        keyPoints: s.keyPoints,
        priorityReason: s.priorityReason,
        verificationSummary: s.verificationSummary,
        explainer: s.explainer,
        deepAnalysis: stripChartPoints(s.deepAnalysis),
      })),
    };

    try {
      log(
        `Translating stories ${startIdx + 1}–${Math.min(startIdx + BATCH_SIZE, allStories.length)}/${allStories.length} into journalistic French...`,
      );
      const result = await generateStructuredJson<FrenchBatchOutput>(
        {
          systemPrompt: `You are the French Managing Editor for a prestigious macroeconomics, law/policy, geopolitics, and AI broadsheet newspaper (style: Le Monde / Les Échos).
Translate the provided English journalism content into natural, crisp, idiomatic French.

RULES:
1. Preserve exact story "id" values, "@handles", tickers, proper names (OpenAI, Claude, Gemini, NVIDIA, Fed, BCE, OAT, CAC 40), and enum values ("bullish"|"bearish"|"mixed"|"watch", "immediate"|"this_week"|"this_month"|"watch", "market"|"legal_tax"|"strategy"|"monitor") EXACTLY as given!
2. Adapt analogies so they sound natural and vivid in French.
3. Keep schematicSteps labels short (2-5 words).
4. Translate ALL deepAnalysis fields completely (rootCauses, historicalTimeline, historicalParallel, policyDiff, localImpact, chart.title/interpretation/keyLevelNote, actionPlaybook, shortTermConsequences, longTermConsequences, marketImpacts, keyQuestions, whatToWatch).
5. Return ONLY valid JSON matching the exact input keys (${includeEdition ? '"edition" and "stories"' : '"stories"'}).`,
          userPrompt: JSON.stringify(inputPayload),
          maxTokens: 15000,
        },
        settings,
        secrets,
      );

      if (!result?.data) return;
      lastProvider = result.providerLabel;

      if (includeEdition && result.data.edition) {
        editionFr = {
          title: String(result.data.edition.title || edition.title).trim(),
          executiveBrief: String(
            result.data.edition.executiveBrief || edition.executiveBrief,
          ).trim(),
          topThemes: Array.isArray(result.data.edition.topThemes)
            ? result.data.edition.topThemes.map(String)
            : edition.topThemes,
          editorialNote: String(
            result.data.edition.editorialNote || edition.editorialNote,
          ).trim(),
        };
      }

      const originalById = new Map(batch.map((s) => [s.id, s]));
      if (Array.isArray(result.data.stories)) {
        for (const item of result.data.stories) {
          if (!item?.id) continue;
          const orig = originalById.get(String(item.id));
          storyFrMap.set(String(item.id), {
            headline: String(item.headline || '').trim(),
            dek: String(item.dek || '').trim(),
            summary: String(item.summary || '').trim(),
            bodyParagraphs: Array.isArray(item.bodyParagraphs)
              ? item.bodyParagraphs.map(String).filter(Boolean)
              : [],
            whyItMatters: String(item.whyItMatters || '').trim(),
            keyPoints: Array.isArray(item.keyPoints)
              ? item.keyPoints.map(String).filter(Boolean)
              : [],
            priorityReason: String(item.priorityReason || '').trim(),
            verificationSummary: String(item.verificationSummary || '').trim(),
            explainer: item.explainer
              ? {
                  simpleExplanation: String(item.explainer.simpleExplanation || '').trim(),
                  analogy: String(item.explainer.analogy || '').trim(),
                  schematicSteps: Array.isArray(item.explainer.schematicSteps)
                    ? item.explainer.schematicSteps
                        .map((st) => ({
                          label: String(st?.label || '').trim(),
                          detail: String(st?.detail || '').trim(),
                        }))
                        .filter((st) => st.label.length > 0)
                    : [],
                  jargonBuster: Array.isArray(item.explainer.jargonBuster)
                    ? item.explainer.jargonBuster
                        .map((j) => ({
                          term: String(j?.term || '').trim(),
                          meaning: String(j?.meaning || '').trim(),
                        }))
                        .filter((j) => j.term.length > 0 && j.meaning.length > 0)
                    : [],
                }
              : undefined,
            deepAnalysis: normalizeTranslatedDeepAnalysis(item.deepAnalysis, orig?.deepAnalysis),
          });
        }
      }
    } catch (err) {
      log(
        `French translation batch ${startIdx + 1} skipped (${err instanceof Error ? err.message : String(err)}).`,
      );
    }
  };

  // Run up to 3 translation batches concurrently
  const CONCURRENCY = 3;
  for (let i = 0; i < batches.length; i += CONCURRENCY) {
    await Promise.all(batches.slice(i, i + CONCURRENCY).map(processBatch));
  }

  const attachFr = (s: Story): Story => {
    const fr = storyFrMap.get(s.id);
    if (!fr || !fr.headline) return s;
    return {
      ...s,
      translations: {
        ...s.translations,
        fr,
      },
    };
  };

  if (storyFrMap.size > 0) {
    log(
      `French edition ready (${lastProvider}): translated ${storyFrMap.size}/${allStories.length} deep stories.`,
    );
  }

  return {
    edition: editionFr
      ? { ...edition, translations: { ...edition.translations, fr: editionFr } }
      : edition,
    publishedStories: publishedStories.map(attachFr),
    rejectedStories: rejectedStories.map(attachFr),
  };
}
