import React from 'react';
import {
  Bookmark,
  Clock,
  Flame,
  Headphones,
  Languages,
  ListOrdered,
  Play,
  Radio,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { CategoryDefinition, Edition } from '../../shared/types';
import {
  Language,
  UI_COPY,
  formatEditorialDate,
  translateCategoryName,
} from '../i18n';
import { THEME_OPTIONS, ThemeMode } from '../theme';

export type ActiveView =
  | { kind: 'frontpage' }
  | { kind: 'ranked' }
  | { kind: 'important' }
  | { kind: 'category'; category: string }
  | { kind: 'saved' }
  | { kind: 'blocked' }
  | { kind: 'wire' }
  | { kind: 'search'; query: string };

interface MastheadProps {
  lang: Language;
  onChangeLang: (lang: Language) => void;
  publicationName: string;
  publicationTagline: string;
  editions: Edition[];
  currentEdition: Edition | null;
  categories: CategoryDefinition[];
  storyCountsByCategory: Record<string, number>;
  scopeFilter: 'all' | 'national' | 'international';
  onChangeScopeFilter: (scope: 'all' | 'national' | 'international') => void;
  nationalCount: number;
  internationalCount: number;
  importantCount: number;
  blockedCount: number;
  audiobookCount: number;
  totalReadMinutes: number;
  activeView: ActiveView;
  onSelectView: (view: ActiveView) => void;
  onSelectEditionDate: (date: string) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onSearchSubmit: () => void;
  theme: ThemeMode;
  onChangeTheme: (theme: ThemeMode) => void;
  isScrolled: boolean;
  schedulerEnabled: boolean;
  schedulerCron: string;
  isRunning: boolean;
  staticReadOnly: boolean;
  onRunNow: () => void;
  onOpenNewsroom: () => void;
}

export const Masthead: React.FC<MastheadProps> = ({
  lang,
  onChangeLang,
  publicationName,
  publicationTagline,
  editions,
  currentEdition,
  categories,
  storyCountsByCategory,
  scopeFilter,
  onChangeScopeFilter,
  nationalCount,
  internationalCount,
  importantCount,
  blockedCount,
  audiobookCount,
  totalReadMinutes,
  activeView,
  onSelectView,
  onSelectEditionDate,
  searchQuery,
  onSearchChange,
  onSearchSubmit,
  theme,
  onChangeTheme,
  isScrolled,
  schedulerEnabled,
  schedulerCron,
  isRunning,
  staticReadOnly,
  onRunNow,
  onOpenNewsroom,
}) => {
  const t = UI_COPY[lang];
  const displayTagline =
    lang === 'fr' && publicationTagline === UI_COPY.en.taglineFallback
      ? t.taglineFallback
      : publicationTagline;

  return (
    <>
      <div className="utility-bar">
        <div className="container utility-inner">
          <div className="utility-left">
            <span className="status-pill">
              <span
                className={`status-dot ${isRunning ? 'running' : schedulerEnabled || staticReadOnly ? 'live' : ''}`}
              />
              {staticReadOnly
                ? t.staticArchive
                : isRunning
                  ? t.scrapingWriting
                  : schedulerEnabled
                    ? `${t.botActive} (${schedulerCron})`
                    : t.botPaused}
            </span>

            {editions.length > 0 && (
              <select
                aria-label="Select edition date"
                value={currentEdition?.date || editions[0]?.date || ''}
                onChange={(e) => onSelectEditionDate(e.target.value)}
                style={{
                  padding: '4px 8px',
                  fontSize: '12px',
                  borderRadius: '6px',
                  border: '1px solid var(--rule-subtle)',
                  background: 'var(--bg-surface)',
                  color: 'var(--ink-primary)',
                  fontFamily: 'var(--font-mono)',
                }}
              >
                {editions.map((ed) => (
                  <option key={ed.date} value={ed.date}>
                    {lang === 'fr' ? 'Édition' : 'Edition'} #{ed.editionNumber} — {ed.date}
                    {ed.isDemo ? (lang === 'fr' ? ' (Démo)' : ' (Sample)') : ''}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="utility-right">
            {/* EN / FR LANGUAGE SWITCHER */}
            <div className="lang-switcher" role="group" aria-label="Language selector">
              <Languages size={13} style={{ marginLeft: 4, color: 'var(--ink-muted)' }} />
              <button
                type="button"
                className={`lang-btn ${lang === 'en' ? 'active' : ''}`}
                onClick={() => onChangeLang('en')}
              >
                EN
              </button>
              <button
                type="button"
                className={`lang-btn ${lang === 'fr' ? 'active' : ''}`}
                onClick={() => onChangeLang('fr')}
              >
                FR
              </button>
            </div>

            {!staticReadOnly && (
              <>
                <button
                  className="btn btn-primary"
                  onClick={onRunNow}
                  disabled={isRunning}
                >
                  <Play size={13} />
                  {isRunning ? t.publishing : t.scrapeNow}
                </button>
                <button className="btn" onClick={onOpenNewsroom}>
                  <Settings size={13} />
                  {t.newsroomSetup}
                </button>
              </>
            )}

            {/* 4-THEME SWITCHER (Broadsheet / Sepia / Midnight / AMOLED) */}
            <div className="theme-switcher" role="group" aria-label={t.themeLabel}>
              {THEME_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`theme-swatch-btn ${theme === opt.id ? 'active' : ''}`}
                  style={{ backgroundColor: opt.swatchBg }}
                  title={lang === 'fr' ? opt.labelFr : opt.labelEn}
                  aria-label={lang === 'fr' ? opt.labelFr : opt.labelEn}
                  onClick={() => onChangeTheme(opt.id)}
                />
              ))}
            </div>
          </div>
        </div>
      </div>

      <header className="masthead">
        <div className="container masthead-grid">
          <div className="masthead-meta-left">
            <span style={{ textTransform: 'capitalize' }}>
              {formatEditorialDate(currentEdition?.date, lang)}
            </span>
            <span>
              {currentEdition
                ? `Vol. I • ${lang === 'fr' ? 'Édition' : 'Edition'} #${currentEdition.editionNumber} • ${currentEdition.storyCount} ${t.reports}`
                : t.loading}
            </span>
          </div>

          <div
            className="masthead-brand"
            onClick={() => onSelectView({ kind: 'frontpage' })}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onSelectView({ kind: 'frontpage' });
            }}
          >
            <h1 className="masthead-title">{publicationName}</h1>
            <p className="masthead-tagline">{displayTagline}</p>
          </div>

          <div className="masthead-meta-right">
            <form
              className="search-box"
              onSubmit={(e) => {
                e.preventDefault();
                onSearchSubmit();
              }}
            >
              <Search size={14} />
              <input
                type="search"
                placeholder={t.searchPlaceholder}
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
              />
            </form>
          </div>
        </div>
      </header>

      {currentEdition && (
        <div className="edition-ribbon">
          <div className="container edition-ribbon-inner">
            <div className="edition-ribbon-group">
              <span className="edition-stat-item">
                <ShieldCheck size={12} color="var(--accent-success)" />
                <strong>{currentEdition.storyCount}</strong> {t.verifiedReports}
              </span>
              {audiobookCount > 0 && (
                <span className="edition-stat-item">
                  <Headphones size={12} color="var(--accent-ai)" />
                  <strong>{audiobookCount}</strong> {t.audiobooksReady}
                </span>
              )}
              {totalReadMinutes > 0 && (
                <span className="edition-stat-item">
                  <Clock size={12} />
                  <strong>~{totalReadMinutes}</strong> {t.editionReadTime}
                </span>
              )}
            </div>
            <div className="edition-ribbon-group">
              <span className="edition-stat-item">
                <Radio size={12} color="var(--accent-breaking)" />
                <strong>{currentEdition.tweetCount}</strong> {t.postsAnalyzed}
              </span>
            </div>
          </div>
        </div>
      )}

      <nav className={`section-nav ${isScrolled ? 'is-scrolled' : ''}`} aria-label="Newspaper sections">
        <div className="container section-nav-inner">
          <button
            className={`nav-pill ${activeView.kind === 'frontpage' ? 'active' : ''}`}
            onClick={() => onSelectView({ kind: 'frontpage' })}
          >
            {t.frontPage}
          </button>

          {/* NATIONAL (FRANCE) VS INTERNATIONAL SCOPE SWITCHER */}
          <div className="scope-toggle-group" role="group" aria-label="Scope filter">
            <button
              type="button"
              className={`scope-pill ${scopeFilter === 'all' ? 'active' : ''}`}
              onClick={() => onChangeScopeFilter('all')}
            >
              {lang === 'fr' ? 'Tout' : 'All'}
            </button>
            <button
              type="button"
              className={`scope-pill ${scopeFilter === 'national' ? 'active' : ''}`}
              onClick={() => onChangeScopeFilter('national')}
            >
              🇫🇷 France
              {nationalCount > 0 && <span className="nav-count">{nationalCount}</span>}
            </button>
            <button
              type="button"
              className={`scope-pill ${scopeFilter === 'international' ? 'active' : ''}`}
              onClick={() => onChangeScopeFilter('international')}
            >
              🌍 {lang === 'fr' ? 'Monde' : 'Intl'}
              {internationalCount > 0 && <span className="nav-count">{internationalCount}</span>}
            </button>
          </div>

          <span className="nav-divider" />

          <button
            className={`nav-pill ${activeView.kind === 'ranked' ? 'active' : ''}`}
            onClick={() => onSelectView({ kind: 'ranked' })}
          >
            <ListOrdered size={14} />
            {t.ranked} #1 → #{currentEdition?.storyCount || 0}
          </button>

          <button
            className={`nav-pill important-pill ${activeView.kind === 'important' ? 'active' : ''}`}
            onClick={() => onSelectView({ kind: 'important' })}
          >
            <Flame size={14} />
            {t.important}
            <span className="nav-count">{importantCount}</span>
          </button>

          <span className="nav-divider" />

          {categories.map((cat) => {
            const count = storyCountsByCategory[cat.name] || 0;
            const isActive =
              activeView.kind === 'category' && activeView.category === cat.name;
            return (
              <button
                key={cat.id}
                className={`nav-pill ${isActive ? 'active' : ''}`}
                onClick={() => onSelectView({ kind: 'category', category: cat.name })}
              >
                {translateCategoryName(cat.name, lang)}
                {count > 0 && <span className="nav-count">{count}</span>}
              </button>
            );
          })}

          <span className="nav-divider" />

          <button
            className={`nav-pill ${activeView.kind === 'saved' ? 'active' : ''}`}
            onClick={() => onSelectView({ kind: 'saved' })}
          >
            <Bookmark size={13} />
            {t.saved}
          </button>

          <button
            className={`nav-pill ${activeView.kind === 'blocked' ? 'active' : ''}`}
            onClick={() => onSelectView({ kind: 'blocked' })}
          >
            <ShieldAlert size={13} />
            {t.blockedSlop}
            {blockedCount > 0 && <span className="nav-count">{blockedCount}</span>}
          </button>

          <button
            className={`nav-pill ${activeView.kind === 'wire' ? 'active' : ''}`}
            onClick={() => onSelectView({ kind: 'wire' })}
          >
            <Radio size={13} />
            {t.rawWire}
          </button>
        </div>
      </nav>
    </>
  );
};
