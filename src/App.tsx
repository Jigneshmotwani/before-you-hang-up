import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type {
  ArtifactLane,
  AudioAnchor,
  SampleCallCatalogEntry,
  SampleCallUtterance,
  SessionState,
} from '@shared/types';
import { useSessionStream } from './hooks/useSessionStream';
import { useAudioController } from './hooks/useAudioController';
import { useRoleplayVoice } from './hooks/useRoleplayVoice';
import { HomeView } from './components/HomeView';
import { WorkspaceView, type WorkspaceTab } from './components/WorkspaceView';
import { ShowClientView } from './components/ShowClientView';

export default function App() {
  const shareMatch =
    typeof window !== 'undefined' ? window.location.pathname.match(/^\/share\/([^/]+)\/?$/) : null;
  if (shareMatch) {
    return <StandaloneShareRoute sessionId={decodeURIComponent(shareMatch[1])} />;
  }
  return <MainApp />;
}

function StandaloneShareRoute({ sessionId }: { sessionId: string }) {
  const [session, setSession] = useState<SessionState | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/sessions/${encodeURIComponent(sessionId)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error('Prototype link not found or expired.');
        const data = (await res.json()) as { session: SessionState };
        if (!cancelled) setSession(data.session);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load prototype.');
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  if (error) {
    return (
      <div className="min-h-screen bg-white text-[#09090B] flex flex-col items-center justify-center p-6 text-center">
        <div className="text-lg font-semibold mb-2">Before You Hang Up</div>
        <p className="text-sm text-[#71717A] max-w-sm">{error}</p>
        <a
          href="/"
          className="mt-5 px-4 py-2 rounded-md bg-[#18181B] text-white text-sm font-medium"
        >
          Open Home
        </a>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="min-h-screen bg-white text-[#09090B] flex items-center justify-center text-sm text-[#71717A]">
        Loading live prototype...
      </div>
    );
  }

  return (
    <ShowClientView
      session={session}
      isStandaloneShare
      shareUrl={typeof window !== 'undefined' ? window.location.href : undefined}
    />
  );
}

function MainApp() {
  const [screen, setScreen] = useState<'home' | 'workspace' | 'show_client'>('home');
  const [sampleCalls, setSampleCalls] = useState<SampleCallCatalogEntry[]>([]);
  const [selectedSampleId, setSelectedSampleId] =
    useState<SampleCallCatalogEntry['id']>('kestrel');
  const [roleplayUserSide, setRoleplayUserSide] = useState<'engineer' | 'client'>('engineer');
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('requirements');
  const [activeClientLane, setActiveClientLane] = useState<ArtifactLane>('html');
  const [isStarting, setIsStarting] = useState(false);
  const hasAutoSwitchedToProtoRef = useRef(false);

  const {
    session,
    createSession,
    sendUtterance,
    sendSteer,
    triggerCloser,
  } = useSessionStream();

  // Fetch all 3 sample calls on boot
  useEffect(() => {
    let cancelled = false;
    fetch('/api/sample-calls')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { calls?: SampleCallCatalogEntry[] } | null) => {
        if (!cancelled && data?.calls?.length) {
          setSampleCalls(data.calls);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Reset auto-switch guard whenever a new session becomes active
  useEffect(() => {
    hasAutoSwitchedToProtoRef.current = false;
  }, [session?.id]);

  // Auto-switch to Prototype tab once when v1 first lands
  useEffect(() => {
    if (
      session &&
      !hasAutoSwitchedToProtoRef.current &&
      (session.artifacts?.html?.length ?? 0) > 0
    ) {
      hasAutoSwitchedToProtoRef.current = true;
      if (activeTab === 'requirements') {
        setActiveTab('html');
      }
    }
  }, [session, activeTab]);

  const activeSampleCall = useMemo(() => {
    const id = session?.callId || selectedSampleId;
    return sampleCalls.find((c) => c.id === id) ?? sampleCalls[0] ?? null;
  }, [sampleCalls, session?.callId, selectedSampleId]);

  const handleUtteranceReached = useCallback(
    (u: SampleCallUtterance) => {
      void sendUtterance({
        id: u.id,
        speaker: u.speaker,
        speakerName: u.speakerName,
        text: u.text,
        startMs: u.startMs,
        endMs: u.endMs,
        isFinal: true,
        tag: u.tags?.[0],
      });
    },
    [sendUtterance],
  );

  const audio = useAudioController({
    audioUrl: session?.mode === 'sample' ? activeSampleCall?.audioUrl ?? session.audioUrl : null,
    utterances: session?.mode === 'sample' ? activeSampleCall?.utterances ?? [] : [],
    onUtteranceReached: handleUtteranceReached,
  });

  const roleplay = useRoleplayVoice({
    sessionId: session?.mode === 'roleplay' ? session.id : null,
    scenarioId: session?.callId || 'chillpath',
    userSide: roleplayUserSide,
    onLiveAudioBlobUrl: (url) => {
      audio.setLiveAudioUrl(url);
    },
  });

  const handleStartSample = useCallback(
    async (callId: SampleCallCatalogEntry['id']) => {
      setIsStarting(true);
      try {
        roleplay.endCall();
        audio.resetPlayback();
        setSelectedSampleId(callId);
        hasAutoSwitchedToProtoRef.current = false;
        setActiveTab('requirements');
        const created = await createSession({ mode: 'sample', callId });
        if (created) {
          setScreen('workspace');
          // Auto-start sample audio right after entering workspace for instant 0-10s hook
          window.setTimeout(() => audio.play(), 180);
        }
      } finally {
        setIsStarting(false);
      }
    },
    [audio, createSession, roleplay],
  );

  const handleStartRoleplay = useCallback(
    async (side: 'engineer' | 'client') => {
      setIsStarting(true);
      try {
        audio.pause();
        audio.resetPlayback();
        setRoleplayUserSide(side);
        hasAutoSwitchedToProtoRef.current = false;
        setActiveTab('requirements');
        const created = await createSession(
          side === 'client'
            ? {
                mode: 'roleplay',
                roleplayUserSide: 'client',
                title: 'Live Discovery Prototype',
                companyName: 'Live Client Discovery',
              }
            : {
                mode: 'roleplay',
                callId: 'chillpath',
                roleplayUserSide: 'engineer',
              },
        );
        if (created) {
          setScreen('workspace');
        }
      } finally {
        setIsStarting(false);
      }
    },
    [audio, createSession],
  );

  const handleSwitchMode = useCallback(
    async (nextMode: 'sample' | 'roleplay') => {
      if (nextMode === 'sample') {
        await handleStartSample(selectedSampleId);
      } else {
        await handleStartRoleplay(roleplayUserSide);
      }
    },
    [handleStartRoleplay, handleStartSample, roleplayUserSide, selectedSampleId],
  );

  const handleBackHome = useCallback(() => {
    audio.pause();
    roleplay.endCall();
    setScreen('home');
  }, [audio, roleplay]);

  const handleShowClient = useCallback(() => {
    audio.pause();
    roleplay.endCall();
    void triggerCloser();
    setActiveClientLane('html');
    setScreen('show_client');
  }, [audio, roleplay, triggerCloser]);

  const handleJumpToTimestamp = useCallback(
    (startMs: number, endMs?: number) => {
      const anchor: AudioAnchor = {
        utteranceId: `jump-${startMs}`,
        speaker: 'client',
        speakerName: 'Client',
        quote: '',
        startMs,
        endMs: endMs ?? startMs + 4500,
      };
      audio.playClip(anchor);
    },
    [audio],
  );

  const handleSendSteer = useCallback(
    async (text: string) => {
      await sendSteer(text, audio.currentMs);
    },
    [audio.currentMs, sendSteer],
  );

  const mappedVoiceStatus: 'idle' | 'connecting' | 'live' | 'muted' | 'ended' | 'error' =
    roleplay.isMuted && roleplay.status === 'live'
      ? 'muted'
      : roleplay.status === 'fallback'
        ? 'live'
        : roleplay.status;

  return (
    <AnimatePresence mode="wait">
      {screen === 'home' || !session ? (
        <motion.div
          key="home"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
        >
          <HomeView
            sampleCalls={sampleCalls}
            selectedSampleId={selectedSampleId}
            onSelectSample={setSelectedSampleId}
            onStartSample={(id) => void handleStartSample(id)}
            onStartRoleplay={(side) => void handleStartRoleplay(side)}
            isStarting={isStarting}
          />
        </motion.div>
      ) : screen === 'show_client' ? (
        <motion.div
          key="show-client"
          initial={{ opacity: 0, scale: 0.99 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
        >
          <ShowClientView
            session={session}
            activeLane={activeClientLane}
            onSelectLane={setActiveClientLane}
            onBackToWorkspace={() => setScreen('workspace')}
            shareUrl={
              typeof window !== 'undefined'
                ? `${window.location.origin}/share/${session.id}`
                : undefined
            }
          />
        </motion.div>
      ) : (
        <motion.div
          key="workspace"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
        >
          <WorkspaceView
            session={session}
            activeTab={activeTab}
            onSelectTab={setActiveTab}
            onBackHome={handleBackHome}
            onSwitchMode={(m) => void handleSwitchMode(m)}
            onShowClient={handleShowClient}
            onSendSteer={handleSendSteer}
            isPlaying={audio.isPlaying}
            currentTimeMs={audio.currentMs}
            durationMs={audio.durationMs || activeSampleCall?.durationMs || 120_000}
            playbackRate={audio.playbackRate}
            onSetPlaybackRate={audio.setPlaybackRate}
            onTogglePlay={audio.togglePlay}
            onSeekAudio={audio.seek}
            onJumpToTimestamp={handleJumpToTimestamp}
            onPlayBothMoments={audio.playBackToBack}
            roleplayUserSide={roleplayUserSide}
            onChangeRoleplaySide={(side) => void handleStartRoleplay(side)}
            voiceStatus={mappedVoiceStatus}
            isAiSpeaking={roleplay.isAiSpeaking}
            onToggleMute={roleplay.toggleMute}
            onEndRoleplay={roleplay.endCall}
            onStartRoleplayVoice={() => void roleplay.startCall()}
            aiPersonaName={
              roleplayUserSide === 'engineer'
                ? 'Priya Nair (Chillpath Ops)'
                : 'Alex (Forward Deployed Engineer)'
            }
          />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
