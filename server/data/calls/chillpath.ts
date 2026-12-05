import type { SampleTriggerTag } from '../../../shared/types.js';

export interface ChillpathScriptLine {
  id: string;
  speaker: 'client' | 'engineer';
  speakerName: string;
  voice: string;
  text: string;
  pauseAfterMs: number;
  tags?: SampleTriggerTag[];
  triggerHint?: 'v1' | 'v2' | 'v3' | 'contradiction';
}

export const CHILLPATH_CALL_META = {
  id: 'chillpath' as const,
  title: 'Chillpath Cold Chain — Exception Agent',
  companyName: 'Chillpath Cold Chain',
  clientName: 'Priya Nair',
  clientRole: 'Head of Operations',
  domain: 'Refrigerated delivery of vaccines and seafood (40 vans)',
  description:
    'An event-driven agent system on Google Cloud. Sensor readings stream in, and when a fridge is about to fail, agents calculate spoilage risk and plan a cargo swap at the nearest depot for one-tap dispatcher approval.',
};

/**
 * Full scripted discovery call for Sample Call B (Chillpath Cold Chain: "Exception Agent").
 * Exact startMs / endMs are populated by scripts/gen-call-chillpath.ts into
 * public/audio/chillpath-transcript.json so Click-to-Verify aligns to the millisecond.
 */
export const CHILLPATH_SCRIPT: ChillpathScriptLine[] = [
  {
    id: 'u1',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: 'Hey Priya, thanks for squeezing me in. Rough morning at the warehouse?',
    pauseAfterMs: 400,
  },
  {
    id: 'u2',
    speaker: 'client',
    speakerName: 'Priya Nair (Head of Operations)',
    voice: 'Sarah',
    text: "Ha, freezing literally. I've got fifteen minutes before the next dispatch shift, let's jump in.",
    pauseAfterMs: 450,
    tags: ['no-op'],
  },
  {
    id: 'u3',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: 'Walk me through what actually breaks on a bad day — forget software for a second.',
    pauseAfterMs: 450,
  },
  {
    id: 'u4',
    speaker: 'client',
    speakerName: 'Priya Nair (Head of Operations)',
    voice: 'Sarah',
    text: 'We run forty refrigerated vans with vaccines and seafood. A reefer warms up in traffic, nobody catches it, and suddenly our WhatsApp group explodes after a clinic rejects the delivery.',
    pauseAfterMs: 550,
    tags: ['spec'],
  },
  {
    id: 'u5',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: 'Brutal. What if a monitoring agent watches the IoT feed and flags only vans warming above two degrees, with a live route map?',
    pauseAfterMs: 500,
  },
  {
    id: 'u6',
    speaker: 'client',
    speakerName: 'Priya Nair (Head of Operations)',
    voice: 'Sarah',
    text: 'Okay, yeah — seeing every van on one map where warming units turn red right away would beat chasing spreadsheets.',
    pauseAfterMs: 700,
    tags: ['v1', 'arch-v1'],
    triggerHint: 'v1',
  },
  {
    id: 'u7',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: 'And when a van goes red, is an alert to dispatch enough?',
    pauseAfterMs: 450,
  },
  {
    id: 'u8',
    speaker: 'client',
    speakerName: 'Priya Nair (Head of Operations)',
    voice: 'Sarah',
    text: 'No, not just an alert — we already drown in alerts. Tell us what cargo is inside, minutes until spoilage, and what the nearest backup depot is to swap it.',
    pauseAfterMs: 700,
    tags: ['v2', 'workflow'],
    triggerHint: 'v2',
  },
  {
    id: 'u9',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: 'Got it — the agent calculates spoilage risk and proposes the depot swap. Should it message the customer too?',
    pauseAfterMs: 450,
  },
  {
    id: 'u10',
    speaker: 'client',
    speakerName: 'Priya Nair (Head of Operations)',
    voice: 'Sarah',
    text: 'No, hard rule there. Dispatchers must call customers personally — AI never messages customers. We got burned by an auto-text before.',
    pauseAfterMs: 600,
    tags: ['constraint-A'],
  },
  {
    id: 'u11',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: 'Understood, human calls only. How should dispatch trigger the swap plan?',
    pauseAfterMs: 450,
  },
  {
    id: 'u12',
    speaker: 'client',
    speakerName: 'Priya Nair (Head of Operations)',
    voice: 'Sarah',
    text: "One button to approve the plan, and push the new depot route straight to the driver's phone.",
    pauseAfterMs: 700,
    tags: ['v3'],
    triggerHint: 'v3',
  },
  {
    id: 'u13',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: 'Are those company phones or personal ones?',
    pauseAfterMs: 400,
  },
  {
    id: 'u14',
    speaker: 'client',
    speakerName: 'Priya Nair (Head of Operations)',
    voice: 'Sarah',
    text: "Uh, a mix, I think? I'd have to check with HR.",
    pauseAfterMs: 450,
    tags: ['open-q'],
  },
  {
    id: 'u15',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: "Easy — we'll make the driver view a mobile web link. Where do sensor pings land today?",
    pauseAfterMs: 450,
  },
  {
    id: 'u16',
    speaker: 'client',
    speakerName: 'Priya Nair (Head of Operations)',
    voice: 'Sarah',
    text: 'Every van pings every minute into Google Cloud, and we store everything in BigQuery for pharma audits.',
    pauseAfterMs: 700,
    tags: ['arch-v2'],
  },
  {
    id: 'u17',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: 'Nice, the agent can read historical drift straight from BigQuery too.',
    pauseAfterMs: 450,
  },
  {
    id: 'u18',
    speaker: 'client',
    speakerName: 'Priya Nair (Head of Operations)',
    voice: 'Sarah',
    text: "Actually, when a vaccine van breaches four degrees, just auto-send the WhatsApp update to the clinic right away so they're not blindsided!",
    pauseAfterMs: 700,
    tags: ['contradiction'],
    triggerHint: 'contradiction',
  },
  {
    id: 'u19',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: "Gotcha — let's definitely revisit that clinic WhatsApp rule versus keeping comms manual.",
    pauseAfterMs: 450,
  },
  {
    id: 'u20',
    speaker: 'client',
    speakerName: 'Priya Nair (Head of Operations)',
    voice: 'Sarah',
    text: "Fair point. Anyway, I'm visual — can you send a rough mockup next week?",
    pauseAfterMs: 450,
    tags: ['show'],
  },
  {
    id: 'u21',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: 'Actually Priya, let me share my screen and show you what I have in mind before we hang up.',
    pauseAfterMs: 450,
  },
  {
    id: 'u22',
    speaker: 'client',
    speakerName: 'Priya Nair (Head of Operations)',
    voice: 'Sarah',
    text: "Wait, already? Oh awesome, yeah, let's see it!",
    pauseAfterMs: 400,
  },
];
