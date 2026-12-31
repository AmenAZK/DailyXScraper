import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { AudioChapter, Edition, Story } from '../../shared/types.js';
import { DATA_DIR, RuntimeSecrets, ensureDataDir } from '../config.js';
import { LogFn } from '../scrapers/playwrightScraper.js';

const execFileAsync = promisify(execFile);

export const AUDIO_DIR = path.join(DATA_DIR, 'audio');

let lastWorkingTtsModel: string | null = null;

class NonRetryableTtsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NonRetryableTtsError';
  }
}

export function pruneOrphanedAudioFiles(activeFileNames: Set<string>): number {
  if (!fs.existsSync(AUDIO_DIR)) return 0;
  let removed = 0;
  for (const entry of fs.readdirSync(AUDIO_DIR)) {
    if (entry.endsWith('.tmp.wav') || entry.endsWith('.tmp.mp3') || !activeFileNames.has(entry)) {
      try {
        fs.unlinkSync(path.join(AUDIO_DIR, entry));
        removed += 1;
      } catch {
        // Ignore locked/missing files
      }
    }
  }
  return removed;
}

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

interface SpokenChapter {
  title: string;
  script: string;
}

/**
 * Splits a full deep-dive article cleanly into natural audiobook chapters (~1,800-2,400 chars each)
 * so Gemini TTS NEVER cuts off mid-sentence at ~3:39 AND produces clickable chapter markers!
 */
