import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type {
  ArtifactLane,
  AudioAnchor,
  ContradictionItem,
  SessionState,
  SpecItem,
} from '../../shared/types';

export type WorkspaceTab = 'requirements' | ArtifactLane;

export interface WorkspaceViewProps {
  session: SessionState;
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  onBackHome: () => void;
  onSwitchMode: (mode: 'sample' | 'roleplay') => void;
  onShowClient: () => void;
  onSendSteer: (text: string) => void | Promise<void>;
  // Audio / Sample playback controls
  isPlaying: boolean;
  currentTimeMs: number;
  durationMs: number;
  playbackRate?: number;
  onSetPlaybackRate?: (rate: number) => void;
  onTogglePlay: () => void;
  onSeekAudio: (ms: number) => void;
  onJumpToTimestamp: (startMs: number, endMs?: number) => void;
  onPlayBothMoments: (anchorA: AudioAnchor, anchorB: AudioAnchor) => void;
  // Roleplay voice controls
  roleplayUserSide: 'engineer' | 'client';
  onChangeRoleplaySide: (side: 'engineer' | 'client') => void;
  voiceStatus?: 'idle' | 'connecting' | 'live' | 'muted' | 'ended' | 'error';
  isAiSpeaking?: boolean;
  onToggleMute?: () => void;
  onEndRoleplay?: () => void;
  onStartRoleplayVoice?: () => void;
  aiPersonaName?: string;
}

const LANE_LABELS: Record<ArtifactLane, string> = {
  html: 'Prototype',
  slides: 'Slides',
  arch: 'Architecture',
};

const LANE_ORDER: ArtifactLane[] = ['html', 'slides', 'arch'];

const HEADER_EQ_DELAYS = ['-0.1s', '-0.5s', '-0.3s', '-0.8s', '-0.2s', '-0.6s'];

const WAVEFORM_BARS: number[] = Array.from({ length: 40 }, (_, i) => {
  const h = 5 + Math.round(Math.abs(Math.sin(i * 1.3) * 11 + Math.cos(i * 0.5) * 5));
  return Math.min(h, 20);
});

function formatMs(ms: number): string {
  const safe = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function isLaneBusy(status?: string): boolean {
  return status === 'queued' || status === 'building_fast' || status === 'polishing_bg';
}

function isLaneActivelyBuilding(status?: string): boolean {
  return status === 'building_fast' || status === 'polishing_bg';
}

interface DoubleBufferedIframeProps {
  laneKey: string;
  html: string;
  title: string;
}

const DoubleBufferedIframe: React.FC<DoubleBufferedIframeProps> = ({
  laneKey,
  html,
  title,
}) => {
  const [slots, setSlots] = useState<[string, string]>(() => [html, '']);
  const [activeSlot, setActiveSlot] = useState<0 | 1>(0);
  const slotsRef = useRef<[string, string]>([html, '']);
  const activeSlotRef = useRef<0 | 1>(0);
  const pendingRef = useRef<{ slot: 0 | 1; html: string } | null>(null);
  const displayedHtmlRef = useRef<string>(html);
  const prevLaneRef = useRef<string>(laneKey);
  const timerRef = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    // Switching tabs: reset immediately without cross-tab flash
    if (prevLaneRef.current !== laneKey) {
      clearTimer();
      prevLaneRef.current = laneKey;
      displayedHtmlRef.current = html;
      pendingRef.current = null;
      activeSlotRef.current = 0;
      const resetSlots: [string, string] = [html, ''];
      slotsRef.current = resetSlots;
      setSlots(resetSlots);
      setActiveSlot(0);
      return;
    }

    // Never blank out the currently visible iframe
    if (!html) return;

    const currentActive = activeSlotRef.current;

    // If active slot currently holds empty string, write directly into it immediately
    if (!slotsRef.current[currentActive]) {
      clearTimer();
      displayedHtmlRef.current = html;
      pendingRef.current = null;
      const nextSlots: [string, string] =
        currentActive === 0 ? [html, slotsRef.current[1]] : [slotsRef.current[0], html];
      slotsRef.current = nextSlots;
      setSlots(nextSlots);
      return;
    }

    if (html === displayedHtmlRef.current) return;

    // Load into hidden staging slot without touching the currently visible slot
    const stagingSlot: 0 | 1 = currentActive === 0 ? 1 : 0;
    pendingRef.current = { slot: stagingSlot, html };
    const nextSlots: [string, string] =
      stagingSlot === 0 ? [html, slotsRef.current[1]] : [slotsRef.current[0], html];
    slotsRef.current = nextSlots;
    setSlots(nextSlots);

    // 450ms safety fallback timer so fast swaps or stalled external scripts always flip cleanly
    clearTimer();
    timerRef.current = window.setTimeout(() => {
      const pending = pendingRef.current;
      if (pending && pending.slot === stagingSlot && slotsRef.current[stagingSlot]) {
        displayedHtmlRef.current = pending.html;
        pendingRef.current = null;
        activeSlotRef.current = stagingSlot;
        setActiveSlot(stagingSlot);
      }
    }, 450);

    return clearTimer;
  }, [html, laneKey, clearTimer]);

  const handleSlotLoad = useCallback(
    (slotIdx: 0 | 1) => {
      const pending = pendingRef.current;
      if (pending && pending.slot === slotIdx && slotsRef.current[slotIdx]) {
        clearTimer();
        displayedHtmlRef.current = pending.html;
        pendingRef.current = null;
        activeSlotRef.current = slotIdx;
        setActiveSlot(slotIdx);
      }
    },
    [clearTimer]
  );

  return (
    <div className="relative flex-1 w-full h-full min-h-0 bg-white overflow-hidden">
      {([0, 1] as const).map((idx) => {
        const doc = slots[idx];
        const isActive = activeSlot === idx;
        if (!doc) return null;
        return (
          <iframe
            key={`${laneKey}-slot-${idx}`}
            title={`${title} preview`}
            sandbox="allow-scripts allow-modals"
            srcDoc={doc}
            onLoad={() => handleSlotLoad(idx)}
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              border: 0,
              opacity: isActive ? 1 : 0,
              zIndex: isActive ? 2 : 1,
              pointerEvents: isActive ? 'auto' : 'none',
              transition: 'opacity 220ms ease',
              background: '#ffffff',
            }}
          />
        );
      })}
    </div>
  );
};

