import { useCallback, useEffect, useRef, useState } from 'react';
import type { SpeakerRole } from '@shared/types';

export type RoleplayConnectionStatus = 'idle' | 'connecting' | 'live' | 'fallback' | 'error';

export interface RoleplayLiveCaption {
  speaker: SpeakerRole;
  speakerName: string;
  text: string;
  isFinal: boolean;
}

export interface UseRoleplayVoiceOptions {
  sessionId: string | null;
  scenarioId: string;
  userSide: 'engineer' | 'client';
  onLiveAudioBlobUrl?: (blobUrl: string | null) => void;
}

export interface UseRoleplayVoiceResult {
  status: RoleplayConnectionStatus;
  statusMessage: string | null;
  error: string | null;
  micLevel: number;
  isMuted: boolean;
  isAiSpeaking: boolean;
  liveCaption: RoleplayLiveCaption | null;
  liveAudioBlobUrl: string | null;
  startCall: () => Promise<void>;
  endCall: () => void;
  toggleMute: () => void;
  sendTextTurn: (text: string) => void;
}

interface ServerWsMessage {
  type:
    | 'status'
    | 'audio_out'
    | 'interrupted'
    | 'turn_complete'
    | 'transcript_partial'
    | 'transcript_final'
    | 'ai_text';
  status?: RoleplayConnectionStatus;
  message?: string;
  data?: string;
  mimeType?: string;
  sampleRate?: number;
  speaker?: SpeakerRole;
  speakerName?: string;
  text?: string;
  startMs?: number;
  endMs?: number;
}

const TARGET_INPUT_SAMPLE_RATE = 16_000;
const DEFAULT_OUTPUT_SAMPLE_RATE = 24_000;
const MAX_RECORD_SAMPLES = TARGET_INPUT_SAMPLE_RATE * 600; // ~10 minutes at 16kHz mono
const LIVE_WAV_PUBLISH_INTERVAL_MS = 4_000;

function downsampleTo16kPcm16(input: Float32Array, inputRate: number): Int16Array {
  if (inputRate === TARGET_INPUT_SAMPLE_RATE) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }

  const ratio = inputRate / TARGET_INPUT_SAMPLE_RATE;
  const outLength = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(outLength);

  for (let i = 0; i < outLength; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = input[idx] ?? 0;
    const s1 = input[Math.min(idx + 1, input.length - 1)] ?? s0;
    const sample = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
    out[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }
  return out;
}

function int16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToFloat32Pcm(base64: string): Float32Array<ArrayBuffer> {
  const binary = atob(base64);
  const byteLen = binary.length;
  const bytes = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const sampleCount = Math.floor(byteLen / 2);
  const floats = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    const int16 = view.getInt16(i * 2, true);
    floats[i] = int16 / 32768;
  }
  return floats;
}

function encodeWavBlob(chunks: Int16Array[], sampleRate: number): Blob {
  let totalSamples = 0;
  for (const chunk of chunks) {
    totalSamples += chunk.length;
  }
  const dataByteLength = totalSamples * 2;
  const header = new ArrayBuffer(44);
  const view = new DataView(header);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM subchunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, 1, true); // NumChannels = 1 (mono)
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // ByteRate = sampleRate * channels * bytesPerSample
  view.setUint16(32, 2, true); // BlockAlign = channels * bytesPerSample
  view.setUint16(34, 16, true); // BitsPerSample
  writeStr(36, 'data');
  view.setUint32(40, dataByteLength, true);

  const parts: BlobPart[] = [header];
  for (const chunk of chunks) {
    parts.push(new Uint8Array(chunk.buffer as ArrayBuffer, chunk.byteOffset, chunk.byteLength));
  }
  return new Blob(parts, { type: 'audio/wav' });
}

