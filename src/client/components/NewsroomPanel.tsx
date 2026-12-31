import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Cpu,
  Download,
  ExternalLink,
  KeyRound,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import {
  AIProviderMode,
  BotSettings,
  CategoryDefinition,
  PipelineProgressEvent,
  ScrapeRun,
  ScraperMode,
} from '../../shared/types';
import {
  SettingsPayload,
  fetchRuns,
  launchPlaywrightLogin,
  syncFollowingApi,
  triggerRebuildNow,
  triggerRunNow,
  triggerStaticExport,
  updateSettingsApi,
} from '../api';

interface NewsroomPanelProps {
  settingsPayload: SettingsPayload;
  isRunning: boolean;
  progressLogs: PipelineProgressEvent[];
  onClose: () => void;
  onSettingsUpdated: (updated: SettingsPayload) => void;
  onEditionPossiblyChanged: () => void;
}

type DrawerTab = 'schedule' | 'sources' | 'ai' | 'export';

const CRON_PRESETS = [
  { label: 'Every 2h (12x/day)', value: '0 */2 * * *' },
  { label: 'Every 4h (6x/day)', value: '0 */4 * * *' },
  { label: 'Every 6h (4x/day)', value: '0 */6 * * *' },
  { label: 'Every 12h (2x/day)', value: '0 */12 * * *' },
  { label: 'Daily 7:00 AM', value: '0 7 * * *' },
];

function estimateRunsPerDayClient(cron: string): number {
  const parts = cron.trim().split(/\s+/);
  if (parts.length < 5) return 6;
  const [, hour] = parts;
  if (hour.startsWith('*/')) return 24 / Math.max(1, Number(hour.slice(2)) || 4);
  if (hour === '*') return 24;
  if (hour.includes(',')) return hour.split(',').length;
  return 1;
}

