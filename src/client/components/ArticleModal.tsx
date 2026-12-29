import React, { useEffect } from 'react';
import {
  Bookmark,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  Heart,
  MessageSquare,
  Repeat2,
  ShieldCheck,
  X,
} from 'lucide-react';
import { Story } from '../../shared/types';
import { ExplainerCard } from './ExplainerCard';
import { priorityTierMeta, verificationMeta } from './PriorityChecklist';

interface ArticleModalProps {
  story: Story;
  onClose: () => void;
  onToggleBookmark: (story: Story, e: React.MouseEvent) => void;
  onToggleRead: (story: Story) => void;
}

function formatNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function renderWithHandles(text: string): React.ReactNode {
  const parts = text.split(/(@[A-Za-z0-9_]{1,20})/g);
  return parts.map((part, idx) =>
    part.startsWith('@') ? (
      <a
        key={idx}
        href={`https://x.com/${part.slice(1)}`}
        target="_blank"
        rel="noreferrer"
        style={{
          color: 'var(--accent-ai)',
          fontFamily: 'var(--font-sans)',
          fontSize: '0.92em',
          fontWeight: 600,
          textDecoration: 'none',
        }}
      >
        {part}
      </a>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    ),
  );
}

export const ArticleModal: React.FC<ArticleModalProps> = ({
  story,
  onClose,
  onToggleBookmark,
  onToggleRead,
}) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const sources = story.sources || [];

  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <article className="article-modal" role="dialog" aria-modal="true">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div className="meta-row">
            <span className="rank-pill">Rank #{story.readingRank}</span>
            <span className={`badge ${priorityTierMeta(story.priorityTier).className}`}>
              {priorityTierMeta(story.priorityTier).label}
            </span>
            <span className={`badge ${verificationMeta(story.verificationStatus).className}`}>
              {verificationMeta(story.verificationStatus).label} ({story.verificationConfidence}%)
            </span>
            <span className="badge badge-category">{story.category}</span>
            <span className="badge badge-score">Impact {story.importanceScore}/100</span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Clock size={12} /> {story.readTimeMinutes} min read
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              className="btn"
              onClick={() => onToggleRead(story)}
              title="Toggle read status"
            >
              <CheckCircle2 size={14} />
              {story.isRead ? 'Read' : 'Mark Read'}
            </button>
            <button
              className="btn"
              onClick={(e) => onToggleBookmark(story, e)}
            >
              <Bookmark size={14} fill={story.bookmarked ? 'currentColor' : 'none'} />
              {story.bookmarked ? 'Saved' : 'Save'}
            </button>
            <button className="btn btn-icon" onClick={onClose} aria-label="Close article">
              <X size={16} />
            </button>
          </div>
        </div>

        <h1 className="article-modal-headline">{story.headline}</h1>
        <p className="article-modal-dek">{story.dek}</p>

        <div
          className="meta-row"
          style={{
            paddingBottom: 16,
            marginBottom: 20,
            borderBottom: '1px solid var(--rule-subtle)',
          }}
        >
          <span>Signal Editorial Desk</span>
          <span>•</span>
          <span>Edition {story.editionDate}</span>
          <span>•</span>
          <span>
            Synthesized from {story.sourceTweetIds.length} X{' '}
            {story.sourceTweetIds.length === 1 ? 'post' : 'posts'}
          </span>
        </div>

        {story.verificationSummary && (
          <div className="fact-check-box">
            <div className="meta-row" style={{ marginBottom: 6 }}>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  fontWeight: 700,
                  color: 'var(--ink-primary)',
                }}
              >
                <ShieldCheck size={14} /> Reverse-Search Fact-Check ({story.verificationConfidence}%)
              </span>
              {story.verificationQuery && (
                <span>Query: &ldquo;{story.verificationQuery}&rdquo;</span>
              )}
            </div>
            <div style={{ fontSize: 13, color: 'var(--ink-secondary)', marginBottom: story.verificationSources?.length ? 8 : 0 }}>
              {story.verificationSummary}
            </div>
            {story.verificationSources && story.verificationSources.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                {story.verificationSources.map((src, idx) => (
                  <a
                    key={idx}
                    href={src.url}
                    target="_blank"
                    rel="noreferrer"
                    style={{
                      fontSize: 12.5,
                      color: 'var(--accent-ai)',
                      textDecoration: 'none',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                    }}
                  >
                    <strong>[{src.outlet}]</strong> {src.title.slice(0, 95)}
                    {src.ageDays !== null && (
                      <span className="meta-row" style={{ display: 'inline' }}>
                        ({src.ageDays <= 1 ? 'today' : `${src.ageDays}d ago`})
                      </span>
                    )}
                    <ExternalLink size={11} />
                  </a>
                ))}
              </div>
            )}
          </div>
        )}

        {story.priorityReason && (
          <div className="story-priority-note" style={{ marginBottom: 16, fontSize: 13.5 }}>
            <strong>AI Reading Priority (#{story.readingRank}):</strong> {story.priorityReason}
          </div>
        )}

        {story.whyItMatters && (
          <div className="why-box">
            <div className="why-label">Why It Matters</div>
            <div className="why-text">{story.whyItMatters}</div>
          </div>
        )}

        {story.explainer && <ExplainerCard explainer={story.explainer} />}

        {story.keyPoints.length > 0 && (
          <div
            style={{
              padding: '14px 18px',
              background: 'var(--bg-subtle)',
              borderRadius: 6,
              marginBottom: 22,
            }}
          >
            <div
              style={{
                fontFamily: 'var(--font-mono)',
                fontSize: 11,
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.08em',
                color: 'var(--ink-muted)',
                marginBottom: 8,
              }}
            >
              Key Takeaways
            </div>
            <ul className="key-points-list" style={{ marginBottom: 0 }}>
              {story.keyPoints.map((pt, i) => (
                <li key={i}>{renderWithHandles(pt)}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="article-body">
          {story.bodyParagraphs.map((para, idx) => (
            <p key={idx}>{renderWithHandles(para)}</p>
          ))}
        </div>

        {story.tags.length > 0 && (
          <div className="source-chips" style={{ margin: '20px 0 26px' }}>
            {story.tags.map((t) => (
              <span key={t} className="source-chip">
                #{t}
              </span>
            ))}
          </div>
        )}

        {/* VERIFIED SOURCE X POSTS */}
        <div style={{ paddingTop: 20, borderTop: '2px solid var(--rule-strong)' }}>
          <h3
            style={{
              margin: '0 0 14px',
              fontFamily: 'var(--font-mono)',
              fontSize: 12,
              textTransform: 'uppercase',
              letterSpacing: '0.08em',
              color: 'var(--ink-muted)',
            }}
          >
            Primary Source Posts on X ({sources.length})
          </h3>

          {sources.length === 0 ? (
            <p className="field-hint">Source post snapshots unavailable for this story.</p>
          ) : (
            sources.map((tweet) => (
              <div key={tweet.id} className="source-tweet-card">
                <div className="source-tweet-header">
                  <div>
                    <strong style={{ fontSize: 14 }}>{tweet.authorName}</strong>{' '}
                    <span className="meta-row" style={{ display: 'inline' }}>
                      @{tweet.authorHandle}
                      {tweet.authorVerified ? ' ✓' : ''} •{' '}
                      {new Date(tweet.postedAt).toLocaleString()}
                    </span>
                  </div>
                  <a
                    href={tweet.url}
                    target="_blank"
                    rel="noreferrer"
                    className="btn"
                    style={{ textDecoration: 'none', padding: '4px 9px', fontSize: 11.5 }}
                  >
                    Open on X <ExternalLink size={12} />
                  </a>
                </div>

                <p className="source-tweet-text">{tweet.text}</p>

                {tweet.quotedText && (
                  <div
                    style={{
                      padding: '8px 12px',
                      borderLeft: '2px solid var(--rule-subtle)',
                      background: 'var(--bg-subtle)',
                      borderRadius: 4,
                      fontSize: 12.5,
                      marginBottom: 10,
                    }}
                  >
                    <strong>{tweet.quotedAuthor || 'Quoted post'}:</strong> {tweet.quotedText}
                  </div>
                )}

                {tweet.externalUrls.length > 0 && (
                  <div style={{ marginBottom: 8, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {tweet.externalUrls.map((u) => (
                      <a
                        key={u}
                        href={u}
                        target="_blank"
                        rel="noreferrer"
                        style={{ fontSize: 12, color: 'var(--accent-ai)' }}
                      >
                        {u.replace(/^https?:\/\//, '').slice(0, 60)} ↗
                      </a>
                    ))}
                  </div>
                )}

                <div className="meta-row">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <Heart size={12} /> {formatNumber(tweet.likes)}
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <Repeat2 size={12} /> {formatNumber(tweet.reposts)}
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <MessageSquare size={12} /> {formatNumber(tweet.replies)}
                  </span>
                  {tweet.views > 0 && (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <Eye size={12} /> {formatNumber(tweet.views)}
                    </span>
                  )}
                  <span>• Signal {tweet.preScore}/100</span>
                </div>
              </div>
            ))
          )}
        </div>
      </article>
    </div>
  );
};
