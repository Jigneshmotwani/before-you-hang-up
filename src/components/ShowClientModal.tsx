import React, { useEffect, useMemo, useState, useCallback } from 'react';
import {
  X,
  Link2,
  Check,
  Mail,
  Sparkles,
  Layout,
  Network,
  Presentation,
  Copy,
  RefreshCw,
  AlertTriangle,
  HelpCircle,
  Loader2,
  ExternalLink,
} from 'lucide-react';
import type { ArtifactLane, ArtifactVersion, SessionState } from '../../shared/types';

export interface ShowClientModalProps {
  open: boolean;
  onClose: () => void;
  session: SessionState;
}

interface FollowUpEmailData {
  subject: string;
  body: string;
  openQuestions: string[];
  contradictionNotes: string[];
  isFallback?: boolean;
}

const LANE_TABS: { lane: ArtifactLane; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { lane: 'html', label: 'Interactive Prototype', icon: Layout },
  { lane: 'arch', label: 'System Architecture', icon: Network },
  { lane: 'slides', label: 'Executive Deck', icon: Presentation },
];

function getLatestArtifact(session: SessionState, lane: ArtifactLane): ArtifactVersion | null {
  const list = session.artifacts?.[lane];
  if (!list || list.length === 0) return null;
  return list[list.length - 1];
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function buildLocalFallbackEmail(session: SessionState): FollowUpEmailData {
  const requirements = session.specs.filter((s) => s.category === 'requirement');
  const constraints = session.specs.filter((s) => s.category === 'constraint');
  const openQuestions = session.specs
    .filter((s) => s.category === 'open_question')
    .map((s) => `${s.title}: ${s.detail}`);
  const contradictionNotes = session.contradictions.map(
    (c) => `${c.title} — ${c.explanation}`
  );
  const shareUrl = `${window.location.origin}/share/${session.id}`;

  const reqBullets =
    requirements.length > 0
      ? requirements.slice(0, 6).map((r) => `- ${r.title}: ${r.detail}`).join('\n')
      : '- Core interactive workflow and dashboard captured from our call';

  const constraintBullets =
    constraints.length > 0
      ? `\nKey Constraints Noted:\n${constraints.slice(0, 4).map((c) => `- ${c.title}: ${c.detail}`).join('\n')}\n`
      : '';

  const body = `Hi team,

Thank you for the productive discovery session today on ${session.title}.

As promised, we put together a live interactive prototype, system architecture diagram, and executive overview reflecting what we discussed. You can explore and click through everything directly here:
${shareUrl}

Summary of Core Requirements Captured:
${reqBullets}
${constraintBullets}
Please review the interactive link and let us know if anything should be adjusted ahead of our next working session.

Best regards,
Forward Deployed Engineering Team`;

  return {
    subject: `Follow-Up & Interactive Prototype: ${session.title}`,
    body,
    openQuestions,
    contradictionNotes,
    isFallback: true,
  };
}

function normalizeEmailResponse(raw: unknown, session: SessionState): FollowUpEmailData {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const nested = (obj.email && typeof obj.email === 'object' ? obj.email : obj) as Record<string, unknown>;

  const subject =
    typeof nested.subject === 'string' && nested.subject.trim()
      ? nested.subject.trim()
      : `Follow-Up & Interactive Prototype: ${session.title}`;

  const body =
    typeof nested.body === 'string' && nested.body.trim()
      ? nested.body.trim()
      : buildLocalFallbackEmail(session).body;

  const rawQuestions = nested.openQuestions ?? nested.open_questions ?? obj.openQuestions ?? [];
  const openQuestions = Array.isArray(rawQuestions)
    ? rawQuestions.map((q) => (typeof q === 'string' ? q : JSON.stringify(q))).filter(Boolean)
    : [];

  const rawContradictions =
    nested.contradictionNotes ??
    nested.contradictions ??
    nested.contradiction_notes ??
    obj.contradictionNotes ??
    [];
  const contradictionNotes = Array.isArray(rawContradictions)
    ? rawContradictions
        .map((c) => {
          if (typeof c === 'string') return c;
          if (c && typeof c === 'object') {
            const rec = c as Record<string, unknown>;
            if (typeof rec.title === 'string' && typeof rec.explanation === 'string') {
              return `${rec.title}: ${rec.explanation}`;
            }
            if (typeof rec.note === 'string') return rec.note;
          }
          return '';
        })
        .filter(Boolean)
    : [];

  return {
    subject,
    body,
    openQuestions,
    contradictionNotes,
    isFallback: false,
  };
}

export const ShowClientModal: React.FC<ShowClientModalProps> = ({ open, onClose, session }) => {
  const [activeLane, setActiveLane] = useState<ArtifactLane>('html');
  const [linkCopied, setLinkCopied] = useState(false);

  const [emailDrawerOpen, setEmailDrawerOpen] = useState(false);
  const [emailLoading, setEmailLoading] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [emailData, setEmailData] = useState<FollowUpEmailData | null>(null);
  const [emailCopied, setEmailCopied] = useState(false);

  // Pick the first lane that has an artifact when opening
  useEffect(() => {
    if (!open) return;
    if (getLatestArtifact(session, activeLane)) return;
    const firstAvailable = LANE_TABS.find((t) => getLatestArtifact(session, t.lane));
    if (firstAvailable) {
      setActiveLane(firstAvailable.lane);
    }
  }, [open, session, activeLane]);

  // Escape key handler
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (emailDrawerOpen) {
          setEmailDrawerOpen(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, emailDrawerOpen, onClose]);

  const shareUrl = useMemo(
    () => `${window.location.origin}/share/${session.id}`,
    [session.id]
  );

  const activeArtifact = getLatestArtifact(session, activeLane);

  const handleCopyLink = useCallback(async () => {
    const ok = await copyTextToClipboard(shareUrl);
    if (ok) {
      setLinkCopied(true);
      window.setTimeout(() => setLinkCopied(false), 2200);
    }
  }, [shareUrl]);

  const fetchFollowUpEmail = useCallback(async () => {
    setEmailLoading(true);
    setEmailError(null);
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(session.id)}/email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shareUrl }),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const json = await res.json();
      setEmailData(normalizeEmailResponse(json, session));
    } catch {
      // Graceful fallback draft so presentation never breaks
      setEmailData(buildLocalFallbackEmail(session));
      setEmailError('Generated local draft from captured session specs.');
    } finally {
      setEmailLoading(false);
    }
  }, [session, shareUrl]);

  const handleOpenEmailDrawer = useCallback(() => {
    setEmailDrawerOpen(true);
    if (!emailData && !emailLoading) {
      void fetchFollowUpEmail();
    }
  }, [emailData, emailLoading, fetchFollowUpEmail]);

  const handleCopyEmail = useCallback(async () => {
    if (!emailData) return;
    const parts = [`Subject: ${emailData.subject}`, '', emailData.body];
    if (emailData.openQuestions.length > 0 && !emailData.body.includes(emailData.openQuestions[0])) {
      parts.push('', 'Open Questions to Confirm:');
      emailData.openQuestions.forEach((q) => parts.push(`- ${q}`));
    }
    if (
      emailData.contradictionNotes.length > 0 &&
      !emailData.body.includes(emailData.contradictionNotes[0])
    ) {
      parts.push('', 'Items to Align On:');
      emailData.contradictionNotes.forEach((c) => parts.push(`- ${c}`));
    }
    const ok = await copyTextToClipboard(parts.join('\n'));
    if (ok) {
      setEmailCopied(true);
      window.setTimeout(() => setEmailCopied(false), 2200);
    }
  }, [emailData]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#090B10] text-slate-100 flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-label="Client Presentation Mode"
    >
      {/* Clean Client-Ready Top Bar */}
      <header className="h-14 shrink-0 border-b border-white/10 bg-[#0D1017]/95 backdrop-blur-md px-4 sm:px-6 flex items-center justify-between gap-4">
        {/* Project Title */}
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-500/25 to-emerald-500/20 border border-indigo-400/30 flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4 text-indigo-300" />
          </div>
          <div className="min-w-0">
            <h1 className="text-sm font-semibold text-white truncate">
              {session.title || 'Client Deliverable'}
            </h1>
            <p className="text-[11px] text-slate-400 truncate">
              Live Interactive Deliverable
              {activeArtifact ? ` · ${activeArtifact.label}` : ''}
            </p>
          </div>
        </div>

        {/* Deliverable Switcher Tabs */}
        <nav
          className="hidden md:flex items-center gap-1 p-1 rounded-xl bg-white/[0.04] border border-white/10"
          aria-label="Deliverable switcher"
        >
          {LANE_TABS.map(({ lane, label, icon: Icon }) => {
            const artifact = getLatestArtifact(session, lane);
            const isActive = activeLane === lane;
            return (
              <button
                key={lane}
                type="button"
                onClick={() => setActiveLane(lane)}
                className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                  isActive
                    ? 'bg-indigo-500/20 text-white border border-indigo-400/40 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.04] border border-transparent'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
                {artifact && (
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      isActive ? 'bg-emerald-400' : 'bg-emerald-500/50'
                    }`}
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Actions */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleCopyLink}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-all cursor-pointer ${
              linkCopied
                ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200'
                : 'bg-white/[0.05] hover:bg-white/[0.1] border-white/10 text-slate-200'
            }`}
          >
            {linkCopied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                <span>Copied!</span>
              </>
            ) : (
              <>
                <Link2 className="w-3.5 h-3.5 text-slate-300" />
                <span className="hidden sm:inline">Copy Shareable Link</span>
                <span className="sm:hidden">Share</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleOpenEmailDrawer}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-indigo-500 hover:bg-indigo-400 text-white shadow-sm shadow-indigo-500/20 transition-all cursor-pointer"
          >
            <Mail className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Follow-Up Email</span>
            <span className="sm:hidden">Email</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/[0.04] hover:bg-white/[0.1] border border-white/10 text-slate-300 hover:text-white transition-all cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Exit Presentation</span>
          </button>
        </div>
      </header>

      {/* Mobile Tab Bar */}
      <div className="flex md:hidden items-center gap-1 px-3 py-2 border-b border-white/10 bg-[#0B0E14] overflow-x-auto">
        {LANE_TABS.map(({ lane, label, icon: Icon }) => {
          const isActive = activeLane === lane;
          return (
            <button
              key={lane}
              type="button"
              onClick={() => setActiveLane(lane)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-all ${
                isActive
                  ? 'bg-indigo-500/20 text-white border border-indigo-400/40'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
            </button>
          );
        })}
      </div>

      {/* Main Artifact Presentation Stage */}
      <main className="relative flex-1 min-h-0 bg-[#090B10]">
        {activeArtifact ? (
          <iframe
            key={`${activeLane}-${activeArtifact.id}`}
            title={`${session.title} — ${activeLane}`}
            srcDoc={activeArtifact.html}
            sandbox="allow-scripts allow-modals"
            className="w-full h-full border-0 bg-white"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center p-8">
            <div className="max-w-md text-center space-y-4">
              <div className="w-12 h-12 mx-auto rounded-2xl bg-white/[0.04] border border-white/10 flex items-center justify-center">
                <Sparkles className="w-6 h-6 text-indigo-400" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-base font-semibold text-white">
                  {LANE_TABS.find((t) => t.lane === activeLane)?.label} Not Ready Yet
                </h2>
                <p className="text-sm text-slate-400">
                  This view will appear here automatically as soon as the first version is committed.
                </p>
              </div>
              <div className="flex items-center justify-center gap-2 pt-2">
                {LANE_TABS.filter((t) => t.lane !== activeLane && getLatestArtifact(session, t.lane)).map(
                  ({ lane, label }) => (
                    <button
                      key={lane}
                      type="button"
                      onClick={() => setActiveLane(lane)}
                      className="px-3.5 py-2 rounded-lg text-xs font-medium bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/30 text-indigo-200 transition-colors cursor-pointer"
                    >
                      View {label}
                    </button>
                  )
                )}
              </div>
            </div>
          </div>
        )}

        {/* Follow-Up Email Slide-Over Drawer */}
        {emailDrawerOpen && (
          <div className="fixed inset-0 z-50 flex justify-end">
            {/* Backdrop */}
            <div
              className="absolute inset-0 bg-black/60 backdrop-blur-xs"
              onClick={() => setEmailDrawerOpen(false)}
            />

            {/* Drawer Panel */}
            <aside
              className="relative z-10 w-full max-w-xl h-full bg-[#0E121B] border-l border-white/10 shadow-2xl flex flex-col"
              aria-label="Follow-Up Email Drawer"
            >
              {/* Drawer Header */}
              <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center">
                    <Mail className="w-4 h-4 text-indigo-300" />
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-white">Client Follow-Up Email</h2>
                    <p className="text-[11px] text-slate-400">
                      Ready to send before you hang up
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void fetchFollowUpEmail()}
                    disabled={emailLoading}
                    title="Regenerate email"
                    className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] disabled:opacity-40 transition-colors cursor-pointer"
                  >
                    <RefreshCw className={`w-4 h-4 ${emailLoading ? 'animate-spin' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setEmailDrawerOpen(false)}
                    className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Drawer Body */}
              <div className="flex-1 overflow-y-auto p-5 space-y-5">
                {emailLoading ? (
                  <div className="h-64 flex flex-col items-center justify-center gap-3 text-slate-400">
                    <Loader2 className="w-6 h-6 text-indigo-400 animate-spin" />
                    <p className="text-sm">Drafting tailored follow-up email...</p>
                  </div>
                ) : emailData ? (
                  <>
                    {emailError && (
                      <div className="px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-400/25 text-xs text-amber-200">
                        {emailError}
                      </div>
                    )}

                    {/* Subject */}
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Subject
                      </label>
                      <div className="px-3.5 py-2.5 rounded-xl bg-white/[0.04] border border-white/10 text-sm font-medium text-white">
                        {emailData.subject}
                      </div>
                    </div>

                    {/* Body */}
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Message Body
                      </label>
                      <div className="px-4 py-3.5 rounded-xl bg-white/[0.03] border border-white/10 text-sm leading-relaxed text-slate-200 whitespace-pre-wrap font-sans">
                        {emailData.body}
                      </div>
                    </div>

                    {/* Open Questions */}
                    {emailData.openQuestions.length > 0 && (
                      <div className="space-y-2">
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-sky-300">
                          <HelpCircle className="w-3.5 h-3.5" />
                          <span>Open Questions ({emailData.openQuestions.length})</span>
                        </div>
                        <ul className="space-y-2">
                          {emailData.openQuestions.map((q, idx) => (
                            <li
                              key={idx}
                              className="px-3.5 py-2.5 rounded-xl bg-sky-500/[0.07] border border-sky-400/20 text-xs leading-relaxed text-slate-200"
                            >
                              {q}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {/* Contradiction / Alignment Notes */}
                    {emailData.contradictionNotes.length > 0 && (
                      <div className="space-y-2">
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-300">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          <span>Alignment & Contradiction Notes ({emailData.contradictionNotes.length})</span>
                        </div>
                        <ul className="space-y-2">
                          {emailData.contradictionNotes.map((note, idx) => (
                            <li
                              key={idx}
                              className="px-3.5 py-2.5 rounded-xl bg-amber-500/[0.08] border border-amber-400/25 text-xs leading-relaxed text-amber-100"
                            >
                              {note}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {/* Included Share Link Preview */}
                    <div className="px-3.5 py-2.5 rounded-xl bg-white/[0.03] border border-white/10 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-[11px] text-slate-400">Shareable Client Link</p>
                        <p className="text-xs text-indigo-300 truncate">{shareUrl}</p>
                      </div>
                      <a
                        href={shareUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] shrink-0"
                        title="Open share page in new tab"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  </>
                ) : null}
              </div>

              {/* Drawer Footer */}
              <div className="px-5 py-4 border-t border-white/10 bg-[#0B0E16] flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setEmailDrawerOpen(false)}
                  className="px-3.5 py-2 rounded-lg text-xs font-medium text-slate-300 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={handleCopyEmail}
                  disabled={!emailData || emailLoading}
                  className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-all cursor-pointer disabled:opacity-40 ${
                    emailCopied
                      ? 'bg-emerald-500 text-slate-950'
                      : 'bg-indigo-500 hover:bg-indigo-400 text-white shadow-sm shadow-indigo-500/25'
                  }`}
                >
                  {emailCopied ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>Copied Email!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Email</span>
                    </>
                  )}
                </button>
              </div>
            </aside>
          </div>
        )}
      </main>
    </div>
  );
};

export default ShowClientModal;
