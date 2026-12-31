import React, { useMemo, useState } from 'react';
import {
  Check,
  CheckSquare,
  ClipboardCopy,
  ExternalLink,
  Square,
  Zap,
} from 'lucide-react';
import { ActionStep, Story } from '../../shared/types';
import { Language } from '../i18n';

interface ActionPlaybookCardProps {
  lang: Language;
  story: Story;
  steps: ActionStep[];
}

const TICKER_TV_MAP: Record<string, string> = {
  US10Y: 'TVC:US10Y',
  '^TNX': 'TVC:US10Y',
  TNX: 'TVC:US10Y',
  CAC40: 'EURONEXT:PX1',
  '^FCHI': 'EURONEXT:PX1',
  FCHI: 'EURONEXT:PX1',
  UKOIL: 'TVC:UKOIL',
  BRENT: 'TVC:UKOIL',
  'BZ=F': 'TVC:UKOIL',
  SPX: 'SP:SPX',
  '^GSPC': 'SP:SPX',
  NDX: 'NASDAQ:NDX',
  '^NDX': 'NASDAQ:NDX',
  GOLD: 'TVC:GOLD',
  'GC=F': 'TVC:GOLD',
  EURUSD: 'FX:EURUSD',
  'EURUSD=X': 'FX:EURUSD',
  BTCUSD: 'BITSTAMP:BTCUSD',
  BTC: 'BITSTAMP:BTCUSD',
  'BTC-USD': 'BITSTAMP:BTCUSD',
  VIX: 'TVC:VIX',
  '^VIX': 'TVC:VIX',
};

function horizonLabel(h: ActionStep['horizon'], lang: Language): string {
  if (lang === 'fr') {
    if (h === 'immediate') return '⚡ 24–72h';
    if (h === 'this_week') return 'Cette semaine';
    if (h === 'this_month') return 'Ce mois';
    return 'Surveillance';
  }
  if (h === 'immediate') return '⚡ 24–72h';
  if (h === 'this_week') return 'This Week';
  if (h === 'this_month') return 'This Month';
  return 'Watch';
}

function typeLabel(type: ActionStep['type'], lang: Language): string {
  if (lang === 'fr') {
    if (type === 'market') return 'Marché';
    if (type === 'legal_tax') return 'Loi / Impôt';
    if (type === 'strategy') return 'Stratégie';
    return 'Déclencheur';
  }
  if (type === 'market') return 'Market';
  if (type === 'legal_tax') return 'Legal / Tax';
  if (type === 'strategy') return 'Strategy';
  return 'Monitor';
}

function loadChecked(storyId: string): Record<number, boolean> {
  try {
    const raw = localStorage.getItem(`daily-signal-actions-${storyId}`);
    return raw ? (JSON.parse(raw) as Record<number, boolean>) : {};
  } catch {
    return {};
  }
}

