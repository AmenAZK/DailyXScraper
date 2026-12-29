import {
  BotSettings,
  Edition,
  EditionTranslation,
  MarketImpactItem,
  Story,
  StoryDeepAnalysis,
  StoryExplainer,
  StoryTranslation,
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
  };
}

/**
 * Translates the edition briefing and all deep-dive stories (including analogies,
 * visual schematics, root causes, consequences, cross-market impacts, and Q&As)
 * into natural French in compact 3-story batches so deep articles never truncate.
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
  for (let i = 0; i < allStories.length; i += BATCH_SIZE) {
    const batch = allStories.slice(i, i + BATCH_SIZE);
    const includeEdition = i === 0;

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
        deepAnalysis: s.deepAnalysis,
      })),
    };

    try {
      log(
        `Translating stories ${i + 1}–${Math.min(i + BATCH_SIZE, allStories.length)}/${allStories.length} into journalistic French...`,
      );
      const result = await generateStructuredJson<FrenchBatchOutput>(
        {
          systemPrompt: `You are the French Managing Editor for a prestigious tech, AI, macroeconomics, and geopolitics broadsheet newspaper (style: Le Monde / Les Échos).
Translate the provided English journalism content into natural, crisp, idiomatic French.

RULES:
1. Preserve exact story "id" values, "@handles", proper names (OpenAI, Claude, Gemini, NVIDIA, VRAM, Fed), and "direction" enum values ("bullish" | "bearish" | "mixed" | "watch") EXACTLY as given!
2. Adapt analogies so they sound natural and vivid in French.
3. Keep schematicSteps labels short (2-5 words) so visual flow arrows (Étape 1 --> Étape 2 --> Étape 3) stay crisp.
4. Translate all deepAnalysis fields (rootCauses, shortTermConsequences, longTermConsequences, marketImpacts, keyQuestions, whatToWatch) completely and accurately.
5. Return ONLY valid JSON matching the exact input keys (${includeEdition ? '"edition" and "stories"' : '"stories"'}).`,
          userPrompt: JSON.stringify(inputPayload),
          maxTokens: 15000,
        },
        settings,
        secrets,
      );

      if (!result?.data) {
        if (i === 0) log('Skipping French translation (no LLM provider configured).');
        break;
      }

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
        `French translation batch skipped (${err instanceof Error ? err.message : String(err)}).`,
      );
    }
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
