import type {
  ArtifactLane,
  ArtifactVersion,
  AudioAnchor,
  ContradictionItem,
  SpecItem,
  TranscriptSegment,
} from '../../shared/types.js';
import { epochStore } from './epochStore.js';
import { CoalescingLaneMailbox, type LaneJob } from './laneMailbox.js';
import {
  buildOptimisticSpecPlaceholder,
  extractSpecsFromUtterance,
  type ExtractionResult,
} from '../agents/specExtractor.js';
import {
  buildCloserHtmlPrototype,
  buildOrPatchHtmlPrototype,
} from '../agents/htmlBuilder.js';
import { polishHtmlPrototype } from '../agents/htmlPolishAgent.js';
import { buildArchitectureArtifact } from '../agents/archBuilder.js';
import { buildSlidesArtifact } from '../agents/slidesBuilder.js';
import { detectContradiction } from '../agents/contradictionAgent.js';
import { clearFollowUpEmailCache, prewarmFollowUpEmail } from '../agents/emailAgent.js';

interface SessionPipeline {
  mailboxes: Record<ArtifactLane, CoalescingLaneMailbox>;
}

const SLIDES_INTENT_RE =
  /\b(slides?|deck|pitch|presentation|powerpoint|partners|keynote|board\s+deck)\b/i;

const ARCH_INTENT_RE =
  /\b(gcp|google\s+cloud|cloud\s+run|vertex|bigquery|pub\/sub|firestore|singapore|asia-southeast1|data\s+residency|architecture|diagram|workflow|multi-agent|guardrail|fraud\s+agent|intake\s+agent|triage\s+agent|monitor\s+agent|sensors?)\b/i;

function makeAnchor(segment: TranscriptSegment): AudioAnchor {
  return {
    utteranceId: segment.id,
    speaker: segment.speaker,
    speakerName: segment.speakerName,
    quote: segment.text,
    startMs: segment.startMs,
    endMs: segment.endMs,
  };
}

/**
 * Acyclic Multi-Lane Linearizable DAG Orchestrator:
 *   Utterance / Steer -> Optimistic Spec Shimmer
 *     -> Fast Grounded Spec Extractor + Parallel Contradiction Catcher
 *     -> Dynamic Lane Activation (`enableLane`) + Independent Fan-Out to 3 Mailboxes (html, arch, slides)
 *     -> Continuous Background Refinement (`polish` on html after `fast` commit)
 *     -> Linearizable CAS Commit Gate
 */
export class SessionOrchestrator {
  private pipelines = new Map<string, SessionPipeline>();
  private shareUrls = new Map<string, string>();

  setShareUrl(sessionId: string, shareUrl: string) {
    if (shareUrl.trim()) {
      this.shareUrls.set(sessionId, shareUrl.trim());
    }
  }

  private getOrCreatePipeline(sessionId: string): SessionPipeline {
    let pipe = this.pipelines.get(sessionId);
    if (pipe) return pipe;

    const createMailbox = (lane: ArtifactLane) =>
      new CoalescingLaneMailbox(
        lane,
        (job, signal) => this.executeLaneJob(sessionId, lane, job, signal),
        (pendingCount) => epochStore.updateLaneStatus(sessionId, lane, { pendingCount }),
      );

    pipe = {
      mailboxes: {
        html: createMailbox('html'),
        arch: createMailbox('arch'),
        slides: createMailbox('slides'),
      },
    };
    this.pipelines.set(sessionId, pipe);
    return pipe;
  }

  resetSession(sessionId: string) {
    clearFollowUpEmailCache(sessionId);
    this.shareUrls.delete(sessionId);
    const pipe = this.pipelines.get(sessionId);
    if (pipe) {
      pipe.mailboxes.html.abortAll();
      pipe.mailboxes.arch.abortAll();
      pipe.mailboxes.slides.abortAll();
      this.pipelines.delete(sessionId);
    }
  }

