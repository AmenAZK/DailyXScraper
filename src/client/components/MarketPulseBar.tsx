import React from 'react';
import { ArrowDownRight, ArrowUpRight, ExternalLink } from 'lucide-react';
import { MarketIndicator } from '../../shared/types';
import { Language } from '../i18n';

interface MarketPulseBarProps {
  lang: Language;
  indicators?: MarketIndicator[];
}

function formatPrice(ind: MarketIndicator): string {
  if (ind.unit === '%') return `${ind.price.toFixed(2)}%`;
  if (ind.symbol === 'EURUSD=X') return ind.price.toFixed(4);
  if (ind.unit === '$' || ind.unit === '$/bbl' || ind.unit === '$/oz') {
    return `$${ind.price.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
  }
  return ind.price.toLocaleString(undefined, { maximumFractionDigits: 1 });
}

export const MarketPulseBar: React.FC<MarketPulseBarProps> = ({ lang, indicators }) => {
  if (!indicators || indicators.length === 0) return null;

  return (
    <div className="market-pulse-bar" aria-label={lang === 'fr' ? 'Marchés en direct' : 'Live Market Pulse'}>
      <div className="container market-pulse-inner">
        <span className="market-pulse-kicker">
          {lang === 'fr' ? 'MARCHÉS' : 'MARKETS'}
        </span>
        <div className="market-pulse-strip">
          {indicators.map((ind) => {
            const up = ind.change1dPct >= 0;
            const tvUrl = `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(ind.tvSymbol)}`;
            return (
              <a
                key={ind.symbol}
                href={tvUrl}
                target="_blank"
                rel="noreferrer"
                className="market-chip"
                title={`${ind.label} — 1M: ${ind.change1mPct >= 0 ? '+' : ''}${ind.change1mPct}% | 3M: ${ind.low3m}–${ind.high3m} (Open TradingView)`}
              >
                <span className="market-chip-name">
                  {ind.label.replace(' (France)', ' 🇫🇷')}
                </span>
                <strong className="market-chip-price">{formatPrice(ind)}</strong>
                <span className={`market-chip-delta ${up ? 'is-up' : 'is-down'}`}>
                  {up ? <ArrowUpRight size={11} /> : <ArrowDownRight size={11} />}
                  {up ? '+' : ''}
                  {ind.change1dPct.toFixed(2)}%
                </span>
                <ExternalLink size={9} className="market-chip-ext" />
              </a>
            );
          })}
        </div>
      </div>
    </div>
  );
};
