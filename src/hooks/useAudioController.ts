import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AudioAnchor, SampleCallUtterance } from '@shared/types';

export interface ActiveClipRange {
  startMs: number;
  endMs: number;
  label?: string;
}

export interface UseAudioControllerOptions {
  audioUrl?: string | null;
  utterances: SampleCallUtterance[];
  onUtteranceReached: (u: SampleCallUtterance) => void;
}

export interface UseAudioControllerResult {
  isPlaying: boolean;
  currentMs: number;
  durationMs: number;
  playbackRate: number;
  activeClipRange: ActiveClipRange | null;
  playingAnchorId: string | null;
  hasAudioTrack: boolean;
  play: () => void;
  pause: () => void;
  togglePlay: () => void;
  seek: (ms: number) => void;
  setPlaybackRate: (rate: number) => void;
  resetPlayback: () => void;
  skipToNextUtterance: () => void;
  playClip: (anchor: AudioAnchor) => void;
  playBackToBack: (anchorA: AudioAnchor, anchorB: AudioAnchor) => void;
  setLiveAudioUrl: (blobUrl: string | null) => void;
}

function playTransitionChime(ctxRef: React.MutableRefObject<AudioContext | null>): Promise<void> {
  return new Promise((resolve) => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) {
        window.setTimeout(resolve, 180);
        return;
      }

      if (!ctxRef.current || ctxRef.current.state === 'closed') {
        ctxRef.current = new AudioCtx();
      }
      const ctx = ctxRef.current;
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }

      const now = ctx.currentTime;
      const durationSec = 0.18;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.exponentialRampToValueAtTime(1175, now + durationSec);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.14, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now);
      osc.stop(now + durationSec + 0.01);

      window.setTimeout(resolve, 210);
    } catch {
      window.setTimeout(resolve, 180);
    }
  });
}

function seekAudioAndWait(
  audio: HTMLAudioElement,
  targetSec: number,
  timeoutMs = 250,
): Promise<void> {
  return new Promise((resolve) => {
    const safeTarget = Math.max(0, targetSec);
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      audio.removeEventListener('seeked', onSeeked);
      window.clearTimeout(timer);
      resolve();
    };
    const onSeeked = () => finish();
    const timer = window.setTimeout(finish, timeoutMs);

    audio.addEventListener('seeked', onSeeked, { once: true });
    try {
      audio.currentTime = safeTarget;
      if (!audio.seeking && Math.abs(audio.currentTime - safeTarget) < 0.01) {
        finish();
      }
    } catch {
      finish();
    }
  });
}