export const ActionPlaybookCard: React.FC<ActionPlaybookCardProps> = ({
  lang,
  story,
  steps,
}) => {
  const [checkedMap, setCheckedMap] = useState<Record<number, boolean>>(() =>
    loadChecked(story.id),
  );
  const [copiedBrief, setCopiedBrief] = useState(false);

  const toggleStep = (idx: number) => {
    const next = { ...checkedMap, [idx]: !checkedMap[idx] };
    setCheckedMap(next);
    try {
      localStorage.setItem(`daily-signal-actions-${story.id}`, JSON.stringify(next));
    } catch {
      // Ignore quota errors
    }
  };

  const markdownBrief = useMemo(() => {
    const lines = [
      `# ${story.headline}`,
      `> ${story.dek}`,
      '',
      `**Scope:** ${story.scope === 'national' ? 'France / EU (National)' : 'International'} | **Category:** ${story.category} | **Score:** ${story.importanceScore}/100`,
      '',
      `## Why It Matters`,
      story.whyItMatters,
      '',
      `## Fast-Action Playbook`,
      ...steps.map(
        (s) =>
          `- [ ] [${s.horizon.toUpperCase()} · ${s.type}] ${s.action}${s.trigger ? ` *(Trigger: ${s.trigger})*` : ''}${s.tickers?.length ? ` (${s.tickers.join(', ')})` : ''}`,
      ),
    ];
    if (story.deepAnalysis?.localImpact) {
      lines.push('', `## France / EU Impact`, story.deepAnalysis.localImpact);
    }
    if (story.deepAnalysis?.policyDiff?.length) {
      lines.push(
        '',
        `## Before vs. After`,
        ...story.deepAnalysis.policyDiff.map(
          (r) => `- **${r.dimension}**: ${r.before} → **${r.after}**${r.effectiveDate ? ` (${r.effectiveDate})` : ''}`,
        ),
      );
    }
    const primaryLink = story.verificationSources?.[0]?.url || story.sources?.[0]?.url;
    if (primaryLink) {
      lines.push('', `**Primary Source:** ${primaryLink}`);
    }
    return lines.join('\n');
  }, [story, steps]);

  const handleCopyBrief = async () => {
    try {
      await navigator.clipboard.writeText(markdownBrief);
      setCopiedBrief(true);
      setTimeout(() => setCopiedBrief(false), 2200);
    } catch {
      // Ignore clipboard failures
    }
  };

  if (!steps || steps.length === 0) return null;

  return (
    <section
      className="action-playbook-card"
      aria-label={lang === 'fr' ? 'Plan d’action rapide' : 'Act Fast Decision Playbook'}
    >
      <div className="action-playbook-header">
        <span className="action-playbook-kicker">
          <Zap size={14} />
          {lang === 'fr' ? 'AGIR VITE — PLAN DE DÉCISION' : 'ACT FAST — DECISION PLAYBOOK'}
        </span>

        <button
          type="button"
          className="btn"
          style={{ padding: '4px 10px', fontSize: 11.5 }}
          onClick={() => void handleCopyBrief()}
          title={
            lang === 'fr'
              ? 'Copier la fiche d’action en Markdown (Notes / Notion / Obsidian)'
              : 'Copy structured Action Brief as Markdown (Notes / Notion / Obsidian)'
          }
        >
          {copiedBrief ? <Check size={12} /> : <ClipboardCopy size={12} />}
          {copiedBrief
            ? lang === 'fr'
              ? 'Fiche copiée'
              : 'Brief Copied'
            : lang === 'fr'
              ? 'Copier la fiche'
              : 'Copy Action Brief'}
        </button>
      </div>

      <div className="action-playbook-list">
        {steps.map((step, idx) => {
          const isDone = Boolean(checkedMap[idx]);
          return (
            <div key={idx} className={`action-step-row ${isDone ? 'is-done' : ''}`}>
              <button
                type="button"
                className="action-step-check"
                onClick={() => toggleStep(idx)}
                aria-label={isDone ? 'Uncheck action' : 'Mark action done'}
              >
                {isDone ? (
                  <CheckSquare size={17} color="var(--accent-success)" />
                ) : (
                  <Square size={17} />
                )}
              </button>

              <div className="action-step-body">
                <div className="action-step-meta">
                  <span className={`badge ${step.horizon === 'immediate' ? 'badge-breaking' : 'badge-high'}`}>
                    {horizonLabel(step.horizon, lang)}
                  </span>
                  <span className="badge badge-category">{typeLabel(step.type, lang)}</span>

                  {step.tickers && step.tickers.length > 0 && (
                    <div className="action-ticker-chips">
                      {step.tickers.map((tk) => {
                        const tv = TICKER_TV_MAP[tk.toUpperCase()] || tk.toUpperCase();
                        return (
                          <a
                            key={tk}
                            href={`https://www.tradingview.com/chart/?symbol=${encodeURIComponent(tv)}`}
                            target="_blank"
                            rel="noreferrer"
                            className="action-ticker-link"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {tk} <ExternalLink size={9} />
                          </a>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="action-step-text">{step.action}</div>

                {step.trigger && (
                  <div className="action-step-trigger">
                    <strong>{lang === 'fr' ? 'Déclencheur : ' : 'Trigger: '}</strong>
                    {step.trigger}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
