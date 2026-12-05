import type { AudioAnchor, SpecCategory, SpecItem, TranscriptSegment } from '../../shared/types.js';
import { generateTextWithTimeout, getModels, isGeminiConfigured } from './geminiClient.js';

export interface ExtractionResult {
  specs: Array<{
    category: SpecCategory;
    title: string;
    detail: string;
    priority: 'high' | 'medium' | 'low';
  }>;
  shouldRebuildHtml: boolean;
  shouldUpdateArch: boolean;
  shouldUpdateSlides: boolean;
  rebuildSummary: string;
  possibleContradiction?: {
    title: string;
    explanation: string;
    priorSpecId: string;
    severity: 'high' | 'medium';
  };
  engine: 'gemini' | 'fallback';
}

const EMPTY_NOOP_RESULT = (engine: 'gemini' | 'fallback'): ExtractionResult => ({
  specs: [],
  shouldRebuildHtml: false,
  shouldUpdateArch: false,
  shouldUpdateSlides: false,
  rebuildSummary: '',
  engine,
});

const SYSTEM_PROMPT = `You are a lightning-fast Forward Deployed Engineer (FDE) live call analyst.
Analyze the latest utterance from a client discovery call (or a direct FDE steering directive) against the existing spec ledger.
Return ONLY valid JSON matching this exact schema:
{
  "specs": [
    {
      "category": "requirement" | "constraint" | "open_question",
      "title": "Short 3-7 word title",
      "detail": "Concise 1-sentence grounded specification",
      "priority": "high" | "medium" | "low"
    }
  ],
  "shouldRebuildHtml": boolean,
  "shouldUpdateArch": boolean,
  "shouldUpdateSlides": boolean,
  "rebuildSummary": "Short imperative description of what changes in the UI/prototype, or empty string if no UI change",
  "possibleContradiction": null | {
    "title": "Short contradiction headline",
    "explanation": "1 sentence explaining the conflict between the earlier statement and this new statement",
    "priorSpecId": "exact id of the conflicting prior spec from the ledger",
    "severity": "high" | "medium"
  }
}

Rules:
- STRICT NO-OP / SMALL TALK FILTERING: If the utterance is small talk, greetings, background noise apologies (e.g. MRT noise), acknowledgments ("got it", "okay", "how's the week going", "sure"), time-check banter, or a wrap-up cue ("can we see it?", "before we hang up"), return specs: [], shouldRebuildHtml: false, shouldUpdateArch: false, shouldUpdateSlides: false, rebuildSummary: "", possibleContradiction: null.
- TYPED STEERING (speakerRole="steer"): ALWAYS extract the steering instruction as a high-priority requirement (priority: "high") and set shouldRebuildHtml: true by default, plus shouldUpdateArch: true if architecture/GCP/workflow/agents are mentioned, and shouldUpdateSlides: true if slides/deck/pitch are mentioned.
- Only extract concrete specs actually stated in the utterance. Do NOT invent unstated requirements.
- Set shouldRebuildHtml=true ONLY when the utterance adds/modifies visible UI screens, workflows, controls, metrics, or modals.
- Set shouldUpdateArch=true when GCP services, data residency/region, pipelines, agent orchestration, or system integrations are introduced or modified.
- Set shouldUpdateSlides=true when the client requests a pitch deck, partner slides, or executive presentation.
- Catch genuine contradictions (especially conflicting autonomy/guardrail rules, human-in-the-loop denials vs auto-decline, no customer contact vs auto-WhatsApp, no medical advice vs medicine recommendations, or approval thresholds) against prior specs in the ledger.`;

const EXACT_FILLER_PHRASES = new Set([
  'ok',
  'okay',
  'got it',
  'understood',
  'sure',
  'thanks',
  'thank you',
  'great',
  'sounds good',
  'makes sense',
  'clear',
  'right',
  'yep',
  'yeah',
  'yes',
  'no',
  'all good',
  'no problem',
  'no worries',
  "let's go",
  'go',
]);

