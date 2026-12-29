import React from 'react';
import { ArrowRight, Bookmark, Clock, Flame, Zap } from 'lucide-react';
import { Story } from '../../shared/types';
import { SchematicPreviewStrip } from './ExplainerCard';

interface BreakingBannerProps {
  importantStories: Story[];
  fallbackStories: Story[];
  onOpenStory: (story: Story) => void;
  onToggleBookmark: (story: Story, e: React.MouseEvent) => void;
}

export const BreakingBanner: React.FC<BreakingBannerProps> = ({
  importantStories,
  fallbackStories,
  onOpenStory,
  onToggleBookmark,
}) => {
  const priorityPool = importantStories.length > 0 ? importantStories : fallbackStories;
  if (priorityPool.length === 0) return null;

  const lead = priorityPool[0];
  const secondary = priorityPool.slice(1, 5);
  const tickerStories = priorityPool.slice(0, 4);

  const uniqueHandles = (story: Story) =>
    Array.from(new Set((story.sources || []).map((s) => `@${s.authorHandle}`))).slice(0, 4);

  return (
    <>
      <div className="breaking-ticker">
        <span className="breaking-label">
          <Zap size={13} />
          Important Wire
        </span>
        <div className="ticker-items">
          {tickerStories.map((s, idx) => (
            <React.Fragment key={s.id}>
              {idx > 0 && <span style={{ color: 'var(--rule-subtle)' }}>•</span>}
              <button className="ticker-link" onClick={() => onOpenStory(s)}>
                <strong style={{ color: 'var(--accent-breaking)', marginRight: 5 }}>
                  [{s.category}]
                </strong>
                {s.headline}
              </button>
            </React.Fragment>
          ))}
        </div>
      </div>

      <section className="hero-section">
        <div className="hero-grid">
          {/* MAIN LEAD STORY */}
          <article className="hero-lead" onClick={() => onOpenStory(lead)}>
            <div className="meta-row">
              {lead.urgency === 'breaking' ? (
                <span className="badge badge-breaking">
                  <Flame size={11} /> Breaking Lead
                </span>
              ) : (
                <span className="badge badge-high">
                  <Flame size={11} /> Important Lead
                </span>
              )}
              <span className="badge badge-category">{lead.category}</span>
              <span className="badge badge-score">Impact {lead.importanceScore}/100</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Clock size={11} /> {lead.readTimeMinutes} min read
              </span>
            </div>

            <h2 className="hero-headline">{lead.headline}</h2>
            <p className="hero-dek">{lead.dek}</p>
            <p className="hero-summary">{lead.summary}</p>

            {lead.whyItMatters && (
              <div className="why-box">
                <div className="why-label">Why It Matters</div>
                <div className="why-text">{lead.whyItMatters}</div>
              </div>
            )}

            <SchematicPreviewStrip explainer={lead.explainer} />

            {lead.keyPoints.length > 0 && (
              <ul className="key-points-list">
                {lead.keyPoints.slice(0, 3).map((pt, i) => (
                  <li key={i}>{pt}</li>
                ))}
              </ul>
            )}

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
              }}
            >
              <div className="source-chips">
                {uniqueHandles(lead).map((h) => (
                  <span key={h} className="source-chip">
                    {h}
                  </span>
                ))}
                {lead.sourceTweetIds.length > 0 && (
                  <span className="meta-row">
                    {lead.sourceTweetIds.length} X{' '}
                    {lead.sourceTweetIds.length === 1 ? 'post' : 'posts'}
                  </span>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button
                  className={`icon-btn-subtle ${lead.bookmarked ? 'active' : ''}`}
                  onClick={(e) => onToggleBookmark(lead, e)}
                  title={lead.bookmarked ? 'Remove bookmark' : 'Save story'}
                >
                  <Bookmark size={16} fill={lead.bookmarked ? 'currentColor' : 'none'} />
                </button>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    fontSize: 13,
                    fontWeight: 600,
                    color: 'var(--accent-ai)',
                  }}
                >
                  Read Full Report <ArrowRight size={14} />
                </span>
              </div>
            </div>
          </article>

          {/* PRIORITY SIDEBAR: IMPORTANT TODAY */}
          <aside>
            <div className="priority-sidebar-header">
              <h3 className="priority-sidebar-title">
                <Flame size={14} />
                Important Today
              </h3>
              <span className="meta-row">{priorityPool.length} critical briefs</span>
            </div>

            {secondary.length === 0 ? (
              <p className="field-hint">
                Additional high-impact stories from your X feed will appear here automatically.
              </p>
            ) : (
              secondary.map((story) => (
                <article
                  key={story.id}
                  className="priority-item"
                  onClick={() => onOpenStory(story)}
                >
                  <div className="meta-row">
                    <span className="badge badge-high">{story.urgency}</span>
                    <span className="badge badge-category">{story.category}</span>
                    <span>{story.importanceScore}/100</span>
                  </div>
                  <h4 className="priority-headline">{story.headline}</h4>
                  <p className="priority-summary">{story.summary}</p>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <div className="source-chips">
                      {uniqueHandles(story)
                        .slice(0, 2)
                        .map((h) => (
                          <span key={h} className="source-chip">
                            {h}
                          </span>
                        ))}
                    </div>
                    <button
                      className={`icon-btn-subtle ${story.bookmarked ? 'active' : ''}`}
                      onClick={(e) => onToggleBookmark(story, e)}
                      title="Save story"
                    >
                      <Bookmark size={14} fill={story.bookmarked ? 'currentColor' : 'none'} />
                    </button>
                  </div>
                </article>
              ))
            )}
          </aside>
        </div>
      </section>
    </>
  );
};
