import cron, { type ScheduledTask } from 'node-cron';
import { estimateRunsPerDayFromCron } from './config.js';
import { getLastLiveScrapeTimestamp, loadSettings } from './db.js';
import { getActiveRunState, runFullPipeline } from './pipeline.js';

let currentTask: ScheduledTask | null = null;
let catchUpTimer: ReturnType<typeof setTimeout> | null = null;
let currentCron = '';
let currentEnabled = false;
let lastScheduledAttemptAt: string | null = null;

function getExpectedIntervalMs(cronExpr: string): number {
  const runsPerDay = Math.max(0.25, estimateRunsPerDayFromCron(cronExpr));
  return Math.round((24 / runsPerDay) * 3600 * 1000);
}

function getNextDueInfo(cronExpr: string): {
  lastLiveScrapeAt: string | null;
  intervalHours: number;
  msUntilDue: number;
  isOverdue: boolean;
} {
  const intervalMs = getExpectedIntervalMs(cronExpr);
  const lastLiveScrapeAt = getLastLiveScrapeTimestamp();
  if (!lastLiveScrapeAt) {
    return {
      lastLiveScrapeAt: null,
      intervalHours: Number((intervalMs / 3600_000).toFixed(2)),
      msUntilDue: 0,
      isOverdue: false, // Never auto-burn credits on a brand-new unconfigured install before first run
    };
  }

  const elapsedMs = Date.now() - new Date(lastLiveScrapeAt).getTime();
  const remaining = Math.max(0, intervalMs - elapsedMs);
  return {
    lastLiveScrapeAt,
    intervalHours: Number((intervalMs / 3600_000).toFixed(2)),
    msUntilDue: remaining,
    isOverdue: elapsedMs >= intervalMs,
  };
}

export function stopScheduler(): void {
  if (currentTask) {
    currentTask.stop();
    currentTask = null;
  }
  if (catchUpTimer) {
    clearTimeout(catchUpTimer);
    catchUpTimer = null;
  }
}

export function reloadScheduler(checkCatchUp = false): void {
  stopScheduler();

  const settings = loadSettings();
  currentCron = settings.scrapeCron;
  currentEnabled = settings.schedulerEnabled;

  if (!settings.schedulerEnabled) {
    console.log('[Scheduler] 24/7 auto-scraper is paused.');
    return;
  }

  if (!cron.validate(settings.scrapeCron)) {
    console.warn(`[Scheduler] Invalid cron expression: "${settings.scrapeCron}"`);
    return;
  }

  const intervalMs = getExpectedIntervalMs(settings.scrapeCron);
  // Protect against duplicate runs if cron fires shortly after a manual or catch-up run
  const minCooldownMs = Math.max(15 * 60 * 1000, Math.round(intervalMs * 0.75));

  currentTask = cron.schedule(settings.scrapeCron, async () => {
    lastScheduledAttemptAt = new Date().toISOString();
    const state = getActiveRunState();
    if (state.isRunning) {
      console.log('[Scheduler] Skipping scheduled run because a run is already active.');
      return;
    }

    const lastTs = getLastLiveScrapeTimestamp();
    if (lastTs) {
      const elapsed = Date.now() - new Date(lastTs).getTime();
      if (elapsed < minCooldownMs) {
        const minsAgo = Math.round(elapsed / 60_000);
        console.log(
          `[Scheduler] Skipping scheduled tick — last scrape succeeded only ${minsAgo}m ago (cooldown active).`,
        );
        return;
      }
    }

    console.log(`[Scheduler] Triggering scheduled 24/7 X journalism scrape (${settings.scrapeCron})`);
    try {
      await runFullPipeline('scheduled');
    } catch (err) {
      console.error(
        '[Scheduler] Scheduled run failed:',
        err instanceof Error ? err.message : err,
      );
    }
  });

  const due = getNextDueInfo(settings.scrapeCron);
  if (due.lastLiveScrapeAt) {
    if (due.isOverdue && checkCatchUp) {
      console.log(
        `[Scheduler] Last scrape was >${due.intervalHours}h ago (${due.lastLiveScrapeAt}) — scheduling one catch-up scrape in 10s.`,
      );
      catchUpTimer = setTimeout(async () => {
        if (getActiveRunState().isRunning) return;
        try {
          await runFullPipeline('scheduled');
        } catch (err) {
          console.error(
            '[Scheduler] Startup catch-up scrape failed:',
            err instanceof Error ? err.message : err,
          );
        }
      }, 10_000);
    } else {
      const minsRemaining = Math.round(due.msUntilDue / 60_000);
      console.log(
        `[Scheduler] Persistent 6h memory active: last scrape at ${due.lastLiveScrapeAt} (~${minsRemaining}m until next window; will NOT re-scrape on restart).`,
      );
    }
  }

  console.log(`[Scheduler] 24/7 auto-scraper active on schedule "${settings.scrapeCron}"`);
}

export function getSchedulerStatus(): {
  enabled: boolean;
  cronExpression: string;
  isValidCron: boolean;
  isActive: boolean;
  lastScheduledAttemptAt: string | null;
  lastLiveScrapeAt: string | null;
  nextDueInMinutes: number;
} {
  const due = getNextDueInfo(currentCron || '0 */6 * * *');
  return {
    enabled: currentEnabled,
    cronExpression: currentCron,
    isValidCron: cron.validate(currentCron),
    isActive: currentTask !== null,
    lastScheduledAttemptAt,
    lastLiveScrapeAt: due.lastLiveScrapeAt,
    nextDueInMinutes: Math.round(due.msUntilDue / 60_000),
  };
}