export const WorkspaceView: React.FC<WorkspaceViewProps> = ({
  session,
  activeTab,
  onSelectTab,
  onBackHome,
  onSwitchMode,
  onShowClient,
  onSendSteer,
  isPlaying,
  currentTimeMs,
  durationMs,
  playbackRate = 1,
  onSetPlaybackRate,
  onTogglePlay,
  onSeekAudio,
  onJumpToTimestamp,
  onPlayBothMoments,
  roleplayUserSide,
  onChangeRoleplaySide,
  voiceStatus = 'idle',
  isAiSpeaking = false,
  onToggleMute,
  onEndRoleplay,
  onStartRoleplayVoice,
  aiPersonaName,
}) => {
  const [steerInput, setSteerInput] = useState('');
  const [isSendingSteer, setIsSendingSteer] = useState(false);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const transcriptContainerRef = useRef<HTMLDivElement | null>(null);
  const userScrolledUpRef = useRef(false);

  const isRoleplay = session.mode === 'roleplay';
  const isLiveAudio = isRoleplay
    ? voiceStatus === 'live'
    : isPlaying;

  // Dedicated live ticking clock for Roleplay mode (independent of sample audio currentTimeMs)
  const [roleplayElapsedMs, setRoleplayElapsedMs] = useState(0);
  const roleplayStartedAtRef = useRef<number | null>(null);
  const prevVoiceStatusRef = useRef(voiceStatus);

  useEffect(() => {
    setRoleplayElapsedMs(0);
    roleplayStartedAtRef.current = null;
  }, [session.id]);

  useEffect(() => {
    const prevStatus = prevVoiceStatusRef.current;
    prevVoiceStatusRef.current = voiceStatus;

    if (!isRoleplay) return;

    const isActiveCall = voiceStatus === 'live' || voiceStatus === 'muted';
    if (!isActiveCall) return;

    if (
      voiceStatus === 'live' &&
      (prevStatus === 'idle' ||
        prevStatus === 'connecting' ||
        prevStatus === 'ended' ||
        prevStatus === 'error')
    ) {
      roleplayStartedAtRef.current = Date.now();
      setRoleplayElapsedMs(0);
    } else if (roleplayStartedAtRef.current === null) {
      roleplayStartedAtRef.current = Date.now();
    }

    const tick = () => {
      if (roleplayStartedAtRef.current !== null) {
        setRoleplayElapsedMs(Date.now() - roleplayStartedAtRef.current);
      }
    };

    const intervalId = window.setInterval(tick, 1000);
    return () => {
      window.clearInterval(intervalId);
    };
  }, [isRoleplay, voiceStatus, session.id]);

  // Auto-scroll transcript to bottom when new segments arrive
  useEffect(() => {
    if (!userScrolledUpRef.current) {
      transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [session.transcript.length]);

  const handleTranscriptScroll = () => {
    const el = transcriptContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    userScrolledUpRef.current = distanceFromBottom > 64;
  };

  // Dynamic output tabs: Requirements ALWAYS first, then enabled/populated lanes
  const visibleTabs = useMemo(() => {
    const dynamicLanes = LANE_ORDER.filter((lane) => {
      const enabled = session.enabledLanes?.includes(lane);
      const hasArtifacts = (session.artifacts?.[lane]?.length ?? 0) > 0;
      const busy = isLaneBusy(session.lanes?.[lane]?.status);
      return enabled || hasArtifacts || busy;
    });

    const hasOptimisticSpecs = session.specs.some((s) => s.status === 'optimistic');
    const unresolvedContradictions = session.contradictions.filter((c) => !c.resolved).length;

    const tabs: Array<{
      id: WorkspaceTab;
      label: string;
      busy: boolean;
      alertCount?: number;
    }> = [
      {
        id: 'requirements',
        label: 'Requirements',
        busy: hasOptimisticSpecs,
        alertCount: unresolvedContradictions,
      },
      ...dynamicLanes.map((lane) => ({
        id: lane as WorkspaceTab,
        label: LANE_LABELS[lane],
        busy: isLaneActivelyBuilding(session.lanes?.[lane]?.status),
      })),
    ];

    return tabs;
  }, [session.enabledLanes, session.artifacts, session.lanes, session.specs, session.contradictions]);

  // Global stage status pill
  const stageStatus = useMemo(() => {
    const laneStates = Object.values(session.lanes || {});
    if (laneStates.some((l) => isLaneActivelyBuilding(l.status))) {
      return { label: 'Building live', kind: 'building' as const };
    }
    if (isLiveAudio) {
      return { label: 'Listening', kind: 'listening' as const };
    }
    return { label: 'Ready', kind: 'ready' as const };
  }, [session.lanes, isLiveAudio]);

  // Map utteranceId -> conflict timestamp for transcript & requirement badges
  const conflictByUtterance = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of session.contradictions) {
      map.set(c.anchorA.utteranceId, formatMs(c.anchorB.startMs));
      map.set(c.anchorB.utteranceId, formatMs(c.anchorA.startMs));
    }
    return map;
  }, [session.contradictions]);

  // Group requirements by category
  const reqGroups = useMemo(() => {
    const groups: Array<{ name: string; items: SpecItem[] }> = [
      {
        name: 'Must have',
        items: session.specs.filter((s) => s.category === 'requirement'),
      },
      {
        name: 'Constraints',
        items: session.specs.filter((s) => s.category === 'constraint'),
      },
      {
        name: 'Open questions',
        items: session.specs.filter((s) => s.category === 'open_question'),
      },
    ];
    return groups.filter((g) => g.items.length > 0);
  }, [session.specs]);

  // Latest artifact for active lane
  const activeLane: ArtifactLane | null =
    activeTab === 'requirements' ? null : activeTab;

  const activeArtifact = useMemo(() => {
    if (!activeLane) return null;
    const list = session.artifacts?.[activeLane] ?? [];
    return list.length > 0 ? list[list.length - 1] : null;
  }, [activeLane, session.artifacts]);

  const activeLaneRuntime = activeLane ? session.lanes?.[activeLane] : undefined;
  const activeLaneUpdating = isLaneActivelyBuilding(activeLaneRuntime?.status);

  const handleSteerSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = steerInput.trim();
    if (!trimmed || isSendingSteer) return;
    setIsSendingSteer(true);
    try {
      await onSendSteer(trimmed);
      setSteerInput('');
    } finally {
      setIsSendingSteer(false);
    }
  };

  const progressRatio =
    durationMs > 0 ? Math.min(1, Math.max(0, currentTimeMs / durationMs)) : 0;

  const handleWaveformClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (durationMs <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    onSeekAudio(Math.round(ratio * durationMs));
  };

  const resolvedPersonaName =
    aiPersonaName ||
    (roleplayUserSide === 'engineer' ? 'Dana' : 'Alex');

  const companyLabel = session.companyName || session.title || 'Live Session';

  return (
    <div className="h-screen min-h-[680px] overflow-hidden bg-white text-[#09090B] text-[14px] flex flex-col">
      {/* Header (60px) */}
      <header className="flex items-center gap-4 h-[60px] px-6 border-b border-[#E4E4E7] bg-white shrink-0">
        <button
          type="button"
          onClick={onBackHome}
          className="border-0 bg-transparent p-0 font-semibold text-[15px] tracking-[-0.01em] text-[#09090B] hover:text-[#3F3F46] transition-colors"
        >
          Before You Hang Up
        </button>

        {/* Mode toggle */}
        <nav
          aria-label="Mode"
          className="flex p-1 rounded-[8px] bg-[#F4F4F5]"
        >
          {(
            [
              { id: 'sample', label: 'Sample call' },
              { id: 'roleplay', label: 'Roleplay' },
            ] as const
          ).map((m) => {
            const active = session.mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  if (!active) onSwitchMode(m.id);
                }}
                className={`relative px-3 py-1.5 border-0 rounded-[6px] font-medium text-[14px] transition-colors ${
                  active ? 'text-[#09090B]' : 'text-[#71717A] hover:text-[#09090B]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="workspace-mode-pill"
                    transition={{ type: 'spring', stiffness: 520, damping: 36 }}
                    className="absolute inset-0 rounded-[6px] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                  />
                )}
                <span className="relative z-10">{m.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="flex-1" />

        {/* Animated Equalizer Bars */}
        <div
          aria-hidden="true"
          className="hidden sm:flex items-center gap-[3px] h-[22px]"
        >
          {HEADER_EQ_DELAYS.map((delay, idx) => (
            <span
              key={idx}
              className={`w-[3px] h-[22px] rounded-[2px] bg-[#09090B] ${
                isLiveAudio ? 'eq' : 'eq-paused'
              }`}
              style={isLiveAudio ? { animationDelay: delay } : undefined}
            />
          ))}
        </div>

        {/* Company Name */}
        <span className="hidden md:inline text-[14px] text-[#71717A] truncate max-w-[200px]">
          {companyLabel}
        </span>

        {/* Mode-specific live status / playback chip */}
        {isRoleplay ? (
          <span className="inline-flex items-center gap-2 px-2.5 py-1 rounded-[6px] border border-[#E4E4E7] text-[13px] font-medium bg-white">
            <span
              className={`w-[7px] h-[7px] rounded-full ${
                voiceStatus === 'live'
                  ? 'bg-[#DC2626]'
                  : voiceStatus === 'connecting'
                    ? 'bg-[#F59E0B]'
                    : 'bg-[#A1A1AA]'
              }`}
            />
            {voiceStatus === 'live'
              ? 'Live'
              : voiceStatus === 'connecting'
                ? 'Connecting'
                : voiceStatus === 'muted'
                  ? 'Muted'
                  : 'Voice ready'}
            <span className="gm text-[#71717A]">{formatMs(roleplayElapsedMs)}</span>
          </span>
        ) : (
          <div className="inline-flex items-center gap-2">
            <div
              role="group"
              aria-label="Playback speed"
              className="inline-flex items-center p-[3px] rounded-[7px] bg-[#F4F4F5]"
            >
              {([1, 1.5, 2, 3] as const).map((rate) => {
                const active = playbackRate === rate;
                return (
                  <button
                    key={rate}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onSetPlaybackRate?.(rate)}
                    className={`gm px-2 py-[3px] rounded-[5px] text-[12px] font-medium transition-colors ${
                      active
                        ? 'bg-white text-[#09090B] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                        : 'text-[#71717A] hover:text-[#09090B]'
                    }`}
                  >
                    {rate}x
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Pause sample call' : 'Play sample call'}
              className="inline-flex items-center gap-2 h-[34px] px-3 rounded-[6px] border border-[#E4E4E7] bg-white hover:bg-[#F4F4F5] text-[13px] font-medium text-[#09090B] transition-colors"
            >
              {isPlaying ? (
                <svg width="11" height="11" viewBox="0 0 24 24" fill="#09090B" aria-hidden="true">
                  <path d="M6 4h4v16H6zM14 4h4v16h-4z" />
                </svg>
              ) : (
                <svg width="11" height="11" viewBox="0 0 24 24" fill="#09090B" aria-hidden="true">
                  <path d="M7 4l13 8-13 8z" />
                </svg>
              )}
              <span className="gm text-[12px] text-[#71717A]">
                {formatMs(currentTimeMs)}
              </span>
            </button>
          </div>
        )}

        {/* Show client CTA */}
        <motion.button
          type="button"
          whileTap={{ scale: 0.98 }}
          onClick={onShowClient}
          className="inline-flex items-center h-[36px] px-4 rounded-[6px] border-0 bg-[#18181B] hover:bg-[#27272A] text-[#FAFAFA] font-medium text-[14px] transition-colors"
        >
          Show client
        </motion.button>
      </header>

      {/* Main workspace split */}
      <main className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left rail: Transcript & Call Controls (320px–360px) */}
        <section
          aria-label="Call"
          className="w-[340px] min-w-[320px] max-w-[360px] bg-white border-r border-[#E4E4E7] flex flex-col min-h-0 h-full shrink-0"
        >
          {/* Roleplay controls block (matches #tpl-roleplay 1:1) */}
          {isRoleplay ? (
            <div className="px-5 py-4 flex flex-col gap-3 border-b border-[#E4E4E7] shrink-0">
              <div className="flex items-center justify-between">
                <span className="text-[14px] font-medium text-[#09090B]">You play</span>
                <div
                  role="group"
                  aria-label="Your role"
                  className="flex p-[3px] rounded-[8px] bg-[#F4F4F5]"
                >
                  {(
                    [
                      { id: 'engineer', label: 'Engineer' },
                      { id: 'client', label: 'Client' },
                    ] as const
                  ).map((side) => {
                    const active = roleplayUserSide === side.id;
                    return (
                      <button
                        key={side.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => onChangeRoleplaySide(side.id)}
                        className={`px-3 py-1 border-0 rounded-[6px] font-medium text-[13px] transition-colors ${
                          active
                            ? 'bg-white text-[#09090B] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                            : 'bg-transparent text-[#71717A] hover:text-[#09090B]'
                        }`}
                      >
                        {side.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* AI Participant */}
              <div className="flex items-center gap-3">
                <span
                  className="w-8 h-8 flex-none rounded-full bg-[#18181B] text-[#FAFAFA] text-[12px] font-semibold flex items-center justify-center"
                  style={{ boxShadow: '0 0 0 2px #fff, 0 0 0 4px #A1A1AA' }}
                >
                  AI
                </span>
                <div className="flex-1 font-medium text-[#09090B]">
                  {resolvedPersonaName}{' '}
                  <span className="text-[#71717A] font-normal">
                    · {roleplayUserSide === 'engineer' ? 'client' : 'engineer'}
                  </span>
                </div>
                {isAiSpeaking && (
                  <span
                    aria-label="AI speaking"
                    className="flex items-center gap-[2px] h-[18px]"
                  >
                    <span className="eq w-[3px] h-[14px] rounded-[2px] bg-[#09090B]" style={{ animationDelay: '-0.1s' }} />
                    <span className="eq w-[3px] h-[18px] rounded-[2px] bg-[#09090B]" style={{ animationDelay: '-0.4s' }} />
                    <span className="eq w-[3px] h-[12px] rounded-[2px] bg-[#09090B]" style={{ animationDelay: '-0.2s' }} />
                    <span className="eq w-[3px] h-[16px] rounded-[2px] bg-[#09090B]" style={{ animationDelay: '-0.6s' }} />
                  </span>
                )}
              </div>

              {/* User Participant */}
              <div className="flex items-center gap-3">
                <span className="w-8 h-8 flex-none rounded-full bg-[#F4F4F5] text-[#09090B] text-[12px] font-semibold flex items-center justify-center">
                  You
                </span>
                <div className="flex-1 font-medium text-[#09090B]">
                  You{' '}
                  <span className="text-[#71717A] font-normal">
                    · {roleplayUserSide}
                  </span>
                </div>
              </div>

              {/* Mic & Call controls */}
              <div className="flex items-center gap-2 pt-1">
                {voiceStatus === 'idle' || voiceStatus === 'ended' || voiceStatus === 'error' ? (
                  <button
                    type="button"
                    onClick={onStartRoleplayVoice}
                    className="flex-1 h-[36px] px-3 rounded-[6px] border-0 bg-[#18181B] hover:bg-[#27272A] text-[#FAFAFA] font-medium text-[13px] flex items-center justify-center gap-2 transition-colors"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                      <rect x="9" y="3" width="6" height="11" rx="3" />
                      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
                    </svg>
                    Connect mic
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={onToggleMute}
                      aria-label={voiceStatus === 'muted' ? 'Unmute microphone' : 'Mute microphone'}
                      className={`h-[36px] px-3 rounded-[6px] border-0 font-medium text-[13px] flex items-center gap-2 transition-colors ${
                        voiceStatus === 'muted'
                          ? 'bg-[#F4F4F5] text-[#09090B] hover:bg-[#E4E4E7]'
                          : 'bg-[#18181B] text-[#FAFAFA] hover:bg-[#27272A]'
                      }`}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                        <rect x="9" y="3" width="6" height="11" rx="3" />
                        <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
                      </svg>
                      {voiceStatus === 'muted' ? 'Muted' : 'Mic live'}
                    </button>
                    <button
                      type="button"
                      onClick={onEndRoleplay}
                      className="flex-1 h-[36px] px-3 rounded-[6px] border-0 bg-[#DC2626] hover:bg-[#B91C1C] text-white font-medium text-[13px] transition-colors"
                    >
                      End call
                    </button>
                  </>
                )}
              </div>
            </div>
          ) : (
            /* Sample mode compact audio scrub bar */
            <div className="px-5 pt-4 pb-3 border-b border-[#E4E4E7] flex flex-col gap-2.5 shrink-0">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[14px] text-[#09090B]">
                  Transcript
                </span>
                <span className="gm text-[12px] text-[#71717A]">
                  {formatMs(currentTimeMs)} / {formatMs(durationMs)}
                </span>
              </div>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={onTogglePlay}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                  className="w-8 h-8 flex-none rounded-full border border-[#E4E4E7] bg-white hover:bg-[#F4F4F5] flex items-center justify-center p-0 transition-colors"
                >
                  {isPlaying ? (
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="#09090B" aria-hidden="true">
                      <path d="M6 4h4v16H6zM14 4h4v16h-4z" />
                    </svg>
                  ) : (
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="#09090B" aria-hidden="true">
                      <path d="M7 4l13 8-13 8z" />
                    </svg>
                  )}
                </button>
                <div
                  role="slider"
                  tabIndex={0}
                  aria-label="Audio progress"
                  aria-valuemin={0}
                  aria-valuemax={durationMs}
                  aria-valuenow={currentTimeMs}
                  onClick={handleWaveformClick}
                  className="flex-1 flex items-center gap-[2px] h-[22px] cursor-pointer"
                >
                  {WAVEFORM_BARS.map((height, idx) => {
                    const barRatio = idx / WAVEFORM_BARS.length;
                    const active = barRatio <= progressRatio;
                    return (
                      <span
                        key={idx}
                        style={{
                          height: `${height}px`,
                          backgroundColor: active ? '#18181B' : '#D4D4D8',
                        }}
                        className="flex-1 rounded-[2px] transition-colors duration-100"
                      />
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {isRoleplay && (
            <div className="px-5 pt-3.5 pb-1 font-semibold text-[14px] text-[#09090B] shrink-0">
              Transcript
            </div>
          )}

          {/* Live Scrolling Transcript */}
          <div
            ref={transcriptContainerRef}
            onScroll={handleTranscriptScroll}
            className="flex-1 min-h-0 overflow-y-auto px-3 py-2"
          >
            {session.transcript.length === 0 ? (
              <div className="px-3 py-8 text-center text-[#71717A] text-[13px] leading-[1.55]">
                {isRoleplay
                  ? 'Start talking — every requirement and prototype screen will stream in live.'
                  : 'Press Play to start the call and watch the workspace build itself live.'}
              </div>
            ) : (
              <div className="flex flex-col gap-0.5 pb-4">
                <AnimatePresence initial={false}>
                  {session.transcript.map((seg, index) => {
                    const isLatest = index === session.transcript.length - 1;
                    const isSteer = seg.speaker === 'steer';
                    const isEngineerOrYou =
                      seg.speaker === 'engineer' || seg.speaker === 'steer';
                    const isCurrentAudioLine =
                      !isRoleplay &&
                      currentTimeMs >= seg.startMs &&
                      currentTimeMs <= Math.max(seg.endMs, seg.startMs + 2500);
                    const conflictTs = conflictByUtterance.get(seg.id);

                    let badgeText = seg.tag || '';
                    let badgeStyle =
                      'border-[#E4E4E7] bg-white text-[#3F3F46]';
                    if (conflictTs) {
                      badgeText = `Conflicts with ${conflictTs}`;
                      badgeStyle =
                        'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]';
                    } else if (isSteer) {
                      badgeText = 'Steer';
                      badgeStyle =
                        'border-[#E4E4E7] bg-[#F4F4F5] text-[#3F3F46]';
                    } else if (badgeText) {
                      badgeText =
                        badgeText.charAt(0).toUpperCase() + badgeText.slice(1);
                    }

                    const speakerDisplay = isSteer
                      ? 'You · typed'
                      : seg.speakerName ||
                        (seg.speaker === 'client' ? 'Client' : 'Engineer');

                    return (
                      <motion.button
                        key={seg.id}
                        type="button"
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.2 }}
                        onClick={() => onJumpToTimestamp(seg.startMs, seg.endMs)}
                        className={`w-full text-left border-0 flex gap-3 px-2 py-2.5 rounded-[8px] transition-colors ${
                          isSteer
                            ? 'bg-[#F4F4F5]/75 hover:bg-[#F4F4F5] border-l-2 border-l-[#09090B]'
                            : isLatest && isLiveAudio
                              ? 'bg-[#F4F4F5] hover:bg-[#F4F4F5]'
                              : isCurrentAudioLine
                                ? 'bg-[#F4F4F5]/70 hover:bg-[#F4F4F5]'
                                : 'bg-transparent hover:bg-[#FAFAFA]'
                        }`}
                      >
                        <span className="gm text-[12px] text-[#71717A] pt-[2px] min-w-[38px] flex flex-col gap-2 shrink-0">
                          {formatMs(seg.startMs)}
                          {isLatest && isLiveAudio && (
                            <span className="ping w-2 h-2 rounded-full bg-[#A3E635]" />
                          )}
                        </span>
                        <div className="flex-1 min-w-0 flex flex-col gap-1">
                          <span
                            className={`text-[13px] font-medium ${
                              isEngineerOrYou ? 'text-[#71717A]' : 'text-[#09090B]'
                            }`}
                          >
                            {speakerDisplay}
                          </span>
                          <span
                            className={`leading-[1.55] break-words ${
                              isEngineerOrYou ? 'text-[#52525B]' : 'text-[#09090B]'
                            }`}
                          >
                            {seg.text}
                            {isLatest && isLiveAudio && (
                              <span
                                aria-hidden="true"
                                className="caret inline-block w-[2px] h-[15px] ml-[3px] bg-[#09090B] align-[-2px]"
                              />
                            )}
                          </span>
                          {badgeText && (
                            <span
                              className={`self-start mt-0.5 text-[12px] font-medium px-2 py-[1px] rounded-[6px] border ${badgeStyle}`}
                            >
                              {badgeText}
                            </span>
                          )}
                        </div>
                      </motion.button>
                    );
                  })}
                </AnimatePresence>
                <div ref={transcriptEndRef} />
              </div>
            )}
          </div>
        </section>

        {/* Right .stage: Dark Dotted Canvas */}
        <section
          aria-label="Outputs"
          className="stage flex-1 min-w-0 min-h-0 h-full flex flex-col px-6 pt-4 pb-5 gap-3.5"
        >
          {/* Top bar: Dynamic output tablist + Status pill */}
          <div className="flex items-center gap-3 shrink-0">
            <div
              role="tablist"
              aria-label="Outputs"
              className="flex items-center p-1 rounded-[8px] bg-[#18181B] border border-[#27272A]"
            >
              {visibleTabs.map((tb) => {
                const selected = activeTab === tb.id;
                return (
                  <button
                    key={tb.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => onSelectTab(tb.id)}
                    className={`relative flex items-center gap-1.5 px-3.5 py-1.5 border-0 rounded-[6px] font-medium text-[14px] transition-colors ${
                      selected
                        ? 'text-[#09090B]'
                        : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
                    }`}
                  >
                    {selected && (
                      <motion.span
                        layoutId="workspace-stage-tab"
                        transition={{ type: 'spring', stiffness: 520, damping: 36 }}
                        className="absolute inset-0 rounded-[6px] bg-[#FAFAFA]"
                      />
                    )}
                    <span className="relative z-10">{tb.label}</span>
                    {tb.busy && (
                      <span
                        aria-label="updating"
                        className="relative z-10 w-[6px] h-[6px] rounded-full bg-[#F59E0B]"
                      />
                    )}
                    {tb.alertCount != null && tb.alertCount > 0 && !selected && (
                      <span
                        aria-label={`${tb.alertCount} flagged contradiction`}
                        className="relative z-10 inline-flex items-center justify-center min-w-[16px] h-[16px] px-1 rounded-full bg-[#DC2626] text-white text-[10px] font-semibold"
                      >
                        {tb.alertCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="flex-1" />

            {/* Top-right live status pill */}
            <span className="inline-flex items-center gap-2 px-3 py-[5px] rounded-full bg-[#18181B] border border-[#27272A] text-[#FAFAFA] text-[13px] font-medium">
              <span
                className={`w-[7px] h-[7px] rounded-full ${
                  stageStatus.kind === 'building'
                    ? 'bg-[#A3E635] ping'
                    : stageStatus.kind === 'listening'
                      ? 'bg-[#A3E635]'
                      : 'bg-[#71717A]'
                }`}
              />
              {stageStatus.label}
            </span>
          </div>

          {/* Floating White Rounded-14px Card */}
          <div
            className="flex-1 min-h-0 rounded-[14px] bg-white overflow-hidden flex flex-col relative"
            style={{
              boxShadow:
                '0 30px 80px rgba(0,0,0,0.55), 0 0 0 1px rgba(255,255,255,0.06)',
            }}
          >
            {activeTab === 'requirements' ? (
              <div className="flex-1 overflow-y-auto px-7 sm:px-8 py-7 flex flex-col gap-7">
                <div className="max-w-[780px] flex flex-col gap-7">
                  {/* Heading */}
                  <div className="flex flex-col gap-1">
                    <h2 className="m-0 text-[20px] font-semibold tracking-[-0.01em] text-[#09090B]">
                      Requirements
                    </h2>
                    <p className="m-0 text-[#71717A] text-[14px]">
                      {session.companyName
                        ? `${session.companyName} · ${session.title}`
                        : session.title}
                    </p>
                  </div>

                  {/* Contradictions (Flagged) — Glowing Cards */}
                  {session.contradictions.length > 0 && (
                    <div className="flex flex-col gap-3">
                      <h3 className="m-0 text-[14px] font-semibold text-[#09090B]">
                        Flagged contradictions
                      </h3>
                      <AnimatePresence initial={false}>
                        {session.contradictions.map((c: ContradictionItem) => (
                          <motion.div
                            key={c.id}
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: 0.25 }}
                            className={`p-4 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] flex flex-col gap-2.5 ${
                              !c.resolved ? 'glow' : ''
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[14px] font-semibold text-[#991B1B]">
                                {c.title}
                              </span>
                              <span className="text-[11px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-[6px] bg-white border border-[#FECACA] text-[#B91C1C]">
                                {c.resolved ? 'Resolved' : 'Conflict'}
                              </span>
                            </div>

                            <button
                              type="button"
                              onClick={() =>
                                onJumpToTimestamp(c.anchorA.startMs, c.anchorA.endMs)
                              }
                              className="w-full text-left px-3 py-2.5 rounded-[8px] bg-white border border-[#FECACA] hover:border-[#FCA5A5] leading-[1.45] flex items-start justify-between gap-3 transition-colors"
                            >
                              <span className="text-[#09090B]">
                                “{c.anchorA.quote}”
                              </span>
                              <span className="gm text-[12px] text-[#B91C1C] shrink-0 pt-0.5">
                                {formatMs(c.anchorA.startMs)}
                              </span>
                            </button>

                            <div className="flex items-center gap-2 text-[#B91C1C] text-[12px] font-semibold">
                              <span className="flex-1 h-[1px] bg-[#FECACA]" />
                              VS
                              <span className="flex-1 h-[1px] bg-[#FECACA]" />
                            </div>

                            <button
                              type="button"
                              onClick={() =>
                                onJumpToTimestamp(c.anchorB.startMs, c.anchorB.endMs)
                              }
                              className="w-full text-left px-3 py-2.5 rounded-[8px] bg-white border border-[#FECACA] hover:border-[#FCA5A5] leading-[1.45] flex items-start justify-between gap-3 transition-colors"
                            >
                              <span className="text-[#09090B]">
                                “{c.anchorB.quote}”
                              </span>
                              <span className="gm text-[12px] text-[#B91C1C] shrink-0 pt-0.5">
                                {formatMs(c.anchorB.startMs)}
                              </span>
                            </button>

                            <div className="text-[13px] leading-[1.45] text-[#7F1D1D]">
                              {c.chosenPath || c.explanation}
                            </div>

                            <button
                              type="button"
                              onClick={() => onPlayBothMoments(c.anchorA, c.anchorB)}
                              className="mt-1 inline-flex items-center justify-center gap-2 h-[36px] px-4 rounded-[6px] border-0 bg-[#DC2626] hover:bg-[#B91C1C] text-white font-medium text-[13px] transition-colors self-start"
                            >
                              <svg
                                width="10"
                                height="10"
                                viewBox="0 0 24 24"
                                fill="#fff"
                                aria-hidden="true"
                              >
                                <path d="M7 4l13 8-13 8z" />
                              </svg>
                              Play both moments
                            </button>
                          </motion.div>
                        ))}
                      </AnimatePresence>
                    </div>
                  )}

                  {/* Grouped Specs */}
                  {reqGroups.length === 0 ? (
                    <div className="flex flex-col gap-3 pt-2">
                      <p className="m-0 text-[#71717A] text-[14px]">
                        Listening to the call — requirements, constraints, and open
                        questions will appear here with audio timestamps.
                      </p>
                      <div className="flex flex-col gap-2.5 mt-2">
                        <div className="skel h-[52px] rounded-[8px]" />
                        <div className="skel h-[52px] rounded-[8px] w-11/12" />
                        <div className="skel h-[52px] rounded-[8px] w-4/5" />
                      </div>
                    </div>
                  ) : (
                    reqGroups.map((group) => (
                      <div key={group.name} className="flex flex-col gap-0.5">
                        <h3 className="m-0 mb-2 text-[14px] font-semibold text-[#09090B]">
                          {group.name}
                        </h3>
                        <AnimatePresence initial={false}>
                          {group.items.map((item) => {
                            const isOptimistic = item.status === 'optimistic';
                            const conflictTs = conflictByUtterance.get(
                              item.anchor.utteranceId
                            );
                            return (
                              <motion.div
                                key={item.id}
                                layout
                                initial={{ opacity: 0, y: 6 }}
                                animate={{ opacity: 1, y: 0 }}
                                transition={{ duration: 0.22 }}
                                className={`flex gap-4 items-start py-3 border-t border-[#F4F4F5] rounded-[6px] ${
                                  isOptimistic ? 'skel px-3 -mx-3' : ''
                                }`}
                              >
                                <div className="flex-1 min-w-0 flex flex-col gap-1">
                                  <span className="font-medium text-[#09090B]">
                                    {item.title}
                                  </span>
                                  {item.anchor?.quote && (
                                    <span className="text-[#71717A] leading-[1.5]">
                                      “{item.anchor.quote}”
                                    </span>
                                  )}
                                  {item.detail && item.detail !== item.title && (
                                    <span className="text-[13px] text-[#52525B] leading-[1.45]">
                                      {item.detail}
                                    </span>
                                  )}
                                </div>

                                <div className="flex items-center gap-2 shrink-0">
                                  {conflictTs && (
                                    <span className="text-[12px] font-medium px-2 py-[1px] rounded-[6px] border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]">
                                      Conflicts with {conflictTs}
                                    </span>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onJumpToTimestamp(
                                        item.anchor.startMs,
                                        item.anchor.endMs
                                      )
                                    }
                                    className="gm inline-flex items-center gap-1.5 px-2 py-1 rounded-[6px] border border-[#E4E4E7] bg-white hover:bg-[#F4F4F5] text-[12px] text-[#09090B] transition-colors"
                                  >
                                    <svg
                                      width="10"
                                      height="10"
                                      viewBox="0 0 24 24"
                                      fill="#09090B"
                                      aria-hidden="true"
                                    >
                                      <path d="M7 4l13 8-13 8z" />
                                    </svg>
                                    {formatMs(item.anchor.startMs)}
                                  </button>
                                </div>
                              </motion.div>
                            );
                          })}
                        </AnimatePresence>
                      </div>
                    ))
                  )}
                </div>
              </div>
            ) : (
              /* Prototype / Slides / Architecture: Zero-Flash Double-Buffered Iframe */
              <div className="flex-1 min-h-0 flex flex-col relative bg-white">
                {/* Non-blocking updating shimmer bar */}
                <AnimatePresence>
                  {activeLaneUpdating && (
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="pointer-events-none absolute top-0 inset-x-0 z-20 flex flex-col items-end"
                    >
                      <div className="w-full h-[3px] bg-[#F4F4F5] overflow-hidden">
                        <div className="bar w-full h-full bg-[#18181B]" />
                      </div>
                      <div className="m-2.5 px-2.5 py-1 rounded-full bg-[#09090B]/90 text-[#FAFAFA] text-[12px] font-medium flex items-center gap-1.5 shadow-sm">
                        <span className="w-[6px] h-[6px] rounded-full bg-[#A3E635] ping" />
                        {activeLaneRuntime?.status === 'polishing_bg'
                          ? 'Refining…'
                          : 'Updating…'}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                {activeArtifact?.html ? (
                  <DoubleBufferedIframe
                    key={activeTab}
                    laneKey={activeTab}
                    html={activeArtifact.html}
                    title={LANE_LABELS[activeTab as ArtifactLane]}
                  />
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center p-10 gap-4 text-center">
                    <div className="w-full max-w-[460px] flex flex-col gap-3">
                      <div className="skel h-[20px] w-1/3 rounded-[6px] mx-auto" />
                      <div className="skel h-[140px] w-full rounded-[10px]" />
                      <div className="grid grid-cols-3 gap-3">
                        <div className="skel h-[64px] rounded-[8px]" />
                        <div className="skel h-[64px] rounded-[8px]" />
                        <div className="skel h-[64px] rounded-[8px]" />
                      </div>
                    </div>
                    <span className="text-[13px] font-medium text-[#71717A]">
                      Building {LANE_LABELS[activeTab as ArtifactLane].toLowerCase()} live…
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Bottom Typed Steering Bar inside .stage */}
          <form
            onSubmit={handleSteerSubmit}
            className="flex items-center gap-2 shrink-0"
          >
            <label htmlFor="steer-build-input" className="sr-only">
              Steer the build
            </label>
            <input
              id="steer-build-input"
              type="text"
              value={steerInput}
              onChange={(e) => setSteerInput(e.target.value)}
              placeholder="Steer the build — e.g. make the SLA countdown red, add a Slack alert..."
              className="flex-1 min-w-0 h-[40px] px-3.5 rounded-[8px] border border-[#27272A] bg-[#18181B] text-[#FAFAFA] placeholder:text-[#71717A] text-[14px] outline-none focus:border-[#A3E635]/70 transition-colors"
            />
            <motion.button
              type="submit"
              whileTap={{ scale: 0.98 }}
              disabled={!steerInput.trim() || isSendingSteer}
              className="h-[40px] px-4 rounded-[8px] border-0 bg-[#A3E635] hover:bg-[#BEF264] text-[#09090B] font-semibold text-[14px] transition-colors disabled:opacity-45"
            >
              {isSendingSteer ? 'Sending…' : 'Send'}
            </motion.button>
          </form>
        </section>
      </main>
    </div>
  );
};

export default WorkspaceView;