function isNoOpText(rawText: string): boolean {
  const normalized = rawText
    .toLowerCase()
    .replace(/[.!?,]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalized) return true;
  if (EXACT_FILLER_PHRASES.has(normalized)) return true;

  // Greetings, MRT / warehouse banter, acknowledgments, and show-me cues
  const noOpPatterns = [
    /\bhow'?s the week going\b/,
    /\bhow is the week going\b/,
    /\bhow was the warehouse\b/,
    /\bon the mrt\b/,
    /\bif it'?s noisy\b/,
    /\bfreezing,\s*literally\b/,
    /\bten-minute gap\b/,
    /\bfifteen minutes,\s*let'?s go\b/,
    /\bthanks for (the time|jumping on|squeezing this in)\b/,
    /\bcan (we|i) see (it|something|what it looks like)\b/,
    /\bbefore (we hang up|i get off the train)\b/,
    /\bnot for today\b/,
    /\bno,\s*that'?s the core\b/,
    /\bthat'?s it\.?\s*(can we see)?\b/,
    /\banything else\b/,
    /\bit'?s already (up|built|ready)\b/,
    /\bsharing now\b/,
    /\blet me share my screen\b/,
  ];

  return noOpPatterns.some((re) => re.test(normalized));
}

function isNoOpSegment(segment: TranscriptSegment): boolean {
  // Typed steering directives are NEVER no-ops
  if (segment.speaker === 'steer') return false;
  if (segment.tag === 'no-op' || segment.tag === 'show') return true;
  if (segment.speaker === 'engineer') return true;
  return isNoOpText(segment.text);
}

function detectSteerLanes(text: string): {
  shouldRebuildHtml: boolean;
  shouldUpdateArch: boolean;
  shouldUpdateSlides: boolean;
} {
  const lower = text.toLowerCase();
  const mentionsArch =
    /\b(arch|architecture|diagram|gcp|google cloud|cloud run|vertex|pub\/sub|pubsub|bigquery|firestore|region|singapore|asia-southeast1|workflow|agent|guardrail|model armor|pipeline|infra)\b/.test(
      lower,
    );
  const mentionsSlides =
    /\b(slide|slides|deck|pitch|presentation|partner|board|executive summary)\b/.test(lower);

  return {
    shouldRebuildHtml: true,
    shouldUpdateArch: mentionsArch,
    shouldUpdateSlides: mentionsSlides,
  };
}

function buildSteerFallback(segment: TranscriptSegment): ExtractionResult {
  const cleaned = segment.text.trim();
  const titleBase = cleaned.replace(/[.,?!]+$/, '');
  const title =
    titleBase.length > 56 ? `Steer: ${titleBase.slice(0, 53).trimEnd()}...` : `Steer: ${titleBase}`;
  const lanes = detectSteerLanes(cleaned);

  return {
    specs: [
      {
        category: 'requirement',
        title,
        detail: cleaned,
        priority: 'high',
      },
    ],
    shouldRebuildHtml: lanes.shouldRebuildHtml,
    shouldUpdateArch: lanes.shouldUpdateArch,
    shouldUpdateSlides: lanes.shouldUpdateSlides,
    rebuildSummary: cleaned,
    engine: 'fallback',
  };
}

