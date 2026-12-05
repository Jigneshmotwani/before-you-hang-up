import React from 'react';
import { AlertTriangle, Play, Volume2, ArrowDownUp, CheckCircle2 } from 'lucide-react';
import type { AudioAnchor, ContradictionItem } from '@shared/types';

export interface ContradictionCardProps {
  item: ContradictionItem;
  isPlaying: boolean;
  onPlayBoth: (a: AudioAnchor, b: AudioAnchor) => void;
  onPlaySingle: (a: AudioAnchor) => void;
  playingAnchorId?: string | null;
}

function formatTimestamp(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

export const ContradictionCard: React.FC<ContradictionCardProps> = ({
  item,
  isPlaying,
  onPlayBoth,
  onPlaySingle,
  playingAnchorId,
}) => {
  const isPlayingA = playingAnchorId === item.anchorA.utteranceId;
  const isPlayingB = playingAnchorId === item.anchorB.utteranceId;
  const isHigh = item.severity === 'high';

  return (
    <div
      className={`group relative overflow-hidden rounded-xl border transition-all duration-300 backdrop-blur-md ${
        isPlaying
          ? 'border-rose-400/80 bg-gradient-to-br from-rose-950/85 via-amber-950/60 to-slate-950/90 shadow-[0_0_28px_-4px_rgba(244,63,94,0.45)] ring-1 ring-rose-400/50'
          : item.resolved
            ? 'border-slate-700/60 bg-slate-900/60 opacity-75'
            : 'border-rose-500/40 bg-gradient-to-br from-rose-950/65 via-amber-950/40 to-slate-950/85 shadow-[0_8px_30px_-10px_rgba(244,63,94,0.28)] hover:border-rose-400/65'
      }`}
    >
      {/* Ambient top glow bar */}
      <div
        className={`h-0.5 w-full bg-gradient-to-r ${
          item.resolved
            ? 'from-emerald-500/50 via-teal-400/40 to-transparent'
            : isHigh
              ? 'from-rose-500 via-amber-400 to-rose-500'
              : 'from-amber-400 via-orange-400 to-rose-400'
        }`}
      />

      <div className="p-3.5 sm:p-4 space-y-3">
        {/* Header row with pulsing alert dot */}
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="relative mt-1 flex h-2.5 w-2.5 shrink-0 items-center justify-center">
              {!item.resolved && (
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400 opacity-75" />
              )}
              <span
                className={`relative inline-flex h-2.5 w-2.5 rounded-full ${
                  item.resolved ? 'bg-emerald-400' : 'bg-rose-500'
                }`}
              />
            </div>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 mb-1">
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider border ${
                    item.resolved
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                      : isHigh
                        ? 'bg-rose-500/20 text-rose-200 border-rose-500/40'
                        : 'bg-amber-500/20 text-amber-200 border-amber-500/40'
                  }`}
                >
                  {item.resolved ? (
                    <CheckCircle2 className="h-3 w-3" />
                  ) : (
                    <AlertTriangle className="h-3 w-3" />
                  )}
                  {item.resolved ? 'Resolved Conflict' : `${item.severity} Contradiction`}
                </span>
              </div>

              <h3 className="text-sm font-semibold text-white leading-snug">
                {item.title}
              </h3>
            </div>
          </div>
        </div>

        {/* Concise explanation */}
        <p className="text-xs text-amber-100/85 leading-relaxed">
          {item.explanation}
        </p>

        {/* Quote A vs Quote B */}
        <div className="relative grid grid-cols-1 gap-2">
          {/* Quote A */}
          <div
            className={`rounded-lg border p-2.5 transition-colors ${
              isPlayingA
                ? 'border-amber-400/70 bg-amber-500/15'
                : 'border-white/10 bg-black/30 hover:border-amber-400/35'
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-amber-300/90">
                Earlier · {item.anchorA.speakerName}
              </span>
              <button
                type="button"
                onClick={() => onPlaySingle(item.anchorA)}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-mono font-medium transition-all cursor-pointer border ${
                  isPlayingA
                    ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-sm'
                    : 'bg-amber-500/15 text-amber-200 border-amber-400/30 hover:bg-amber-500/30 hover:text-white'
                }`}
                title={`Play quote from ${item.anchorA.speakerName} at ${formatTimestamp(item.anchorA.startMs)}`}
              >
                {isPlayingA ? (
                  <Volume2 className="h-3 w-3 animate-pulse" />
                ) : (
                  <Play className="h-2.5 w-2.5 fill-current" />
                )}
                <span>{formatTimestamp(item.anchorA.startMs)}</span>
              </button>
            </div>
            <p className="text-xs italic text-slate-200/95 leading-relaxed">
              &ldquo;{item.anchorA.quote}&rdquo;
            </p>
          </div>

          {/* VS divider */}
          <div className="flex items-center justify-center -my-1.5 z-10">
            <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/40 bg-slate-950 px-2 py-0.5 text-[9px] font-bold uppercase tracking-widest text-rose-300 shadow">
              <ArrowDownUp className="h-2.5 w-2.5" />
              conflicts with
            </span>
          </div>

          {/* Quote B */}
          <div
            className={`rounded-lg border p-2.5 transition-colors ${
              isPlayingB
                ? 'border-rose-400/70 bg-rose-500/15'
                : 'border-white/10 bg-black/30 hover:border-rose-400/35'
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-rose-300/90">
                Later · {item.anchorB.speakerName}
              </span>
              <button
                type="button"
                onClick={() => onPlaySingle(item.anchorB)}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-mono font-medium transition-all cursor-pointer border ${
                  isPlayingB
                    ? 'bg-rose-400 text-slate-950 border-rose-300 shadow-sm'
                    : 'bg-rose-500/15 text-rose-200 border-rose-400/30 hover:bg-rose-500/30 hover:text-white'
                }`}
                title={`Play quote from ${item.anchorB.speakerName} at ${formatTimestamp(item.anchorB.startMs)}`}
              >
                {isPlayingB ? (
                  <Volume2 className="h-3 w-3 animate-pulse" />
                ) : (
                  <Play className="h-2.5 w-2.5 fill-current" />
                )}
                <span>{formatTimestamp(item.anchorB.startMs)}</span>
              </button>
            </div>
            <p className="text-xs italic text-slate-200/95 leading-relaxed">
              &ldquo;{item.anchorB.quote}&rdquo;
            </p>
          </div>
        </div>

        {/* Prominent Play Both Back-to-Back CTA */}
        <button
          type="button"
          onClick={() => onPlayBoth(item.anchorA, item.anchorB)}
          className={`w-full inline-flex items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-all cursor-pointer border ${
            isPlaying
              ? 'bg-gradient-to-r from-rose-500 to-amber-500 text-slate-950 border-rose-300/80 shadow-[0_0_20px_rgba(244,63,94,0.45)]'
              : 'bg-gradient-to-r from-rose-500/90 via-rose-500 to-amber-500/90 text-white border-rose-400/50 hover:from-rose-500 hover:to-amber-400 hover:shadow-[0_0_18px_rgba(244,63,94,0.35)] active:scale-[0.99]'
          }`}
        >
          {isPlaying ? (
            <>
              <Volume2 className="h-3.5 w-3.5 animate-pulse" />
              <span>Playing Both Moments Back-to-Back...</span>
            </>
          ) : (
            <>
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>Play Both Moments Back-to-Back</span>
              <span className="ml-0.5 rounded bg-black/25 px-1.5 py-0.5 font-mono text-[10px]">
                {formatTimestamp(item.anchorA.startMs)} → {formatTimestamp(item.anchorB.startMs)}
              </span>
            </>
          )}
        </button>
      </div>
    </div>
  );
};

export default ContradictionCard;
