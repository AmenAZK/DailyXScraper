import React, { useEffect, useRef, useState } from 'react';
import { Headphones, Pause, Play, RotateCcw, RotateCw } from 'lucide-react';
import { Language } from '../i18n';

interface AudioPlayerProps {
  src?: string;
  title: string;
  subtitle?: string;
  lang: Language;
  estimatedDurationSec?: number;
  compact?: boolean;
  onEnded?: () => void;
}

const SPEEDS = [0.85, 1, 1.15, 1.25, 1.5, 1.75, 2];

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

/**
 * Audible / Podcast-grade HTML5 studio audio player with:
 * - Play / Pause + animated soundwave equalizer bars
 * - -15s / +15s skip controls
 * - Scrubbable timeline bar with live elapsed & total time
 * - Playback speed cycle (0.85x -> 2.0x)
 * - Native iOS / Android lock-screen Media Session API controls
 */
export const AudioPlayer: React.FC<AudioPlayerProps> = ({
  src,
  title,
  subtitle,
  lang,
  estimatedDurationSec,
  compact = false,
  onEnded,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(estimatedDurationSec || 0);
  const [speedIdx, setSpeedIdx] = useState(1); // 1.0x default
  const [loadFailed, setLoadFailed] = useState(false);

  const speed = SPEEDS[speedIdx] ?? 1;

  // Reset cleanly when track source or language changes
  useEffect(() => {
    setPlaying(false);
    setCurrentTime(0);
    setLoadFailed(false);
    setDuration(estimatedDurationSec || 0);
    const el = audioRef.current;
    if (el) {
      el.pause();
      el.currentTime = 0;
      el.playbackRate = speed;
    }
  }, [src, estimatedDurationSec]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = speed;
    }
  }, [speed]);

  // Wire iOS / Android / Desktop Media Session lock-screen controls
  useEffect(() => {
    if (!playing || typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title,
        artist: 'The Daily Signal — Studio Audiobook',
        album: subtitle || (lang === 'fr' ? 'Édition Audio FR' : 'Daily Audio Edition'),
      });
      navigator.mediaSession.setActionHandler('play', () => void audioRef.current?.play());
      navigator.mediaSession.setActionHandler('pause', () => audioRef.current?.pause());
      navigator.mediaSession.setActionHandler('seekbackward', () => skip(-15));
      navigator.mediaSession.setActionHandler('seekforward', () => skip(15));
    } catch {
      // Ignore browsers without full MediaSession support
    }
  }, [playing, title, subtitle, lang]);

  if (!src || loadFailed) return null;

  const togglePlay = async () => {
    const el = audioRef.current;
    if (!el) return;
    if (playing) {
      el.pause();
    } else {
      try {
        el.playbackRate = speed;
        await el.play();
      } catch {
        setLoadFailed(true);
      }
    }
  };

  const skip = (delta: number) => {
    const el = audioRef.current;
    if (!el) return;
    const max = el.duration || duration || 0;
    el.currentTime = Math.min(max, Math.max(0, el.currentTime + delta));
    setCurrentTime(el.currentTime);
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = Number(e.target.value);
    const el = audioRef.current;
    if (el) el.currentTime = val;
    setCurrentTime(val);
  };

  const cycleSpeed = () => {
    setSpeedIdx((prev) => (prev + 1) % SPEEDS.length);
  };

  const label =
    lang === 'fr'
      ? compact
        ? 'Briefing Audio Studio (FR)'
        : 'Édition Livre Audio Studio (FR)'
      : compact
        ? 'Studio Daily Audio Briefing (EN)'
        : 'Studio Audiobook Narration (EN)';

  return (
    <div className={`audiobook-player ${compact ? 'is-compact' : ''} ${playing ? 'is-playing' : ''}`}>
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
            setDuration(e.currentTarget.duration);
          }
        }}
        onEnded={() => {
          setPlaying(false);
          onEnded?.();
        }}
        onError={() => setLoadFailed(true)}
      />

      <div className="audiobook-top">
        <div className="audiobook-meta">
          <span className="audiobook-badge">
            <Headphones size={12} /> {label}
          </span>
          {playing && (
            <span className="audio-eq" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
            </span>
          )}
        </div>

        <button
          type="button"
          className="audio-speed-btn"
          onClick={cycleSpeed}
          title={lang === 'fr' ? 'Vitesse de lecture' : 'Playback speed'}
        >
          {speed}×
        </button>
      </div>

      <div className="audiobook-controls">
        <button
          type="button"
          className="audio-skip-btn"
          onClick={() => skip(-15)}
          title="-15s"
          aria-label="Back 15 seconds"
        >
          <RotateCcw size={15} />
          <span>15</span>
        </button>

        <button
          type="button"
          className="audio-play-btn"
          onClick={() => void togglePlay()}
          aria-label={playing ? 'Pause' : 'Play'}
        >
          {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" style={{ marginLeft: 2 }} />}
        </button>

        <button
          type="button"
          className="audio-skip-btn"
          onClick={() => skip(15)}
          title="+15s"
          aria-label="Forward 15 seconds"
        >
          <RotateCw size={15} />
          <span>15</span>
        </button>

        <div className="audio-scrub-wrap">
          <input
            type="range"
            className="audio-scrub"
            min={0}
            max={duration > 0 ? duration : 100}
            step={0.5}
            value={Math.min(currentTime, duration > 0 ? duration : 100)}
            onChange={handleSeek}
            aria-label="Audio progress"
          />
          <div className="audio-times">
            <span>{formatTime(currentTime)}</span>
            <span>{duration > 0 ? formatTime(duration) : '--:--'}</span>
          </div>
        </div>
      </div>
    </div>
  );
};