function heuristicExtract(
  segment: TranscriptSegment,
  existingSpecs: SpecItem[],
): ExtractionResult {
  // 1. Typed steering ALWAYS produces a high-priority requirement and rebuilds lanes
  if (segment.speaker === 'steer') {
    return buildSteerFallback(segment);
  }

  // 2. Strict no-op / small-talk / engineer filtering
  if (isNoOpSegment(segment)) {
    return EMPTY_NOOP_RESULT('fallback');
  }

  const text = segment.text.toLowerCase();
  const specs: ExtractionResult['specs'] = [];
  let shouldRebuildHtml = false;
  let shouldUpdateArch = false;
  let shouldUpdateSlides = false;
  let rebuildSummary = '';
  let possibleContradiction: ExtractionResult['possibleContradiction'];

  // =========================================================================
  // CALL A: Kestrel General Insurance — "Claims Copilot" (Daniel Ong)
  // =========================================================================

  // Beat: spec (0:11) — 400 motor claims/week in shared mailbox
  if (
    (text.includes('four hundred') || text.includes('400')) &&
    (text.includes('motor claims') || text.includes('shared mailbox'))
  ) {
    specs.push({
      category: 'requirement',
      title: 'Shared Motor Claims Mailbox (~400/Week)',
      detail:
        'Triage ~400 weekly motor claims (photos, police reports, workshop quotes) arriving in one shared mailbox.',
      priority: 'high',
    });
  }

  // Beat: v1 + arch-v1 (0:27) — Intake agent reads emails into unified inbox
  if (
    (text.includes('reads every email') || text.includes('policy number')) &&
    (text.includes('inbox') || text.includes('one-line summary'))
  ) {
    specs.push({
      category: 'requirement',
      title: 'Intake Agent & Triaged Claims Inbox',
      detail:
        'Intake agent reads each claim email, extracts policy number, amount, and documents, and drops it into one inbox with a one-line AI summary.',
      priority: 'high',
    });
    shouldRebuildHtml = true;
    shouldUpdateArch = true;
    rebuildSummary = 'Build v1 Claims Inbox with Intake Agent trace rail and one-line AI summaries';
  }

  // Beat: v2 (0:43) — Damage photos + AI damage estimate vs workshop quote
  if (text.includes('damage estimate') || (text.includes('photos') && text.includes('workshop quote'))) {
    specs.push({
      category: 'requirement',
      title: 'Multimodal Damage Estimate vs Workshop Quote',
      detail:
        'Claim detail view displays damage photos beside the AI repair estimate and workshop quote, highlighting large gaps (>30%).',
      priority: 'high',
    });
    shouldRebuildHtml = true;
    rebuildSummary =
      'Add v2 Claim Detail view with photo gallery, AI damage estimate vs workshop quote highlight, and human approval actions';
  }

  // Beat: constraint-A (0:57) — AI must never reject a claim on its own
  if (text.includes('never reject a claim') || text.includes('human decides every denial')) {
    specs.push({
      category: 'constraint',
      title: 'Human-Only Claim Denials (No Auto-Reject)',
      detail:
        'AI agents may only recommend; the AI must never reject a claim on its own and a human adjuster decides every denial.',
      priority: 'high',
    });
  }

  // Beat: workflow + open-q (1:08) — Fraud agent + history + workshop blacklist
  if (text.includes('fraud agent') && (text.includes('blacklist') || text.includes('history'))) {
    specs.push({
      category: 'requirement',
      title: 'Fraud Agent: History & Workshop Blacklist',
      detail:
        'Add a Fraud agent that checks claimant history and workshop against the blacklist (using placeholder rules until fraud team rules arrive).',
      priority: 'high',
    });
    specs.push({
      category: 'open_question',
      title: 'Fraud Team Rules & Workshop Blacklist',
      detail: 'Can the fraud team share their current fraud rules and workshop blacklist?',
      priority: 'medium',
    });
    shouldUpdateArch = true;
  }

  // Beat: v3 (1:23) — Team workload + claims per adjuster + 5-day SLA
  if (text.includes('overloaded') || text.includes('claims per adjuster') || text.includes('five-day sla')) {
    specs.push({
      category: 'requirement',
      title: 'Team Workload & 5-Day SLA Tracker',
      detail:
        'Team leads dashboard displaying claims per adjuster as workload bars and flagging claims close to breaching the 5-day SLA.',
      priority: 'high',
    });
    shouldRebuildHtml = true;
    rebuildSummary = 'Add v3 Team Workload view with claims-per-adjuster bars and 5-day SLA countdown';
  }

  // Beat: refine (1:37) — Working days
  if (text.trim().replace(/[.!?,]+$/g, '') === 'working days' || text.includes('working days')) {
    specs.push({
      category: 'constraint',
      title: 'SLA Measured in 5 Working Days',
      detail: 'Clarification: the 5-day claims SLA is measured in working days, not calendar days.',
      priority: 'medium',
    });
  }

  // Beat: arch-v2 (1:42) — Google Cloud + Singapore data residency (Kestrel)
  if (
    text.includes('google cloud') &&
    text.includes('singapore') &&
    !text.includes('clinic') &&
    !text.includes('patient')
  ) {
    specs.push({
      category: 'constraint',
      title: 'GCP Singapore Data Residency (asia-southeast1)',
      detail:
        'Deploy on Google Cloud with all claims data, photos, and stores strictly residing in Singapore (asia-southeast1).',
      priority: 'high',
    });
    specs.push({
      category: 'open_question',
      title: 'Target GCP Project & Vertex AI in asia-southeast1',
      detail: 'Which GCP project should we deploy to, and is Vertex AI enabled in asia-southeast1?',
      priority: 'medium',
    });
    shouldUpdateArch = true;
  }

  // Beat: contradiction (1:49) — Auto-decline fraud >90%
  if (
    text.includes('auto-decline') ||
    (text.includes('fraud agent') && (text.includes('ninety percent') || text.includes('90%')))
  ) {
    specs.push({
      category: 'requirement',
      title: 'Auto-Decline Fraud >90% Confidence (Held Back)',
      detail:
        'Requested auto-declining and closing claims when fraud confidence exceeds 90%; held back pending contradiction resolution.',
      priority: 'high',
    });
    specs.push({
      category: 'open_question',
      title: 'One-Click Human Denial for Likely Fraud',
      detail:
        'Does a "Likely fraud" lane with one-click human denial satisfy compliance for >90% confidence fraud?',
      priority: 'high',
    });

    const priorNoAutoReject = existingSpecs.find((s) => {
      const hay = `${s.title} ${s.detail}`.toLowerCase();
      return (
        hay.includes('never reject') ||
        hay.includes('human-only claim denials') ||
        hay.includes('human decides every denial')
      );
    });
    if (priorNoAutoReject) {
      possibleContradiction = {
        title: 'Auto-Decline Fraud (>90%) vs Human-Only Denials',
        explanation:
          'Earlier Daniel mandated that the AI must never reject a claim on its own and a human decides every denial, which directly conflicts with auto-declining >90% fraud claims.',
        priorSpecId: priorNoAutoReject.id,
        severity: 'high',
      };
    }
  }

  // =========================================================================
  // CALL B: Chillpath Cold Chain — "Exception Agent" (Priya Nair)
  // =========================================================================

  // Beat: spec (0:12) — 40 refrigerated vans, vaccines & seafood, >8°C
  if (
    (text.includes('refrigerated vans') || text.includes('vaccines and seafood')) &&
    (text.includes('eight degrees') || text.includes('8°c') || text.includes('8 degrees'))
  ) {
    specs.push({
      category: 'requirement',
      title: '40-Van Cold Chain Breach Visibility (>8°C)',
      detail:
        'Monitor 40 refrigerated vans carrying vaccines and seafood to catch fridge breaches above 8°C before customer delivery rejection.',
      priority: 'high',
    });
  }

  // Beat: v1 + arch-v1 (0:27) — Fleet map, red above 8°C
  if (text.includes('every van on a map') || (text.includes('van') && text.includes('goes red'))) {
    specs.push({
      category: 'requirement',
      title: 'Live 40-Van Fleet Map & >8°C Red Alerts',
      detail:
        'Single fleet map screen plotting all 40 refrigerated vans with live temperature list where any van above 8°C turns red immediately.',
      priority: 'high',
    });
    shouldRebuildHtml = true;
    shouldUpdateArch = true;
    rebuildSummary = 'Build v1 Fleet Map with 40 refrigerated vans and instant >8°C red alerts';
  }

  // Beat: v2 + workflow (0:38) — Spoilage risk + closest depot cargo swap agent
  if (
    text.includes('temperature trend') ||
    text.includes('spoil in forty minutes') ||
    text.includes('closest depot') ||
    text.includes('swap the cargo')
  ) {
    specs.push({
      category: 'requirement',
      title: 'Spoilage Risk & Depot Swap Planner Agent',
      detail:
        'Exception agent analyzes temperature trend, cargo, and stops to predict minutes to spoilage and recommend the closest depot for a cargo swap.',
      priority: 'high',
    });
    shouldRebuildHtml = true;
    shouldUpdateArch = true;
    rebuildSummary =
      'Add v2 Exception Panel with spoilage prediction, nearest depot cargo swap plan, and agent trace rail';
  }

  // Beat: constraint-A (0:57) — Never message customers by itself
  if (
    text.includes('never message customers') ||
    text.includes('customer contact goes through my dispatchers')
  ) {
    specs.push({
      category: 'constraint',
      title: 'No Autonomous Customer Messaging',
      detail:
        'The agent may only suggest plans and must never message customers directly; all customer contact goes through dispatchers.',
      priority: 'high',
    });
  }

  // Beat: v3 (1:11) — One-tap Approve Plan + Driver phone route
  if (
    text.includes('one button to approve') ||
    (text.includes('approve the plan') && text.includes('driver'))
  ) {
    specs.push({
      category: 'requirement',
      title: 'One-Tap Dispatch Approval & Driver Mobile Route',
      detail:
        'Provide a single Approve Plan button for dispatchers that immediately pushes the updated depot swap route to the driver mobile view.',
      priority: 'high',
    });
    shouldRebuildHtml = true;
    rebuildSummary = 'Add v3 One-Tap Approve Plan flow and phone-frame Driver Mobile Route view';
  }

  // Beat: open-q (1:23) — Driver phone ownership (check with HR)
  if (text.includes('check with hr') || (text.includes('a mix') && text.includes('hr'))) {
    specs.push({
      category: 'open_question',
      title: 'Driver Device Policy (Company vs Personal Phones)',
      detail:
        'Confirm with HR whether drivers use company phones, personal phones, or a mix (use mobile web so it works on both).',
      priority: 'medium',
    });
  }

  // Beat: arch-v2 (1:32) — 60s sensor stream + Google Cloud + BigQuery audits
  if (text.includes('bigquery') && (text.includes('sensors') || text.includes('audits'))) {
    specs.push({
      category: 'constraint',
      title: 'GCP 60s Sensor Stream & BigQuery Audit Sink',
      detail:
        'Ingest 60-second fridge sensor readings on Google Cloud and store all telemetry and exception history in BigQuery for audits.',
      priority: 'high',
    });
    specs.push({
      category: 'open_question',
      title: 'BigQuery Sensor History Dataset & Retention',
      detail: 'Which BigQuery dataset holds historical sensor readings, and how far back does it go?',
      priority: 'medium',
    });
    shouldUpdateArch = true;
  }

  // Beat: contradiction (1:46) — Auto-WhatsApp late customers
  if (text.includes('whatsapp the customer') || (text.includes('whatsapp') && text.includes('waiting for dispatch'))) {
    specs.push({
      category: 'requirement',
      title: 'Auto-WhatsApp Late Customers (Held Back)',
      detail:
        'Requested agent automatically WhatsApp customers when a van will be late without waiting for dispatch; held back due to contradiction.',
      priority: 'high',
    });
    specs.push({
      category: 'open_question',
      title: 'One-Tap Send or Pre-Approved Delay Templates',
      detail:
        'Can delay notices use one-tap dispatcher send or pre-approved delay templates instead of autonomous customer WhatsApp?',
      priority: 'high',
    });

    const priorNoCustomerContact = existingSpecs.find((s) => {
      const hay = `${s.title} ${s.detail}`.toLowerCase();
      return (
        hay.includes('never message') ||
        hay.includes('no autonomous customer messaging') ||
        hay.includes('through dispatchers')
      );
    });
    if (priorNoCustomerContact) {
      possibleContradiction = {
        title: 'Auto-WhatsApp Customers vs Dispatcher-Only Contact',
        explanation:
          'Earlier Priya mandated that the agent must never message customers by itself and all contact goes through dispatchers, which directly conflicts with auto-WhatsApping late customers.',
        priorSpecId: priorNoCustomerContact.id,
        severity: 'high',
      };
    }
  }

  // =========================================================================
  // CALL C: Northpoint Family Clinics — "Intake Agent" (Dr Farah Rahman)
  // =========================================================================

  // Beat: spec (0:10) — 60-70 morning patients, repetitive front desk questions
  if (
    (text.includes('sixty, seventy patients') || text.includes('60 to 70 patients')) ||
    (text.includes('front desk') && text.includes('symptoms') && text.includes('allergies'))
  ) {
    specs.push({
      category: 'requirement',
      title: 'Morning Front-Desk Intake Bottleneck (60–70 Patients)',
      detail:
        'Automate repetitive morning front-desk intake questions covering symptoms, allergies, and current medication.',
      priority: 'high',
    });
  }

  // Beat: v1 + arch-v1 (0:25) — QR code intake chat + queue number, no app/login
  if (
    text.includes('qr code') &&
    (text.includes('queue number') || text.includes('no login') || text.includes('waiting room'))
  ) {
    specs.push({
      category: 'requirement',
      title: 'Zero-Login QR Patient Intake Chat & Queue Number',
      detail:
        'Patients scan a waiting-room QR code to chat with the intake assistant (no app, no login) and receive a queue number.',
      priority: 'high',
    });
    shouldRebuildHtml = true;
    shouldUpdateArch = true;
    rebuildSummary = 'Build v1 Zero-Login QR Patient Intake Chat with queue number card';
  }

  // Beat: v2 + workflow (0:40) — Doctor summary + urgent chest pain to top
  if (
    (text.includes('short summary') && text.includes('patient')) ||
    (text.includes('chest pain') && text.includes('top'))
  ) {
    specs.push({
      category: 'requirement',
      title: 'Doctor Summary Board & Red-Flag Urgent Triage',
      detail:
        'Generate 5-line doctor summaries (symptoms, duration, allergies, medication) and pin urgent red-flag cases like chest pain to the top of the queue.',
      priority: 'high',
    });
    shouldRebuildHtml = true;
    shouldUpdateArch = true;
    rebuildSummary =
      'Add v2 Doctor Summary Board with urgent red-flag triage pinning and agent trace rail';
  }

  // Beat: constraint-A (0:57) — Never give medical advice
  if (
    text.includes('never give medical advice') ||
    text.includes("diagnosis is the doctor's job")
  ) {
    specs.push({
      category: 'constraint',
      title: 'Strict Guardrail: Never Give Medical Advice',
      detail:
        'The intake assistant must never give medical advice or diagnose; it only collects intake information, enforced by Model Armor guardrails.',
      priority: 'high',
    });
  }

  // Beat: v3 (1:07) — Elderly patients, Chinese/Malay/Tamil, big text
  if (
    text.includes('chinese, malay and tamil') ||
    (text.includes('elderly') && text.includes('big text'))
  ) {
    specs.push({
      category: 'requirement',
      title: 'Multilingual (EN/中文/BM/தமிழ்) & Large-Text Mode',
      detail:
        'Support English, Chinese, Malay, and Tamil language switching plus a large-text accessibility toggle for elderly patients.',
      priority: 'high',
    });
    shouldRebuildHtml = true;
    rebuildSummary =
      'Add v3 Multilingual Switcher (EN/中文/BM/தமிழ்) and Elderly Large-Text accessibility toggle';
  }

  // Beat: open-q (1:19) — Voice vs text ("Good question. Let me think about that.")
  if (text.includes('good question') && text.includes('think about that')) {
    specs.push({
      category: 'open_question',
      title: 'Voice Input Support for Elderly Patients',
      detail: 'Should the patient intake assistant support voice input in addition to text?',
      priority: 'medium',
    });
  }

  // Beat: arch-v2 + open-q (1:25) — Old clinic system (Marcus), standalone + Singapore residency
  if (
    text.includes('clinic system') ||
    text.includes('marcus') ||
    (text.includes('patient data') && text.includes('singapore'))
  ) {
    specs.push({
      category: 'constraint',
      title: 'Standalone Phase 1 & Singapore Patient Data Residency',
      detail:
        'Keep intake system decoupled from the legacy clinic system for Phase 1 and keep all patient data in Singapore (asia-southeast1).',
      priority: 'high',
    });
    specs.push({
      category: 'open_question',
      title: 'Legacy Clinic System Export with IT (Marcus)',
      detail:
        'Ask Marcus (IT) whether the legacy clinic system can export or accept visit records for Phase 2.',
      priority: 'medium',
    });
    shouldUpdateArch = true;
  }

  // Beat: slides (1:40) — Pitch to other partners on Thursday
  if (
    text.includes('pitch this to the other partners') ||
    (text.includes('partners') && text.includes('thursday'))
  ) {
    specs.push({
      category: 'requirement',
      title: '5-Slide Partner Pitch Deck for Thursday',
      detail:
        'Create a 5-slide pitch deck for Thursday covering problem, patient flow, doctor board, guardrails/residency, and rollout.',
      priority: 'high',
    });
    shouldUpdateSlides = true;
    rebuildSummary = 'Build 5-slide partner pitch deck for Thursday presentation';
  }

  // Beat: contradiction (1:50) — Suggest pharmacy medicine for colds & skip queue
  if (
    text.includes('medicine to buy') ||
    (text.includes('pharmacy') && text.includes('cold'))
  ) {
    specs.push({
      category: 'requirement',
      title: 'Suggest Pharmacy Medicine for Colds (Held Back)',
      detail:
        'Requested assistant recommend pharmacy medicine for minor colds and skip the queue; held back due to medical-advice guardrail contradiction.',
      priority: 'high',
    });
    specs.push({
      category: 'open_question',
      title: 'Pharmacist Fast Lane Alternative',
      detail:
        'Is a human-staffed Pharmacist Fast Lane acceptable instead of AI medicine recommendations?',
      priority: 'high',
    });

    const priorNoMedAdvice = existingSpecs.find((s) => {
      const hay = `${s.title} ${s.detail}`.toLowerCase();
      return (
        hay.includes('never give medical advice') ||
        hay.includes('medical advice') ||
        hay.includes('guardrail')
      );
    });
    if (priorNoMedAdvice) {
      possibleContradiction = {
        title: 'Pharmacy Medicine Advice vs Never Give Medical Advice',
        explanation:
          'Earlier Dr Farah mandated that the assistant must never give medical advice and only collects information, which directly conflicts with recommending pharmacy medicine for colds.',
        priorSpecId: priorNoMedAdvice.id,
        severity: 'high',
      };
    }
  }

  // Generic client request catch-all for live mic / roleplay when offline
  if (specs.length === 0 && segment.speaker === 'client' && segment.text.length > 35) {
    specs.push({
      category: text.includes('?') ? 'open_question' : 'requirement',
      title: segment.text.slice(0, 48).replace(/[.,?!]+$/, ''),
      detail: segment.text,
      priority: 'medium',
    });
    shouldRebuildHtml = !text.includes('?');
    rebuildSummary = `Update prototype based on: "${segment.text.slice(0, 60)}"`;
  }

  return {
    specs,
    shouldRebuildHtml,
    shouldUpdateArch,
    shouldUpdateSlides,
    rebuildSummary,
    possibleContradiction,
    engine: 'fallback',
  };
}

