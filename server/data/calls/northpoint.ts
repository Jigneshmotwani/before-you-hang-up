import type { SampleTriggerTag } from '../../../shared/types.js';

export const NORTHPOINT_CALL_META = {
  id: 'northpoint' as const,
  title: 'Northpoint Clinics — Intake Agent',
  companyName: 'Northpoint Clinics',
  clientName: 'Dr Farah Rahman',
  clientRole: 'Medical Director',
  domain: 'Chain of 6 GP clinics (60–70 patients each morning)',
  description:
    'Multilingual patient intake agent via QR code with doctor triage summaries, Model Armor guardrails against medical advice, and partner pitch slides.',
};

export interface ScriptUtteranceSpec {
  id: string;
  speaker: 'client' | 'engineer';
  speakerName: string;
  voice: string;
  text: string;
  pauseAfterMs: number;
  tags?: SampleTriggerTag[];
  triggerHint?: 'v1' | 'v2' | 'v3' | 'contradiction';
}

/**
 * Sample Call C — Northpoint Clinics: "Intake Agent"
 * Realistic FDE discovery call with Dr Farah Rahman (Medical Director).
 * Exact startMs / endMs are populated by scripts/gen-call-northpoint.ts
 * into public/audio/northpoint-transcript.json.
 */
export const NORTHPOINT_SCRIPT: ScriptUtteranceSpec[] = [
  {
    id: 'u1',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: 'Hey Dr. Farah, thanks for squeezing me in between patients.',
    pauseAfterMs: 450,
  },
  {
    id: 'u2',
    speaker: 'client',
    speakerName: 'Dr Farah Rahman (Medical Director)',
    voice: 'Jessica',
    text: "No worries, Alex — I've got ten minutes before my next consult, so go ahead.",
    pauseAfterMs: 450,
    tags: ['no-op'],
  },
  {
    id: 'u3',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: "You mentioned mornings across your six clinics are chaotic. Where's the real bottleneck?",
    pauseAfterMs: 450,
  },
  {
    id: 'u4',
    speaker: 'client',
    speakerName: 'Dr Farah Rahman (Medical Director)',
    voice: 'Jessica',
    text: 'The front desk. Sixty, seventy walk-ins before ten, and my nurses spend all morning repeating the same questions — symptoms, allergies, current meds.',
    pauseAfterMs: 550,
    tags: ['spec'],
  },
  {
    id: 'u5',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: 'What if a multilingual intake agent collects symptoms before they reach the counter and drafts a clean summary for the doctor?',
    pauseAfterMs: 500,
  },
  {
    id: 'u6',
    speaker: 'client',
    speakerName: 'Dr Farah Rahman (Medical Director)',
    voice: 'Jessica',
    text: 'Yes! They scan a QR code in the waiting room, chat on their phone, and get a queue number — no app, no login.',
    pauseAfterMs: 650,
    tags: ['v1', 'arch-v1'],
    triggerHint: 'v1',
  },
  {
    id: 'u7',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: 'And what does the doctor need to see before calling them in?',
    pauseAfterMs: 450,
  },
  {
    id: 'u8',
    speaker: 'client',
    speakerName: 'Dr Farah Rahman (Medical Director)',
    voice: 'Jessica',
    text: 'A quick triage card — symptoms, how long, allergies, meds. And anything urgent like chest pain jumps straight to the top.',
    pauseAfterMs: 650,
    tags: ['v2', 'workflow'],
    triggerHint: 'v2',
  },
  {
    id: 'u9',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: 'Should the agent also reassure patients or suggest what might be going on while they wait?',
    pauseAfterMs: 450,
  },
  {
    id: 'u10',
    speaker: 'client',
    speakerName: 'Dr Farah Rahman (Medical Director)',
    voice: 'Jessica',
    text: 'Wait — no diagnosis, strictly zero medical advice! Our liability board would shut that down immediately. It only collects info.',
    pauseAfterMs: 550,
    tags: ['constraint-A'],
  },
  {
    id: 'u11',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: 'Hard guardrail, got it. What about languages and accessibility?',
    pauseAfterMs: 450,
  },
  {
    id: 'u12',
    speaker: 'client',
    speakerName: 'Dr Farah Rahman (Medical Director)',
    voice: 'Jessica',
    text: 'Huge deal. Half our morning crowd are seniors, so it needs English, Mandarin, Malay, and Tamil — with big text and buttons.',
    pauseAfterMs: 650,
    tags: ['v3'],
    triggerHint: 'v3',
  },
  {
    id: 'u13',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: 'Voice input too for elderly patients, or text only?',
    pauseAfterMs: 450,
  },
  {
    id: 'u14',
    speaker: 'client',
    speakerName: 'Dr Farah Rahman (Medical Director)',
    voice: 'Jessica',
    text: 'Good question — our lobby gets loud, so let me check with my head nurse first.',
    pauseAfterMs: 500,
    tags: ['open-q'],
  },
  {
    id: 'u15',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: 'Does phase one need to integrate with your clinic management system?',
    pauseAfterMs: 450,
  },
  {
    id: 'u16',
    speaker: 'client',
    speakerName: 'Dr Farah Rahman (Medical Director)',
    voice: 'Jessica',
    text: 'Our CMS is ancient — only our IT lead, Marcus, understands it. Keep it standalone for now, and patient data must stay in Singapore.',
    pauseAfterMs: 650,
    tags: ['arch-v2', 'open-q'],
  },
  {
    id: 'u17',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: "Standalone in Singapore for phase one, and we'll bring Marcus in later.",
    pauseAfterMs: 450,
  },
  {
    id: 'u18',
    speaker: 'client',
    speakerName: 'Dr Farah Rahman (Medical Director)',
    voice: 'Jessica',
    text: 'My two clinic partners are skeptical — we meet Thursday, so could we have a few slides I can walk them through?',
    pauseAfterMs: 600,
    tags: ['slides'],
  },
  {
    id: 'u19',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: "Done — we'll build a crisp partner deck with the ROI and safety guardrails.",
    pauseAfterMs: 450,
  },
  {
    id: 'u20',
    speaker: 'client',
    speakerName: 'Dr Farah Rahman (Medical Director)',
    voice: 'Jessica',
    text: "Actually, for simple coughs and fevers while they're waiting, maybe the agent can suggest over-the-counter pharmacy meds to keep them calm and clear minor cases faster.",
    pauseAfterMs: 650,
    tags: ['contradiction'],
    triggerHint: 'contradiction',
  },
  {
    id: 'u21',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: "Noted — I'll flag that against the zero-advice guardrail so we align with your partners.",
    pauseAfterMs: 450,
  },
  {
    id: 'u22',
    speaker: 'client',
    speakerName: 'Dr Farah Rahman (Medical Director)',
    voice: 'Jessica',
    text: "Great. I've got two minutes left — when can I see what this would look like?",
    pauseAfterMs: 450,
    tags: ['show'],
  },
  {
    id: 'u23',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'George',
    text: 'Actually Farah, let me share my screen and show you what I have in mind before we hang up.',
    pauseAfterMs: 450,
  },
  {
    id: 'u24',
    speaker: 'client',
    speakerName: 'Dr Farah Rahman (Medical Director)',
    voice: 'Jessica',
    text: "Wait, already? Alright, share away — let's see it!",
    pauseAfterMs: 400,
  },
];
