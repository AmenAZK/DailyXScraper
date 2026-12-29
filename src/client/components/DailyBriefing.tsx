import React from 'react';
import { Sparkles } from 'lucide-react';
import { Edition } from '../../shared/types';

interface DailyBriefingProps {
  edition: Edition;
}

export const DailyBriefing: React.FC<DailyBriefingProps> = ({ edition }) => {
  return (
    <section className="briefing-card" aria-label="60-Second Daily Executive Brief">
      <div className="briefing-header">
        <span className="briefing-kicker" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Sparkles size={13} />
          The 60-Second Desk Brief
        </span>
        <span className="meta-row">
          {edition.tweetCount} X posts analyzed → {edition.storyCount} stories ({edition.importantCount}{' '}
          Important) • Desk: {edition.aiProviderUsed}
        </span>
      </div>

      <h3 className="briefing-title">{edition.title}</h3>
      <p className="briefing-body">{edition.executiveBrief}</p>

      {edition.topThemes.length > 0 && (
        <div className="theme-chips">
          <span className="meta-row" style={{ marginRight: 4 }}>
            TODAY&apos;S THEMES:
          </span>
          {edition.topThemes.map((theme, idx) => (
            <span key={idx} className="theme-chip">
              {theme}
            </span>
          ))}
        </div>
      )}

      {edition.editorialNote && (
        <p
          style={{
            margin: '12px 0 0',
            fontSize: '12px',
            color: 'var(--ink-muted)',
            fontFamily: 'var(--font-mono)',
          }}
        >
          Editor&apos;s Note: {edition.editorialNote}
        </p>
      )}
    </section>
  );
};
