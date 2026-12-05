import React, { useEffect, useRef, useState } from 'react';
import {
  AudioLines,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Mic,
  PhoneCall,
  Presentation,
  Radio,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import type { SessionState } from '../../shared/types';

export interface TopBarProps {
  mode: 'sample' | 'roleplay' | 'mic';
  onModeChange: (m: 'sample' | 'roleplay' | 'mic') => void;
  session: SessionState | null;
  connected: boolean;
  onShowClient: () => void;
  onReset: () => void;
  onSaveApiKey: (key: string) => Promise<boolean>;
}

const MODES: Array<{
  id: 'sample' | 'roleplay' | 'mic';
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'sample', label: 'Sample Call (2.5m)', icon: PhoneCall },
  { id: 'roleplay', label: 'Live Roleplay (Voice)', icon: Radio },
  { id: 'mic', label: 'Live Mic', icon: Mic },
];

export const TopBar: React.FC<TopBarProps> = ({
  mode,
  onModeChange,
  session,
  connected,
  onShowClient,
  onReset,
  onSaveApiKey,
}) => {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<'idle' | 'saved' | 'error'>('idle');
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const epoch = session?.epoch ?? 0;
  const geminiConfigured = session?.geminiConfigured ?? false;

  const htmlVersions = session?.artifacts?.html ?? [];
  const totalVersions =
    htmlVersions.length +
    (session?.artifacts?.arch?.length ?? 0) +
    (session?.artifacts?.slides?.length ?? 0);
  const hasPrototype = totalVersions > 0;
  const latestHtmlLabel =
    htmlVersions.length > 0 ? htmlVersions[htmlVersions.length - 1].label : null;

  useEffect(() => {
    if (!popoverOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(event.target as Node)) {
        setPopoverOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [popoverOpen]);

  const handleSubmitKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = apiKeyInput.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    setSaveFeedback('idle');
    try {
      const ok = await onSaveApiKey(trimmed);
      if (ok) {
        setSaveFeedback('saved');
        setApiKeyInput('');
        setTimeout(() => {
          setPopoverOpen(false);
          setSaveFeedback('idle');
        }, 800);
      } else {
        setSaveFeedback('error');
      }
    } catch {
      setSaveFeedback('error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <header className="sticky top-0 z-40 h-14 w-full bg-[#0D1017]/95 backdrop-blur-md border-b border-white/10 px-4 flex items-center justify-between gap-3 select-none">
      {/* Left: Brand Mark */}
      <div className="flex items-center gap-2.5 min-w-0 shrink-0">
        <div className="relative flex items-center justify-center w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-500/25 via-cyan-500/20 to-emerald-500/25 border border-indigo-400/30 shadow-[0_0_16px_rgba(99,102,241,0.2)]">
          <AudioLines className="w-4 h-4 text-cyan-300" />
          {connected && (
            <span
              className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-emerald-400 ring-2 ring-[#0D1017] animate-pulse"
              title="Live stream connected"
            />
          )}
        </div>
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-sm font-semibold tracking-tight text-white whitespace-nowrap">
            Before You Hang Up
          </span>
          <span className="hidden xl:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-indigo-500/15 text-indigo-300 border border-indigo-400/25 whitespace-nowrap">
            <Sparkles className="w-3 h-3 text-indigo-400" />
            Gemini 4 FDE Teammate
          </span>
        </div>
      </div>

      {/* Center: Segmented Mode Switcher */}
      <nav
        aria-label="Session Mode"
        className="flex items-center p-1 rounded-xl bg-white/[0.04] border border-white/10 shrink-0"
      >
        {MODES.map((m) => {
          const Icon = m.icon;
          const active = mode === m.id;
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => onModeChange(m.id)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-all whitespace-nowrap cursor-pointer ${
                active
                  ? 'bg-indigo-500/25 text-white border border-indigo-400/40 shadow-[0_0_12px_rgba(99,102,241,0.22)]'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.04] border border-transparent'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 ${active ? 'text-cyan-300' : 'text-slate-500'}`} />
              <span>{m.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Right: Status Pill + Reset + Show Client */}
      <div className="flex items-center gap-2 shrink-0">
        {/* Status Pill & API Key Popover */}
        <div className="relative" ref={popoverRef}>
          <button
            type="button"
            onClick={() => {
              setPopoverOpen((prev) => !prev);
              setSaveFeedback('idle');
            }}
            title="Click to configure GEMINI_API_KEY"
            className="flex items-center gap-2 h-8 px-2.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-xs transition-colors cursor-pointer whitespace-nowrap"
          >
            <span className="font-mono text-[11px] font-semibold text-slate-300">
              Epoch #{epoch}
            </span>
            <span className="h-3 w-px bg-white/10" />
            <span className="flex items-center gap-1.5">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  geminiConfigured
                    ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]'
                    : 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.7)]'
                }`}
              />
              <span
                className={`font-medium ${
                  geminiConfigured ? 'text-emerald-300' : 'text-amber-300'
                }`}
              >
                {geminiConfigured ? 'Gemini Connected' : 'Local Fallback'}
              </span>
            </span>
            <KeyRound className="w-3 h-3 text-slate-500" />
          </button>

          {popoverOpen && (
            <div className="absolute right-0 mt-2 w-80 rounded-xl bg-[#131722] border border-white/15 shadow-2xl shadow-black/60 p-4 z-50">
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-indigo-400" />
                  <h3 className="text-xs font-semibold text-white">Gemini API Configuration</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setPopoverOpen(false)}
                  className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                  aria-label="Close popover"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <p className="text-[11px] text-slate-400 leading-relaxed mb-3">
                Paste your <code className="text-cyan-300 font-mono">GEMINI_API_KEY</code> to
                enable live Gemini reasoning and instant artifact synthesis.
              </p>

              <div className="flex items-center justify-between text-[11px] px-2.5 py-1.5 rounded-lg bg-white/[0.03] border border-white/10 mb-3">
                <span className="text-slate-400">Stream / Engine</span>
                <span className="flex items-center gap-2 font-medium">
                  <span className={connected ? 'text-emerald-400' : 'text-rose-400'}>
                    {connected ? 'SSE Live' : 'SSE Offline'}
                  </span>
                  <span className="text-slate-600">·</span>
                  <span className={geminiConfigured ? 'text-emerald-300' : 'text-amber-300'}>
                    {geminiConfigured ? 'Gemini Active' : 'Fallback'}
                  </span>
                </span>
              </div>

              <form onSubmit={handleSubmitKey} className="space-y-2.5">
                <div className="relative">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={apiKeyInput}
                    onChange={(e) => {
                      setApiKeyInput(e.target.value);
                      if (saveFeedback !== 'idle') setSaveFeedback('idle');
                    }}
                    placeholder="AIzaSy..."
                    autoFocus
                    className="w-full h-9 pl-3 pr-9 rounded-lg bg-[#0B0E14] border border-white/15 focus:border-indigo-400 focus:outline-none text-xs font-mono text-white placeholder:text-slate-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((s) => !s)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-300 cursor-pointer"
                    aria-label={showKey ? 'Hide API key' : 'Show API key'}
                  >
                    {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>

                {saveFeedback === 'error' && (
                  <p className="text-[11px] text-rose-400">
                    Could not validate or save API key. Please check the key and try again.
                  </p>
                )}
                {saveFeedback === 'saved' && (
                  <p className="text-[11px] text-emerald-400 flex items-center gap-1">
                    <Check className="w-3.5 h-3.5" />
                    API key saved — Gemini connected!
                  </p>
                )}

                <button
                  type="submit"
                  disabled={!apiKeyInput.trim() || saving}
                  className="w-full h-8 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed text-xs font-medium text-white transition-colors cursor-pointer"
                >
                  {saving ? 'Connecting...' : 'Save & Connect Key'}
                </button>
              </form>
            </div>
          )}
        </div>

        {/* Reset Button */}
        <button
          type="button"
          onClick={onReset}
          title="Reset session"
          className="flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/10 text-xs font-medium text-slate-300 hover:text-white transition-colors cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5 text-slate-400" />
          <span className="hidden lg:inline">Reset</span>
        </button>

        {/* Prominent Show Client Button */}
        <button
          type="button"
          onClick={onShowClient}
          disabled={!hasPrototype}
          title={
            hasPrototype
              ? 'Open clean client-ready presentation view'
              : 'Waiting for the first prototype version to build'
          }
          className={`flex items-center gap-1.5 h-8 px-3.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap ${
            hasPrototype
              ? 'bg-gradient-to-r from-indigo-500 via-indigo-500 to-emerald-500 hover:from-indigo-400 hover:to-emerald-400 text-white shadow-[0_0_18px_rgba(99,102,241,0.35)] hover:shadow-[0_0_22px_rgba(16,185,129,0.4)] cursor-pointer'
              : 'bg-white/[0.05] text-slate-500 border border-white/10 cursor-not-allowed'
          }`}
        >
          <Presentation className="w-3.5 h-3.5" />
          <span>Show Client</span>
          {latestHtmlLabel && (
            <span className="ml-0.5 px-1.5 py-0.2 rounded bg-black/25 font-mono text-[10px] text-emerald-200">
              {latestHtmlLabel}
            </span>
          )}
        </button>
      </div>
    </header>
  );
};

export default TopBar;
