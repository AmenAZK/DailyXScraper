import React from 'react';
import {
  Bookmark,
  Flame,
  ListOrdered,
  Moon,
  Play,
  Radio,
  Search,
  Settings,
  ShieldAlert,
  Sun,
} from 'lucide-react';
import { CategoryDefinition, Edition } from '../../shared/types';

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
  publicationName: string;
  publicationTagline: string;
  editions: Edition[];
  currentEdition: Edition | null;
  categories: CategoryDefinition[];
  storyCountsByCategory: Record<string, number>;
  importantCount: number;
  blockedCount: number;
  activeView: ActiveView;
  onSelectView: (view: ActiveView) => void;
  onSelectEditionDate: (date: string) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onSearchSubmit: () => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  schedulerEnabled: boolean;
  schedulerCron: string;
  isRunning: boolean;
  staticReadOnly: boolean;
  onRunNow: () => void;
  onOpenNewsroom: () => void;
}

function formatEditorialDate(dateStr?: string): string {
  if (!dateStr) return new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const parsed = new Date(`${dateStr}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

export const Masthead: React.FC<MastheadProps> = ({
  publicationName,
  publicationTagline,
  editions,
  currentEdition,
  categories,
  storyCountsByCategory,
  importantCount,
  blockedCount,
  activeView,
  onSelectView,
  onSelectEditionDate,
  searchQuery,
  onSearchChange,
  onSearchSubmit,
  theme,
  onToggleTheme,
  schedulerEnabled,
  schedulerCron,
  isRunning,
  staticReadOnly,
  onRunNow,
  onOpenNewsroom,
}) => {
  return (
    <>
      <div className="utility-bar">
        <div className="container utility-inner">
          <div className="utility-left">
            <span className="status-pill">
              <span
                className={`status-dot ${isRunning ? 'running' : schedulerEnabled && !staticReadOnly ? 'live' : ''}`}
              />
              {staticReadOnly
                ? 'Static Archive Edition'
                : isRunning
                  ? 'Newsroom Scraping & Writing...'
                  : schedulerEnabled
                    ? `24/7 Bot Active (${schedulerCron})`
                    : '24/7 Scheduler Paused'}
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
                    Edition #{ed.editionNumber} — {ed.date}
                    {ed.isDemo ? ' (Sample)' : ''}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="utility-right">
            {!staticReadOnly && (
              <>
                <button
                  className="btn btn-primary"
                  onClick={onRunNow}
                  disabled={isRunning}
                  title="Scrape X feed and publish fresh journalism now"
                >
                  <Play size={13} />
                  {isRunning ? 'Publishing...' : 'Scrape & Publish Now'}
                </button>
                <button className="btn" onClick={onOpenNewsroom}>
                  <Settings size={13} />
                  Newsroom &amp; Setup
                </button>
              </>
            )}

            <button
              className="btn btn-icon"
              onClick={onToggleTheme}
              title={theme === 'light' ? 'Switch to Night Desk dark mode' : 'Switch to Broadsheet light mode'}
            >
              {theme === 'light' ? <Moon size={14} /> : <Sun size={14} />}
            </button>
          </div>
        </div>
      </div>

      <header className="masthead">
        <div className="container masthead-grid">
          <div className="masthead-meta-left">
            <span>{formatEditorialDate(currentEdition?.date)}</span>
            <span>
              {currentEdition
                ? `Vol. I • Edition #${currentEdition.editionNumber} • ${currentEdition.storyCount} Reports`
                : 'Preparing Edition...'}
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
            <p className="masthead-tagline">{publicationTagline}</p>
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
                placeholder="Search stories, AI labs..."
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
              />
            </form>
          </div>
        </div>
      </header>

      <nav className="section-nav" aria-label="Newspaper sections">
        <div className="container section-nav-inner">
          <button
            className={`nav-pill ${activeView.kind === 'frontpage' ? 'active' : ''}`}
            onClick={() => onSelectView({ kind: 'frontpage' })}
          >
            Front Page
          </button>

          <button
            className={`nav-pill ${activeView.kind === 'ranked' ? 'active' : ''}`}
            onClick={() => onSelectView({ kind: 'ranked' })}
          >
            <ListOrdered size={14} />
            Ranked #1 → #{currentEdition?.storyCount || 0}
          </button>

          <button
            className={`nav-pill important-pill ${activeView.kind === 'important' ? 'active' : ''}`}
            onClick={() => onSelectView({ kind: 'important' })}
          >
            <Flame size={14} />
            Important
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
                {cat.name}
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
            Saved
          </button>

          <button
            className={`nav-pill ${activeView.kind === 'blocked' ? 'active' : ''}`}
            onClick={() => onSelectView({ kind: 'blocked' })}
            title="Stories caught and blocked as recycled old slop or unverified/fake news"
          >
            <ShieldAlert size={13} />
            Blocked Slop
            {blockedCount > 0 && <span className="nav-count">{blockedCount}</span>}
          </button>

          <button
            className={`nav-pill ${activeView.kind === 'wire' ? 'active' : ''}`}
            onClick={() => onSelectView({ kind: 'wire' })}
          >
            <Radio size={13} />
            Raw X Wire
          </button>
        </div>
      </nav>
    </>
  );
};
