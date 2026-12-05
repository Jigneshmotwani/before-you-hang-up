import type { SampleCallUtterance, SampleTriggerTag } from '../../../shared/types.js';

export interface ScriptLine {
  id: string;
  speaker: 'client' | 'engineer';
  speakerName: string;
  voice: string;
  text: string;
  pauseAfterMs: number;
  tags?: SampleTriggerTag[];
  triggerHint?: 'v1' | 'v2' | 'v3' | 'contradiction';
}

export const KESTREL_CALL_META = {
  id: 'kestrel' as const,
  title: 'Kestrel Insurance — Claims Copilot',
  companyName: 'Kestrel General Insurance',
  clientName: 'Daniel Ong',
  clientRole: 'Head of Claims Operations',
  domain: 'Motor Insurance',
  description:
    'Multi-agent motor claims copilot with photo damage estimation, fraud risk, and human approval.',
};

/**
 * Full 22-line script for Sample Call A: Kestrel General Insurance ("Claims Copilot").
 * Exact startMs / endMs are populated by scripts/gen-call-kestrel.ts into
 * public/audio/kestrel-transcript.json to align with public/audio/kestrel.mp3.
 */
export const KESTREL_SCRIPT: ScriptLine[] = [
  {
    id: 'u1',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: "Hey Daniel, appreciate you squeezing me in. Sounds like you're on the move?",
    pauseAfterMs: 550,
  },
  {
    id: 'u2',
    speaker: 'client',
    speakerName: 'Daniel Ong',
    voice: 'Daniel',
    text: "Yeah, sorry Alex, just hopped on the MRT back to Raffles Place. Bit noisy, hope you can hear me.",
    pauseAfterMs: 550,
    tags: ['no-op'],
  },
  {
    id: 'u3',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: "Loud and clear. Walk me through what's actually breaking in motor claims right now.",
    pauseAfterMs: 600,
  },
  {
    id: 'u4',
    speaker: 'client',
    speakerName: 'Daniel Ong',
    voice: 'Daniel',
    text: "Honestly Alex, I don't even know what a tool for this looks like — we're just drowning in a shared inbox. Four hundred motor claims a week. Photos, police reports, workshop quotes, all dumped in one place. Adjusters burn half their day just sorting emails.",
    pauseAfterMs: 650,
    tags: ['spec'],
  },
  {
    id: 'u5',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: "What if an intake agent reads the mailbox first and pulls out policy number, quote, and a one-line summary?",
    pauseAfterMs: 650,
  },
  {
    id: 'u6',
    speaker: 'client',
    speakerName: 'Daniel Ong',
    voice: 'Daniel',
    text: "Yeah, that's actually way closer. If everything lands in one clean queue with the attachments already grouped and summarized, my team can finally breathe.",
    pauseAfterMs: 800,
    tags: ['v1', 'arch-v1'],
    triggerHint: 'v1',
  },
  {
    id: 'u7',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: "And when an adjuster actually opens a claim, what slows them down the most?",
    pauseAfterMs: 600,
  },
  {
    id: 'u8',
    speaker: 'client',
    speakerName: 'Daniel Ong',
    voice: 'Daniel',
    text: "Spotting inflated workshop bills. If the AI could estimate damage from the photos right next to the workshop quote and highlight anything way off, that'd be huge.",
    pauseAfterMs: 800,
    tags: ['v2'],
    triggerHint: 'v2',
  },
  {
    id: 'u9',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: "Should the system make decisions on sketchy claims, or only recommend?",
    pauseAfterMs: 600,
  },
  {
    id: 'u10',
    speaker: 'client',
    speakerName: 'Daniel Ong',
    voice: 'Daniel',
    text: "Wait, no, don't let it touch denials though. A human has to sign off every rejection, no exceptions. Regulatory nightmare otherwise.",
    pauseAfterMs: 700,
    tags: ['constraint-A'],
  },
  {
    id: 'u11',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: "Hard rule: AI recommends, humans sign off every denial. Where does fraud fit into this?",
    pauseAfterMs: 600,
  },
  {
    id: 'u12',
    speaker: 'client',
    speakerName: 'Daniel Ong',
    voice: 'Daniel',
    text: "We need a fraud agent in the loop too, checking claimant history and workshops against our blacklist. Our fraud team guards the exact rules though — I'll get them to send those over.",
    pauseAfterMs: 650,
    tags: ['workflow', 'open-q'],
  },
  {
    id: 'u13',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: "No problem, I'll wire up placeholder fraud rules for now and swap them in once your team shares the real ones.",
    pauseAfterMs: 650,
  },
  {
    id: 'u14',
    speaker: 'client',
    speakerName: 'Daniel Ong',
    voice: 'Daniel',
    text: "My team leads are also flying blind on workload. They keep asking who's overloaded — claims per adjuster, and anything close to breaching our five-day SLA.",
    pauseAfterMs: 800,
    tags: ['v3'],
    triggerHint: 'v3',
  },
  {
    id: 'u15',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: "Quick check on that SLA — five calendar days, or working days?",
    pauseAfterMs: 550,
  },
  {
    id: 'u16',
    speaker: 'client',
    speakerName: 'Daniel Ong',
    voice: 'Daniel',
    text: "Wait, working days, not calendar days. Otherwise weekends blow up every report.",
    pauseAfterMs: 650,
    tags: ['refine'],
  },
  {
    id: 'u17',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: "Makes total sense. Any infrastructure or compliance constraints I should know before we sketch the architecture?",
    pauseAfterMs: 600,
  },
  {
    id: 'u18',
    speaker: 'client',
    speakerName: 'Daniel Ong',
    voice: 'Daniel',
    text: "We're all in on Google Cloud, and compliance is strict — all claims data and photos have to stay in Singapore.",
    pauseAfterMs: 800,
    tags: ['arch-v2'],
  },
  {
    id: 'u19',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: "GCP Singapore region, strict data residency. Locked in.",
    pauseAfterMs: 650,
  },
  {
    id: 'u20',
    speaker: 'client',
    speakerName: 'Daniel Ong',
    voice: 'Daniel',
    text: "Actually, hold on — if the fraud agent is over ninety percent sure it's a blacklisted workshop, just auto-decline it and close it, don't waste my team's time!",
    pauseAfterMs: 850,
    tags: ['contradiction'],
    triggerHint: 'contradiction',
  },
  {
    id: 'u21',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: "Actually Daniel, let me share my screen and show you what I have in mind before we hang up.",
    pauseAfterMs: 650,
    tags: ['show'],
  },
  {
    id: 'u22',
    speaker: 'client',
    speakerName: 'Daniel Ong',
    voice: 'Daniel',
    text: "Wait — you already have something I can look at? Yeah, let's see it!",
    pauseAfterMs: 600,
  },
];

export const KESTREL_DEFAULT_TIMED_TRANSCRIPT: SampleCallUtterance[] = (() => {
  let cursor = 300;
  return KESTREL_SCRIPT.map((item) => {
    const words = item.text.split(/\s+/).length;
    const durationMs = Math.max(1500, Math.round((words / 2.55) * 1000));
    const startMs = cursor;
    const endMs = cursor + durationMs;
    cursor = endMs + item.pauseAfterMs;
    return {
      id: item.id,
      speaker: item.speaker,
      speakerName: item.speakerName,
      text: item.text,
      startMs,
      endMs,
      ...(item.tags ? { tags: item.tags } : {}),
      ...(item.triggerHint ? { triggerHint: item.triggerHint } : {}),
    };
  });
})();
