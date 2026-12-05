import type { SampleCallUtterance } from '../../shared/types.js';

export const SAMPLE_CALL_TITLE = 'Apex Logistics — Vendor Compliance & Invoice Hub';

/**
 * Raw script for the ~2.5 min FDE discovery call.
 * Exact startMs / endMs are populated by scripts/generate-sample-audio.ts
 * into public/audio/sample-call-transcript.json so Click-to-Verify aligns
 * to the millisecond with the synthesized two-voice MP3.
 */
export const SAMPLE_CALL_SCRIPT: Array<{
  id: string;
  speaker: 'client' | 'engineer';
  speakerName: string;
  voice: string;
  text: string;
  pauseAfterMs: number;
  triggerHint?: 'v1' | 'v2' | 'v3' | 'contradiction';
}> = [
  {
    id: 'u1',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'Daniel',
    text: 'Hey Maya, thanks for jumping on. Walk me through how your ops team handles supplier invoices today, and what is breaking.',
    pauseAfterMs: 650,
  },
  {
    id: 'u2',
    speaker: 'client',
    speakerName: 'Maya (VP Ops, Client)',
    voice: 'Samantha',
    text: 'Honestly, it is chaos. We process four hundred vendor invoices a week across spreadsheets and Slack threads. I need one clean Vendor Compliance and Invoice Approval Hub with a live intake queue showing vendor name, invoice amount, and compliance badges for W-9, SOC 2, and sanctions screening.',
    pauseAfterMs: 800,
    triggerHint: 'v1',
  },
  {
    id: 'u3',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'Daniel',
    text: 'Got it, central intake queue plus live compliance badges. What are the hard approval rules finance cares about most?',
    pauseAfterMs: 600,
  },
  {
    id: 'u4',
    speaker: 'client',
    speakerName: 'Maya (VP Ops, Client)',
    voice: 'Samantha',
    text: 'Compliance is non-negotiable for our auditors. Every single invoice above ten thousand dollars must require manual CFO sign-off, with zero exceptions.',
    pauseAfterMs: 900,
  },
  {
    id: 'u5',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'Daniel',
    text: 'Clear — mandatory manual CFO sign-off over ten thousand dollars. What happens when an ops analyst opens a flagged invoice?',
    pauseAfterMs: 600,
  },
  {
    id: 'u6',
    speaker: 'client',
    speakerName: 'Maya (VP Ops, Client)',
    voice: 'Samantha',
    text: 'Right now they bounce between five tabs. Give reviewers a side-by-side Risk Score panel when they click an invoice, with one-click Approve, Flag, or Escalate buttons, plus a red SLA breach countdown timer for anything stuck over forty-eight hours.',
    pauseAfterMs: 850,
    triggerHint: 'v2',
  },
  {
    id: 'u7',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'Daniel',
    text: 'Love that — side-by-side risk drawer and 48-hour SLA timers. Any cloud or security constraints before we architect the backend?',
    pauseAfterMs: 600,
  },
  {
    id: 'u8',
    speaker: 'client',
    speakerName: 'Maya (VP Ops, Client)',
    voice: 'Samantha',
    text: 'Yes, it has to run on Google Cloud Run in the Singapore region for data residency, and we cannot store raw bank account PII inside application logs. Oh, and what ERP connector should we wire first — NetSuite or SAP?',
    pauseAfterMs: 800,
  },
  {
    id: 'u9',
    speaker: 'engineer',
    speakerName: 'Alex (FDE)',
    voice: 'Daniel',
    text: 'Noted as an open question for NetSuite versus SAP. What about your high-volume freight carriers — are they hitting bottlenecks too?',
    pauseAfterMs: 650,
  },
  {
    id: 'u10',
    speaker: 'client',
    speakerName: 'Maya (VP Ops, Client)',
    voice: 'Samantha',
    text: 'Oh, huge bottleneck. Our Tier-1 preferred carriers are threatening late fees when approvals stall. So for preferred vendors, anything under twenty-five thousand dollars needs zero-touch auto-approval straight to payout so the CFO is not bogged down.',
    pauseAfterMs: 900,
    triggerHint: 'contradiction',
  },
  {
    id: 'u11',
    speaker: 'client',
    speakerName: 'Maya (VP Ops, Client)',
    voice: 'Samantha',
    text: 'And one last thing for Monday board review — add a CFO Auto-Rule Policy toggle bar at the top plus an Executive Audit Export modal that generates a signed compliance summary in one click.',
    pauseAfterMs: 750,
    triggerHint: 'v3',
  },
  {
    id: 'u12',
    speaker: 'client',
    speakerName: 'Maya (VP Ops, Client)',
    voice: 'Samantha',
    text: 'This is clicking into place fast. Wait — can we actually see what this looks like right now before we hang up?',
    pauseAfterMs: 500,
  },
];

export const DEFAULT_TIMED_TRANSCRIPT: SampleCallUtterance[] = (() => {
  let cursor = 400;
  return SAMPLE_CALL_SCRIPT.map((item) => {
    // Fallback estimated timing if audio metadata JSON isn't generated yet (~150 wpm)
    const words = item.text.split(/\s+/).length;
    const durationMs = Math.max(2500, Math.round((words / 2.55) * 1000));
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
      triggerHint: item.triggerHint,
    };
  });
})();
