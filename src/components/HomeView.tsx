import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import type { SampleCallCatalogEntry } from '../../shared/types';

export interface HomeViewProps {
  sampleCalls: SampleCallCatalogEntry[];
  selectedSampleId?: SampleCallCatalogEntry['id'];
  onSelectSample?: (callId: SampleCallCatalogEntry['id']) => void;
  onStartSample: (callId: SampleCallCatalogEntry['id']) => void;
  onStartRoleplay: (userSide: 'engineer' | 'client') => void;
  isStarting?: boolean;
  errorMessage?: string | null;
}

const DEFAULT_SAMPLE_PILLS: Array<{
  id: SampleCallCatalogEntry['id'];
  label: string;
  description: string;
}> = [
  {
    id: 'kestrel',
    label: 'Kestrel Insurance',
    description: 'Listen to a 2½-minute client call and watch the product build itself.',
  },
  {
    id: 'chillpath',
    label: 'Chillpath Cold Chain',
    description: 'Cold-chain telemetry triage with live excursion alerts and handoff rules.',
  },
  {
    id: 'northpoint',
    label: 'Northpoint Clinics',
    description: 'Clinic intake queue & referral routing built live as ops talks through it.',
  },
];

const EQ_DELAYS = [
  '-0.1s',
  '-0.6s',
  '-0.3s',
  '-0.9s',
  '-0.2s',
  '-0.7s',
  '-0.4s',
  '-0.8s',
  '-0.5s',
  '-0.15s',
  '-0.65s',
  '-0.35s',
];

const OUTPUT_PILLS = ['Requirements', 'Prototype', 'Slides', 'Architecture'] as const;

const ROTATE_MS = 3500;

