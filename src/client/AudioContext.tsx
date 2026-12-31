import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AudioChapter } from '../shared/types';
import { Language } from './i18n';

export const PLAYBACK_SPEEDS = [0.8, 1, 1.15, 1.25, 1.5, 1.75, 2] as const;

export type SleepTimerMode = 'off' | '5m' | '15m' | '30m' | 'end_of_track';

export interface AudioTrack {
  id: string;
  src: string;
  title: string;
  subtitle?: string;
  lang: Language;
  storyId?: string;
  chapters?: AudioChapter[];
  estimatedDurationSec?: number;
}

interface AudioContextValue {
  track: AudioTrack | null;
  playing: boolean;
  buffering: boolean;
  currentTime: number;
  duration: number;
  speed: number;
  sleepTimerMode: SleepTimerMode;
  sleepRemainingSec: number | null;
  showRemainingTime: boolean;
  activeChapterIndex: number;
  failedSrcs: Record<string, boolean>;
  playTrack: (nextTrack: AudioTrack, startSec?: number) => void;
  togglePlayTrack: (nextTrack: AudioTrack) => void;
  togglePlay: () => void;
  pause: () => void;
  seek: (sec: number) => void;
  skip: (deltaSec: number) => void;
  jumpToChapter: (targetTrack: AudioTrack, startSec: number) => void;
  setSpeed: (nextSpeed: number) => void;
  cycleSpeed: () => void;
  setSleepTimer: (mode: SleepTimerMode) => void;
  toggleTimeDisplay: () => void;
  closePlayer: () => void;
  registerOnTrackEnded: (cb: (() => void) | null) => void;
}

const AudioContext = createContext<AudioContextValue | null>(null);

function loadSavedSpeed(): number {
  try {
    const raw = localStorage.getItem('daily-signal-audio-speed');
    const parsed = raw ? Number(raw) : 1;
    if (Number.isFinite(parsed) && parsed >= 0.5 && parsed <= 2.5) {
      return parsed;
    }
  } catch {
    // Ignore storage errors
  }
  return 1;
}

