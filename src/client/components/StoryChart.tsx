import React, { useMemo, useState } from 'react';
import { BarChart3, ExternalLink, TrendingDown, TrendingUp } from 'lucide-react';
import { StoryChart as StoryChartData } from '../../shared/types';
import { Language } from '../i18n';

interface StoryChartProps {
  lang: Language;
  chart: StoryChartData;
}

function formatVal(val: number, unit: string, symbol: string): string {
  if (unit === '%') return `${val.toFixed(2)}%`;
  if (symbol === 'EURUSD=X') return val.toFixed(4);
  if (unit.startsWith('$')) return `$${val.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
  return `${val.toLocaleString(undefined, { maximumFractionDigits: 1 })}${unit && unit !== 'pts' ? ` ${unit}` : ''}`;
}

export const StoryChart: React.FC<StoryChartProps> = ({ lang, chart }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const points = chart.points || [];

  const geometry = useMemo(() => {
    if (points.length < 2) return null;
    const width = 620;
    const height = 190;
    const padX = 14;
    const padTop = 18;
    const padBot = 24;
    const plotW = width - padX * 2;
    const plotH = height - padTop - padBot;

    const vals = points.map((p) => p.value);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const span = max - min || Math.max(1, Math.abs(max) * 0.02);

    const coords = points.map((p, idx) => {
      const x = padX + (idx / (points.length - 1)) * plotW;
      const y = padTop + (1 - (p.value - min) / span) * plotH;
      return { x, y, date: p.date, value: p.value };
    });

    const linePath = coords
      .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
      .join(' ');
    const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`;

    return { width, height, padX, padTop, padBot, plotH, min, max, coords, linePath, areaPath };
  }, [points]);

  if (!geometry) return null;

  const activeIdx = hoverIdx !== null ? hoverIdx : geometry.coords.length - 1;
  const activePt = geometry.coords[activeIdx];
  const isUp1m = (chart.change1mPct ?? 0) >= 0;
  const strokeColor = isUp1m ? 'var(--accent-success)' : 'var(--accent-breaking)';
  const tvUrl = chart.tvSymbol
    ? `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(chart.tvSymbol)}`
    : null;

  return (
    <div className="story-chart-card">
      <div className="story-chart-header">
        <div>
          <div className="story-chart-kicker">
            <BarChart3 size={13} />
            {lang === 'fr' ? 'GRAPHIQUE VÉRIFIÉ & INTERPRÉTATION' : 'VERIFIED MARKET CHART & INTERPRETATION'}
          </div>
          <h4 className="story-chart-title">{chart.title}</h4>
        </div>

        <div className="story-chart-stats">
          <div className="story-chart-latest">
            <span className="story-chart-date">{activePt.date}</span>
            <strong>{formatVal(activePt.value, chart.unit, chart.symbol)}</strong>
          </div>
          {chart.change1dPct !== undefined && (
            <span className={`badge ${chart.change1dPct >= 0 ? 'dir-bullish' : 'dir-bearish'}`}>
              {chart.change1dPct >= 0 ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
              1D {chart.change1dPct >= 0 ? '+' : ''}
              {chart.change1dPct.toFixed(2)}%
            </span>
          )}
          {chart.change1mPct !== undefined && (
            <span className={`badge ${chart.change1mPct >= 0 ? 'dir-bullish' : 'dir-bearish'}`}>
              1M {chart.change1mPct >= 0 ? '+' : ''}
              {chart.change1mPct.toFixed(2)}%
            </span>
          )}
          {tvUrl && (
            <a
              href={tvUrl}
              target="_blank"
              rel="noreferrer"
              className="btn"
              style={{ padding: '4px 9px', fontSize: 11.5, textDecoration: 'none' }}
            >
              TradingView <ExternalLink size={11} />
            </a>
          )}
        </div>
      </div>

      <div className="story-chart-svg-wrap" onMouseLeave={() => setHoverIdx(null)}>
        <svg
          viewBox={`0 0 ${geometry.width} ${geometry.height}`}
          className="story-chart-svg"
          role="img"
          aria-label={chart.title}
        >
          <defs>
            <linearGradient id={`grad-${chart.symbol.replace(/[^a-z0-9]/gi, '')}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={strokeColor} stopOpacity="0.26" />
              <stop offset="100%" stopColor={strokeColor} stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {/* High & Low reference lines */}
          <line
            x1={geometry.padX}
            y1={geometry.padTop}
            x2={geometry.width - geometry.padX}
            y2={geometry.padTop}
            stroke="var(--rule-subtle)"
            strokeDasharray="4 4"
            strokeWidth="1"
          />
          <line
            x1={geometry.padX}
            y1={geometry.padTop + geometry.plotH}
            x2={geometry.width - geometry.padX}
            y2={geometry.padTop + geometry.plotH}
            stroke="var(--rule-subtle)"
            strokeDasharray="4 4"
            strokeWidth="1"
          />

          <text x={geometry.padX + 4} y={geometry.padTop - 5} className="chart-axis-label">
            {lang === 'fr' ? 'Haut 3M' : '3M High'}: {formatVal(geometry.max, chart.unit, chart.symbol)}
          </text>
          <text
            x={geometry.padX + 4}
            y={geometry.padTop + geometry.plotH + 14}
            className="chart-axis-label"
          >
            {lang === 'fr' ? 'Bas 3M' : '3M Low'}: {formatVal(geometry.min, chart.unit, chart.symbol)}
          </text>
          <text
            x={geometry.width - geometry.padX}
            y={geometry.padTop + geometry.plotH + 14}
            textAnchor="end"
            className="chart-axis-label"
          >
            {points[0].date} → {points[points.length - 1].date}
          </text>

          {/* Area + Curve */}
          <path
            d={geometry.areaPath}
            fill={`url(#grad-${chart.symbol.replace(/[^a-z0-9]/gi, '')})`}
          />
          <path
            d={geometry.linePath}
            fill="none"
            stroke={strokeColor}
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Active hover vertical guide + point */}
          <line
            x1={activePt.x}
            y1={geometry.padTop}
            x2={activePt.x}
            y2={geometry.padTop + geometry.plotH}
            stroke="var(--ink-muted)"
            strokeDasharray="2 3"
            strokeWidth="1"
            opacity="0.55"
          />
          <circle
            cx={activePt.x}
            cy={activePt.y}
            r="4.5"
            fill={strokeColor}
            stroke="var(--bg-surface)"
            strokeWidth="2"
          />

          {/* Invisible interactive hover bands */}
          {geometry.coords.map((c, idx) => {
            const stepW = (geometry.width - geometry.padX * 2) / geometry.coords.length;
            return (
              <rect
                key={c.date}
                x={c.x - stepW / 2}
                y={0}
                width={Math.max(6, stepW)}
                height={geometry.height}
                fill="transparent"
                onMouseEnter={() => setHoverIdx(idx)}
                onClick={() => setHoverIdx(idx)}
              />
            );
          })}
        </svg>
      </div>

      <div className="story-chart-interpretation">
        <p style={{ margin: '0 0 6px' }}>
          <strong>{lang === 'fr' ? 'Comment lire ce graphique : ' : 'How to read this chart: '}</strong>
          {chart.interpretation}
        </p>
        {chart.keyLevelNote && (
          <p className="story-chart-keylevel">
            <strong>{lang === 'fr' ? 'Seuil clé à surveiller : ' : 'Key level to watch: '}</strong>
            {chart.keyLevelNote}
          </p>
        )}
      </div>
    </div>
  );
};