export const NewsroomPanel: React.FC<NewsroomPanelProps> = ({
  settingsPayload,
  isRunning,
  progressLogs,
  onClose,
  onSettingsUpdated,
  onEditionPossiblyChanged,
}) => {
  const [tab, setTab] = useState<DrawerTab>('schedule');
  const [draft, setDraft] = useState<BotSettings>(settingsPayload.settings);
  const [runs, setRuns] = useState<ScrapeRun[]>([]);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Secret key inputs (left blank unless user wants to set/replace a key)
  const [apifyToken, setApifyToken] = useState('');
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [openaiApiKey, setOpenaiApiKey] = useState('');
  const [anthropicApiKey, setAnthropicApiKey] = useState('');

  // Textarea helpers for list inputs
  const [apifyUrlsText, setApifyUrlsText] = useState(settingsPayload.settings.apifyUrls.join('\n'));
  const [apifySearchText, setApifySearchText] = useState(
    settingsPayload.settings.apifySearchTerms.join('\n'),
  );
  const [pwListsText, setPwListsText] = useState(
    settingsPayload.settings.playwrightListUrls.join('\n'),
  );

  // Custom category creator
  const [newCatName, setNewCatName] = useState('');
  const [newCatDesc, setNewCatDesc] = useState('');

  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [syncingFollowing, setSyncingFollowing] = useState(false);

  useEffect(() => {
    void fetchRuns()
      .then((res) => setRuns(res.runs))
      .catch(() => undefined);
  }, [isRunning]);

  // Live reactive Apify cost preview based on draft settings
  const liveApifyCost = useMemo(() => {
    const isScweet = (draft.apifyActorId || '').toLowerCase().includes('scweet');
    const items = Math.max(isScweet ? 100 : 40, Number(draft.apifyMaxItems) || 120);
    const runsPerDay = estimateRunsPerDayClient(draft.scrapeCron);
    const perRun = isScweet ? 0.006 + items * 0.0003 : items * 0.00015;
    const daily = perRun * runsPerDay;
    const monthly = daily * 30;
    return {
      isScweet,
      items,
      runsPerDay,
      perRun,
      daily,
      monthly,
      fitsFree: monthly <= 5,
    };
  }, [draft.apifyActorId, draft.apifyMaxItems, draft.scrapeCron]);

  const handleSave = async () => {
    setSaving(true);
    setBanner(null);
    try {
      const updatedSettings: BotSettings = {
        ...draft,
        apifyUrls: apifyUrlsText
          .split(/\r?\n|,/)
          .map((s) => s.trim())
          .filter(Boolean),
        apifySearchTerms: apifySearchText
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean),
        playwrightListUrls: pwListsText
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean),
      };

      const updated = await updateSettingsApi({
        settings: updatedSettings,
        secrets: {
          ...(apifyToken.trim() ? { apifyToken: apifyToken.trim() } : {}),
          ...(geminiApiKey.trim() ? { geminiApiKey: geminiApiKey.trim() } : {}),
          ...(openaiApiKey.trim() ? { openaiApiKey: openaiApiKey.trim() } : {}),
          ...(anthropicApiKey.trim() ? { anthropicApiKey: anthropicApiKey.trim() } : {}),
        },
      });
      setApifyToken('');
      setGeminiApiKey('');
      setOpenaiApiKey('');
      setAnthropicApiKey('');
      setDraft(updated.settings);
      onSettingsUpdated(updated);
      setBanner({ type: 'ok', text: 'Newsroom settings & 24/7 schedule saved.' });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save settings.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleTriggerScrape = async () => {
    setBanner(null);
    try {
      const res = await triggerRunNow();
      setBanner({ type: 'ok', text: res.message });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleRebuild = async () => {
    setBanner(null);
    try {
      const res = await triggerRebuildNow();
      setBanner({ type: 'ok', text: res.message });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleLaunchLogin = async () => {
    setBanner(null);
    try {
      const res = await launchPlaywrightLogin();
      setBanner({ type: 'ok', text: res.message });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleSyncFollowing = async (method: 'apify' | 'playwright') => {
    setSyncingFollowing(true);
    setBanner(null);
    try {
      // Save Apify token first if the user just typed it before clicking Sync
      if (apifyToken.trim()) {
        const saved = await updateSettingsApi({
          settings: { apifyMyHandle: draft.apifyMyHandle },
          secrets: { apifyToken: apifyToken.trim() },
        });
        setApifyToken('');
        onSettingsUpdated(saved);
      }

      const res = await syncFollowingApi({
        method,
        handle: draft.apifyMyHandle,
        maxAccounts: 200,
      });
      setDraft(res.settingsPayload.settings);
      setApifyUrlsText(res.settingsPayload.settings.apifyUrls.join('\n'));
      onSettingsUpdated(res.settingsPayload);
      setBanner({
        type: 'ok',
        text: `Synced ${res.count} accounts you actually follow into Apify (switched to Personal Feed Only mode${res.estimatedCostUsd > 0 ? `, one-time sync cost ~$${res.estimatedCostUsd.toFixed(3)}` : ', $0 via Playwright'}).`,
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSyncingFollowing(false);
    }
  };

  const handleExport = async () => {
    setExportStatus('Exporting static website...');
    try {
      const res = await triggerStaticExport();
      setExportStatus(
        `Exported ${res.editionCount} edition(s) and ${res.storyCount} stories to ${res.outputDir}`,
      );
    } catch (err) {
      setExportStatus(
        `Export error: ${err instanceof Error ? err.message : String(err)} (Run "npm run export" in terminal if dist/ is not yet built.)`,
      );
    }
  };

  const addCategory = () => {
    const name = newCatName.trim();
    if (!name) return;
    if (draft.categories.some((c) => c.name.toLowerCase() === name.toLowerCase())) return;
    const cat: CategoryDefinition = {
      id: name,
      name,
      description: newCatDesc.trim() || `${name} coverage and trending updates`,
      accent: '#2563eb',
    };
    setDraft({ ...draft, categories: [...draft.categories, cat] });
    setNewCatName('');
    setNewCatDesc('');
  };

  const removeCategory = (name: string) => {
    if (draft.categories.length <= 1) return;
    setDraft({
      ...draft,
      categories: draft.categories.filter((c) => c.name !== name),
    });
  };

  const creds = settingsPayload.credentials;

  return (
    <div
      className="drawer-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="drawer-panel" role="dialog" aria-modal="true">
        <div className="drawer-header">
          <div>
            <h2 style={{ margin: 0, fontFamily: 'var(--font-serif)', fontSize: '1.45rem' }}>
              Newsroom &amp; 24/7 Bot Setup
            </h2>
            <div className="meta-row" style={{ marginTop: 3 }}>
              <span>Scraper: {draft.scraperMode}</span>
              <span>•</span>
              <span>Active AI Desk: {creds.activeResolvedProvider}</span>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
              <Save size={14} />
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
            <button className="btn btn-icon" onClick={onClose} aria-label="Close newsroom">
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="drawer-tabs">
          <button
            className={`nav-pill ${tab === 'schedule' ? 'active' : ''}`}
            onClick={() => setTab('schedule')}
          >
            <Clock size={13} /> Live Run &amp; 24/7
          </button>
          <button
            className={`nav-pill ${tab === 'sources' ? 'active' : ''}`}
            onClick={() => setTab('sources')}
          >
            <Radio size={13} /> X Feed Source
          </button>
          <button
            className={`nav-pill ${tab === 'ai' ? 'active' : ''}`}
            onClick={() => setTab('ai')}
          >
            <Cpu size={13} /> AI Desk &amp; Categories
          </button>
          <button
            className={`nav-pill ${tab === 'export' ? 'active' : ''}`}
            onClick={() => setTab('export')}
          >
            <Download size={13} /> Static Export
          </button>
        </div>

        <div className="drawer-body">
          {banner && (
            <div
              style={{
                padding: '10px 14px',
                borderRadius: 6,
                marginBottom: 16,
                fontSize: 13,
                border: `1px solid ${banner.type === 'ok' ? 'var(--accent-success)' : 'var(--accent-breaking)'}`,
                background:
                  banner.type === 'ok' ? 'rgba(21,128,61,0.08)' : 'rgba(185,28,28,0.08)',
              }}
            >
              {banner.text}
            </div>
          )}

          {/* TAB 1: LIVE RUN & 24/7 SCHEDULE */}
          {tab === 'schedule' && (
            <>
              <div className="form-section">
                <h3>Manual Newsroom Dispatch</h3>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
                  <button
                    className="btn btn-primary"
                    onClick={handleTriggerScrape}
                    disabled={isRunning}
                  >
                    <Play size={14} />
                    {isRunning ? 'Run In Progress...' : 'Scrape X & Publish Edition Now'}
                  </button>
                  <button
                    className="btn"
                    onClick={handleRebuild}
                    disabled={isRunning}
                    title="Re-run AI Editorial Desk on already-stored tweets without re-scraping X"
                  >
                    <RefreshCw size={14} />
                    Rewrite From Stored Tweets ($0)
                  </button>
                  <button className="btn" onClick={onEditionPossiblyChanged}>
                    Refresh Paper
                  </button>
                </div>

                {progressLogs.length > 0 && (
                  <div className="log-console">
                    {progressLogs.map((evt, idx) => (
                      <div key={idx}>
                        <span style={{ color: '#60a5fa' }}>[{evt.stage.toUpperCase()}]</span>{' '}
                        {evt.message}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="form-section">
                <h3>24/7 Automated Schedule</h3>
                <label
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 13.5,
                    fontWeight: 600,
                    marginBottom: 10,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={draft.schedulerEnabled}
                    onChange={(e) => setDraft({ ...draft, schedulerEnabled: e.target.checked })}
                  />
                  Enable 24/7 automated X feed scraping &amp; publishing
                </label>

                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 13,
                    marginBottom: 14,
                    color: 'var(--ink-secondary)',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={draft.autoExportStatic}
                    onChange={(e) => setDraft({ ...draft, autoExportStatic: e.target.checked })}
                  />
                  Auto-export static journalism website (<code>dist-static/</code>) after every
                  publish run
                </label>

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
                  {CRON_PRESETS.map((p) => (
                    <button
                      key={p.value}
                      type="button"
                      className={`btn ${draft.scrapeCron === p.value ? 'btn-accent' : ''}`}
                      style={{ fontSize: 11.5, padding: '4px 9px' }}
                      onClick={() => setDraft({ ...draft, scrapeCron: p.value })}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                <div className="form-grid">
                  <div className="field">
                    <label>Cron Expression</label>
                    <input
                      value={draft.scrapeCron}
                      onChange={(e) => setDraft({ ...draft, scrapeCron: e.target.value })}
                      placeholder="0 */4 * * *"
                    />
                    <span className="field-hint">
                      Standard 5-field cron (runs while server is active).
                    </span>
                  </div>
                  <div className="field">
                    <label>Edition Lookback Window (hours)</label>
                    <input
                      type="number"
                      min={6}
                      max={72}
                      value={draft.lookbackHours}
                      onChange={(e) =>
                        setDraft({ ...draft, lookbackHours: Number(e.target.value) || 24 })
                      }
                    />
                    <span className="field-hint">
                      Tweets from the last N hours merge into today&apos;s edition.
                    </span>
                  </div>
                </div>
              </div>

              <div className="form-section">
                <h3>Recent Runs</h3>
                {runs.length === 0 ? (
                  <p className="field-hint">No live scrape runs executed yet.</p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {runs.slice(0, 8).map((r) => (
                      <div
                        key={r.id}
                        style={{
                          padding: '10px 12px',
                          border: '1px solid var(--rule-subtle)',
                          borderRadius: 6,
                          fontSize: 12.5,
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            gap: 8,
                            flexWrap: 'wrap',
                          }}
                        >
                          <strong>
                            Run #{r.id} ({r.trigger} • {r.scraperMode})
                          </strong>
                          <span
                            className={`badge ${
                              r.status === 'completed'
                                ? 'badge-category'
                                : r.status === 'failed'
                                  ? 'badge-breaking'
                                  : 'badge-high'
                            }`}
                          >
                            {r.status}
                          </span>
                        </div>
                        <div className="meta-row" style={{ marginTop: 4 }}>
                          <span>{new Date(r.startedAt).toLocaleString()}</span>
                          <span>• {r.tweetsFetched} fetched ({r.newTweets} new)</span>
                          <span>• {r.storiesGenerated} stories</span>
                          <span>• {r.aiProvider}</span>
                          {r.estimatedCostUsd > 0 && (
                            <span>• ~${r.estimatedCostUsd.toFixed(4)}</span>
                          )}
                        </div>
                        {r.errorMessage && (
                          <div style={{ color: 'var(--accent-breaking)', marginTop: 4 }}>
                            {r.errorMessage}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

          {/* TAB 2: X FEED SOURCES */}
          {tab === 'sources' && (
            <>
              <div className="form-section">
                <h3>Scraper Engine Mode</h3>
                <div className="field">
                  <label>Choose how the bot reads X</label>
                  <select
                    value={draft.scraperMode}
                    onChange={(e) =>
                      setDraft({ ...draft, scraperMode: e.target.value as ScraperMode })
                    }
                  >
                    <option value="primary">
                      $0 Always-On Primary + News + Markets (Recommended — 24 France/EU &amp; Global
                      official/news/HN feeds, zero Apify lockouts)
                    </option>
                    <option value="playwright">
                      Playwright Browser Session — FREE ($0/mo), scrapes your real Home For You &amp;
                      Following feed
                    </option>
                    <option value="apify">
                      Apify Cloud + Primary Feeds (Requires Paid Apify Plan for X actors; auto-falls
                      back to $0 primary feeds on free cap)
                    </option>
                    <option value="both">
                      Hybrid (Both) — Your Playwright Home feed + Apify AI/trending wire
                    </option>
                  </select>
                </div>
              </div>

              {(draft.scraperMode === 'playwright' || draft.scraperMode === 'both') && (
                <div className="form-section">
                  <h3>Playwright Personal X Feed (Free — $0/mo)</h3>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                      padding: '10px 14px',
                      borderRadius: 6,
                      background: 'var(--bg-subtle)',
                      marginBottom: 14,
                      flexWrap: 'wrap',
                    }}
                  >
                    <span style={{ fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <CheckCircle2
                        size={15}
                        color={creds.playwrightSessionExists ? '#15803d' : '#787268'}
                      />
                      {creds.playwrightSessionExists
                        ? 'Local X browser session saved'
                        : 'Not logged into X yet'}
                    </span>
                    <button className="btn btn-accent" type="button" onClick={handleLaunchLogin}>
                      <ExternalLink size={13} />
                      Open X Login Browser
                    </button>
                  </div>

                  <div style={{ display: 'flex', gap: 16, marginBottom: 12, flexWrap: 'wrap' }}>
                    <label style={{ fontSize: 13, display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                      <input
                        type="checkbox"
                        checked={draft.playwrightTabs.includes('following')}
                        onChange={(e) => {
                          const next = e.target.checked
                            ? Array.from(new Set([...draft.playwrightTabs, 'following' as const]))
                            : draft.playwrightTabs.filter((t) => t !== 'following');
                          setDraft({ ...draft, playwrightTabs: next.length ? next : ['for_you'] });
                        }}
                      />
                      Scrape &quot;Following&quot; tab
                    </label>
                    <label style={{ fontSize: 13, display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                      <input
                        type="checkbox"
                        checked={draft.playwrightTabs.includes('for_you')}
                        onChange={(e) => {
                          const next = e.target.checked
                            ? Array.from(new Set([...draft.playwrightTabs, 'for_you' as const]))
                            : draft.playwrightTabs.filter((t) => t !== 'for_you');
                          setDraft({ ...draft, playwrightTabs: next.length ? next : ['following'] });
                        }}
                      />
                      Scrape &quot;For you&quot; tab
                    </label>
                    <label style={{ fontSize: 13, display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                      <input
                        type="checkbox"
                        checked={draft.playwrightHeadless}
                        onChange={(e) =>
                          setDraft({ ...draft, playwrightHeadless: e.target.checked })
                        }
                      />
                      Run headless in background
                    </label>
                  </div>

                  <div className="form-grid">
                    <div className="field">
                      <label>Max Posts Per Run</label>
                      <input
                        type="number"
                        min={20}
                        max={400}
                        value={draft.playwrightMaxTweets}
                        onChange={(e) =>
                          setDraft({ ...draft, playwrightMaxTweets: Number(e.target.value) || 120 })
                        }
                      />
                    </div>
                    <div className="field">
                      <label>Scroll Rounds</label>
                      <input
                        type="number"
                        min={4}
                        max={60}
                        value={draft.playwrightScrollRounds}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            playwrightScrollRounds: Number(e.target.value) || 18,
                          })
                        }
                      />
                    </div>
                  </div>

                  <div className="field">
                    <label>Optional X List URLs (one per line)</label>
                    <textarea
                      value={pwListsText}
                      onChange={(e) => setPwListsText(e.target.value)}
                      placeholder="https://x.com/i/lists/123456789"
                    />
                  </div>
                </div>
              )}

              {(draft.scraperMode === 'apify' || draft.scraperMode === 'both') && (
                <div className="form-section">
                  <h3>Apify 24/7 Cloud Scraper ({draft.apifyActorId})</h3>

                  <div className="cost-box">
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: 8,
                      }}
                    >
                      <strong style={{ fontSize: 13 }}>
                        Live 24/7 Apify Cost Estimate ({draft.apifyActorId})
                      </strong>
                      <span
                        className={`badge ${liveApifyCost.fitsFree ? 'badge-category' : 'badge-high'}`}
                      >
                        {liveApifyCost.fitsFree
                          ? 'Fits in $5/mo Apify Free Tier'
                          : 'Above $5/mo Free Tier'}
                      </span>
                    </div>
                    <div className="cost-metrics">
                      <div>
                        <div className="meta-row">Per Run ({liveApifyCost.items} posts)</div>
                        <div className="cost-metric-val">${liveApifyCost.perRun.toFixed(3)}</div>
                      </div>
                      <div>
                        <div className="meta-row">Daily ({liveApifyCost.runsPerDay} runs/day)</div>
                        <div className="cost-metric-val">${liveApifyCost.daily.toFixed(2)}</div>
                      </div>
                      <div>
                        <div className="meta-row">Monthly (30 days)</div>
                        <div className="cost-metric-val">${liveApifyCost.monthly.toFixed(2)}</div>
                      </div>
                    </div>
                    <div className="field-hint" style={{ marginTop: 8 }}>
                      {liveApifyCost.isScweet
                        ? 'Scweet pricing: $0.006/start + $0.0003/post (note: Scweet caps Apify Free Plan at 1,000 lifetime tweets; auto-fallback to ScrapeBadger is built in).'
                        : 'Verified ScrapeBadger pricing: $0 start fee + $0.00015/post ($0.15 per 1,000 posts, no Free Plan lock). Every 6h × 120 posts = ~$2.16/mo.'}
                    </div>
                  </div>

                  {/* SYNC USER'S REAL FOLLOWING LIST INTO APIFY */}
                  <div
                    style={{
                      padding: '14px 16px',
                      borderRadius: 8,
                      border: '1px solid var(--accent-ai)',
                      background: 'rgba(29, 78, 216, 0.05)',
                      marginBottom: 16,
                    }}
                  >
                    <strong style={{ fontSize: 13.5, display: 'block', marginBottom: 4 }}>
                      Make Apify Scrape YOUR Real Following Feed (Not Random Posts)
                    </strong>
                    <p className="field-hint" style={{ margin: '0 0 10px' }}>
                      Enter your X @username and import everyone you follow. Apify automatically
                      batches your followed accounts into 24-hour <code>from:</code> queries so it
                      only collects fresh posts from your real feed — with zero X login risk.
                    </p>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                      <input
                        value={draft.apifyMyHandle}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            apifyMyHandle: e.target.value.replace(/^@/, ''),
                          })
                        }
                        placeholder="your_x_username (without @)"
                        style={{
                          flex: '1 1 180px',
                          padding: '7px 11px',
                          borderRadius: 6,
                          border: '1px solid var(--rule-subtle)',
                          background: 'var(--bg-surface)',
                          color: 'var(--ink-primary)',
                          fontSize: 13,
                        }}
                      />
                      <button
                        type="button"
                        className="btn btn-accent"
                        disabled={syncingFollowing}
                        onClick={() => void handleSyncFollowing('apify')}
                      >
                        <RefreshCw size={13} />
                        {syncingFollowing ? 'Syncing...' : 'Sync Following (Apify)'}
                      </button>
                      <button
                        type="button"
                        className="btn"
                        disabled={syncingFollowing}
                        onClick={() => void handleSyncFollowing('playwright')}
                        title="Works even if your X account is private ($0)"
                      >
                        Sync via Playwright ($0)
                      </button>
                    </div>

                    <label
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        marginTop: 10,
                        fontSize: 12.5,
                        fontWeight: 600,
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={draft.apifyPersonalOnly}
                        onChange={(e) =>
                          setDraft({ ...draft, apifyPersonalOnly: e.target.checked })
                        }
                      />
                      Personal Feed Only — skip generic search queries below (only scrape my
                      followed accounts &amp; lists)
                    </label>
                  </div>

                  <div className="form-grid">
                    <div className="field">
                      <label>
                        <KeyRound size={11} /> Apify API Token{' '}
                        {creds.hasApifyToken ? '(Configured ✓)' : '(Not set)'}
                      </label>
                      <input
                        type="password"
                        value={apifyToken}
                        onChange={(e) => setApifyToken(e.target.value)}
                        placeholder={creds.hasApifyToken ? '•••••••• (leave blank to keep)' : 'apify_api_...'}
                      />
                    </div>
                    <div className="field">
                      <label>Max Posts Per Run</label>
                      <input
                        type="number"
                        min={40}
                        max={2000}
                        step={20}
                        value={draft.apifyMaxItems}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            apifyMaxItems: Math.max(40, Number(e.target.value) || 120),
                          })
                        }
                      />
                    </div>
                  </div>

                  <div className="field">
                    <label>Apify Actor Engine</label>
                    <select
                      value={draft.apifyActorId}
                      onChange={(e) => setDraft({ ...draft, apifyActorId: e.target.value })}
                    >
                      <option value="scrape.badger/twitter-tweets-scraper">
                        scrape.badger/twitter-tweets-scraper (Recommended — $0.15/1K, Free-Tier Safe)
                      </option>
                      <option value="altimis/scweet">
                        altimis/scweet (Paid Apify plans — auto-falls back to ScrapeBadger on free cap)
                      </option>
                    </select>
                  </div>

                  <div className="field">
                    <label>Monitored X @Handles or Public X List URLs (one per line)</label>
                    <textarea
                      value={apifyUrlsText}
                      onChange={(e) => setApifyUrlsText(e.target.value)}
                      placeholder={'OpenAI\nAnthropicAI\nhttps://x.com/i/lists/...'}
                    />
                  </div>

                  {/* CURATED MULTI-BEAT RADAR */}
                  <div
                    style={{
                      padding: '12px 14px',
                      borderRadius: 8,
                      border: '1px solid var(--rule-subtle)',
                      background: 'var(--bg-subtle)',
                      marginBottom: 14,
                    }}
                  >
                    <strong style={{ fontSize: 13, display: 'block', marginBottom: 6 }}>
                      Curated Multi-Beat Radar (Combined With Your Following List)
                    </strong>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
                      {(
                        [
                          ['franceNational', '🇫🇷 France & EU National Desk (FR)'],
                          ['policyLaws', 'Laws, Decrees & Shadow-Dump Policy'],
                          ['economics', 'Economics, Macro & Market Shocks'],
                          ['geopolitics', 'Geopolitics & Country Events'],
                          ['ai', 'AI Industry & Tech Policy'],
                          ['internetCulture', 'Internet Culture & Viral Slop'],
                        ] as const
                      ).map(([key, label]) => (
                        <label
                          key={key}
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(draft.beatPresets?.[key])}
                            onChange={(e) =>
                              setDraft({
                                ...draft,
                                beatPresets: {
                                  franceNational: draft.beatPresets?.franceNational ?? true,
                                  policyLaws: draft.beatPresets?.policyLaws ?? true,
                                  economics: draft.beatPresets?.economics ?? true,
                                  geopolitics: draft.beatPresets?.geopolitics ?? true,
                                  ai: draft.beatPresets?.ai ?? true,
                                  internetCulture: draft.beatPresets?.internetCulture ?? false,
                                  [key]: e.target.checked,
                                },
                              })
                            }
                          />
                          {label}
                        </label>
                      ))}
                    </div>

                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        fontSize: 12.5,
                        marginTop: 10,
                        fontWeight: 600,
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={draft.enablePrimaryFeeds ?? true}
                        onChange={(e) =>
                          setDraft({ ...draft, enablePrimaryFeeds: e.target.checked })
                        }
                      />
                      $0 Official Primary Feeds — Vie-Publique, Sénat, INSEE, CNIL, EUR-Lex, ECB,
                      Federal Register, Fed, Le Monde, France 24, CNBC &amp; BBC
                    </label>

                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        fontSize: 12.5,
                        marginTop: 6,
                        fontWeight: 600,
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={draft.enableMarketData ?? true}
                        onChange={(e) =>
                          setDraft({ ...draft, enableMarketData: e.target.checked })
                        }
                      />
                      $0 Live Market Pulse &amp; Verified Charts (CAC 40, US 10Y, Brent, Nasdaq,
                      S&amp;P 500, EUR/USD, Gold, BTC, VIX)
                    </label>

                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        fontSize: 12.5,
                        marginTop: 6,
                        fontWeight: 600,
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={draft.filterDistractionNoise ?? true}
                        onChange={(e) =>
                          setDraft({ ...draft, filterDistractionNoise: e.target.checked })
                        }
                      />
                      Anti-Distraction / Holiday News-Dump Filter — strip New Year countdowns,
                      fireworks &amp; fluff while boosting quiet laws, macro shocks &amp; geopolitics
                    </label>
                  </div>

                  {/* FACT-CHECK & RECENCY GATE */}
                  <div
                    style={{
                      padding: '12px 14px',
                      borderRadius: 8,
                      border: '1px solid var(--accent-success)',
                      background: 'rgba(21, 128, 61, 0.06)',
                      marginBottom: 14,
                    }}
                  >
                    <strong style={{ fontSize: 13, display: 'block', marginBottom: 6 }}>
                      Reverse-Search Fact-Check &amp; Anti-Slop Gate
                    </strong>
                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        fontSize: 12.5,
                        marginBottom: 6,
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={draft.enableFactCheckGate ?? true}
                        onChange={(e) =>
                          setDraft({ ...draft, enableFactCheckGate: e.target.checked })
                        }
                      />
                      Reverse-search every story across Google News, Bing News &amp; primary URLs
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
                      <input
                        type="checkbox"
                        checked={draft.strictFactCheck ?? true}
                        onChange={(e) =>
                          setDraft({ ...draft, strictFactCheck: e.target.checked })
                        }
                      />
                      Strict Gate: Block recycled old news (&gt;14d) &amp; unverified/fake rumors
                      from the journalism page (log them in &quot;Blocked Slop&quot; tab)
                    </label>
                  </div>

                  <div className="field">
                    <label>X Advanced Search Queries (one per line)</label>
                    <textarea
                      value={apifySearchText}
                      onChange={(e) => setApifySearchText(e.target.value)}
                      placeholder='(AI OR LLM OR "AI agent") min_faves:250 lang:en'
                    />
                  </div>
                </div>
              )}
            </>
          )}

          {/* TAB 3: AI EDITORIAL DESK & CATEGORIES */}
          {tab === 'ai' && (
            <>
              <div className="form-section">
                <h3>AI Journalism Provider (Multi-Provider)</h3>
                <div className="field">
                  <label>Active Provider Strategy</label>
                  <select
                    value={draft.aiProvider}
                    onChange={(e) =>
                      setDraft({ ...draft, aiProvider: e.target.value as AIProviderMode })
                    }
                  >
                    <option value="auto">
                      Auto (Gemini → OpenAI → Anthropic → Heuristic Fallback)
                    </option>
                    <option value="gemini">Google Gemini API</option>
                    <option value="openai">OpenAI / OpenRouter / OpenAI-Compatible API</option>
                    <option value="anthropic">Anthropic Claude API</option>
                    <option value="ollama">Local Ollama (Free, Private)</option>
                    <option value="heuristic">Built-in Heuristic Editor (No API Key)</option>
                  </select>
                </div>

                <div className="form-grid">
                  <div className="field">
                    <label>
                      Gemini API Key {creds.hasGeminiKey ? '(Set ✓)' : '(Not set)'}
                    </label>
                    <input
                      type="password"
                      value={geminiApiKey}
                      onChange={(e) => setGeminiApiKey(e.target.value)}
                      placeholder={creds.hasGeminiKey ? '••••••••' : 'AIza...'}
                    />
                  </div>
                  <div className="field">
                    <label>Gemini Model</label>
                    <input
                      value={draft.geminiModel}
                      onChange={(e) => setDraft({ ...draft, geminiModel: e.target.value })}
                    />
                  </div>

                  <div className="field">
                    <label>
                      OpenAI / OpenRouter Key {creds.hasOpenaiKey ? '(Set ✓)' : '(Not set)'}
                    </label>
                    <input
                      type="password"
                      value={openaiApiKey}
                      onChange={(e) => setOpenaiApiKey(e.target.value)}
                      placeholder={creds.hasOpenaiKey ? '••••••••' : 'sk-...'}
                    />
                  </div>
                  <div className="field">
                    <label>OpenAI Model</label>
                    <input
                      value={draft.openaiModel}
                      onChange={(e) => setDraft({ ...draft, openaiModel: e.target.value })}
                    />
                  </div>
                </div>

                <div className="field">
                  <label>OpenAI Base URL (change for OpenRouter, Groq, DeepSeek, etc.)</label>
                  <input
                    value={draft.openaiBaseUrl}
                    onChange={(e) => setDraft({ ...draft, openaiBaseUrl: e.target.value })}
                  />
                </div>

                <div className="form-grid">
                  <div className="field">
                    <label>
                      Anthropic Key {creds.hasAnthropicKey ? '(Set ✓)' : '(Not set)'}
                    </label>
                    <input
                      type="password"
                      value={anthropicApiKey}
                      onChange={(e) => setAnthropicApiKey(e.target.value)}
                      placeholder={creds.hasAnthropicKey ? '••••••••' : 'sk-ant-...'}
                    />
                  </div>
                  <div className="field">
                    <label>Anthropic Model</label>
                    <input
                      value={draft.anthropicModel}
                      onChange={(e) => setDraft({ ...draft, anthropicModel: e.target.value })}
                    />
                  </div>

                  <div className="field">
                    <label>Ollama Base URL</label>
                    <input
                      value={draft.ollamaBaseUrl}
                      onChange={(e) => setDraft({ ...draft, ollamaBaseUrl: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label>Ollama Model</label>
                    <input
                      value={draft.ollamaModel}
                      onChange={(e) => setDraft({ ...draft, ollamaModel: e.target.value })}
                    />
                  </div>
                </div>
              </div>

              <div className="form-section">
                <h3>Publication Identity &amp; Editorial Focus</h3>
                <div className="form-grid">
                  <div className="field">
                    <label>Newspaper Name</label>
                    <input
                      value={draft.publicationName}
                      onChange={(e) => setDraft({ ...draft, publicationName: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label>Masthead Tagline</label>
                    <input
                      value={draft.publicationTagline}
                      onChange={(e) => setDraft({ ...draft, publicationTagline: e.target.value })}
                    />
                  </div>
                </div>

                <div className="field">
                  <label>Editorial Focus &amp; Priority Beats</label>
                  <textarea
                    value={draft.editorialFocus}
                    onChange={(e) => setDraft({ ...draft, editorialFocus: e.target.value })}
                  />
                </div>
              </div>

              <div className="form-section">
                <h3>Newspaper Sections / Categories</h3>
                <p className="field-hint" style={{ marginTop: 0, marginBottom: 12 }}>
                  Important stories always headline the front page &amp; Important tab, and every
                  article is filed into one of these sections:
                </p>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
                  {draft.categories.map((cat) => (
                    <div
                      key={cat.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                        padding: '8px 12px',
                        borderRadius: 6,
                        border: '1px solid var(--rule-subtle)',
                      }}
                    >
                      <div>
                        <strong style={{ fontSize: 13 }}>{cat.name}</strong>
                        <div className="field-hint">{cat.description}</div>
                      </div>
                      <button
                        type="button"
                        className="icon-btn-subtle"
                        onClick={() => removeCategory(cat.name)}
                        title="Remove category"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="form-grid">
                  <input
                    placeholder="New category name (e.g. Crypto & Macro)"
                    value={newCatName}
                    onChange={(e) => setNewCatName(e.target.value)}
                    style={{
                      padding: '8px 11px',
                      borderRadius: 6,
                      border: '1px solid var(--rule-subtle)',
                      background: 'var(--bg-page)',
                      color: 'var(--ink-primary)',
                      fontSize: 13,
                    }}
                  />
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      placeholder="Short editorial description"
                      value={newCatDesc}
                      onChange={(e) => setNewCatDesc(e.target.value)}
                      style={{
                        flex: 1,
                        padding: '8px 11px',
                        borderRadius: 6,
                        border: '1px solid var(--rule-subtle)',
                        background: 'var(--bg-page)',
                        color: 'var(--ink-primary)',
                        fontSize: 13,
                      }}
                    />
                    <button type="button" className="btn" onClick={addCategory}>
                      <Plus size={14} /> Add
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}

          {/* TAB 4: STATIC SITE EXPORT */}
          {tab === 'export' && (
            <div className="form-section">
              <h3>Export Standalone Static Journalism Website</h3>
              <p style={{ fontSize: 13.5, color: 'var(--ink-secondary)', marginTop: 0 }}>
                Package your latest editions and stories into a self-contained static website inside{' '}
                <code>dist-static/</code> (zero API keys included). Drop that folder onto Vercel,
                Netlify, Cloudflare Pages, or GitHub Pages to read your AI broadsheet on your phone
                from anywhere.
              </p>
              <button className="btn btn-primary" onClick={handleExport}>
                <Download size={14} />
                Export Static Bundle Now
              </button>
              {exportStatus && (
                <p
                  style={{
                    marginTop: 12,
                    padding: '10px 12px',
                    borderRadius: 6,
                    background: 'var(--bg-subtle)',
                    fontFamily: 'var(--font-mono)',
                    fontSize: 12,
                  }}
                >
                  {exportStatus}
                </p>
              )}
              <p className="field-hint" style={{ marginTop: 12 }}>
                CLI equivalent: <code>npm run export</code> (automatically builds frontend +
                packages latest SQLite editions into <code>dist-static/</code>).
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
