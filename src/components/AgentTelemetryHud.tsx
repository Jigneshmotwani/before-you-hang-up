import React, { useEffect, useRef, useState } from 'react';
import { Activity, ShieldAlert, ShieldCheck, Cpu, Radio } from 'lucide-react';
import type {
  ArtifactLane,
  CasFenceNotice,
  LaneRuntimeState,
  LaneStatus,
  SessionState,
} from '@shared/types';

export interface AgentTelemetryHudProps {
  session: SessionState | null;
  casNotices: CasFenceNotice[];
}

const LANE_ORDER: { lane: ArtifactLane; label: string }[] = [
  { lane: 'html', label: 'HTML' },
  { lane: 'arch', label: 'ARCH' },
  { lane: 'slides', label: 'SLIDES' },
];

function formatLatency(ms?: number): string | null {
  if (ms === undefined || ms === null || Number.isNaN(ms) || ms <= 0) return null;
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function getStatusMeta(status: LaneStatus): {
  text: string;
  dotClass: string;
  pillClass: string;
} {
  switch (status) {
    case 'building_fast':
      return {
        text: 'fast',
        dotClass: 'bg-amber-400 animate-ping',
        pillClass: 'border-amber-500/40 bg-amber-500/10 text-amber-200',
      };
    case 'polishing_bg':
      return {
        text: 'bg-polish',
        dotClass: 'bg-violet-400 animate-pulse',
        pillClass: 'border-violet-500/40 bg-violet-500/10 text-violet-200',
      };
    case 'queued':
      return {
        text: 'queued',
        dotClass: 'bg-sky-400 animate-pulse',
        pillClass: 'border-sky-500/30 bg-sky-500/10 text-sky-200',
      };
    case 'error':
      return {
        text: 'error',
        dotClass: 'bg-rose-500',
        pillClass: 'border-rose-500/40 bg-rose-500/10 text-rose-200',
      };
    case 'idle':
    default:
      return {
        text: 'idle',
        dotClass: 'bg-emerald-500/60',
        pillClass: 'border-slate-800 bg-slate-900/80 text-slate-400',
      };
  }
}

export const AgentTelemetryHud: React.FC<AgentTelemetryHudProps> = ({
  session,
  casNotices,
}) => {
  const [fenceFlash, setFenceFlash] = useState(false);
  const prevNoticeCountRef = useRef<number>(casNotices.length);
  const prevLatestTsRef = useRef<number>(
    casNotices.length > 0 ? casNotices[casNotices.length - 1].timestamp : 0,
  );

  // Sum fenced drops reported in lane runtime state as well as live CAS notices
  const laneFencedSum = session
    ? LANE_ORDER.reduce((acc, { lane }) => acc + (session.lanes[lane]?.fencedDrops ?? 0), 0)
    : 0;
  const totalFenced = Math.max(casNotices.length, laneFencedSum);
  const latestNotice = casNotices.length > 0 ? casNotices[casNotices.length - 1] : null;

  useEffect(() => {
    const latestTs = latestNotice?.timestamp ?? 0;
    const increased =
      casNotices.length > prevNoticeCountRef.current ||
      (latestTs > 0 && latestTs !== prevLatestTsRef.current);

    prevNoticeCountRef.current = casNotices.length;
    prevLatestTsRef.current = latestTs;

    if (!increased) return;

    setFenceFlash(true);
    const timer = window.setTimeout(() => {
      setFenceFlash(false);
    }, 3200);
    return () => window.clearTimeout(timer);
  }, [casNotices.length, latestNotice?.timestamp]);

  const epoch = session?.epoch ?? 0;
  const seq = session?.seq ?? 0;

  return (
    <div
      className="flex h-9 shrink-0 items-center justify-between gap-2 border-t border-slate-800/90 bg-slate-950/95 px-3 text-[11px] text-slate-400 select-none"
      aria-label="Live Subagent Telemetry HUD"
    >
      {/* Left: Parallel lane pills */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
        <span className="mr-0.5 hidden items-center gap-1 text-[10px] font-medium tracking-wider text-slate-500 uppercase sm:inline-flex">
          <Cpu className="h-3 w-3 text-slate-500" />
          Lanes
        </span>

        {LANE_ORDER.map(({ lane, label }) => {
          const runtime: LaneRuntimeState | undefined = session?.lanes?.[lane];
          const status: LaneStatus = runtime?.status ?? 'idle';
          const meta = getStatusMeta(status);
          const laneArtifacts = session?.artifacts?.[lane] ?? [];
          const lastArtifactMs =
            laneArtifacts.length > 0
              ? laneArtifacts[laneArtifacts.length - 1].durationMs
              : undefined;
          const latencyText = formatLatency(runtime?.lastCommitMs ?? lastArtifactMs);

          return (
            <div
              key={lane}
              title={
                runtime?.activeTaskNote
                  ? `${label}: ${runtime.activeTaskNote}`
                  : `${label} lane — ${meta.text}${latencyText ? ` (${latencyText})` : ''}`
              }
              className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[10px] transition-colors ${meta.pillClass}`}
            >
              <span className="relative flex h-1.5 w-1.5 shrink-0">
                {status === 'building_fast' && (
                  <span className="absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75 animate-ping" />
                )}
                <span
                  className={`relative inline-flex h-1.5 w-1.5 rounded-full ${
                    status === 'building_fast' ? 'bg-amber-400' : meta.dotClass
                  }`}
                />
              </span>
              <span className="font-semibold tracking-tight">{label}</span>
              <span className="opacity-80">{meta.text}</span>
              {latencyText && (
                <span className="text-[10px] opacity-65 tabular-nums">{latencyText}</span>
              )}
            </div>
          );
        })}
      </div>

      {/* Right: Monotonic Epoch/Seq + CAS Fence Counter */}
      <div className="flex shrink-0 items-center gap-2 font-mono text-[10px]">
        <div
          className="hidden items-center gap-1.5 text-slate-400 md:inline-flex"
          title="Monotonic session epoch and Server-Sent Events sequence number"
        >
          <Radio className="h-3 w-3 text-emerald-400/80" />
          <span className="text-slate-300 tabular-nums">Epoch #{epoch}</span>
          <span className="text-slate-600">·</span>
          <span className="text-slate-400 tabular-nums">SSE seq #{seq}</span>
        </div>

        <div
          className="inline-flex items-center gap-1 text-slate-400 md:hidden tabular-nums"
          title={`Epoch #${epoch} · SSE seq #${seq}`}
        >
          <Activity className="h-3 w-3 text-emerald-400/80" />
          <span>E{epoch}</span>
          <span className="text-slate-600">/</span>
          <span>#{seq}</span>
        </div>

        <div
          title={
            latestNotice
              ? `Last fenced write (${latestNotice.lane.toUpperCase()}): base epoch #${latestNotice.staleBaseEpoch} < current #${latestNotice.currentEpoch} — ${latestNotice.reason}`
              : 'Compare-And-Swap epoch fence prevents stale background polish passes from overwriting newer client changes'
          }
          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium transition-all duration-300 tabular-nums ${
            fenceFlash
              ? 'border-amber-400/80 bg-amber-500/20 text-amber-200 shadow-[0_0_12px_rgba(245,158,11,0.35)] scale-[1.03]'
              : totalFenced > 0
                ? 'border-amber-500/35 bg-amber-500/10 text-amber-300/90'
                : 'border-slate-800 bg-slate-900/80 text-slate-400'
          }`}
        >
          {fenceFlash || totalFenced > 0 ? (
            <ShieldAlert
              className={`h-3 w-3 ${fenceFlash ? 'text-amber-300 animate-bounce' : 'text-amber-400/80'}`}
            />
          ) : (
            <ShieldCheck className="h-3 w-3 text-emerald-400/70" />
          )}
          <span>CAS Fenced: {totalFenced}</span>
        </div>
      </div>
    </div>
  );
};

export default AgentTelemetryHud;
