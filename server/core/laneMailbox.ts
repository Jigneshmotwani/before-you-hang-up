import type { ArtifactLane, AudioAnchor } from '../../shared/types.js';

export interface LaneJob {
  epoch: number;
  tier: 'fast' | 'polish';
  reason: string;
  anchor: AudioAnchor;
  deltaSummary: string[];
}

/**
 * Deadlock-Free 1-Slot Coalescing Mailbox ("Latest-Wins").
 *
 * Guarantees:
 * 1. Zero locks held across LLM I/O.
 * 2. Bounded queue depth (size = 1 pending slot): multiple rapid client
 *    statements coalesce into a single batched delta instead of piling up.
 * 3. Preemption of background polish: a new `fast` client-driven job aborts
 *    any in-flight `polish` job immediately via AbortController.
 * 4. Hard per-job timeout prevents starvation or hanging lanes.
 */
export class CoalescingLaneMailbox {
  private running = false;
  private gen = 0;
  private runningTier: 'fast' | 'polish' | null = null;
  private activeAbort: AbortController | null = null;
  private pending: LaneJob | null = null;

  constructor(
    public readonly lane: ArtifactLane,
    private readonly executor: (job: LaneJob, signal: AbortSignal) => Promise<void>,
    private readonly onPendingChange: (pendingCount: number) => void,
    private readonly timeoutMs = 42_000,
  ) {}

  enqueue(job: LaneJob) {
    // If a client-driven fast job arrives while a low-priority polish job is running,
    // immediately abort the polish job so perceived latency stays minimal.
    if (job.tier === 'fast' && this.running && this.runningTier === 'polish') {
      this.activeAbort?.abort('preempted_by_new_client_requirement');
    }

    if (this.pending) {
      // Coalesce into depth-1 slot: latest epoch wins, accumulate delta summaries
      if (job.tier === 'polish' && this.pending.tier === 'fast') {
        // Never let a background polish overwrite a queued client-driven fast job
        return;
      }
      this.pending = {
        epoch: Math.max(this.pending.epoch, job.epoch),
        tier: job.tier === 'fast' || this.pending.tier === 'fast' ? 'fast' : 'polish',
        reason: job.reason,
        anchor: job.anchor,
        deltaSummary: [...this.pending.deltaSummary, ...job.deltaSummary].slice(-6),
      };
    } else {
      this.pending = job;
    }

    this.onPendingChange(1);
    void this.drain();
  }

  private async drain() {
    if (this.running) return;
    this.running = true;
    const run = ++this.gen;

    try {
      while (this.pending) {
        const nextJob = this.pending;
        this.pending = null;
        this.onPendingChange(0);

        this.runningTier = nextJob.tier;
        const controller = new AbortController();
        this.activeAbort = controller;

        const timer = setTimeout(() => {
          controller.abort('lane_timeout');
        }, this.timeoutMs);

        try {
          await this.executor(nextJob, controller.signal);
        } catch (err) {
          if (!controller.signal.aborted) {
            console.error(`[Lane:${this.lane}] Job error:`, err);
          }
        } finally {
          clearTimeout(timer);
          if (this.activeAbort === controller) {
            this.activeAbort = null;
            this.runningTier = null;
          }
        }
      }
    } finally {
      if (this.gen === run) {
        this.running = false;
      }
    }
  }

  abortAll() {
    this.pending = null;
    this.activeAbort?.abort('session_reset');
  }
}
