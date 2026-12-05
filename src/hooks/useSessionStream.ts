import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CasFenceNotice,
  SessionState,
  SSEPayload,
  TranscriptSegment,
} from '@shared/types';

export type SessionMode = 'sample' | 'roleplay';

export interface CreateSessionOptions {
  mode: SessionMode;
  callId?: 'kestrel' | 'chillpath' | 'northpoint';
  roleplayUserSide?: 'engineer' | 'client';
  title?: string;
  companyName?: string;
}

export interface SendUtteranceInput {
  id?: string;
  speaker: TranscriptSegment['speaker'];
  speakerName?: string;
  text: string;
  startMs?: number;
  endMs?: number;
  isFinal?: boolean;
  tag?: string;
}

export interface UseSessionStreamResult {
  session: SessionState | null;
  sessionId: string | null;
  casNotices: CasFenceNotice[];
  connected: boolean;
  loading: boolean;
  error: string | null;
  createSession: (
    modeOrOpts: SessionMode | CreateSessionOptions,
    title?: string,
  ) => Promise<SessionState | null>;
  sendUtterance: (segment: SendUtteranceInput) => Promise<boolean>;
  sendSteer: (text: string, currentMs?: number) => Promise<boolean>;
  triggerCloser: () => Promise<boolean>;
  resetSession: () => Promise<SessionState | null>;
  saveApiKey: (apiKey: string) => Promise<{ ok: boolean; geminiConfigured: boolean }>;
  connectSession: (id: string) => void;
}

const MAX_CAS_NOTICES = 30;

function applySSEEvent(prev: SessionState | null, payload: SSEPayload): SessionState | null {
  if (payload.type === 'snapshot') {
    return payload.state;
  }

  if (!prev) return prev;

  switch (payload.type) {
    case 'transcript': {
      const idx = prev.transcript.findIndex((t) => t.id === payload.segment.id);
      const transcript =
        idx >= 0
          ? prev.transcript.map((t, i) => (i === idx ? payload.segment : t))
          : [...prev.transcript, payload.segment];
      return {
        ...prev,
        seq: payload.seq,
        transcript,
      };
    }

    case 'spec_upsert': {
      const targetId = payload.replacesId ?? payload.item.id;
      const idx = prev.specs.findIndex((s) => s.id === targetId || s.id === payload.item.id);
      const specs =
        idx >= 0
          ? prev.specs.map((s, i) => (i === idx ? payload.item : s))
          : [...prev.specs, payload.item];
      return {
        ...prev,
        seq: payload.seq,
        specs,
      };
    }

    case 'spec_remove': {
      return {
        ...prev,
        seq: payload.seq,
        specs: prev.specs.filter((s) => s.id !== payload.id),
      };
    }

    case 'contradiction_added': {
      if (prev.contradictions.some((c) => c.id === payload.item.id)) {
        return { ...prev, seq: payload.seq };
      }
      return {
        ...prev,
        seq: payload.seq,
        contradictions: [...prev.contradictions, payload.item],
      };
    }

    case 'lane_status': {
      return {
        ...prev,
        seq: payload.seq,
        lanes: {
          ...prev.lanes,
          [payload.lane.lane]: payload.lane,
        },
      };
    }

    case 'artifact_committed': {
      const lane = payload.artifact.lane;
      const existing = prev.artifacts[lane] ?? [];
      const alreadyExists = existing.some((a) => a.id === payload.artifact.id);
      const nextList = alreadyExists
        ? existing.map((a) => (a.id === payload.artifact.id ? payload.artifact : a))
        : [...existing, payload.artifact];

      const prevLane = prev.lanes[lane];
      return {
        ...prev,
        seq: payload.seq,
        epoch: Math.max(prev.epoch, payload.sessionEpoch),
        artifacts: {
          ...prev.artifacts,
          [lane]: nextList,
        },
        lanes: {
          ...prev.lanes,
          [lane]: {
            ...prevLane,
            currentEpoch: Math.max(prevLane.currentEpoch, payload.artifact.epoch),
            lastCommitMs: payload.artifact.durationMs,
          },
        },
      };
    }

    case 'cas_fenced': {
      return {
        ...prev,
        seq: payload.seq,
      };
    }

    case 'session_meta': {
      return {
        ...prev,
        seq: payload.seq,
        title: payload.title !== undefined ? payload.title : prev.title,
        companyName: payload.companyName !== undefined ? payload.companyName : prev.companyName,
        designTokens:
          payload.designTokens !== undefined ? payload.designTokens : prev.designTokens,
        enabledLanes:
          payload.enabledLanes !== undefined ? payload.enabledLanes : prev.enabledLanes,
      };
    }

    default:
      return prev;
  }
}

