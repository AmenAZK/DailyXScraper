import React from 'react';
import { ArrowRight, BookOpen, GitBranch, Lightbulb } from 'lucide-react';
import { StoryExplainer } from '../../shared/types';
import { Language, UI_COPY } from '../i18n';

interface ExplainerCardProps {
  lang: Language;
  explainer: StoryExplainer;
}

export const ExplainerCard: React.FC<ExplainerCardProps> = ({ lang, explainer }) => {
  const t = UI_COPY[lang];
  const steps = explainer.schematicSteps || [];
  const glossary = explainer.jargonBuster || [];

  return (
    <section className="explainer-card" aria-label={t.explainerKicker}>
      <div className="explainer-header">
        <span className="explainer-kicker">
          <Lightbulb size={14} />
          {t.explainerKicker}
        </span>
      </div>

      {explainer.simpleExplanation && (
        <div className="explainer-block">
          <div className="explainer-sublabel">{t.simpleContext}</div>
          <p className="explainer-text">{explainer.simpleExplanation}</p>
        </div>
      )}

      {explainer.analogy && (
        <div className="analogy-callout">
          <div className="explainer-sublabel" style={{ color: 'var(--accent-amber)' }}>
            {t.realWorldAnalogy}
          </div>
          <p className="explainer-text" style={{ marginBottom: 0 }}>
            {explainer.analogy}
          </p>
        </div>
      )}

      {steps.length > 0 && (
        <div className="explainer-block">
          <div
            className="explainer-sublabel"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
          >
            <GitBranch size={12} /> {t.visualFlow}
          </div>

          <div className="schematic-flow">
            {steps.map((step, idx) => (
              <React.Fragment key={idx}>
                <div className="schematic-node">
                  <div className="schematic-step-num">0{idx + 1}</div>
                  <div className="schematic-node-label">{step.label}</div>
                  {step.detail && <div className="schematic-node-detail">{step.detail}</div>}
                </div>
                {idx < steps.length - 1 && (
                  <div className="schematic-arrow" aria-hidden="true">
                    <ArrowRight size={18} />
                  </div>
                )}
              </React.Fragment>
            ))}
          </div>

          <div className="schematic-ascii">
            {steps.map((s) => s.label).join('  -->  ')}
          </div>
        </div>
      )}

      {glossary.length > 0 && (
        <div className="explainer-block" style={{ marginBottom: 0 }}>
          <div
            className="explainer-sublabel"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
          >
            <BookOpen size={12} /> {t.jargonBuster}
          </div>
          <div className="jargon-grid">
            {glossary.map((item, idx) => (
              <div key={idx} className="jargon-item">
                <strong>{item.term}:</strong> <span>{item.meaning}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
};

interface SchematicPreviewProps {
  explainer?: StoryExplainer;
}

export const SchematicPreviewStrip: React.FC<SchematicPreviewProps> = ({ explainer }) => {
  if (!explainer?.schematicSteps || explainer.schematicSteps.length < 2) return null;
  return (
    <div className="schematic-mini-strip" title="Click story to read full analogy & breakdown">
      {explainer.schematicSteps.slice(0, 4).map((step, idx, arr) => (
        <React.Fragment key={idx}>
          <span className="schematic-mini-node">{step.label}</span>
          {idx < arr.length - 1 && <span className="schematic-mini-arrow">→</span>}
        </React.Fragment>
      ))}
    </div>
  );
};
