export type SpeakerRole = 'client' | 'engineer' | 'steer';

export interface AudioAnchor {
  utteranceId: string;
  speaker: SpeakerRole;
  speakerName: string;
  quote: string;
  startMs: number;
  endMs: number;
}

export interface TranscriptSegment {
  id: string;
  speaker: SpeakerRole;
  speakerName: string;
  text: string;
  startMs: number;
  endMs: number;
  isFinal: boolean;
  tag?: string;
}

export type SpecCategory = 'requirement' | 'constraint' | 'open_question';

export interface SpecItem {
  id: string;
  category: SpecCategory;
  title: string;
  detail: string;
  priority: 'high' | 'medium' | 'low';
  status: 'optimistic' | 'grounded';
  anchor: AudioAnchor;
  epoch: number;
  createdAt: number;
}

export interface ContradictionItem {
  id: string;
  title: string;
  explanation: string;
  severity: 'high' | 'medium';
  anchorA: AudioAnchor;
  anchorB: AudioAnchor;
  resolved: boolean;
  chosenPath?: string;
  epoch: number;
  createdAt: number;
}

export type ArtifactLane = 'html' | 'arch' | 'slides';

export interface ArtifactVersion {
  id: string;
  lane: ArtifactLane;
  version: number;
  minorVersion: number;
  label: string;
  epoch: number;
  baseEpoch: number;
  tier: 'fast' | 'polish';
  summary: string;
  patchNote: string;
  causeAnchor: AudioAnchor;
  html: string;
  sections?: Record<string, string>;
  createdAt: number;
  durationMs: number;
  engine: 'gemini' | 'fallback';
}

export type LaneStatus = 'idle' | 'queued' | 'building_fast' | 'polishing_bg' | 'error';

export interface LaneRuntimeState {
  lane: ArtifactLane;
  status: LaneStatus;
  currentEpoch: number;
  activeTaskNote?: string;
  startedAt?: number;
  pendingCount: number;
  lastCommitMs?: number;
  fencedDrops: number;
}

export interface SessionState {
  id: string;
  mode: 'sample' | 'roleplay';
  roleplayUserSide?: 'engineer' | 'client';
  callId?: string;
  title: string;
  companyName?: string;
  epoch: number;
  seq: number;
  audioUrl?: string;
  durationMs?: number;
  enabledLanes: ArtifactLane[];
  transcript: TranscriptSegment[];
  specs: SpecItem[];
  contradictions: ContradictionItem[];
  artifacts: Record<ArtifactLane, ArtifactVersion[]>;
  lanes: Record<ArtifactLane, LaneRuntimeState>;
  designTokens?: string;
  geminiConfigured: boolean;
  createdAt: number;
}

export interface CasFenceNotice {
  lane: ArtifactLane;
  staleBaseEpoch: number;
  currentEpoch: number;
  reason: string;
  timestamp: number;
}

export type SSEPayload =
  | { type: 'snapshot'; seq: number; state: SessionState }
  | { type: 'transcript'; seq: number; segment: TranscriptSegment }
  | { type: 'spec_upsert'; seq: number; item: SpecItem; replacesId?: string }
  | { type: 'spec_remove'; seq: number; id: string }
  | { type: 'contradiction_added'; seq: number; item: ContradictionItem }
  | { type: 'lane_status'; seq: number; lane: LaneRuntimeState }
  | { type: 'artifact_committed'; seq: number; artifact: ArtifactVersion; sessionEpoch: number }
  | { type: 'cas_fenced'; seq: number; notice: CasFenceNotice }
  | {
      type: 'session_meta';
      seq: number;
      title?: string;
      companyName?: string;
      designTokens?: string;
      enabledLanes?: ArtifactLane[];
    };

export type SampleTriggerTag =
  | 'v1'
  | 'v2'
  | 'v3'
  | 'contradiction'
  | 'constraint-A'
  | 'arch-v1'
  | 'arch-v2'
  | 'workflow'
  | 'slides'
  | 'spec'
  | 'constraint'
  | 'open-q'
  | 'refine'
  | 'no-op'
  | 'show';

export interface SampleCallUtterance {
  id: string;
  speaker: 'client' | 'engineer';
  speakerName: string;
  text: string;
  startMs: number;
  endMs: number;
  tags?: SampleTriggerTag[];
  triggerHint?: 'v1' | 'v2' | 'v3' | 'contradiction';
}

export interface SampleCallCatalogEntry {
  id: 'kestrel' | 'chillpath' | 'northpoint';
  title: string;
  companyName: string;
  clientName: string;
  clientRole: string;
  domain: string;
  description: string;
  audioUrl: string | null;
  durationMs: number;
  utterances: SampleCallUtterance[];
}
