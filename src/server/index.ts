import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import {
  CredentialsStatus,
  PipelineProgressEvent,
} from '../shared/types.js';
import {
  PORT,
  PROJECT_ROOT,
  calculateApifyCostEstimate,
  hasPlaywrightSession,
} from './config.js';
import { AUDIO_DIR } from './ai/narrator.js';
import {
  getAllRecentTweetsForWire,
  getBookmarkedStories,
  getEditionWithStories,
  getStatsSummary,
  listEditions,
  listScrapeRuns,
  loadSecrets,
  loadSettings,
  saveSecrets,
  saveSettings,
  searchStories,
  updateStoryFlags,
} from './db.js';
import { seedDemoEditionIfEmpty } from './demoSeed.js';
import { resolveActiveProvider } from './ai/llmClient.js';
import {
  getActiveRunState,
  pipelineEvents,
  rebuildEditionFromStoredTweets,
  runFullPipeline,
} from './pipeline.js';
import { getSchedulerStatus, reloadScheduler } from './scheduler.js';
import { loginToXInteractive, syncFollowingViaPlaywright } from './scrapers/playwrightScraper.js';
import { syncFollowingViaApify } from './scrapers/apifyScraper.js';
import { exportStaticWebsite } from './exportStatic.js';

const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));

// Initialize SQLite & seed preview edition if database is brand new
seedDemoEditionIfEmpty();
reloadScheduler(true);

function buildCredentialsStatus(): CredentialsStatus {
  const settings = loadSettings();
  const secrets = loadSecrets();
  return {
    hasApifyToken: Boolean(secrets.apifyToken),
    hasGeminiKey: Boolean(secrets.geminiApiKey),
    hasOpenaiKey: Boolean(secrets.openaiApiKey),
    hasAnthropicKey: Boolean(secrets.anthropicApiKey),
    playwrightSessionExists: hasPlaywrightSession(),
    activeResolvedProvider: resolveActiveProvider(settings, secrets),
  };
}

// Health check
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    timestamp: new Date().toISOString(),
    scheduler: getSchedulerStatus(),
    runState: getActiveRunState(),
  });
});

// Editions & Stories
app.get('/api/editions', (_req, res) => {
  res.json({
    editions: listEditions(60),
    stats: getStatsSummary(),
  });
});

app.get('/api/editions/latest', (_req, res) => {
  const edition = getEditionWithStories();
  if (!edition) {
    res.status(404).json({ error: 'No editions published yet.' });
    return;
  }
  res.json(edition);
});

app.get('/api/editions/:date', (req, res) => {
  const edition = getEditionWithStories(req.params.date);
  if (!edition) {
    res.status(404).json({ error: `Edition for ${req.params.date} not found.` });
    return;
  }
  res.json(edition);
});

app.get('/api/stories/search', (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) {
    res.json({ stories: [] });
    return;
  }
  res.json({ stories: searchStories(q) });
});

app.get('/api/stories/bookmarks', (_req, res) => {
  res.json({ stories: getBookmarkedStories() });
});

app.patch('/api/stories/:id', (req, res) => {
  const { bookmarked, isRead } = req.body as {
    bookmarked?: boolean;
    isRead?: boolean;
  };
  const updated = updateStoryFlags(req.params.id, { bookmarked, isRead });
  if (!updated) {
    res.status(404).json({ error: 'Story not found.' });
    return;
  }
  res.json(updated);
});

// Raw Wire tweets inspector
app.get('/api/tweets', (req, res) => {
  const limit = Math.min(500, Math.max(10, Number(req.query.limit || 200)));
  const q = typeof req.query.q === 'string' ? req.query.q : undefined;
  res.json({ tweets: getAllRecentTweetsForWire(limit, q) });
});

// Settings, Credentials Status & Apify Cost Estimator
app.get('/api/settings', (_req, res) => {
  const settings = loadSettings();
  res.json({
    settings,
    credentials: buildCredentialsStatus(),
    scheduler: getSchedulerStatus(),
    apifyCost: calculateApifyCostEstimate(
      settings.apifyActorId,
      settings.apifyMaxItems,
      settings.scrapeCron,
    ),
  });
});

app.put('/api/settings', (req, res) => {
  const body = req.body as {
    settings?: Record<string, unknown>;
    secrets?: {
      apifyToken?: string;
      geminiApiKey?: string;
      openaiApiKey?: string;
      anthropicApiKey?: string;
    };
  };

  const savedSettings = body.settings ? saveSettings(body.settings) : loadSettings();
  if (body.secrets) {
    saveSecrets(body.secrets);
  }
  reloadScheduler();

  res.json({
    settings: savedSettings,
    credentials: buildCredentialsStatus(),
    scheduler: getSchedulerStatus(),
    apifyCost: calculateApifyCostEstimate(
      savedSettings.apifyActorId,
      savedSettings.apifyMaxItems,
      savedSettings.scrapeCron,
    ),
  });
});

// Scrape Runs & Live Controls
app.get('/api/runs', (_req, res) => {
  res.json({
    runs: listScrapeRuns(25),
    active: getActiveRunState(),
  });
});