function parseJsonResponse(raw: string): Partial<ExtractionResult> | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned) as Partial<ExtractionResult>;
  } catch {
    return null;
  }
}

export async function extractSpecsFromUtterance(
  segment: TranscriptSegment,
  existingSpecs: SpecItem[],
): Promise<ExtractionResult> {
  // Fast-path strict no-op / small-talk / engineer filtering (0ms latency, zero false triggers)
  if (isNoOpSegment(segment)) {
    return EMPTY_NOOP_RESULT('fallback');
  }

  if (!isGeminiConfigured()) {
    return heuristicExtract(segment, existingSpecs);
  }

  const ledger = existingSpecs
    .map((s) => `- [${s.id}] (${s.category}) ${s.title}: ${s.detail} [quote: "${s.anchor.quote}"]`)
    .join('\n');

  const prompt = `Existing Spec Ledger:
${ledger || '(empty)'}

Latest Utterance (speakerRole="${segment.speaker}", speakerName="${segment.speakerName}", ${Math.round(segment.startMs / 1000)}s):
"${segment.text}"`;

  const raw = await generateTextWithTimeout({
    model: getModels().fast,
    systemInstruction: SYSTEM_PROMPT,
    prompt,
    jsonMode: true,
    temperature: 0.15,
    thinkingLevel: 'low',
    timeoutMs: 9_000,
  });

  if (!raw) {
    return heuristicExtract(segment, existingSpecs);
  }

  const parsed = parseJsonResponse(raw);
  if (!parsed) {
    return heuristicExtract(segment, existingSpecs);
  }

  const specs = Array.isArray(parsed.specs) ? parsed.specs : [];
  let shouldRebuildHtml = Boolean(parsed.shouldRebuildHtml);
  let shouldUpdateArch = Boolean(parsed.shouldUpdateArch);
  let shouldUpdateSlides = Boolean(parsed.shouldUpdateSlides);
  let rebuildSummary = parsed.rebuildSummary || '';

  // Enforce typed steering guarantees even if the model under-triggered
  if (segment.speaker === 'steer') {
    const steerLanes = detectSteerLanes(segment.text);
    shouldRebuildHtml = true;
    shouldUpdateArch = shouldUpdateArch || steerLanes.shouldUpdateArch;
    shouldUpdateSlides = shouldUpdateSlides || steerLanes.shouldUpdateSlides;
    if (specs.length === 0) {
      const fb = buildSteerFallback(segment);
      specs.push(...fb.specs);
    } else {
      specs[0] = { ...specs[0], category: 'requirement', priority: 'high' };
    }
    if (!rebuildSummary) {
      rebuildSummary = segment.text.trim();
    }
  }

  return {
    specs,
    shouldRebuildHtml,
    shouldUpdateArch,
    shouldUpdateSlides,
    rebuildSummary,
    possibleContradiction: parsed.possibleContradiction || undefined,
    engine: 'gemini',
  };
}

export function buildOptimisticSpecPlaceholder(
  segment: TranscriptSegment,
  epoch: number,
): SpecItem | null {
  if (segment.speaker === 'engineer') return null;
  if (isNoOpSegment(segment)) return null;

  const isSteer = segment.speaker === 'steer';
  if (!isSteer && segment.text.length < 10) {
    return null;
  }

  const anchor: AudioAnchor = {
    utteranceId: segment.id,
    speaker: segment.speaker,
    speakerName: segment.speakerName,
    quote: segment.text,
    startMs: segment.startMs,
    endMs: segment.endMs,
  };
  return {
    id: `opt-${segment.id}`,
    category: isSteer ? 'requirement' : segment.text.includes('?') ? 'open_question' : 'requirement',
    title: isSteer ? 'Applying steering directive...' : 'Analyzing client statement...',
    detail: segment.text.length > 110 ? `${segment.text.slice(0, 110)}...` : segment.text,
    priority: isSteer ? 'high' : 'medium',
    status: 'optimistic',
    anchor,
    epoch,
    createdAt: Date.now(),
  };
}
