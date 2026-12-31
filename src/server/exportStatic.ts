import fs from 'node:fs';
import path from 'node:path';
import { StaticBundle } from '../shared/types.js';
import { PROJECT_ROOT } from './config.js';
import { AUDIO_DIR, pruneOrphanedAudioFiles } from './ai/narrator.js';
import {
  getAllEditionsWithStories,
  getAllRecentTweetsForWire,
  loadSettings,
} from './db.js';
import { seedDemoEditionIfEmpty } from './demoSeed.js';

function copyDirRecursive(src: string, dest: string): void {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

export function exportStaticWebsite(): {
  outputDir: string;
  editionCount: number;
  storyCount: number;
  bundlePath: string;
} {
  seedDemoEditionIfEmpty();
  const distDir = path.join(PROJECT_ROOT, 'dist');
  const outDir = path.join(PROJECT_ROOT, 'dist-static');

  if (!fs.existsSync(distDir)) {
    throw new Error(
      'Frontend build directory "dist/" not found. Run "npm run build" first, then export.',
    );
  }

  if (fs.existsSync(outDir)) {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
  copyDirRecursive(distDir, outDir);

  const settings = loadSettings();
  const editions = getAllEditionsWithStories(45);
  const tweets = getAllRecentTweetsForWire(200);

  // Copy active audiobook MP3 files for the latest 3 editions into dist-static/audio/
  // so GitHub Pages streams real studio audio while staying lightweight & fast!
  const referencedAudio = new Set<string>();
  for (const ed of editions.slice(0, 3)) {
    if (ed.audioUrlEn) referencedAudio.add(path.basename(ed.audioUrlEn));
    if (ed.audioUrlFr) referencedAudio.add(path.basename(ed.audioUrlFr));
    for (const s of ed.stories) {
      if (s.audioUrlEn) referencedAudio.add(path.basename(s.audioUrlEn));
      if (s.audioUrlFr) referencedAudio.add(path.basename(s.audioUrlFr));
    }
  }

  const copiedAudio = new Set<string>();
  if (referencedAudio.size > 0 && fs.existsSync(AUDIO_DIR)) {
    const outAudioDir = path.join(outDir, 'audio');
    fs.mkdirSync(outAudioDir, { recursive: true });
    for (const fileName of referencedAudio) {
      const srcFile = path.join(AUDIO_DIR, fileName);
      if (fs.existsSync(srcFile) && fs.statSync(srcFile).size > 0) {
        fs.copyFileSync(srcFile, path.join(outAudioDir, fileName));
        copiedAudio.add(fileName);
      }
    }
  }

  // Strip dangling audioUrl references that don't exist in dist-static/audio/ to prevent 404s
  const cleanAudioUrl = (url: string | undefined): string | undefined => {
    if (!url) return undefined;
    return copiedAudio.has(path.basename(url)) ? url : undefined;
  };
  const sanitizedEditions = editions.map((ed) => ({
    ...ed,
    audioUrlEn: cleanAudioUrl(ed.audioUrlEn),
    audioUrlFr: cleanAudioUrl(ed.audioUrlFr),
    stories: ed.stories.map((s) => ({
      ...s,
      audioUrlEn: cleanAudioUrl(s.audioUrlEn),
      audioUrlFr: cleanAudioUrl(s.audioUrlFr),
    })),
  }));

  // Keep data/audio/ tidy by pruning orphaned audio files not used by the latest 3 editions
  pruneOrphanedAudioFiles(referencedAudio);

  const bundle: StaticBundle = {
    exportedAt: new Date().toISOString(),
    publicationName: settings.publicationName,
    publicationTagline: settings.publicationTagline,
    categories: settings.categories,
    editions: sanitizedEditions,
    tweets,
  };

  const bundlePath = path.join(outDir, 'static-bundle.json');
  fs.writeFileSync(bundlePath, JSON.stringify(bundle, null, 2), 'utf-8');
  fs.writeFileSync(path.join(outDir, '.nojekyll'), '', 'utf-8');

  const storyCount = editions.reduce((sum, e) => sum + e.stories.length, 0);
  return {
    outputDir: outDir,
    editionCount: editions.length,
    storyCount,
    bundlePath,
  };
}