export function useRoleplayVoice(options: UseRoleplayVoiceOptions): UseRoleplayVoiceResult {
  const { sessionId, scenarioId, userSide, onLiveAudioBlobUrl } = options;

  const [status, setStatus] = useState<RoleplayConnectionStatus>('idle');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [micLevel, setMicLevel] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [isAiSpeaking, setIsAiSpeaking] = useState(false);
  const [liveCaption, setLiveCaption] = useState<RoleplayLiveCaption | null>(null);
  const [liveAudioBlobUrl, setLiveAudioBlobUrl] = useState<string | null>(null);

  const statusRef = useRef<RoleplayConnectionStatus>('idle');
  const isMutedRef = useRef(false);
  const onLiveAudioBlobUrlRef = useRef(onLiveAudioBlobUrl);
  onLiveAudioBlobUrlRef.current = onLiveAudioBlobUrl;

  // WebSocket & media refs
  const wsRef = useRef<WebSocket | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const captureCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const captureGainRef = useRef<GainNode | null>(null);

  // Playback & mixed PCM WAV recorder refs
  const playbackCtxRef = useRef<AudioContext | null>(null);
  const mixGainRef = useRef<GainNode | null>(null);
  const recordProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const recordSilentGainRef = useRef<GainNode | null>(null);
  const micMixSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const micMixGainRef = useRef<GainNode | null>(null);
  const nextPlayTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());

  const pcmChunksRef = useRef<Int16Array[]>([]);
  const pcmTotalSamplesRef = useRef<number>(0);
  const recordSampleRateRef = useRef<number>(TARGET_INPUT_SAMPLE_RATE);
  const isRecordingRef = useRef<boolean>(false);
  const publishIntervalRef = useRef<number | null>(null);
  const latestBlobUrlRef = useRef<string | null>(null);
  const levelFrameCounterRef = useRef(0);

  const updateStatus = useCallback((next: RoleplayConnectionStatus, message?: string | null) => {
    statusRef.current = next;
    setStatus(next);
    if (message !== undefined) {
      setStatusMessage(message);
    }
  }, []);

  const publishRecordingBlob = useCallback(() => {
    if (pcmChunksRef.current.length === 0 || pcmTotalSamplesRef.current === 0) return;
    try {
      const wavBlob = encodeWavBlob(pcmChunksRef.current, recordSampleRateRef.current);
      if (wavBlob.size <= 44) return;
      const nextUrl = URL.createObjectURL(wavBlob);
      const prevUrl = latestBlobUrlRef.current;
      latestBlobUrlRef.current = nextUrl;
      setLiveAudioBlobUrl(nextUrl);
      onLiveAudioBlobUrlRef.current?.(nextUrl);
      if (prevUrl && prevUrl !== nextUrl) {
        // Delay revoking previous URL slightly so any active <audio> swap doesn't glitch
        window.setTimeout(() => URL.revokeObjectURL(prevUrl), 2500);
      }
    } catch {
      // ignore blob creation errors
    }
  }, []);

  const flushPlaybackQueue = useCallback(() => {
    for (const source of activeSourcesRef.current) {
      try {
        source.stop();
        source.disconnect();
      } catch {
        // already stopped
      }
    }
    activeSourcesRef.current.clear();
    nextPlayTimeRef.current = 0;
    setIsAiSpeaking(false);
  }, []);

  const ensurePlaybackContext = useCallback(() => {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    if (!playbackCtxRef.current || playbackCtxRef.current.state === 'closed') {
      playbackCtxRef.current = new AudioCtx();
    }
    const ctx = playbackCtxRef.current;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    if (!mixGainRef.current) {
      const mixGain = ctx.createGain();
      mixGain.gain.value = 1;
      const recordProcessor = ctx.createScriptProcessor(4096, 1, 1);
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;

      recordSampleRateRef.current = TARGET_INPUT_SAMPLE_RATE;
      recordProcessor.onaudioprocess = (event) => {
        if (!isRecordingRef.current) return;
        const input = event.inputBuffer.getChannelData(0);
        const pcm16 = downsampleTo16kPcm16(input, ctx.sampleRate);
        pcmChunksRef.current.push(pcm16);
        pcmTotalSamplesRef.current += pcm16.length;

        while (
          pcmTotalSamplesRef.current > MAX_RECORD_SAMPLES &&
          pcmChunksRef.current.length > 1
        ) {
          const dropped = pcmChunksRef.current.shift();
          if (dropped) {
            pcmTotalSamplesRef.current -= dropped.length;
          }
        }
      };

      mixGain.connect(recordProcessor);
      recordProcessor.connect(silentGain);
      silentGain.connect(ctx.destination);

      mixGainRef.current = mixGain;
      recordProcessorRef.current = recordProcessor;
      recordSilentGainRef.current = silentGain;
    }
    return ctx;
  }, []);

  const enqueuePcmAudio = useCallback(
    (base64Data: string, sampleRate: number) => {
      const ctx = ensurePlaybackContext();
      if (!ctx) return;

      try {
        const floats = base64ToFloat32Pcm(base64Data);
        if (floats.length === 0) return;

        const rate = sampleRate > 0 ? sampleRate : DEFAULT_OUTPUT_SAMPLE_RATE;
        const audioBuffer = ctx.createBuffer(1, floats.length, rate);
        audioBuffer.copyToChannel(floats, 0);

        const source = ctx.createBufferSource();
        source.buffer = audioBuffer;
        source.connect(ctx.destination);
        if (mixGainRef.current) {
          source.connect(mixGainRef.current);
        }

        const now = ctx.currentTime;
        const startAt = Math.max(now + 0.015, nextPlayTimeRef.current);
        nextPlayTimeRef.current = startAt + audioBuffer.duration;

        activeSourcesRef.current.add(source);
        setIsAiSpeaking(true);

        source.onended = () => {
          activeSourcesRef.current.delete(source);
          if (activeSourcesRef.current.size === 0) {
            setIsAiSpeaking(false);
            publishRecordingBlob();
          }
        };

        source.start(startAt);
      } catch {
        // ignore malformed audio frame
      }
    },
    [ensurePlaybackContext, publishRecordingBlob],
  );

  const teardownMediaAndSocket = useCallback(
    (sendEndMessage: boolean, publishFinal = true) => {
      flushPlaybackQueue();

      // Stop periodic WAV publishing and emit final seekable WAV blob for Click-to-Verify
      isRecordingRef.current = false;
      if (publishIntervalRef.current !== null) {
        window.clearInterval(publishIntervalRef.current);
        publishIntervalRef.current = null;
      }
      if (publishFinal) {
        publishRecordingBlob();
      }

      // Close WebSocket
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws) {
        try {
          if (sendEndMessage && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'end_call' }));
          }
          ws.close();
        } catch {
          // ignore
        }
      }

      // Disconnect mic capture pipeline
      if (processorRef.current) {
        try {
          processorRef.current.disconnect();
          processorRef.current.onaudioprocess = null;
        } catch {
          // ignore
        }
        processorRef.current = null;
      }
      if (captureGainRef.current) {
        try {
          captureGainRef.current.disconnect();
        } catch {
          // ignore
        }
        captureGainRef.current = null;
      }
      if (captureCtxRef.current) {
        try {
          void captureCtxRef.current.close();
        } catch {
          // ignore
        }
        captureCtxRef.current = null;
      }

      if (micMixSourceRef.current) {
        try {
          micMixSourceRef.current.disconnect();
        } catch {
          // ignore
        }
        micMixSourceRef.current = null;
      }
      if (micMixGainRef.current) {
        try {
          micMixGainRef.current.disconnect();
        } catch {
          // ignore
        }
        micMixGainRef.current = null;
      }
      if (recordProcessorRef.current) {
        try {
          recordProcessorRef.current.disconnect();
          recordProcessorRef.current.onaudioprocess = null;
        } catch {
          // ignore
        }
        recordProcessorRef.current = null;
      }
      if (recordSilentGainRef.current) {
        try {
          recordSilentGainRef.current.disconnect();
        } catch {
          // ignore
        }
        recordSilentGainRef.current = null;
      }
      if (mixGainRef.current) {
        try {
          mixGainRef.current.disconnect();
        } catch {
          // ignore
        }
        mixGainRef.current = null;
      }

      if (micStreamRef.current) {
        for (const track of micStreamRef.current.getTracks()) {
          track.stop();
        }
        micStreamRef.current = null;
      }

      if (playbackCtxRef.current) {
        try {
          void playbackCtxRef.current.close();
        } catch {
          // ignore
        }
        playbackCtxRef.current = null;
      }

      setMicLevel(0);
      setIsAiSpeaking(false);
    },
    [flushPlaybackQueue, publishRecordingBlob],
  );

  const startCall = useCallback(async () => {
    if (!sessionId) {
      setError('No active session to attach roleplay call.');
      updateStatus('error', 'Missing session ID');
      return;
    }

    // Tear down any previous call cleanly
    teardownMediaAndSocket(false, false);
    pcmChunksRef.current = [];
    pcmTotalSamplesRef.current = 0;
    recordSampleRateRef.current = TARGET_INPUT_SAMPLE_RATE;
    setError(null);
    setLiveCaption(null);
    updateStatus('connecting', 'Connecting to Gemini Live voice...');

    const playbackCtx = ensurePlaybackContext();

    // 1. Request microphone access (graceful degradation if denied/unavailable)
    let micStream: MediaStream | null = null;
    try {
      if (navigator.mediaDevices?.getUserMedia) {
        micStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            channelCount: 1,
          },
        });
        micStreamRef.current = micStream;
      }
    } catch (err) {
      const msg = (err as Error)?.message || 'Microphone permission denied';
      setStatusMessage(`Mic unavailable (${msg}) — you can still type turns below.`);
    }

    // 2. Wire mic into mixed PCM WAV recorder + 16kHz PCM16 capture pipeline
    if (micStream) {
      if (playbackCtx && mixGainRef.current) {
        try {
          const micMixSource = playbackCtx.createMediaStreamSource(micStream);
          const micMixGain = playbackCtx.createGain();
          micMixGain.gain.value = isMutedRef.current ? 0 : 1;
          micMixSource.connect(micMixGain);
          micMixGain.connect(mixGainRef.current);
          micMixSourceRef.current = micMixSource;
          micMixGainRef.current = micMixGain;
        } catch {
          // ignore mix errors
        }
      }

      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const captureCtx = new AudioCtx();
          captureCtxRef.current = captureCtx;
          if (captureCtx.state === 'suspended') {
            await captureCtx.resume();
          }

          const source = captureCtx.createMediaStreamSource(micStream);
          const processor = captureCtx.createScriptProcessor(2048, 1, 1);
          const silentGain = captureCtx.createGain();
          silentGain.gain.value = 0;

          processor.onaudioprocess = (event) => {
            const channel = event.inputBuffer.getChannelData(0);

            // Compute smooth RMS mic level (0..1)
            let sumSq = 0;
            for (let i = 0; i < channel.length; i++) {
              sumSq += channel[i] * channel[i];
            }
            const rms = Math.sqrt(sumSq / channel.length);
            const normalized = isMutedRef.current ? 0 : Math.min(1, rms * 5.5);

            levelFrameCounterRef.current += 1;
            if (levelFrameCounterRef.current % 2 === 0) {
              setMicLevel(normalized);
            }

            // Stream 16kHz PCM16 chunks to Gemini Live when active & unmuted
            const ws = wsRef.current;
            if (
              !isMutedRef.current &&
              statusRef.current === 'live' &&
              ws &&
              ws.readyState === WebSocket.OPEN
            ) {
              const pcm16 = downsampleTo16kPcm16(channel, captureCtx.sampleRate);
              const base64 = int16ToBase64(pcm16);
              ws.send(JSON.stringify({ type: 'audio_chunk', data: base64 }));
            }
          };

          source.connect(processor);
          processor.connect(silentGain);
          silentGain.connect(captureCtx.destination);

          processorRef.current = processor;
          captureGainRef.current = silentGain;
        }
      } catch {
        // Fallback to text turns if AudioContext capture fails
      }
    }

    // 3. Start in-memory PCM WAV recording & periodic blob publishing for Click-to-Verify
    isRecordingRef.current = true;
    publishIntervalRef.current = window.setInterval(() => {
      publishRecordingBlob();
    }, LIVE_WAV_PUBLISH_INTERVAL_MS);

    // 4. Open WebSocket to /ws/roleplay
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const params = new URLSearchParams({
      sessionId,
      scenarioId,
      userSide,
    });
    const wsUrl = `${protocol}//${window.location.host}/ws/roleplay?${params.toString()}`;

    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onmessage = (event) => {
      let msg: ServerWsMessage | null = null;
      try {
        msg = JSON.parse(String(event.data)) as ServerWsMessage;
      } catch {
        return;
      }
      if (!msg || typeof msg.type !== 'string') return;

      switch (msg.type) {
        case 'status': {
          if (msg.status) {
            updateStatus(msg.status, msg.message ?? null);
            if (msg.status === 'error') {
              setError(msg.message || 'Roleplay connection error');
            }
          }
          break;
        }
        case 'audio_out': {
          if (msg.data) {
            enqueuePcmAudio(msg.data, msg.sampleRate || DEFAULT_OUTPUT_SAMPLE_RATE);
          }
          break;
        }
        case 'interrupted': {
          flushPlaybackQueue();
          break;
        }
        case 'turn_complete': {
          // Playback queue drains naturally via onended; publish latest WAV immediately
          publishRecordingBlob();
          break;
        }
        case 'transcript_partial': {
          if (msg.speaker && msg.text) {
            setLiveCaption({
              speaker: msg.speaker,
              speakerName: msg.speakerName || msg.speaker,
              text: msg.text,
              isFinal: false,
            });
          }
          break;
        }
        case 'transcript_final': {
          if (msg.speaker && msg.text) {
            setLiveCaption({
              speaker: msg.speaker,
              speakerName: msg.speakerName || msg.speaker,
              text: msg.text,
              isFinal: true,
            });
          }
          break;
        }
        case 'ai_text': {
          if (msg.text) {
            setLiveCaption({
              speaker: userSide === 'engineer' ? 'client' : 'engineer',
              speakerName: msg.speakerName || 'AI',
              text: msg.text,
              isFinal: true,
            });
          }
          break;
        }
      }
    };

    ws.onerror = () => {
      setError('Roleplay WebSocket connection failed.');
      updateStatus('error', 'WebSocket connection failed');
    };

    ws.onclose = () => {
      if (wsRef.current === ws) {
        wsRef.current = null;
      }
      if (statusRef.current !== 'idle' && statusRef.current !== 'error') {
        updateStatus('idle', 'Call ended');
      }
      setIsAiSpeaking(false);
    };
  }, [
    ensurePlaybackContext,
    enqueuePcmAudio,
    flushPlaybackQueue,
    publishRecordingBlob,
    scenarioId,
    sessionId,
    teardownMediaAndSocket,
    updateStatus,
    userSide,
  ]);

  const endCall = useCallback(() => {
    teardownMediaAndSocket(true);
    updateStatus('idle', 'Call ended');
  }, [teardownMediaAndSocket, updateStatus]);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      isMutedRef.current = next;
      if (micMixGainRef.current) {
        micMixGainRef.current.gain.value = next ? 0 : 1;
      }
      if (next) {
        setMicLevel(0);
        const ws = wsRef.current;
        if (ws && ws.readyState === WebSocket.OPEN && statusRef.current === 'live') {
          ws.send(JSON.stringify({ type: 'audio_stream_end' }));
        }
      }
      return next;
    });
  }, []);

  const sendTextTurn = useCallback((text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'text_turn', text: trimmed }));
    }
  }, []);

  // Clean up everything on unmount
  useEffect(() => {
    return () => {
      teardownMediaAndSocket(false);
      if (latestBlobUrlRef.current) {
        URL.revokeObjectURL(latestBlobUrlRef.current);
        latestBlobUrlRef.current = null;
      }
    };
  }, [teardownMediaAndSocket]);

  return {
    status,
    statusMessage,
    error,
    micLevel,
    isMuted,
    isAiSpeaking,
    liveCaption,
    liveAudioBlobUrl,
    startCall,
    endCall,
    toggleMute,
    sendTextTurn,
  };
}
