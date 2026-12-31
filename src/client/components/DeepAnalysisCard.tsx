import React from 'react';
import {
  ArrowDownRight,
  ArrowLeftRight,
  ArrowUpRight,
  Compass,
  Eye,
  Flag,
  GitCommitHorizontal,
  HelpCircle,
  History,
  Radar,
  Scale,
  TrendingUp,
} from 'lucide-react';
import { MarketImpactItem, StoryDeepAnalysis } from '../../shared/types';
import { Language, UI_COPY } from '../i18n';
import { Reveal } from './Reveal';
import { StoryChart } from './StoryChart';

interface DeepAnalysisCardProps {
  lang: Language;
  analysis: StoryDeepAnalysis;
}

function directionMeta(dir: MarketImpactItem['direction'], lang: Language) {
  const t = UI_COPY[lang];
  switch (dir) {
    case 'bullish':
      return {
        label: t.dirBullish,
        className: 'dir-bullish',
        icon: <ArrowUpRight size={13} />,
      };
    case 'bearish':
      return {
        label: t.dirBearish,
        className: 'dir-bearish',
        icon: <ArrowDownRight size={13} />,
      };
    case 'mixed':
      return {
        label: t.dirMixed,
        className: 'dir-mixed',
        icon: <ArrowLeftRight size={13} />,
      };
    default:
      return {
        label: t.dirWatch,
        className: 'dir-watch',
        icon: <Eye size={13} />,
      };
  }
}

