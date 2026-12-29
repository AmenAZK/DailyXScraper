import React from 'react';
import {
  ArrowRight,
  Bookmark,
  Clock,
  Flame,
  Headphones,
  Maximize2,
  Pause,
  Zap,
} from 'lucide-react';
import { Story } from '../../shared/types';
import { useAudio } from '../AudioContext';
import { Language, UI_COPY, translateCategoryName, verificationLabel } from '../i18n';
import { SchematicPreviewStrip } from './ExplainerCard';

interface BreakingBannerProps {
  lang: Language;
  importantStories: Story[];
  fallbackStories: Story[];
  onOpenStory: (story: Story, focusMode?: boolean) => void;
  onToggleBookmark: (story: Story, e: React.MouseEvent) => void;
}

export const BreakingBanner: React.FC<BreakingBannerProps> = ({
  lang,
  importantStories,
  fallbackStories,
  onOpenStory,
  onToggleBookmark,
}) => {
  const t = UI_COPY[lang];
  const { track, playing, togglePlayTrack } = useAudio();
  const priorityPool = importantStories.length > 0 ? importantStories : fallbackStories;
  if (priorityPool.length === 0) return null;

  const lead = priorityPool[0];
  const secondary = priorityPool.slice(1, 5);
  const tickerStories = priorityPool.slice(0, 4);

  const leadAudioSrc =
    lang === 'fr' ? lead.audioUrlFr || lead.audioUrlEn : lead.audioUrlEn;
  const leadChapters =
    lang === 'fr'
      ? lead.audioChaptersFr || lead.audioChaptersEn
      : lead.audioChaptersEn;
  const isLeadPlaying = Boolean(leadAudioSrc && track?.src === leadAudioSrc && playing);

  const uniqueHandles = (story: Story) =>
    Array.from(new Set((story.sources || []).map((s) => `@${s.authorHandle}`))).slice(0, 4);

  return (
    <>
      <div className="breaking-ticker">
        <span className="breaking-label">
          <Zap size={13} />
          {t.importantWire}
        </span>
        <div className="ticker-viewport">
          <div className="ticker-marquee">
            {[...tickerStories, ...tickerStories].map((s, idx) => (
              <React.Fragment key={`${s.id}-${idx}`}>
                {idx > 0 && <span style={{ color: 'var(--rule-subtle)' }}>•</span>}
                <button className="ticker-link" onClick={() => onOpenStory(s)}>
                  <strong style={{ color: 'var(--accent-breaking)', marginRight: 5 }}>
                    [{translateCategoryName(s.category, lang)}]
                  </strong>
                  {s.headline}
                </button>
              </React.Fragment>
            ))}
          </div>
        </div>
      </div>

      <section className="hero-section">
        <div className="hero-grid">
          <article className="hero-lead" onClick={() => onOpenStory(lead)}>
            <div className="meta-row">
              <span className="rank-pill">#{lead.readingRank}</span>
              {lead.urgency === 'breaking' ? (
                <span className="badge badge-breaking">
                  <Flame size={11} /> {t.breakingLead}
                </span>
              ) : (
                <span className="badge badge-high">
                  <Flame size={11} /> {t.importantLead}
                </span>
              )}
              <span className={`badge ${verificationLabel(lead.verificationStatus, lang).className}`}>
                {verificationLabel(lead.verificationStatus, lang).label}
              </span>
              <span className="badge badge-category">
                {translateCategoryName(lead.category, lang)}
              </span>
              <span className="badge badge-score">
                {t.impact} {lead.importanceScore}/100
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Clock size={11} /> {lead.readTimeMinutes} {t.minRead}
              </span>
            </div>

            <h2 className="hero-headline">{lead.headline}</h2>
            <p className="hero-dek">{lead.dek}</p>
            <p className="hero-summary">{lead.summary}</p>

            {lead.whyItMatters && (
              <div className="why-box">
                <div className="why-label">{t.whyItMatters}</div>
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

            <div className="hero-actions-bar">
              <div className="source-chips">
                {uniqueHandles(lead).map((h) => (
                  <span key={h} className="source-chip">
                    {h}
                  </span>
                ))}
                {lead.sourceTweetIds.length > 0 && (
                  <span className="meta-row">
                    {lead.sourceTweetIds.length}{' '}
                    {lead.sourceTweetIds.length === 1 ? t.xPost : t.xPosts}
                  </span>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                {leadAudioSrc && (
                  <button
                    type="button"
                    className={`hero-audio-cta ${isLeadPlaying ? 'is-playing' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      togglePlayTrack({
                        id: `story-${lead.id}-${lang}`,
                        src: leadAudioSrc,
                        title: lead.headline,
                        subtitle: translateCategoryName(lead.category, lang),
                        lang,
                        storyId: lead.id,
                        chapters: leadChapters,
                        estimatedDurationSec: lead.audioDurationSec,
                      });
                    }}
                  >
                    {isLeadPlaying ? <Pause size={12} fill="currentColor" /> : <Headphones size={13} />}
                    {isLeadPlaying ? t.pauseAudiobook : t.playAudiobook}
                  </button>
                )}
                <button
                  type="button"
                  className="btn"
                  style={{ padding: '5px 10px', fontSize: 12 }}
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenStory(lead, true);
                  }}
                >
                  <Maximize2 size={12} /> {t.focusRead}
                </button>
                <button
                  type="button"
                  className={`icon-btn-subtle ${lead.bookmarked ? 'active' : ''}`}
                  onClick={(e) => onToggleBookmark(lead, e)}
                  title={lead.bookmarked ? t.savedBtn : t.save}
                >
                  <Bookmark size={16} fill={lead.bookmarked ? 'currentColor' : 'none'} />
                </button>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    fontSize: 13,
                    fontWeight: 700,
                    color: 'var(--accent-ai)',
                  }}
                >
                  {t.readFullReport} <ArrowRight size={14} />
                </span>
              </div>
            </div>
          </article>

          <aside className="priority-sidebar">
            <div className="priority-sidebar-header">
              <h3 className="priority-sidebar-title">
                <Flame size={14} />
                {t.importantToday}
              </h3>
              <span className="meta-row">
                {priorityPool.length} {t.criticalBriefs}
              </span>
            </div>

            {secondary.length === 0 ? (
              <p className="field-hint">
                {lang === 'fr'
                  ? "Les autres dossiers prioritaires du fil X s'afficheront ici automatiquement."
                  : 'Additional high-impact stories from your X feed will appear here automatically.'}
              </p>
            ) : (
              secondary.map((story, idx) => (
                <article
                  key={story.id}
                  className="priority-item"
                  onClick={() => onOpenStory(story)}
                >
                  <div className="priority-item-num">0{idx + 2}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="meta-row">
                      <span className="rank-pill">#{story.readingRank}</span>
                      <span className={`badge ${verificationLabel(story.verificationStatus, lang).className}`}>
                        {verificationLabel(story.verificationStatus, lang).label}
                      </span>
                      <span className="badge badge-category">
                        {translateCategoryName(story.category, lang)}
                      </span>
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
                        type="button"
                        className={`icon-btn-subtle ${story.bookmarked ? 'active' : ''}`}
                        onClick={(e) => onToggleBookmark(story, e)}
                        title={t.save}
                      >
                        <Bookmark size={14} fill={story.bookmarked ? 'currentColor' : 'none'} />
                      </button>
                    </div>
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