function buildStoryChapters(story: Story, lang: 'en' | 'fr'): SpokenChapter[] {
  const fr = lang === 'fr' ? story.translations?.fr : undefined;
  const headline = fr?.headline || story.headline;
  const dek = fr?.dek || story.dek;
  const why = fr?.whyItMatters || story.whyItMatters;
  const explainer = fr?.explainer || story.explainer;
  const paragraphs = fr?.bodyParagraphs?.length ? fr.bodyParagraphs : story.bodyParagraphs;
  const deep = fr?.deepAnalysis || story.deepAnalysis;

  const chapters: SpokenChapter[] = [];

  // Chapter 1: Headline, Context & Opening Report
  const ch1Parts: string[] = [headline];
  if (dek) ch1Parts.push(dek);
  if (explainer?.simpleExplanation) {
    ch1Parts.push(
      lang === 'fr'
        ? `Pour comprendre simplement : ${explainer.simpleExplanation}`
        : `In plain English: ${explainer.simpleExplanation}`,
    );
  }
  if (explainer?.analogy) {
    ch1Parts.push(explainer.analogy);
  }
  const firstHalfBody = paragraphs.slice(0, Math.min(3, paragraphs.length)).join('\n\n');
  if (firstHalfBody) ch1Parts.push(firstHalfBody);

  chapters.push({
    title: lang === 'fr' ? 'Le Dossier & Contexte' : 'The Report & Context',
    script: cleanForSpeech(ch1Parts.join('\n\n')),
  });

  // Chapter 2: Full In-Depth Reporting & Why It Matters (if article has 4+ paragraphs)
  const secondHalfBody = paragraphs.slice(3).join('\n\n');
  const ch2Parts: string[] = [];
  if (secondHalfBody) ch2Parts.push(secondHalfBody);
  if (why) {
    ch2Parts.push(
      lang === 'fr' ? `Pourquoi c'est déterminant : ${why}` : `Why this matters: ${why}`,
    );
  }
  if (deep?.rootCauses?.length) {
    ch2Parts.push(
      lang === 'fr'
        ? `Les causes profondes : ${deep.rootCauses.join(' ')}`
        : `The root causes behind this shift: ${deep.rootCauses.join(' ')}`,
    );
  }
  if (ch2Parts.length > 0) {
    chapters.push({
      title: lang === 'fr' ? 'Analyse & Causes' : 'Deep Dive & Causes',
      script: cleanForSpeech(ch2Parts.join('\n\n')),
    });
  }

  // Chapter 3: Consequences, Cross-Market Ripples & Key Q&A
  const ch3Parts: string[] = [];
  if (deep?.shortTermConsequences) {
    ch3Parts.push(
      lang === 'fr'
        ? `À court terme : ${deep.shortTermConsequences}`
        : `In the short term: ${deep.shortTermConsequences}`,
    );
  }
  if (deep?.longTermConsequences) {
    ch3Parts.push(
      lang === 'fr'
        ? `À plus long terme : ${deep.longTermConsequences}`
        : `Over the long term: ${deep.longTermConsequences}`,
    );
  }
  if (deep?.marketImpacts?.length) {
    const ripples = deep.marketImpacts
      .slice(0, 3)
      .map((m) => `${m.market} : ${m.impact}`)
      .join(' ');
    ch3Parts.push(
      lang === 'fr'
        ? `Effets domino sur les marchés : ${ripples}`
        : `How this ripples across other markets: ${ripples}`,
    );
  }
  if (deep?.keyQuestions?.length) {
    const qaText = deep.keyQuestions
      .slice(0, 2)
      .map((q) => `${q.question} ${q.analysis}`)
      .join(' ');
    ch3Parts.push(
      lang === 'fr'
        ? `Les questions essentielles à se poser : ${qaText}`
        : `The key questions worth asking right now: ${qaText}`,
    );
  }

  if (ch3Parts.length > 0) {
    chapters.push({
      title: lang === 'fr' ? 'Marchés & Questions Clés' : 'Markets & Key Q&A',
      script: cleanForSpeech(ch3Parts.join('\n\n')),
    });
  }

  // Safety split if any single chapter exceeds 2,400 chars (well below Gemini's single-call audio cap)
  const finalChapters: SpokenChapter[] = [];
  for (const ch of chapters) {
    if (ch.script.length <= 2400) {
      finalChapters.push(ch);
      continue;
    }
    const sentences = ch.script.match(/[^.!?]+[.!?]+/g) || [ch.script];
    let buf = '';
    let partIdx = 1;
    for (const s of sentences) {
      if (buf.length > 0 && buf.length + s.length > 2250) {
        finalChapters.push({
          title: partIdx === 1 ? ch.title : `${ch.title} (${partIdx})`,
          script: buf.trim(),
        });
        buf = s;
        partIdx += 1;
      } else {
        buf += ` ${s}`;
      }
    }
    if (buf.trim()) {
      finalChapters.push({
        title: partIdx === 1 ? ch.title : `${ch.title} (${partIdx})`,
        script: buf.trim(),
      });
    }
  }

  return finalChapters;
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
    ).slice(0, 2300);
  }

  return cleanForSpeech(
    `Welcome to The Daily Signal, your daily audio briefing. ${title}. ${brief} Here are your top priority stories to read today. ${topHeadlines.join(' ')}`,
  ).slice(0, 2300);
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
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  const voiceName = lang === 'fr' ? 'Aoede' : 'Charon';
  const direction =
    lang === 'fr'
      ? 'Lis ce passage journalistique à voix haute comme un narrateur de livre audio professionnel, calme, chaleureux et captivant (style France Culture ou Audible), en français naturel et fluide, avec un rythme posé et de courtes pauses. Lis exactement le texte sans ajouter de commentaire :'
      : 'Read this journalism chapter aloud like a seasoned, warm, calm audiobook narrator (style: The Economist or Audible nonfiction). Use natural broadcast pacing, clear articulation, and subtle pauses between paragraphs. Read only the script verbatim:';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90_000);

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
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

    const json = (await res.json().catch(() => ({}))) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }>;
        };
      }>;
      error?: { message?: string };
    };

    if (!res.ok || json.error) {
      const msg = `Gemini TTS error (${model}, status=${res.status}): ${json.error?.message || res.statusText}`;
      if (res.status === 401 || res.status === 403) {
        throw new NonRetryableTtsError(msg);
      }
      throw new Error(msg);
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
  const models = Array.from(
    new Set([
      ...(lastWorkingTtsModel ? [lastWorkingTtsModel] : []),
      'gemini-3.8-flash-tts',
      'gemini-3.8-flash-lite-tts',
      'gemini-2.5-flash-preview-tts',
    ]),
  );
  let lastErr: unknown = null;

  for (let i = 0; i < models.length; i++) {
    try {
      const payload = await callGeminiTtsOnce(script, lang, apiKey, models[i]);
      lastWorkingTtsModel = models[i];
      return payload;
    } catch (err) {
      if (err instanceof NonRetryableTtsError) {
        throw err;
      }
      lastErr = err;
      await new Promise((r) => setTimeout(r, 1200 + i * 800));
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

function extractRawPcm24k(payload: TtsAudioPayload): Buffer {
  const isRawPcm =
    payload.mimeType.toLowerCase().includes('pcm') ||
    payload.mimeType.toLowerCase().includes('l16');
  if (isRawPcm) return payload.buffer;

  // Locate 'data' chunk inside WAV buffer so chapters stitch seamlessly with zero clicks
  const buf = payload.buffer;
  if (buf.length > 44 && buf.toString('ascii', 0, 4) === 'RIFF') {
    let offset = 12;
    while (offset + 8 <= buf.length) {
      const chunkId = buf.toString('ascii', offset, offset + 4);
      const chunkSize = buf.readUInt32LE(offset + 4);
      if (chunkId === 'data') {
        return buf.subarray(offset + 8, Math.min(buf.length, offset + 8 + chunkSize));
      }
      offset += 8 + chunkSize + (chunkSize % 2);
    }
    return buf.subarray(44);
  }
  return buf;
}

function detectSampleRate(payload: TtsAudioPayload): number {
  const rateMatch = payload.mimeType.match(/rate=(\d+)/i);
  if (rateMatch) {
    const parsed = Number(rateMatch[1]);
    if (parsed >= 8000 && parsed <= 96000) return parsed;
  }
  const buf = payload.buffer;
  if (buf.length > 28 && buf.toString('ascii', 0, 4) === 'RIFF') {
    const wavRate = buf.readUInt32LE(24);
    if (wavRate >= 8000 && wavRate <= 96000) return wavRate;
  }
  return 24000;
}

/**
 * Stitches multiple chapter audio payloads seamlessly with a 0.65s studio chapter pause,
 * calculates exact chapter start timestamps, and encodes into broadcast-quality 64kbps MP3!
 */
async function stitchChaptersToMp3(
  chapterPayloads: Array<{ title: string; payload: TtsAudioPayload }>,
  outputBaseName: string,
): Promise<{ fileName: string; durationSec: number; chapters: AudioChapter[] }> {
  ensureAudioDir();

  const SAMPLE_RATE = chapterPayloads[0] ? detectSampleRate(chapterPayloads[0].payload) : 24000;
  const BYTES_PER_SEC = SAMPLE_RATE * 2; // 16-bit mono
  const PAUSE_SEC = 0.65;
  const silenceGap = Buffer.alloc(Math.round(BYTES_PER_SEC * PAUSE_SEC));

  const pcmSegments: Buffer[] = [];
  const chapters: AudioChapter[] = [];
  let cursorBytes = 0;

  for (let i = 0; i < chapterPayloads.length; i++) {
    const item = chapterPayloads[i];
    chapters.push({
      title: item.title,
      startSec: Math.round(cursorBytes / BYTES_PER_SEC),
    });

    const pcm = extractRawPcm24k(item.payload);
    pcmSegments.push(pcm);
    cursorBytes += pcm.length;

    if (i < chapterPayloads.length - 1) {
      pcmSegments.push(silenceGap);
      cursorBytes += silenceGap.length;
    }
  }

  const combinedPcm = Buffer.concat(pcmSegments);
  const combinedWav = wrapPcmAsWav(combinedPcm, SAMPLE_RATE, 1, 16);
  const durationSec = Math.max(1, Math.round(combinedPcm.length / BYTES_PER_SEC));

  const tmpWavPath = path.join(AUDIO_DIR, `${outputBaseName}.${process.pid}.tmp.wav`);
  const tmpMp3Path = path.join(AUDIO_DIR, `${outputBaseName}.${process.pid}.tmp.mp3`);
  const mp3FileName = `${outputBaseName}.mp3`;
  const mp3Path = path.join(AUDIO_DIR, mp3FileName);

  fs.writeFileSync(tmpWavPath, combinedWav);

  try {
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
        tmpMp3Path,
      ],
      { timeout: 60_000 },
    );
    fs.renameSync(tmpMp3Path, mp3Path);
    if (fs.existsSync(tmpWavPath)) fs.unlinkSync(tmpWavPath);
    return { fileName: mp3FileName, durationSec, chapters };
  } catch {
    if (fs.existsSync(tmpMp3Path)) {
      try {
        fs.unlinkSync(tmpMp3Path);
      } catch {
        // Ignore
      }
    }
    const wavFileName = `${outputBaseName}.wav`;
    const wavPath = path.join(AUDIO_DIR, wavFileName);
    fs.renameSync(tmpWavPath, wavPath);
    return { fileName: wavFileName, durationSec, chapters };
  }
}

/**
 * Generates full-length multi-chapter studio audiobook MP3s (EN + FR, ZERO 3:39 cutoff!)
 * for the Daily Briefing and top verified stories using Gemini Native TTS ($0 on free tier).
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
      const { fileName, durationSec } = await stitchChaptersToMp3(
        [{ title: lang === 'fr' ? 'Briefing du Jour' : 'Daily Briefing', payload: tts }],
        baseName,
      );
      if (lang === 'en') {
        updatedEdition.audioUrlEn = `./audio/${fileName}`;
        updatedEdition.audioDurationSec = durationSec;
      } else {
        updatedEdition.audioUrlFr = `./audio/${fileName}`;
      }
      log(`Daily Briefing (${lang.toUpperCase()}) ready (${durationSec}s via ${tts.usedModel}).`);
      await new Promise((r) => setTimeout(r, 900));
    } catch (err) {
      log(
        `Daily Briefing audio (${lang.toUpperCase()}) skipped: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // 2. Top 5 Verified Stories — Full Multi-Chapter Uncut Audiobooks (EN + FR)
  const MAX_AUDIO_STORIES = Math.min(5, updatedStories.length);
  for (let i = 0; i < MAX_AUDIO_STORIES; i++) {
    const story = updatedStories[i];
    for (const lang of ['en', 'fr'] as const) {
      if (lang === 'fr' && !story.translations?.fr?.headline) continue;
      const spokenChapters = buildStoryChapters(story, lang);
      const contentHash = crypto
        .createHash('sha1')
        .update(spokenChapters.map((c) => c.script).join('\n'))
        .digest('hex')
        .slice(0, 8);
      const safeId = story.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
      const baseName = `${safeId}-${contentHash}-full-${lang}`;
      const existingMp3 = path.join(AUDIO_DIR, `${baseName}.mp3`);

      if (
        fs.existsSync(existingMp3) &&
        fs.statSync(existingMp3).size > 8000 &&
        (lang === 'en' ? story.audioChaptersEn?.length : story.audioChaptersFr?.length)
      ) {
        if (lang === 'en') story.audioUrlEn = `./audio/${baseName}.mp3`;
        else story.audioUrlFr = `./audio/${baseName}.mp3`;
        continue;
      }

      try {
        log(
          `Narrating full uncut audiobook #${story.readingRank}/${MAX_AUDIO_STORIES} (${lang.toUpperCase()}, ${spokenChapters.length} chapters)...`,
        );

        const chapterPayloads: Array<{ title: string; payload: TtsAudioPayload }> = [];
        for (let c = 0; c < spokenChapters.length; c++) {
          const ch = spokenChapters[c];
          const payload = await generateStudioTts(ch.script, lang, secrets.geminiApiKey);
          chapterPayloads.push({ title: ch.title, payload });
          if (c < spokenChapters.length - 1) {
            await new Promise((r) => setTimeout(r, 750));
          }
        }

        const { fileName, durationSec, chapters } = await stitchChaptersToMp3(
          chapterPayloads,
          baseName,
        );
        if (lang === 'en') {
          story.audioUrlEn = `./audio/${fileName}`;
          story.audioDurationSec = durationSec;
          story.audioChaptersEn = chapters;
        } else {
          story.audioUrlFr = `./audio/${fileName}`;
          story.audioChaptersFr = chapters;
        }
        log(
          `Story #${story.readingRank} (${lang.toUpperCase()}) full audiobook ready: ${durationSec}s (${chapters.length} chapters).`,
        );
        await new Promise((r) => setTimeout(r, 900));
      } catch (err) {
        log(
          `Story #${story.readingRank} audio (${lang.toUpperCase()}) skipped: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  return { edition: updatedEdition, publishedStories: updatedStories };
}
