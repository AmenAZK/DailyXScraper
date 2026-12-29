import React from 'react';
import {
  Headphones,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  X,
} from 'lucide-react';
import { useAudio } from '../AudioContext';
import { Language, UI_COPY } from '../i18n';
import { formatAudioTime } from './AudioPlayer';

interface MiniAudioBarProps {
  lang: Language;
  hidden?: boolean;
  onOpenPlayingStory?: (storyId: string) => void;
}

/**
 * Persistent floating frosted-glass audiobook dock so readers can keep listening
 * seamlessly while scrolling categories, searching, or browsing the front page.
 */
export const MiniAudioBar: React.FC<MiniAudioBarProps> = ({
  lang,
  hidden = false,
  onOpenPlayingStory,
}) => {
  const t = UI_COPY[lang];
  const {
    track,
    playing,
    currentTime,
    duration,
    speed,
    activeChapterIndex,
    togglePlay,
    skip,
    cycleSpeed,
    closePlayer,
  } = useAudio();

  if (!track || hidden) return null;

  const pct = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;
  const activeChapter =
    activeChapterIndex >= 0 ? track.chapters?.[activeChapterIndex]?.title : undefined;

  return (
    <aside className={`mini-audio-bar ${playing ? 'is-playing' : ''}`} aria-label={t.nowListening}>
      <div className="mini-audio-progress" style={{ width: `${pct}%` }} />

      <div className="mini-audio-inner">
        <button
          type="button"
          className="mini-audio-info"
          onClick={() => {
            if (track.storyId && onOpenPlayingStory) {
              onOpenPlayingStory(track.storyId);
            }
          }}
          disabled={!track.storyId}
          title={track.storyId ? t.openPlayingStory : track.title}
        >
          <span className="mini-audio-icon">
            {playing ? (
              <span className="audio-eq" aria-hidden="true">
                <i />
                <i />
                <i />
                <i />
              </span>
            ) : (
              <Headphones size={15} />
            )}
          </span>
          <span className="mini-audio-text">
            <span className="mini-audio-title">{track.title}</span>
            <span className="mini-audio-sub">
              {activeChapter || track.subtitle || t.nowListening} • {formatAudioTime(currentTime)} /{' '}
              {duration > 0 ? formatAudioTime(duration) : '--:--'}
            </span>
          </span>
        </button>

        <div className="mini-audio-controls">
          <button
            type="button"
            className="mini-ctrl-btn hide-xs"
            onClick={() => skip(-15)}
            aria-label="-15s"
            title="-15s"
          >
            <RotateCcw size={14} />
          </button>

          <button
            type="button"
            className="mini-play-btn"
            onClick={togglePlay}
            aria-label={playing ? 'Pause' : 'Play'}
          >
            {playing ? (
              <Pause size={15} fill="currentColor" />
            ) : (
              <Play size={15} fill="currentColor" style={{ marginLeft: 1.5 }} />
            )}
          </button>

          <button
            type="button"
            className="mini-ctrl-btn hide-xs"
            onClick={() => skip(15)}
            aria-label="+15s"
            title="+15s"
          >
            <RotateCw size={14} />
          </button>

          <button
            type="button"
            className="mini-speed-chip"
            onClick={cycleSpeed}
            title={t.playbackSpeed}
          >
            {speed.toFixed(speed % 1 === 0 ? 1 : 2).replace(/0$/, '')}×
          </button>

          <button
            type="button"
            className="mini-ctrl-btn"
            onClick={closePlayer}
            aria-label="Close audio player"
            title="Close"
          >
            <X size={15} />
          </button>
        </div>
      </div>
    </aside>
  );
};
