import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  Mic,
  MicOff,
  Radio,
  Send,
  Square,
  Play,
  Volume2,
  UserCheck,
  Building2,
  Sparkles,
  Wifi,
  WifiOff,
  MessageSquare,
  AlertCircle,
} from 'lucide-react';
import type { SessionState, SpeakerRole, TranscriptSegment } from '../../shared/types';

export interface RoleplayPanelProps {
  mode: 'roleplay' | 'mic';
  session: SessionState | null;
  onUtterance: (seg: Omit<TranscriptSegment, 'id'>) => void;
  onLiveAudioReady: (blobUrl: string) => void;
}

interface RoleplayScenario {
  id: string;
  name: string;
  role: string;
  company: string;
  brief: string;
}

const FALLBACK_SCENARIOS: RoleplayScenario[] = [
  {
    id: 'healthcare-intake',
    name: 'Dr. Elena Rostova',
    role: 'VP of Clinical Operations',
    company: 'Meridian Health',
    brief:
      'Needs a patient intake & triage portal with EHR sync and fast nurse shift-handoff summaries.',
  },
  {
    id: 'fintech-treasury',
    name: 'Marcus Vance',
    role: 'Head of Treasury',
    company: 'Apex Ledger',
    brief:
      'Wants a multi-currency liquidity dashboard and real-time wire approval workflow for CFO sign-off.',
  },
  {
    id: 'logistics-tower',
    name: 'Priya Nair',
    role: 'Director of Fleet Ops',
    company: 'Stratos Freight',
    brief:
      'Looking for a live dispatch control tower with cold-chain telemetry alerts and route exception triage.',
  },
];

function normalizeScenarios(raw: unknown): RoleplayScenario[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as Record<string, unknown>).scenarios)
      ? ((raw as Record<string, unknown>).scenarios as unknown[])
      : [];

  const parsed: RoleplayScenario[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : '';
    if (!id) continue;
    const name =
      (typeof rec.name === 'string' && rec.name) ||
      (typeof rec.personaName === 'string' && rec.personaName) ||
      (typeof rec.title === 'string' && rec.title) ||
      'Client Stakeholder';
    const role =
      (typeof rec.role === 'string' && rec.role) ||
      (typeof rec.personaRole === 'string' && rec.personaRole) ||
      'Executive Sponsor';
    const company =
      (typeof rec.company === 'string' && rec.company) ||
      (typeof rec.org === 'string' && rec.org) ||
      '';
    const brief =
      (typeof rec.brief === 'string' && rec.brief) ||
      (typeof rec.engineerBrief === 'string' && rec.engineerBrief) ||
      (typeof rec.description === 'string' && rec.description) ||
      'Discovery call with client stakeholder to scope requirements and prototype live.';
    // Intentionally omit any hidden/planted contradiction fields
    parsed.push({ id, name, role, company, brief });
  }

  return parsed.length > 0 ? parsed : FALLBACK_SCENARIOS;
}

