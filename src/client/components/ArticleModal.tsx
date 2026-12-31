import React, { useEffect, useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Eye,
  Heart,
  Maximize2,
  MessageSquare,
  Minimize2,
  Repeat2,
  Share2,
  ShieldCheck,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { JargonTerm, Story } from '../../shared/types';
import {
  Language,
  UI_COPY,
  priorityTierLabel,
  translateCategoryName,
  verificationLabel,
} from '../i18n';
import {
  ReaderFontFamily,
  ReaderFontSize,
  THEME_OPTIONS,
  ThemeMode,
} from '../theme';
import { ActionPlaybookCard } from './ActionPlaybookCard';
import { AudioPlayer } from './AudioPlayer';
import { DeepAnalysisCard } from './DeepAnalysisCard';
import { ExplainerCard } from './ExplainerCard';

interface ArticleModalProps {
  lang: Language;
  story: Story;
  initialFocusMode?: boolean;
  theme: ThemeMode;
  onChangeTheme: (theme: ThemeMode) => void;
  fontSize: ReaderFontSize;
  onChangeFontSize: (fs: ReaderFontSize) => void;
  fontFamily: ReaderFontFamily;
  onChangeFontFamily: (ff: ReaderFontFamily) => void;
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
  onToggleBookmark: (story: Story, e: React.MouseEvent) => void;
  onToggleRead: (story: Story) => void;
}

const FONT_SIZES: ReaderFontSize[] = ['sm', 'md', 'lg', 'xl'];

function formatNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const InlineTermChip: React.FC<{ label: string; meaning: string }> = ({ label, meaning }) => {
  const [open, setOpen] = useState(false);
  return (
    <span className="inline-term-wrap">
      <button
        type="button"
        className={`inline-term-btn ${open ? 'is-open' : ''}`}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        title={meaning}
      >
        {label}
      </button>
      {open && (
        <span className="inline-term-popover" role="tooltip">
          <strong>{label}:</strong> {meaning}
        </span>
      )}
    </span>
  );
};

function renderWithHandlesAndGlossary(
  text: string,
  glossary?: JargonTerm[],
): React.ReactNode {
  const validTerms = (glossary || [])
    .filter((g) => g.term && g.term.trim().length >= 2 && g.meaning)
    .sort((a, b) => b.term.length - a.term.length);

  const termLookup = new Map(validTerms.map((g) => [g.term.trim().toLowerCase(), g.meaning]));
  const tokenPatterns = ['@[A-Za-z0-9_]{1,20}'];
  for (const g of validTerms) {
    tokenPatterns.push(`\\b${escapeRegExp(g.term.trim())}\\b`);
  }
  const combinedRe = new RegExp(`(${tokenPatterns.join('|')})`, 'gi');

  const parts = text.split(combinedRe);
  const highlightedOnce = new Set<string>();

  return parts.map((part, idx) => {
    if (!part) return null;
    if (part.startsWith('@') && /^@[A-Za-z0-9_]{1,20}$/.test(part)) {
      return (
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
      );
    }

    const lower = part.toLowerCase();
    const meaning = termLookup.get(lower);
    if (meaning && !highlightedOnce.has(lower)) {
      highlightedOnce.add(lower);
      return <InlineTermChip key={idx} label={part} meaning={meaning} />;
    }

    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export const ArticleModal: React.FC<ArticleModalProps> = ({
  lang,
  story,
  initialFocusMode = false,
  theme,
  onChangeTheme,
  fontSize,
  onChangeFontSize,
  fontFamily,
  onChangeFontFamily,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  onClose,
  onToggleBookmark,
  onToggleRead,
}) => {
  const t = UI_COPY[lang];
  const tier = priorityTierLabel(story.priorityTier, lang);
  const ver = verificationLabel(story.verificationStatus, lang);

  const [focusMode, setFocusMode] = useState(initialFocusMode);
  const [readProgress, setReadProgress] = useState(0);
  const [speaking, setSpeaking] = useState(false);
  const [copied, setCopied] = useState(false);

  const backdropRef = useRef<HTMLDivElement | null>(null);
  const touchStartX = useRef<number | null>(null);

  // Stop speech cleanly on story change or unmount
  const stopSpeech = () => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeaking(false);
  };

  useEffect(() => {
    stopSpeech();
    if (backdropRef.current) {
      backdropRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
    setReadProgress(0);
    return () => stopSpeech();
  }, [story.id]);

  // Lock body scroll while reader is open
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  // Keyboard shortcuts: Esc closes (or exits focus), F toggles Focus Mode, Left/Right moves story
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;

      if (e.key === 'Escape') {
        if (focusMode) setFocusMode(false);
        else onClose();
      } else if (e.key.toLowerCase() === 'f') {
        setFocusMode((v) => !v);
      } else if (e.key === 'ArrowLeft' && hasPrev) {
        onPrev();
      } else if (e.key === 'ArrowRight' && hasNext) {
        onNext();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focusMode, hasPrev, hasNext, onPrev, onNext, onClose]);

  const handleScroll = () => {
    const el = backdropRef.current;
    if (!el) return;
    const max = Math.max(1, el.scrollHeight - el.clientHeight);
    setReadProgress(Math.min(100, Math.max(0, (el.scrollTop / max) * 100)));
  };

  const handleToggleSpeech = () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (speaking) {
      stopSpeech();
      return;
    }
    const textParts = [
      story.headline,
      story.dek,
      story.whyItMatters,
      story.explainer?.simpleExplanation || '',
      story.explainer?.analogy || '',
      ...story.bodyParagraphs,
      story.deepAnalysis?.shortTermConsequences || '',
      story.deepAnalysis?.longTermConsequences || '',
      ...(story.deepAnalysis?.keyQuestions || []).map((q) => `${q.question} ${q.analysis}`),
    ].filter(Boolean);
    const utter = new SpeechSynthesisUtterance(textParts.join('. '));
    utter.lang = lang === 'fr' ? 'fr-FR' : 'en-US';
    utter.rate = 1.02;
    utter.onend = () => setSpeaking(false);
    utter.onerror = () => setSpeaking(false);
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utter);
    setSpeaking(true);
  };

  const handleShare = async () => {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('story', story.slug);
      url.searchParams.set('lang', lang);
      if (focusMode) url.searchParams.set('focus', '1');
      else url.searchParams.delete('focus');
      const shareUrl = url.toString();

      if (navigator.share) {
        await navigator.share({
          title: story.headline,
          text: story.dek || story.summary,
          url: shareUrl,
        });
        return;
      }
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // User dismissed share sheet
    }
  };

  const stepFontSize = (delta: -1 | 1) => {
    const idx = FONT_SIZES.indexOf(fontSize);
    const next = FONT_SIZES[Math.min(FONT_SIZES.length - 1, Math.max(0, idx + delta))];
    onChangeFontSize(next);
  };

  const sources = story.sources || [];
  const studioAudioSrc =
    lang === 'fr' ? story.audioUrlFr || story.audioUrlEn : story.audioUrlEn;
  const studioChapters =
    lang === 'fr'
      ? story.audioChaptersFr || story.audioChaptersEn
      : story.audioChaptersEn;

  const renderVerificationAndSources = () => (
    <>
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
              <ShieldCheck size={14} /> {t.factCheckTitle} ({story.verificationConfidence}%)
            </span>
            {story.verificationQuery && (
              <span>
                {t.queryLabel} &ldquo;{story.verificationQuery}&rdquo;
              </span>
            )}
          </div>
          <div
            style={{
              fontSize: 13,
              color: 'var(--ink-secondary)',
              marginBottom: story.verificationSources?.length ? 8 : 0,
            }}
          >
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
                      ({src.ageDays <= 1 ? t.todayLabel : `${src.ageDays}${t.daysAgo}`})
                    </span>
                  )}
                  <ExternalLink size={11} />
                </a>
              ))}
            </div>
          )}
        </div>
      )}

      <div style={{ paddingTop: 18, borderTop: '2px solid var(--rule-strong)' }}>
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
          {t.primarySources} ({sources.length})
        </h3>

        {sources.length === 0 ? (
          <p className="field-hint">—</p>
        ) : (
          sources.map((tweet) => (
            <div key={tweet.id} className="source-tweet-card">
              <div className="source-tweet-header">
                <div>
                  <strong style={{ fontSize: 14 }}>{tweet.authorName}</strong>{' '}
                  <span className="meta-row" style={{ display: 'inline' }}>
                    @{tweet.authorHandle}
                    {tweet.authorVerified ? ' ✓' : ''} •{' '}
                    {new Date(tweet.postedAt).toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-US')}
                  </span>
                </div>
                <a
                  href={tweet.url}
                  target="_blank"
                  rel="noreferrer"
                  className="btn"
                  style={{ textDecoration: 'none', padding: '4px 9px', fontSize: 11.5 }}
                >
                  {tweet.source === 'primary_feed'
                    ? lang === 'fr'
                      ? 'Source officielle'
                      : 'Official Source'
                    : t.openOnX}{' '}
                  <ExternalLink size={12} />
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
                  <strong>{tweet.quotedAuthor || 'Citation'}:</strong> {tweet.quotedText}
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
    </>
  );

  return (
    <div
      ref={backdropRef}
      className={`modal-backdrop ${focusMode ? 'is-focus-backdrop' : ''}`}
      onScroll={handleScroll}
      onClick={(e) => {
        if (!focusMode && e.target === e.currentTarget) onClose();
      }}
      onTouchStart={(e) => {
        touchStartX.current = e.touches[0]?.clientX ?? null;
      }}
      onTouchEnd={(e) => {
        if (touchStartX.current === null) return;
        const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
        const dx = endX - touchStartX.current;
        touchStartX.current = null;
        if (Math.abs(dx) > 95) {
          if (dx < 0 && hasNext) onNext();
          if (dx > 0 && hasPrev) onPrev();
        }
      }}
    >
      <div className="article-progress-bar" style={{ width: `${readProgress}%` }} />

      <article
        className={`article-modal ${focusMode ? 'focus-mode' : ''}`}
        role="dialog"
        aria-modal="true"
      >
        <div className={focusMode ? 'focus-column' : undefined}>
          {/* TOP TOOLBAR */}
          {!focusMode ? (
            <div className="article-toolbar">
              <div className="meta-row">
                <span className="rank-pill">
                  {t.rank} #{story.readingRank}
                </span>
                <span className={`badge ${story.scope === 'national' ? 'badge-scope-national' : 'badge-scope-intl'}`}>
                  {story.scope === 'national'
                    ? lang === 'fr'
                      ? '🇫🇷 France / UE'
                      : '🇫🇷 France (National)'
                    : lang === 'fr'
                      ? '🌍 International'
                      : '🌍 International'}
                </span>
                <span className={`badge ${tier.className}`}>{tier.label}</span>
                <span className={`badge ${ver.className}`}>
                  {ver.label} ({story.verificationConfidence}%)
                </span>
                <span className="badge badge-category">
                  {translateCategoryName(story.category, lang)}
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <Clock size={12} /> {story.readTimeMinutes} {t.minRead}
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <button
                  className="btn btn-accent"
                  onClick={() => setFocusMode(true)}
                  title="Distraction-free full-screen reader (F)"
                >
                  <Maximize2 size={13} />
                  {t.focusMode}
                </button>
                {!studioAudioSrc && (
                  <button className="btn" onClick={handleToggleSpeech}>
                    {speaking ? <VolumeX size={14} /> : <Volume2 size={14} />}
                    {speaking ? t.stopAudio : t.listen}
                  </button>
                )}
                <button className="btn" onClick={() => void handleShare()}>
                  {copied ? <Check size={14} /> : <Share2 size={14} />}
                  {copied ? t.linkCopied : t.share}
                </button>
                <button className="btn btn-icon" onClick={() => onToggleRead(story)} title={t.markRead}>
                  <CheckCircle2
                    size={15}
                    color={story.isRead ? 'var(--accent-success)' : undefined}
                  />
                </button>
                <button
                  className="btn btn-icon"
                  onClick={(e) => onToggleBookmark(story, e)}
                  title={story.bookmarked ? t.savedBtn : t.save}
                >
                  <Bookmark size={15} fill={story.bookmarked ? 'currentColor' : 'none'} />
                </button>
                <button className="btn btn-icon" onClick={onClose} aria-label="Close">
                  <X size={16} />
                </button>
              </div>
            </div>
          ) : (
            <div
              className="meta-row"
              style={{ justifyContent: 'space-between', marginBottom: 16 }}
            >
              <span>
                #{story.readingRank} • {translateCategoryName(story.category, lang)} •{' '}
                {story.readTimeMinutes} {t.minRead}
              </span>
              <button className="btn" style={{ padding: '4px 10px' }} onClick={() => setFocusMode(false)}>
                <Minimize2 size={13} /> {t.exitFocus}
              </button>
            </div>
          )}

          {/* HEADLINE & DEK */}
          <h1 className="article-modal-headline">{story.headline}</h1>
          <p className="article-modal-dek">{story.dek}</p>

          {studioAudioSrc && (
            <div style={{ marginBottom: 20 }}>
              <AudioPlayer
                trackId={`story-${story.id}-${lang}`}
                src={studioAudioSrc}
                title={story.headline}
                subtitle={translateCategoryName(story.category, lang)}
                lang={lang}
                storyId={story.id}
                chapters={studioChapters}
                estimatedDurationSec={story.audioDurationSec}
                onEnded={() => {
                  if (focusMode && hasNext) onNext();
                }}
              />
            </div>
          )}

          {!focusMode && (
            <div
              className="meta-row"
              style={{
                paddingBottom: 16,
                marginBottom: 20,
                borderBottom: '1px solid var(--rule-subtle)',
                justifyContent: 'space-between',
              }}
            >
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <span>{t.signalDesk}</span>
                <span>•</span>
                <span>
                  {lang === 'fr' ? 'Édition' : 'Edition'} {story.editionDate}
                </span>
                <span>•</span>
                <span>
                  {t.synthesizedFrom} {story.sourceTweetIds.length}{' '}
                  {story.sourceTweetIds.length === 1 ? t.xPost : t.xPosts}
                </span>
              </div>

              <div style={{ display: 'flex', gap: 6 }}>
                <button className="btn" style={{ padding: '3px 8px' }} onClick={onPrev} disabled={!hasPrev}>
                  <ChevronLeft size={13} /> {t.prevStory}
                </button>
                <button className="btn" style={{ padding: '3px 8px' }} onClick={onNext} disabled={!hasNext}>
                  {t.nextStory} <ChevronRight size={13} />
                </button>
              </div>
            </div>
          )}

          {!focusMode && story.priorityReason && (
            <div className="story-priority-note" style={{ marginBottom: 16, fontSize: 13.5 }}>
              <strong>
                {t.aiReadingPriority} (#{story.readingRank}):
              </strong>{' '}
              {story.priorityReason}
            </div>
          )}

          {story.whyItMatters && (
            <div className="why-box">
              <div className="why-label">{t.whyItMatters}</div>
              <div className="why-text">{story.whyItMatters}</div>
            </div>
          )}

          {story.deepAnalysis?.actionPlaybook && story.deepAnalysis.actionPlaybook.length > 0 && (
            <ActionPlaybookCard
              lang={lang}
              story={story}
              steps={story.deepAnalysis.actionPlaybook}
            />
          )}

          {story.explainer && <ExplainerCard lang={lang} explainer={story.explainer} />}

          {story.keyPoints.length > 0 && (
            <div
              style={{
                padding: '14px 18px',
                background: 'var(--bg-subtle)',
                borderRadius: 8,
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
                {t.keyTakeaways}
              </div>
              <ul className="key-points-list" style={{ marginBottom: 0 }}>
                {story.keyPoints.map((pt, i) => (
                  <li key={i}>{renderWithHandlesAndGlossary(pt, story.explainer?.jargonBuster)}</li>
                ))}
              </ul>
            </div>
          )}

          <div
            className="article-body"
            data-font-size={fontSize}
            data-font-family={fontFamily}
          >
            {story.bodyParagraphs.map((para, idx) => (
              <p key={idx}>
                {renderWithHandlesAndGlossary(para, story.explainer?.jargonBuster)}
              </p>
            ))}
          </div>

          {story.deepAnalysis && <DeepAnalysisCard lang={lang} analysis={story.deepAnalysis} />}

          {!focusMode && story.tags.length > 0 && (
            <div className="source-chips" style={{ margin: '20px 0 26px' }}>
              {story.tags.map((tag) => (
                <span key={tag} className="source-chip">
                  #{tag}
                </span>
              ))}
            </div>
          )}

          {/* Sources & Fact-Check: Open in normal mode, collapsible in Focus Mode */}
          {focusMode ? (
            <details className="focus-details-toggle">
              <summary>
                {t.showSources} ({ver.label} • {sources.length}{' '}
                {sources.length === 1 ? t.xPost : t.xPosts})
              </summary>
              {renderVerificationAndSources()}
            </details>
          ) : (
            renderVerificationAndSources()
          )}
        </div>
      </article>

      {/* FLOATING FOCUS MODE BAR (Mobile & Desktop Ergonomic Dock) */}
      {focusMode && (
        <div className="focus-floating-bar" role="toolbar" aria-label="Focus reader controls">
          <button
            className="focus-chip-btn"
            onClick={onPrev}
            disabled={!hasPrev}
            title={t.prevStory}
          >
            <ChevronLeft size={15} />
          </button>
          <button
            className="focus-chip-btn"
            onClick={onNext}
            disabled={!hasNext}
            title={t.nextStory}
          >
            <ChevronRight size={15} />
          </button>

          <span className="focus-bar-divider" />

          <button
            className="focus-chip-btn"
            onClick={() => stepFontSize(-1)}
            disabled={fontSize === 'sm'}
            aria-label="Smaller text"
          >
            A-
          </button>
          <button
            className="focus-chip-btn"
            onClick={() => stepFontSize(1)}
            disabled={fontSize === 'xl'}
            aria-label="Larger text"
          >
            A+
          </button>
          <button
            className={`focus-chip-btn ${fontFamily === 'sans' ? 'active' : ''}`}
            onClick={() => onChangeFontFamily(fontFamily === 'serif' ? 'sans' : 'serif')}
          >
            {fontFamily === 'serif' ? t.serifFont : t.sansFont}
          </button>

          <span className="focus-bar-divider" />

          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '0 4px' }}>
            {THEME_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`theme-swatch-btn ${theme === opt.id ? 'active' : ''}`}
                style={{ backgroundColor: opt.swatchBg }}
                title={lang === 'fr' ? opt.labelFr : opt.labelEn}
                onClick={() => onChangeTheme(opt.id)}
              />
            ))}
          </div>

          <span className="focus-bar-divider" />

          {!studioAudioSrc && (
            <button
              className={`focus-chip-btn ${speaking ? 'active' : ''}`}
              onClick={handleToggleSpeech}
              title={speaking ? t.stopAudio : t.listen}
            >
              {speaking ? <VolumeX size={15} /> : <Volume2 size={15} />}
            </button>
          )}
          <button
            className="focus-chip-btn"
            onClick={() => void handleShare()}
            title={t.share}
          >
            {copied ? <Check size={15} /> : <Share2 size={15} />}
          </button>
          <button
            className="focus-chip-btn"
            onClick={(e) => onToggleBookmark(story, e)}
            title={t.save}
          >
            <Bookmark size={15} fill={story.bookmarked ? 'currentColor' : 'none'} />
          </button>
          <button
            className="focus-chip-btn active"
            onClick={() => setFocusMode(false)}
            title={t.exitFocus}
          >
            <Minimize2 size={14} />
          </button>
        </div>
      )}
    </div>
  );
};
