import type { Response } from 'express';
import type {
  ArtifactLane,
  ArtifactVersion,
  CasFenceNotice,
  ContradictionItem,
  LaneRuntimeState,
  SessionState,
  SpecItem,
  SSEPayload,
  TranscriptSegment,
} from '../../shared/types.js';
import fs from 'node:fs';
import path from 'node:path';

const SNAPSHOT_DIR = path.resolve(process.cwd(), '.sessions');

function createInitialLane(lane: ArtifactLane): LaneRuntimeState {
  return {
    lane,
    status: 'idle',
    currentEpoch: 0,
    pendingCount: 0,
    fencedDrops: 0,
  };
}

/**
 * Single-writer linearizable session store.
 * - Strictly monotonic `seq` for SSE event delivery.
 * - Strictly monotonic `epoch` per session and per artifact lane.
 * - Compare-And-Swap (CAS) fencing prevents stale async subagent writes
 *   from ever overwriting newer client requirements.
 */
export class EpochStore {
  private sessions = new Map<string, SessionState>();
  private subscribers = new Map<string, Set<Response>>();

  constructor() {
    try {
      fs.mkdirSync(SNAPSHOT_DIR, { recursive: true });
      this.hydrateFromDisk();
    } catch {
      // Non-fatal in read-only environments
    }
  }

  private hydrateFromDisk() {
    if (!fs.existsSync(SNAPSHOT_DIR)) return;
    for (const file of fs.readdirSync(SNAPSHOT_DIR)) {
      if (!file.endsWith('.json')) continue;
      try {
        const raw = fs.readFileSync(path.join(SNAPSHOT_DIR, file), 'utf-8');
        const state = JSON.parse(raw) as SessionState;
        if (state?.id) {
          this.sessions.set(state.id, state);
        }
      } catch {
        // Ignore corrupt snapshot
      }
    }
  }

  private persistAsync(state: SessionState) {
    try {
      const target = path.join(SNAPSHOT_DIR, `${state.id}.json`);
      const tmp = `${target}.${Date.now()}.tmp`;
      fs.writeFile(tmp, JSON.stringify(state), (err) => {
        if (!err) {
          fs.rename(tmp, target, () => {});
        }
      });
    } catch {
      // Ignore disk errors
    }
  }

  createSession(opts: {
    id: string;
    mode: 'sample' | 'roleplay';
    roleplayUserSide?: 'engineer' | 'client';
    callId?: string;
    title: string;
    companyName?: string;
    audioUrl?: string;
    durationMs?: number;
    geminiConfigured: boolean;
  }): SessionState {
    const state: SessionState = {
      id: opts.id,
      mode: opts.mode,
      roleplayUserSide: opts.roleplayUserSide,
      callId: opts.callId,
      title: opts.title,
      companyName: opts.companyName,
      epoch: 0,
      seq: 0,
      audioUrl: opts.audioUrl,
      durationMs: opts.durationMs,
      enabledLanes: [],
      transcript: [],
      specs: [],
      contradictions: [],
      artifacts: {
        html: [],
        arch: [],
        slides: [],
      },
      lanes: {
        html: createInitialLane('html'),
        arch: createInitialLane('arch'),
        slides: createInitialLane('slides'),
      },
      geminiConfigured: opts.geminiConfigured,
      createdAt: Date.now(),
    };
    this.sessions.set(state.id, state);
    this.persistAsync(state);
    return state;
  }

  getSession(id: string): SessionState | undefined {
    return this.sessions.get(id);
  }

  listSessions(): SessionState[] {
    return Array.from(this.sessions.values()).sort((a, b) => b.createdAt - a.createdAt);
  }

  subscribe(sessionId: string, res: Response): () => void {
    let subs = this.subscribers.get(sessionId);
    if (!subs) {
      subs = new Set();
      this.subscribers.set(sessionId, subs);
    }
    subs.add(res);

    const state = this.sessions.get(sessionId);
    if (state) {
      this.writeEvent(res, { type: 'snapshot', seq: state.seq, state });
    }

    return () => {
      subs?.delete(res);
    };
  }

  private writeEvent(res: Response, payload: SSEPayload) {
    try {
      res.write(`id: ${payload.seq}\n`);
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    } catch {
      // Stream closed
    }
  }

  private broadcast(sessionId: string, makePayload: (seq: number) => SSEPayload) {
    const state = this.sessions.get(sessionId);
    if (!state) return;
    state.seq += 1;
    const payload = makePayload(state.seq);
    const subs = this.subscribers.get(sessionId);
    if (subs) {
      for (const res of subs) {
        this.writeEvent(res, payload);
      }
    }
  }

  bumpEpoch(sessionId: string): number {
    const state = this.sessions.get(sessionId);
    if (!state) return 0;
    state.epoch += 1;
    return state.epoch;
  }

