import React from 'react';
import { ArrowRight, CheckCircle2, Circle, Clock, ListOrdered, Sparkles } from 'lucide-react';
import { PriorityTier, Story, VerificationStatus } from '../../shared/types';
import {
  Language,
  UI_COPY,
  priorityTierLabel,
  translateCategoryName,
  verificationLabel,
} from '../i18n';

export function verificationMeta(status: VerificationStatus, lang: Language = 'en') {
  return verificationLabel(status, lang);
}

export function priorityTierMeta(tier: PriorityTier, lang: Language = 'en') {
  return priorityTierLabel(tier, lang);
}

interface PriorityChecklistProps {
  lang: Language;
  stories: Story[];
  onOpenStory: (story: Story) => void;
  onViewAllRanked: () => void;
}

export const PriorityChecklist: React.FC<PriorityChecklistProps> = ({
  lang,
  stories,
  onOpenStory,
  onViewAllRanked,
}) => {
  const t = UI_COPY[lang];
  const ordered = [...stories].sort((a, b) => a.readingRank - b.readingRank);
  const priorityQueue = ordered.filter(
    (s) => s.priorityTier === 'must_read' || s.priorityTier === 'should_read',
  );
  const list = priorityQueue.length > 0 ? priorityQueue.slice(0, 6) : ordered.slice(0, 4);
  if (list.length === 0) return null;

  const readCount = list.filter((s) => s.isRead).length;
  const totalMinutes = list.reduce((sum, s) => sum + (s.readTimeMinutes || 2), 0);

  return (
    <section className="priority-queue-card" aria-label={t.priorityQueueKicker}>
      <div className="priority-queue-header">
        <div>
          <div
            className="briefing-kicker"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <Sparkles size={13} color="var(--accent-breaking)" />
            {t.priorityQueueKicker}
          </div>
          <h3 style={{ margin: '4px 0 0', fontFamily: 'var(--font-serif)', fontSize: '1.35rem' }}>
            {t.priorityQueueHeading}
          </h3>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span className="status-pill">
            {readCount}/{list.length} {t.read.toLowerCase()} • ~{totalMinutes} min
          </span>
          <button className="btn btn-primary" onClick={onViewAllRanked}>
            <ListOrdered size={13} />
            {t.seeAllRanked} (#1 → #{ordered.length})
          </button>
        </div>
      </div>

      <div className="priority-queue-list">
        {list.map((story) => {
          const tier = priorityTierLabel(story.priorityTier, lang);
          const ver = verificationLabel(story.verificationStatus, lang);
          return (
            <div
              key={story.id}
              className={`priority-queue-row ${story.isRead ? 'is-read' : ''}`}
              onClick={() => onOpenStory(story)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter') onOpenStory(story);
              }}
            >
              <div className="priority-rank-badge">#{story.readingRank}</div>

              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="meta-row" style={{ marginBottom: 4 }}>
                  <span className={`badge ${tier.className}`}>{tier.label}</span>
                  <span className={`badge ${ver.className}`}>{ver.label}</span>
                  <span className="badge badge-category">
                    {translateCategoryName(story.category, lang)}
                  </span>
                  <span>{story.importanceScore}/100</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                    <Clock size={11} /> {story.readTimeMinutes}m
                  </span>
                </div>

                <div className="priority-queue-headline">{story.headline}</div>
                {story.priorityReason && (
                  <div className="priority-queue-reason">
                    <strong>{t.aiPriorityNote}</strong> {story.priorityReason}
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                {story.isRead ? (
                  <CheckCircle2 size={18} color="var(--accent-success)" />
                ) : (
                  <Circle size={18} color="var(--rule-subtle)" />
                )}
                <ArrowRight size={15} color="var(--ink-muted)" />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
