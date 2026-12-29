import React, { useEffect, useState } from 'react';
import {
  BookmarkCheck,
  Gauge,
  Headphones,
  ListMusic,
  Minus,
  Moon,
  Pause,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
} from 'lucide-react';
import { AudioChapter } from '../../shared/types';
import {
  AudioTrack,
  PLAYBACK_SPEEDS,
  SleepTimerMode,
  useAudio,
} from '../AudioContext';
import { Language, UI_COPY } from '../i18n';

interface AudioPlayerProps {
  trackId: string;
  src?: string;
  title: string;
  subtitle?: string;
  lang: Language;
  storyId?: string;
  chapters?: AudioChapter[];
  estimatedDurationSec?: number;
  compact?: boolean;
  onEnded?: () => void;
}

export function formatAudioTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
  }
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

/**
 * Audible-grade Studio Audiobook Player wired into the persistent Global AudioContext:
 * - Seamless background playback across page navigation
 * - Direct segmented speed bar (0.8x - 2.0x) + fine 0.05x +/- tuning (saved in localStorage)
 * - Filled gradient scrub bar with interactive chapter markers & remaining-time toggle
 * - Clickable chapter jump pills (The Report -> Deep Dive & Causes -> Markets & Key Q&A)
 * - Sleep timer (Off / 5m / 15m / 30m / End of Story) with gentle studio fade-out
 */