  appendTranscript(sessionId: string, segment: TranscriptSegment) {
    const state = this.sessions.get(sessionId);
    if (!state) return;
    const idx = state.transcript.findIndex((t) => t.id === segment.id);
    if (idx >= 0) {
      state.transcript[idx] = segment;
    } else {
      state.transcript.push(segment);
    }
    this.broadcast(sessionId, (seq) => ({ type: 'transcript', seq, segment }));
    this.persistAsync(state);
  }

  upsertSpec(sessionId: string, item: SpecItem, replacesId?: string) {
    const state = this.sessions.get(sessionId);
    if (!state) return;
    if (replacesId) {
      const idx = state.specs.findIndex((s) => s.id === replacesId);
      if (idx >= 0) {
        state.specs[idx] = item;
      } else {
        state.specs.push(item);
      }
    } else {
      const existing = state.specs.findIndex((s) => s.id === item.id);
      if (existing >= 0) {
        state.specs[existing] = item;
      } else {
        state.specs.push(item);
      }
    }
    this.broadcast(sessionId, (seq) => ({ type: 'spec_upsert', seq, item, replacesId }));
    this.persistAsync(state);
  }

  removeSpec(sessionId: string, id: string) {
    const state = this.sessions.get(sessionId);
    if (!state) return;
    const before = state.specs.length;
    state.specs = state.specs.filter((s) => s.id !== id);
    if (state.specs.length !== before) {
      this.broadcast(sessionId, (seq) => ({ type: 'spec_remove', seq, id }));
      this.persistAsync(state);
    }
  }

  addContradiction(sessionId: string, item: ContradictionItem) {
    const state = this.sessions.get(sessionId);
    if (!state) return;
    if (state.contradictions.some((c) => c.id === item.id)) return;
    state.contradictions.push(item);
    this.broadcast(sessionId, (seq) => ({ type: 'contradiction_added', seq, item }));
    this.persistAsync(state);
  }

  setDesignTokens(sessionId: string, tokens: string) {
    const state = this.sessions.get(sessionId);
    if (!state) return;
    state.designTokens = tokens;
    this.broadcast(sessionId, (seq) => ({ type: 'session_meta', seq, designTokens: tokens }));
  }

  enableLane(sessionId: string, lane: ArtifactLane) {
    const state = this.sessions.get(sessionId);
    if (!state) return;
    if (!state.enabledLanes.includes(lane)) {
      state.enabledLanes = [...state.enabledLanes, lane];
      this.broadcast(sessionId, (seq) => ({
        type: 'session_meta',
        seq,
        enabledLanes: state.enabledLanes,
      }));
      this.persistAsync(state);
    }
  }

  updateLaneStatus(sessionId: string, lane: ArtifactLane, patch: Partial<LaneRuntimeState>) {
    const state = this.sessions.get(sessionId);
    if (!state) return;
    state.lanes[lane] = {
      ...state.lanes[lane],
      ...patch,
    };
    this.broadcast(sessionId, (seq) => ({
      type: 'lane_status',
      seq,
      lane: state.lanes[lane],
    }));
  }

  /**
   * Linearizable CAS Commit Gate.
   * Rejects any artifact commit whose `baseEpoch` is older than the lane's
   * latest committed epoch, preventing stale background agents from clobbering
   * newer client requirements.
   */
  commitArtifactCAS(
    sessionId: string,
    artifact: ArtifactVersion,
  ): { committed: boolean; reason?: string } {
    const state = this.sessions.get(sessionId);
    if (!state) return { committed: false, reason: 'session_not_found' };

    const laneState = state.lanes[artifact.lane];
    if (artifact.baseEpoch < laneState.currentEpoch) {
      laneState.fencedDrops += 1;
      const notice: CasFenceNotice = {
        lane: artifact.lane,
        staleBaseEpoch: artifact.baseEpoch,
        currentEpoch: laneState.currentEpoch,
        reason: `Fenced stale ${artifact.tier} commit (baseEpoch ${artifact.baseEpoch} < currentEpoch ${laneState.currentEpoch})`,
        timestamp: Date.now(),
      };
      this.broadcast(sessionId, (seq) => ({ type: 'cas_fenced', seq, notice }));
      this.updateLaneStatus(sessionId, artifact.lane, { fencedDrops: laneState.fencedDrops });
      return { committed: false, reason: notice.reason };
    }

    // Commit monotonically
    state.artifacts[artifact.lane].push(artifact);
    laneState.currentEpoch = Math.max(laneState.currentEpoch, artifact.epoch);
    laneState.lastCommitMs = artifact.durationMs;

    this.broadcast(sessionId, (seq) => ({
      type: 'artifact_committed',
      seq,
      artifact,
      sessionEpoch: state.epoch,
    }));
    this.persistAsync(state);
    return { committed: true };
  }

  getLatestArtifact(sessionId: string, lane: ArtifactLane): ArtifactVersion | undefined {
    const state = this.sessions.get(sessionId);
    if (!state) return undefined;
    const list = state.artifacts[lane];
    return list.length > 0 ? list[list.length - 1] : undefined;
  }
}

export const epochStore = new EpochStore();