  private resolveTriggeredLanes(
    enabledLanes: ArtifactLane[],
    segment: TranscriptSegment,
    extraction: ExtractionResult,
  ): Record<ArtifactLane, boolean> {
    if (segment.tag === 'no-op' || segment.tag === 'show') {
      return { html: false, arch: false, slides: false };
    }

    const text = segment.text;
    const isSteer = segment.speaker === 'steer';
    const isClientOrSteer = segment.speaker === 'client' || isSteer;

    const explicitSlides =
      segment.tag === 'slides' || (isClientOrSteer && SLIDES_INTENT_RE.test(text));
    const explicitArch =
      segment.tag === 'arch-v1' ||
      segment.tag === 'arch-v2' ||
      segment.tag === 'workflow' ||
      (isClientOrSteer && ARCH_INTENT_RE.test(text));
    const explicitHtml =
      segment.tag === 'v1' || segment.tag === 'v2' || segment.tag === 'v3';

    let html = extraction.shouldRebuildHtml || explicitHtml;
    const arch = extraction.shouldUpdateArch || explicitArch;
    // Slides tab is ONLY activated when slides/deck/pitch/partners are requested,
    // or refreshed once already enabled for the session.
    const slides =
      explicitSlides || (enabledLanes.includes('slides') && extraction.shouldUpdateSlides);

    // Typed steering should always route to at least one artifact lane
    if (isSteer && !html && !arch && !slides) {
      html = true;
    }

    return { html, arch, slides };
  }

  private async runContradictionCheck(
    sessionId: string,
    segment: TranscriptSegment,
    priorSpecsSnapshot: SpecItem[],
    priorContradictionsSnapshot: ContradictionItem[],
    epoch: number,
  ) {
    try {
      const detected = await detectContradiction({
        segment,
        existingSpecs: priorSpecsSnapshot,
        existingContradictions: priorContradictionsSnapshot,
        epoch,
      });
      if (!detected) return;

      const currentSession = epochStore.getSession(sessionId);
      if (!currentSession) return;

      const alreadyLogged = currentSession.contradictions.some(
        (c) =>
          c.id === detected.id ||
          (c.anchorA.utteranceId === detected.anchorA.utteranceId &&
            c.anchorB.utteranceId === detected.anchorB.utteranceId) ||
          c.anchorB.utteranceId === detected.anchorB.utteranceId,
      );
      if (!alreadyLogged) {
        epochStore.addContradiction(sessionId, detected);
      }
    } catch (err) {
      console.warn('[Orchestrator] Async contradiction check failed:', err);
    }
  }

