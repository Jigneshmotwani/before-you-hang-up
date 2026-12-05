import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type { ArtifactLane, SessionState } from '../../shared/types';

export interface FollowUpEmailDraft {
  subject: string;
  body: string;
}

export interface ShowClientViewProps {
  session: SessionState;
  activeLane?: ArtifactLane;
  onSelectLane?: (lane: ArtifactLane) => void;
  onBackToWorkspace?: () => void;
  shareUrl?: string;
  isStandaloneShare?: boolean;
  onGenerateEmail?: (sessionId: string) => Promise<FollowUpEmailDraft>;
}

const LANE_LABELS: Record<ArtifactLane, string> = {
  html: 'Prototype',
  slides: 'Slides',
  arch: 'Architecture',
};

const LANE_ORDER: ArtifactLane[] = ['html', 'slides', 'arch'];

const INTERNAL_ONLY_HIDE_STYLE =
  '<style>[data-internal-only="true"], .internal-only-banner { display: none !important; }</style>';

function sanitizeClientHtml(rawHtml: string): string {
  if (!rawHtml) return rawHtml;
  const stripped = rawHtml.replace(
    /<!--\s*INTERNAL_ONLY_START\s*-->[\s\S]*?<!--\s*INTERNAL_ONLY_END\s*-->/g,
    ''
  );
  if (/<\/head>/i.test(stripped)) {
    return stripped.replace(/<\/head>/i, `${INTERNAL_ONLY_HIDE_STYLE}</head>`);
  }
  if (/<head[^>]*>/i.test(stripped)) {
    return stripped.replace(
      /<head[^>]*>/i,
      (match) => `${match}${INTERNAL_ONLY_HIDE_STYLE}`
    );
  }
  return `${stripped}${INTERNAL_ONLY_HIDE_STYLE}`;
}

interface ClientDoubleBufferedIframeProps {
  laneKey: string;
  html: string;
  title: string;
}

