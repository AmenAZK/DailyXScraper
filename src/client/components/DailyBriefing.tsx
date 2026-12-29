import React from 'react';
import { Sparkles } from 'lucide-react';
import { Edition } from '../../shared/types';
import { Language, UI_COPY } from '../i18n';

interface DailyBriefingProps {
  lang: Language;
  edition: Edition;
}

export const DailyBriefing: React.FC<DailyBriefingProps> = ({ lang, edition }) => {
  const t = UI_COPY[lang];
  return (
    <section className="briefing-card" aria-label={t.deskBriefKicker}>
      <div className="briefing-header">
        <span
          className="briefing-kicker"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
        >
          <Sparkles size={13} />
          {t.deskBriefKicker}
        </span>
        <span className="meta-row">
          {edition.tweetCount} {t.postsAnalyzed} → {edition.storyCount} {t.stories} (
          {edition.importantCount} {t.important}) • {edition.aiProviderUsed}
        </span>
      </div>

      <h3 className="briefing-title">{edition.title}</h3>
      <p className="briefing-body">{edition.executiveBrief}</p>

      {edition.topThemes.length > 0 && (
        <div className="theme-chips">
          <span className="meta-row" style={{ marginRight: 4 }}>
            {t.todaysThemes}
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
          {t.editorsNote} {edition.editorialNote}
        </p>
      )}
    </section>
  );
};