function downsampleTo16kInt16(float32: Float32Array, inputSampleRate: number): Int16Array {
  const targetRate = 16000;
  if (inputSampleRate === targetRate) {
    const out = new Int16Array(float32.length);
    for (let i = 0; i < float32.length; i++) {
      const s = Math.max(-1, Math.min(1, float32[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }

  const ratio = inputSampleRate / targetRate;
  const newLength = Math.max(1, Math.round(float32.length / ratio));
  const out = new Int16Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;

  while (offsetResult < newLength) {
    const nextOffsetBuffer = Math.min(float32.length, Math.round((offsetResult + 1) * ratio));
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
      accum += float32[i];
      count++;
    }
    const avg = count > 0 ? accum / count : 0;
    const clamped = Math.max(-1, Math.min(1, avg));
    out[offsetResult] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }

  return out;
}

function int16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToInt16(b64: string): Int16Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
}

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}
interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}
interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}
interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export const RoleplayPanel: React.FC<RoleplayPanelProps> = ({
  mode,
  session,
  onUtterance,
  onLiveAudioReady,
}) => {
  const [scenarios, setScenarios] = useState<RoleplayScenario[]>(FALLBACK_SCENARIOS);
  const [selectedScenarioId, setSelectedScenarioId] = useState<string>(FALLBACK_SCENARIOS[0].id);

  const [isLive, setIsLive] = useState(false);
  const [wsState, setWsState] = useState<'disconnected' | 'connecting' | 'connected'>('disconnected');
  const [micActive, setMicActive] = useState(false);
  const [micMuted, setMicMuted] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [aiSpeaking, setAiSpeaking] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);

  // Mic-only speaker selector & interim preview
  const [micSpeaker, setMicSpeaker] = useState<SpeakerRole>('client');
  const [interimText, setInterimText] = useState('');

  // No-mic fallback input
  const [textInput, setTextInput] = useState('');

  // Refs for audio & WS resources
  const wsRef = useRef<WebSocket | null>(null);
  const captureCtxRef = useRef<AudioContext | null>(null);
  const playbackCtxRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordMixDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const nextPlayTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const sessionStartRef = useRef<number>(0);
  const lastTurnEndMsRef = useRef<number>(0);
  const blobUrlRef = useRef<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const micMutedRef = useRef<boolean>(false);
  const micSpeakerRef = useRef<SpeakerRole>('client');
  const isLiveRef = useRef<boolean>(false);

  micMutedRef.current = micMuted;
  micSpeakerRef.current = micSpeaker;
  isLiveRef.current = isLive;

  // Fetch scenarios from API with graceful fallback
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/roleplay/scenarios');
        if (!res.ok) return;
        const json = await res.json();
        if (cancelled) return;
        const normalized = normalizeScenarios(json);
        setScenarios(normalized);
        setSelectedScenarioId((prev) =>
          normalized.some((s) => s.id === prev) ? prev : normalized[0].id
        );
      } catch {
        // Keep FALLBACK_SCENARIOS
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Elapsed session clock while live
  useEffect(() => {
    if (!isLive) return;
    const interval = window.setInterval(() => {
      if (sessionStartRef.current > 0) {
        setElapsedMs(Date.now() - sessionStartRef.current);
      }
    }, 500);
    return () => window.clearInterval(interval);
  }, [isLive]);

  const stopQueuedPlayback = useCallback(() => {
    activeSourcesRef.current.forEach((src) => {
      try {
        src.stop();
      } catch {
        // Already stopped
      }
    });
    activeSourcesRef.current.clear();
    nextPlayTimeRef.current = 0;
    setAiSpeaking(false);
  }, []);

  const enqueuePcmPlayback = useCallback((base64Pcm: string, sampleRate = 24000) => {
    let ctx = playbackCtxRef.current;
    if (!ctx || ctx.state === 'closed') {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      ctx = new AudioCtx({ sampleRate });
      playbackCtxRef.current = ctx;
      nextPlayTimeRef.current = 0;
    }
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const int16 = base64ToInt16(base64Pcm);
    if (int16.length === 0) return;

    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) {
      float32[i] = int16[i] / 32768;
    }

    const audioBuffer = ctx.createBuffer(1, float32.length, sampleRate);
    audioBuffer.copyToChannel(float32, 0);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(ctx.destination);

    // Also route AI voice into mixed recorder bus if available
    if (recordMixDestRef.current && recordMixDestRef.current.context === ctx) {
      source.connect(recordMixDestRef.current);
    }

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.015, nextPlayTimeRef.current);
    nextPlayTimeRef.current = startAt + audioBuffer.duration;

    activeSourcesRef.current.add(source);
    setAiSpeaking(true);
    source.onended = () => {
      activeSourcesRef.current.delete(source);
      if (activeSourcesRef.current.size === 0) {
        setAiSpeaking(false);
      }
    };
    source.start(startAt);
  }, []);

  const stopSession = useCallback(() => {
    setIsLive(false);
    isLiveRef.current = false;
    setWsState('disconnected');
    setMicActive(false);
    setMicLevel(0);
    setInterimText('');
    stopQueuedPlayback();

    // Stop speech recognition if active
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {
        // Ignore
      }
      recognitionRef.current = null;
    }

    // Stop WebSocket
    if (wsRef.current) {
      try {
        if (wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'stop' }));
        }
        wsRef.current.close();
      } catch {
        // Ignore
      }
      wsRef.current = null;
    }

    // Stop MediaRecorder -> triggers onstop which emits onLiveAudioReady
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // Ignore
      }
    }
    mediaRecorderRef.current = null;

    // Disconnect capture processor
    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // Ignore
      }
      processorRef.current = null;
    }

    // Stop mic tracks
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }

    // Close AudioContexts
    if (captureCtxRef.current && captureCtxRef.current.state !== 'closed') {
      void captureCtxRef.current.close().catch(() => {});
      captureCtxRef.current = null;
    }
    if (playbackCtxRef.current && playbackCtxRef.current.state !== 'closed') {
      void playbackCtxRef.current.close().catch(() => {});
      playbackCtxRef.current = null;
    }
    recordMixDestRef.current = null;
  }, [stopQueuedPlayback]);

  // Cleanup on unmount or mode change
  useEffect(() => {
    return () => {
      stopSession();
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
    };
  }, [stopSession, mode]);

  const startMediaRecorder = useCallback(
    (stream: MediaStream) => {
      try {
        recordedChunksRef.current = [];
        const preferredTypes = [
          'audio/webm;codecs=opus',
          'audio/webm',
          'audio/mp4',
        ];
        const mimeType = preferredTypes.find(
          (t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t)
        );
        const recorder = mimeType
          ? new MediaRecorder(stream, { mimeType })
          : new MediaRecorder(stream);

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            recordedChunksRef.current.push(ev.data);
          }
        };

        recorder.onstop = () => {
          if (recordedChunksRef.current.length === 0) return;
          const blob = new Blob(recordedChunksRef.current, {
            type: recorder.mimeType || 'audio/webm',
          });
          if (blobUrlRef.current) {
            URL.revokeObjectURL(blobUrlRef.current);
          }
          const url = URL.createObjectURL(blob);
          blobUrlRef.current = url;
          onLiveAudioReady(url);
        };

        recorder.start(1000);
        mediaRecorderRef.current = recorder;
      } catch {
        // MediaRecorder unsupported in this environment
      }
    },
    [onLiveAudioReady]
  );

  const startMicCapture = useCallback(
    async (sendOverWs: boolean): Promise<boolean> => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        mediaStreamRef.current = stream;
        setMicActive(true);

        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

        // Playback & recording mix context
        const playbackCtx = new AudioCtx({ sampleRate: 24000 });
        playbackCtxRef.current = playbackCtx;
        const mixDest = playbackCtx.createMediaStreamDestination();
        recordMixDestRef.current = mixDest;

        // Route mic into the mixed recorder bus
        const micForMix = playbackCtx.createMediaStreamSource(stream);
        micForMix.connect(mixDest);
        startMediaRecorder(mixDest.stream);

        // Capture context for 16kHz PCM16 streaming + level meter
        const captureCtx = new AudioCtx({ sampleRate: 16000 });
        captureCtxRef.current = captureCtx;
        const source = captureCtx.createMediaStreamSource(stream);
        const processor = captureCtx.createScriptProcessor(4096, 1, 1);
        processorRef.current = processor;

        processor.onaudioprocess = (event) => {
          const input = event.inputBuffer.getChannelData(0);
          if (micMutedRef.current) {
            setMicLevel(0);
            return;
          }

          // Compute RMS level for visual feedback
          let sumSq = 0;
          for (let i = 0; i < input.length; i++) {
            sumSq += input[i] * input[i];
          }
          const rms = Math.sqrt(sumSq / input.length);
          setMicLevel(Math.min(1, rms * 5));

          if (sendOverWs && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
            const pcm16 = downsampleTo16kInt16(input, captureCtx.sampleRate);
            const base64 = int16ToBase64(pcm16);
            wsRef.current.send(
              JSON.stringify({
                type: 'audio',
                data: base64,
                mimeType: 'audio/pcm;rate=16000',
              })
            );
          }
        };

        source.connect(processor);
        // Connect to a zero-gain node so onaudioprocess fires without echoing mic to speakers
        const silentGain = captureCtx.createGain();
        silentGain.gain.value = 0;
        processor.connect(silentGain);
        silentGain.connect(captureCtx.destination);

        return true;
      } catch {
        setMicActive(false);
        return false;
      }
    },
    [startMediaRecorder]
  );

  const startWebSpeechForMicMode = useCallback(() => {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      setStatusMessage('Mic recording active. Use the input bar below if browser speech-to-text is unavailable.');
      return;
    }

    const recognition = new SpeechRec();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'en-US';

    let utteranceStartMs = Math.max(0, Date.now() - sessionStartRef.current);

    recognition.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const text = res[0]?.transcript?.trim() ?? '';
        if (!text) continue;
        if (res.isFinal) {
          const endMs = Math.max(utteranceStartMs + 600, Date.now() - sessionStartRef.current);
          const spk = micSpeakerRef.current;
          onUtterance({
            speaker: spk,
            speakerName: spk === 'client' ? 'Client' : 'Engineer (FDE)',
            text,
            startMs: utteranceStartMs,
            endMs,
            isFinal: true,
          });
          lastTurnEndMsRef.current = endMs;
          utteranceStartMs = endMs;
          setInterimText('');
        } else {
          interim += (interim ? ' ' : '') + text;
        }
      }
      if (interim) {
        setInterimText(interim);
      }
    };

    recognition.onerror = () => {
      // Non-fatal; user can still use text fallback
    };

    recognition.onend = () => {
      if (isLiveRef.current && mode === 'mic') {
        try {
          recognition.start();
        } catch {
          // Ignore restart errors
        }
      }
    };

    try {
      recognition.start();
      recognitionRef.current = recognition;
    } catch {
      // Ignore
    }
  }, [mode, onUtterance]);

  const startSession = useCallback(async () => {
    if (!session) {
      setErrorMessage('Create or select a session before starting.');
      return;
    }

    setErrorMessage(null);
    setStatusMessage(null);
    sessionStartRef.current = Date.now();
    lastTurnEndMsRef.current = 0;
    setElapsedMs(0);

    if (mode === 'mic') {
      setIsLive(true);
      isLiveRef.current = true;
      const gotMic = await startMicCapture(false);
      if (!gotMic) {
        setErrorMessage('Microphone permission denied. You can still type utterances below.');
        setIsLive(false);
        isLiveRef.current = false;
        return;
      }
      setStatusMessage('Listening via browser microphone...');
      startWebSpeechForMicMode();
      return;
    }

    // Roleplay mode: connect WebSocket + mic
    setWsState('connecting');
    setIsLive(true);
    isLiveRef.current = true;

    const gotMic = await startMicCapture(true);
    if (!gotMic) {
      setStatusMessage('Mic unavailable — connected in Text-to-Voice Roleplay mode.');
    }

    const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${wsProtocol}//${window.location.host}/ws/roleplay?sessionId=${encodeURIComponent(
      session.id
    )}&scenarioId=${encodeURIComponent(selectedScenarioId)}`;

    try {
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        setWsState('connected');
        setStatusMessage(
          gotMic
            ? 'Live with AI Client — speak naturally or type below.'
            : 'Connected to AI Client — type as Engineer below.'
        );
      };

      ws.onmessage = (event) => {
        if (typeof event.data !== 'string') return;
        try {
          const msg = JSON.parse(event.data) as Record<string, unknown>;
          const type = msg.type;

          if (type === 'audio' || type === 'audio_chunk') {
            const b64 = typeof msg.data === 'string' ? msg.data : '';
            const sampleRate = typeof msg.sampleRate === 'number' ? msg.sampleRate : 24000;
            if (b64) {
              enqueuePcmPlayback(b64, sampleRate);
            }
          } else if (type === 'interrupted') {
            stopQueuedPlayback();
          } else if (type === 'status' || type === 'ready') {
            if (typeof msg.message === 'string') {
              setStatusMessage(msg.message);
            }
          } else if (type === 'error') {
            const errText =
              (typeof msg.error === 'string' && msg.error) ||
              (typeof msg.message === 'string' && msg.message) ||
              'Roleplay connection error.';
            setErrorMessage(errText);
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onerror = () => {
        setErrorMessage('WebSocket error — you can still use the Engineer text input below.');
      };

      ws.onclose = () => {
        setWsState('disconnected');
        if (isLiveRef.current) {
          setStatusMessage('Voice connection closed.');
          setIsLive(false);
          isLiveRef.current = false;
        }
      };
    } catch {
      setWsState('disconnected');
      setErrorMessage('Could not open Live Voice WebSocket.');
    }
  }, [
    session,
    mode,
    selectedScenarioId,
    startMicCapture,
    startWebSpeechForMicMode,
    enqueuePcmPlayback,
    stopQueuedPlayback,
  ]);

  const handleSendTextTurn = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      const text = textInput.trim();
      if (!text) return;

      const nowMs =
        sessionStartRef.current > 0
          ? Date.now() - sessionStartRef.current
          : lastTurnEndMsRef.current + 1000;
      const startMs = Math.max(lastTurnEndMsRef.current, nowMs - 1500);
      const endMs = Math.max(startMs + 1500, nowMs);
      lastTurnEndMsRef.current = endMs;

      if (mode === 'roleplay' && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: 'text_turn',
            text,
            startMs,
            endMs,
          })
        );
      } else {
        const speaker: SpeakerRole = mode === 'mic' ? micSpeaker : 'engineer';
        onUtterance({
          speaker,
          speakerName: speaker === 'client' ? 'Client' : 'Engineer (FDE)',
          text,
          startMs,
          endMs,
          isFinal: true,
        });
      }

      setTextInput('');
    },
    [textInput, mode, micSpeaker, onUtterance]
  );

  const selectedScenario =
    scenarios.find((s) => s.id === selectedScenarioId) ?? scenarios[0];

  return (
    <div className="rounded-2xl bg-[#0E121B] border border-white/10 overflow-hidden flex flex-col">
      {/* Header */}
      <div className="px-4 py-3 border-b border-white/10 bg-[#111622] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
              isLive
                ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-300'
                : 'bg-indigo-500/15 border-indigo-400/30 text-indigo-300'
            }`}
          >
            {mode === 'roleplay' ? <Radio className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-white truncate">
                {mode === 'roleplay' ? 'Live Voice Roleplay' : 'Live Microphone Capture'}
              </h2>
              {isLive && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-emerald-500/20 text-emerald-300 border border-emerald-400/30">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  LIVE · {formatClock(elapsedMs)}
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400 truncate">
              {mode === 'roleplay'
                ? 'Practice live discovery against an AI client stakeholder'
                : 'Stream live call audio & transcripts into the builder'}
            </p>
          </div>
        </div>

        {/* Connection / Audio Badges */}
        <div className="flex items-center gap-2 shrink-0">
          {mode === 'roleplay' && (
            <span
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border ${
                wsState === 'connected'
                  ? 'bg-emerald-500/10 border-emerald-400/30 text-emerald-300'
                  : wsState === 'connecting'
                    ? 'bg-amber-500/10 border-amber-400/30 text-amber-300'
                    : 'bg-white/[0.04] border-white/10 text-slate-400'
              }`}
            >
              {wsState === 'connected' ? (
                <Wifi className="w-3 h-3" />
              ) : (
                <WifiOff className="w-3 h-3" />
              )}
              <span className="hidden sm:inline capitalize">{wsState}</span>
            </span>
          )}

          {aiSpeaking && (
            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-indigo-500/15 border border-indigo-400/30 text-indigo-300">
              <Volume2 className="w-3 h-3 animate-pulse" />
              <span>Client Speaking</span>
            </span>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="p-4 space-y-4">
        {/* Scenario Picker Cards (Roleplay Mode) */}
        {mode === 'roleplay' && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Choose Client Persona
              </span>
              {selectedScenario && (
                <span className="text-[11px] text-indigo-300">
                  Selected: {selectedScenario.name}
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {scenarios.slice(0, 3).map((scenario) => {
                const active = scenario.id === selectedScenarioId;
                return (
                  <button
                    key={scenario.id}
                    type="button"
                    disabled={isLive}
                    onClick={() => setSelectedScenarioId(scenario.id)}
                    className={`text-left p-3 rounded-xl border transition-all cursor-pointer disabled:cursor-not-allowed disabled:opacity-70 ${
                      active
                        ? 'bg-indigo-500/15 border-indigo-400/50 shadow-sm shadow-indigo-500/10'
                        : 'bg-white/[0.02] hover:bg-white/[0.05] border-white/10'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-xs font-semibold text-white truncate">
                        {scenario.name}
                      </span>
                      {active && (
                        <UserCheck className="w-3.5 h-3.5 text-indigo-300 shrink-0" />
                      )}
                    </div>
                    <div className="flex items-center gap-1 text-[11px] text-indigo-300/90 mb-2 truncate">
                      <Building2 className="w-3 h-3 shrink-0" />
                      <span className="truncate">
                        {scenario.role}
                        {scenario.company ? ` · ${scenario.company}` : ''}
                      </span>
                    </div>
                    <p className="text-[11px] leading-relaxed text-slate-400 line-clamp-3">
                      {scenario.brief}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Speaker Toggle (Mic Mode) */}
        {mode === 'mic' && (
          <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-white/[0.03] border border-white/10">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-indigo-300" />
              <span className="text-xs font-medium text-slate-200">Active Speaker Tag</span>
            </div>
            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-black/30 border border-white/10">
              <button
                type="button"
                onClick={() => setMicSpeaker('client')}
                className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  micSpeaker === 'client'
                    ? 'bg-indigo-500 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Client
              </button>
              <button
                type="button"
                onClick={() => setMicSpeaker('engineer')}
                className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  micSpeaker === 'engineer'
                    ? 'bg-emerald-500 text-slate-950'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Engineer (FDE)
              </button>
            </div>
          </div>
        )}

        {/* Controls Bar: Start/Stop + Mute + Live Level Meter */}
        <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-[#0A0D14] border border-white/10">
          <div className="flex items-center gap-2.5">
            {!isLive ? (
              <button
                type="button"
                onClick={() => void startSession()}
                disabled={!session}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-sm shadow-emerald-500/20 transition-all cursor-pointer disabled:opacity-40"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>
                  {mode === 'roleplay' ? 'Start Live Voice Session' : 'Start Mic Recording'}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={stopSession}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-rose-500 hover:bg-rose-400 text-white shadow-sm shadow-rose-500/20 transition-all cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>
                  {mode === 'roleplay' ? 'Stop Live Voice Session' : 'Stop & Save Audio'}
                </span>
              </button>
            )}

            {isLive && micActive && (
              <button
                type="button"
                onClick={() => setMicMuted((m) => !m)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                  micMuted
                    ? 'bg-amber-500/15 border-amber-400/35 text-amber-200'
                    : 'bg-white/[0.05] hover:bg-white/[0.1] border-white/10 text-slate-200'
                }`}
              >
                {micMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                <span>{micMuted ? 'Muted' : 'Mic Live'}</span>
              </button>
            )}
          </div>

          {/* Live Mic Level Meter */}
          <div className="flex items-center gap-2 min-w-[120px]">
            <span className="text-[10px] uppercase tracking-wider text-slate-500">Input</span>
            <div className="flex-1 h-2 rounded-full bg-white/[0.06] overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-indigo-400 transition-all duration-75"
                style={{ width: `${Math.round(micLevel * 100)}%` }}
              />
            </div>
          </div>
        </div>

        {/* Status / Interim / Error Notices */}
        {interimText && (
          <div className="px-3 py-2 rounded-lg bg-indigo-500/10 border border-indigo-400/20 text-xs text-indigo-200 italic">
            Hearing: &ldquo;{interimText}&rdquo;
          </div>
        )}

        {statusMessage && !errorMessage && (
          <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 shrink-0" />
            <span>{statusMessage}</span>
          </p>
        )}

        {errorMessage && (
          <div className="px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-400/25 text-xs text-amber-200 flex items-center gap-2">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Sleek Type as Engineer (No-Mic Fallback) Input Bar */}
        <form onSubmit={handleSendTextTurn} className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label
              htmlFor="engineer-fallback-input"
              className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5"
            >
              <MessageSquare className="w-3 h-3 text-indigo-300" />
              <span>
                {mode === 'roleplay'
                  ? 'Type as Engineer (No-Mic Fallback)'
                  : `Type ${micSpeaker === 'client' ? 'Client' : 'Engineer'} Utterance (No-Mic Fallback)`}
              </span>
            </label>
            <span className="text-[10px] text-slate-500">
              {mode === 'roleplay' && wsState === 'connected'
                ? 'Sends directly to AI Client'
                : 'Injects directly into live session'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <input
              id="engineer-fallback-input"
              type="text"
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              placeholder={
                mode === 'roleplay'
                  ? 'Ask a discovery question or confirm a requirement...'
                  : 'Type what was just said on the call...'
              }
              className="flex-1 px-3.5 py-2.5 rounded-xl bg-[#090B10] border border-white/10 focus:border-indigo-400/60 focus:outline-none text-xs text-white placeholder:text-slate-500 transition-colors"
            />
            <button
              type="submit"
              disabled={!textInput.trim()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold bg-indigo-500 hover:bg-indigo-400 text-white disabled:opacity-40 transition-colors cursor-pointer shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Send</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default RoleplayPanel;
