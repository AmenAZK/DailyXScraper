import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownWideNarrow,
  ArrowRight,
  ArrowUp,
  ArrowUpNarrowWide,
  Bookmark,
  Flame,
  ListOrdered,
  Newspaper,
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
import {
  ReaderFontFamily,
  ReaderFontSize,
  ThemeMode,
  loadInitialTheme,
  loadReaderPrefs,
} from './theme';
import { ActiveView, Masthead } from './components/Masthead';
import { MarketPulseBar } from './components/MarketPulseBar';
import { BreakingBanner } from './components/BreakingBanner';
import { DailyBriefing } from './components/DailyBriefing';
import { PriorityChecklist } from './components/PriorityChecklist';
import { Reveal, usePageScrollProgress } from './components/Reveal';
import { StoryCard } from './components/StoryCard';
import { ArticleModal } from './components/ArticleModal';
import { RawWireView } from './components/RawWireView';
import { NewsroomPanel } from './components/NewsroomPanel';
import { MiniAudioBar } from './components/MiniAudioBar';
import { useAudio } from './AudioContext';

function loadLocalSet(key: string): Set<string> {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? (JSON.parse(raw) as string[]) : [];
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

function saveLocalSet(key: string, set: Set<string>): void {
  try {
    localStorage.setItem(key, JSON.stringify(Array.from(set)));
  } catch {
    // Ignore storage quota errors
  }
}

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>(() => loadInitialTheme());
  const [lang, setLang] = useState<Language>(() => detectInitialLanguage());
  const initialReader = useMemo(() => loadReaderPrefs(), []);
  const [fontSize, setFontSize] = useState<ReaderFontSize>(initialReader.fontSize);
  const [fontFamily, setFontFamily] = useState<ReaderFontFamily>(initialReader.fontFamily);

  const [editions, setEditions] = useState<Edition[]>([]);
  const [currentEdition, setCurrentEdition] = useState<EditionWithStories | null>(null);
  const [settingsPayload, setSettingsPayload] = useState<SettingsPayload | null>(null);
  const [activeView, setActiveView] = useState<ActiveView>({ kind: 'frontpage' });
  const [selectedStoryId, setSelectedStoryId] = useState<string | null>(null);
  const [openInFocusMode, setOpenInFocusMode] = useState(false);
  const [newsroomOpen, setNewsroomOpen] = useState(false);

  // Client-side bookmark & read state (enables bookmarks & read checkmarks even on static GitHub Pages!)
  const [localBookmarks, setLocalBookmarks] = useState<Set<string>>(() =>
    loadLocalSet('daily-signal-bookmarks'),
  );
  const [localReads, setLocalReads] = useState<Set<string>>(() =>
    loadLocalSet('daily-signal-reads'),
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Story[]>([]);
  const [serverBookmarks, setServerBookmarks] = useState<Story[]>([]);

  const [sortDirection, setSortDirection] = useState<'most_important' | 'least_important'>(
    'most_important',
  );
  const [tierFilter, setTierFilter] = useState<'all' | PriorityTier>('all');
  const [rankedCategoryFilter, setRankedCategoryFilter] = useState<string>('all');
  const [scopeFilter, setScopeFilter] = useState<'all' | 'national' | 'international'>('all');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [isRunning, setIsRunning] = useState(false);
  const [progressLogs, setProgressLogs] = useState<PipelineProgressEvent[]>([]);

  const { progress: pageScrollProgress, scrolled } = usePageScrollProgress();
  const { track: activeAudioTrack } = useAudio();

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('daily-signal-theme', theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = lang;
    localStorage.setItem('daily-signal-lang', lang);
  }, [lang]);

  useEffect(() => {
    localStorage.setItem('daily-signal-font-size', fontSize);
  }, [fontSize]);

  useEffect(() => {
    localStorage.setItem('daily-signal-font-family', fontFamily);
  }, [fontFamily]);

  const handleChangeLang = (next: Language) => {
    setLang(next);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('lang', next);
      window.history.replaceState({}, '', url.toString());
    } catch {
      // ignore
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

  // Deep-link support: ?story=<slug>&focus=1 opens that exact story once on initial load
  const deepLinkHandledRef = useRef(false);
  useEffect(() => {
    if (!currentEdition || deepLinkHandledRef.current) return;
    const params = new URLSearchParams(window.location.search);
    const storySlug = params.get('story');
    if (!storySlug) {
      deepLinkHandledRef.current = true;
      return;
    }
    const all = [...currentEdition.stories, ...(currentEdition.rejectedStories || [])];
    const match = all.find((s) => s.slug === storySlug || s.id === storySlug);
    if (match) {
      deepLinkHandledRef.current = true;
      setOpenInFocusMode(params.get('focus') === '1');
      setSelectedStoryId(match.id);
    }
  }, [currentEdition]);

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
          if (evt.stage === 'completed') void loadAll();
        } else {
          setIsRunning(true);
        }
      });
    } catch {
      // Ignore on static host
    }
    return () => {
      source?.close();
    };
  }, [loadAll]);

  useEffect(() => {
    if (activeView.kind === 'saved' && !isStaticMode()) {
      void fetchBookmarkedStories()
        .then(setServerBookmarks)
        .catch(() => setServerBookmarks([]));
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

  const hydrateFlags = useCallback(
    (story: Story): Story => {
      const localized = localizeStory(story, lang);
      if (!isStaticMode()) return localized;
      return {
        ...localized,
        bookmarked: localBookmarks.has(story.id) || story.bookmarked,
        isRead: localReads.has(story.id) || story.isRead,
      };
    },
    [lang, localBookmarks, localReads],
  );

  const localizedEdition = useMemo(
    () => (currentEdition ? localizeEdition(currentEdition, lang) : null),
    [currentEdition, lang],
  );

  const allStories = useMemo(
    () => (currentEdition?.stories || []).map(hydrateFlags),
    [currentEdition, hydrateFlags],
  );

  const nationalCount = useMemo(
    () => allStories.filter((s) => s.scope === 'national').length,
    [allStories],
  );

  const internationalCount = useMemo(
    () => allStories.filter((s) => s.scope !== 'national').length,
    [allStories],
  );

  const stories = useMemo(() => {
    if (scopeFilter === 'all') return allStories;
    return allStories.filter((s) =>
      scopeFilter === 'national' ? s.scope === 'national' : s.scope !== 'national',
    );
  }, [allStories, scopeFilter]);

  const rejectedStories = useMemo(
    () => (currentEdition?.rejectedStories || []).map(hydrateFlags),
    [currentEdition, hydrateFlags],
  );

  const localizedSearchResults = useMemo(
    () => searchResults.map(hydrateFlags),
    [searchResults, hydrateFlags],
  );

  const localizedBookmarks = useMemo(() => {
    if (isStaticMode()) {
      const bundle = getStaticBundleInfo();
      const allStatic = (bundle?.editions || []).flatMap((e) => e.stories);
      return allStatic.map(hydrateFlags).filter((s) => s.bookmarked);
    }
    return serverBookmarks.map(hydrateFlags);
  }, [serverBookmarks, hydrateFlags]);

  const orderedStoriesForNav = useMemo(
    () => [...stories].sort((a, b) => a.readingRank - b.readingRank),
    [stories],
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

  const selectedNavIndex = useMemo(
    () => (selectedStoryId ? orderedStoriesForNav.findIndex((s) => s.id === selectedStoryId) : -1),
    [selectedStoryId, orderedStoriesForNav],
  );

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

  const audiobookCount = useMemo(
    () => stories.filter((s) => Boolean(s.audioUrlEn || s.audioUrlFr)).length,
    [stories],
  );

  const totalReadMinutes = useMemo(
    () => stories.reduce((sum, s) => sum + (s.readTimeMinutes || 3), 0),
    [stories],
  );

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

  const handleSelectView = (view: ActiveView) => {
    setActiveView(view);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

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
    setServerBookmarks((prev) =>
      updated.bookmarked
        ? prev.some((s) => s.id === updated.id)
          ? prev.map((s) => (s.id === updated.id ? updated : s))
          : [updated, ...prev]
        : prev.filter((s) => s.id !== updated.id),
    );
  };

  const handleToggleBookmark = async (story: Story, e: React.MouseEvent) => {
    e.stopPropagation();
    if (isStaticMode()) {
      setLocalBookmarks((prev) => {
        const next = new Set(prev);
        if (next.has(story.id)) next.delete(story.id);
        else next.add(story.id);
        saveLocalSet('daily-signal-bookmarks', next);
        return next;
      });
      return;
    }
    const updated = await toggleStoryFlagsApi(story.id, { bookmarked: !story.bookmarked });
    patchStoryInState(updated);
  };

  const handleToggleRead = async (story: Story) => {
    if (isStaticMode()) {
      setLocalReads((prev) => {
        const next = new Set(prev);
        if (next.has(story.id)) next.delete(story.id);
        else next.add(story.id);
        saveLocalSet('daily-signal-reads', next);
        return next;
      });
      return;
    }
    const updated = await toggleStoryFlagsApi(story.id, { isRead: !story.isRead });
    patchStoryInState(updated);
  };

  const handleOpenStory = async (story: Story, focusMode = false) => {
    setOpenInFocusMode(focusMode);
    setSelectedStoryId(story.id);
    if (!story.isRead) {
      if (isStaticMode()) {
        setLocalReads((prev) => {
          const next = new Set(prev);
          next.add(story.id);
          saveLocalSet('daily-signal-reads', next);
          return next;
        });
      } else {
        try {
          const updated = await toggleStoryFlagsApi(story.id, { isRead: true });
          patchStoryInState(updated);
        } catch {
          // Non-blocking
        }
      }
    }
  };

  const handleCloseModal = () => {
    setSelectedStoryId(null);
    setOpenInFocusMode(false);
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('story') || url.searchParams.has('focus')) {
        url.searchParams.delete('story');
        url.searchParams.delete('focus');
        window.history.replaceState({}, '', url.toString());
      }
    } catch {
      // ignore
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
  const showMiniAudio = Boolean(activeAudioTrack && !selectedStory);

  return (
    <div className={showMiniAudio ? 'has-mini-audio' : undefined}>
      {/* TOP READING SCROLL PROGRESS BAR */}
      {!selectedStory && (
        <div className="scroll-progress-bar" style={{ width: `${pageScrollProgress}%` }} />
      )}

      <Masthead
        lang={lang}
        onChangeLang={handleChangeLang}
        publicationName={publicationName}
        publicationTagline={publicationTagline}
        editions={editions}
        currentEdition={localizedEdition}
        categories={categories}
        storyCountsByCategory={storyCountsByCategory}
        scopeFilter={scopeFilter}
        onChangeScopeFilter={setScopeFilter}
        nationalCount={nationalCount}
        internationalCount={internationalCount}
        importantCount={importantStories.length}
        blockedCount={rejectedStories.length}
        audiobookCount={audiobookCount}
        totalReadMinutes={totalReadMinutes}
        activeView={activeView}
        onSelectView={handleSelectView}
        onSelectEditionDate={handleSelectEditionDate}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onSearchSubmit={handleSearchSubmit}
        theme={theme}
        onChangeTheme={setTheme}
        isScrolled={scrolled}
        schedulerEnabled={settingsPayload?.scheduler.enabled ?? false}
        schedulerCron={settingsPayload?.scheduler.cronExpression || '0 */6 * * *'}
        isRunning={isRunning}
        staticReadOnly={isStaticMode()}
        onRunNow={handleRunNow}
        onOpenNewsroom={() => setNewsroomOpen(true)}
      />

      <MarketPulseBar lang={lang} indicators={localizedEdition?.marketPulse} />

      <main className="container">
        {error && (
          <div
            style={{
              marginTop: 18,
              padding: '12px 16px',
              borderRadius: 10,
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
              const found =
                stories.find((s) => s.id === storyId) ||
                rejectedStories.find((s) => s.id === storyId);
              if (found) {
                void handleOpenStory(found);
                return;
              }
              const bundle = getStaticBundleInfo();
              const archiveMatch = bundle?.editions
                .flatMap((e) => [...e.stories, ...(e.rejectedStories || [])])
                .find((s) => s.id === storyId);
              if (archiveMatch) {
                void handleSelectEditionDate(archiveMatch.editionDate).then(() => {
                  setSelectedStoryId(archiveMatch.id);
                });
              }
            }}
          />
        ) : activeView.kind === 'blocked' ? (
          <Reveal>
            <section className="category-band">
              <div
                className="category-band-header"
                style={{ borderTopColor: 'var(--accent-breaking)' }}
              >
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
                  {rejectedStories.map((story, idx) => (
                    <Reveal key={story.id} delayMs={idx * 55}>
                      <StoryCard
                        lang={lang}
                        story={story}
                        showCategoryBadge
                        onOpen={handleOpenStory}
                        onToggleBookmark={handleToggleBookmark}
                      />
                    </Reveal>
                  ))}
                </div>
              )}
            </section>
          </Reveal>
        ) : activeView.kind === 'saved' ? (
          <Reveal>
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
                  {localizedBookmarks.map((story, idx) => (
                    <Reveal key={story.id} delayMs={idx * 55}>
                      <StoryCard
                        lang={lang}
                        story={story}
                        showCategoryBadge
                        onOpen={handleOpenStory}
                        onToggleBookmark={handleToggleBookmark}
                      />
                    </Reveal>
                  ))}
                </div>
              )}
            </section>
          </Reveal>
        ) : activeView.kind === 'search' ? (
          <Reveal>
            <section className="category-band">
              <div className="category-band-header">
                <h2 className="category-band-title">
                  &ldquo;{activeView.query}&rdquo; ({localizedSearchResults.length})
                </h2>
                <button
                  className="btn"
                  onClick={() => {
                    setSearchQuery('');
                    handleSelectView({ kind: 'frontpage' });
                  }}
                >
                  {t.backToFront}
                </button>
              </div>
              {localizedSearchResults.length === 0 ? (
                <p className="field-hint">0</p>
              ) : (
                <div className="stories-grid">
                  {localizedSearchResults.map((story, idx) => (
                    <Reveal key={story.id} delayMs={idx * 55}>
                      <StoryCard
                        lang={lang}
                        story={story}
                        showCategoryBadge
                        onOpen={handleOpenStory}
                        onToggleBookmark={handleToggleBookmark}
                      />
                    </Reveal>
                  ))}
                </div>
              )}
            </section>
          </Reveal>
        ) : activeView.kind === 'ranked' ? (
          <Reveal>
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
                  {rankedStories.map((story, idx) => (
                    <Reveal key={story.id} delayMs={idx * 55}>
                      <StoryCard
                        lang={lang}
                        story={story}
                        showCategoryBadge
                        onOpen={handleOpenStory}
                        onToggleBookmark={handleToggleBookmark}
                      />
                    </Reveal>
                  ))}
                </div>
              )}
            </section>
          </Reveal>
        ) : activeView.kind === 'important' ? (
          <Reveal>
            <section className="category-band">
              <div
                className="category-band-header"
                style={{ borderTopColor: 'var(--accent-breaking)' }}
              >
                <div className="category-band-title-wrap">
                  <Flame size={20} color="var(--accent-breaking)" />
                  <h2 className="category-band-title">{t.importantDeskTitle}</h2>
                </div>
                <span className="category-band-desc">{t.importantDeskDesc}</span>
              </div>
              <div className="stories-grid">
                {importantStories.map((story, idx) => (
                  <Reveal key={story.id} delayMs={idx * 55}>
                    <StoryCard
                      lang={lang}
                      story={story}
                      showCategoryBadge
                      onOpen={handleOpenStory}
                      onToggleBookmark={handleToggleBookmark}
                    />
                  </Reveal>
                ))}
              </div>
            </section>
          </Reveal>
        ) : activeView.kind === 'category' ? (
          <Reveal>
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
                        {catStories.map((story, idx) => (
                          <Reveal key={story.id} delayMs={idx * 55}>
                            <StoryCard
                              lang={lang}
                              story={story}
                              onOpen={handleOpenStory}
                              onToggleBookmark={handleToggleBookmark}
                            />
                          </Reveal>
                        ))}
                      </div>
                    )}
                  </>
                );
              })()}
            </section>
          </Reveal>
        ) : (
          localizedEdition && (
            <>
              <Reveal variant="blur-in">
                <BreakingBanner
                  lang={lang}
                  importantStories={importantStories}
                  fallbackStories={stories}
                  onOpenStory={handleOpenStory}
                  onToggleBookmark={handleToggleBookmark}
                />
              </Reveal>

              <Reveal variant="scale" delayMs={70}>
                <DailyBriefing lang={lang} edition={localizedEdition} />
              </Reveal>

              <Reveal variant="up" delayMs={90}>
                <PriorityChecklist
                  lang={lang}
                  stories={stories}
                  onOpenStory={handleOpenStory}
                  onViewAllRanked={() => {
                    setSortDirection('most_important');
                    setTierFilter('all');
                    setRankedCategoryFilter('all');
                    handleSelectView({ kind: 'ranked' });
                  }}
                />
              </Reveal>

              {categories.map((cat) => {
                const catStories = storiesByCategory.get(cat.name) || [];
                if (catStories.length === 0) return null;
                const useFeaturedLead = catStories.length >= 2;
                return (
                  <Reveal key={cat.id} variant="rule-draw">
                    <section
                      className="category-band"
                      style={{ '--band-rule-color': cat.accent } as React.CSSProperties}
                    >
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
                          onClick={() =>
                            handleSelectView({ kind: 'category', category: cat.name })
                          }
                        >
                          {t.section} ({catStories.length}) <ArrowRight size={13} />
                        </button>
                      </div>

                      <div className={`stories-grid ${useFeaturedLead ? 'has-featured' : ''}`}>
                        {catStories.slice(0, 6).map((story, idx) => (
                          <Reveal
                            key={story.id}
                            variant={idx === 0 && useFeaturedLead ? 'scale' : 'up'}
                            delayMs={idx * 70}
                          >
                            <StoryCard
                              lang={lang}
                              story={story}
                              onOpen={handleOpenStory}
                              onToggleBookmark={handleToggleBookmark}
                            />
                          </Reveal>
                        ))}
                      </div>
                    </section>
                  </Reveal>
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

      {/* PERSISTENT FLOATING MINI AUDIOBOOK BAR */}
      <MiniAudioBar
        lang={lang}
        hidden={Boolean(selectedStory)}
        onOpenPlayingStory={(storyId) => {
          const found = stories.find((s) => s.id === storyId);
          if (found) void handleOpenStory(found);
        }}
      />

      {/* FLOATING BACK-TO-TOP PILL */}
      {!selectedStory && (
        <button
          className={`back-to-top-btn ${scrolled ? 'visible' : ''}`}
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          aria-label={t.backToTop}
        >
          <ArrowUp size={14} /> {t.backToTop}
        </button>
      )}

      {/* MOBILE BOTTOM NAVIGATION DOCK (Phone One-Handed Ergonomics) */}
      {!selectedStory && (
        <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
          <button
            className={`mobile-tab-btn ${activeView.kind === 'frontpage' ? 'active' : ''}`}
            onClick={() => handleSelectView({ kind: 'frontpage' })}
          >
            <Newspaper size={18} />
            <span>{t.frontPage}</span>
          </button>
          <button
            className={`mobile-tab-btn ${activeView.kind === 'ranked' ? 'active' : ''}`}
            onClick={() => handleSelectView({ kind: 'ranked' })}
          >
            <ListOrdered size={18} />
            <span>{t.ranked}</span>
          </button>
          <button
            className={`mobile-tab-btn important-tab ${activeView.kind === 'important' ? 'active' : ''}`}
            onClick={() => handleSelectView({ kind: 'important' })}
          >
            <Flame size={18} />
            <span>{t.important}</span>
          </button>
          <button
            className={`mobile-tab-btn ${activeView.kind === 'saved' ? 'active' : ''}`}
            onClick={() => handleSelectView({ kind: 'saved' })}
          >
            <Bookmark size={18} />
            <span>{t.saved}</span>
          </button>
          <button
            className={`mobile-tab-btn ${activeView.kind === 'blocked' ? 'active' : ''}`}
            onClick={() => handleSelectView({ kind: 'blocked' })}
          >
            <ShieldAlert size={18} />
            <span>{t.blockedSlop.split(' ')[0]}</span>
          </button>
        </nav>
      )}

      {selectedStory && (
        <ArticleModal
          lang={lang}
          story={selectedStory}
          initialFocusMode={openInFocusMode}
          theme={theme}
          onChangeTheme={setTheme}
          fontSize={fontSize}
          onChangeFontSize={setFontSize}
          fontFamily={fontFamily}
          onChangeFontFamily={setFontFamily}
          hasPrev={selectedNavIndex > 0}
          hasNext={selectedNavIndex !== -1 && selectedNavIndex < orderedStoriesForNav.length - 1}
          onPrev={() => {
            if (selectedNavIndex > 0) {
              void handleOpenStory(orderedStoriesForNav[selectedNavIndex - 1], openInFocusMode);
            }
          }}
          onNext={() => {
            if (selectedNavIndex !== -1 && selectedNavIndex < orderedStoriesForNav.length - 1) {
              void handleOpenStory(orderedStoriesForNav[selectedNavIndex + 1], openInFocusMode);
            }
          }}
          onClose={handleCloseModal}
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
