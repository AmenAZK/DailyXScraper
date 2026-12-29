import React from 'react';
import { Bookmark, CheckCircle2, Clock, Headphones, Maximize2 } from 'lucide-react';
import { Story } from '../../shared/types';
import {
  Language,
  UI_COPY,
  priorityTierLabel,
  translateCategoryName,
  verificationLabel,
} from '../i18n';
import { SchematicPreviewStrip } from './ExplainerCard';

interface StoryCardProps {
  lang: Language;
  story: Story;
  showCategoryBadge?: boolean;
  onOpen: (story: Story, focusMode?: boolean) => void;
  onToggleBookmark: (story: Story, e: React.MouseEvent) => void;
}

export const StoryCard: React.FC<StoryCardProps> = ({
  lang,
  story,
  showCategoryBadge = false,
  onOpen,
  onToggleBookmark,
}) => {
  const t = UI_COPY[lang];
  const handles = Array.from(
    new Set((story.sources || []).map((s) => `@${s.authorHandle}`)),
  ).slice(0, 2);
  const tier = priorityTierLabel(story.priorityTier, lang);
  const ver = verificationLabel(story.verificationStatus, lang);

  return (
    <article
      className={`story-card ${story.isRead ? 'is-read' : ''}`}
      onClick={() => onOpen(story)}
    >
      <div>
        <div className="meta-row">
          <span className="rank-pill">#{story.readingRank}</span>
          <span className={`badge ${tier.className}`}>{tier.shortLabel}</span>
          <span className={`badge ${ver.className}`}>{ver.label}</span>
          {showCategoryBadge && (
            <span className="badge badge-category">
              {translateCategoryName(story.category, lang)}
            </span>
          )}
          <span className="badge badge-score">{story.importanceScore}/100</span>
          {story.isRead && (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 3,
                color: 'var(--accent-success)',
              }}
            >
              <CheckCircle2 size={11} /> {t.read}
            </span>
          )}
        </div>

        <h3 className="story-card-headline">{story.headline}</h3>
        <p className="story-card-summary">{story.summary}</p>

        {story.priorityReason && (
          <div className="story-priority-note">{story.priorityReason}</div>
        )}

        <SchematicPreviewStrip explainer={story.explainer} />

        {story.tags.length > 0 && (
          <div className="source-chips" style={{ marginBottom: 14 }}>
            {story.tags.slice(0, 3).map((tag) => (
              <span key={tag} className="source-chip">
                #{tag}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="story-card-footer">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
            <Clock size={11} /> {story.readTimeMinutes}m
          </span>
          {(story.audioUrlEn || story.audioUrlFr) && (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 3,
                color: 'var(--accent-ai)',
                fontWeight: 600,
              }}
              title={lang === 'fr' ? 'Livre audio studio disponible' : 'Studio audiobook available'}
            >
              <Headphones size={11} /> Audio
            </span>
          )}
          <span>•</span>
          <span>
            {handles.length > 0
              ? handles.join(', ')
              : `${story.sourceTweetIds.length} ${story.sourceTweetIds.length === 1 ? t.xPost : t.xPosts}`}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <button
            className="icon-btn-subtle"
            onClick={(e) => {
              e.stopPropagation();
              onOpen(story, true);
            }}
            title={t.focusRead}
          >
            <Maximize2 size={13} />
          </button>
          <button
            className={`icon-btn-subtle ${story.bookmarked ? 'active' : ''}`}
            onClick={(e) => onToggleBookmark(story, e)}
            title={story.bookmarked ? t.savedBtn : t.save}
          >
            <Bookmark size={14} fill={story.bookmarked ? 'currentColor' : 'none'} />
          </button>
        </div>
      </div>
    </article>
  );
};
