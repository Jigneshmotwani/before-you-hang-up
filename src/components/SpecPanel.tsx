import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  HelpCircle,
  Play,
  ShieldAlert,
  Sparkles,
  Volume2,
  FileText,
} from 'lucide-react';
import type {
  AudioAnchor,
  ContradictionItem,
  SpecCategory,
  SpecItem,
} from '@shared/types';
import { ContradictionCard } from './ContradictionCard';

export interface SpecPanelProps {
  specs: SpecItem[];
  contradictions: ContradictionItem[];
  playingAnchorId: string | null;
  onVerifyAnchor: (anchor: AudioAnchor) => void;
  onPlayContradiction: (a: AudioAnchor, b: AudioAnchor) => void;
}

type FilterTab =
  | 'all'
  | 'requirement'
  | 'constraint'
  | 'open_question'
  | 'contradictions';

function formatTimestamp(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

const CATEGORY_META: Record<
  SpecCategory,
  {
    label: string;
    pillClass: string;
    activeBorder: string;
    icon: React.ComponentType<{ className?: string }>;
  }
> = {
  requirement: {
    label: 'Requirement',
    pillClass: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/35',
    activeBorder: 'border-indigo-400/80 ring-1 ring-indigo-400/40 bg-indigo-950/40',
    icon: CheckCircle2,
  },
  constraint: {
    label: 'Constraint',
    pillClass: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
    activeBorder: 'border-amber-400/80 ring-1 ring-amber-400/40 bg-amber-950/35',
    icon: ShieldAlert,
  },
  open_question: {
    label: 'Open Question',
    pillClass: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/35',
    activeBorder: 'border-cyan-400/80 ring-1 ring-cyan-400/40 bg-cyan-950/35',
    icon: HelpCircle,
  },
};

export const SpecPanel: React.FC<SpecPanelProps> = ({
  specs,
  contradictions,
  playingAnchorId,
  onVerifyAnchor,
  onPlayContradiction,
}) => {
  const [activeTab, setActiveTab] = useState<FilterTab>('all');

  const counts = useMemo(() => {
    let requirement = 0;
    let constraint = 0;
    let open_question = 0;
    for (const s of specs) {
      if (s.category === 'requirement') requirement++;
      else if (s.category === 'constraint') constraint++;
      else if (s.category === 'open_question') open_question++;
    }
    const activeContradictions = contradictions.filter((c) => !c.resolved).length;
    return {
      all: specs.length + activeContradictions,
      requirement,
      constraint,
      open_question,
      contradictions: activeContradictions,
      totalContradictions: contradictions.length,
    };
  }, [specs, contradictions]);

  const pinnedContradictions = useMemo(() => {
    if (activeTab === 'all') {
      return contradictions.filter((c) => !c.resolved);
    }
    if (activeTab === 'contradictions') {
      return [...contradictions].sort((a, b) => Number(a.resolved) - Number(b.resolved));
    }
    return [];
  }, [contradictions, activeTab]);

  const visibleSpecs = useMemo(() => {
    if (activeTab === 'contradictions') return [];
    if (activeTab === 'all') return specs;
    return specs.filter((s) => s.category === activeTab);
  }, [specs, activeTab]);

  const tabs: { id: FilterTab; label: string; count: number; isAlert?: boolean }[] = [
    { id: 'all', label: 'All', count: counts.all },
    { id: 'requirement', label: 'Requirements', count: counts.requirement },
    { id: 'constraint', label: 'Constraints', count: counts.constraint },
    { id: 'open_question', label: 'Open Questions', count: counts.open_question },
    {
      id: 'contradictions',
      label: 'Contradictions',
      count: counts.contradictions,
      isAlert: counts.contradictions > 0,
    },
  ];

  const isEmpty = pinnedContradictions.length === 0 && visibleSpecs.length === 0;

  return (
    <div className="flex h-full flex-col overflow-hidden bg-slate-950/60">
      {/* Filter tabs header */}
      <div className="shrink-0 border-b border-white/10 bg-slate-950/80 px-3 py-2.5 backdrop-blur-md">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {tabs.map((tab) => {
            const isSelected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-all cursor-pointer border ${
                  isSelected
                    ? tab.id === 'contradictions' && tab.isAlert
                      ? 'bg-rose-500/20 text-rose-100 border-rose-500/50 shadow-sm'
                      : 'bg-white/12 text-white border-white/20 shadow-sm'
                    : 'bg-white/[0.03] text-slate-400 border-transparent hover:bg-white/[0.07] hover:text-slate-200'
                }`}
              >
                {tab.id === 'contradictions' && tab.isAlert && (
                  <AlertTriangle className="h-3 w-3 text-rose-400" />
                )}
                <span>{tab.label}</span>
                {tab.isAlert ? (
                  <span className="inline-flex min-w-[18px] items-center justify-center rounded-full bg-rose-500 px-1.5 py-0.2 text-[10px] font-bold text-white shadow-[0_0_10px_rgba(244,63,94,0.65)]">
                    {tab.count}
                  </span>
                ) : (
                  <span
                    className={`inline-flex min-w-[18px] items-center justify-center rounded-full px-1.5 py-0.2 text-[10px] font-semibold ${
                      isSelected
                        ? 'bg-white/20 text-white'
                        : 'bg-white/5 text-slate-400'
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Scrollable content area */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {/* Pinned Contradiction Cards */}
        {pinnedContradictions.length > 0 && (
          <div className="space-y-2.5">
            {activeTab === 'all' && (
              <div className="flex items-center justify-between px-0.5">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-rose-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-rose-500 animate-pulse" />
                  Pinned Contradictions ({pinnedContradictions.length})
                </span>
              </div>
            )}
            {pinnedContradictions.map((contradiction) => {
              const isPlayingThis =
                playingAnchorId !== null &&
                (playingAnchorId === contradiction.anchorA.utteranceId ||
                  playingAnchorId === contradiction.anchorB.utteranceId ||
                  playingAnchorId === contradiction.id);

              return (
                <ContradictionCard
                  key={contradiction.id}
                  item={contradiction}
                  isPlaying={isPlayingThis}
                  playingAnchorId={playingAnchorId}
                  onPlayBoth={onPlayContradiction}
                  onPlaySingle={onVerifyAnchor}
                />
              );
            })}
          </div>
        )}

        {/* Grounded & Optimistic Spec Cards */}
        {visibleSpecs.length > 0 && (
          <div className="space-y-2">
            {activeTab === 'all' && pinnedContradictions.length > 0 && (
              <div className="pt-1 px-0.5">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Grounded Spec ({visibleSpecs.length})
                </span>
              </div>
            )}

            {visibleSpecs.map((spec) => {
              const meta = CATEGORY_META[spec.category];
              const CategoryIcon = meta.icon;
              const isOptimistic = spec.status === 'optimistic';
              const isPlaying =
                playingAnchorId !== null &&
                (playingAnchorId === spec.anchor.utteranceId ||
                  playingAnchorId === spec.id);

              return (
                <div
                  key={spec.id}
                  onClick={() => onVerifyAnchor(spec.anchor)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onVerifyAnchor(spec.anchor);
                    }
                  }}
                  className={`group relative overflow-hidden rounded-xl border p-3.5 text-left transition-all duration-200 cursor-pointer ${
                    isPlaying
                      ? `${meta.activeBorder} shadow-[0_0_24px_-6px_rgba(99,102,241,0.45)]`
                      : isOptimistic
                        ? 'border-indigo-400/30 bg-slate-900/70 hover:border-indigo-400/50'
                        : 'border-white/10 bg-slate-900/65 hover:border-white/25 hover:bg-slate-900/90'
                  }`}
                >
                  {/* Subtle shimmer bar for optimistic specs */}
                  {isOptimistic && (
                    <div className="pointer-events-none absolute inset-x-0 top-0 h-0.5 overflow-hidden bg-indigo-500/20">
                      <div className="h-full w-1/2 animate-pulse bg-gradient-to-r from-transparent via-indigo-400 to-cyan-300" />
                    </div>
                  )}

                  {/* Top metadata row */}
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {isOptimistic ? (
                        <span className="relative inline-flex items-center gap-1.5 overflow-hidden rounded-full border border-indigo-400/40 bg-gradient-to-r from-indigo-500/20 via-cyan-500/20 to-indigo-500/20 px-2.5 py-0.5 text-[11px] font-medium text-indigo-200 animate-pulse">
                          <Sparkles className="h-3 w-3 text-cyan-300" />
                          <span>Grounding...</span>
                        </span>
                      ) : (
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${meta.pillClass}`}
                        >
                          <CategoryIcon className="h-3 w-3" />
                          <span>{meta.label}</span>
                        </span>
                      )}

                      {spec.priority === 'high' && !isOptimistic && (
                        <span className="inline-flex items-center rounded-full border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-rose-300">
                          High
                        </span>
                      )}
                    </div>

                    {/* Click-to-Verify Timestamp Chip */}
                    {!isOptimistic && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onVerifyAnchor(spec.anchor);
                        }}
                        className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-all cursor-pointer ${
                          isPlaying
                            ? 'border-emerald-300/70 bg-emerald-400 text-slate-950 font-semibold shadow-[0_0_14px_rgba(52,211,153,0.5)]'
                            : 'border-white/15 bg-white/5 text-slate-200 hover:border-indigo-400/60 hover:bg-indigo-500/20 hover:text-white'
                        }`}
                        title={`Verify in audio: "${spec.anchor.quote}"`}
                      >
                        {isPlaying ? (
                          <Volume2 className="h-3 w-3 animate-pulse" />
                        ) : (
                          <Play className="h-2.5 w-2.5 fill-current" />
                        )}
                        <span className="font-mono">
                          {formatTimestamp(spec.anchor.startMs)}
                        </span>
                        <span className="opacity-60">·</span>
                        <span className="max-w-[84px] truncate">
                          {spec.anchor.speakerName}
                        </span>
                      </button>
                    )}
                  </div>

                  {/* Title & Detail */}
                  <h4 className="text-sm font-semibold text-white leading-snug mb-1">
                    {spec.title}
                  </h4>
                  <p className="text-xs text-slate-300/90 leading-relaxed">
                    {spec.detail}
                  </p>

                  {/* Grounded quote preview when playing */}
                  {isPlaying && spec.anchor.quote && (
                    <div className="mt-2.5 rounded-lg border border-white/10 bg-black/35 px-2.5 py-1.5 text-[11px] italic text-slate-200/95">
                      &ldquo;{spec.anchor.quote}&rdquo;
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Empty State */}
        {isEmpty && (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-white/10 bg-white/[0.02] px-4 py-10 text-center">
            <div className="mb-2.5 flex h-10 w-10 items-center justify-center rounded-full bg-white/5 text-slate-400">
              {activeTab === 'contradictions' ? (
                <AlertTriangle className="h-5 w-5 text-slate-500" />
              ) : (
                <FileText className="h-5 w-5 text-slate-500" />
              )}
            </div>
            <p className="text-sm font-medium text-slate-300">
              {activeTab === 'contradictions'
                ? 'No contradictions detected'
                : 'Listening for grounded specs...'}
            </p>
            <p className="mt-1 max-w-[240px] text-xs text-slate-500">
              {activeTab === 'contradictions'
                ? 'Conflicting requirements or constraints spoken during the call will appear here automatically.'
                : 'Every extracted requirement, constraint, and open question links directly to its exact moment in the call.'}
            </p>
          </div>
        )}
      </div>
    </div>
  );
};

export default SpecPanel;
