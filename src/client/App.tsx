import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownWideNarrow,
  ArrowRight,
  ArrowUpNarrowWide,
  Flame,
  ListOrdered,
  Settings,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import {
  DEFAULT_CATEGORIES,
  Edition,
  EditionWithStories,
  PipelineProgressEvent,
  PriorityTier,
  Story,
} from '../shared/types';
import {
  SettingsPayload,
  fetchBookmarkedStories,
  fetchEdition,
  fetchEditionsList,
  fetchSettings,
  getStaticBundleInfo,
  isStaticMode,
  searchAllStories,
  toggleStoryFlagsApi,
  triggerRunNow,
} from './api';
import {
  Language,
  UI_COPY,
  detectInitialLanguage,
  localizeEdition,
  localizeStory,
  priorityTierLabel,
  translateCategoryDesc,
  translateCategoryName,
} from './i18n';
import { ActiveView, Masthead } from './components/Masthead';
import { BreakingBanner } from './components/BreakingBanner';
import { DailyBriefing } from './components/DailyBriefing';
import { PriorityChecklist } from './components/PriorityChecklist';
import { StoryCard } from './components/StoryCard';
import { ArticleModal } from './components/ArticleModal';
import { RawWireView } from './components/RawWireView';
import { NewsroomPanel } from './components/NewsroomPanel';

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('daily-signal-theme');
    return saved === 'dark' ? 'dark' : 'light';
  });

  const [lang, setLang] = useState<Language>(() => detectInitialLanguage());

  const [editions, setEditions] = useState<Edition[]>([]);
  const [currentEdition, setCurrentEdition] = useState<EditionWithStories | null>(null);
  const [settingsPayload, setSettingsPayload] = useState<SettingsPayload | null>(null);
  const [activeView, setActiveView] = useState<ActiveView>({ kind: 'frontpage' });
  const [selectedStoryId, setSelectedStoryId] = useState<string | null>(null);
  const [newsroomOpen, setNewsroomOpen] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Story[]>([]);
  const [bookmarkedStories, setBookmarkedStories] = useState<Story[]>([]);

  const [sortDirection, setSortDirection] = useState<'most_important' | 'least_important'>(
    'most_important',
  );
  const [tierFilter, setTierFilter] = useState<'all' | PriorityTier>('all');
  const [rankedCategoryFilter, setRankedCategoryFilter] = useState<string>('all');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [isRunning, setIsRunning] = useState(false);
  const [progressLogs, setProgressLogs] = useState<PipelineProgressEvent[]>([]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('daily-signal-theme', theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = lang;
    localStorage.setItem('daily-signal-lang', lang);
  }, [lang]);

  const handleChangeLang = (next: Language) => {
    setLang(next);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('lang', next);
      window.history.replaceState({}, '', url.toString());
    } catch {
      // Ignore if URL API unavailable
    }
  };

  const loadAll = useCallback(async (targetDate?: string) => {
    setError(null);
    try {
      const [listPayload, editionData, settingsData] = await Promise.all([
        fetchEditionsList(),
        fetchEdition(targetDate),
        fetchSettings(),
      ]);
      setEditions(listPayload.editions);
      setCurrentEdition(editionData);
      if (settingsData) setSettingsPayload(settingsData);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load The Daily Signal.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (isStaticMode()) return;
    let source: EventSource | null = null;
    try {
      source = new EventSource('/api/events');
      source.addEventListener('snapshot', (e) => {
        const data = JSON.parse((e as MessageEvent).data) as {
          isRunning: boolean;
          recentProgress: PipelineProgressEvent[];
        };
        setIsRunning(data.isRunning);
        if (data.recentProgress?.length) setProgressLogs(data.recentProgress);
      });
      source.addEventListener('progress', (e) => {
        const evt = JSON.parse((e as MessageEvent).data) as PipelineProgressEvent;
        setProgressLogs((prev) => [...prev.slice(-45), evt]);
        if (evt.stage === 'completed' || evt.stage === 'failed') {
          setIsRunning(false);
          if (evt.stage === 'completed') {
            void loadAll();
          }
        } else {
          setIsRunning(true);
        }
      });
    } catch {
      // Ignore in static-only hosting
    }
    return () => {
      source?.close();
    };
  }, [loadAll]);

  useEffect(() => {
    if (activeView.kind === 'saved') {
      void fetchBookmarkedStories()
        .then(setBookmarkedStories)
        .catch(() => setBookmarkedStories([]));
    }
  }, [activeView]);

  const t = UI_COPY[lang];
  const staticInfo = getStaticBundleInfo();
  const publicationName =
    settingsPayload?.settings.publicationName ||
    staticInfo?.publicationName ||
    'The Daily Signal';
  const publicationTagline =
    settingsPayload?.settings.publicationTagline ||
    staticInfo?.publicationTagline ||
    t.taglineFallback;
  const categories =
    settingsPayload?.settings.categories || staticInfo?.categories || DEFAULT_CATEGORIES;

  // Localize active edition + stories cleanly for EN or FR
  const localizedEdition = useMemo(
    () => (currentEdition ? localizeEdition(currentEdition, lang) : null),
    [currentEdition, lang],
  );

  const stories = useMemo(
    () => (currentEdition?.stories || []).map((s) => localizeStory(s, lang)),
    [currentEdition, lang],
  );

  const rejectedStories = useMemo(
    () => (currentEdition?.rejectedStories || []).map((s) => localizeStory(s, lang)),
    [currentEdition, lang],
  );

  const localizedSearchResults = useMemo(
    () => searchResults.map((s) => localizeStory(s, lang)),
    [searchResults, lang],
  );

  const localizedBookmarks = useMemo(
    () => bookmarkedStories.map((s) => localizeStory(s, lang)),
    [bookmarkedStories, lang],
  );

  const selectedStory = useMemo(() => {
    if (!selectedStoryId) return null;
    return (
      stories.find((s) => s.id === selectedStoryId) ||
      rejectedStories.find((s) => s.id === selectedStoryId) ||
      localizedSearchResults.find((s) => s.id === selectedStoryId) ||
      localizedBookmarks.find((s) => s.id === selectedStoryId) ||
      null
    );
  }, [selectedStoryId, stories, rejectedStories, localizedSearchResults, localizedBookmarks]);

  const importantStories = useMemo(
    () =>
      stories
        .filter((s) => s.isImportant)
        .sort((a, b) => a.readingRank - b.readingRank || b.importanceScore - a.importanceScore),
    [stories],
  );

  const storyCountsByCategory = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const s of stories) {
      counts[s.category] = (counts[s.category] || 0) + 1;
    }
    return counts;
  }, [stories]);

  const rankedStories = useMemo(() => {
    const filtered = stories.filter((s) => {
      if (tierFilter !== 'all' && s.priorityTier !== tierFilter) return false;
      if (rankedCategoryFilter !== 'all' && s.category !== rankedCategoryFilter) return false;
      return true;
    });
    return [...filtered].sort((a, b) =>
      sortDirection === 'most_important'
        ? a.readingRank - b.readingRank || b.importanceScore - a.importanceScore
        : b.readingRank - a.readingRank || a.importanceScore - b.importanceScore,
    );
  }, [stories, tierFilter, rankedCategoryFilter, sortDirection]);

  const storiesByCategory = useMemo(() => {
    const map = new Map<string, Story[]>();
    for (const cat of categories) map.set(cat.name, []);
    for (const s of stories) {
      const list = map.get(s.category);
      if (list) list.push(s);
      else map.set(s.category, [s]);
    }
    for (const [k, list] of map.entries()) {
      map.set(
        k,
        [...list].sort((a, b) => a.readingRank - b.readingRank || b.importanceScore - a.importanceScore),
      );
    }
    return map;
  }, [categories, stories]);

  const handleSelectEditionDate = async (date: string) => {
    setLoading(true);
    await loadAll(date);
    setActiveView({ kind: 'frontpage' });
  };

  const handleSearchSubmit = async () => {
    const q = searchQuery.trim();
    if (!q) {
      setActiveView({ kind: 'frontpage' });
      return;
    }
    const found = await searchAllStories(q);
    setSearchResults(found);
    setActiveView({ kind: 'search', query: q });
  };

  const patchStoryInState = (updated: Story) => {
    setCurrentEdition((prev) =>
      prev
        ? { ...prev, stories: prev.stories.map((s) => (s.id === updated.id ? updated : s)) }
        : prev,
    );
    setSearchResults((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    setBookmarkedStories((prev) =>
      updated.bookmarked
        ? prev.some((s) => s.id === updated.id)
          ? prev.map((s) => (s.id === updated.id ? updated : s))
          : [updated, ...prev]
        : prev.filter((s) => s.id !== updated.id),
    );
  };

  const handleToggleBookmark = async (story: Story, e: React.MouseEvent) => {
    e.stopPropagation();
    if (isStaticMode()) return;
    const updated = await toggleStoryFlagsApi(story.id, { bookmarked: !story.bookmarked });
    patchStoryInState(updated);
  };

  const handleToggleRead = async (story: Story) => {
    if (isStaticMode()) return;
    const updated = await toggleStoryFlagsApi(story.id, { isRead: !story.isRead });
    patchStoryInState(updated);
  };

  const handleOpenStory = async (story: Story) => {
    setSelectedStoryId(story.id);
    if (!story.isRead && !isStaticMode()) {
      try {
        const updated = await toggleStoryFlagsApi(story.id, { isRead: true });
        patchStoryInState(updated);
      } catch {
        // Non-blocking
      }
    }
  };

  const handleRunNow = async () => {
    try {
      setProgressLogs([]);
      setIsRunning(true);
      await triggerRunNow();
    } catch (err) {
      setIsRunning(false);
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const latestProgress = progressLogs[progressLogs.length - 1];

  return (
    <div>
      <Masthead
        lang={lang}
        onChangeLang={handleChangeLang}
        publicationName={publicationName}
        publicationTagline={publicationTagline}
        editions={editions}
        currentEdition={localizedEdition}
        categories={categories}
        storyCountsByCategory={storyCountsByCategory}
        importantCount={importantStories.length}
        blockedCount={rejectedStories.length}
        activeView={activeView}
        onSelectView={setActiveView}
        onSelectEditionDate={handleSelectEditionDate}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onSearchSubmit={handleSearchSubmit}
        theme={theme}
        onToggleTheme={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
        schedulerEnabled={settingsPayload?.scheduler.enabled ?? false}
        schedulerCron={settingsPayload?.scheduler.cronExpression || '0 */6 * * *'}
        isRunning={isRunning}
        staticReadOnly={isStaticMode()}
        onRunNow={handleRunNow}
        onOpenNewsroom={() => setNewsroomOpen(true)}
      />

      <main className="container">
        {error && (
          <div
            style={{
              marginTop: 18,
              padding: '12px 16px',
              borderRadius: 8,
              border: '1px solid var(--accent-breaking)',
              background: 'var(--bg-important)',
              color: 'var(--accent-breaking)',
              fontSize: 13.5,
            }}
          >
            {error}
          </div>
        )}

        {isRunning && latestProgress && (
          <div className="live-progress-bar">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                fontSize: 13,
              }}
            >
              <span>
                <strong style={{ color: 'var(--accent-ai)', marginRight: 8 }}>
                  [{latestProgress.stage.toUpperCase()}]
                </strong>
                {latestProgress.message}
              </span>
              <span className="meta-row">{latestProgress.progress ?? 0}%</span>
            </div>
            <div className="progress-track">
              <div
                className="progress-fill"
                style={{ width: `${Math.min(100, latestProgress.progress ?? 15)}%` }}
              />
            </div>
          </div>
        )}

        {localizedEdition?.isDemo && !isStaticMode() && (
          <div className="demo-callout">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Sparkles size={18} color="var(--accent-ai)" />
              <div>
                <strong>
                  {lang === 'fr' ? 'Aperçu Édition Démo.' : 'Previewing Sample Edition.'}
                </strong>{' '}
                {lang === 'fr'
                  ? 'Connectez Apify ou Playwright dans Rédaction & Réglages pour générer votre vraie édition.'
                  : 'Connect Apify or Playwright in Newsroom Setup to publish live daily journalism.'}
              </div>
            </div>
            <button className="btn btn-accent" onClick={() => setNewsroomOpen(true)}>
              <Settings size={14} /> {t.newsroomSetup}
            </button>
          </div>
        )}

        {loading && !localizedEdition ? (
          <p style={{ padding: '48px 0', textAlign: 'center', color: 'var(--ink-muted)' }}>
            {t.loading}
          </p>
        ) : activeView.kind === 'wire' ? (
          <RawWireView
            lang={lang}
            onSelectStoryById={(storyId) => {
              const found = stories.find((s) => s.id === storyId);
              if (found) void handleOpenStory(found);
            }}
          />
        ) : activeView.kind === 'blocked' ? (
          <section className="category-band">
            <div className="category-band-header" style={{ borderTopColor: 'var(--accent-breaking)' }}>
              <div className="category-band-title-wrap">
                <ShieldAlert size={20} color="var(--accent-breaking)" />
                <h2 className="category-band-title">
                  {t.blockedTitle} ({rejectedStories.length})
                </h2>
              </div>
              <span className="category-band-desc">{t.blockedDesc}</span>
            </div>

            {rejectedStories.length === 0 ? (
              <p className="field-hint">{t.noBlocked}</p>
            ) : (
              <div className="stories-grid">
                {rejectedStories.map((story) => (
                  <StoryCard
                    key={story.id}
                    lang={lang}
                    story={story}
                    showCategoryBadge
                    onOpen={handleOpenStory}
                    onToggleBookmark={handleToggleBookmark}
                  />
                ))}
              </div>
            )}
          </section>
        ) : activeView.kind === 'saved' ? (
          <section className="category-band">
            <div className="category-band-header">
              <h2 className="category-band-title">
                {t.savedTitle} ({localizedBookmarks.length})
              </h2>
            </div>
            {localizedBookmarks.length === 0 ? (
              <p className="field-hint">{t.noSaved}</p>
            ) : (
              <div className="stories-grid">
                {localizedBookmarks.map((story) => (
                  <StoryCard
                    key={story.id}
                    lang={lang}
                    story={story}
                    showCategoryBadge
                    onOpen={handleOpenStory}
                    onToggleBookmark={handleToggleBookmark}
                  />
                ))}
              </div>
            )}
          </section>
        ) : activeView.kind === 'search' ? (
          <section className="category-band">
            <div className="category-band-header">
              <h2 className="category-band-title">
                &ldquo;{activeView.query}&rdquo; ({localizedSearchResults.length})
              </h2>
              <button
                className="btn"
                onClick={() => {
                  setSearchQuery('');
                  setActiveView({ kind: 'frontpage' });
                }}
              >
                {t.backToFront}
              </button>
            </div>
            {localizedSearchResults.length === 0 ? (
              <p className="field-hint">0</p>
            ) : (
              <div className="stories-grid">
                {localizedSearchResults.map((story) => (
                  <StoryCard
                    key={story.id}
                    lang={lang}
                    story={story}
                    showCategoryBadge
                    onOpen={handleOpenStory}
                    onToggleBookmark={handleToggleBookmark}
                  />
                ))}
              </div>
            )}
          </section>
        ) : activeView.kind === 'ranked' ? (
          <section className="category-band">
            <div className="category-band-header">
              <div className="category-band-title-wrap">
                <ListOrdered size={20} color="var(--accent-ai)" />
                <h2 className="category-band-title">
                  {t.allStoriesRanked} ({rankedStories.length} {t.of} {stories.length})
                </h2>
              </div>
              <span className="category-band-desc">
                {sortDirection === 'most_important' ? t.mostToLeast : t.leastToMost}
              </span>
            </div>

            <div className="rank-controls-bar">
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <button
                  className={`btn ${sortDirection === 'most_important' ? 'btn-primary' : ''}`}
                  onClick={() => setSortDirection('most_important')}
                >
                  <ArrowDownWideNarrow size={14} /> {t.mostToLeast}
                </button>
                <button
                  className={`btn ${sortDirection === 'least_important' ? 'btn-primary' : ''}`}
                  onClick={() => setSortDirection('least_important')}
                >
                  <ArrowUpNarrowWide size={14} /> {t.leastToMost}
                </button>
              </div>

              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <button
                  className={`nav-pill ${tierFilter === 'all' ? 'active' : ''}`}
                  style={{ padding: '4px 10px', fontSize: 12 }}
                  onClick={() => setTierFilter('all')}
                >
                  {t.allTiers}
                </button>
                {(['must_read', 'should_read', 'worth_scanning', 'optional'] as const).map(
                  (tierKey) => (
                    <button
                      key={tierKey}
                      className={`nav-pill ${tierFilter === tierKey ? 'active' : ''}`}
                      style={{ padding: '4px 10px', fontSize: 12 }}
                      onClick={() => setTierFilter(tierKey)}
                    >
                      {priorityTierLabel(tierKey, lang).shortLabel}
                    </button>
                  ),
                )}

                <select
                  aria-label="Filter ranked stories by category"
                  value={rankedCategoryFilter}
                  onChange={(e) => setRankedCategoryFilter(e.target.value)}
                  style={{
                    padding: '5px 9px',
                    fontSize: 12,
                    borderRadius: 6,
                    border: '1px solid var(--rule-subtle)',
                    background: 'var(--bg-surface)',
                    color: 'var(--ink-primary)',
                  }}
                >
                  <option value="all">{t.allCategories}</option>
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.name}>
                      {translateCategoryName(cat.name, lang)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {rankedStories.length === 0 ? (
              <p className="field-hint">—</p>
            ) : (
              <div className="stories-grid">
                {rankedStories.map((story) => (
                  <StoryCard
                    key={story.id}
                    lang={lang}
                    story={story}
                    showCategoryBadge
                    onOpen={handleOpenStory}
                    onToggleBookmark={handleToggleBookmark}
                  />
                ))}
              </div>
            )}
          </section>
        ) : activeView.kind === 'important' ? (
          <section className="category-band">
            <div className="category-band-header" style={{ borderTopColor: 'var(--accent-breaking)' }}>
              <div className="category-band-title-wrap">
                <Flame size={20} color="var(--accent-breaking)" />
                <h2 className="category-band-title">{t.importantDeskTitle}</h2>
              </div>
              <span className="category-band-desc">{t.importantDeskDesc}</span>
            </div>
            <div className="stories-grid">
              {importantStories.map((story) => (
                <StoryCard
                  key={story.id}
                  lang={lang}
                  story={story}
                  showCategoryBadge
                  onOpen={handleOpenStory}
                  onToggleBookmark={handleToggleBookmark}
                />
              ))}
            </div>
          </section>
        ) : activeView.kind === 'category' ? (
          <section className="category-band">
            {(() => {
              const catMeta = categories.find((c) => c.name === activeView.category);
              const baseStories = storiesByCategory.get(activeView.category) || [];
              const catStories =
                sortDirection === 'most_important' ? baseStories : [...baseStories].reverse();
              return (
                <>
                  <div className="category-band-header">
                    <div>
                      <div className="category-band-title-wrap">
                        <span
                          className="category-accent-bar"
                          style={{ background: catMeta?.accent || 'var(--accent-ai)' }}
                        />
                        <h2 className="category-band-title">
                          {translateCategoryName(activeView.category, lang)}
                        </h2>
                      </div>
                      <span className="category-band-desc">
                        {catMeta ? translateCategoryDesc(catMeta, lang) : ''} ({catStories.length}{' '}
                        {catStories.length === 1 ? t.report : t.reports})
                      </span>
                    </div>

                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        className={`btn ${sortDirection === 'most_important' ? 'btn-primary' : ''}`}
                        onClick={() => setSortDirection('most_important')}
                      >
                        <ArrowDownWideNarrow size={13} /> {t.mostToLeastShort}
                      </button>
                      <button
                        className={`btn ${sortDirection === 'least_important' ? 'btn-primary' : ''}`}
                        onClick={() => setSortDirection('least_important')}
                      >
                        <ArrowUpNarrowWide size={13} /> {t.leastToMostShort}
                      </button>
                    </div>
                  </div>
                  {catStories.length === 0 ? (
                    <p className="field-hint">—</p>
                  ) : (
                    <div className="stories-grid">
                      {catStories.map((story) => (
                        <StoryCard
                          key={story.id}
                          lang={lang}
                          story={story}
                          onOpen={handleOpenStory}
                          onToggleBookmark={handleToggleBookmark}
                        />
                      ))}
                    </div>
                  )}
                </>
              );
            })()}
          </section>
        ) : (
          localizedEdition && (
            <>
              <BreakingBanner
                lang={lang}
                importantStories={importantStories}
                fallbackStories={stories}
                onOpenStory={handleOpenStory}
                onToggleBookmark={handleToggleBookmark}
              />

              <DailyBriefing lang={lang} edition={localizedEdition} />

              <PriorityChecklist
                lang={lang}
                stories={stories}
                onOpenStory={handleOpenStory}
                onViewAllRanked={() => {
                  setSortDirection('most_important');
                  setTierFilter('all');
                  setRankedCategoryFilter('all');
                  setActiveView({ kind: 'ranked' });
                }}
              />

              {categories.map((cat) => {
                const catStories = storiesByCategory.get(cat.name) || [];
                if (catStories.length === 0) return null;
                return (
                  <section key={cat.id} className="category-band">
                    <div className="category-band-header">
                      <div>
                        <div className="category-band-title-wrap">
                          <span
                            className="category-accent-bar"
                            style={{ background: cat.accent }}
                          />
                          <h2 className="category-band-title">
                            {translateCategoryName(cat.name, lang)}
                          </h2>
                        </div>
                        <div className="category-band-desc">
                          {translateCategoryDesc(cat, lang)}
                        </div>
                      </div>

                      <button
                        className="btn"
                        onClick={() => setActiveView({ kind: 'category', category: cat.name })}
                      >
                        {t.section} ({catStories.length}) <ArrowRight size={13} />
                      </button>
                    </div>

                    <div className="stories-grid">
                      {catStories.slice(0, 6).map((story) => (
                        <StoryCard
                          key={story.id}
                          lang={lang}
                          story={story}
                          onOpen={handleOpenStory}
                          onToggleBookmark={handleToggleBookmark}
                        />
                      ))}
                    </div>
                  </section>
                );
              })}
            </>
          )
        )}

        <footer className="site-footer">
          <span>
            <strong>{publicationName}</strong> — {t.footerSub}
          </span>
          <span>
            {localizedEdition
              ? `${lang === 'fr' ? 'Édition' : 'Edition'} #${localizedEdition.editionNumber} • ${t.updated} ${new Date(localizedEdition.updatedAt).toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-US')}`
              : 'Ready'}
          </span>
        </footer>
      </main>

      {selectedStory && (
        <ArticleModal
          lang={lang}
          story={selectedStory}
          onClose={() => setSelectedStoryId(null)}
          onToggleBookmark={handleToggleBookmark}
          onToggleRead={handleToggleRead}
        />
      )}

      {newsroomOpen && settingsPayload && (
        <NewsroomPanel
          settingsPayload={settingsPayload}
          isRunning={isRunning}
          progressLogs={progressLogs}
          onClose={() => setNewsroomOpen(false)}
          onSettingsUpdated={(updated) => setSettingsPayload(updated)}
          onEditionPossiblyChanged={() => void loadAll()}
        />
      )}
    </div>
  );
}
