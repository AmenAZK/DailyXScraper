import fs from 'node:fs';
import path from 'node:path';
import { StaticBundle } from '../shared/types.js';
import { PROJECT_ROOT } from './config.js';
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

  const bundle: StaticBundle = {
    exportedAt: new Date().toISOString(),
    publicationName: settings.publicationName,
    publicationTagline: settings.publicationTagline,
    categories: settings.categories,
    editions,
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