export function useAudioController(opts: UseAudioControllerOptions): UseAudioControllerResult {
  const { audioUrl, utterances, onUtteranceReached } = opts;

  const [liveAudioUrl, setLiveAudioUrlState] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentMs, setCurrentMs] = useState(0);
  const [audioDurationMs, setAudioDurationMs] = useState<number>(0);
  const [playbackRate, setPlaybackRateState] = useState<number>(1);
  const [activeClipRange, setActiveClipRange] = useState<ActiveClipRange | null>(null);
  const [playingAnchorId, setPlayingAnchorId] = useState<string | null>(null);
  const [audioReady, setAudioReady] = useState(false);

  const effectiveAudioUrl = liveAudioUrl ?? audioUrl ?? null;

  const fallbackDurationMs = useMemo(() => {
    if (utterances.length === 0) return 0;
    const last = utterances[utterances.length - 1];
    return Math.max(last.endMs + 1000, 1000);
  }, [utterances]);

  const durationMs = audioDurationMs > 0 ? audioDurationMs : fallbackDurationMs;

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const loadedUrlRef = useRef<string | null>(null);
  const pendingLiveAudioUrlRef = useRef<string | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const backupIntervalRef = useRef<number | null>(null);
  const lastFrameTimeRef = useRef<number | null>(null);

  const isPlayingRef = useRef(false);
  const userPausedRef = useRef(true);
  const needsRecoveryRef = useRef(false);
  const stalledRecoveryTimerRef = useRef<number | null>(null);
  const currentMsRef = useRef(0);
  const durationMsRef = useRef(durationMs);
  const playbackRateRef = useRef(1);
  const audioReadyRef = useRef(false);
  const utterancesRef = useRef(utterances);
  const onUtteranceReachedRef = useRef(onUtteranceReached);
  const triggeredIdsRef = useRef<Set<string>>(new Set());

  // Clip mode state
  const clipTokenRef = useRef(0);
  const clipEndMsRef = useRef<number | null>(null);
  const clipResolveRef = useRef<(() => void) | null>(null);
  const inClipModeRef = useRef(false);

  useEffect(() => {
    durationMsRef.current = durationMs;
  }, [durationMs]);

  useEffect(() => {
    utterancesRef.current = utterances;
  }, [utterances]);

  useEffect(() => {
    onUtteranceReachedRef.current = onUtteranceReached;
  }, [onUtteranceReached]);

  const stopRaf = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (backupIntervalRef.current !== null) {
      window.clearInterval(backupIntervalRef.current);
      backupIntervalRef.current = null;
    }
    lastFrameTimeRef.current = null;
  }, []);

  const clearRecoveryTimer = useCallback(() => {
    if (stalledRecoveryTimerRef.current !== null) {
      window.clearTimeout(stalledRecoveryTimerRef.current);
      stalledRecoveryTimerRef.current = null;
    }
  }, []);

  const flushPendingLiveAudioUrl = useCallback(() => {
    if (pendingLiveAudioUrlRef.current !== null) {
      const next = pendingLiveAudioUrlRef.current;
      pendingLiveAudioUrlRef.current = null;
      setLiveAudioUrlState(next);
    }
  }, []);

  const clearClipState = useCallback(() => {
    inClipModeRef.current = false;
    clipEndMsRef.current = null;
    const resolver = clipResolveRef.current;
    clipResolveRef.current = null;
    setActiveClipRange(null);
    setPlayingAnchorId(null);
    flushPendingLiveAudioUrl();
    if (resolver) resolver();
  }, [flushPendingLiveAudioUrl]);

  const checkUtterances = useCallback((ms: number) => {
    if (inClipModeRef.current) return;
    for (const u of utterancesRef.current) {
      const triggerMs = Math.max(u.startMs + 800, u.endMs - 400);
      if (ms >= triggerMs && !triggeredIdsRef.current.has(u.id)) {
        triggeredIdsRef.current.add(u.id);
        onUtteranceReachedRef.current(u);
      }
    }
  }, []);

  const pauseInternal = useCallback(
    (preserveClip = false) => {
      userPausedRef.current = true;
      needsRecoveryRef.current = false;
      clearRecoveryTimer();
      stopRaf();
      const audio = audioRef.current;
      if (audio && !audio.paused) {
        audio.pause();
      }
      isPlayingRef.current = false;
      setIsPlaying(false);
      if (!preserveClip) {
        clipTokenRef.current += 1;
        clearClipState();
      }
    },
    [clearClipState, clearRecoveryTimer, stopRaf],
  );

  const advancePlayback = useCallback(
    (now: number): boolean => {
      if (!isPlayingRef.current) return false;

      const audio = audioRef.current;
      const usingHtmlAudio = Boolean(audio && audioReadyRef.current && !audio.error);

      let nextMs: number;
      if (usingHtmlAudio && audio) {
        nextMs = audio.currentTime * 1000;
      } else {
        const dt =
          lastFrameTimeRef.current !== null ? Math.max(0, now - lastFrameTimeRef.current) : 16;
        nextMs = currentMsRef.current + dt * playbackRateRef.current;
      }
      lastFrameTimeRef.current =
        lastFrameTimeRef.current !== null ? Math.max(lastFrameTimeRef.current, now) : now;

      // Check clip end boundary
      if (inClipModeRef.current && clipEndMsRef.current !== null) {
        if (nextMs >= clipEndMsRef.current) {
          const endMs = clipEndMsRef.current;
          currentMsRef.current = endMs;
          setCurrentMs(endMs);
          userPausedRef.current = true;
          needsRecoveryRef.current = false;
          clearRecoveryTimer();
          if (audio && !audio.paused) {
            audio.pause();
          }
          stopRaf();
          isPlayingRef.current = false;
          setIsPlaying(false);
          const resolver = clipResolveRef.current;
          clipResolveRef.current = null;
          clipEndMsRef.current = null;
          if (resolver) {
            resolver();
          } else {
            inClipModeRef.current = false;
            setActiveClipRange(null);
            setPlayingAnchorId(null);
            flushPendingLiveAudioUrl();
          }
          return false;
        }
      } else {
        // Normal playback: check utterance triggers & end of track
        checkUtterances(nextMs);

        const maxMs = durationMsRef.current;
        if (maxMs > 0 && nextMs >= maxMs) {
          currentMsRef.current = maxMs;
          setCurrentMs(maxMs);
          checkUtterances(maxMs);
          pauseInternal(false);
          return false;
        }
      }

      currentMsRef.current = nextMs;
      setCurrentMs(nextMs);
      return true;
    },
    [checkUtterances, clearRecoveryTimer, flushPendingLiveAudioUrl, pauseInternal, stopRaf],
  );

  const startLoop = useCallback(() => {
    stopRaf();
    lastFrameTimeRef.current = performance.now();

    const tick = (now: number) => {
      if (!advancePlayback(now)) return;
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    backupIntervalRef.current = window.setInterval(() => {
      if (!isPlayingRef.current) {
        stopRaf();
        return;
      }
      advancePlayback(performance.now());
    }, 250);
  }, [advancePlayback, stopRaf]);

  // Create persistent HTMLAudioElement and attach listeners once
  useEffect(() => {
    const audio = new Audio();
    audio.preload = 'auto';
    audio.playbackRate = playbackRateRef.current;
    audioRef.current = audio;

    const handleLoadedMetadata = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setAudioDurationMs(Math.round(audio.duration * 1000));
      }
      audioReadyRef.current = true;
      setAudioReady(true);
    };

    const handleDurationChange = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setAudioDurationMs(Math.round(audio.duration * 1000));
      }
    };

    const handleCanPlay = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setAudioDurationMs(Math.round(audio.duration * 1000));
      }
      audioReadyRef.current = true;
      setAudioReady(true);
      if (needsRecoveryRef.current && !userPausedRef.current && !audio.ended) {
        needsRecoveryRef.current = false;
        clearRecoveryTimer();
        void audio.play().catch(() => {});
      }
    };

    const handlePlayOrPlaying = () => {
      needsRecoveryRef.current = false;
      clearRecoveryTimer();
      isPlayingRef.current = true;
      setIsPlaying(true);
      if (rafRef.current === null && backupIntervalRef.current === null) {
        startLoop();
      }
    };

    const handleTimeUpdate = () => {
      if (!isPlayingRef.current) return;
      const ms = audio.currentTime * 1000;
      if (!Number.isFinite(ms)) return;

      if (inClipModeRef.current && clipEndMsRef.current !== null) {
        if (ms >= clipEndMsRef.current) {
          advancePlayback(performance.now());
          return;
        }
      } else {
        checkUtterances(ms);
        const maxMs = durationMsRef.current;
        if (maxMs > 0 && ms >= maxMs) {
          currentMsRef.current = maxMs;
          setCurrentMs(maxMs);
          checkUtterances(maxMs);
          pauseInternal(false);
          return;
        }
      }

      currentMsRef.current = ms;
      setCurrentMs(ms);
    };

    const handlePause = () => {
      if (!audio.ended) {
        stopRaf();
        isPlayingRef.current = false;
        setIsPlaying(false);
      }
    };

    const handleWaitingOrStalled = () => {
      if (userPausedRef.current || audio.ended) return;
      needsRecoveryRef.current = true;
      clearRecoveryTimer();
      stalledRecoveryTimerRef.current = window.setTimeout(() => {
        stalledRecoveryTimerRef.current = null;
        if (audioRef.current !== audio) return;
        if (userPausedRef.current || audio.ended) return;
        if (audio.paused || audio.readyState < 3 || needsRecoveryRef.current) {
          void audio.play().catch(() => {});
        }
      }, 1200);
    };

    const handleEnded = () => {
      needsRecoveryRef.current = false;
      clearRecoveryTimer();
      if (inClipModeRef.current) {
        userPausedRef.current = true;
        const resolver = clipResolveRef.current;
        clipResolveRef.current = null;
        clipEndMsRef.current = null;
        stopRaf();
        isPlayingRef.current = false;
        setIsPlaying(false);
        if (resolver) {
          resolver();
        } else {
          inClipModeRef.current = false;
          setActiveClipRange(null);
          setPlayingAnchorId(null);
          flushPendingLiveAudioUrl();
        }
        return;
      }
      const maxMs = durationMsRef.current;
      if (maxMs > 0) {
        currentMsRef.current = maxMs;
        setCurrentMs(maxMs);
        checkUtterances(maxMs);
      }
      pauseInternal(false);
    };

    const handleError = () => {
      if (!loadedUrlRef.current) return;
      audioReadyRef.current = false;
      setAudioReady(false);
    };

    audio.addEventListener('loadedmetadata', handleLoadedMetadata);
    audio.addEventListener('durationchange', handleDurationChange);
    audio.addEventListener('canplay', handleCanPlay);
    audio.addEventListener('play', handlePlayOrPlaying);
    audio.addEventListener('playing', handlePlayOrPlaying);
    audio.addEventListener('timeupdate', handleTimeUpdate);
    audio.addEventListener('pause', handlePause);
    audio.addEventListener('waiting', handleWaitingOrStalled);
    audio.addEventListener('stalled', handleWaitingOrStalled);
    audio.addEventListener('ended', handleEnded);
    audio.addEventListener('error', handleError);

    return () => {
      needsRecoveryRef.current = false;
      clearRecoveryTimer();
      stopRaf();
      audio.removeEventListener('loadedmetadata', handleLoadedMetadata);
      audio.removeEventListener('durationchange', handleDurationChange);
      audio.removeEventListener('canplay', handleCanPlay);
      audio.removeEventListener('play', handlePlayOrPlaying);
      audio.removeEventListener('playing', handlePlayOrPlaying);
      audio.removeEventListener('timeupdate', handleTimeUpdate);
      audio.removeEventListener('pause', handlePause);
      audio.removeEventListener('waiting', handleWaitingOrStalled);
      audio.removeEventListener('stalled', handleWaitingOrStalled);
      audio.removeEventListener('ended', handleEnded);
      audio.removeEventListener('error', handleError);
      audio.pause();
      audio.removeAttribute('src');
      loadedUrlRef.current = null;
      if (audioRef.current === audio) {
        audioRef.current = null;
      }
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        void audioCtxRef.current.close();
      }
    };
  }, [
    advancePlayback,
    checkUtterances,
    clearRecoveryTimer,
    flushPendingLiveAudioUrl,
    pauseInternal,
    startLoop,
    stopRaf,
  ]);

  // Update audio.src cleanly whenever effectiveAudioUrl changes (while not actively playing a clip)
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    if (!effectiveAudioUrl) {
      loadedUrlRef.current = null;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      audioReadyRef.current = false;
      setAudioReady(false);
      setAudioDurationMs(0);
      return;
    }

    if (loadedUrlRef.current === effectiveAudioUrl) return;
    loadedUrlRef.current = effectiveAudioUrl;
    audioReadyRef.current = false;
    setAudioReady(false);
    audio.src = effectiveAudioUrl;
    audio.playbackRate = playbackRateRef.current;
    audio.load();
  }, [effectiveAudioUrl]);

  const seek = useCallback((ms: number) => {
    const audio = audioRef.current;
    const maxMs = durationMsRef.current;
    const hasFiniteDuration =
      Number.isFinite(maxMs) &&
      maxMs > 0 &&
      (!audio || (Number.isFinite(audio.duration) && audio.duration > 0));
    const clamped = Math.max(0, hasFiniteDuration ? Math.min(ms, maxMs) : ms);
    currentMsRef.current = clamped;
    setCurrentMs(clamped);

    if (audio) {
      try {
        audio.currentTime = Math.max(0, clamped / 1000);
      } catch {
        // Ignore seek errors before metadata is ready
      }
    }
  }, []);

  const startPlayback = useCallback(
    (fromMs?: number) => {
      if (typeof fromMs === 'number') {
        seek(fromMs);
      }
      userPausedRef.current = false;
      needsRecoveryRef.current = false;
      clearRecoveryTimer();
      isPlayingRef.current = true;
      setIsPlaying(true);

      const audio = audioRef.current;
      if (audio && audioReadyRef.current) {
        audio.playbackRate = playbackRateRef.current;
        void audio.play().catch(() => {
          // Autoplay or decoding blocked; silent timer fallback continues via RAF
          audioReadyRef.current = false;
          setAudioReady(false);
        });
      }
      startLoop();
    },
    [clearRecoveryTimer, seek, startLoop],
  );

  const play = useCallback(() => {
    // Cancel any clip state if resuming regular playback
    clipTokenRef.current += 1;
    clearClipState();

    // If at the end, restart from 0
    if (durationMsRef.current > 0 && currentMsRef.current >= durationMsRef.current - 50) {
      triggeredIdsRef.current.clear();
      seek(0);
    }

    checkUtterances(currentMsRef.current);
    startPlayback();
  }, [checkUtterances, clearClipState, seek, startPlayback]);

  const pause = useCallback(() => {
    pauseInternal(false);
  }, [pauseInternal]);

  const togglePlay = useCallback(() => {
    if (isPlayingRef.current) {
      pause();
    } else {
      play();
    }
  }, [pause, play]);

  const setPlaybackRate = useCallback((rate: number) => {
    const clamped = Math.max(0.5, Math.min(3, rate));
    playbackRateRef.current = clamped;
    setPlaybackRateState(clamped);
    if (audioRef.current) {
      audioRef.current.playbackRate = clamped;
    }
  }, []);

  const resetPlayback = useCallback(() => {
    pauseInternal(false);
    triggeredIdsRef.current.clear();
    seek(0);
  }, [pauseInternal, seek]);

  const skipToNextUtterance = useCallback(() => {
    const list = utterancesRef.current;
    if (list.length === 0) return;

    const next =
      list.find((u) => !triggeredIdsRef.current.has(u.id)) ??
      list.find((u) => u.startMs > currentMsRef.current + 10);

    if (!next) return;

    const targetMs = next.startMs + 20;
    seek(targetMs);
    if (!triggeredIdsRef.current.has(next.id)) {
      triggeredIdsRef.current.add(next.id);
      onUtteranceReachedRef.current(next);
    }
  }, [seek]);

  const runSingleClip = useCallback(
    (anchor: AudioAnchor, token: number, label?: string): Promise<boolean> => {
      return new Promise((resolve) => {
        if (clipTokenRef.current !== token) {
          resolve(false);
          return;
        }

        const startMs = Math.max(0, anchor.startMs);
        const endMs = Math.max(startMs + 350, anchor.endMs);

        inClipModeRef.current = true;
        clipEndMsRef.current = endMs;
        setActiveClipRange({
          startMs,
          endMs,
          label: label ?? `${anchor.speakerName}: "${anchor.quote.slice(0, 48)}"`,
        });
        setPlayingAnchorId(anchor.utteranceId);

        clipResolveRef.current = () => {
          resolve(clipTokenRef.current === token);
        };

        void (async () => {
          const audio = audioRef.current;
          currentMsRef.current = startMs;
          setCurrentMs(startMs);
          if (audio && audioReadyRef.current) {
            await seekAudioAndWait(audio, startMs / 1000, 250);
            if (clipTokenRef.current !== token) {
              resolve(false);
              return;
            }
          }
          startPlayback();
        })();
      });
    },
    [startPlayback],
  );

  const playClip = useCallback(
    (anchor: AudioAnchor) => {
      pauseInternal(false);
      const token = clipTokenRef.current + 1;
      clipTokenRef.current = token;

      void runSingleClip(anchor, token).then((completed) => {
        if (completed && clipTokenRef.current === token) {
          inClipModeRef.current = false;
          setActiveClipRange(null);
          setPlayingAnchorId(null);
          flushPendingLiveAudioUrl();
        }
      });
    },
    [flushPendingLiveAudioUrl, pauseInternal, runSingleClip],
  );

  const playBackToBack = useCallback(
    (anchorA: AudioAnchor, anchorB: AudioAnchor) => {
      pauseInternal(false);
      const token = clipTokenRef.current + 1;
      clipTokenRef.current = token;

      void (async () => {
        const finishedA = await runSingleClip(
          anchorA,
          token,
          `Claim A · ${anchorA.speakerName}`,
        );
        if (!finishedA || clipTokenRef.current !== token) return;

        await playTransitionChime(audioCtxRef);
        if (clipTokenRef.current !== token) return;

        const audio = audioRef.current;
        if (audio && audioReadyRef.current) {
          await seekAudioAndWait(audio, anchorB.startMs / 1000, 250);
          if (clipTokenRef.current !== token) return;
        }

        const finishedB = await runSingleClip(
          anchorB,
          token,
          `Claim B · ${anchorB.speakerName}`,
        );
        if (finishedB && clipTokenRef.current === token) {
          inClipModeRef.current = false;
          setActiveClipRange(null);
          setPlayingAnchorId(null);
          flushPendingLiveAudioUrl();
        }
      })();
    },
    [flushPendingLiveAudioUrl, pauseInternal, runSingleClip],
  );

  const setLiveAudioUrl = useCallback((blobUrl: string | null) => {
    if (blobUrl !== null && inClipModeRef.current) {
      pendingLiveAudioUrlRef.current = blobUrl;
      return;
    }
    pendingLiveAudioUrlRef.current = null;
    setLiveAudioUrlState(blobUrl);
  }, []);

  return {
    isPlaying,
    currentMs,
    durationMs,
    playbackRate,
    activeClipRange,
    playingAnchorId,
    hasAudioTrack: Boolean(effectiveAudioUrl && audioReady),
    play,
    pause,
    togglePlay,
    seek,
    setPlaybackRate,
    resetPlayback,
    skipToNextUtterance,
    playClip,
    playBackToBack,
    setLiveAudioUrl,
  };
}