export const AudioProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const pendingSeekRef = useRef<number | null>(null);
  const autoPlayOnLoadRef = useRef<boolean>(false);
  const onEndedRef = useRef<(() => void) | null>(null);

  const [track, setTrack] = useState<AudioTrack | null>(null);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeedState] = useState<number>(() => loadSavedSpeed());
  const [sleepTimerMode, setSleepTimerMode] = useState<SleepTimerMode>('off');
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);
  const [showRemainingTime, setShowRemainingTime] = useState(false);
  const [failedSrcs, setFailedSrcs] = useState<Record<string, boolean>>({});

  const setSpeed = useCallback((nextSpeed: number) => {
    const clamped = Math.round(Math.min(2.25, Math.max(0.6, nextSpeed)) * 100) / 100;
    setSpeedState(clamped);
    try {
      localStorage.setItem('daily-signal-audio-speed', String(clamped));
    } catch {
      // Ignore
    }
    if (audioRef.current) {
      audioRef.current.playbackRate = clamped;
    }
  }, []);

  const cycleSpeed = useCallback(() => {
    const idx = PLAYBACK_SPEEDS.findIndex((s) => Math.abs(s - speed) < 0.03);
    const next = PLAYBACK_SPEEDS[(idx + 1) % PLAYBACK_SPEEDS.length] ?? 1;
    setSpeed(next);
  }, [speed, setSpeed]);

  const setSleepTimer = useCallback((mode: SleepTimerMode) => {
    setSleepTimerMode(mode);
    if (audioRef.current) audioRef.current.volume = 1;
    if (mode === '5m') setSleepRemainingSec(5 * 60);
    else if (mode === '15m') setSleepRemainingSec(15 * 60);
    else if (mode === '30m') setSleepRemainingSec(30 * 60);
    else setSleepRemainingSec(null);
  }, []);

  const pause = useCallback(() => {
    audioRef.current?.pause();
    setPlaying(false);
  }, []);

  const seek = useCallback(
    (sec: number) => {
      const el = audioRef.current;
      const max = el && Number.isFinite(el.duration) && el.duration > 0 ? el.duration : duration;
      const clamped = Math.max(0, max > 0 ? Math.min(max, sec) : sec);
      if (el) {
        el.currentTime = clamped;
      }
      setCurrentTime(clamped);
    },
    [duration],
  );

  const skip = useCallback(
    (deltaSec: number) => {
      const el = audioRef.current;
      const base = el ? el.currentTime : currentTime;
      seek(base + deltaSec);
    },
    [currentTime, seek],
  );

  const playTrack = useCallback(
    (nextTrack: AudioTrack, startSec?: number) => {
      const el = audioRef.current;
      const isSameSrc = track?.src === nextTrack.src;

      setTrack(nextTrack);

      if (isSameSrc && el) {
        el.volume = 1;
        el.playbackRate = speed;
        if (typeof startSec === 'number') {
          el.currentTime = Math.max(0, startSec);
          setCurrentTime(Math.max(0, startSec));
        }
        setBuffering(true);
        void el
          .play()
          .then(() => {
            setPlaying(true);
            setBuffering(false);
          })
          .catch(() => {
            setBuffering(false);
          });
        return;
      }

      pendingSeekRef.current = typeof startSec === 'number' ? Math.max(0, startSec) : 0;
      autoPlayOnLoadRef.current = true;
      setCurrentTime(typeof startSec === 'number' ? Math.max(0, startSec) : 0);
      setDuration(nextTrack.estimatedDurationSec || 0);
      setBuffering(true);
    },
    [track?.src, speed],
  );

  const togglePlayTrack = useCallback(
    (nextTrack: AudioTrack) => {
      if (track?.src === nextTrack.src && playing) {
        pause();
      } else {
        playTrack(nextTrack);
      }
    },
    [track?.src, playing, pause, playTrack],
  );

  const togglePlay = useCallback(() => {
    const el = audioRef.current;
    if (!el || !track) return;
    if (playing) {
      el.pause();
    } else {
      el.volume = 1;
      el.playbackRate = speed;
      void el.play().catch(() => {});
    }
  }, [playing, track, speed]);

  const jumpToChapter = useCallback(
    (targetTrack: AudioTrack, startSec: number) => {
      playTrack(targetTrack, startSec);
    },
    [playTrack],
  );

  const closePlayer = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current.volume = 1;
    }
    setPlaying(false);
    setBuffering(false);
    setCurrentTime(0);
    setDuration(0);
    setSleepTimerMode('off');
    setSleepRemainingSec(null);
    setTrack(null);
  }, []);

  const toggleTimeDisplay = useCallback(() => {
    setShowRemainingTime((v) => !v);
  }, []);

  const registerOnTrackEnded = useCallback((cb: (() => void) | null) => {
    onEndedRef.current = cb;
  }, []);

  const speedRef = useRef<number>(speed);
  speedRef.current = speed;

  // Trigger audio playback when track.src changes
  useEffect(() => {
    const el = audioRef.current;
    if (!el || !track?.src) return;
    el.playbackRate = speedRef.current;
    el.volume = 1;

    let applySeek: (() => void) | null = null;
    if (autoPlayOnLoadRef.current) {
      autoPlayOnLoadRef.current = false;
      el.load();
      if (pendingSeekRef.current && pendingSeekRef.current > 0) {
        const target = pendingSeekRef.current;
        applySeek = () => {
          el.currentTime = target;
          setCurrentTime(target);
          if (applySeek) el.removeEventListener('loadedmetadata', applySeek);
        };
        el.addEventListener('loadedmetadata', applySeek);
      }
      pendingSeekRef.current = null;
      void el
        .play()
        .then(() => {
          setPlaying(true);
          setBuffering(false);
        })
        .catch(() => {
          setBuffering(false);
        });
    }

    return () => {
      if (applySeek) {
        el.removeEventListener('loadedmetadata', applySeek);
      }
    };
  }, [track?.src]);

  // Keep playbackRate synced at all times
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = speed;
    }
  }, [speed]);

  // Sleep timer countdown with gentle 3-second studio fade-out
  const sleepTimerActive = sleepRemainingSec !== null;
  useEffect(() => {
    if (!playing || !sleepTimerActive) return;
    const timer = window.setInterval(() => {
      setSleepRemainingSec((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          if (audioRef.current) {
            audioRef.current.pause();
            audioRef.current.volume = 1;
          }
          setPlaying(false);
          setSleepTimerMode('off');
          return null;
        }
        if (prev <= 4 && audioRef.current) {
          audioRef.current.volume = Math.max(0.15, (prev - 1) / 4);
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [playing, sleepTimerActive]);

  // Active chapter calculation
  const activeChapterIndex = useMemo(() => {
    const chapters = track?.chapters;
    if (!chapters || chapters.length === 0) return -1;
    let active = 0;
    for (let i = 0; i < chapters.length; i++) {
      if (currentTime + 0.4 >= chapters[i].startSec) {
        active = i;
      }
    }
    return active;
  }, [track?.chapters, currentTime]);

  // Native Lock-Screen Media Session API integration (iOS / Android / CarPlay / Desktop)
  useEffect(() => {
    if (!track || typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      const activeChapterTitle =
        activeChapterIndex >= 0 && track.chapters?.[activeChapterIndex]
          ? ` · ${track.chapters[activeChapterIndex].title}`
          : '';
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: 'The Daily Signal — Studio Audiobook',
        album: `${track.subtitle || (track.lang === 'fr' ? 'Édition Audio FR' : 'Daily Audio Edition')}${activeChapterTitle}`,
      });
      navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
      navigator.mediaSession.setActionHandler('play', () => togglePlay());
      navigator.mediaSession.setActionHandler('pause', () => pause());
      navigator.mediaSession.setActionHandler('seekbackward', () => skip(-15));
      navigator.mediaSession.setActionHandler('seekforward', () => skip(15));
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (typeof details.seekTime === 'number') seek(details.seekTime);
      });
    } catch {
      // Ignore partial MediaSession support
    }
  }, [track, playing, activeChapterIndex, togglePlay, pause, skip, seek]);

  const value = useMemo<AudioContextValue>(
    () => ({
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
      togglePlay,
      pause,
      seek,
      skip,
      jumpToChapter,
      setSpeed,
      cycleSpeed,
      setSleepTimer,
      toggleTimeDisplay,
      closePlayer,
      registerOnTrackEnded,
    }),
    [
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
      togglePlay,
      pause,
      seek,
      skip,
      jumpToChapter,
      setSpeed,
      cycleSpeed,
      setSleepTimer,
      toggleTimeDisplay,
      closePlayer,
      registerOnTrackEnded,
    ],
  );

  return (
    <AudioContext.Provider value={value}>
      <audio
        ref={audioRef}
        src={track?.src || undefined}
        preload="metadata"
        onPlay={() => {
          setPlaying(true);
          setBuffering(false);
        }}
        onPause={() => setPlaying(false)}
        onWaiting={() => setBuffering(true)}
        onCanPlay={() => setBuffering(false)}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
            setDuration(e.currentTarget.duration);
          }
          e.currentTarget.playbackRate = speed;
        }}
        onEnded={() => {
          setPlaying(false);
          if (sleepTimerMode === 'end_of_track') {
            setSleepTimerMode('off');
            setSleepRemainingSec(null);
            return;
          }
          onEndedRef.current?.();
        }}
        onError={() => {
          if (track?.src) {
            setFailedSrcs((prev) => ({ ...prev, [track.src]: true }));
          }
          setPlaying(false);
          setBuffering(false);
        }}
      />
      {children}
    </AudioContext.Provider>
  );
};

export function useAudio(): AudioContextValue {
  const ctx = useContext(AudioContext);
  if (!ctx) {
    throw new Error('useAudio must be used within an AudioProvider');
  }
  return ctx;
}
