import { Edition, Story } from '../shared/types.js';
import { LogFn } from './scrapers/playwrightScraper.js';

function buildFastAlertText(edition: Edition, stories: Story[], siteUrl?: string): string {
  const lines: string[] = [];
  lines.push(`⚡ ${edition.title}`);
  lines.push(`Edition #${edition.editionNumber} • ${edition.date}`);

  if (edition.marketPulse && edition.marketPulse.length > 0) {
    const tape = edition.marketPulse
      .slice(0, 5)
      .map(
        (m) =>
          `${m.label.replace(' (France)', '')}: ${m.price}${m.unit === '%' ? '%' : ''} (${m.change1dPct >= 0 ? '+' : ''}${m.change1dPct}%)`,
      )
      .join(' | ');
    lines.push(`📊 ${tape}`);
  }

  lines.push('');

  const topStories = stories
    .filter((s) => s.priorityTier === 'must_read' || s.isImportant)
    .slice(0, 4);

  for (const s of topStories) {
    const scopeTag = s.scope === 'national' ? '🇫🇷 FR' : '🌍 INTL';
    lines.push(`#${s.readingRank} [${scopeTag} · ${s.category}] ${s.headline}`);
    const firstAction = s.deepAnalysis?.actionPlaybook?.[0];
    if (firstAction) {
      lines.push(`   → ACT: ${firstAction.action}`);
      if (firstAction.trigger) {
        lines.push(`   → TRIGGER: ${firstAction.trigger}`);
      }
    } else if (s.whyItMatters) {
      lines.push(`   → ${s.whyItMatters}`);
    }
    if (siteUrl) {
      lines.push(`   🔗 ${siteUrl.replace(/\/+$/, '')}/?story=${encodeURIComponent(s.slug)}`);
    }
  }

  return lines.join('\n').slice(0, 3800);
}

/**
 * Optional zero-dependency fast-action push notifications via Telegram Bot API and/or Discord Webhook.
 * Silently no-ops unless TELEGRAM_BOT_TOKEN+TELEGRAM_CHAT_ID or DISCORD_WEBHOOK_URL are set.
 */
export async function dispatchFastAlerts(
  edition: Edition,
  publishedStories: Story[],
  log: LogFn,
): Promise<void> {
  const tgToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const tgChatId = (process.env.TELEGRAM_CHAT_ID || '').trim();
  const discordWebhook = (process.env.DISCORD_WEBHOOK_URL || '').trim();
  const siteUrl = (process.env.PUBLIC_SITE_URL || '').trim() || undefined;

  if ((!tgToken || !tgChatId) && !discordWebhook) return;
  if (publishedStories.length === 0) return;

  const message = buildFastAlertText(edition, publishedStories, siteUrl);

  const tasks: Promise<void>[] = [];

  if (tgToken && tgChatId) {
    tasks.push(
      fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: tgChatId,
          text: message,
          disable_web_page_preview: true,
        }),
      })
        .then((r) => {
          if (r.ok) log('Fast Alert pushed to Telegram.');
          else log(`Telegram alert warning: HTTP ${r.status}`);
        })
        .catch((err) => {
          log(`Telegram alert skipped: ${err instanceof Error ? err.message : String(err)}`);
        }),
    );
  }

  if (discordWebhook) {
    tasks.push(
      fetch(discordWebhook, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: message.slice(0, 1950) }),
      })
        .then((r) => {
          if (r.ok) log('Fast Alert pushed to Discord.');
          else log(`Discord alert warning: HTTP ${r.status}`);
        })
        .catch((err) => {
          log(`Discord alert skipped: ${err instanceof Error ? err.message : String(err)}`);
        }),
    );
  }

  await Promise.all(tasks);
}
