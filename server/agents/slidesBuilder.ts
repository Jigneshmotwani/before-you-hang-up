import type {
  ArtifactVersion,
  AudioAnchor,
  ContradictionItem,
  SessionState,
  SpecItem,
} from '../../shared/types.js';
import { generateTextWithTimeout, getModels, isGeminiConfigured } from './geminiClient.js';

export interface SlidesBuildResult {
  html: string;
  sections?: Record<string, string>;
  summary: string;
  patchNote: string;
  engine: 'gemini' | 'fallback';
}

interface SlideStat {
  value: string;
  label: string;
  note: string;
}

interface SlideBullet {
  title: string;
  detail: string;
  tag?: string;
  timestamp?: string;
}

interface SlideAgent {
  name: string;
  model: string;
  role: string;
  tools: string[];
}

interface SlideContradiction {
  title: string;
  quoteA: string;
  timeA: string;
  quoteB: string;
  timeB: string;
  resolution: string;
  resolved: boolean;
}

interface SlidePhase {
  window: string;
  title: string;
  deliverables: string[];
}

interface SlideNextStep {
  owner: string;
  action: string;
  target: string;
}

interface DeckData {
  companyName: string;
  deckTitle: string;
  subtitle: string;
  slide1: {
    eyebrow: string;
    headline: string;
    subhead: string;
    stats: SlideStat[];
    painPoints: SlideBullet[];
    opportunityCallout: string;
  };
  slide2: {
    eyebrow: string;
    headline: string;
    subhead: string;
    capabilities: SlideBullet[];
    livePrototypeNote: string;
    outOfScopeNote: string;
  };
  slide3: {
    eyebrow: string;
    headline: string;
    subhead: string;
    regionLabel: string;
    agents: SlideAgent[];
    guardrails: string[];
    cloudServices: string[];
  };
  slide4: {
    eyebrow: string;
    headline: string;
    subhead: string;
    constraints: SlideBullet[];
    contradictions: SlideContradiction[];
    openQuestions: SlideBullet[];
  };
  slide5: {
    eyebrow: string;
    headline: string;
    subhead: string;
    phases: SlidePhase[];
    nextSteps: SlideNextStep[];
  };
  summary: string;
  patchNote: string;
}