export function useSessionStream(initialSessionId?: string): UseSessionStreamResult {
  const [sessionId, setSessionId] = useState<string | null>(initialSessionId ?? null);
  const [session, setSession] = useState<SessionState | null>(null);
  const [casNotices, setCasNotices] = useState<CasFenceNotice[]>([]);
  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(Boolean(initialSessionId));
  const [error, setError] = useState<string | null>(null);
  const [streamGeneration, setStreamGeneration] = useState(0);

  const lastSeqRef = useRef<number>(-1);
  const eventSourceRef = useRef<EventSource | null>(null);

  useEffect(() => {
    if (initialSessionId && initialSessionId !== sessionId) {
      lastSeqRef.current = -1;
      setSessionId(initialSessionId);
      setCasNotices([]);
    }
  }, [initialSessionId, sessionId]);

  useEffect(() => {
    if (!sessionId) {
      setConnected(false);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    const es = new EventSource(`/api/sessions/${encodeURIComponent(sessionId)}/stream`);
    eventSourceRef.current = es;

    es.onopen = () => {
      if (cancelled) return;
      setConnected(true);
      setError(null);
    };

    es.onmessage = (event) => {
      if (cancelled) return;
      let payload: SSEPayload;
      try {
        payload = JSON.parse(event.data) as SSEPayload;
      } catch {
        return;
      }

      if (payload.type === 'snapshot') {
        lastSeqRef.current = payload.seq;
        setSession(payload.state);
        setLoading(false);
        return;
      }

      // Monotonic sequence guard: ignore stale or out-of-order events
      if (typeof payload.seq === 'number' && payload.seq <= lastSeqRef.current) {
        return;
      }
      lastSeqRef.current = payload.seq;

      if (payload.type === 'cas_fenced') {
        setCasNotices((prev) => [payload.notice, ...prev].slice(0, MAX_CAS_NOTICES));
      }

      setSession((prev) => applySSEEvent(prev, payload));
    };

    es.onerror = () => {
      if (cancelled) return;
      setConnected(false);
      setLoading(false);
    };

    return () => {
      cancelled = true;
      es.close();
      if (eventSourceRef.current === es) {
        eventSourceRef.current = null;
      }
      setConnected(false);
    };
  }, [sessionId, streamGeneration]);

  const connectSession = useCallback((id: string) => {
    lastSeqRef.current = -1;
    setCasNotices([]);
    setSessionId(id);
  }, []);

  const createSession = useCallback(
    async (
      modeOrOpts: SessionMode | CreateSessionOptions,
      title?: string,
    ): Promise<SessionState | null> => {
      const payload =
        typeof modeOrOpts === 'string' ? { mode: modeOrOpts, title } : modeOrOpts;
      setLoading(true);
      setError(null);
      try {
        const res = await fetch('/api/sessions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          throw new Error(`Failed to create session (${res.status})`);
        }
        const data = (await res.json()) as { session: SessionState };
        lastSeqRef.current = data.session.seq;
        setCasNotices([]);
        setSession(data.session);
        setSessionId(data.session.id);
        setStreamGeneration((g) => g + 1);
        return data.session;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to create session';
        setError(message);
        setLoading(false);
        return null;
      }
    },
    [],
  );

  const sendUtterance = useCallback(
    async (segment: SendUtteranceInput): Promise<boolean> => {
      if (!sessionId) return false;
      try {
        const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/utterance`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(segment),
        });
        return res.ok;
      } catch {
        return false;
      }
    },
    [sessionId],
  );

  const sendSteer = useCallback(
    async (text: string, currentMs = 0): Promise<boolean> => {
      if (!sessionId || !text.trim()) return false;
      try {
        const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/steer`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, currentMs }),
        });
        return res.ok;
      } catch {
        return false;
      }
    },
    [sessionId],
  );

  const triggerCloser = useCallback(async (): Promise<boolean> => {
    if (!sessionId) return false;
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/closer`, {
        method: 'POST',
      });
      return res.ok;
    } catch {
      return false;
    }
  }, [sessionId]);

  const resetSession = useCallback(async (): Promise<SessionState | null> => {
    if (!sessionId) return null;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/reset`, {
        method: 'POST',
      });
      if (!res.ok) {
        throw new Error(`Failed to reset session (${res.status})`);
      }
      const data = (await res.json()) as { session: SessionState };
      lastSeqRef.current = -1;
      setCasNotices([]);
      setSession(data.session);
      setStreamGeneration((g) => g + 1);
      setLoading(false);
      return data.session;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to reset session';
      setError(message);
      setLoading(false);
      return null;
    }
  }, [sessionId]);

  const saveApiKey = useCallback(
    async (apiKey: string): Promise<{ ok: boolean; geminiConfigured: boolean }> => {
      try {
        const res = await fetch('/api/config/key', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ apiKey }),
        });
        if (!res.ok) {
          return { ok: false, geminiConfigured: false };
        }
        const data = (await res.json()) as { ok: boolean; geminiConfigured: boolean };
        setSession((prev) =>
          prev ? { ...prev, geminiConfigured: data.geminiConfigured } : prev,
        );
        return data;
      } catch {
        return { ok: false, geminiConfigured: false };
      }
    },
    [],
  );

  return {
    session,
    sessionId,
    casNotices,
    connected,
    loading,
    error,
    createSession,
    sendUtterance,
    sendSteer,
    triggerCloser,
    resetSession,
    saveApiKey,
    connectSession,
  };
}