  async ingestUtterance(sessionId: string, segment: TranscriptSegment, shareUrl?: string) {
    const session = epochStore.getSession(sessionId);
    if (!session) return;

    if (shareUrl?.trim()) {
      this.shareUrls.set(sessionId, shareUrl.trim());
    }
    const effectiveShareUrl = shareUrl?.trim() || this.shareUrls.get(sessionId);

    // 1. Append live transcript immediately (0ms perceived latency)
    epochStore.appendTranscript(sessionId, segment);
    if (!segment.isFinal) return;

    const lowerText = segment.text.toLowerCase();
    const isShowOrClosingCue =
      segment.tag === 'show' ||
      lowerText.includes('share my screen') ||
      lowerText.includes('before we hang up') ||
      lowerText.includes('can we see it');

    // Deliberate small-talk / show cue: record transcript only, trigger zero rebuilds
    // Still pre-draft follow-up email when nearing/hitting end of call so Show Client opens in 0ms.
    if (segment.tag === 'no-op' || segment.tag === 'show') {
      const currentSession = epochStore.getSession(sessionId);
      if (
        currentSession &&
        (isShowOrClosingCue ||
          (currentSession.specs.length >= 3 &&
            (currentSession.artifacts.html?.length ?? 0) >= 1))
      ) {
        void prewarmFollowUpEmail(currentSession, effectiveShareUrl);
      }
      return;
    }

    const epoch = epochStore.bumpEpoch(sessionId);
    const priorSpecsSnapshot = [...session.specs];
    const priorContradictionsSnapshot = [...session.contradictions];

    // 2. Optimistic UI: emit shimmering spec placeholder right away for client utterances
    const optimistic = buildOptimisticSpecPlaceholder(segment, epoch);
    if (optimistic) {
      epochStore.upsertSpec(sessionId, optimistic);
    }

    // 3. Fire dedicated Contradiction Catcher asynchronously in parallel (NEVER blocks builds!)
    if (segment.speaker === 'client' || segment.speaker === 'steer') {
      void this.runContradictionCheck(
        sessionId,
        segment,
        priorSpecsSnapshot,
        priorContradictionsSnapshot,
        epoch,
      );
    }

    // 4. Fast Spec Extraction (<400ms–1.5s)
    const extraction = await extractSpecsFromUtterance(segment, priorSpecsSnapshot);

    const anchor = makeAnchor(segment);

    // Replace optimistic placeholder with grounded specs (or remove placeholder if pure small-talk)
    if (extraction.specs.length > 0) {
      extraction.specs.forEach((s, idx) => {
        const specItem: SpecItem = {
          id: `spec-${segment.id}-${idx}`,
          category: s.category,
          title: s.title,
          detail: s.detail,
          priority: s.priority,
          status: 'grounded',
          anchor,
          epoch,
          createdAt: Date.now(),
        };
        epochStore.upsertSpec(
          sessionId,
          specItem,
          idx === 0 && optimistic ? optimistic.id : undefined,
        );
      });
    } else if (optimistic) {
      // Broadcast explicit removal so optimistic shimmer card never sticks
      epochStore.removeSpec(sessionId, optimistic.id);
    }

    // 5. Dynamic lane activation & parallel deadlock-free fan-out to ALL 3 lanes
    const latestSession = epochStore.getSession(sessionId);
    if (!latestSession) return;

    const hasEnoughForEmail =
      latestSession.specs.length >= 3 && (latestSession.artifacts.html?.length ?? 0) >= 1;
    if (isShowOrClosingCue || hasEnoughForEmail) {
      void prewarmFollowUpEmail(latestSession, effectiveShareUrl);
    }

    const triggered = this.resolveTriggeredLanes(
      latestSession.enabledLanes,
      segment,
      extraction,
    );

    const pipe = this.getOrCreatePipeline(sessionId);
    const deltaText = extraction.rebuildSummary || segment.text;

    if (triggered.html) {
      epochStore.enableLane(sessionId, 'html');
      pipe.mailboxes.html.enqueue({
        epoch,
        tier: 'fast',
        reason: extraction.rebuildSummary || 'Update interactive HTML prototype',
        anchor,
        deltaSummary: [deltaText],
      });
    }

    if (triggered.arch) {
      epochStore.enableLane(sessionId, 'arch');
      pipe.mailboxes.arch.enqueue({
        epoch,
        tier: 'fast',
        reason: extraction.rebuildSummary || 'Update GCP architecture & agent workflow diagram',
        anchor,
        deltaSummary: [deltaText],
      });
    }

    if (triggered.slides) {
      epochStore.enableLane(sessionId, 'slides');
      pipe.mailboxes.slides.enqueue({
        epoch,
        tier: 'fast',
        reason: extraction.rebuildSummary || 'Build executive pitch slides deck',
        anchor,
        deltaSummary: [deltaText],
      });
    }
  }