function escapeHtml(input: string): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatMs(ms?: number): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '0:00';
  const totalSec = Math.floor(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function detectDomain(session: SessionState): 'northpoint' | 'kestrel' | 'chillpath' | 'generic' {
  const hay = `${session.callId ?? ''} ${session.companyName ?? ''} ${session.title ?? ''}`.toLowerCase();
  if (hay.includes('northpoint') || hay.includes('clinic') || hay.includes('intake')) return 'northpoint';
  if (hay.includes('kestrel') || hay.includes('claims') || hay.includes('insurance')) return 'kestrel';
  if (hay.includes('chillpath') || hay.includes('cold') || hay.includes('van')) return 'chillpath';
  return 'generic';
}

function extractClientName(session: SessionState): string {
  const clientSeg = session.transcript.find((t) => t.speaker === 'client' && t.speakerName);
  if (clientSeg?.speakerName) return clientSeg.speakerName;
  const domain = detectDomain(session);
  if (domain === 'northpoint') return 'Dr Farah Rahman';
  if (domain === 'kestrel') return 'Daniel Ong';
  if (domain === 'chillpath') return 'Priya Nair';
  return 'Client Sponsor';
}

function buildFallbackDeck(opts: {
  session: SessionState;
  anchor: AudioAnchor;
  deltaSummary: string[];
}): DeckData {
  const { session, anchor, deltaSummary } = opts;
  const domain = detectDomain(session);
  const company = session.companyName?.trim() || session.title || 'Client AI Initiative';
  const clientName = extractClientName(session);

  const requirements = session.specs.filter((s) => s.category === 'requirement');
  const constraints = session.specs.filter((s) => s.category === 'constraint');
  const openQuestions = session.specs.filter((s) => s.category === 'open_question');
  const contradictions = session.contradictions;

  const builtPrototypes = session.artifacts.html?.length ?? 0;
  const builtArch = session.artifacts.arch?.length ?? 0;

  // Domain defaults that get overridden/augmented by live session specs & contradictions
  const domainDefaults =
    domain === 'northpoint'
      ? {
          deckTitle: `${company} — Patient Intake Agent`,
          subtitle: 'Partner briefing deck generated live from discovery call',
          s1Headline: 'Eliminate morning intake bottlenecks across 6 GP clinics',
          s1Subhead:
            '60–70 patients arrive each morning while front-desk staff repeat identical symptom, allergy, and medication questions.',
          s1Stats: [
            { value: '60–70', label: 'Patients / morning', note: 'Peak waiting-room congestion per clinic' },
            { value: '4 langs', label: 'EN · 中文 · BM · தமிழ்', note: 'Accessible large-text QR chat, no login' },
            { value: '0', label: 'AI medical advice', note: 'Strict Model Armor guardrail enforced' },
          ],
          s1Pain: [
            {
              title: 'Repetitive front-desk triage',
              detail: 'Staff manually ask every walk-in for symptoms, duration, allergies, and current medications.',
              timestamp: '0:10',
            },
            {
              title: 'Delayed visibility into urgent cases',
              detail: 'Red-flag symptoms such as chest pain need immediate pinning to the top of the doctor queue.',
              timestamp: '0:40',
            },
            {
              title: 'Elderly accessibility & legacy clinic system',
              detail: 'Patients need big text in Chinese, Malay, and Tamil; legacy IT remains standalone in Phase 1.',
              timestamp: '1:07',
            },
          ],
          s1Opp:
            'Patients scan a waiting-room QR code, complete multilingual intake in under 90 seconds, receive a queue number, and give doctors a 5-line clinical brief before stepping in.',
          s2Headline: 'QR Patient Chat, Live Doctor Board & Urgent Triage',
          s2Subhead:
            'Working interactive prototype built live during the call — standalone for Phase 1 with zero app install or login.',
          s2Caps: [
            {
              title: 'Zero-login QR Patient Chat',
              detail: 'Waiting-room QR code opens a mobile chat that gathers intake answers and issues a queue number.',
              tag: 'v1 · Patient UI',
              timestamp: '0:25',
            },
            {
              title: 'Doctor & Front-Desk Queue Board',
              detail: '5-line AI summary (symptoms, duration, allergies, meds) with red-flag urgent cases pinned at top.',
              tag: 'v2 · Doctor Board',
              timestamp: '0:40',
            },
            {
              title: 'Multilingual & Large-Text Accessibility',
              detail: 'Instant EN / 中文 / BM / தமிழ் switcher plus large-text mode designed for elderly patients.',
              tag: 'v3 · Accessibility',
              timestamp: '1:07',
            },
          ],
          s2Out:
            'Phase 1 stays decoupled from the legacy clinic system (review with Marcus in Phase 2). Pharmacy medicine advice is held back behind a guardrail pending partner sign-off.',
          s3Headline: 'Multi-Agent Intake with Model Armor in asia-southeast1',
          s3Subhead:
            'All patient data stays in Singapore on Google Cloud Run, Firestore, Vertex AI Gemini, and Model Armor.',
          s3Agents: [
            {
              name: 'Intake Agent',
              model: 'Gemini Flash',
              role: 'Conducts multilingual QR chat and issues queue number',
              tools: ['ask_question', 'issue_queue_no'],
            },
            {
              name: 'Model Armor Guardrail',
              model: 'Policy Screen',
              role: 'Blocks diagnosis or medicine recommendations before output',
              tools: ['screen_response'],
            },
            {
              name: 'Summary Agent',
              model: 'Gemini Flash',
              role: 'Generates structured 5-line clinical note for the doctor',
              tools: ['write_summary'],
            },
            {
              name: 'Triage Agent',
              model: 'Gemini Pro',
              role: 'Detects red-flag symptoms (e.g. chest pain) and pins urgent queue',
              tools: ['set_priority'],
            },
          ],
          s3Guardrails: [
            'Hard clinical boundary: AI collects information only — never diagnoses or recommends medicine',
            'Singapore data residency: all compute, models, and Firestore records locked to asia-southeast1',
            'Human-in-the-loop: doctors diagnose and call the next patient; legacy clinic system stays air-gapped in Phase 1',
          ],
          s3Services: [
            'Cloud Run (Patient Chat & ADK Agents)',
            'Model Armor (Medical Advice Guardrail)',
            'Vertex AI Gemini (Flash & Pro)',
            'Firestore (Queue & Summaries)',
            'Region: asia-southeast1',
          ],
          s5Phases: [
            {
              window: 'Days 1–3',
              title: 'Clinic Guardrails & Staging Setup',
              deliverables: [
                'Provision GCP project in asia-southeast1 with Vertex AI + Model Armor',
                'Finalize intake script in EN / 中文 / BM / தமிழ் with Dr Farah',
                'Confirm pharmacist fast-lane vs strict no-advice policy',
              ],
            },
            {
              window: 'Days 4–8',
              title: 'Single-Clinic Shadow Pilot',
              deliverables: [
                'Deploy waiting-room QR standees and doctor board tablet',
                'Validate urgent chest-pain escalation and 5-line summary accuracy',
                'Test large-text ergonomics with elderly walk-in patients',
              ],
            },
            {
              window: 'Days 9–14',
              title: 'Partner Review & 6-Clinic Rollout Plan',
              deliverables: [
                'Measure front-desk time saved per morning session',
                'Meet Marcus to scope Phase 2 legacy clinic export',
                'Go/no-go decision on voice input & multi-clinic rollout',
              ],
            },
          ],
          s5Next: [
            { owner: clientName, action: 'Review Thursday partner deck & confirm pharmacist fast-lane policy', target: 'Thu Partner Mtg' },
            { owner: 'Marcus (IT)', action: 'Confirm whether legacy clinic system can export visit records for Phase 2', target: 'Week 1' },
            { owner: 'Alex (FDE)', action: 'Stand up asia-southeast1 pilot URL & test multilingual voice option', target: 'Day 3' },
          ],
        }
      : domain === 'kestrel'
      ? {
          deckTitle: `${company} — Claims Copilot`,
          subtitle: 'Executive briefing deck generated live from discovery call',
          s1Headline: 'Turn 400 weekly motor claim emails into a triaged queue',
          s1Subhead:
            'Adjusters currently spend half their day sorting photos, police reports, and workshop quotes from one shared mailbox.',
          s1Stats: [
            { value: '400/wk', label: 'Motor claims', note: 'Unstructured emails, photos & workshop PDFs' },
            { value: '5 days', label: 'Working-day SLA', note: 'Live workload bars & breach alerts for leads' },
            { value: '100%', label: 'Human-decided denials', note: 'AI recommends; adjuster approves or denies' },
          ],
          s1Pain: [
            {
              title: 'Shared mailbox bottlenecks',
              detail: 'Half of adjuster capacity is lost reading emails and matching attachments to policy numbers.',
              timestamp: '0:11',
            },
            {
              title: 'Inflated workshop quotes',
              detail: 'Manual photo-to-quote comparison makes >30% over-estimates slow to spot.',
              timestamp: '0:43',
            },
            {
              title: 'SLA & workload blind spots',
              detail: 'Team leads need real-time visibility into claims per adjuster and 5-working-day SLA risk.',
              timestamp: '1:23',
            },
          ],
          s1Opp:
            'Multi-agent Gemini pipeline ingests every claim email, runs multimodal photo damage estimation and fraud scoring, and presents an adjuster-ready decision screen.',
          s2Headline: 'Claims Inbox, Multimodal Damage Check & SLA Board',
          s2Subhead:
            'Clickable prototype built live on the call with agent run traces and human-in-the-loop approval.',
          s2Caps: [
            {
              title: 'Triaged Claims Inbox',
              detail: 'Extracts policy number, claim amount, documents, and a one-line summary from every email.',
              tag: 'v1 · Inbox',
              timestamp: '0:27',
            },
            {
              title: 'Multimodal Damage vs. Quote View',
              detail: 'Compares Gemini Pro photo damage estimates against workshop quotes and flags >30% gaps.',
              tag: 'v2 · Detail',
              timestamp: '0:43',
            },
            {
              title: 'Team Workload & 5-Working-Day SLA',
              detail: 'Shows claims per adjuster and highlights cases approaching the 5-working-day SLA.',
              tag: 'v3 · Workload',
              timestamp: '1:23',
            },
          ],
          s2Out:
            'Auto-declining >90% fraud claims is held back due to the human-only denial constraint; proposed alternative is a one-click "Likely Fraud" lane.',
          s3Headline: 'Multi-Agent Claims Pipeline in asia-southeast1',
          s3Subhead:
            'Event-driven Cloud Run ADK agents with Vertex AI Gemini, Cloud Storage, BigQuery, and Firestore in Singapore.',
          s3Agents: [
            {
              name: 'Intake Agent',
              model: 'Gemini Flash',
              role: 'Parses mailbox emails, extracts policy/amount, writes summary',
              tools: ['read_mailbox', 'extract_fields', 'write_claim'],
            },
            {
              name: 'Damage Agent',
              model: 'Gemini Pro (Multimodal)',
              role: 'Estimates repair cost from photos and compares workshop quotes',
              tools: ['load_photos', 'estimate_damage', 'compare_quote'],
            },
            {
              name: 'Fraud Agent',
              model: 'Gemini Flash',
              role: 'Scores claimant history and workshop blacklist risk',
              tools: ['query_history', 'check_blacklist'],
            },
            {
              name: 'Triage Orchestrator',
              model: 'Gemini Flash',
              role: 'Merges signals, sets priority, tracks 5-working-day SLA',
              tools: ['assign_adjuster', 'sla_clock'],
            },
          ],
          s3Guardrails: [
            'Human adjuster decides every claim denial — auto-decline remains disabled until compliance sign-off',
            'All photos, PDFs, claim history, and inference stay strictly inside asia-southeast1 (Singapore)',
            'Full agent trace logging in Firestore for auditability on every recommendation',
          ],
          s3Services: [
            'Pub/Sub (Mailbox Events)',
            'Cloud Run (ADK Orchestrator & Web App)',
            'Vertex AI Gemini (Flash & Pro Multimodal)',
            'Cloud Storage & BigQuery (Photos & History)',
            'Firestore · asia-southeast1',
          ],
          s5Phases: [
            {
              window: 'Days 1–3',
              title: 'GCP Environment & Fraud Rules',
              deliverables: [
                'Confirm target GCP project in asia-southeast1 with Vertex AI enabled',
                'Ingest fraud team blacklist & scoring rules (replacing placeholders)',
                'Align on one-click "Likely Fraud" human denial lane',
              ],
            },
            {
              window: 'Days 4–9',
              title: 'Shadow-Mode Mailbox Pilot',
              deliverables: [
                'Connect read-only copy of shared claims mailbox via Pub/Sub',
                'Benchmark Gemini Pro photo estimates against 50 historical quotes',
                'Validate 5-working-day SLA countdown with team leads',
              ],
            },
            {
              window: 'Days 10–14',
              title: 'Adjuster UAT & Production Sign-Off',
              deliverables: [
                'Live adjuster review of Approve / Request Info / Deny workflow',
                'Measure triage time reduction per claim',
                'Executive sign-off for full 400 claims/week rollout',
              ],
            },
          ],
          s5Next: [
            { owner: clientName, action: 'Confirm one-click human denial lane for >90% fraud & share fraud rules', target: 'Day 2' },
            { owner: 'Kestrel Cloud IT', action: 'Provide target GCP project ID in asia-southeast1', target: 'Day 3' },
            { owner: 'Alex (FDE)', action: 'Wire shadow mailbox feed & run 50-claim accuracy benchmark', target: 'Week 2' },
          ],
        }
      : domain === 'chillpath'
      ? {
          deckTitle: `${company} — Cold-Chain Exception Agent`,
          subtitle: 'Executive briefing deck generated live from discovery call',
          s1Headline: 'Catch refrigerated van excursions before cargo spoils',
          s1Subhead:
            '40 vaccine and seafood vans stream temperature every minute, yet failures above 8°C are currently discovered at delivery rejection.',
          s1Stats: [
            { value: '40 vans', label: 'Live refrigerated fleet', note: 'Vaccines & seafood monitored every 60s' },
            { value: '> 8°C', label: 'Instant excursion alert', note: 'Automated spoilage ETA & depot swap plan' },
            { value: '1-tap', label: 'Dispatcher approval', note: 'Mobile web route push to driver phone' },
          ],
          s1Pain: [
            {
              title: 'Late detection of fridge failures',
              detail: 'Excursions above 8°C go unnoticed until customers reject spoiled deliveries.',
              timestamp: '0:12',
            },
            {
              title: 'Manual depot swap scrambling',
              detail: 'Dispatchers must calculate spoilage time and nearest depot capacity under pressure.',
              timestamp: '0:38',
            },
            {
              title: 'Customer comms governance',
              detail: 'All customer notifications must stay dispatcher-controlled unless a narrow exception is approved.',
              timestamp: '0:57',
            },
          ],
          s1Opp:
            'Event-driven Gemini agents watch 60-second sensor streams, predict minutes to spoilage, plan the nearest depot swap, and push approved routes straight to drivers.',
          s2Headline: 'Live Fleet Map, AI Spoilage Reasoning & Driver View',
          s2Subhead:
            'Interactive dispatcher console and mobile-web driver view built live during discovery.',
          s2Caps: [
            {
              title: '40-Van Live Temperature Map',
              detail: 'Real-time Singapore fleet view highlighting any van trending above 8°C in red.',
              tag: 'v1 · Fleet Map',
              timestamp: '0:27',
            },
            {
              title: 'Spoilage Risk & Depot Swap Agent',
              detail: 'Predicts time to spoilage from trend + cargo and recommends the closest depot with capacity.',
              tag: 'v2 · Exception Panel',
              timestamp: '0:38',
            },
            {
              title: 'One-Tap Approve & Mobile Driver Route',
              detail: 'Dispatcher approves the swap plan; driver receives updated routing via mobile web (BYOD-safe).',
              tag: 'v3 · Dispatch + Driver',
              timestamp: '1:11',
            },
          ],
          s2Out:
            'Direct WhatsApp messaging to customers is held back in draft-only mode due to the dispatcher-only contact guardrail.',
          s3Headline: 'Event-Driven Exception Agents on Google Cloud',
          s3Subhead:
            '60-second Pub/Sub telemetry feeding Cloud Run ADK agents, Vertex AI Gemini, Firestore, and BigQuery audit history in asia-southeast1.',
          s3Agents: [
            {
              name: 'Monitor Agent',
              model: 'Rules + Gemini Flash',
              role: 'Watches 60s sensor stream and opens >8°C exceptions',
              tools: ['read_stream', 'open_exception'],
            },
            {
              name: 'Risk Agent',
              model: 'Gemini Pro',
              role: 'Estimates minutes to spoilage using cargo & BigQuery history',
              tools: ['get_manifest', 'query_bigquery'],
            },
            {
              name: 'Route Planner Agent',
              model: 'Gemini Flash',
              role: 'Finds nearest depot with capacity and builds swap route',
              tools: ['find_depots', 'plan_route'],
            },
            {
              name: 'Comms Agent',
              model: 'Gemini Flash',
              role: 'Drafts customer delay updates for 1-tap dispatcher send',
              tools: ['draft_message'],
            },
          ],
          s3Guardrails: [
            'Dispatcher-in-the-loop: one-tap approval required before rerouting vans or messaging customers',
            'Full audit trail persisted to BigQuery and Firestore in asia-southeast1',
            'Mobile-web driver view works across both company and personal phones with zero app install',
          ],
          s3Services: [
            'Pub/Sub (60s Sensor Telemetry)',
            'Cloud Run (ADK Agents & Dispatcher Console)',
            'Vertex AI Gemini (Flash & Pro)',
            'BigQuery (Audit History) & Firestore',
            'Region: asia-southeast1',
          ],
          s5Phases: [
            {
              window: 'Days 1–3',
              title: 'Sensor & BigQuery Integration',
              deliverables: [
                'Connect existing 60s Pub/Sub sensor stream in asia-southeast1',
                'Grant read access to BigQuery historical telemetry dataset',
                'Confirm customer WhatsApp policy (1-tap dispatch vs template)',
              ],
            },
            {
              window: 'Days 4–9',
              title: 'Live Fleet Shadow Pilot',
              deliverables: [
                'Run Monitor + Risk + Route Planner across all 40 vans in shadow mode',
                'Validate spoilage ETA predictions with ops leads',
                'Test mobile-web driver route screen on mixed devices',
              ],
            },
            {
              window: 'Days 10–14',
              title: 'Dispatcher Go-Live',
              deliverables: [
                'Enable 1-tap Approve Plan for live depot swaps',
                'Audit BigQuery exception logs for compliance',
                'Review spoilage reduction KPIs with leadership',
              ],
            },
          ],
          s5Next: [
            { owner: clientName, action: 'Confirm 1-tap WhatsApp draft approval & check driver phone policy with HR', target: 'Day 2' },
            { owner: 'Chillpath Data', action: 'Share BigQuery sensor audit dataset schema & retention window', target: 'Day 3' },
            { owner: 'Alex (FDE)', action: 'Connect live Pub/Sub telemetry to staging console in asia-southeast1', target: 'Week 1' },
          ],
        }
      : {
          deckTitle: `${company} — AI System Briefing`,
          subtitle: 'Executive summary generated live from discovery call',
          s1Headline: `Streamline core operations at ${company} with Agentic AI`,
          s1Subhead:
            'Discovery captured high-friction manual workflows, clear human-in-the-loop boundaries, and an immediate prototype path.',
          s1Stats: [
            { value: `${Math.max(requirements.length, 3)}`, label: 'Core requirements', note: 'Grounded to call timestamps' },
            { value: `${Math.max(builtPrototypes, 1)}`, label: 'Live prototype builds', note: 'Iterated during the call' },
            { value: 'SG', label: 'asia-southeast1', note: 'Google Cloud data residency' },
          ],
          s1Pain: [
            {
              title: 'Manual triage & repetitive handoffs',
              detail: 'Teams spend excessive time sorting unstructured inputs before taking action.',
            },
            {
              title: 'Need for auditable AI recommendations',
              detail: 'Human operators must remain in control of high-stakes decisions.',
            },
          ],
          s1Opp: `Deploy a grounded multi-agent system on Google Cloud that accelerates ${company}'s workflow while preserving strict human approval guardrails.`,
          s2Headline: 'Proposed AI System & Live Prototype Scope',
          s2Subhead: 'Interactive prototype and architecture artifacts built live from client requirements.',
          s2Caps: [
            {
              title: 'Automated Intake & Triage',
              detail: 'Extracts structured data and prioritizes urgent items automatically.',
              tag: 'v1 · Core Flow',
            },
            {
              title: 'Agent Trace & Human Approval',
              detail: 'Transparent model reasoning with Approve / Edit / Reject operator controls.',
              tag: 'v2 · HITL',
            },
          ],
          s2Out: 'Any conflicting autonomy requests remain disabled behind guardrails until sponsor sign-off.',
          s3Headline: 'Agent Architecture, Guardrails & Google Cloud',
          s3Subhead: 'Serverless Cloud Run + Vertex AI Gemini deployment anchored in asia-southeast1.',
          s3Agents: [
            {
              name: 'Intake Agent',
              model: 'Gemini Flash',
              role: 'Normalizes incoming requests and extracts structured fields',
              tools: ['parse_input', 'write_record'],
            },
            {
              name: 'Reasoning Agent',
              model: 'Gemini Pro',
              role: 'Evaluates risk, flags anomalies, and drafts recommendations',
              tools: ['analyze_context', 'score_priority'],
            },
            {
              name: 'Guardrail Layer',
              model: 'Model Armor',
              role: 'Enforces policy constraints before any user-facing action',
              tools: ['screen_response'],
            },
          ],
          s3Guardrails: [
            'Human-in-the-loop sign-off on all critical decisions',
            'Data residency enforced in Google Cloud asia-southeast1',
            'Every agent action logged with timestamped provenance',
          ],
          s3Services: [
            'Cloud Run (ADK Agents & Web UI)',
            'Vertex AI Gemini (Flash & Pro)',
            'Model Armor Guardrails',
            'Firestore & BigQuery · asia-southeast1',
          ],
          s5Phases: [
            {
              window: 'Days 1–3',
              title: 'Environment & Guardrail Alignment',
              deliverables: [
                'Confirm GCP project in asia-southeast1 and resolve open questions',
                'Lock guardrail policy and human approval thresholds',
              ],
            },
            {
              window: 'Days 4–9',
              title: 'Shadow-Mode Pilot',
              deliverables: [
                'Run agents on representative sample data with operator feedback',
                'Measure accuracy, latency, and time saved',
              ],
            },
            {
              window: 'Days 10–14',
              title: 'Stakeholder Review & Rollout',
              deliverables: [
                'Present pilot metrics to leadership',
                'Finalize Phase 2 integrations and production rollout plan',
              ],
            },
          ],
          s5Next: [
            { owner: clientName, action: 'Confirm flagged contradiction policy & open questions', target: 'Day 2' },
            { owner: 'Alex (FDE)', action: 'Stand up asia-southeast1 pilot environment', target: 'Day 5' },
          ],
        };

  // Ground Slide 2 capabilities in live session requirements if available
  const groundedCaps: SlideBullet[] =
    requirements.length > 0
      ? requirements.slice(0, 4).map((r: SpecItem, idx: number) => ({
          title: r.title,
          detail: r.detail,
          tag: r.priority === 'high' ? `P0 · v${Math.min(idx + 1, 3)}` : `v${Math.min(idx + 1, 3)}`,
          timestamp: formatMs(r.anchor?.startMs),
        }))
      : domainDefaults.s2Caps;

  // Ground Slide 4 constraints in live session constraints
  const groundedConstraints: SlideBullet[] =
    constraints.length > 0
      ? constraints.slice(0, 4).map((c: SpecItem) => ({
          title: c.title,
          detail: c.detail,
          timestamp: formatMs(c.anchor?.startMs),
        }))
      : domainDefaults.s3Guardrails.slice(0, 2).map((g, i) => ({
          title: i === 0 ? 'Human-in-the-Loop Boundary' : 'Singapore Data Residency',
          detail: g,
        }));

  // Ground Slide 4 contradictions in live session contradictions
  const groundedContradictions: SlideContradiction[] = contradictions.map((c: ContradictionItem) => ({
    title: c.title,
    quoteA: c.anchorA.quote,
    timeA: formatMs(c.anchorA.startMs),
    quoteB: c.anchorB.quote,
    timeB: formatMs(c.anchorB.startMs),
    resolution:
      c.chosenPath ||
      c.explanation ||
      'Feature held back behind guardrail; human-in-the-loop fast lane proposed for sponsor confirmation.',
    resolved: c.resolved,
  }));

  // Ground Slide 4 open questions in live session open_questions
  const groundedOpenQs: SlideBullet[] =
    openQuestions.length > 0
      ? openQuestions.slice(0, 4).map((q: SpecItem) => ({
          title: q.title,
          detail: q.detail,
          timestamp: formatMs(q.anchor?.startMs),
        }))
      : [
          {
            title: 'Confirm target GCP project & region',
            detail: 'Verify Vertex AI and Cloud Run quotas in asia-southeast1.',
          },
          {
            title: 'Confirm Phase 2 integration scope',
            detail: 'Identify system owner and export format for post-pilot integration.',
          },
        ];

  const liveProtoNote = `Live call output: ${Math.max(builtPrototypes, 1)} prototype version${
    builtPrototypes === 1 ? '' : 's'
  }${builtArch > 0 ? `, ${builtArch} GCP architecture revision${builtArch === 1 ? '' : 's'}` : ''}, ${
    session.specs.length
  } grounded spec items, and ${contradictions.length} flagged contradiction${
    contradictions.length === 1 ? '' : 's'
  }.`;

  const patchNote =
    deltaSummary.length > 0
      ? `Executive 5-slide deck grounded in ${deltaSummary.slice(0, 2).join('; ')}`
      : `Executive 5-slide deck generated from ${formatMs(anchor.startMs)} (${anchor.speakerName})`;

  return {
    companyName: company,
    deckTitle: domainDefaults.deckTitle,
    subtitle: domainDefaults.subtitle,
    slide1: {
      eyebrow: '01 · Problem & Opportunity',
      headline: domainDefaults.s1Headline,
      subhead: domainDefaults.s1Subhead,
      stats: domainDefaults.s1Stats,
      painPoints: domainDefaults.s1Pain,
      opportunityCallout: domainDefaults.s1Opp,
    },
    slide2: {
      eyebrow: '02 · Proposed AI System & Live Prototype',
      headline: domainDefaults.s2Headline,
      subhead: domainDefaults.s2Subhead,
      capabilities: groundedCaps,
      livePrototypeNote: liveProtoNote,
      outOfScopeNote: domainDefaults.s2Out,
    },
    slide3: {
      eyebrow: '03 · Architecture, Guardrails & Google Cloud',
      headline: domainDefaults.s3Headline,
      subhead: domainDefaults.s3Subhead,
      regionLabel: 'Google Cloud · asia-southeast1 (Singapore)',
      agents: domainDefaults.s3Agents,
      guardrails: domainDefaults.s3Guardrails,
      cloudServices: domainDefaults.s3Services,
    },
    slide4: {
      eyebrow: '04 · Decisions, Contradictions & Open Questions',
      headline: 'Guardrails Locked, Conflicts Flagged Before Build',
      subhead:
        'Every requirement, constraint, and contradiction traces back to the exact timestamp in the discovery call.',
      constraints: groundedConstraints,
      contradictions: groundedContradictions,
      openQuestions: groundedOpenQs,
    },
    slide5: {
      eyebrow: '05 · 2-Week Pilot Roadmap & Next Steps',
      headline: 'From Live Prototype to Controlled Pilot in 14 Days',
      subhead: 'De-risked phased rollout keeping human operators in control from Day 1.',
      phases: domainDefaults.s5Phases,
      nextSteps: domainDefaults.s5Next,
    },
    summary: `5-slide executive deck for ${company} covering problem, live prototype scope, asia-southeast1 agent architecture, flagged contradictions/open questions, and 2-week pilot roadmap.`,
    patchNote,
  };
}

function renderSlidesHtml(deck: DeckData): string {
  const slideTitles = [
    'Problem & Opportunity',
    'AI System & Scope',
    'Architecture & Guardrails',
    'Decisions & Risks',
    '2-Week Pilot Roadmap',
  ];

  const statsHtml = deck.slide1.stats
    .slice(0, 3)
    .map(
      (st) => `
      <div class="stat-card">
        <div class="stat-val">${escapeHtml(st.value)}</div>
        <div class="stat-lbl">${escapeHtml(st.label)}</div>
        <div class="stat-note">${escapeHtml(st.note)}</div>
      </div>`,
    )
    .join('');

  const painHtml = deck.slide1.painPoints
    .slice(0, 3)
    .map(
      (p) => `
      <div class="list-row">
        <span class="dot-dark"></span>
        <div class="list-body">
          <div class="list-head">
            <span class="list-title">${escapeHtml(p.title)}</span>
            ${p.timestamp ? `<span class="ts-pill">${escapeHtml(p.timestamp)}</span>` : ''}
          </div>
          <div class="list-detail">${escapeHtml(p.detail)}</div>
        </div>
      </div>`,
    )
    .join('');

  const capsHtml = deck.slide2.capabilities
    .slice(0, 4)
    .map(
      (c) => `
      <div class="cap-card">
        <div class="cap-top">
          <span class="cap-tag">${escapeHtml(c.tag || 'Scope')}</span>
          ${c.timestamp ? `<span class="ts-pill">${escapeHtml(c.timestamp)}</span>` : ''}
        </div>
        <div class="cap-title">${escapeHtml(c.title)}</div>
        <div class="cap-detail">${escapeHtml(c.detail)}</div>
      </div>`,
    )
    .join('');

  const agentsHtml = deck.slide3.agents
    .slice(0, 4)
    .map(
      (a) => `
      <div class="agent-card">
        <div class="agent-head">
          <span class="agent-name">${escapeHtml(a.name)}</span>
          <span class="model-pill">${escapeHtml(a.model)}</span>
        </div>
        <div class="agent-role">${escapeHtml(a.role)}</div>
        <div class="tool-row">
          ${a.tools
            .slice(0, 3)
            .map((t) => `<span class="tool-chip">${escapeHtml(t)}</span>`)
            .join('')}
        </div>
      </div>`,
    )
    .join('');

  const guardrailsHtml = deck.slide3.guardrails
    .slice(0, 3)
    .map(
      (g) => `
      <div class="guard-item">
        <span class="guard-check">✓</span>
        <span>${escapeHtml(g)}</span>
      </div>`,
    )
    .join('');

  const servicesHtml = deck.slide3.cloudServices
    .slice(0, 6)
    .map((s) => `<span class="gcp-chip">${escapeHtml(s)}</span>`)
    .join('');

  const constraintsHtml = deck.slide4.constraints
    .slice(0, 3)
    .map(
      (c) => `
      <div class="mini-card">
        <div class="mini-head">
          <span class="mini-title">${escapeHtml(c.title)}</span>
          ${c.timestamp ? `<span class="ts-pill">${escapeHtml(c.timestamp)}</span>` : ''}
        </div>
        <div class="mini-detail">${escapeHtml(c.detail)}</div>
      </div>`,
    )
    .join('');

  const contradictionsHtml =
    deck.slide4.contradictions.length > 0
      ? deck.slide4.contradictions
          .slice(0, 2)
          .map(
            (c) => `
        <div class="conflict-card">
          <div class="conflict-head">
            <span class="conflict-badge">${c.resolved ? 'RESOLVED' : 'FLAGGED CONTRADICTION'}</span>
            <span class="conflict-title">${escapeHtml(c.title)}</span>
          </div>
          <div class="quote-grid">
            <div class="quote-box">
              <div class="quote-meta">Statement A · ${escapeHtml(c.timeA)}</div>
              <div class="quote-txt">“${escapeHtml(c.quoteA)}”</div>
            </div>
            <div class="quote-box">
              <div class="quote-meta">Statement B · ${escapeHtml(c.timeB)}</div>
              <div class="quote-txt">“${escapeHtml(c.quoteB)}”</div>
            </div>
          </div>
          <div class="conflict-fix"><strong>Proposed path:</strong> ${escapeHtml(c.resolution)}</div>
        </div>`,
          )
          .join('')
      : `<div class="clean-card">
          <div class="clean-badge">NO CONTRADICTIONS FLAGGED</div>
          <div class="mini-detail">All captured requirements are currently aligned with stated guardrails. Conflicting requests will be automatically held back here if raised.</div>
        </div>`;

  const openQsHtml = deck.slide4.openQuestions
    .slice(0, 4)
    .map(
      (q) => `
      <div class="oq-item">
        <span class="oq-mark">?</span>
        <div class="oq-body">
          <div class="mini-head">
            <span class="mini-title">${escapeHtml(q.title)}</span>
            ${q.timestamp ? `<span class="ts-pill">${escapeHtml(q.timestamp)}</span>` : ''}
          </div>
          <div class="mini-detail">${escapeHtml(q.detail)}</div>
        </div>
      </div>`,
    )
    .join('');

  const phasesHtml = deck.slide5.phases
    .slice(0, 3)
    .map(
      (ph, idx) => `
      <div class="phase-card ${idx === 0 ? 'phase-active' : ''}">
        <div class="phase-win">${escapeHtml(ph.window)}</div>
        <div class="phase-title">${escapeHtml(ph.title)}</div>
        <ul class="phase-list">
          ${ph.deliverables
            .slice(0, 3)
            .map((d) => `<li>${escapeHtml(d)}</li>`)
            .join('')}
        </ul>
      </div>`,
    )
    .join('');

  const nextStepsHtml = deck.slide5.nextSteps
    .slice(0, 4)
    .map(
      (ns) => `
      <div class="next-row">
        <span class="owner-pill">${escapeHtml(ns.owner)}</span>
        <span class="next-action">${escapeHtml(ns.action)}</span>
        <span class="target-pill">${escapeHtml(ns.target)}</span>
      </div>`,
    )
    .join('');

  const dotsHtml = slideTitles
    .map(
      (title, idx) =>
        `<button type="button" class="dot-btn${idx === 0 ? ' active' : ''}" data-slide="${idx}" aria-label="Slide ${
          idx + 1
        }: ${escapeHtml(title)}" title="${idx + 1}. ${escapeHtml(title)}"></button>`,
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(deck.deckTitle)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&family=Geist+Mono:wght@400;500&display=swap" rel="stylesheet" />
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      height: 100%;
      width: 100%;
      background: #FFFFFF;
      color: #09090B;
      font-family: 'Geist', Inter, -apple-system, BlinkMacSystemFont, sans-serif;
      font-size: 14px;
      -webkit-font-smoothing: antialiased;
      overflow: hidden;
    }
    .mono { font-family: 'Geist Mono', ui-monospace, monospace; }
    .deck-shell {
      display: flex;
      flex-direction: column;
      height: 100vh;
      width: 100vw;
      background: #FFFFFF;
    }
    /* Top Header */
    .deck-header {
      height: 50px;
      flex-shrink: 0;
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 24px;
      border-bottom: 1px solid #E4E4E7;
      background: #FFFFFF;
    }
    .brand-group {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }
    .brand-mark {
      width: 24px;
      height: 24px;
      border-radius: 6px;
      background: #09090B;
      color: #A3E635;
      font-weight: 700;
      font-size: 12px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .deck-name {
      font-weight: 600;
      font-size: 13.5px;
      letter-spacing: -0.01em;
      color: #09090B;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .header-right {
      display: flex;
      align-items: center;
      gap: 12px;
      flex-shrink: 0;
    }
    .live-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 3px 10px;
      border-radius: 999px;
      border: 1px solid #E4E4E7;
      font-size: 11.5px;
      font-weight: 500;
      color: #3F3F46;
      background: #FAFAFA;
    }
    .live-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: #A3E635;
      box-shadow: 0 0 0 2px rgba(163, 230, 53, 0.3);
    }
    .slide-counter {
      font-family: 'Geist Mono', monospace;
      font-size: 12px;
      font-weight: 500;
      color: #71717A;
      background: #F4F4F5;
      padding: 4px 9px;
      border-radius: 6px;
    }

    /* Slide Viewport */
    .stage {
      flex: 1;
      min-height: 0;
      position: relative;
      overflow: hidden;
      background: #FAFAFA;
    }
    .slide {
      position: absolute;
      inset: 0;
      padding: 24px 32px;
      overflow-y: auto;
      display: none;
      flex-direction: column;
      gap: 18px;
      max-width: 1120px;
      margin: 0 auto;
    }
    .slide.active {
      display: flex;
      animation: slideIn 200ms ease-out;
    }
    @keyframes slideIn {
      from { opacity: 0; transform: translateY(6px); }
      to { opacity: 1; transform: translateY(0); }
    }

    .eyebrow {
      font-family: 'Geist Mono', monospace;
      font-size: 11.5px;
      font-weight: 500;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: #52525B;
      display: inline-flex;
      align-items: center;
      gap: 8px;
    }
    .eyebrow-bar {
      width: 14px;
      height: 3px;
      border-radius: 2px;
      background: #A3E635;
    }
    .slide-h1 {
      margin: 4px 0 0;
      font-size: clamp(22px, 2.7vw, 32px);
      font-weight: 600;
      letter-spacing: -0.03em;
      line-height: 1.12;
      color: #09090B;
    }
    .slide-sub {
      margin: 6px 0 0;
      font-size: 14.5px;
      line-height: 1.5;
      color: #52525B;
      max-width: 820px;
    }

    /* Slide 1 Dark Hero + Stats */
    .hero-dark {
      background-color: #09090B;
      background-image: radial-gradient(#27272A 1px, transparent 1px);
      background-size: 20px 20px;
      color: #FAFAFA;
      border-radius: 14px;
      padding: 22px 24px;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    .hero-dark .eyebrow { color: #A3E635; }
    .hero-dark .slide-h1 { color: #FFFFFF; }
    .hero-dark .slide-sub { color: #A1A1AA; }
    .stats-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
    }
    .stat-card {
      background: rgba(24, 24, 27, 0.9);
      border: 1px solid #27272A;
      border-radius: 10px;
      padding: 13px 15px;
    }
    .stat-val {
      font-size: 24px;
      font-weight: 700;
      letter-spacing: -0.025em;
      color: #A3E635;
      line-height: 1.1;
    }
    .stat-lbl {
      font-size: 12.5px;
      font-weight: 600;
      color: #FAFAFA;
      margin-top: 4px;
    }
    .stat-note {
      font-size: 11.5px;
      color: #A1A1AA;
      margin-top: 3px;
      line-height: 1.35;
    }

    .two-col {
      display: grid;
      grid-template-columns: 1.25fr 0.95fr;
      gap: 16px;
      align-items: stretch;
    }
    .panel {
      background: #FFFFFF;
      border: 1px solid #E4E4E7;
      border-radius: 12px;
      padding: 16px 18px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .panel-label {
      font-family: 'Geist Mono', monospace;
      font-size: 11px;
      font-weight: 500;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: #71717A;
    }
    .list-row {
      display: flex;
      gap: 10px;
      align-items: flex-start;
      padding-top: 8px;
      border-top: 1px solid #F4F4F5;
    }
    .list-row:first-of-type { border-top: 0; padding-top: 0; }
    .dot-dark {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: #09090B;
      margin-top: 6px;
      flex-shrink: 0;
    }
    .list-body { flex: 1; min-width: 0; }
    .list-head, .mini-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .list-title, .mini-title {
      font-weight: 600;
      font-size: 13.5px;
      color: #09090B;
    }
    .list-detail, .mini-detail {
      font-size: 12.5px;
      color: #52525B;
      line-height: 1.45;
      margin-top: 2px;
    }
    .ts-pill {
      font-family: 'Geist Mono', monospace;
      font-size: 11px;
      padding: 1px 6px;
      border-radius: 5px;
      background: #F4F4F5;
      color: #52525B;
      border: 1px solid #E4E4E7;
      flex-shrink: 0;
    }
    .opp-box {
      background: #F7FEE7;
      border: 1px solid #BEF264;
      border-radius: 12px;
      padding: 16px 18px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      gap: 12px;
    }
    .opp-tag {
      display: inline-flex;
      align-self: flex-start;
      padding: 3px 9px;
      border-radius: 999px;
      background: #09090B;
      color: #A3E635;
      font-family: 'Geist Mono', monospace;
      font-size: 11px;
      font-weight: 500;
    }
    .opp-text {
      font-size: 14.5px;
      line-height: 1.55;
      font-weight: 500;
      color: #18181B;
    }

    /* Slide 2 Capabilities */
    .caps-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
    }
    .cap-card {
      background: #FFFFFF;
      border: 1px solid #E4E4E7;
      border-radius: 12px;
      padding: 15px 16px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .cap-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .cap-tag {
      font-family: 'Geist Mono', monospace;
      font-size: 11px;
      font-weight: 500;
      padding: 2px 8px;
      border-radius: 6px;
      background: #ECFCCB;
      color: #365314;
      border: 1px solid #BEF264;
    }
    .cap-title { font-size: 14.5px; font-weight: 600; color: #09090B; }
    .cap-detail { font-size: 13px; color: #52525B; line-height: 1.45; }
    .callout-strip {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 12px;
    }
    .strip-dark {
      background: #09090B;
      color: #FAFAFA;
      border-radius: 10px;
      padding: 12px 15px;
      font-size: 12.5px;
      line-height: 1.45;
    }
    .strip-dark strong { color: #A3E635; }
    .strip-muted {
      background: #F4F4F5;
      border: 1px solid #E4E4E7;
      color: #3F3F46;
      border-radius: 10px;
      padding: 12px 15px;
      font-size: 12.5px;
      line-height: 1.45;
    }

    /* Slide 3 Architecture */
    .region-box {
      background: #FFFFFF;
      border: 1.5px dashed #09090B;
      border-radius: 14px;
      padding: 14px 16px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .region-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px;
    }
    .region-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 10px;
      border-radius: 6px;
      background: #09090B;
      color: #A3E635;
      font-family: 'Geist Mono', monospace;
      font-size: 11.5px;
      font-weight: 500;
    }
    .agents-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
    }
    .agent-card {
      background: #FAFAFA;
      border: 1px solid #E4E4E7;
      border-radius: 10px;
      padding: 12px 14px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .agent-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .agent-name { font-weight: 600; font-size: 13.5px; color: #09090B; }
    .model-pill {
      font-family: 'Geist Mono', monospace;
      font-size: 10.5px;
      padding: 2px 7px;
      border-radius: 5px;
      background: #09090B;
      color: #FAFAFA;
    }
    .agent-role { font-size: 12.5px; color: #52525B; line-height: 1.4; }
    .tool-row { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 2px; }
    .tool-chip {
      font-family: 'Geist Mono', monospace;
      font-size: 10.5px;
      padding: 2px 6px;
      border-radius: 4px;
      background: #FFFFFF;
      border: 1px solid #E4E4E7;
      color: #3F3F46;
    }
    .guard-list { display: flex; flex-direction: column; gap: 7px; }
    .guard-item {
      display: flex;
      align-items: flex-start;
      gap: 8px;
      font-size: 12.5px;
      color: #18181B;
      line-height: 1.4;
    }
    .guard-check {
      width: 18px;
      height: 18px;
      border-radius: 50%;
      background: #A3E635;
      color: #09090B;
      font-size: 11px;
      font-weight: 700;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      margin-top: 1px;
    }
    .gcp-row { display: flex; flex-wrap: wrap; gap: 6px; }
    .gcp-chip {
      font-size: 11.5px;
      font-weight: 500;
      padding: 4px 9px;
      border-radius: 6px;
      background: #F4F4F5;
      border: 1px solid #E4E4E7;
      color: #18181B;
    }

    /* Slide 4 Contradictions & Open Questions */
    .conflict-card {
      background: #FEF2F2;
      border: 1px solid #FECACA;
      border-radius: 12px;
      padding: 14px 16px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .conflict-head {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
    }
    .conflict-badge {
      font-family: 'Geist Mono', monospace;
      font-size: 10.5px;
      font-weight: 600;
      padding: 2px 8px;
      border-radius: 5px;
      background: #DC2626;
      color: #FFFFFF;
    }
    .conflict-title { font-weight: 600; font-size: 13.5px; color: #7F1D1D; }
    .quote-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
    }
    .quote-box {
      background: #FFFFFF;
      border: 1px solid #FECACA;
      border-radius: 8px;
      padding: 9px 11px;
    }
    .quote-meta {
      font-family: 'Geist Mono', monospace;
      font-size: 10.5px;
      color: #991B1B;
      margin-bottom: 3px;
    }
    .quote-txt { font-size: 12.5px; color: #18181B; line-height: 1.4; }
    .conflict-fix {
      font-size: 12.5px;
      color: #7F1D1D;
      background: rgba(255, 255, 255, 0.7);
      padding: 8px 10px;
      border-radius: 8px;
      line-height: 1.4;
    }
    .clean-card {
      background: #F7FEE7;
      border: 1px solid #BEF264;
      border-radius: 12px;
      padding: 14px 16px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .clean-badge {
      font-family: 'Geist Mono', monospace;
      font-size: 11px;
      font-weight: 600;
      color: #365314;
    }
    .mini-card {
      padding: 9px 11px;
      background: #FAFAFA;
      border: 1px solid #E4E4E7;
      border-radius: 8px;
    }
    .oq-item {
      display: flex;
      gap: 9px;
      align-items: flex-start;
      padding: 9px 11px;
      background: #FFFBEB;
      border: 1px solid #FDE68A;
      border-radius: 8px;
    }
    .oq-mark {
      width: 20px;
      height: 20px;
      border-radius: 50%;
      background: #D97706;
      color: #FFFFFF;
      font-weight: 700;
      font-size: 12px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      margin-top: 1px;
    }
    .oq-body { flex: 1; min-width: 0; }

    /* Slide 5 Roadmap */
    .phases-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
    }
    .phase-card {
      background: #FFFFFF;
      border: 1px solid #E4E4E7;
      border-radius: 12px;
      padding: 15px 16px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .phase-active {
      border-color: #09090B;
      box-shadow: 0 4px 16px rgba(9, 9, 11, 0.06);
    }
    .phase-win {
      font-family: 'Geist Mono', monospace;
      font-size: 11px;
      font-weight: 600;
      padding: 3px 8px;
      border-radius: 6px;
      background: #F4F4F5;
      color: #09090B;
      align-self: flex-start;
    }
    .phase-active .phase-win {
      background: #A3E635;
      color: #09090B;
    }
    .phase-title { font-weight: 600; font-size: 14.5px; color: #09090B; }
    .phase-list {
      margin: 0;
      padding-left: 16px;
      font-size: 12.5px;
      color: #52525B;
      line-height: 1.5;
      display: flex;
      flex-direction: column;
      gap: 5px;
    }
    .next-list { display: flex; flex-direction: column; gap: 8px; }
    .next-row {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 9px 12px;
      background: #FAFAFA;
      border: 1px solid #E4E4E7;
      border-radius: 9px;
      font-size: 13px;
    }
    .owner-pill {
      font-weight: 600;
      font-size: 12px;
      padding: 3px 9px;
      border-radius: 6px;
      background: #09090B;
      color: #FAFAFA;
      flex-shrink: 0;
    }
    .next-action { flex: 1; color: #18181B; }
    .target-pill {
      font-family: 'Geist Mono', monospace;
      font-size: 11.5px;
      padding: 3px 8px;
      border-radius: 6px;
      background: #ECFCCB;
      color: #365314;
      border: 1px solid #BEF264;
      flex-shrink: 0;
    }

    /* Bottom Controls */
    .deck-footer {
      height: 54px;
      flex-shrink: 0;
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 24px;
      border-top: 1px solid #E4E4E7;
      background: #FFFFFF;
      gap: 12px;
    }
    .footer-hint {
      font-size: 12px;
      color: #71717A;
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 140px;
    }
    .kbd {
      font-family: 'Geist Mono', monospace;
      font-size: 11px;
      padding: 2px 6px;
      border-radius: 5px;
      border: 1px solid #E4E4E7;
      background: #FAFAFA;
      color: #3F3F46;
    }
    .dots {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .dot-btn {
      width: 9px;
      height: 9px;
      border-radius: 999px;
      border: 0;
      padding: 0;
      background: #D4D4D8;
      cursor: pointer;
      transition: all 160ms ease;
    }
    .dot-btn:hover { background: #71717A; }
    .dot-btn.active {
      width: 28px;
      background: #09090B;
      box-shadow: 0 0 0 2px #A3E635;
    }
    .nav-btns {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .nav-btn {
      height: 34px;
      padding: 0 14px;
      border-radius: 7px;
      font-family: inherit;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      transition: all 140ms ease;
    }
    .btn-prev {
      background: #FFFFFF;
      color: #09090B;
      border: 1px solid #E4E4E7;
    }
    .btn-prev:hover:not(:disabled) { background: #F4F4F5; }
    .btn-next {
      background: #09090B;
      color: #FAFAFA;
      border: 1px solid #09090B;
    }
    .btn-next:hover:not(:disabled) { background: #27272A; }
    .btn-next .arrow { color: #A3E635; font-weight: 700; }
    .nav-btn:disabled {
      opacity: 0.38;
      cursor: not-allowed;
    }

    @media (max-width: 780px) {
      .slide { padding: 16px; }
      .stats-grid, .two-col, .caps-grid, .callout-strip, .agents-grid, .quote-grid, .phases-grid {
        grid-template-columns: 1fr;
      }
      .footer-hint { display: none; }
    }
    @media print {
      .deck-header, .deck-footer { display: none; }
      .stage { overflow: visible; }
      .slide { position: static; display: flex !important; page-break-after: always; }
    }
  </style>
</head>
<body>
  <div class="deck-shell">
    <header class="deck-header">
      <div class="brand-group">
        <span class="brand-mark">B</span>
        <span class="deck-name">${escapeHtml(deck.deckTitle)}</span>
      </div>
      <div class="header-right">
        <span class="live-pill"><span class="live-dot"></span>Before You Hang Up</span>
        <span id="slide-counter" class="slide-counter">01 / 05</span>
      </div>
    </header>

    <main class="stage" id="deck-stage">
      <!-- SLIDE 1: Client Problem & Opportunity -->
      <section class="slide active" data-index="0" aria-label="Slide 1: Client Problem and Opportunity">
        <div class="hero-dark">
          <div class="eyebrow"><span class="eyebrow-bar"></span>${escapeHtml(deck.slide1.eyebrow)}</div>
          <div>
            <h1 class="slide-h1">${escapeHtml(deck.slide1.headline)}</h1>
            <p class="slide-sub">${escapeHtml(deck.slide1.subhead)}</p>
          </div>
          <div class="stats-grid">${statsHtml}</div>
        </div>
        <div class="two-col">
          <div class="panel">
            <div class="panel-label">Today's Operational Friction</div>
            ${painHtml}
          </div>
          <div class="opp-box">
            <span class="opp-tag">THE OPPORTUNITY</span>
            <div class="opp-text">${escapeHtml(deck.slide1.opportunityCallout)}</div>
            <div class="panel-label" style="color:#365314">${escapeHtml(deck.subtitle)}</div>
          </div>
        </div>
      </section>

      <!-- SLIDE 2: Proposed AI System & Live Prototype Scope -->
      <section class="slide" data-index="1" aria-label="Slide 2: Proposed AI System and Live Prototype Scope">
        <div>
          <div class="eyebrow"><span class="eyebrow-bar"></span>${escapeHtml(deck.slide2.eyebrow)}</div>
          <h1 class="slide-h1">${escapeHtml(deck.slide2.headline)}</h1>
          <p class="slide-sub">${escapeHtml(deck.slide2.subhead)}</p>
        </div>
        <div class="caps-grid">${capsHtml}</div>
        <div class="callout-strip">
          <div class="strip-dark"><strong>Built live on this call:</strong> ${escapeHtml(deck.slide2.livePrototypeNote)}</div>
          <div class="strip-muted"><strong>Scope boundary:</strong> ${escapeHtml(deck.slide2.outOfScopeNote)}</div>
        </div>
      </section>

      <!-- SLIDE 3: Agent Architecture, Guardrails & Google Cloud -->
      <section class="slide" data-index="2" aria-label="Slide 3: Agent Architecture, Guardrails and Google Cloud">
        <div>
          <div class="eyebrow"><span class="eyebrow-bar"></span>${escapeHtml(deck.slide3.eyebrow)}</div>
          <h1 class="slide-h1">${escapeHtml(deck.slide3.headline)}</h1>
          <p class="slide-sub">${escapeHtml(deck.slide3.subhead)}</p>
        </div>
        <div class="region-box">
          <div class="region-head">
            <span class="region-pill">${escapeHtml(deck.slide3.regionLabel)}</span>
            <div class="gcp-row">${servicesHtml}</div>
          </div>
          <div class="agents-grid">${agentsHtml}</div>
        </div>
        <div class="panel">
          <div class="panel-label">Non-Negotiable Guardrails &amp; Residency</div>
          <div class="guard-list">${guardrailsHtml}</div>
        </div>
      </section>

      <!-- SLIDE 4: Decisions, Flagged Contradictions & Open Questions -->
      <section class="slide" data-index="3" aria-label="Slide 4: Decisions, Flagged Contradictions and Open Questions">
        <div>
          <div class="eyebrow"><span class="eyebrow-bar"></span>${escapeHtml(deck.slide4.eyebrow)}</div>
          <h1 class="slide-h1">${escapeHtml(deck.slide4.headline)}</h1>
          <p class="slide-sub">${escapeHtml(deck.slide4.subhead)}</p>
        </div>
        ${contradictionsHtml}
        <div class="two-col">
          <div class="panel">
            <div class="panel-label">Locked Constraints &amp; Decisions</div>
            ${constraintsHtml}
          </div>
          <div class="panel">
            <div class="panel-label">Open Questions to Confirm</div>
            ${openQsHtml}
          </div>
        </div>
      </section>

      <!-- SLIDE 5: 2-Week Pilot Roadmap & Next Steps -->
      <section class="slide" data-index="4" aria-label="Slide 5: 2-Week Pilot Roadmap and Next Steps">
        <div>
          <div class="eyebrow"><span class="eyebrow-bar"></span>${escapeHtml(deck.slide5.eyebrow)}</div>
          <h1 class="slide-h1">${escapeHtml(deck.slide5.headline)}</h1>
          <p class="slide-sub">${escapeHtml(deck.slide5.subhead)}</p>
        </div>
        <div class="phases-grid">${phasesHtml}</div>
        <div class="panel">
          <div class="panel-label">Immediate Next Steps</div>
          <div class="next-list">${nextStepsHtml}</div>
        </div>
      </section>
    </main>

    <footer class="deck-footer">
      <div class="footer-hint">
        <span class="kbd">←</span>
        <span class="kbd">→</span>
        <span id="slide-label">${escapeHtml(slideTitles[0])}</span>
      </div>
      <div class="dots" role="tablist" aria-label="Slide navigation">
        ${dotsHtml}
      </div>
      <div class="nav-btns">
        <button type="button" id="btn-prev" class="nav-btn btn-prev" disabled>← Prev</button>
        <button type="button" id="btn-next" class="nav-btn btn-next">Next <span class="arrow">→</span></button>
      </div>
    </footer>
  </div>

  <script>
    (function () {
      var slides = Array.prototype.slice.call(document.querySelectorAll('.slide'));
      var dots = Array.prototype.slice.call(document.querySelectorAll('.dot-btn'));
      var btnPrev = document.getElementById('btn-prev');
      var btnNext = document.getElementById('btn-next');
      var counter = document.getElementById('slide-counter');
      var label = document.getElementById('slide-label');
      var titles = ${JSON.stringify(slideTitles)};
      var current = 0;

      function render(idx) {
        if (idx < 0 || idx >= slides.length) return;
        current = idx;
        slides.forEach(function (el, i) {
          el.classList.toggle('active', i === current);
          if (i === current) el.scrollTop = 0;
        });
        dots.forEach(function (d, i) {
          d.classList.toggle('active', i === current);
          d.setAttribute('aria-selected', i === current ? 'true' : 'false');
        });
        if (counter) counter.textContent = '0' + (current + 1) + ' / 0' + slides.length;
        if (label) label.textContent = titles[current] || '';
        if (btnPrev) btnPrev.disabled = current === 0;
        if (btnNext) btnNext.disabled = current === slides.length - 1;
      }

      if (btnPrev) btnPrev.addEventListener('click', function () { render(current - 1); });
      if (btnNext) btnNext.addEventListener('click', function () { render(current + 1); });
      dots.forEach(function (dot) {
        dot.addEventListener('click', function () {
          var target = Number(dot.getAttribute('data-slide'));
          if (!isNaN(target)) render(target);
        });
      });

      document.addEventListener('keydown', function (e) {
        if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
        if (e.key === 'ArrowRight' || e.key === 'PageDown') {
          e.preventDefault();
          render(current + 1);
        } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
          e.preventDefault();
          render(current - 1);
        } else if (e.key === 'Home') {
          e.preventDefault();
          render(0);
        } else if (e.key === 'End') {
          e.preventDefault();
          render(slides.length - 1);
        } else if (e.key >= '1' && e.key <= '5') {
          render(Number(e.key) - 1);
        }
      });

      render(0);
    })();
  </script>
</body>
</html>`;
}

function parseJsonSafely<T>(raw: string): T | null {
  try {
    const cleaned = raw
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    return JSON.parse(cleaned) as T;
  } catch {
    return null;
  }
}

function mergeDeckData(fallback: DeckData, candidate: Partial<DeckData>): DeckData {
  return {
    companyName: candidate.companyName || fallback.companyName,
    deckTitle: candidate.deckTitle || fallback.deckTitle,
    subtitle: candidate.subtitle || fallback.subtitle,
    slide1: {
      eyebrow: candidate.slide1?.eyebrow || fallback.slide1.eyebrow,
      headline: candidate.slide1?.headline || fallback.slide1.headline,
      subhead: candidate.slide1?.subhead || fallback.slide1.subhead,
      stats:
        Array.isArray(candidate.slide1?.stats) && candidate.slide1.stats.length >= 2
          ? candidate.slide1.stats
          : fallback.slide1.stats,
      painPoints:
        Array.isArray(candidate.slide1?.painPoints) && candidate.slide1.painPoints.length > 0
          ? candidate.slide1.painPoints
          : fallback.slide1.painPoints,
      opportunityCallout: candidate.slide1?.opportunityCallout || fallback.slide1.opportunityCallout,
    },
    slide2: {
      eyebrow: candidate.slide2?.eyebrow || fallback.slide2.eyebrow,
      headline: candidate.slide2?.headline || fallback.slide2.headline,
      subhead: candidate.slide2?.subhead || fallback.slide2.subhead,
      capabilities:
        Array.isArray(candidate.slide2?.capabilities) && candidate.slide2.capabilities.length > 0
          ? candidate.slide2.capabilities
          : fallback.slide2.capabilities,
      livePrototypeNote: candidate.slide2?.livePrototypeNote || fallback.slide2.livePrototypeNote,
      outOfScopeNote: candidate.slide2?.outOfScopeNote || fallback.slide2.outOfScopeNote,
    },
    slide3: {
      eyebrow: candidate.slide3?.eyebrow || fallback.slide3.eyebrow,
      headline: candidate.slide3?.headline || fallback.slide3.headline,
      subhead: candidate.slide3?.subhead || fallback.slide3.subhead,
      regionLabel: candidate.slide3?.regionLabel || fallback.slide3.regionLabel,
      agents:
        Array.isArray(candidate.slide3?.agents) && candidate.slide3.agents.length > 0
          ? candidate.slide3.agents
          : fallback.slide3.agents,
      guardrails:
        Array.isArray(candidate.slide3?.guardrails) && candidate.slide3.guardrails.length > 0
          ? candidate.slide3.guardrails
          : fallback.slide3.guardrails,
      cloudServices:
        Array.isArray(candidate.slide3?.cloudServices) && candidate.slide3.cloudServices.length > 0
          ? candidate.slide3.cloudServices
          : fallback.slide3.cloudServices,
    },
    slide4: {
      eyebrow: candidate.slide4?.eyebrow || fallback.slide4.eyebrow,
      headline: candidate.slide4?.headline || fallback.slide4.headline,
      subhead: candidate.slide4?.subhead || fallback.slide4.subhead,
      constraints:
        Array.isArray(candidate.slide4?.constraints) && candidate.slide4.constraints.length > 0
          ? candidate.slide4.constraints
          : fallback.slide4.constraints,
      contradictions:
        Array.isArray(candidate.slide4?.contradictions) && candidate.slide4.contradictions.length > 0
          ? candidate.slide4.contradictions
          : fallback.slide4.contradictions,
      openQuestions:
        Array.isArray(candidate.slide4?.openQuestions) && candidate.slide4.openQuestions.length > 0
          ? candidate.slide4.openQuestions
          : fallback.slide4.openQuestions,
    },
    slide5: {
      eyebrow: candidate.slide5?.eyebrow || fallback.slide5.eyebrow,
      headline: candidate.slide5?.headline || fallback.slide5.headline,
      subhead: candidate.slide5?.subhead || fallback.slide5.subhead,
      phases:
        Array.isArray(candidate.slide5?.phases) && candidate.slide5.phases.length >= 2
          ? candidate.slide5.phases
          : fallback.slide5.phases,
      nextSteps:
        Array.isArray(candidate.slide5?.nextSteps) && candidate.slide5.nextSteps.length > 0
          ? candidate.slide5.nextSteps
          : fallback.slide5.nextSteps,
    },
    summary: candidate.summary || fallback.summary,
    patchNote: candidate.patchNote || fallback.patchNote,
  };
}

export async function buildSlidesArtifact(opts: {
  session: SessionState;
  latestArtifact?: ArtifactVersion;
  anchor: AudioAnchor;
  deltaSummary: string[];
  signal?: AbortSignal;
}): Promise<SlidesBuildResult> {
  const { session, anchor, deltaSummary, signal } = opts;
  const fallbackDeck = buildFallbackDeck({ session, anchor, deltaSummary });

  if (!isGeminiConfigured()) {
    return {
      html: renderSlidesHtml(fallbackDeck),
      summary: fallbackDeck.summary,
      patchNote: fallbackDeck.patchNote,
      engine: 'fallback',
    };
  }

  const transcriptSnippet = session.transcript
    .slice(-18)
    .map((t) => `[${formatMs(t.startMs)}] ${t.speakerName} (${t.speaker}): ${t.text}`)
    .join('\n');

  const specsSnippet = session.specs
    .map(
      (s) =>
        `- (${s.category}, ${s.priority}, ${formatMs(s.anchor.startMs)}) ${s.title}: ${s.detail}`,
    )
    .join('\n');

  const contradictionsSnippet = session.contradictions
    .map(
      (c) =>
        `- ${c.title} [${c.resolved ? 'resolved' : 'unresolved'}]: A(${formatMs(
          c.anchorA.startMs,
        )}) "${c.anchorA.quote}" vs B(${formatMs(c.anchorB.startMs)}) "${c.anchorB.quote}". Note: ${
          c.chosenPath || c.explanation
        }`,
    )
    .join('\n');

  const prompt = `Create a crisp, boardroom-ready 5-slide executive presentation JSON for this live Forward Deployed Engineer discovery call.

Company: ${fallbackDeck.companyName}
Session Title: ${session.title}
Triggering Utterance [${formatMs(anchor.startMs)}]: ${anchor.speakerName}: "${anchor.quote}"
Recent Changes: ${deltaSummary.join('; ') || 'Initial executive deck request'}

Grounded Spec Items:
${specsSnippet || '(none yet)'}

Flagged Contradictions:
${contradictionsSnippet || '(none)'}

Recent Transcript:
${transcriptSnippet || '(none)'}

Return ONLY valid JSON matching this exact shape (keep copy concise, punchy, executive, grounded in actual quotes/numbers, and always include Google Cloud asia-southeast1 on Slide 3):
{
  "companyName": "string",
  "deckTitle": "string",
  "subtitle": "string",
  "slide1": {
    "eyebrow": "01 · Problem & Opportunity",
    "headline": "string (max 10 words)",
    "subhead": "string (1 concise sentence)",
    "stats": [{ "value": "string", "label": "string", "note": "string" }],
    "painPoints": [{ "title": "string", "detail": "string", "timestamp": "m:ss" }],
    "opportunityCallout": "string (1-2 crisp sentences)"
  },
  "slide2": {
    "eyebrow": "02 · Proposed AI System & Live Prototype",
    "headline": "string",
    "subhead": "string",
    "capabilities": [{ "title": "string", "detail": "string", "tag": "string", "timestamp": "m:ss" }],
    "livePrototypeNote": "string",
    "outOfScopeNote": "string"
  },
  "slide3": {
    "eyebrow": "03 · Architecture, Guardrails & Google Cloud",
    "headline": "string",
    "subhead": "string",
    "regionLabel": "Google Cloud · asia-southeast1 (Singapore)",
    "agents": [{ "name": "string", "model": "string", "role": "string", "tools": ["string"] }],
    "guardrails": ["string"],
    "cloudServices": ["string"]
  },
  "slide4": {
    "eyebrow": "04 · Decisions, Contradictions & Open Questions",
    "headline": "string",
    "subhead": "string",
    "constraints": [{ "title": "string", "detail": "string", "timestamp": "m:ss" }],
    "contradictions": [{ "title": "string", "quoteA": "string", "timeA": "m:ss", "quoteB": "string", "timeB": "m:ss", "resolution": "string", "resolved": false }],
    "openQuestions": [{ "title": "string", "detail": "string", "timestamp": "m:ss" }]
  },
  "slide5": {
    "eyebrow": "05 · 2-Week Pilot Roadmap & Next Steps",
    "headline": "string",
    "subhead": "string",
    "phases": [{ "window": "Days 1–3", "title": "string", "deliverables": ["string"] }],
    "nextSteps": [{ "owner": "string", "action": "string", "target": "string" }]
  },
  "summary": "1 sentence summary of the deck",
  "patchNote": "short changelog note"
}`;

  const raw = await generateTextWithTimeout({
    model: getModels().build,
    thinkingLevel: 'low',
    systemInstruction:
      'You are an elite Forward Deployed Engineer creating an executive partner briefing deck from a live discovery call. Be concise, specific, grounded in the transcript, and output strict JSON only.',
    prompt,
    jsonMode: true,
    temperature: 0.3,
    signal,
    timeoutMs: 30_000,
  });

  if (raw) {
    const parsed = parseJsonSafely<Partial<DeckData>>(raw);
    if (parsed) {
      const merged = mergeDeckData(fallbackDeck, parsed);
      return {
        html: renderSlidesHtml(merged),
        summary: merged.summary,
        patchNote: merged.patchNote,
        engine: 'gemini',
      };
    }
  }

  return {
    html: renderSlidesHtml(fallbackDeck),
    summary: fallbackDeck.summary,
    patchNote: fallbackDeck.patchNote,
    engine: 'fallback',
  };
}
