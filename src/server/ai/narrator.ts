import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Edition, Story } from '../../shared/types.js';
import { DATA_DIR, RuntimeSecrets, ensureDataDir } from '../config.js';
import { LogFn } from '../scrapers/playwrightScraper.js';

const execFileAsync = promisify(execFile);

export const AUDIO_DIR = path.join(DATA_DIR, 'audio');

function ensureAudioDir(): void {
  ensureDataDir();
  if (!fs.existsSync(AUDIO_DIR)) {
    fs.mkdirSync(AUDIO_DIR, { recursive: true });
  }
}

function cleanForSpeech(text: string): string {
  return text
    .replace(/https?:\/\/\S+/g, '')
    .replace(/@([A-Za-z0-9_]+)/g, '$1')
    .replace(/[#*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildStoryScript(story: Story, lang: 'en' | 'fr'): string {
  const fr = lang === 'fr' ? story.translations?.fr : undefined;
  const headline = fr?.headline || story.headline;
  const dek = fr?.dek || story.dek;
  const why = fr?.whyItMatters || story.whyItMatters;
  const explainer = fr?.explainer || story.explainer;
  const paragraphs = fr?.bodyParagraphs?.length ? fr.bodyParagraphs : story.bodyParagraphs;
  const deep = fr?.deepAnalysis || story.deepAnalysis;

  const sections: string[] = [];
  sections.push(headline);
  if (dek) sections.push(dek);

  if (explainer?.simpleExplanation) {
    sections.push(
      lang === 'fr'
        ? `En termes simples : ${explainer.simpleExplanation}`
        : `In plain English: ${explainer.simpleExplanation}`,
    );
  }
  if (explainer?.analogy) {
    sections.push(explainer.analogy);
  }

  // Main deep reporting paragraphs (keep under ~3,200 chars for smooth single-take studio delivery)
  const mainBody = paragraphs.slice(0, 6).join('\n\n');
  if (mainBody) sections.push(mainBody);

  if (why) {
    sections.push(
      lang === 'fr' ? `Pourquoi c'est important : ${why}` : `Why it matters: ${why}`,
    );
  }

  if (deep?.shortTermConsequences) {
    sections.push(
      lang === 'fr'
        ? `À court terme : ${deep.shortTermConsequences}`
        : `In the short term: ${deep.shortTermConsequences}`,
    );
  }

  if (deep?.marketImpacts?.length) {
    const topRipples = deep.marketImpacts
      .slice(0, 2)
      .map((m) => `${m.market} : ${m.impact}`)
      .join(' ');
    sections.push(
      lang === 'fr'
        ? `Impacts sur les marchés : ${topRipples}`
        : `Across adjacent markets: ${topRipples}`,
    );
  }

  if (deep?.keyQuestions?.length) {
    const q1 = deep.keyQuestions[0];
    sections.push(
      lang === 'fr'
        ? `La question clé à se poser : ${q1.question} ${q1.analysis}`
        : `The key question to ask: ${q1.question} ${q1.analysis}`,
    );
  }

  const joined = sections.map(cleanForSpeech).filter(Boolean).join('\n\n');
  // Keep script cleanly within Gemini TTS sweet spot (~2.5-3.5 minutes of rich narration)
  return joined.slice(0, 3600);
}

function buildBriefingScript(edition: Edition, stories: Story[], lang: 'en' | 'fr'): string {
  const edFr = lang === 'fr' ? edition.translations?.fr : undefined;
  const title = edFr?.title || edition.title;
  const brief = edFr?.executiveBrief || edition.executiveBrief;

  const topHeadlines = stories.slice(0, 4).map((s, idx) => {
    const h = lang === 'fr' ? s.translations?.fr?.headline || s.headline : s.headline;
    return lang === 'fr' ? `Numéro ${idx + 1} : ${h}.` : `Number ${idx + 1}: ${h}.`;
  });

  if (lang === 'fr') {
    return cleanForSpeech(
      `Bienvenue dans The Daily Signal, votre briefing audio du jour. ${title}. ${brief} Voici vos priorités de lecture aujourd'hui. ${topHeadlines.join(' ')}`,
    ).slice(0, 2400);
  }

  return cleanForSpeech(
    `Welcome to The Daily Signal, your daily audio briefing. ${title}. ${brief} Here are your top priority stories to read today. ${topHeadlines.join(' ')}`,
  ).slice(0, 2400);
}

interface TtsAudioPayload {
  buffer: Buffer;
  mimeType: string;
  usedModel: string;
}

async function callGeminiTtsOnce(
  script: string,
  lang: 'en' | 'fr',
  apiKey: string,
  model: string,
): Promise<TtsAudioPayload> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const voiceName = lang === 'fr' ? 'Aoede' : 'Charon';
  const direction =
    lang === 'fr'
      ? 'Lis ce dossier journalistique à voix haute comme un narrateur de livre audio professionnel, calme, chaleureux et captivant (style France Culture ou Audible), en français naturel et fluide, avec un rythme posé et de courtes pauses entre les paragraphes. Ne rajoute aucun commentaire hors du texte :'
      : 'Read the following journalism report aloud like a seasoned, warm, calm audiobook narrator (style: The Economist or Audible nonfiction). Use natural broadcast pacing, clear articulation, and subtle pauses between paragraphs. Read only the script verbatim:';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90_000);

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [{ text: `${direction}\n\n${script}` }],
          },
        ],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName,
              },
            },
          },
        },
      }),
    });

    const json = (await res.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }>;
        };
      }>;
      error?: { message?: string };
    };

    if (!res.ok || json.error) {
      throw new Error(`Gemini TTS error (${model}): ${json.error?.message || res.statusText}`);
    }

    const inline = json.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)
      ?.inlineData;
    if (!inline?.data) {
      throw new Error(`Gemini TTS (${model}) returned no audio data.`);
    }

    return {
      buffer: Buffer.from(inline.data, 'base64'),
      mimeType: inline.mimeType || 'audio/wav',
      usedModel: model,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function generateStudioTts(
  script: string,
  lang: 'en' | 'fr',
  apiKey: string,
): Promise<TtsAudioPayload> {
  const models = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts', 'gemini-2.5-flash-preview-tts'];
  let lastErr: unknown = null;

  for (let i = 0; i < models.length; i++) {
    try {
      return await callGeminiTtsOnce(script, lang, apiKey, models[i]);
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 1500 + i * 1000));
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

function wrapPcmAsWav(pcm: Buffer, sampleRate = 24000, channels = 1, bitsPerSample = 16): Buffer {
  const header = Buffer.alloc(44);
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function estimateWavDurationSec(wavBuffer: Buffer): number {
  if (wavBuffer.length < 44) return 0;
  const byteRate = wavBuffer.readUInt32LE(28) || 48000;
  const dataBytes = Math.max(0, wavBuffer.length - 44);
  return Math.max(1, Math.round(dataBytes / byteRate));
}

async function encodeToBroadcastMp3(
  payload: TtsAudioPayload,
  outputBaseName: string,
): Promise<{ fileName: string; durationSec: number }> {
  ensureAudioDir();
  const isRawPcm = payload.mimeType.toLowerCase().includes('pcm') || payload.mimeType.toLowerCase().includes('l16');
  const wavBuf = isRawPcm ? wrapPcmAsWav(payload.buffer, 24000, 1, 16) : payload.buffer;
  const durationSec = estimateWavDurationSec(wavBuf);

  const tmpWavPath = path.join(AUDIO_DIR, `${outputBaseName}.tmp.wav`);
  const mp3FileName = `${outputBaseName}.mp3`;
  const mp3Path = path.join(AUDIO_DIR, mp3FileName);

  fs.writeFileSync(tmpWavPath, wavBuf);

  try {
    // Broadcast voice warmth + crisp 64kbps mono MP3 (~480 KB per minute)
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-i',
        tmpWavPath,
        '-af',
        'highpass=f=70,dynaudnorm=f=150:g=15',
        '-ac',
        '1',
        '-ar',
        '24000',
        '-b:a',
        '64k',
        mp3Path,
      ],
      { timeout: 45_000 },
    );
    fs.unlinkSync(tmpWavPath);
    return { fileName: mp3FileName, durationSec };
  } catch {
    // Fallback to WAV cleanly if ffmpeg is unavailable on a machine
    const wavFileName = `${outputBaseName}.wav`;
    const wavPath = path.join(AUDIO_DIR, wavFileName);
    fs.renameSync(tmpWavPath, wavPath);
    return { fileName: wavFileName, durationSec };
  }
}

/**
 * Generates studio audiobook MP3 narrations (EN + FR) for the Daily Briefing
 * and top verified stories using Gemini Native TTS ($0 on free tier).
 */
export async function generateEditionAudiobooks(
  edition: Edition,
  publishedStories: Story[],
  secrets: RuntimeSecrets,
  log: LogFn,
): Promise<{ edition: Edition; publishedStories: Story[] }> {
  if (!secrets.geminiApiKey) {
    log('Skipping studio audiobook narration (no GEMINI_API_KEY configured).');
    return { edition, publishedStories };
  }

  ensureAudioDir();
  const updatedEdition: Edition = { ...edition };
  const updatedStories: Story[] = publishedStories.map((s) => ({ ...s }));

  // 1. Daily Executive Audio Briefing (EN + FR)
  for (const lang of ['en', 'fr'] as const) {
    if (lang === 'fr' && !edition.translations?.fr?.executiveBrief) continue;
    try {
      const baseName = `briefing-${edition.date}-${lang}`;
      const script = buildBriefingScript(updatedEdition, updatedStories, lang);
      log(`Narrating Daily Audio Briefing (${lang.toUpperCase()}) with Gemini Studio TTS...`);
      const tts = await generateStudioTts(script, lang, secrets.geminiApiKey);
      const { fileName, durationSec } = await encodeToBroadcastMp3(tts, baseName);
      if (lang === 'en') {
        updatedEdition.audioUrlEn = `./audio/${fileName}`;
        updatedEdition.audioDurationSec = durationSec;
      } else {
        updatedEdition.audioUrlFr = `./audio/${fileName}`;
      }
      log(`Daily Briefing (${lang.toUpperCase()}) ready (${durationSec}s via ${tts.usedModel}).`);
      await new Promise((r) => setTimeout(r, 1000));
    } catch (err) {
      log(
        `Daily Briefing audio (${lang.toUpperCase()}) skipped: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // 2. Top 6 Verified Stories (EN + FR studio audiobooks)
  const MAX_AUDIO_STORIES = Math.min(6, updatedStories.length);
  for (let i = 0; i < MAX_AUDIO_STORIES; i++) {
    const story = updatedStories[i];
    for (const lang of ['en', 'fr'] as const) {
      if (lang === 'fr' && !story.translations?.fr?.headline) continue;
      const safeId = story.id.replace(/[^a-zA-Z0-9_-]/g, '');
      const baseName = `${safeId}-${lang}`;
      const existingMp3 = path.join(AUDIO_DIR, `${baseName}.mp3`);

      if (fs.existsSync(existingMp3) && fs.statSync(existingMp3).size > 4000) {
        if (lang === 'en') story.audioUrlEn = `./audio/${baseName}.mp3`;
        else story.audioUrlFr = `./audio/${baseName}.mp3`;
        continue;
      }

      try {
        const script = buildStoryScript(story, lang);
        log(
          `Narrating story #${story.readingRank}/${MAX_AUDIO_STORIES} (${lang.toUpperCase()})...`,
        );
        const tts = await generateStudioTts(script, lang, secrets.geminiApiKey);
        const { fileName, durationSec } = await encodeToBroadcastMp3(tts, baseName);
        if (lang === 'en') {
          story.audioUrlEn = `./audio/${fileName}`;
          story.audioDurationSec = durationSec;
        } else {
          story.audioUrlFr = `./audio/${fileName}`;
        }
        await new Promise((r) => setTimeout(r, 1100));
      } catch (err) {
        log(
          `Story #${story.readingRank} audio (${lang.toUpperCase()}) skipped: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  return { edition: updatedEdition, publishedStories: updatedStories };
}