app.post('/api/runs/trigger', (_req, res) => {
  const state = getActiveRunState();
  if (state.isRunning) {
    res.status(409).json({
      error: `Pipeline run #${state.activeRunId} is already in progress.`,
    });
    return;
  }

  // Launch asynchronously and return immediately while progress streams via SSE
  void runFullPipeline('manual').catch((err) => {
    console.error('[API] Triggered run failed:', err instanceof Error ? err.message : err);
  });

  res.status(202).json({ accepted: true, message: 'Live X scrape & journalism run started.' });
});

app.post('/api/runs/rebuild', (_req, res) => {
  const state = getActiveRunState();
  if (state.isRunning) {
    res.status(409).json({
      error: `Pipeline run #${state.activeRunId} is already in progress.`,
    });
    return;
  }

  void rebuildEditionFromStoredTweets().catch((err) => {
    console.error('[API] Rebuild failed:', err instanceof Error ? err.message : err);
  });

  res.status(202).json({ accepted: true, message: 'Editorial Desk rebuild started.' });
});

// Interactive Playwright X Login launcher
let loginInProgress = false;
app.post('/api/login/launch', (_req, res) => {
  if (loginInProgress) {
    res.status(409).json({ error: 'An X login browser window is already open.' });
    return;
  }
  loginInProgress = true;
  void loginToXInteractive()
    .catch((err) => {
      console.error('[Login] Failed:', err instanceof Error ? err.message : err);
    })
    .finally(() => {
      loginInProgress = false;
    });

  res.status(202).json({
    accepted: true,
    message:
      'Opened Chromium window on this machine. Sign into X in that window — your session will be saved automatically.',
  });
});

// Sync user's actual X Following list into Apify monitored accounts
app.post('/api/sources/sync-following', async (req, res) => {
  const { method, handle, maxAccounts } = req.body as {
    method?: 'apify' | 'playwright';
    handle?: string;
    maxAccounts?: number;
  };
  const settings = loadSettings();
  const secrets = loadSecrets();
  const targetHandle = (handle ?? settings.apifyMyHandle ?? '').replace(/^@/, '').trim();
  const limit = Math.max(50, Math.min(1000, Number(maxAccounts) || 200));

  try {
    let handles: string[] = [];
    let estimatedCostUsd = 0;

    if (method === 'playwright') {
      handles = await syncFollowingViaPlaywright(targetHandle, limit, (m) =>
        console.log(`[SyncFollowing/Playwright] ${m}`),
      );
    } else {
      const result = await syncFollowingViaApify(
        targetHandle,
        secrets.apifyToken,
        settings.apifyActorId,
        limit,
        (m) => console.log(`[SyncFollowing/Apify] ${m}`),
      );
      handles = result.handles;
      estimatedCostUsd = result.estimatedCostUsd;
    }

    // Keep any existing X List URLs while replacing handles with the user's real Following list
    const existingListUrls = settings.apifyUrls.filter((u) => u.includes('/lists/'));
    const mergedUrls = Array.from(new Set([...existingListUrls, ...handles]));

    const saved = saveSettings({
      apifyMyHandle: targetHandle || settings.apifyMyHandle,
      apifyPersonalOnly: true,
      apifyUrls: mergedUrls,
    });

    res.json({
      ok: true,
      count: handles.length,
      estimatedCostUsd,
      settingsPayload: {
        settings: saved,
        credentials: buildCredentialsStatus(),
        scheduler: getSchedulerStatus(),
        apifyCost: calculateApifyCostEstimate(
          saved.apifyActorId,
          saved.apifyMaxItems,
          saved.scrapeCron,
        ),
      },
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

// Export Static Site
app.post('/api/export', (_req, res) => {
  try {
    const result = exportStaticWebsite();
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

// Server-Sent Events for real-time pipeline progress
app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const snapshot = getActiveRunState();
  res.write(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);

  const onProgress = (evt: PipelineProgressEvent) => {
    res.write(`event: progress\ndata: ${JSON.stringify(evt)}\n\n`);
  };

  pipelineEvents.on('progress', onProgress);

  const keepAlive = setInterval(() => {
    res.write(': ping\n\n');
  }, 20_000);

  req.on('close', () => {
    clearInterval(keepAlive);
    pipelineEvents.off('progress', onProgress);
  });
});

// Serve generated studio audiobook MP3 files locally
if (!fs.existsSync(AUDIO_DIR)) {
  fs.mkdirSync(AUDIO_DIR, { recursive: true });
}
app.use('/audio', express.static(AUDIO_DIR));

// Serve built SPA in production mode
const distDir = path.join(PROJECT_ROOT, 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

app.listen(PORT, () => {
  console.log(`\n=======================================================`);
  console.log(`  THE DAILY SIGNAL — X Journalism Engine`);
  console.log(`  Server & API: http://localhost:${PORT}`);
  console.log(`  24/7 Scheduler: ${getSchedulerStatus().enabled ? getSchedulerStatus().cronExpression : 'Paused'}`);
  console.log(`=======================================================\n`);
});
