import React, { useEffect, useState, useCallback } from 'react';
import {
  Sparkles,
  Layout,
  Network,
  Presentation,
  Link2,
  Check,
  Loader2,
  FileWarning,
  ArrowLeft,
  RefreshCw,
} from 'lucide-react';
import type { ArtifactLane, ArtifactVersion, SessionState } from '../../shared/types';

export interface SharePageProps {
  sessionId: string;
}

const SHARE_TABS: { lane: ArtifactLane; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { lane: 'html', label: 'Interactive Prototype', icon: Layout },
  { lane: 'arch', label: 'Architecture', icon: Network },
  { lane: 'slides', label: 'Pitch Slides', icon: Presentation },
];

function getLatestArtifact(session: SessionState | null, lane: ArtifactLane): ArtifactVersion | null {
  if (!session?.artifacts?.[lane]?.length) return null;
  const list = session.artifacts[lane];
  return list[list.length - 1];
}

export const SharePage: React.FC<SharePageProps> = ({ sessionId }) => {
  const [session, setSession] = useState<SessionState | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeLane, setActiveLane] = useState<ArtifactLane>('html');
  const [copied, setCopied] = useState(false);

  const loadSession = useCallback(async () => {
    setLoading(true);
    setNotFound(false);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`);
      if (res.status === 404) {
        setNotFound(true);
        setSession(null);
        return;
      }
      if (!res.ok) {
        throw new Error(`Failed to load shared prototype (HTTP ${res.status})`);
      }
      const data = await res.json();
      const loaded: SessionState | null = data?.session ?? (data?.id ? data : null);
      if (!loaded) {
        setNotFound(true);
        setSession(null);
        return;
      }
      setSession(loaded);

      // Select first lane that has a committed artifact
      const firstAvailable = SHARE_TABS.find((t) => loaded.artifacts?.[t.lane]?.length);
      if (firstAvailable) {
        setActiveLane(firstAvailable.lane);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach server.');
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    void loadSession();
  }, [loadSession]);

  const handleCopyLink = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  }, []);

  if (loading) {
    return (
      <div className="h-screen w-screen bg-[#090B10] text-slate-100 flex flex-col items-center justify-center p-6">
        <div className="flex flex-col items-center gap-4 text-center">
          <div className="w-12 h-12 rounded-2xl bg-indigo-500/15 border border-indigo-400/30 flex items-center justify-center">
            <Loader2 className="w-6 h-6 text-indigo-400 animate-spin" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-medium text-white">Loading shared prototype...</p>
            <p className="text-xs text-slate-400">Session {sessionId}</p>
          </div>
        </div>
      </div>
    );
  }

  if (notFound || errorMsg || !session) {
    return (
      <div className="h-screen w-screen bg-[#090B10] text-slate-100 flex flex-col items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl bg-[#0F131D] border border-white/10 p-7 text-center space-y-5 shadow-2xl">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center">
            <FileWarning className="w-6 h-6 text-amber-300" />
          </div>
          <div className="space-y-2">
            <h1 className="text-lg font-semibold text-white">
              {notFound ? 'Shared Prototype Not Found' : 'Unable to Load Prototype'}
            </h1>
            <p className="text-sm text-slate-400 leading-relaxed">
              {notFound
                ? `We couldn't find an active session with ID "${sessionId}". It may have expired or been reset on the server.`
                : errorMsg || 'Something went wrong while loading this shared view.'}
            </p>
          </div>
          <div className="flex items-center justify-center gap-2.5 pt-1">
            <a
              href="/"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-indigo-500 hover:bg-indigo-400 text-white transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Open Workspace</span>
            </a>
            <button
              type="button"
              onClick={() => void loadSession()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-slate-200 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const activeArtifact = getLatestArtifact(session, activeLane);

  return (
    <div className="h-screen w-screen bg-[#090B10] text-slate-100 flex flex-col overflow-hidden">
      {/* Branded Public Client Top Bar */}
      <header className="h-14 shrink-0 border-b border-white/10 bg-[#0D1017]/95 backdrop-blur-md px-4 sm:px-6 flex items-center justify-between gap-4">
        {/* Brand + Project Title */}
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-500/25 to-emerald-500/20 border border-indigo-400/30 flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4 text-indigo-300" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-semibold text-white truncate">
                {session.title || 'Interactive Deliverable'}
              </h1>
              <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium bg-indigo-500/15 text-indigo-300 border border-indigo-400/25 shrink-0">
                Before You Hang Up
              </span>
            </div>
            <p className="text-[11px] text-slate-400 truncate">
              Client Preview
              {activeArtifact ? ` · ${activeArtifact.label}` : ''}
            </p>
          </div>
        </div>

        {/* Switcher Tabs */}
        <nav
          className="hidden md:flex items-center gap-1 p-1 rounded-xl bg-white/[0.04] border border-white/10"
          aria-label="Deliverable tabs"
        >
          {SHARE_TABS.map(({ lane, label, icon: Icon }) => {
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

        {/* Right Actions */}
        <div className="flex items-center gap-2 shrink-0">
          {activeArtifact && (
            <span className="hidden sm:inline-flex items-center px-2.5 py-1 rounded-md text-[11px] font-mono bg-white/[0.04] border border-white/10 text-slate-300">
              {activeArtifact.label}
            </span>
          )}
          <button
            type="button"
            onClick={handleCopyLink}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-all cursor-pointer ${
              copied
                ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200'
                : 'bg-white/[0.05] hover:bg-white/[0.1] border-white/10 text-slate-200'
            }`}
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                <span>Copied!</span>
              </>
            ) : (
              <>
                <Link2 className="w-3.5 h-3.5 text-slate-300" />
                <span className="hidden sm:inline">Copy Link</span>
              </>
            )}
          </button>
        </div>
      </header>

      {/* Mobile Tab Bar */}
      <div className="flex md:hidden items-center gap-1 px-3 py-2 border-b border-white/10 bg-[#0B0E14] overflow-x-auto">
        {SHARE_TABS.map(({ lane, label, icon: Icon }) => {
          const isActive = activeLane === lane;
          return (
            <button
              key={lane}
              type="button"
              onClick={() => setActiveLane(lane)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap ${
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

      {/* Full-Height Interactive Artifact Frame */}
      <main className="flex-1 min-h-0 bg-[#090B10]">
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
                  No {SHARE_TABS.find((t) => t.lane === activeLane)?.label} Available Yet
                </h2>
                <p className="text-sm text-slate-400">
                  Switch to another tab above or refresh once the deliverable is published.
                </p>
              </div>
              <div className="flex items-center justify-center gap-2 pt-2">
                {SHARE_TABS.filter((t) => t.lane !== activeLane && getLatestArtifact(session, t.lane)).map(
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
      </main>
    </div>
  );
};

export default SharePage;
