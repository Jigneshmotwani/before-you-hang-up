import React, { useEffect, useMemo, useRef } from 'react';
import {
  Pause,
  Play,
  Radio,
  SkipForward,
  Sparkles,
  Volume2,
} from 'lucide-react';
import type { AudioAnchor, SessionState, TranscriptSegment } from '../../shared/types';

export interface CallPanelProps {
  session: SessionState | null;
  isPlaying: boolean;
  currentMs: number;
  durationMs: number;
  playbackRate: number;
  activeClipRange: { startMs: number; endMs: number; label?: string } | null;
  playingAnchorId: string | null;
  onTogglePlay: () => void;
  onSeek: (ms: number) => void;
  onSetRate: (r: number) => void;
  onSkipNext: () => void;
  onPlayAnchor: (anchor: AudioAnchor) => void;
}

const SPEED_OPTIONS = [1, 1.25, 1.5] as const;

function formatTime(ms: number): string {
  const safeMs = Math.max(0, Number.isFinite(ms) ? ms : 0);
  const totalSeconds = Math.floor(safeMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export const CallPanel: React.FC<CallPanelProps> = ({
  session,
  isPlaying,
  currentMs,
  durationMs,
  playbackRate,
  activeClipRange,
  playingAnchorId,
  onTogglePlay,
  onSeek,
  onSetRate,
  onSkipNext,
  onPlayAnchor,
}) => {
  const transcript = session?.transcript ?? [];
  const effectiveDuration = Math.max(
    durationMs || 0,
    session?.durationMs || 0,
    transcript.length > 0 ? transcript[transcript.length - 1].endMs : 0,
    1
  );

  const progressPct = Math.min(100, Math.max(0, (currentMs / effectiveDuration) * 100));

  // Build clickable version beat markers from committed artifacts (prefer html, include unique major beats)
  const beatMarkers = useMemo(() => {
    const htmlVersions = session?.artifacts?.html ?? [];
    const seen = new Set<string>();
    const markers: Array<{
      id: string;
      label: string;
      startMs: number;
      summary: string;
      utteranceId: string;
      tier: 'fast' | 'polish';
    }> = [];

    for (const v of htmlVersions) {
      if (v.minorVersion !== 0 && seen.has(`v${v.version}`)) continue;
      seen.add(`v${v.version}`);
      markers.push({
        id: v.id,
        label: v.label,
        startMs: v.causeAnchor.startMs,
        summary: v.summary,
        utteranceId: v.causeAnchor.utteranceId,
        tier: v.tier,
      });
    }

    return markers.sort((a, b) => a.startMs - b.startMs);
  }, [session?.artifacts?.html]);

  // Map utteranceId -> version labels that it triggered
  const utteranceVersionMap = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const m of beatMarkers) {
      const existing = map.get(m.utteranceId) ?? [];
      existing.push(m.label);
      map.set(m.utteranceId, existing);
    }
    return map;
  }, [beatMarkers]);

  const listRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const userScrolledUpRef = useRef(false);

  const handleScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    userScrolledUpRef.current = distanceFromBottom > 80;
  };

  // Auto-scroll to latest transcript utterance when new lines arrive
  useEffect(() => {
    if (!listRef.current || userScrolledUpRef.current || playingAnchorId) return;
    listRef.current.scrollTo({
      top: listRef.current.scrollHeight,
      behavior: 'smooth',
    });
  }, [transcript.length, playingAnchorId]);

  // Scroll verified utterance into view when Click-to-Verify triggers
  useEffect(() => {
    if (!playingAnchorId) return;
    const target = itemRefs.current[playingAnchorId];
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [playingAnchorId]);

  const handleProgressBarClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    onSeek(Math.round(ratio * effectiveDuration));
  };

  const toAnchor = (seg: TranscriptSegment): AudioAnchor => ({
    utteranceId: seg.id,
    speaker: seg.speaker,
    speakerName: seg.speakerName,
    quote: seg.text,
    startMs: seg.startMs,
    endMs: seg.endMs,
  });

  const clipStartPct = activeClipRange
    ? Math.min(100, Math.max(0, (activeClipRange.startMs / effectiveDuration) * 100))
    : 0;
  const clipWidthPct = activeClipRange
    ? Math.min(
        100 - clipStartPct,
        Math.max(1.5, ((activeClipRange.endMs - activeClipRange.startMs) / effectiveDuration) * 100)
      )
    : 0;

  return (
    <section className="flex flex-col h-full min-h-0 bg-[#0B0E14] border-r border-white/10">
      {/* Compact Dark Audio Deck */}
      <div className="shrink-0 p-3.5 bg-[#0F131C] border-b border-white/10 space-y-3">
        {/* Top Row: Play/Pause, Timecode, Verifying Clip pill, Speed & Next Beat */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Pause call audio' : 'Play call audio'}
              className={`flex items-center justify-center w-9 h-9 rounded-full transition-all shrink-0 cursor-pointer ${
                isPlaying
                  ? 'bg-indigo-500 hover:bg-indigo-400 text-white shadow-[0_0_16px_rgba(99,102,241,0.45)]'
                  : 'bg-white/10 hover:bg-indigo-500/80 text-white border border-white/15'
              }`}
            >
              {isPlaying ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current ml-0.5" />
              )}
            </button>

            <div className="flex flex-col min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-xs font-semibold tabular-nums text-white">
                  {formatTime(currentMs)}
                </span>
                <span className="text-[11px] text-slate-600">/</span>
                <span className="font-mono text-xs tabular-nums text-slate-400">
                  {formatTime(durationMs || session?.durationMs || 0)}
                </span>
              </div>
              <span className="text-[11px] text-slate-400 truncate">
                {session?.title || 'Discovery Call Feed'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Speed Pills */}
            <div className="flex items-center p-0.5 rounded-lg bg-white/[0.04] border border-white/10">
              {SPEED_OPTIONS.map((rate) => {
                const active = Math.abs(playbackRate - rate) < 0.01;
                return (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => onSetRate(rate)}
                    className={`px-1.5 py-0.5 rounded-md font-mono text-[10px] font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-indigo-500/30 text-indigo-200 border border-indigo-400/30'
                        : 'text-slate-400 hover:text-slate-200 border border-transparent'
                    }`}
                  >
                    {rate}x
                  </button>
                );
              })}
            </div>

            {/* Next Beat button for fast demoing */}
            <button
              type="button"
              onClick={onSkipNext}
              title="Jump to next key beat"
              className="flex items-center gap-1 h-7 px-2 rounded-lg bg-white/[0.05] hover:bg-indigo-500/20 border border-white/10 hover:border-indigo-400/40 text-[11px] font-medium text-slate-200 hover:text-white transition-all cursor-pointer whitespace-nowrap"
            >
              <span>Next Beat</span>
              <SkipForward className="w-3 h-3 text-cyan-300" />
            </button>
          </div>
        </div>

        {/* Active Verifying Clip Pill */}
        {activeClipRange && (
          <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-emerald-500/12 border border-emerald-400/30 text-emerald-200">
            <div className="flex items-center gap-2 min-w-0">
              <span className="relative flex h-2 w-2 shrink-0">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400" />
              </span>
              <Volume2 className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
              <span className="text-[11px] font-medium truncate">
                Verifying Clip{activeClipRange.label ? `: ${activeClipRange.label}` : ''}
              </span>
            </div>
            <span className="font-mono text-[10px] text-emerald-300/90 tabular-nums shrink-0">
              {formatTime(activeClipRange.startMs)}–{formatTime(activeClipRange.endMs)}
            </span>
          </div>
        )}

        {/* Interactive Progress Bar with Version Beat Markers */}
        <div className="pt-1 pb-0.5">
          <div
            role="slider"
            tabIndex={0}
            aria-label="Audio timeline"
            aria-valuemin={0}
            aria-valuemax={effectiveDuration}
            aria-valuenow={Math.round(currentMs)}
            onClick={handleProgressBarClick}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight') onSeek(Math.min(effectiveDuration, currentMs + 5000));
              if (e.key === 'ArrowLeft') onSeek(Math.max(0, currentMs - 5000));
            }}
            className="group relative h-2.5 w-full rounded-full bg-white/10 cursor-pointer flex items-center"
          >
            {/* Played Track */}
            <div
              className="absolute left-0 top-0 bottom-0 rounded-full bg-gradient-to-r from-indigo-500 to-cyan-400 transition-[width] duration-100"
              style={{ width: `${progressPct}%` }}
            />

            {/* Active Clip Range Highlight */}
            {activeClipRange && (
              <div
                className="absolute top-0 bottom-0 rounded-full bg-emerald-400/80 ring-1 ring-emerald-300 shadow-[0_0_10px_rgba(52,211,153,0.7)]"
                style={{ left: `${clipStartPct}%`, width: `${clipWidthPct}%` }}
              />
            )}

            {/* Version Beat Markers */}
            {beatMarkers.map((marker) => {
              const leftPct = Math.min(98, Math.max(2, (marker.startMs / effectiveDuration) * 100));
              return (
                <button
                  key={marker.id}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSeek(marker.startMs);
                  }}
                  title={`${marker.label} @ ${formatTime(marker.startMs)} — ${marker.summary}`}
                  style={{ left: `${leftPct}%` }}
                  className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 z-10 flex items-center justify-center w-3.5 h-3.5 rounded-full bg-[#0F131C] border-2 border-emerald-400 hover:scale-125 hover:border-cyan-300 transition-transform shadow-[0_0_8px_rgba(52,211,153,0.6)] cursor-pointer"
                >
                  <span className="sr-only">Jump to {marker.label}</span>
                </button>
              );
            })}

            {/* Playhead Knob */}
            <div
              className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-3 h-3 rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.8)] opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none"
              style={{ left: `${progressPct}%` }}
            />
          </div>

          {/* Beat Legend Strip (when versions exist) */}
          {beatMarkers.length > 0 && (
            <div className="flex items-center gap-1.5 mt-2 flex-wrap">
              <span className="text-[10px] uppercase tracking-wider text-slate-500 font-medium">
                Beats:
              </span>
              {beatMarkers.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onSeek(m.startMs)}
                  title={m.summary}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-400/25 text-[10px] font-mono text-emerald-300 transition-colors cursor-pointer"
                >
                  <span>{m.label}</span>
                  <span className="text-emerald-400/60">{formatTime(m.startMs)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Transcript Header */}
      <div className="shrink-0 px-3.5 py-2 border-b border-white/[0.06] flex items-center justify-between bg-[#0B0E14]">
        <div className="flex items-center gap-2">
          <Radio
            className={`w-3.5 h-3.5 ${
              isPlaying ? 'text-cyan-400 animate-pulse' : 'text-slate-500'
            }`}
          />
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Live Transcript
          </span>
        </div>
        <span className="font-mono text-[11px] text-slate-500">
          {transcript.length} {transcript.length === 1 ? 'turn' : 'turns'}
        </span>
      </div>

      {/* Live Scrolling Transcript List */}
      <div
        ref={listRef}
        onScroll={handleScroll}
        className="flex-1 min-h-0 overflow-y-auto px-3 py-3 space-y-2.5"
      >
        {transcript.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-6 py-10">
            <div className="w-10 h-10 rounded-full bg-indigo-500/10 border border-indigo-400/20 flex items-center justify-center mb-3">
              <Play className="w-4 h-4 text-indigo-300 ml-0.5" />
            </div>
            <p className="text-xs font-medium text-slate-300 mb-1">
              Ready to listen to the discovery call
            </p>
            <p className="text-[11px] text-slate-500 max-w-[240px] leading-relaxed">
              Press Play or click Next Beat above. Every requirement and artifact will stay
              grounded to exact audio timestamps.
            </p>
          </div>
        ) : (
          transcript.map((seg) => {
            const isClient = seg.speaker === 'client';
            const isVerified = playingAnchorId === seg.id;
            const isCurrentPlayback =
              isPlaying &&
              !playingAnchorId &&
              currentMs >= seg.startMs &&
              currentMs < seg.endMs;
            const isHighlighted = isVerified || isCurrentPlayback;
            const triggeredVersions = utteranceVersionMap.get(seg.id);

            return (
              <div
                key={seg.id}
                ref={(el) => {
                  itemRefs.current[seg.id] = el;
                }}
                className={`group relative rounded-xl p-3 border transition-all duration-200 ${
                  isVerified
                    ? 'bg-emerald-500/12 border-emerald-400/60 shadow-[0_0_20px_rgba(16,185,129,0.22)] ring-1 ring-emerald-400/30'
                    : isCurrentPlayback
                      ? 'bg-indigo-500/14 border-cyan-400/50 shadow-[0_0_18px_rgba(34,211,238,0.18)]'
                      : isClient
                        ? 'bg-indigo-950/25 border-indigo-400/20 hover:border-indigo-400/35'
                        : 'bg-slate-900/50 border-white/[0.07] hover:border-white/15'
                }`}
              >
                {/* Header Row: Speaker Badge, Timestamp, Verify Play Button */}
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide shrink-0 ${
                        isClient
                          ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-400/25'
                          : 'bg-slate-700/60 text-slate-300 border border-white/10'
                      }`}
                    >
                      {isClient ? 'Client' : 'FDE'}
                    </span>
                    <span className="text-xs font-medium text-slate-200 truncate">
                      {seg.speakerName}
                    </span>
                    {triggeredVersions && triggeredVersions.length > 0 && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/30 text-[10px] font-mono text-emerald-300 shrink-0">
                        <Sparkles className="w-2.5 h-2.5" />
                        {triggeredVersions.join(', ')}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onSeek(seg.startMs)}
                      title={`Jump audio to ${formatTime(seg.startMs)}`}
                      className="font-mono text-[11px] tabular-nums text-slate-400 hover:text-cyan-300 px-1.5 py-0.5 rounded hover:bg-white/[0.06] transition-colors cursor-pointer"
                    >
                      {formatTime(seg.startMs)}
                    </button>
                    <button
                      type="button"
                      onClick={() => onPlayAnchor(toAnchor(seg))}
                      title="Play & verify this clip"
                      className={`p-1 rounded-md transition-all cursor-pointer ${
                        isVerified
                          ? 'bg-emerald-500/25 text-emerald-300'
                          : 'text-slate-500 opacity-60 group-hover:opacity-100 hover:text-cyan-300 hover:bg-white/[0.06]'
                      }`}
                      aria-label={`Play clip at ${formatTime(seg.startMs)}`}
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Utterance Text */}
                <p
                  className={`text-xs leading-relaxed ${
                    isHighlighted
                      ? 'text-white'
                      : isClient
                        ? 'text-slate-200'
                        : 'text-slate-300'
                  } ${!seg.isFinal ? 'italic opacity-80' : ''}`}
                >
                  {seg.text}
                </p>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
};

export default CallPanel;
