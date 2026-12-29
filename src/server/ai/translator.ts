import {
  BotSettings,
  Edition,
  EditionTranslation,
  Story,
  StoryExplainer,
  StoryTranslation,
} from '../../shared/types.js';
import { RuntimeSecrets } from '../config.js';
import { LogFn } from '../scrapers/playwrightScraper.js';
import { generateStructuredJson } from './llmClient.js';

interface FrenchTranslationOutput {
  edition: {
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
  }>;
}

/**
 * Translates the verified edition & stories (including analogies, visual schematic steps,
 * jargon buster, priority reasons, and fact-check notes) into natural broadsheet French
 * in ONE single fast Gemini call ($0 on free tier).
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

  const inputPayload = {
    edition: {
      title: edition.title,
      executiveBrief: edition.executiveBrief,
      topThemes: edition.topThemes,
      editorialNote: edition.editorialNote,
    },
    stories: allStories.map((s) => ({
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
    })),
  };

  try {
    log(`Translating ${allStories.length} stories + edition brief into journalistic French...`);
    const result = await generateStructuredJson<FrenchTranslationOutput>(
      {
        systemPrompt: `You are the French Managing Editor for a prestigious tech, AI, economics, and geopolitics broadsheet newspaper (style: Le Monde / Les Échos).
Translate the provided English journalism edition and every story into natural, crisp, idiomatic French.

RULES:
1. Keep exact story "id" values, "@handles", company/model names (OpenAI, Claude, Gemini, NVIDIA, VRAM, etc.), and numbers accurate.
2. Adapt analogies so they read naturally in French (never robotic literal translations).
3. Keep schematicSteps labels short (2-5 words) and crisp so visual flow arrows (Étape 1 --> Étape 2 --> Étape 3) look clean.
4. Translate jargonBuster explanations into super accessible French.
5. Return ONLY valid JSON with the EXACT same structure:
{
  "edition": {
    "title": "...",
    "executiveBrief": "...",
    "topThemes": ["..."],
    "editorialNote": "..."
  },
  "stories": [
    {
      "id": "exact_story_id",
      "headline": "...",
      "dek": "...",
      "summary": "...",
      "bodyParagraphs": ["..."],
      "whyItMatters": "...",
      "keyPoints": ["..."],
      "priorityReason": "...",
      "verificationSummary": "...",
      "explainer": {
        "simpleExplanation": "...",
        "analogy": "...",
        "schematicSteps": [{ "label": "...", "detail": "..." }],
        "jargonBuster": [{ "term": "...", "meaning": "..." }]
      }
    }
  ]
}`,
        userPrompt: JSON.stringify(inputPayload),
        maxTokens: 14000,
      },
      settings,
      secrets,
    );

    if (!result?.data) {
      log('Skipping French translation (no LLM provider configured).');
      return { edition, publishedStories, rejectedStories };
    }

    const edFr: EditionTranslation | undefined = result.data.edition
      ? {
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
        }
      : undefined;

    const storyFrMap = new Map<string, StoryTranslation>();
    if (Array.isArray(result.data.stories)) {
      for (const item of result.data.stories) {
        if (!item?.id) continue;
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
        });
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

    log(
      `French edition ready (${result.providerLabel}): translated ${storyFrMap.size}/${allStories.length} stories.`,
    );

    return {
      edition: edFr
        ? { ...edition, translations: { ...edition.translations, fr: edFr } }
        : edition,
      publishedStories: publishedStories.map(attachFr),
      rejectedStories: rejectedStories.map(attachFr),
    };
  } catch (err) {
    log(
      `French translation skipped (${err instanceof Error ? err.message : String(err)}); English edition still publishing normally.`,
    );
    return { edition, publishedStories, rejectedStories };
  }
}