const ClientDoubleBufferedIframe: React.FC<ClientDoubleBufferedIframeProps> = ({
  laneKey,
  html,
  title,
}) => {
  const [slots, setSlots] = useState<[string, string]>(() => [html, '']);
  const [activeSlot, setActiveSlot] = useState<0 | 1>(0);
  const pendingSlotRef = useRef<0 | 1 | null>(null);
  const displayedHtmlRef = useRef<string>(html);
  const prevLaneRef = useRef<string>(laneKey);
  const timerRef = useRef<number | null>(null);

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => {
    if (prevLaneRef.current !== laneKey) {
      clearTimer();
      prevLaneRef.current = laneKey;
      displayedHtmlRef.current = html;
      pendingSlotRef.current = null;
      setSlots([html, '']);
      setActiveSlot(0);
      return;
    }

    if (!html || html === displayedHtmlRef.current) return;

    if (!displayedHtmlRef.current) {
      displayedHtmlRef.current = html;
      pendingSlotRef.current = null;
      setSlots([html, '']);
      setActiveSlot(0);
      return;
    }

    const nextSlot: 0 | 1 = activeSlot === 0 ? 1 : 0;
    pendingSlotRef.current = nextSlot;
    setSlots((prev) => (nextSlot === 0 ? [html, prev[1]] : [prev[0], html]));

    clearTimer();
    timerRef.current = window.setTimeout(() => {
      if (pendingSlotRef.current === nextSlot) {
        displayedHtmlRef.current = html;
        pendingSlotRef.current = null;
        setActiveSlot(nextSlot);
      }
    }, 1400);

    return clearTimer;
  }, [html, laneKey, activeSlot]);

  const handleSlotLoad = useCallback(
    (slotIdx: 0 | 1) => {
      if (pendingSlotRef.current === slotIdx) {
        clearTimer();
        displayedHtmlRef.current = slots[slotIdx];
        pendingSlotRef.current = null;
        setActiveSlot(slotIdx);
      }
    },
    [slots]
  );

  return (
    <div className="relative flex-1 w-full h-full min-h-0 bg-white overflow-hidden">
      {([0, 1] as const).map((idx) => {
        const doc = slots[idx];
        const isActive = activeSlot === idx;
        if (!doc) return null;
        return (
          <iframe
            key={`${laneKey}-client-slot-${idx}`}
            title={`${title} client preview`}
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

async function defaultFetchFollowUpEmail(
  sessionId: string
): Promise<FollowUpEmailDraft> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`Failed to generate follow-up email (${res.status})`);
  }
  const data = await res.json();
  return {
    subject:
      typeof data.subject === 'string'
        ? data.subject
        : 'Follow-up & live prototype from our call',
    body:
      typeof data.body === 'string'
        ? data.body
        : typeof data.email === 'string'
          ? data.email
          : typeof data.text === 'string'
            ? data.text
            : '',
  };
}

export const ShowClientView: React.FC<ShowClientViewProps> = ({
  session,
  activeLane,
  onSelectLane,
  onBackToWorkspace,
  shareUrl,
  isStandaloneShare = false,
  onGenerateEmail,
}) => {
  const availableLanes = useMemo(() => {
    const lanes = LANE_ORDER.filter((lane) => {
      const enabled = session.enabledLanes?.includes(lane);
      const hasArtifacts = (session.artifacts?.[lane]?.length ?? 0) > 0;
      return enabled || hasArtifacts;
    });
    return lanes.length > 0 ? lanes : (['html'] as ArtifactLane[]);
  }, [session.enabledLanes, session.artifacts]);

  const [internalLane, setInternalLane] = useState<ArtifactLane>(
    () => activeLane ?? availableLanes[0]
  );

  const currentLane =
    activeLane && availableLanes.includes(activeLane)
      ? activeLane
      : availableLanes.includes(internalLane)
        ? internalLane
        : availableLanes[0];

  const handleSelectLane = (lane: ArtifactLane) => {
    setInternalLane(lane);
    onSelectLane?.(lane);
  };

  // Share link copy state
  const [linkCopied, setLinkCopied] = useState(false);
  const resolvedShareUrl = useMemo(() => {
    if (shareUrl) return shareUrl;
    if (typeof window !== 'undefined') {
      return `${window.location.origin}/share/${session.id}`;
    }
    return `/share/${session.id}`;
  }, [shareUrl, session.id]);

  const handleCopyShareLink = async () => {
    try {
      await navigator.clipboard.writeText(resolvedShareUrl);
      setLinkCopied(true);
      window.setTimeout(() => setLinkCopied(false), 2000);
    } catch {
      // Fallback copy if clipboard API unavailable
      const input = document.createElement('input');
      input.value = resolvedShareUrl;
      document.body.appendChild(input);
      input.select();
      document.execCommand('copy');
      document.body.removeChild(input);
      setLinkCopied(true);
      window.setTimeout(() => setLinkCopied(false), 2000);
    }
  };

  // Follow-up email drawer state
  const [emailOpen, setEmailOpen] = useState(false);
  const [emailDraft, setEmailDraft] = useState<FollowUpEmailDraft | null>(null);
  const [emailLoading, setEmailLoading] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [emailCopied, setEmailCopied] = useState(false);

  const loadFollowUpEmail = useCallback(async () => {
    setEmailLoading(true);
    setEmailError(null);
    try {
      const fetcher = onGenerateEmail ?? defaultFetchFollowUpEmail;
      const draft = await fetcher(session.id);
      setEmailDraft(draft);
    } catch (err) {
      setEmailError(
        err instanceof Error ? err.message : 'Could not draft follow-up email.'
      );
    } finally {
      setEmailLoading(false);
    }
  }, [onGenerateEmail, session.id]);

  const handleOpenEmailDrawer = () => {
    setEmailOpen(true);
    if (!emailDraft && !emailLoading) {
      void loadFollowUpEmail();
    }
  };

  const handleCopyEmail = async () => {
    if (!emailDraft) return;
    const combined = `Subject: ${emailDraft.subject}\n\n${emailDraft.body}`;
    try {
      await navigator.clipboard.writeText(combined);
      setEmailCopied(true);
      window.setTimeout(() => setEmailCopied(false), 2000);
    } catch {
      setEmailCopied(false);
    }
  };

  const activeArtifact = useMemo(() => {
    const list = session.artifacts?.[currentLane] ?? [];
    return list.length > 0 ? list[list.length - 1] : null;
  }, [session.artifacts, currentLane]);

  const sanitizedArtifactHtml = useMemo(
    () => (activeArtifact?.html ? sanitizeClientHtml(activeArtifact.html) : ''),
    [activeArtifact?.html]
  );

  const companyLabel = session.companyName || session.title || 'Live Preview';

  return (
    <div className="h-screen min-h-[680px] overflow-hidden bg-white text-[#09090B] text-[14px] flex flex-col relative">
      {/* Clean Client-Facing Header (60px) */}
      <header className="flex items-center gap-4 h-[60px] px-6 border-b border-[#E4E4E7] bg-white shrink-0">
        {!isStandaloneShare && onBackToWorkspace && (
          <button
            type="button"
            onClick={onBackToWorkspace}
            className="inline-flex items-center gap-1.5 h-[34px] px-3 rounded-[6px] border border-[#E4E4E7] bg-white hover:bg-[#F4F4F5] text-[#09090B] font-medium text-[13px] transition-colors"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M15 18l-6-6 6-6" />
            </svg>
            Workspace
          </button>
        )}

        <div className="flex items-center gap-2.5 min-w-0">
          <span className="ping w-[7px] h-[7px] rounded-full bg-[#A3E635] shrink-0" />
          <span className="font-semibold text-[15px] tracking-[-0.01em] text-[#09090B] truncate">
            {companyLabel}
          </span>
        </div>

        {/* Dynamic client-facing tabs: Prototype, Slides, Architecture */}
        <div
          role="tablist"
          aria-label="Client outputs"
          className="hidden sm:flex items-center p-1 rounded-[8px] bg-[#F4F4F5] ml-2"
        >
          {availableLanes.map((lane) => {
            const selected = currentLane === lane;
            return (
              <button
                key={lane}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => handleSelectLane(lane)}
                className={`relative px-3.5 py-1.5 border-0 rounded-[6px] font-medium text-[14px] transition-colors ${
                  selected
                    ? 'text-[#09090B]'
                    : 'text-[#71717A] hover:text-[#09090B]'
                }`}
              >
                {selected && (
                  <motion.span
                    layoutId="client-stage-tab"
                    transition={{ type: 'spring', stiffness: 520, damping: 36 }}
                    className="absolute inset-0 rounded-[6px] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                  />
                )}
                <span className="relative z-10">{LANE_LABELS[lane]}</span>
              </button>
            );
          })}
        </div>

        <div className="flex-1" />

        {isStandaloneShare ? (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-[#E4E4E7] bg-[#FAFAFA] text-[12px] font-medium text-[#71717A] shrink-0">
            <span className="w-[6px] h-[6px] rounded-full bg-[#A3E635]" />
            Built live with Before You Hang Up
          </span>
        ) : (
          <>
            {/* Copy /share/:id link button */}
            <button
              type="button"
              onClick={handleCopyShareLink}
              className="inline-flex items-center gap-2 h-[36px] px-3.5 rounded-[6px] border border-[#E4E4E7] bg-white hover:bg-[#F4F4F5] text-[#09090B] font-medium text-[13px] transition-colors"
            >
              {linkCopied ? (
                <>
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="#16A34A"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M5 12l5 5L19 7" />
                  </svg>
                  Link copied
                </>
              ) : (
                <>
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                    <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                  </svg>
                  Copy share link
                </>
              )}
            </button>

            {/* Follow-Up Email drawer trigger */}
            <motion.button
              type="button"
              whileTap={{ scale: 0.98 }}
              onClick={handleOpenEmailDrawer}
              className="inline-flex items-center gap-2 h-[36px] px-4 rounded-[6px] border-0 bg-[#18181B] hover:bg-[#27272A] text-[#FAFAFA] font-medium text-[13px] transition-colors"
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="2" y="4" width="20" height="16" rx="2" />
                <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
              </svg>
              Follow-up email
            </motion.button>
          </>
        )}
      </header>

      {/* Full-screen dark dotted .stage with floating white artifact card */}
      <main className="stage flex-1 min-h-0 p-4 sm:p-6 flex flex-col">
        <div
          className="flex-1 min-h-0 rounded-[14px] bg-white overflow-hidden flex flex-col relative"
          style={{
            boxShadow:
              '0 30px 80px rgba(0,0,0,0.55), 0 0 0 1px rgba(255,255,255,0.06)',
          }}
        >
          {sanitizedArtifactHtml ? (
            <ClientDoubleBufferedIframe
              laneKey={currentLane}
              html={sanitizedArtifactHtml}
              title={LANE_LABELS[currentLane]}
            />
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-10 gap-4 text-center">
              <div className="w-full max-w-[460px] flex flex-col gap-3">
                <div className="skel h-[20px] w-1/3 rounded-[6px] mx-auto" />
                <div className="skel h-[160px] w-full rounded-[10px]" />
              </div>
              <span className="text-[14px] text-[#71717A]">
                Preparing {LANE_LABELS[currentLane].toLowerCase()}…
              </span>
            </div>
          )}
        </div>
      </main>

      {/* Sleek Follow-Up Email Slide-Over Drawer (engineer-only, hidden on standalone share) */}
      <AnimatePresence>
        {!isStandaloneShare && emailOpen && (
          <>
            <motion.div
              key="email-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setEmailOpen(false)}
              className="fixed inset-0 z-40 bg-black/40 backdrop-blur-[2px]"
            />
            <motion.aside
              key="email-drawer"
              aria-label="Follow-up email"
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'spring', stiffness: 420, damping: 38 }}
              className="fixed top-0 right-0 bottom-0 z-50 w-full max-w-[480px] bg-white border-l border-[#E4E4E7] shadow-2xl flex flex-col"
            >
              <div className="flex items-center justify-between h-[60px] px-6 border-b border-[#E4E4E7] shrink-0">
                <div className="flex flex-col">
                  <span className="font-semibold text-[15px] text-[#09090B]">
                    Follow-up email
                  </span>
                  <span className="text-[12px] text-[#71717A]">
                    Ready to send to {companyLabel}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setEmailOpen(false)}
                  aria-label="Close follow-up email drawer"
                  className="w-8 h-8 rounded-[6px] border border-[#E4E4E7] bg-white hover:bg-[#F4F4F5] flex items-center justify-center text-[#09090B] transition-colors"
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    aria-hidden="true"
                  >
                    <path d="M18 6 6 18M6 6l12 12" />
                  </svg>
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-6 flex flex-col gap-4">
                {emailLoading ? (
                  <div className="flex flex-col gap-3">
                    <div className="skel h-[18px] w-1/3 rounded-[6px]" />
                    <div className="skel h-[40px] w-full rounded-[8px]" />
                    <div className="skel h-[18px] w-1/4 rounded-[6px] mt-2" />
                    <div className="skel h-[240px] w-full rounded-[8px]" />
                    <span className="text-[13px] text-[#71717A]">
                      Drafting follow-up from the call…
                    </span>
                  </div>
                ) : emailError ? (
                  <div className="p-4 rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] text-[13px] flex flex-col gap-3">
                    <span>{emailError}</span>
                    <button
                      type="button"
                      onClick={loadFollowUpEmail}
                      className="self-start h-[34px] px-3 rounded-[6px] border-0 bg-[#DC2626] text-white font-medium text-[13px]"
                    >
                      Try again
                    </button>
                  </div>
                ) : emailDraft ? (
                  <>
                    <div className="flex flex-col gap-1.5">
                      <label
                        htmlFor="followup-subject"
                        className="text-[12px] font-medium text-[#71717A]"
                      >
                        Subject
                      </label>
                      <input
                        id="followup-subject"
                        type="text"
                        value={emailDraft.subject}
                        onChange={(e) =>
                          setEmailDraft((prev) =>
                            prev ? { ...prev, subject: e.target.value } : prev
                          )
                        }
                        className="h-[40px] px-3 rounded-[8px] border border-[#E4E4E7] bg-white text-[#09090B] text-[14px] font-medium outline-none focus:border-[#09090B]"
                      />
                    </div>

                    <div className="flex-1 flex flex-col gap-1.5">
                      <label
                        htmlFor="followup-body"
                        className="text-[12px] font-medium text-[#71717A]"
                      >
                        Message
                      </label>
                      <textarea
                        id="followup-body"
                        rows={14}
                        value={emailDraft.body}
                        onChange={(e) =>
                          setEmailDraft((prev) =>
                            prev ? { ...prev, body: e.target.value } : prev
                          )
                        }
                        className="flex-1 min-h-[280px] p-3.5 rounded-[8px] border border-[#E4E4E7] bg-white text-[#09090B] text-[14px] leading-[1.6] outline-none focus:border-[#09090B] resize-y"
                      />
                    </div>
                  </>
                ) : null}
              </div>

              <div className="px-6 py-4 border-t border-[#E4E4E7] bg-[#FAFAFA] flex items-center justify-between gap-3 shrink-0">
                <button
                  type="button"
                  disabled={emailLoading}
                  onClick={loadFollowUpEmail}
                  className="h-[38px] px-3.5 rounded-[6px] border border-[#E4E4E7] bg-white hover:bg-[#F4F4F5] text-[#09090B] font-medium text-[13px] transition-colors disabled:opacity-50"
                >
                  Regenerate
                </button>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.98 }}
                  disabled={!emailDraft || emailLoading}
                  onClick={handleCopyEmail}
                  className="inline-flex items-center gap-2 h-[38px] px-4 rounded-[6px] border-0 bg-[#18181B] hover:bg-[#27272A] text-[#FAFAFA] font-medium text-[13px] transition-colors disabled:opacity-50"
                >
                  {emailCopied ? (
                    <>
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="#A3E635"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M5 12l5 5L19 7" />
                      </svg>
                      Copied email
                    </>
                  ) : (
                    'Copy email'
                  )}
                </motion.button>
              </div>
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </div>
  );
};

export default ShowClientView;
