import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Monitor,
  Network,
  Presentation,
  Sparkles,
  Zap,
  Play,
  Maximize2,
  Loader2,
  AudioWaveform,
  History,
  CornerDownRight,
  Clock,
} from 'lucide-react';
import type {
  ArtifactLane,
  ArtifactVersion,
  AudioAnchor,
  CasFenceNotice,
  SessionState,
} from '@shared/types';
import { AgentTelemetryHud } from './AgentTelemetryHud';

export interface SandboxPanelProps {
  session: SessionState | null;
  casNotices: CasFenceNotice[];
  activeLane: ArtifactLane;
  onLaneChange: (lane: ArtifactLane) => void;
  onVerifyAnchor: (anchor: AudioAnchor) => void;
  onShowClient: () => void;
}

const LANE_TABS: {
  id: ArtifactLane;
  label: string;
  shortLabel: string;
  icon: React.FC<{ className?: string }>;
}[] = [
  { id: 'html', label: 'Live Prototype (HTML)', shortLabel: 'HTML', icon: Monitor },
  { id: 'arch', label: 'Architecture Diagram', shortLabel: 'ARCH', icon: Network },
  { id: 'slides', label: 'Executive Slides', shortLabel: 'SLIDES', icon: Presentation },
];

function formatTimeMs(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export const SandboxPanel: React.FC<SandboxPanelProps> = ({
  session,
  casNotices,
  activeLane,
  onLaneChange,
  onVerifyAnchor,
  onShowClient,
}) => {
  // Pinned version ID when user manually scrubs to an earlier version; null = auto-follow latest
  const [pinnedVersionId, setPinnedVersionId] = useState<string | null>(null);

  // Reset version pin when switching lanes or starting a new session
  useEffect(() => {
    setPinnedVersionId(null);
  }, [activeLane, session?.id]);

  const laneVersions: ArtifactVersion[] = useMemo(
    () => session?.artifacts?.[activeLane] ?? [],
    [session?.artifacts, activeLane],
  );

  const latestArtifact: ArtifactVersion | null =
    laneVersions.length > 0 ? laneVersions[laneVersions.length - 1] : null;

  const selectedArtifact: ArtifactVersion | null = useMemo(() => {
    if (laneVersions.length === 0) return null;
    if (pinnedVersionId) {
      const found = laneVersions.find((v) => v.id === pinnedVersionId);
      if (found) return found;
    }
    return latestArtifact;
  }, [laneVersions, pinnedVersionId, latestArtifact]);

  const isViewingLatest =
    !selectedArtifact || !latestArtifact || selectedArtifact.id === latestArtifact.id;

  // --- Zero-Flash Double-Buffered Iframe State ---
  const [activeSlot, setActiveSlot] = useState<0 | 1>(0);
  const [slotHtml, setSlotHtml] = useState<[string | null, string | null]>([null, null]);
  const [hasLoadedFrame, setHasLoadedFrame] = useState(false);

  const activeSlotRef = useRef<0 | 1>(0);
  const slotArtifactIdsRef = useRef<[string | null, string | null]>([null, null]);
  const pendingSlotRef = useRef<0 | 1 | null>(null);
  const pendingArtifactIdRef = useRef<string | null>(null);
  const settleTimerRef = useRef<number | null>(null);

  useEffect(() => {
    activeSlotRef.current = activeSlot;
  }, [activeSlot]);

  useEffect(() => {
    return () => {
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!selectedArtifact) {
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
        settleTimerRef.current = null;
      }
      pendingSlotRef.current = null;
      pendingArtifactIdRef.current = null;
      slotArtifactIdsRef.current = [null, null];
      setSlotHtml([null, null]);
      setHasLoadedFrame(false);
      return;
    }

    const currentActive = activeSlotRef.current;
    const otherSlot: 0 | 1 = currentActive === 0 ? 1 : 0;

    // Already displayed in the active slot
    if (slotArtifactIdsRef.current[currentActive] === selectedArtifact.id) {
      setHasLoadedFrame(true);
      return;
    }

    // Already preloaded in the inactive slot — instant zero-flash cross-fade
    if (slotArtifactIdsRef.current[otherSlot] === selectedArtifact.id) {
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
        settleTimerRef.current = null;
      }
      pendingSlotRef.current = null;
      pendingArtifactIdRef.current = null;
      activeSlotRef.current = otherSlot;
      setActiveSlot(otherSlot);
      setHasLoadedFrame(true);
      return;
    }

    // Load into the inactive buffer slot, wait for onLoad + 80ms settle, then flip
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }

    pendingSlotRef.current = otherSlot;
    pendingArtifactIdRef.current = selectedArtifact.id;
    slotArtifactIdsRef.current[otherSlot] = selectedArtifact.id;

    setSlotHtml((prev) => {
      const next: [string | null, string | null] = [prev[0], prev[1]];
      next[otherSlot] = selectedArtifact.html;
      return next;
    });
  }, [selectedArtifact]);

  const handleIframeLoad = (slotIdx: 0 | 1) => {
    if (pendingSlotRef.current !== slotIdx) return;
    const expectedId = pendingArtifactIdRef.current;
    if (!expectedId || slotArtifactIdsRef.current[slotIdx] !== expectedId) return;

    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
    }

    // 80ms settle window so Tailwind CDN / inline styles finish painting before cross-fade
    settleTimerRef.current = window.setTimeout(() => {
      if (pendingSlotRef.current !== slotIdx) return;
      activeSlotRef.current = slotIdx;
      setActiveSlot(slotIdx);
      setHasLoadedFrame(true);
      pendingSlotRef.current = null;
      pendingArtifactIdRef.current = null;
      settleTimerRef.current = null;
    }, 80);
  };

  const activeLaneState = session?.lanes?.[activeLane];
  const activeLaneStatus = activeLaneState?.status ?? 'idle';
  const isLaneBuildingFast = activeLaneStatus === 'building_fast';
  const isLanePolishingBg = activeLaneStatus === 'polishing_bg';
  const activeTabMeta = LANE_TABS.find((t) => t.id === activeLane) ?? LANE_TABS[0];

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-slate-950 text-slate-100">
      {/* Top Artifact Switcher Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800/90 bg-slate-950/95 px-3 py-2">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar" role="tablist">
          {LANE_TABS.map((tab) => {
            const Icon = tab.icon;
            const isSelected = activeLane === tab.id;
            const versions = session?.artifacts?.[tab.id] ?? [];
            const latest = versions.length > 0 ? versions[versions.length - 1] : null;
            const laneStatus = session?.lanes?.[tab.id]?.status ?? 'idle';
            const isActiveWork =
              laneStatus === 'building_fast' || laneStatus === 'polishing_bg';

            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => onLaneChange(tab.id)}
                className={`group inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-all cursor-pointer ${
                  isSelected
                    ? 'border-indigo-500/60 bg-indigo-500/15 text-white shadow-sm shadow-indigo-500/10'
                    : 'border-slate-800/80 bg-slate-900/60 text-slate-400 hover:border-slate-700 hover:bg-slate-900 hover:text-slate-200'
                }`}
              >
                <Icon
                  className={`h-3.5 w-3.5 shrink-0 ${
                    isSelected ? 'text-indigo-400' : 'text-slate-500 group-hover:text-slate-300'
                  }`}
                />
                <span className="whitespace-nowrap">{tab.label}</span>

                {latest && (
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none ${
                      isSelected
                        ? 'bg-indigo-500/30 text-indigo-200'
                        : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    {latest.label}
                  </span>
                )}

                {isActiveWork && (
                  <span
                    className="relative flex h-2.5 w-2.5 shrink-0 items-center justify-center"
                    title={
                      laneStatus === 'building_fast'
                        ? `${tab.shortLabel} fast pass building`
                        : `${tab.shortLabel} background polish refining`
                    }
                  >
                    <span
                      className={`absolute inline-flex h-full w-full rounded-full opacity-75 animate-ping ${
                        laneStatus === 'building_fast' ? 'bg-amber-400' : 'bg-violet-400'
                      }`}
                    />
                    <span
                      className={`relative inline-flex h-1.5 w-1.5 rounded-full ${
                        laneStatus === 'building_fast' ? 'bg-amber-400' : 'bg-violet-400'
                      }`}
                    />
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Right Header Actions: Show Client */}
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={onShowClient}
            disabled={!selectedArtifact}
            title="Present this live artifact full-screen to the client"
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 transition-all hover:border-emerald-400/70 hover:bg-emerald-500/25 hover:text-white disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Show Client</span>
          </button>
        </div>
      </div>

      {/* Centerpiece Canvas: Zero-Flash Double-Buffered Iframes + Empty State + Optimistic Overlay */}
      <div className="relative flex-1 overflow-hidden bg-slate-950">
        {/* Dual stacked iframes for zero-flash cross-fade */}
        <iframe
          title="Sandbox buffer 0"
          sandbox="allow-scripts allow-modals"
          srcDoc={slotHtml[0] ?? undefined}
          onLoad={() => handleIframeLoad(0)}
          className={`absolute inset-0 h-full w-full border-0 bg-white transition-opacity duration-150 ${
            hasLoadedFrame && activeSlot === 0
              ? 'z-10 opacity-100 pointer-events-auto'
              : 'z-0 opacity-0 pointer-events-none'
          }`}
        />
        <iframe
          title="Sandbox buffer 1"
          sandbox="allow-scripts allow-modals"
          srcDoc={slotHtml[1] ?? undefined}
          onLoad={() => handleIframeLoad(1)}
          className={`absolute inset-0 h-full w-full border-0 bg-white transition-opacity duration-150 ${
            hasLoadedFrame && activeSlot === 1
              ? 'z-10 opacity-100 pointer-events-auto'
              : 'z-0 opacity-0 pointer-events-none'
          }`}
        />

        {/* Empty State (0–10s Hook before v1.0 lands) */}
        {!hasLoadedFrame && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-slate-950 px-6 text-center">
            {/* Subtle ambient grid + radial glow */}
            <div
              className="pointer-events-none absolute inset-0 opacity-30"
              style={{
                backgroundImage:
                  'radial-gradient(circle at 50% 40%, rgba(99,102,241,0.22), transparent 60%), linear-gradient(rgba(148,163,184,0.06) 1px, transparent 1px), linear-gradient(90deg, rgba(148,163,184,0.06) 1px, transparent 1px)',
                backgroundSize: '100% 100%, 32px 32px, 32px 32px',
              }}
            />

            <div className="relative z-10 flex max-w-md flex-col items-center">
              <div className="mb-5 flex h-14 w-14 items-center justify-center rounded-2xl border border-indigo-500/30 bg-indigo-500/10 shadow-lg shadow-indigo-500/10">
                {isLaneBuildingFast ? (
                  <Loader2 className="h-7 w-7 animate-spin text-amber-400" />
                ) : (
                  <AudioWaveform className="h-7 w-7 animate-pulse text-indigo-400" />
                )}
              </div>

              <div className="mb-2 inline-flex items-center gap-2 rounded-full border border-slate-800 bg-slate-900/90 px-3 py-1 text-[11px] font-medium text-slate-300">
                <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                <span>{activeTabMeta.label} · Standby</span>
              </div>

              <p className="mt-2 text-base font-medium leading-relaxed text-slate-200">
                Listening to the call — prototype builds live as soon as the client describes what
                they need.
              </p>

              {isLaneBuildingFast && activeLaneState?.activeTaskNote && (
                <div className="mt-4 inline-flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
                  <Zap className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span>{activeLaneState.activeTaskNote}</span>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Optimistic Non-Blocking Building / Polishing Overlay Pill */}
        {(isLaneBuildingFast || isLanePolishingBg) && hasLoadedFrame && (
          <div className="pointer-events-none absolute top-3 right-3 z-30 flex items-center">
            <div
              className={`flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-medium shadow-xl backdrop-blur-md ${
                isLaneBuildingFast
                  ? 'border-amber-400/50 bg-slate-950/90 text-amber-200 shadow-amber-500/15'
                  : 'border-violet-400/50 bg-slate-950/90 text-violet-200 shadow-violet-500/15'
              }`}
            >
              {isLaneBuildingFast ? (
                <>
                  <Zap className="h-3.5 w-3.5 shrink-0 text-amber-400 animate-pulse" />
                  <span className="max-w-[280px] truncate">
                    {activeTabMeta.shortLabel}-Fast patching:{' '}
                    {activeLaneState?.activeTaskNote || 'applying live client update...'}
                  </span>
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-violet-400 animate-pulse" />
                  <span className="max-w-[280px] truncate">
                    Background Polish refining {latestArtifact?.label ?? 'prototype'}
                    {activeLaneState?.activeTaskNote ? `: ${activeLaneState.activeTaskNote}` : '...'}
                  </span>
                </>
              )}
              <Loader2 className="h-3 w-3 shrink-0 animate-spin opacity-80" />
            </div>
          </div>
        )}

        {/* Historical Preview Indicator Pill */}
        {!isViewingLatest && selectedArtifact && (
          <div className="absolute bottom-3 left-3 z-30 flex items-center gap-2 rounded-full border border-indigo-400/50 bg-slate-950/90 px-3 py-1 text-xs text-indigo-200 shadow-lg backdrop-blur-md">
            <History className="h-3.5 w-3.5 text-indigo-400" />
            <span>Previewing {selectedArtifact.label}</span>
            <button
              type="button"
              onClick={() => setPinnedVersionId(null)}
              className="ml-1 rounded-full bg-indigo-500/30 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-indigo-500/50 cursor-pointer"
            >
              Back to Latest ({latestArtifact?.label})
            </button>
          </div>
        )}
      </div>

      {/* Version Scrubber Bar + Audio Anchor Provenance Strip */}
      <div className="shrink-0 border-t border-slate-800/90 bg-slate-900/70 px-3 py-2">
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
          <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-slate-400">
            <Clock className="h-3.5 w-3.5 text-slate-500" />
            Versions
          </span>

          {laneVersions.length === 0 ? (
            <span className="text-[11px] text-slate-500">
              No {activeTabMeta.shortLabel} versions committed yet
            </span>
          ) : (
            <div className="flex items-center gap-1.5">
              {laneVersions.map((ver) => {
                const isSelected = selectedArtifact?.id === ver.id;
                const isLatest = latestArtifact?.id === ver.id;

                return (
                  <button
                    key={ver.id}
                    type="button"
                    onClick={() => setPinnedVersionId(isLatest ? null : ver.id)}
                    title={`${ver.label} (${ver.tier}) — ${ver.patchNote || ver.summary}`}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-[11px] font-medium transition-all cursor-pointer ${
                      isSelected
                        ? 'border-indigo-400/70 bg-indigo-500/25 text-white shadow-sm shadow-indigo-500/20'
                        : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                    }`}
                  >
                    {ver.tier === 'polish' ? (
                      <Sparkles className="h-3 w-3 text-violet-400" />
                    ) : (
                      <Zap className="h-3 w-3 text-amber-400" />
                    )}
                    <span>{ver.label}</span>
                    {isLatest && (
                      <span className="rounded bg-emerald-500/20 px-1 py-0.2 text-[9px] font-sans font-semibold text-emerald-300">
                        LIVE
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Mini Quote Provenance Bar for Selected Version */}
        {selectedArtifact && (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800/80 bg-slate-950/80 px-2.5 py-1.5 text-xs">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <CornerDownRight className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
              <div className="min-w-0 flex-1 truncate">
                <span className="font-semibold text-slate-200">
                  {selectedArtifact.label}
                </span>
                <span className="mx-1.5 text-slate-600">·</span>
                <span className="text-slate-300">
                  {selectedArtifact.patchNote || selectedArtifact.summary}
                </span>
                {selectedArtifact.causeAnchor?.quote && (
                  <>
                    <span className="mx-1.5 text-slate-600">—</span>
                    <span className="italic text-slate-400">
                      &ldquo;{selectedArtifact.causeAnchor.quote}&rdquo;
                    </span>
                  </>
                )}
              </div>
            </div>

            {selectedArtifact.causeAnchor && (
              <button
                type="button"
                onClick={() => onVerifyAnchor(selectedArtifact.causeAnchor)}
                title={`Jump to ${selectedArtifact.causeAnchor.speakerName} at ${formatTimeMs(
                  selectedArtifact.causeAnchor.startMs,
                )}`}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 text-[11px] font-semibold text-indigo-200 transition-colors hover:border-indigo-400/70 hover:bg-indigo-500/30 hover:text-white cursor-pointer"
              >
                <Play className="h-3 w-3 fill-current" />
                <span>
                  Verify Quote ({formatTimeMs(selectedArtifact.causeAnchor.startMs)})
                </span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Compact Live Subagent Telemetry HUD Footer */}
      <AgentTelemetryHud session={session} casNotices={casNotices} />
    </div>
  );
};

export default SandboxPanel;
