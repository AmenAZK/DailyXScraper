import React, { useEffect, useState } from 'react';
import { ExternalLink, Eye, Heart, Repeat2, Search } from 'lucide-react';
import { RawTweet } from '../../shared/types';
import { fetchWireTweets } from '../api';

interface RawWireViewProps {
  onSelectStoryById?: (storyId: string) => void;
}

export const RawWireView: React.FC<RawWireViewProps> = ({ onSelectStoryById }) => {
  const [tweets, setTweets] = useState<RawTweet[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [onlyIncluded, setOnlyIncluded] = useState(false);

  const load = async (q?: string) => {
    setLoading(true);
    try {
      const data = await fetchWireTweets(q);
      setTweets(data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const displayed = onlyIncluded ? tweets.filter((t) => Boolean(t.usedInStoryId)) : tweets;

  return (
    <section style={{ paddingTop: 24 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 14,
          flexWrap: 'wrap',
          paddingBottom: 14,
          borderBottom: '2px solid var(--rule-strong)',
        }}
      >
        <div>
          <h2 className="category-band-title">Raw X Wire Audit Log</h2>
          <p className="category-band-desc" style={{ margin: '4px 0 0' }}>
            Every post scraped from your X feed, its signal score, and whether the AI Desk included
            it in a published story.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <form
            className="search-box"
            onSubmit={(e) => {
              e.preventDefault();
              void load(query);
            }}
          >
            <Search size={14} />
            <input
              type="search"
              placeholder="Filter raw wire..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </form>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
            <input
              type="checkbox"
              checked={onlyIncluded}
              onChange={(e) => setOnlyIncluded(e.target.checked)}
            />
            Included in stories only
          </label>
        </div>
      </div>

      {loading ? (
        <p style={{ padding: '24px 0', color: 'var(--ink-muted)' }}>Loading X wire...</p>
      ) : displayed.length === 0 ? (
        <p style={{ padding: '24px 0', color: 'var(--ink-muted)' }}>
          No scraped posts match your filter yet.
        </p>
      ) : (
        <div className="wire-list">
          {displayed.map((t) => (
            <div key={t.id} className="wire-card">
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  flexWrap: 'wrap',
                  marginBottom: 8,
                }}
              >
                <div className="meta-row">
                  <strong style={{ color: 'var(--ink-primary)', fontSize: 13 }}>
                    {t.authorName}
                  </strong>
                  <span>@{t.authorHandle}</span>
                  <span>•</span>
                  <span className="badge badge-category">{t.source}:{t.sourceChannel}</span>
                  <span className="badge badge-score">Signal {t.preScore}/100</span>
                  {t.filterNote && <span>{t.filterNote}</span>}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {t.usedInStoryId && onSelectStoryById && (
                    <button
                      className="btn btn-accent"
                      style={{ padding: '3px 9px', fontSize: 11.5 }}
                      onClick={() => onSelectStoryById(t.usedInStoryId!)}
                    >
                      Published in Story
                    </button>
                  )}
                  <a
                    href={t.url}
                    target="_blank"
                    rel="noreferrer"
                    className="btn"
                    style={{ textDecoration: 'none', padding: '3px 8px', fontSize: 11.5 }}
                  >
                    X <ExternalLink size={11} />
                  </a>
                </div>
              </div>

              <p style={{ margin: '0 0 10px', fontSize: 14, whiteSpace: 'pre-wrap' }}>{t.text}</p>

              <div className="meta-row">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <Heart size={12} /> {t.likes.toLocaleString()}
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <Repeat2 size={12} /> {t.reposts.toLocaleString()}
                </span>
                {t.views > 0 && (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <Eye size={12} /> {t.views.toLocaleString()}
                  </span>
                )}
                <span>• Posted {new Date(t.postedAt).toLocaleString()}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
