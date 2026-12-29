import React from 'react';
import { Bookmark, CheckCircle2, Clock } from 'lucide-react';
import { Story } from '../../shared/types';
import { SchematicPreviewStrip } from './ExplainerCard';
import { priorityTierMeta, verificationMeta } from './PriorityChecklist';

interface StoryCardProps {
  story: Story;
  showCategoryBadge?: boolean;
  onOpen: (story: Story) => void;
  onToggleBookmark: (story: Story, e: React.MouseEvent) => void;
}

export const StoryCard: React.FC<StoryCardProps> = ({
  story,
  showCategoryBadge = false,
  onOpen,
  onToggleBookmark,
}) => {
  const handles = Array.from(
    new Set((story.sources || []).map((s) => `@${s.authorHandle}`)),
  ).slice(0, 2);
  const tier = priorityTierMeta(story.priorityTier);

  return (
    <article
      className={`story-card ${story.isRead ? 'is-read' : ''}`}
      onClick={() => onOpen(story)}
    >
      <div>
        <div className="meta-row">
          <span className="rank-pill">#{story.readingRank}</span>
          <span className={`badge ${tier.className}`}>{tier.shortLabel}</span>
          <span className={`badge ${verificationMeta(story.verificationStatus).className}`}>
            {verificationMeta(story.verificationStatus).label}
          </span>
          {showCategoryBadge && <span className="badge badge-category">{story.category}</span>}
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
              <CheckCircle2 size={11} /> Read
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
          <span>•</span>
          <span>
            {handles.length > 0
              ? handles.join(', ')
              : `${story.sourceTweetIds.length} X ${story.sourceTweetIds.length === 1 ? 'post' : 'posts'}`}
          </span>
        </div>

        <button
          className={`icon-btn-subtle ${story.bookmarked ? 'active' : ''}`}
          onClick={(e) => onToggleBookmark(story, e)}
          title={story.bookmarked ? 'Remove bookmark' : 'Save story'}
        >
          <Bookmark size={14} fill={story.bookmarked ? 'currentColor' : 'none'} />
        </button>
      </div>
    </article>
  );
};