export const AudioPlayer: React.FC<AudioPlayerProps> = ({
  trackId,
  src,
  title,
  subtitle,
  lang,
  storyId,
  chapters,
  estimatedDurationSec,
  compact = false,
  onEnded,
}) => {
  const t = UI_COPY[lang];
  const {
    track,
    playing,
    buffering,
    currentTime,
    duration,
    speed,
    sleepTimerMode,
    sleepRemainingSec,
    showRemainingTime,
    activeChapterIndex,
    failedSrcs,
    playTrack,
    togglePlayTrack,
    seek,
    skip,
    jumpToChapter,
    setSpeed,
    setSleepTimer,
    toggleTimeDisplay,
    registerOnTrackEnded,
  } = useAudio();

  const [showSpeedDrawer, setShowSpeedDrawer] = useState(!compact);
  const [showSleepDrawer, setShowSleepDrawer] = useState(false);

  const isThisTrack = Boolean(src && track?.src === src);
  const isPlayingHere = isThisTrack && playing;
  const isBufferingHere = isThisTrack && buffering;

  const displayDuration = isThisTrack
    ? duration || estimatedDurationSec || 0
    : estimatedDurationSec || 0;
  const displayTime = isThisTrack ? currentTime : 0;
  const progressPct =
    displayDuration > 0 ? Math.min(100, Math.max(0, (displayTime / displayDuration) * 100)) : 0;

  useEffect(() => {
    if (!isThisTrack || !onEnded) return;
    registerOnTrackEnded(onEnded);
    return () => registerOnTrackEnded(null);
  }, [isThisTrack, onEnded, registerOnTrackEnded]);

  if (!src || failedSrcs[src]) return null;

  const trackObj: AudioTrack = {
    id: trackId,
    src,
    title,
    subtitle,
    lang,
    storyId,
    chapters,
    estimatedDurationSec,
  };

  const handlePlayPause = () => {
    togglePlayTrack(trackObj);
  };

  const handleSeekChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = Number(e.target.value);
    if (!isThisTrack) {
      playTrack(trackObj, val);
    } else {
      seek(val);
    }
  };

  const handleSkip = (delta: number) => {
    if (!isThisTrack) {
      playTrack(trackObj, Math.max(0, delta));
    } else {
      skip(delta);
    }
  };

  const label =
    lang === 'fr'
      ? compact
        ? 'Briefing Audio Studio (FR)'
        : 'Livre Audio Intégral Studio (FR)'
      : compact
        ? 'Studio Daily Audio Briefing (EN)'
        : 'Full Uncut Studio Audiobook (EN)';

  const remaining = Math.max(0, displayDuration - displayTime);
  const activeChapter =
    isThisTrack && activeChapterIndex >= 0 ? chapters?.[activeChapterIndex] : undefined;

  const sleepOptions: Array<{ mode: SleepTimerMode; label: string }> = [
    { mode: 'off', label: t.sleepOff },
    { mode: '5m', label: '5m' },
    { mode: '15m', label: '15m' },
    { mode: '30m', label: '30m' },
    { mode: 'end_of_track', label: t.sleepEndOfStory },
  ];

  return (
    <div
      className={`audiobook-player ${compact ? 'is-compact' : ''} ${isPlayingHere ? 'is-playing' : ''}`}
    >
      <div className="audiobook-top">
        <div className="audiobook-meta">
          <span className="audiobook-badge">
            <Headphones size={13} /> {label}
          </span>
          {isPlayingHere && (
            <span className="audio-eq" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
            </span>
          )}
          {activeChapter && (
            <span className="audio-now-chapter">
              <BookmarkCheck size={11} /> {activeChapter.title}
            </span>
          )}
        </div>

        <div className="audiobook-top-actions">
          <button
            type="button"
            className={`audio-pill-toggle ${sleepTimerMode !== 'off' ? 'active' : ''}`}
            onClick={() => {
              setShowSleepDrawer((v) => !v);
              if (compact) setShowSpeedDrawer(false);
            }}
            title={t.sleepTimer}
          >
            <Moon size={12} />
            <span>
              {sleepRemainingSec !== null
                ? formatAudioTime(sleepRemainingSec)
                : sleepTimerMode === 'end_of_track'
                  ? t.sleepEndShort
                  : t.sleepShort}
            </span>
          </button>

          <button
            type="button"
            className={`audio-pill-toggle ${showSpeedDrawer ? 'active' : ''}`}
            onClick={() => {
              setShowSpeedDrawer((v) => !v);
              setShowSleepDrawer(false);
            }}
            title={t.playbackSpeed}
          >
            <Gauge size={12} />
            <span>{speed.toFixed(speed % 1 === 0 ? 1 : 2).replace(/0$/, '')}×</span>
          </button>
        </div>
      </div>

      {/* MAIN TRANSPORT + GRADIENT TIMELINE */}
      <div className="audiobook-controls">
        <button
          type="button"
          className="audio-skip-btn"
          onClick={() => handleSkip(-15)}
          title="-15s"
          aria-label="Back 15 seconds"
        >
          <RotateCcw size={15} />
          <span>15</span>
        </button>

        <button
          type="button"
          className={`audio-play-btn ${isBufferingHere ? 'is-buffering' : ''}`}
          onClick={handlePlayPause}
          aria-label={isPlayingHere ? 'Pause' : 'Play'}
        >
          {isPlayingHere ? (
            <Pause size={18} fill="currentColor" />
          ) : (
            <Play size={18} fill="currentColor" style={{ marginLeft: 2 }} />
          )}
        </button>

        <button
          type="button"
          className="audio-skip-btn"
          onClick={() => handleSkip(15)}
          title="+15s"
          aria-label="Forward 15 seconds"
        >
          <RotateCw size={15} />
          <span>15</span>
        </button>

        <div className="audio-scrub-wrap">
          <div className="audio-track-shell">
            <div className="audio-track-rail">
              <div className="audio-track-fill" style={{ width: `${progressPct}%` }} />
              {chapters &&
                chapters.length > 1 &&
                displayDuration > 0 &&
                chapters.slice(1).map((ch, idx) => {
                  const pct = Math.min(98, Math.max(2, (ch.startSec / displayDuration) * 100));
                  return (
                    <span
                      key={idx}
                      className="audio-chapter-tick"
                      style={{ left: `${pct}%` }}
                      title={`${formatAudioTime(ch.startSec)} — ${ch.title}`}
                    />
                  );
                })}
            </div>
            <input
              type="range"
              className="audio-scrub-overlay"
              min={0}
              max={displayDuration > 0 ? displayDuration : 100}
              step={0.5}
              value={Math.min(displayTime, displayDuration > 0 ? displayDuration : 100)}
              onChange={handleSeekChange}
              aria-label="Audio progress"
            />
          </div>

          <div className="audio-times">
            <span>{formatAudioTime(displayTime)}</span>
            <button
              type="button"
              className="audio-time-toggle"
              onClick={toggleTimeDisplay}
              title={t.toggleRemainingTime}
            >
              {displayDuration > 0
                ? showRemainingTime
                  ? `-${formatAudioTime(remaining)}`
                  : formatAudioTime(displayDuration)
                : '--:--'}
            </button>
          </div>
        </div>
      </div>

      {/* AUDIBLE SEGMENTED PLAYBACK SPEED TRAY */}
      {showSpeedDrawer && (
        <div className="audio-speed-tray" role="group" aria-label={t.playbackSpeed}>
          <span className="audio-tray-label">{t.speedLabel}</span>
          <div className="audio-speed-pills">
            <button
              type="button"
              className="audio-fine-btn"
              onClick={() => setSpeed(speed - 0.05)}
              disabled={speed <= 0.6}
              aria-label="Slower"
            >
              <Minus size={11} />
            </button>
            {PLAYBACK_SPEEDS.map((preset) => {
              const active = Math.abs(speed - preset) < 0.025;
              return (
                <button
                  key={preset}
                  type="button"
                  className={`audio-speed-chip ${active ? 'active' : ''}`}
                  onClick={() => setSpeed(preset)}
                >
                  {preset}×
                </button>
              );
            })}
            <button
              type="button"
              className="audio-fine-btn"
              onClick={() => setSpeed(speed + 0.05)}
              disabled={speed >= 2.25}
              aria-label="Faster"
            >
              <Plus size={11} />
            </button>
          </div>
        </div>
      )}

      {/* SLEEP TIMER TRAY */}
      {showSleepDrawer && (
        <div className="audio-speed-tray" role="group" aria-label={t.sleepTimer}>
          <span className="audio-tray-label">{t.sleepTimer}</span>
          <div className="audio-speed-pills">
            {sleepOptions.map((opt) => (
              <button
                key={opt.mode}
                type="button"
                className={`audio-speed-chip ${sleepTimerMode === opt.mode ? 'active' : ''}`}
                onClick={() => {
                  setSleepTimer(opt.mode);
                  setShowSleepDrawer(false);
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* CLICKABLE AUDIOBOOK CHAPTERS */}
      {chapters && chapters.length > 1 && (
        <div className="audio-chapters-bar">
          <div className="audio-chapters-heading">
            <ListMusic size={12} /> {t.chaptersLabel} ({chapters.length})
          </div>
          <div className="audio-chapters-list">
            {chapters.map((ch, idx) => {
              const isActive = isThisTrack && activeChapterIndex === idx;
              return (
                <button
                  key={`${ch.startSec}-${idx}`}
                  type="button"
                  className={`audio-chapter-pill ${isActive ? 'active' : ''}`}
                  onClick={() => jumpToChapter(trackObj, ch.startSec)}
                >
                  <span className="audio-chapter-time">{formatAudioTime(ch.startSec)}</span>
                  <span className="audio-chapter-name">{ch.title}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
