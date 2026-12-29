import React from 'react';
import { ArrowRight, CheckCircle2, Circle, Clock, ListOrdered, Sparkles } from 'lucide-react';
import { PriorityTier, Story, VerificationStatus } from '../../shared/types';

export function verificationMeta(status: VerificationStatus): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'verified':
      return { label: 'Verified ✓', className: 'verify-verified' };
    case 'corroborated':
      return { label: 'Corroborated ✓', className: 'verify-corroborated' };
    case 'developing':
      return { label: 'Developing', className: 'verify-developing' };
    case 'recycled':
      return { label: 'Recycled Slop ✗', className: 'verify-blocked' };
    default:
      return { label: 'Unverified / Fake ✗', className: 'verify-blocked' };
  }
}

export function priorityTierMeta(tier: PriorityTier): {
  label: string;
  shortLabel: string;
  className: string;
} {
  switch (tier) {
    case 'must_read':
      return {
        label: 'Must Read First',
        shortLabel: 'Must Read',
        className: 'tier-must-read',
      };
    case 'should_read':
      return {
        label: 'Important to Read',
        shortLabel: 'Important',
        className: 'tier-should-read',
      };
    case 'worth_scanning':
      return {
        label: 'Worth Scanning',
        shortLabel: 'Scan',
        className: 'tier-worth-scanning',
      };
    default:
      return {
        label: 'Optional / Low Priority',
        shortLabel: 'Optional',
        className: 'tier-optional',
      };
  }
}

interface PriorityChecklistProps {
  stories: Story[];
  onOpenStory: (story: Story) => void;
  onViewAllRanked: () => void;
}

export const PriorityChecklist: React.FC<PriorityChecklistProps> = ({
  stories,
  onOpenStory,
  onViewAllRanked,
}) => {
  const ordered = [...stories].sort((a, b) => a.readingRank - b.readingRank);
  const priorityQueue = ordered.filter(
    (s) => s.priorityTier === 'must_read' || s.priorityTier === 'should_read',
  );
  const list = priorityQueue.length > 0 ? priorityQueue.slice(0, 6) : ordered.slice(0, 4);
  if (list.length === 0) return null;

  const readCount = list.filter((s) => s.isRead).length;
  const totalMinutes = list.reduce((sum, s) => sum + (s.readTimeMinutes || 2), 0);

  return (
    <section className="priority-queue-card" aria-label="AI Priority Reading Order">
      <div className="priority-queue-header">
        <div>
          <div className="briefing-kicker" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Sparkles size={13} color="var(--accent-breaking)" />
            AI Reading Order — Priority Queue
          </div>
          <h3 style={{ margin: '4px 0 0', fontFamily: 'var(--font-serif)', fontSize: '1.35rem' }}>
            What You Should Go Through First Today
          </h3>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span className="status-pill">
            {readCount}/{list.length} read • ~{totalMinutes} min total
          </span>
          <button className="btn btn-primary" onClick={onViewAllRanked}>
            <ListOrdered size={13} />
            See All {ordered.length} Ranked (#1 → #{ordered.length})
          </button>
        </div>
      </div>

      <div className="priority-queue-list">
        {list.map((story) => {
          const tier = priorityTierMeta(story.priorityTier);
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
                  <span className={`badge ${verificationMeta(story.verificationStatus).className}`}>
                    {verificationMeta(story.verificationStatus).label}
                  </span>
                  <span className="badge badge-category">{story.category}</span>
                  <span>Score {story.importanceScore}/100</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                    <Clock size={11} /> {story.readTimeMinutes}m
                  </span>
                </div>

                <div className="priority-queue-headline">{story.headline}</div>
                {story.priorityReason && (
                  <div className="priority-queue-reason">
                    <strong>AI Priority Note:</strong> {story.priorityReason}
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