export const HomeView: React.FC<HomeViewProps> = ({
  sampleCalls,
  selectedSampleId,
  onSelectSample,
  onStartSample,
  onStartRoleplay,
  isStarting = false,
  errorMessage = null,
}) => {
  const [internalSampleId, setInternalSampleId] =
    useState<SampleCallCatalogEntry['id']>('kestrel');
  const [role, setRole] = useState<'engineer' | 'client'>('engineer');

  const activeSampleId = selectedSampleId ?? internalSampleId;

  const sampleOptions = useMemo(() => {
    if (sampleCalls && sampleCalls.length > 0) {
      return sampleCalls.map((c) => ({
        id: c.id,
        label: c.companyName || c.title,
        description: c.description,
      }));
    }
    return DEFAULT_SAMPLE_PILLS;
  }, [sampleCalls]);

  const activeSample =
    sampleOptions.find((s) => s.id === activeSampleId) ?? sampleOptions[0];

  const [autoRotate, setAutoRotate] = useState(true);
  const [hovering, setHovering] = useState(false);
  const onSelectRef = useRef(onSelectSample);
  onSelectRef.current = onSelectSample;

  // Cycle through the sample calls until the user picks one; pause while hovered.
  useEffect(() => {
    if (!autoRotate || hovering || isStarting || sampleOptions.length < 2) return;
    const t = window.setTimeout(() => {
      const i = sampleOptions.findIndex((s) => s.id === activeSampleId);
      const next = sampleOptions[(i + 1) % sampleOptions.length].id;
      setInternalSampleId(next);
      onSelectRef.current?.(next);
    }, ROTATE_MS);
    return () => window.clearTimeout(t);
  }, [autoRotate, hovering, isStarting, sampleOptions, activeSampleId]);

  const handleSelectSample = (id: SampleCallCatalogEntry['id']) => {
    setAutoRotate(false);
    setInternalSampleId(id);
    onSelectSample?.(id);
  };

  return (
    <div className="min-h-screen overflow-auto bg-white text-[#09090B] text-[14px] flex flex-col">
      {/* Top header */}
      <header className="flex items-center gap-4 h-[60px] px-6 border-b border-[#E4E4E7] shrink-0">
        <span className="font-semibold text-[15px] tracking-[-0.01em] text-[#09090B]">
          Before You Hang Up
        </span>
        <div className="flex-1" />
      </header>

      {/* Main hero & mode cards */}
      <main className="flex-1 flex flex-col items-center px-6 pt-[64px] md:pt-[72px] pb-[48px] gap-[48px]">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
          className="flex flex-col items-center gap-5 max-w-[820px] text-center"
        >
          <span className="inline-flex items-center gap-2 px-3 py-[5px] rounded-full border border-[#E4E4E7] text-[13px] font-medium text-[#09090B] bg-white">
            <span className="ping w-[7px] h-[7px] rounded-full bg-[#A3E635]" />
            The conversation is the prompt
          </span>

          <h1 className="m-0 text-[40px] sm:text-[52px] md:text-[60px] leading-[1.04] font-semibold tracking-[-0.035em] text-[#09090B]">
            Your client sees a working prototype before you hang up.
          </h1>

          <p className="m-0 max-w-[620px] text-[17px] sm:text-[18px] leading-[1.55] text-[#71717A]">
            Talk through what they need. Agents build it live while they’re still
            talking, and every screen traces back to the moment they asked for it.
          </p>
        </motion.div>

        {errorMessage && (
          <div
            role="alert"
            className="w-full max-w-[920px] px-4 py-2.5 rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] text-[13px] font-medium"
          >
            {errorMessage}
          </div>
        )}

        {/* 2 Mode Cards */}
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.42, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
          className="w-full max-w-[920px] grid grid-cols-1 md:grid-cols-2 gap-4"
        >
          {/* Card 1: Dark .stage Sample call card */}
          <motion.div
            whileHover={{ y: -2 }}
            transition={{ duration: 0.18 }}
            onMouseEnter={() => setHovering(true)}
            onMouseLeave={() => setHovering(false)}
            onFocusCapture={() => setHovering(true)}
            onBlurCapture={() => setHovering(false)}
            className="stage rounded-[16px] p-[28px] flex flex-col gap-[18px] text-[#FAFAFA] min-h-[296px] shadow-[0_30px_60px_rgba(0,0,0,0.18)]"
          >
            {/* 12 animated lime equalizer bars */}
            <div
              aria-hidden="true"
              className="flex items-center gap-[4px] h-[56px]"
            >
              {EQ_DELAYS.map((delay, idx) => (
                <span
                  key={idx}
                  className="eq flex-1 h-[56px] rounded-[3px] bg-[#A3E635]"
                  style={{ animationDelay: delay }}
                />
              ))}
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="text-[22px] font-semibold tracking-[-0.02em] text-[#FAFAFA] h-[30px] min-h-[30px] leading-[30px] truncate">
                Sample call
              </div>
              <div className="h-[68px] min-h-[68px] overflow-hidden">
                <motion.div
                  key={activeSample?.id}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                  className="text-[#A1A1AA] leading-[1.5] text-[14px]"
                >
                  {activeSample?.description ||
                    'Listen to a 2½-minute client call and watch the product build itself.'}
                </motion.div>
              </div>
            </div>

            {/* Compact selector pills for the 3 sample calls */}
            <div
              role="radiogroup"
              aria-label="Choose sample call"
              className="flex flex-wrap items-center gap-1.5"
            >
              {sampleOptions.map((opt) => {
                const selected = opt.id === activeSampleId;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => handleSelectSample(opt.id)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[7px] text-[12px] font-medium border transition-colors ${
                      selected
                        ? 'bg-[#27272A] border-[#A3E635]/70 text-[#FAFAFA]'
                        : 'bg-[#18181B]/90 border-[#27272A] text-[#A1A1AA] hover:text-[#FAFAFA] hover:border-[#3F3F46]'
                    }`}
                  >
                    {selected && (
                      <span className="w-[5px] h-[5px] rounded-full bg-[#A3E635]" />
                    )}
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <div className="mt-auto pt-1">
              <motion.button
                type="button"
                whileTap={{ scale: 0.98 }}
                disabled={isStarting}
                onClick={() => onStartSample(activeSampleId)}
                className="inline-flex items-center gap-2 h-[40px] px-[18px] rounded-[6px] border-0 bg-[#A3E635] hover:bg-[#BEF264] text-[#09090B] font-semibold text-[14px] transition-colors disabled:opacity-60"
              >
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="#09090B"
                  aria-hidden="true"
                >
                  <path d="M7 4l13 8-13 8z" />
                </svg>
                {isStarting ? 'Starting call…' : 'Play sample call'}
              </motion.button>
            </div>
          </motion.div>

          {/* Card 2: Light bordered Roleplay card */}
          <motion.div
            whileHover={{ y: -2 }}
            transition={{ duration: 0.18 }}
            className="rounded-[16px] p-[28px] border border-[#E4E4E7] bg-white flex flex-col gap-[18px] min-h-[296px]"
          >
            {/* AI ... You badges */}
            <div className="flex items-center gap-3 h-[56px]">
              <span
                className="w-12 h-12 rounded-full bg-[#18181B] text-[#FAFAFA] font-semibold flex items-center justify-center"
                style={{ boxShadow: '0 0 0 3px #fff, 0 0 0 5px #D4D4D8' }}
              >
                AI
              </span>
              <span className="flex gap-1" aria-hidden="true">
                <span className="w-1.5 h-1.5 rounded-full bg-[#D4D4D8]" />
                <span className="w-1.5 h-1.5 rounded-full bg-[#A1A1AA]" />
                <span className="w-1.5 h-1.5 rounded-full bg-[#71717A]" />
              </span>
              <span className="w-12 h-12 rounded-full bg-[#F4F4F5] text-[#09090B] font-semibold flex items-center justify-center">
                You
              </span>
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="text-[22px] font-semibold tracking-[-0.02em] text-[#09090B]">
                Roleplay
              </div>
              <div className="text-[#71717A] leading-[1.5] text-[14px]">
                Talk live by voice. Pick your side and the AI plays the other.
              </div>
            </div>

            <div className="mt-auto pt-1 flex flex-wrap items-center gap-3">
              <div
                role="group"
                aria-label="You play"
                className="flex p-1 rounded-[8px] bg-[#F4F4F5]"
              >
                {(
                  [
                    { id: 'engineer', label: 'I’m the engineer' },
                    { id: 'client', label: 'I’m the client' },
                  ] as const
                ).map((opt) => {
                  const active = role === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setRole(opt.id)}
                      className={`relative px-3 py-1.5 border-0 rounded-[6px] font-medium text-[14px] transition-colors ${
                        active ? 'text-[#09090B]' : 'text-[#71717A] hover:text-[#09090B]'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="home-role-pill"
                          transition={{ type: 'spring', stiffness: 520, damping: 36 }}
                          className="absolute inset-0 rounded-[6px] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                        />
                      )}
                      <span className="relative z-10">{opt.label}</span>
                    </button>
                  );
                })}
              </div>

              <motion.button
                type="button"
                whileTap={{ scale: 0.98 }}
                disabled={isStarting}
                onClick={() => onStartRoleplay(role)}
                className="inline-flex items-center h-[40px] px-[18px] rounded-[6px] border-0 bg-[#18181B] hover:bg-[#27272A] text-[#FAFAFA] font-medium text-[14px] transition-colors disabled:opacity-60"
              >
                {isStarting ? 'Connecting…' : 'Start call'}
              </motion.button>
            </div>
          </motion.div>
        </motion.div>

        {/* Footer strip */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.4, delay: 0.16 }}
          className="flex flex-wrap justify-center items-center gap-2 text-[#71717A]"
        >
          <span>Builds what the call needs:</span>
          {OUTPUT_PILLS.map((label) => (
            <span
              key={label}
              className="px-2.5 py-[2px] rounded-[6px] border border-[#E4E4E7] text-[#09090B] font-medium bg-white"
            >
              {label}
            </span>
          ))}
        </motion.div>
      </main>
    </div>
  );
};

export default HomeView;