  /**
   * Typed Steering: logs a live FDE steering instruction into the transcript,
   * extracts any grounded specs, and routes directly to the artifact builders.
   */
  async ingestSteer(sessionId: string, text: string, currentMs: number, shareUrl?: string) {
    const trimmed = text.trim();
    if (!trimmed) return;

    const segment: TranscriptSegment = {
      id: `steer-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      speaker: 'steer',
      speakerName: 'You (Steer)',
      text: trimmed,
      startMs: currentMs,
      endMs: currentMs + 2_000,
      isFinal: true,
    };

    await this.ingestUtterance(sessionId, segment, shareUrl);
  }

  /**
   * Closer Build: triggers a final convergence & polish pass on the active
   * HTML prototype using `buildCloserHtmlPrototype` (`gemini-4-neon`).
   */
  async runCloserPass(sessionId: string, shareUrl?: string): Promise<ArtifactVersion | null> {
    const session = epochStore.getSession(sessionId);
    if (!session) return null;

    if (shareUrl?.trim()) {
      this.shareUrls.set(sessionId, shareUrl.trim());
    }
    const effectiveShareUrl = shareUrl?.trim() || this.shareUrls.get(sessionId);

    const latest = epochStore.getLatestArtifact(sessionId, 'html');
    if (!latest) {
      void prewarmFollowUpEmail(session, effectiveShareUrl);
      return null;
    }

    const epoch = epochStore.bumpEpoch(sessionId);
    // Pre-draft follow-up email immediately in parallel so Show Client email opens with 0ms wait
    void prewarmFollowUpEmail(session, effectiveShareUrl);
    const baseEpoch = session.lanes.html.currentEpoch;
    const startedAt = Date.now();

    const anchor: AudioAnchor = latest.causeAnchor;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort('closer_timeout'), 35_000);

    epochStore.updateLaneStatus(sessionId, 'html', {
      status: 'polishing_bg',
      activeTaskNote: 'Final closer convergence pass',
      startedAt,
    });

    try {
      const built = await buildCloserHtmlPrototype({
        session,
        latestArtifact: latest,
        signal: controller.signal,
      });

      if (controller.signal.aborted || !built) return null;

      if (built.designTokens && !session.designTokens) {
        epochStore.setDesignTokens(sessionId, built.designTokens);
      }

      const nextMajor = latest.version;
      const nextMinor = (latest.minorVersion ?? 0) + 1;

      const artifact: ArtifactVersion = {
        id: `html-v${nextMajor}.${nextMinor}-${Date.now()}`,
        lane: 'html',
        version: nextMajor,
        minorVersion: nextMinor,
        label: `v${nextMajor}.${nextMinor}`,
        epoch,
        baseEpoch,
        tier: 'polish',
        summary: built.summary || `${latest.summary} (Closer Polish)`,
        patchNote: built.patchNote || 'Final convergence polish pass before handoff.',
        causeAnchor: anchor,
        html: built.html,
        sections: built.sections,
        createdAt: Date.now(),
        durationMs: Date.now() - startedAt,
        engine: built.engine,
      };

      const res = epochStore.commitArtifactCAS(sessionId, artifact);
      return res.committed ? artifact : null;
    } catch (err) {
      if (!controller.signal.aborted) {
        console.error('[Orchestrator] Closer pass failed:', err);
      }
      return null;
    } finally {
      clearTimeout(timer);
      epochStore.updateLaneStatus(sessionId, 'html', {
        status: 'idle',
        activeTaskNote: undefined,
      });
    }
  }

  private async executeLaneJob(
    sessionId: string,
    lane: ArtifactLane,
    job: LaneJob,
    signal: AbortSignal,
  ) {
    const session = epochStore.getSession(sessionId);
    if (!session) return;

    const baseEpoch = session.lanes[lane].currentEpoch;
    const startedAt = Date.now();

    epochStore.updateLaneStatus(sessionId, lane, {
      status: job.tier === 'fast' ? 'building_fast' : 'polishing_bg',
      activeTaskNote: job.reason,
      startedAt,
    });

    try {
      if (lane === 'html') {
        const latest = epochStore.getLatestArtifact(sessionId, 'html');

        if (job.tier === 'polish') {
          if (!latest) return;
          const polished = await polishHtmlPrototype({
            session,
            currentArtifact: latest,
            signal,
          });

          if (signal.aborted || !polished) return;

          const nextMajor = latest.version;
          const nextMinor = (latest.minorVersion ?? 0) + 1;

          const artifact: ArtifactVersion = {
            id: `html-v${nextMajor}.${nextMinor}-${Date.now()}`,
            lane: 'html',
            version: nextMajor,
            minorVersion: nextMinor,
            label: `v${nextMajor}.${nextMinor}`,
            epoch: job.epoch,
            baseEpoch,
            tier: 'polish',
            summary: polished.summary || latest.summary,
            patchNote: polished.patchNote || 'Background visual & interaction refinement.',
            causeAnchor: job.anchor,
            html: polished.html,
            sections: polished.sections ?? latest.sections,
            createdAt: Date.now(),
            durationMs: Date.now() - startedAt,
            engine: polished.engine,
          };

          epochStore.commitArtifactCAS(sessionId, artifact);
          return;
        }

        const built = await buildOrPatchHtmlPrototype({
          session,
          latestArtifact: latest,
          anchor: job.anchor,
          deltaSummary: job.deltaSummary,
          signal,
        });

        if (signal.aborted) return;

        if (built.designTokens && !session.designTokens) {
          epochStore.setDesignTokens(sessionId, built.designTokens);
        }

        const nextMajor = (latest?.version ?? 0) + 1;
        const nextMinor = 0;

        const artifact: ArtifactVersion = {
          id: `html-v${nextMajor}.${nextMinor}-${Date.now()}`,
          lane: 'html',
          version: nextMajor,
          minorVersion: nextMinor,
          label: `v${nextMajor}.${nextMinor}`,
          epoch: job.epoch,
          baseEpoch,
          tier: 'fast',
          summary: built.summary,
          patchNote: built.patchNote,
          causeAnchor: job.anchor,
          html: built.html,
          sections: built.sections,
          createdAt: Date.now(),
          durationMs: Date.now() - startedAt,
          engine: built.engine,
        };

        const commitResult = epochStore.commitArtifactCAS(sessionId, artifact);

        // Continuous Background Refinement: immediately queue a low-priority polish
        // pass on the same mailbox (preempted automatically if client speaks again,
        // and CAS-fenced if stale).
        if (commitResult.committed) {
          const pipe = this.pipelines.get(sessionId);
          pipe?.mailboxes.html.enqueue({
            epoch: job.epoch,
            tier: 'polish',
            reason: `Background polish for v${nextMajor}.0`,
            anchor: job.anchor,
            deltaSummary: job.deltaSummary,
          });
        }
        return;
      }

      if (lane === 'arch') {
        const latest = epochStore.getLatestArtifact(sessionId, 'arch');
        const built = await buildArchitectureArtifact({
          session,
          latestArtifact: latest,
          anchor: job.anchor,
          deltaSummary: job.deltaSummary,
          signal,
        });

        if (signal.aborted || !built) return;

        const nextMajor = (latest?.version ?? 0) + 1;
        const artifact: ArtifactVersion = {
          id: `arch-v${nextMajor}.0-${Date.now()}`,
          lane: 'arch',
          version: nextMajor,
          minorVersion: 0,
          label: `v${nextMajor}.0`,
          epoch: job.epoch,
          baseEpoch,
          tier: job.tier,
          summary: built.summary,
          patchNote: built.patchNote,
          causeAnchor: job.anchor,
          html: built.html,
          sections: built.sections,
          createdAt: Date.now(),
          durationMs: Date.now() - startedAt,
          engine: built.engine,
        };

        epochStore.commitArtifactCAS(sessionId, artifact);
        return;
      }

      if (lane === 'slides') {
        const latest = epochStore.getLatestArtifact(sessionId, 'slides');
        const built = await buildSlidesArtifact({
          session,
          latestArtifact: latest,
          anchor: job.anchor,
          deltaSummary: job.deltaSummary,
          signal,
        });

        if (signal.aborted || !built) return;

        const nextMajor = (latest?.version ?? 0) + 1;
        const artifact: ArtifactVersion = {
          id: `slides-v${nextMajor}.0-${Date.now()}`,
          lane: 'slides',
          version: nextMajor,
          minorVersion: 0,
          label: `v${nextMajor}.0`,
          epoch: job.epoch,
          baseEpoch,
          tier: job.tier,
          summary: built.summary,
          patchNote: built.patchNote,
          causeAnchor: job.anchor,
          html: built.html,
          sections: built.sections,
          createdAt: Date.now(),
          durationMs: Date.now() - startedAt,
          engine: built.engine,
        };

        epochStore.commitArtifactCAS(sessionId, artifact);
      }
    } finally {
      epochStore.updateLaneStatus(sessionId, lane, {
        status: 'idle',
        activeTaskNote: undefined,
      });
    }
  }
}

export const orchestrator = new SessionOrchestrator();

export function ingestSteer(sessionId: string, text: string, currentMs: number): Promise<void> {
  return orchestrator.ingestSteer(sessionId, text, currentMs);
}

export function runCloserPass(sessionId: string, shareUrl?: string): Promise<ArtifactVersion | null> {
  return orchestrator.runCloserPass(sessionId, shareUrl);
}