export const DeepAnalysisCard: React.FC<DeepAnalysisCardProps> = ({ lang, analysis }) => {
  const t = UI_COPY[lang];

  return (
    <section className="deep-analysis-section" aria-label={t.deepDiveKicker}>
      <div className="deep-analysis-header">
        <span className="deep-kicker">
          <Compass size={14} />
          {t.deepDiveKicker}
        </span>
      </div>

      {/* FRANCE / EU LOCAL IMPACT BRIDGE */}
      {analysis.localImpact && (
        <div className="local-impact-box">
          <div className="local-impact-kicker">
            <Flag size={13} />
            {lang === 'fr'
              ? 'IMPACT CONCRET EN FRANCE / EUROPE'
              : 'CONCRETE IMPACT IN FRANCE / EU'}
          </div>
          <p style={{ margin: 0 }}>{analysis.localImpact}</p>
        </div>
      )}

      {/* REAL VERIFIED MARKET CHART & INTERPRETATION */}
      {analysis.chart && <StoryChart lang={lang} chart={analysis.chart} />}

      {/* BEFORE VS AFTER LAW / POLICY DIFF TABLE */}
      {analysis.policyDiff && analysis.policyDiff.length > 0 && (
        <div className="deep-subsection">
          <h4 className="deep-panel-title">
            <Scale size={14} />{' '}
            {lang === 'fr' ? 'CE QUI CHANGE — AVANT / APRÈS' : 'WHAT ACTUALLY CHANGES — BEFORE VS. AFTER'}
          </h4>
          <div className="policy-diff-table-wrap">
            <table className="policy-diff-table">
              <thead>
                <tr>
                  <th>{lang === 'fr' ? 'Mesure' : 'Rule / Area'}</th>
                  <th>{lang === 'fr' ? 'Avant' : 'Before'}</th>
                  <th>{lang === 'fr' ? 'Après' : 'After'}</th>
                  <th>{lang === 'fr' ? 'Date / Concernés' : 'Effective / Who'}</th>
                </tr>
              </thead>
              <tbody>
                {analysis.policyDiff.map((row, idx) => (
                  <tr key={idx}>
                    <td>
                      <strong>{row.dimension}</strong>
                    </td>
                    <td className="policy-diff-before">{row.before}</td>
                    <td className="policy-diff-after">{row.after}</td>
                    <td>
                      {row.effectiveDate && (
                        <div className="policy-diff-date">{row.effectiveDate}</div>
                      )}
                      {row.whoIsAffected && (
                        <div className="policy-diff-who">{row.whoIsAffected}</div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* HISTORICAL TIMELINE & PARALLEL ("HOW WE GOT HERE") */}
      {((analysis.historicalTimeline && analysis.historicalTimeline.length > 0) ||
        analysis.historicalParallel) && (
        <div className="deep-subsection">
          <h4 className="deep-panel-title">
            <History size={14} />{' '}
            {lang === 'fr' ? 'CONTEXTE HISTORIQUE — COMMENT ON EN EST ARRIVÉ LÀ' : 'HISTORICAL CONTEXT — HOW WE GOT HERE'}
          </h4>
          <div className="history-card">
            {analysis.historicalTimeline && analysis.historicalTimeline.length > 0 && (
              <div className="history-timeline">
                {analysis.historicalTimeline.map((m, idx) => (
                  <div key={idx} className="history-milestone">
                    <span className="history-date">{m.date}</span>
                    <span className="history-event">{m.event}</span>
                  </div>
                ))}
              </div>
            )}
            {analysis.historicalParallel && (
              <div className="history-parallel">
                <strong>
                  {lang === 'fr' ? 'Précédent historique : ' : 'Historical Parallel: '}
                </strong>
                {analysis.historicalParallel}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ROOT CAUSES & CONSEQUENCES SPLIT GRID */}
      <div className="causes-consequences-grid">
        {analysis.rootCauses.length > 0 && (
          <div className="deep-panel">
            <h4 className="deep-panel-title">
              <GitCommitHorizontal size={14} /> {t.rootCauses}
            </h4>
            <ul className="deep-bullet-list">
              {analysis.rootCauses.map((cause, idx) => (
                <li key={idx}>{cause}</li>
              ))}
            </ul>
          </div>
        )}

        {(analysis.shortTermConsequences || analysis.longTermConsequences) && (
          <div className="deep-panel">
            <h4 className="deep-panel-title">
              <TrendingUp size={14} /> {t.consequences}
            </h4>
            {analysis.shortTermConsequences && (
              <div className="consequence-block">
                <div className="consequence-tag">{t.shortTerm}</div>
                <p>{analysis.shortTermConsequences}</p>
              </div>
            )}
            {analysis.longTermConsequences && (
              <div className="consequence-block" style={{ marginBottom: 0 }}>
                <div className="consequence-tag long-term">{t.longTerm}</div>
                <p>{analysis.longTermConsequences}</p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* CROSS-MARKET & INDUSTRY RIPPLE EFFECTS */}
      {analysis.marketImpacts.length > 0 && (
        <div className="deep-subsection">
          <h4 className="deep-panel-title">
            <Radar size={14} /> {t.marketRipples}
          </h4>
          <div className="market-ripples-grid">
            {analysis.marketImpacts.map((m, idx) => {
              const meta = directionMeta(m.direction, lang);
              return (
                <Reveal key={idx} variant="scale" delayMs={idx * 65}>
                  <div className="market-ripple-card">
                    <div className="market-ripple-top">
                      <strong className="market-ripple-name">{m.market}</strong>
                      <span className={`badge ${meta.className}`}>
                        {meta.icon} {meta.label}
                      </span>
                    </div>
                    <p className="market-ripple-desc">{m.impact}</p>
                  </div>
                </Reveal>
              );
            })}
          </div>
        </div>
      )}

      {/* THE RIGHT QUESTIONS TO ASK (AI ANALYST Q&A) */}
      {analysis.keyQuestions.length > 0 && (
        <div className="deep-subsection">
          <h4 className="deep-panel-title">
            <HelpCircle size={14} /> {t.keyQuestionsTitle}
          </h4>
          <div className="qa-stack">
            {analysis.keyQuestions.map((qa, idx) => (
              <Reveal key={idx} variant="slide-right" delayMs={idx * 70}>
                <div className="qa-card">
                  <div className="qa-question">
                    <span className="qa-num">Q{idx + 1}</span>
                    <span>{qa.question}</span>
                  </div>
                  <p className="qa-answer">{qa.analysis}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      )}

      {/* WHAT TO WATCH NEXT */}
      {analysis.whatToWatch.length > 0 && (
        <div className="watch-strip">
          <div className="explainer-sublabel" style={{ color: 'var(--accent-ai)', marginBottom: 8 }}>
            {t.whatToWatchTitle}
          </div>
          <ul className="deep-bullet-list" style={{ marginBottom: 0 }}>
            {analysis.whatToWatch.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
};
