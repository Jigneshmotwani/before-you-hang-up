import type { ArtifactVersion, AudioAnchor, SessionState } from '../../shared/types.js';
import { generateTextWithTimeout, getModels, isGeminiConfigured } from './geminiClient.js';

export interface ArchBuildOutput {
  html: string;
  sections?: Record<string, string>;
  summary: string;
  patchNote: string;
  engine: 'gemini' | 'fallback';
}

type GcpNodeKind =
  | 'source'
  | 'pubsub'
  | 'cloud-run'
  | 'vertex'
  | 'storage'
  | 'bigquery'
  | 'firestore'
  | 'guardrail'
  | 'webapp'
  | 'mobile'
  | 'legacy';

interface ArchGcpNode {
  id: string;
  label: string;
  sublabel: string;
  kind: GcpNodeKind;
  col: 0 | 1 | 2 | 3;
  row: 0 | 1 | 2;
  external?: boolean;
  inRegionBadge?: boolean;
  isNew?: boolean;
  description: string;
  quote: string;
  speaker: string;
  timestampMs: number;
}

interface ArchGcpEdge {
  from: string;
  to: string;
  label: string;
  dashed?: boolean;
  bidirectional?: boolean;
  isNew?: boolean;
}

interface ArchAgentNode {
  id: string;
  name: string;
  role: string;
  model: string;
  modelTier: 'flash' | 'pro' | 'rules';
  tools: string[];
  note?: string;
  isNew?: boolean;
  handoverIn?: string;
  handoverOut?: string;
  quote: string;
  speaker: string;
  timestampMs: number;
}

interface ArchGuardrailNode {
  id: string;
  name: string;
  engine: string;
  rule: string;
  heldBack?: string;
  isNew?: boolean;
  quote: string;
  speaker: string;
  timestampMs: number;
}

interface ArchHumanNode {
  id: string;
  name: string;
  role: string;
  actions: string[];
  quote: string;
  speaker: string;
  timestampMs: number;
}

interface ArchRegionBoundary {
  id: string;
  label: string;
  note: string;
  isNew?: boolean;
}

interface ArchBlueprint {
  title: string;
  subtitle: string;
  companyName: string;
  defaultView: 'gcp' | 'workflow' | 'both';
  region?: ArchRegionBoundary;
  gcpNodes: ArchGcpNode[];
  gcpEdges: ArchGcpEdge[];
  orchestrator: ArchAgentNode;
  specialists: ArchAgentNode[];
  guardrail: ArchGuardrailNode;
  humanApprover: ArchHumanNode;
  selectedNodeId?: string;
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

function formatMs(ms: number): string {
  const safe = Math.max(0, Math.round(ms / 1000));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function detectDomain(session: SessionState): 'kestrel' | 'chillpath' | 'northpoint' | 'generic' {
  const id = (session.callId || '').toLowerCase();
  if (id === 'kestrel') return 'kestrel';
  if (id === 'chillpath') return 'chillpath';
  if (id === 'northpoint') return 'northpoint';

  const corpus = [
    session.companyName || '',
    session.title || '',
    ...session.transcript.map((t) => t.text),
  ]
    .join(' ')
    .toLowerCase();

  if (corpus.includes('kestrel') || (corpus.includes('motor') && corpus.includes('claim'))) {
    return 'kestrel';
  }
  if (corpus.includes('chillpath') || corpus.includes('refrigerated') || corpus.includes('spoil')) {
    return 'chillpath';
  }
  if (corpus.includes('northpoint') || corpus.includes('clinic') || corpus.includes('chest pain')) {
    return 'northpoint';
  }
  return 'generic';
}

function fullCorpus(session: SessionState, anchor: AudioAnchor, deltaSummary: string[]): string {
  return [
    ...session.transcript.map((t) => `${t.text} ${t.tag || ''}`),
    ...session.specs.map((s) => `${s.title} ${s.detail}`),
    ...session.contradictions.map((c) => `${c.title} ${c.explanation}`),
    anchor.quote,
    ...deltaSummary,
  ]
    .join(' ')
    .toLowerCase();
}

function hasSingaporeMention(text: string): boolean {
  return (
    text.includes('singapore') ||
    text.includes('asia-southeast1') ||
    text.includes('data residency') ||
    text.includes('arch-v2')
  );
}

function cleanOptionalString(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  if (!trimmed) return undefined;
  const lower = trimmed.toLowerCase();
  if (lower === 'true' || lower === 'false' || lower === 'null' || lower === 'undefined') {
    return undefined;
  }
  return trimmed;
}

function cleanRequiredString(val: unknown, fallback: string): string {
  return cleanOptionalString(val) ?? fallback;
}

function hasSingaporeInSession(
  session: SessionState,
  anchor: AudioAnchor,
  deltaSummary: string[],
  prev: ArchBlueprint | null,
): boolean {
  if (prev?.region && /singapore|asia-southeast1/i.test(`${prev.region.id} ${prev.region.label}`)) {
    return true;
  }
  const combined = [
    ...session.specs.map((s) => `${s.title} ${s.detail} ${s.anchor?.quote || ''}`),
    ...session.transcript.map((t) => t.text),
    anchor.quote,
    ...deltaSummary,
  ]
    .join(' ')
    .toLowerCase();
  return hasSingaporeMention(combined);
}

function hasAutoDeclineContradiction(
  session: SessionState,
  anchor: AudioAnchor,
  deltaSummary: string[],
): boolean {
  const contradictionText = session.contradictions
    .map((c) => `${c.title} ${c.explanation}`)
    .join(' ')
    .toLowerCase();
  const corpus = fullCorpus(session, anchor, deltaSummary);
  const mentionsAutoDecline =
    /auto[\s-]?decline|auto[\s-]?reject|ninety percent|90%/.test(contradictionText) ||
    /auto[\s-]?decline|auto[\s-]?reject|ninety percent|90%/.test(corpus);
  const mentionsHumanOnly =
    /human|never reject|only recommend|adjuster decides|human-only|denial/.test(contradictionText) ||
    /human|never reject|only recommend|adjuster decides|human-only/.test(corpus);
  return (
    (session.contradictions.length > 0 && mentionsAutoDecline) ||
    (mentionsAutoDecline && mentionsHumanOnly)
  );
}

function findTranscriptQuote(
  session: SessionState,
  keywords: string[],
  fallbackQuote: string,
  fallbackSpeaker: string,
  fallbackMs: number,
): { quote: string; speaker: string; timestampMs: number } {
  for (let i = session.transcript.length - 1; i >= 0; i--) {
    const seg = session.transcript[i];
    const lower = seg.text.toLowerCase();
    if (keywords.some((kw) => lower.includes(kw))) {
      return {
        quote: seg.text,
        speaker: seg.speakerName,
        timestampMs: seg.startMs,
      };
    }
  }
  return { quote: fallbackQuote, speaker: fallbackSpeaker, timestampMs: fallbackMs };
}

function extractPreviousBlueprint(latestArtifact?: ArtifactVersion): ArchBlueprint | null {
  if (!latestArtifact?.html) return null;
  const match = latestArtifact.html.match(
    /<script id="arch-blueprint" type="application\/json">([\s\S]*?)<\/script>/,
  );
  if (!match?.[1]) return null;
  try {
    const unescaped = match[1].replace(/\\u003c/gi, '<');
    return JSON.parse(unescaped) as ArchBlueprint;
  } catch {
    return null;
  }
}

function stripNewFlags(bp: ArchBlueprint): ArchBlueprint {
  return {
    ...bp,
    region: bp.region ? { ...bp.region, isNew: false } : undefined,
    gcpNodes: bp.gcpNodes.map((n) => ({ ...n, isNew: false })),
    gcpEdges: bp.gcpEdges.map((e) => ({ ...e, isNew: false })),
    orchestrator: { ...bp.orchestrator, isNew: false },
    specialists: bp.specialists.map((s) => ({ ...s, isNew: false })),
    guardrail: { ...bp.guardrail, isNew: false },
  };
}

function buildKestrelFallback(
  session: SessionState,
  prev: ArchBlueprint | null,
  anchor: AudioAnchor,
  deltaSummary: string[],
): ArchBlueprint {
  const text = fullCorpus(session, anchor, deltaSummary);
  const inSingapore = hasSingaporeMention(text) || Boolean(prev?.region);
  const regionJustAdded = inSingapore && !prev?.region;
  const hasFraud =
    text.includes('fraud') ||
    text.includes('blacklist') ||
    text.includes('workflow') ||
    Boolean(prev?.specialists.some((s) => s.id === 'agent-fraud'));
  const fraudJustAdded = hasFraud && !prev?.specialists.some((s) => s.id === 'agent-fraud');
  const hasContradiction =
    session.contradictions.length > 0 ||
    text.includes('auto-decline') ||
    text.includes('ninety percent') ||
    text.includes('90%');

  const qIntake = findTranscriptQuote(
    session,
    ['reads every email', 'policy number', 'one inbox'],
    'An agent that reads every email, pulls out the policy number, the amount and the documents, and drops it into one inbox with a one-line summary.',
    'Daniel Ong',
    27_000,
  );
  const qDamage = findTranscriptQuote(
    session,
    ['damage estimate', 'workshop quote', 'photos'],
    "The photos, with the AI's damage estimate right next to the workshop quote. If the quote is way above the estimate, highlight it.",
    'Daniel Ong',
    43_000,
  );
  const qGuardrail = findTranscriptQuote(
    session,
    ['never reject', 'human decides', 'only recommend'],
    'Only recommend. The AI must never reject a claim on its own. A human decides every denial.',
    'Daniel Ong',
    57_000,
  );
  const qFraud = findTranscriptQuote(
    session,
    ['fraud agent', 'blacklist', 'claimant'],
    "We want a fraud agent too. It checks the claimant's history and the workshop against our blacklist. Our fraud team has the rules, I'll ask them to send them over.",
    'Daniel Ong',
    68_000,
  );
  const qRegion = findTranscriptQuote(
    session,
    ['singapore', 'google cloud'],
    "We're on Google Cloud. Data has to stay in Singapore.",
    'Daniel Ong',
    102_000,
  );
  const qSla = findTranscriptQuote(
    session,
    ['overloaded', 'five-day sla', 'working days'],
    "My team leads also want to see who's overloaded. Claims per adjuster, and anything close to breaching the five-day SLA.",
    'Daniel Ong',
    83_000,
  );

  const gcpNodes: ArchGcpNode[] = [
    {
      id: 'gcp-mailbox',
      label: 'Claims Mailbox',
      sublabel: '~400 motor claims / wk',
      kind: 'source',
      col: 0,
      row: 1,
      description:
        'Shared motor claims inbox receiving accident photos, police reports, and workshop repair quotes.',
      ...qIntake,
    },
    {
      id: 'gcp-pubsub',
      label: 'Pub/Sub',
      sublabel: 'Event ingest topic',
      kind: 'pubsub',
      col: 1,
      row: 1,
      description:
        'Streams every incoming claim email and attachment into the agent orchestration pipeline without dropping spikes.',
      ...qIntake,
    },
    {
      id: 'gcp-cloudrun',
      label: 'Cloud Run (ADK)',
      sublabel: 'Triage & specialist agents',
      kind: 'cloud-run',
      col: 2,
      row: 1,
      description:
        'Hosts the ADK Triage Orchestrator coordinating Intake, Damage, and Fraud specialist agents with human-in-the-loop state.',
      ...qIntake,
    },
    {
      id: 'gcp-vertex',
      label: 'Vertex AI Gemini',
      sublabel: 'Flash + Pro multimodal',
      kind: 'vertex',
      col: 2,
      row: 2,
      inRegionBadge: inSingapore,
      description:
        'Runs Gemini Flash for fast email extraction & fraud checks and Gemini Pro multimodal for damage photo vs. workshop quote analysis.',
      ...qDamage,
    },
    {
      id: 'gcp-gcs',
      label: 'Cloud Storage',
      sublabel: 'Photos & workshop PDFs',
      kind: 'storage',
      col: 3,
      row: 0,
      inRegionBadge: inSingapore,
      isNew: regionJustAdded,
      description:
        'Stores claim photos, police reports, and workshop quotes in a single-region Singapore bucket for multimodal inspection.',
      ...(inSingapore ? qRegion : qDamage),
    },
    {
      id: 'gcp-bigquery',
      label: 'BigQuery',
      sublabel: 'Claim history & blacklist',
      kind: 'bigquery',
      col: 3,
      row: 1,
      inRegionBadge: inSingapore,
      isNew: fraudJustAdded || regionJustAdded,
      description:
        'Provides historical claims and workshop blacklist tables queried by the Fraud Agent to score claim risk.',
      ...qFraud,
    },
    {
      id: 'gcp-firestore',
      label: 'Firestore',
      sublabel: 'Claims queue & agent runs',
      kind: 'firestore',
      col: 3,
      row: 2,
      inRegionBadge: inSingapore,
      isNew: regionJustAdded,
      description:
        'Persists triaged claims, agent trace runs, and 5-working-day SLA timers with real-time listeners for adjusters.',
      ...qSla,
    },
    {
      id: 'gcp-webapp',
      label: 'Adjuster Web App',
      sublabel: 'Cloud Run UI · HITL',
      kind: 'webapp',
      col: 1,
      row: 2,
      description:
        'Live claims inbox, photo-vs-quote review screen, and team workload board where adjusters approve or deny every claim.',
      ...qGuardrail,
    },
  ];

  const gcpEdges: ArchGcpEdge[] = [
    { from: 'gcp-mailbox', to: 'gcp-pubsub', label: 'new email' },
    { from: 'gcp-pubsub', to: 'gcp-cloudrun', label: 'claim event' },
    { from: 'gcp-cloudrun', to: 'gcp-vertex', label: 'Flash / Pro' },
    { from: 'gcp-cloudrun', to: 'gcp-gcs', label: 'photos & PDFs' },
    { from: 'gcp-cloudrun', to: 'gcp-bigquery', label: 'history check', isNew: fraudJustAdded },
    { from: 'gcp-cloudrun', to: 'gcp-firestore', label: 'claims & runs' },
    { from: 'gcp-firestore', to: 'gcp-webapp', label: 'live queue' },
    { from: 'gcp-webapp', to: 'gcp-cloudrun', label: 'approve / deny' },
  ];

  const specialists: ArchAgentNode[] = [
    {
      id: 'agent-intake',
      name: 'Intake Agent',
      role: 'Extracts policy #, amount, documents & 1-line summary',
      model: 'Gemini Flash',
      modelTier: 'flash',
      tools: ['read_mailbox', 'extract_fields', 'write_claim'],
      handoverIn: 'raw claim email',
      handoverOut: 'structured claim',
      ...qIntake,
    },
    {
      id: 'agent-damage',
      name: 'Damage Agent',
      role: 'Estimates repair cost from photos vs. workshop quote',
      model: 'Gemini Pro (multimodal)',
      modelTier: 'pro',
      tools: ['load_photos', 'estimate_damage', 'compare_quote'],
      handoverIn: 'photos + quote PDF',
      handoverOut: 'estimate & gap %',
      ...qDamage,
    },
  ];

  if (hasFraud) {
    specialists.push({
      id: 'agent-fraud',
      name: 'Fraud Agent',
      role: 'Scores claimant history & workshop blacklist risk',
      model: 'Gemini Flash',
      modelTier: 'flash',
      tools: ['query_history', 'check_blacklist'],
      note: 'Placeholder rules until fraud team sends policy',
      isNew: fraudJustAdded,
      handoverIn: 'claimant & workshop',
      handoverOut: 'risk score',
      ...qFraud,
    });
  }

  const defaultView: 'gcp' | 'workflow' | 'both' =
    regionJustAdded
      ? 'gcp'
      : fraudJustAdded || anchor.quote.toLowerCase().includes('fraud')
        ? 'workflow'
        : prev?.defaultView || 'gcp';

  const patchNote = regionJustAdded
    ? 'Patched GCP diagram with asia-southeast1 (Singapore) region boundary & in-region storage'
    : fraudJustAdded
      ? 'Added Fraud Agent & BigQuery history lookup to workflow and architecture'
      : hasContradiction
        ? 'Guardrail enforced: Human Adjuster Decides — Auto-decline >90% fraud held back (contradiction flagged)'
        : 'Mapped Kestrel Claims Copilot GCP stack and multi-agent workflow';

  return {
    title: 'Kestrel General Insurance · Architecture & Agent Workflow',
    subtitle: 'Claims Copilot on Google Cloud (ADK + Vertex AI Gemini)',
    companyName: 'Kestrel General Insurance',
    defaultView,
    region: inSingapore
      ? {
          id: 'asia-southeast1',
          label: 'asia-southeast1 (Singapore)',
          note: 'In-region data residency enforced across compute, Gemini, and storage',
          isNew: regionJustAdded,
        }
      : undefined,
    gcpNodes,
    gcpEdges,
    orchestrator: {
      id: 'agent-orchestrator',
      name: 'Triage Orchestrator',
      role: 'Merges agent outputs, sets priority & 5-working-day SLA',
      model: 'Gemini Flash',
      modelTier: 'flash',
      tools: ['assign_adjuster', 'sla_clock'],
      ...qSla,
    },
    specialists,
    guardrail: {
      id: 'node-guardrail',
      name: 'Decision Guardrail',
      engine: 'ADK Policy Gate',
      rule: hasContradiction
        ? 'Human Adjuster Decides (Auto-Decline Held Back) — AI recommends only; autonomous denial is blocked.'
        : 'AI recommends only — autonomous claim denial is blocked.',
      heldBack: hasContradiction
        ? 'HELD BACK (Contradiction Flagged): Auto-decline >90% fraud (conflicts with human-only denial rule)'
        : undefined,
      isNew: hasContradiction,
      ...qGuardrail,
    },
    humanApprover: {
      id: 'node-human',
      name: 'Human Adjuster',
      role: 'Reviews evidence & decides every claim',
      actions: ['Approve', 'Request Info', 'Deny'],
      ...qGuardrail,
    },
    selectedNodeId: regionJustAdded
      ? 'gcp-gcs'
      : fraudJustAdded
        ? 'agent-fraud'
        : hasContradiction
          ? 'node-guardrail'
          : 'gcp-cloudrun',
    summary: inSingapore
      ? 'Singapore-resident (asia-southeast1) GCP architecture and multi-agent Claims Copilot workflow with human-only denial guardrail.'
      : 'GCP architecture and multi-agent Claims Copilot workflow for Kestrel motor claims.',
    patchNote,
  };
}

function buildChillpathFallback(
  session: SessionState,
  prev: ArchBlueprint | null,
  anchor: AudioAnchor,
  deltaSummary: string[],
): ArchBlueprint {
  const text = fullCorpus(session, anchor, deltaSummary);
  const hasBigQueryAudit =
    text.includes('bigquery') ||
    text.includes('audit') ||
    hasSingaporeMention(text) ||
    Boolean(prev?.gcpNodes.some((n) => n.id === 'gcp-bigquery'));
  const bqJustAdded = hasBigQueryAudit && !prev?.gcpNodes.some((n) => n.id === 'gcp-bigquery');
  const inSingapore = hasBigQueryAudit || Boolean(prev?.region);
  const regionJustAdded = inSingapore && !prev?.region;
  const hasContradiction =
    session.contradictions.length > 0 ||
    text.includes('whatsapp') ||
    text.includes('straight away');

  const qMap = findTranscriptQuote(
    session,
    ['forty refrigerated', 'eight degrees', 'map'],
    'One screen with every van on a map, and anything above eight degrees goes red right away.',
    'Priya Nair',
    27_000,
  );
  const qException = findTranscriptQuote(
    session,
    ['spoil', 'depot', 'swap'],
    "An agent that looks at the temperature trend, the cargo and the next stops, and tells dispatch: this van will spoil in forty minutes, here's the closest depot to swap the cargo.",
    'Priya Nair',
    38_000,
  );
  const qGuardrail = findTranscriptQuote(
    session,
    ['never message', 'dispatchers', 'burned'],
    'It suggests. And the agent must never message customers by itself. All customer contact goes through my dispatchers.',
    'Priya Nair',
    57_000,
  );
  const qDriver = findTranscriptQuote(
    session,
    ['approve the plan', 'driver', 'phone'],
    'Give dispatch one button to approve the plan, and the driver gets the new route on their phone.',
    'Priya Nair',
    71_000,
  );
  const qAudit = findTranscriptQuote(
    session,
    ['every minute', 'bigquery', 'audit'],
    "The sensors already push readings every minute. We're on Google Cloud, and we keep everything in BigQuery for audits.",
    'Priya Nair',
    92_000,
  );

  const gcpNodes: ArchGcpNode[] = [
    {
      id: 'gcp-sensors',
      label: 'Van Fridge Sensors',
      sublabel: '40 vans · 60s telemetry',
      kind: 'source',
      col: 0,
      row: 1,
      description:
        'IoT temperature sensors on 40 refrigerated vans carrying vaccines and seafood, emitting readings every 60 seconds.',
      ...qMap,
    },
    {
      id: 'gcp-pubsub',
      label: 'Pub/Sub',
      sublabel: 'Telemetry stream (60s)',
      kind: 'pubsub',
      col: 1,
      row: 1,
      description:
        'Ingests per-minute van temperature readings and fans them out to the Exception Agents and audit sink.',
      ...qAudit,
    },
    {
      id: 'gcp-cloudrun',
      label: 'Cloud Run (ADK)',
      sublabel: 'Exception & route agents',
      kind: 'cloud-run',
      col: 2,
      row: 1,
      description:
        'Runs the event-driven Monitor, Risk, Route Planner, and Comms draft agents whenever a fridge trends above 8°C.',
      ...qException,
    },
    {
      id: 'gcp-vertex',
      label: 'Vertex AI Gemini',
      sublabel: 'Flash + Pro reasoning',
      kind: 'vertex',
      col: 2,
      row: 2,
      inRegionBadge: inSingapore,
      description:
        'Powers spoilage-window prediction with Gemini Pro and fast depot swap planning & message drafting with Gemini Flash.',
      ...qException,
    },
    {
      id: 'gcp-firestore',
      label: 'Firestore',
      sublabel: 'Vans, exceptions & plans',
      kind: 'firestore',
      col: 3,
      row: 0,
      inRegionBadge: inSingapore,
      description:
        'Stores live van status, active >8°C exceptions, and pending swap plans with real-time updates to dispatch.',
      ...qMap,
    },
    {
      id: 'gcp-webapp',
      label: 'Dispatcher Console',
      sublabel: 'Cloud Run UI · 1-tap approve',
      kind: 'webapp',
      col: 3,
      row: 1,
      description:
        'Live Singapore fleet map highlighting >8°C vans in red, agent reasoning drawer, and one-tap plan approval.',
      ...qDriver,
    },
    {
      id: 'gcp-driver',
      label: 'Driver Mobile Web',
      sublabel: 'Works on BYOD & company phones',
      kind: 'mobile',
      col: 3,
      row: 2,
      description:
        'Zero-install mobile web view that receives the approved cargo-swap depot route immediately after dispatch approval.',
      ...qDriver,
    },
  ];

  const gcpEdges: ArchGcpEdge[] = [
    { from: 'gcp-sensors', to: 'gcp-pubsub', label: 'reading every 60s' },
    { from: 'gcp-pubsub', to: 'gcp-cloudrun', label: 'temp trend' },
    { from: 'gcp-cloudrun', to: 'gcp-vertex', label: 'Flash / Pro' },
    { from: 'gcp-cloudrun', to: 'gcp-firestore', label: 'vans & plans' },
    { from: 'gcp-firestore', to: 'gcp-webapp', label: 'live alerts' },
    { from: 'gcp-webapp', to: 'gcp-cloudrun', label: 'approve plan' },
    { from: 'gcp-cloudrun', to: 'gcp-driver', label: 'new swap route' },
  ];

  if (hasBigQueryAudit) {
    gcpNodes.push({
      id: 'gcp-bigquery',
      label: 'BigQuery',
      sublabel: 'Audit & sensor history',
      kind: 'bigquery',
      col: 1,
      row: 2,
      inRegionBadge: inSingapore,
      isNew: bqJustAdded,
      description:
        'Stores immutable cold-chain sensor audit logs and historical spoilage curves queried by the Risk Agent.',
      ...qAudit,
    });
    gcpEdges.push(
      { from: 'gcp-pubsub', to: 'gcp-bigquery', label: 'audit sink', isNew: bqJustAdded },
      { from: 'gcp-cloudrun', to: 'gcp-bigquery', label: 'read history', isNew: bqJustAdded },
    );
  }

  const defaultView: 'gcp' | 'workflow' | 'both' =
    bqJustAdded || regionJustAdded
      ? 'gcp'
      : anchor.quote.toLowerCase().includes('spoil') || anchor.quote.toLowerCase().includes('depot')
        ? 'workflow'
        : prev?.defaultView || 'gcp';

  const patchNote =
    bqJustAdded || regionJustAdded
      ? 'Patched GCP diagram with BigQuery audit sink and asia-southeast1 (Singapore) region boundary'
      : hasContradiction
        ? 'Updated guardrail node: auto-WhatsApp held back — agent drafts only, dispatcher sends'
        : 'Mapped Chillpath Exception Agent GCP architecture and event-driven workflow';

  return {
    title: 'Chillpath Cold Chain · Architecture & Agent Workflow',
    subtitle: 'Exception Agent on Google Cloud (Pub/Sub + ADK + Vertex AI)',
    companyName: 'Chillpath Cold Chain',
    defaultView,
    region: inSingapore
      ? {
          id: 'asia-southeast1',
          label: 'asia-southeast1 (Singapore)',
          note: 'Cold-chain telemetry, BigQuery audit logs, and exception agents in Singapore',
          isNew: regionJustAdded,
        }
      : undefined,
    gcpNodes,
    gcpEdges,
    orchestrator: {
      id: 'agent-monitor',
      name: 'Monitor Agent',
      role: 'Watches 60s stream & opens exception when trend > 8°C',
      model: 'Rules + Gemini Flash',
      modelTier: 'flash',
      tools: ['read_stream', 'open_exception'],
      ...qMap,
    },
    specialists: [
      {
        id: 'agent-risk',
        name: 'Risk Agent',
        role: 'Estimates minutes to spoilage from cargo & temp curve',
        model: 'Gemini Pro',
        modelTier: 'pro',
        tools: ['get_manifest', 'query_bigquery'],
        handoverIn: 'van temp trend',
        handoverOut: 'spoilage ETA',
        ...qException,
      },
      {
        id: 'agent-planner',
        name: 'Route Planner Agent',
        role: 'Finds nearest depot with cold capacity & builds swap plan',
        model: 'Gemini Flash',
        modelTier: 'flash',
        tools: ['find_depots', 'plan_route'],
        handoverIn: 'van GPS + ETA',
        handoverOut: 'depot swap plan',
        ...qException,
      },
      {
        id: 'agent-comms',
        name: 'Comms Agent',
        role: 'Drafts customer delay notice — never sends autonomously',
        model: 'Gemini Flash',
        modelTier: 'flash',
        tools: ['draft_message'],
        note: 'Draft-only mode enforced',
        handoverIn: 'swap ETA',
        handoverOut: 'draft notice',
        ...qGuardrail,
      },
    ],
    guardrail: {
      id: 'node-guardrail',
      name: 'Customer Comms Gate',
      engine: 'ADK Policy Guardrail',
      rule: 'Blocks outbound customer messages; all comms route through dispatch.',
      heldBack: hasContradiction
        ? 'Held back: Auto-WhatsApp late customers (conflicts with dispatcher-only rule)'
        : undefined,
      isNew: hasContradiction,
      ...qGuardrail,
    },
    humanApprover: {
      id: 'node-human',
      name: 'Human Dispatcher',
      role: 'Approves swap plan & sends customer updates',
      actions: ['Approve Plan', 'Dispatch Driver', 'Send Draft'],
      ...qDriver,
    },
    selectedNodeId: bqJustAdded
      ? 'gcp-bigquery'
      : hasContradiction
        ? 'node-guardrail'
        : 'gcp-cloudrun',
    summary: hasBigQueryAudit
      ? 'Singapore-resident (asia-southeast1) event-driven cold-chain architecture with BigQuery audit sink and human-approved exception agents.'
      : 'Event-driven cold-chain exception architecture and multi-agent workflow for Chillpath.',
    patchNote,
  };
}

function buildNorthpointFallback(
  session: SessionState,
  prev: ArchBlueprint | null,
  anchor: AudioAnchor,
  deltaSummary: string[],
): ArchBlueprint {
  const text = fullCorpus(session, anchor, deltaSummary);
  const inSingapore = hasSingaporeMention(text) || text.includes('separate for now') || Boolean(prev?.region);
  const regionJustAdded = inSingapore && !prev?.region;
  const hasLegacyExternal =
    inSingapore ||
    text.includes('clinic system') ||
    text.includes('marcus') ||
    Boolean(prev?.gcpNodes.some((n) => n.id === 'gcp-legacy'));
  const legacyJustAdded = hasLegacyExternal && !prev?.gcpNodes.some((n) => n.id === 'gcp-legacy');
  const hasContradiction =
    session.contradictions.length > 0 ||
    text.includes('pharmacy') ||
    text.includes('which medicine');

  const qQr = findTranscriptQuote(
    session,
    ['qr code', 'queue number', 'no login'],
    'Patients scan a QR code in the waiting room and chat with an assistant. It asks the questions and gives them a queue number. No app, no login.',
    'Dr Farah Rahman',
    25_000,
  );
  const qDoctor = findTranscriptQuote(
    session,
    ['short summary', 'chest pain', 'urgent'],
    'A short summary before the patient walks in. Symptoms, how long, allergies, current medication. And anything urgent, like chest pain, goes straight to the top.',
    'Dr Farah Rahman',
    40_000,
  );
  const qGuardrail = findTranscriptQuote(
    session,
    ['never give medical advice', 'diagnosis'],
    "It must never give medical advice. It collects information, that's all. Diagnosis is the doctor's job.",
    'Dr Farah Rahman',
    57_000,
  );
  const qLegacy = findTranscriptQuote(
    session,
    ['clinic system is old', 'separate for now', 'singapore'],
    'Our clinic system is old. Our IT guy, Marcus, knows it. Keep it separate for now. And patient data has to stay in Singapore.',
    'Dr Farah Rahman',
    85_000,
  );

  const gcpNodes: ArchGcpNode[] = [
    {
      id: 'gcp-qr',
      label: 'Patient Phone (QR)',
      sublabel: 'No app · No login',
      kind: 'mobile',
      col: 0,
      row: 1,
      description:
        'Waiting-room QR code opens a mobile-friendly multilingual chat (EN, 中文, BM, தமிழ்) with large-text support.',
      ...qQr,
    },
    {
      id: 'gcp-chat-ui',
      label: 'Patient Chat UI',
      sublabel: 'Cloud Run · 4 languages',
      kind: 'webapp',
      col: 1,
      row: 1,
      description:
        'Lightweight web frontend serving multilingual intake chat and live queue number cards.',
      ...qQr,
    },
    {
      id: 'gcp-cloudrun',
      label: 'Cloud Run (ADK)',
      sublabel: 'Intake, Summary & Triage',
      kind: 'cloud-run',
      col: 2,
      row: 1,
      description:
        'Orchestrates patient intake questions, 5-line doctor summaries, and urgent red-flag symptom triage.',
      ...qDoctor,
    },
    {
      id: 'gcp-armor',
      label: 'Model Armor',
      sublabel: 'Medical advice guardrail',
      kind: 'guardrail',
      col: 2,
      row: 2,
      inRegionBadge: inSingapore,
      description:
        'Screens every prompt and response to block diagnosis or medication recommendations before reaching the patient.',
      ...qGuardrail,
    },
    {
      id: 'gcp-vertex',
      label: 'Vertex AI Gemini',
      sublabel: 'Flash + Pro triage',
      kind: 'vertex',
      col: 3,
      row: 2,
      inRegionBadge: inSingapore,
      description:
        'Runs Gemini Flash for multilingual intake & summaries and Gemini Pro for urgent red-flag symptom detection.',
      ...qDoctor,
    },
    {
      id: 'gcp-firestore',
      label: 'Firestore',
      sublabel: 'Queue & doctor summaries',
      kind: 'firestore',
      col: 3,
      row: 0,
      inRegionBadge: inSingapore,
      isNew: regionJustAdded,
      description:
        'Stores active clinic queue numbers, 5-line symptom summaries, and urgent priority flags in Singapore.',
      ...(inSingapore ? qLegacy : qDoctor),
    },
    {
      id: 'gcp-doctor',
      label: 'Doctor & Desk Board',
      sublabel: 'Cloud Run · Urgent top-pin',
      kind: 'webapp',
      col: 3,
      row: 1,
      description:
        'Live clinic board pinning red-flag cases (e.g. chest pain) at the top with a 5-line pre-consult note.',
      ...qDoctor,
    },
  ];

  const gcpEdges: ArchGcpEdge[] = [
    { from: 'gcp-qr', to: 'gcp-chat-ui', label: 'QR scan' },
    { from: 'gcp-chat-ui', to: 'gcp-cloudrun', label: 'chat turns' },
    { from: 'gcp-cloudrun', to: 'gcp-armor', label: 'screen I/O' },
    { from: 'gcp-armor', to: 'gcp-vertex', label: 'safe prompt' },
    { from: 'gcp-cloudrun', to: 'gcp-firestore', label: 'queue & notes' },
    { from: 'gcp-firestore', to: 'gcp-doctor', label: 'live board' },
  ];

  if (hasLegacyExternal) {
    gcpNodes.push({
      id: 'gcp-legacy',
      label: 'Existing Clinic System',
      sublabel: 'Standalone · Phase 2',
      kind: 'legacy',
      col: 2,
      row: 2,
      external: true,
      isNew: legacyJustAdded,
      description:
        'Legacy on-prem clinic EHR managed by Marcus. Intentionally kept disconnected in Phase 1 per client guidance.',
      ...qLegacy,
    });
    gcpEdges.push({
      from: 'gcp-legacy',
      to: 'gcp-cloudrun',
      label: 'Phase 2 · not connected',
      dashed: true,
      isNew: legacyJustAdded,
    });
  }

  const defaultView: 'gcp' | 'workflow' | 'both' =
    regionJustAdded || legacyJustAdded
      ? 'gcp'
      : hasContradiction || anchor.quote.toLowerCase().includes('urgent')
        ? 'workflow'
        : prev?.defaultView || 'gcp';

  const patchNote =
    regionJustAdded || legacyJustAdded
      ? 'Patched GCP diagram with asia-southeast1 (Singapore) residency & disconnected legacy clinic system'
      : hasContradiction
        ? 'Model Armor guardrail lit up: pharmacy medicine advice held back'
        : 'Mapped Northpoint Clinic Intake GCP stack and Model Armor workflow';

  return {
    title: 'Northpoint Family Clinics · Architecture & Agent Workflow',
    subtitle: 'Patient Intake Agent on Google Cloud (ADK + Model Armor + Vertex AI)',
    companyName: 'Northpoint Family Clinics',
    defaultView,
    region: inSingapore
      ? {
          id: 'asia-southeast1',
          label: 'asia-southeast1 (Singapore)',
          note: 'Patient intake data residency enforced in Singapore; legacy EHR kept outside',
          isNew: regionJustAdded,
        }
      : undefined,
    gcpNodes,
    gcpEdges,
    orchestrator: {
      id: 'agent-intake',
      name: 'Intake Agent',
      role: 'Chats in EN / 中文 / BM / தமிழ் & issues queue number',
      model: 'Gemini Flash',
      modelTier: 'flash',
      tools: ['ask_question', 'issue_queue_no'],
      ...qQr,
    },
    specialists: [
      {
        id: 'agent-summary',
        name: 'Summary Agent',
        role: 'Writes 5-line doctor note: symptoms, duration, allergies, meds',
        model: 'Gemini Flash',
        modelTier: 'flash',
        tools: ['write_summary'],
        handoverIn: 'intake transcript',
        handoverOut: '5-line note',
        ...qDoctor,
      },
      {
        id: 'agent-triage',
        name: 'Triage Agent',
        role: 'Pins red-flag symptoms (e.g. chest pain) to top of queue',
        model: 'Gemini Pro',
        modelTier: 'pro',
        tools: ['set_priority'],
        handoverIn: 'symptoms + flags',
        handoverOut: 'priority rank',
        ...qDoctor,
      },
    ],
    guardrail: {
      id: 'node-guardrail',
      name: 'Model Armor Guardrail',
      engine: 'Model Armor + System Rules',
      rule: 'Blocks diagnosis or medicine advice; redirects clinical questions to doctor.',
      heldBack: hasContradiction
        ? 'Held back: Suggest pharmacy medicine for colds (violates no-medical-advice rule)'
        : undefined,
      isNew: hasContradiction,
      ...qGuardrail,
    },
    humanApprover: {
      id: 'node-human',
      name: 'Doctor & Front Desk',
      role: 'Reviews summary, diagnoses & calls next patient',
      actions: ['Call Next', 'Review Urgent', 'Diagnose'],
      ...qGuardrail,
    },
    selectedNodeId: legacyJustAdded
      ? 'gcp-legacy'
      : hasContradiction
        ? 'node-guardrail'
        : 'gcp-armor',
    summary: inSingapore
      ? 'Singapore-resident (asia-southeast1) clinic intake architecture with Model Armor medical-advice guardrail and standalone Phase 1 boundary.'
      : 'GCP architecture and guarded patient intake agent workflow for Northpoint Family Clinics.',
    patchNote,
  };
}

function buildGenericFallback(
  session: SessionState,
  prev: ArchBlueprint | null,
  anchor: AudioAnchor,
  deltaSummary: string[],
): ArchBlueprint {
  const text = fullCorpus(session, anchor, deltaSummary);
  const inSingapore = hasSingaporeMention(text) || Boolean(prev?.region);
  const regionJustAdded = inSingapore && !prev?.region;
  const company = session.companyName || session.title || 'Client Operations';
  const hasContradiction = session.contradictions.length > 0;
  const latestContradiction = session.contradictions[session.contradictions.length - 1];

  const primaryQuote = {
    quote: anchor.quote || session.specs[0]?.anchor.quote || 'Build an agentic workflow on Google Cloud with human oversight.',
    speaker: anchor.speakerName || session.specs[0]?.anchor.speakerName || 'Client',
    timestampMs: anchor.startMs || 0,
  };

  const constraintSpec = session.specs.find((s) => s.category === 'constraint');
  const constraintQuote = constraintSpec
    ? {
        quote: constraintSpec.anchor.quote,
        speaker: constraintSpec.anchor.speakerName,
        timestampMs: constraintSpec.anchor.startMs,
      }
    : primaryQuote;

  const gcpNodes: ArchGcpNode[] = [
    {
      id: 'gcp-source',
      label: 'Client Input Stream',
      sublabel: 'Events, forms & files',
      kind: 'source',
      col: 0,
      row: 1,
      description: `Captures incoming operational requests and context for ${company}.`,
      ...primaryQuote,
    },
    {
      id: 'gcp-pubsub',
      label: 'Pub/Sub',
      sublabel: 'Async event bus',
      kind: 'pubsub',
      col: 1,
      row: 1,
      description: 'Decouples incoming events from agent execution for reliable processing.',
      ...primaryQuote,
    },
    {
      id: 'gcp-cloudrun',
      label: 'Cloud Run (ADK)',
      sublabel: 'Agent Orchestrator',
      kind: 'cloud-run',
      col: 2,
      row: 1,
      description: 'Runs the ADK Orchestrator and specialist agents with structured tool calling.',
      ...primaryQuote,
    },
    {
      id: 'gcp-vertex',
      label: 'Vertex AI Gemini',
      sublabel: 'Flash + Pro models',
      kind: 'vertex',
      col: 2,
      row: 2,
      inRegionBadge: inSingapore,
      description: 'Provides fast extraction with Gemini Flash and deep reasoning with Gemini Pro.',
      ...primaryQuote,
    },
    {
      id: 'gcp-gcs',
      label: 'Cloud Storage',
      sublabel: 'Attachments & artifacts',
      kind: 'storage',
      col: 3,
      row: 0,
      inRegionBadge: inSingapore,
      isNew: regionJustAdded,
      description: 'Stores unstructured documents, images, and attachments referenced by agents.',
      ...primaryQuote,
    },
    {
      id: 'gcp-bigquery',
      label: 'BigQuery',
      sublabel: 'History & audit logs',
      kind: 'bigquery',
      col: 3,
      row: 1,
      inRegionBadge: inSingapore,
      isNew: regionJustAdded,
      description: 'Maintains historical records and audit trails for grounded agent reasoning.',
      ...primaryQuote,
    },
    {
      id: 'gcp-firestore',
      label: 'Firestore',
      sublabel: 'Live queue & runs',
      kind: 'firestore',
      col: 3,
      row: 2,
      inRegionBadge: inSingapore,
      isNew: regionJustAdded,
      description: 'Stores operational state, recommendations, and agent trace runs for live UI sync.',
      ...primaryQuote,
    },
    {
      id: 'gcp-webapp',
      label: 'Ops Web App',
      sublabel: 'Cloud Run · Human review',
      kind: 'webapp',
      col: 1,
      row: 2,
      description: 'Interactive operations console where human reviewers inspect traces and approve actions.',
      ...constraintQuote,
    },
  ];

  const gcpEdges: ArchGcpEdge[] = [
    { from: 'gcp-source', to: 'gcp-pubsub', label: 'incoming event' },
    { from: 'gcp-pubsub', to: 'gcp-cloudrun', label: 'trigger run' },
    { from: 'gcp-cloudrun', to: 'gcp-vertex', label: 'Flash / Pro' },
    { from: 'gcp-cloudrun', to: 'gcp-gcs', label: 'files' },
    { from: 'gcp-cloudrun', to: 'gcp-bigquery', label: 'query & audit' },
    { from: 'gcp-cloudrun', to: 'gcp-firestore', label: 'state & trace' },
    { from: 'gcp-firestore', to: 'gcp-webapp', label: 'live updates' },
    { from: 'gcp-webapp', to: 'gcp-cloudrun', label: 'approve / edit' },
  ];

  return {
    title: `${company} · Architecture & Agent Workflow`,
    subtitle: 'Agentic System on Google Cloud (ADK + Vertex AI Gemini)',
    companyName: company,
    defaultView: regionJustAdded ? 'gcp' : prev?.defaultView || 'gcp',
    region: inSingapore
      ? {
          id: 'asia-southeast1',
          label: 'asia-southeast1 (Singapore)',
          note: 'In-region data residency enforced across compute and storage',
          isNew: regionJustAdded,
        }
      : undefined,
    gcpNodes,
    gcpEdges,
    orchestrator: {
      id: 'agent-orchestrator',
      name: 'Ops Orchestrator',
      role: 'Routes incoming requests and merges specialist findings',
      model: 'Gemini Flash',
      modelTier: 'flash',
      tools: ['route_task', 'write_state'],
      ...primaryQuote,
    },
    specialists: [
      {
        id: 'agent-intake',
        name: 'Intake Agent',
        role: 'Extracts structured fields and summarizes incoming payload',
        model: 'Gemini Flash',
        modelTier: 'flash',
        tools: ['parse_input', 'extract_fields'],
        handoverIn: 'raw event',
        handoverOut: 'structured record',
        ...primaryQuote,
      },
      {
        id: 'agent-analyst',
        name: 'Reasoning Agent',
        role: 'Evaluates risk, compares history, and drafts recommendation',
        model: 'Gemini Pro',
        modelTier: 'pro',
        tools: ['query_bigquery', 'score_risk'],
        handoverIn: 'record + context',
        handoverOut: 'recommendation',
        ...primaryQuote,
      },
    ],
    guardrail: {
      id: 'node-guardrail',
      name: 'Policy Guardrail',
      engine: 'ADK Policy + Model Armor',
      rule: constraintSpec
        ? `${constraintSpec.title}: ${constraintSpec.detail}`
        : 'Enforces client constraints and prevents unapproved autonomous actions.',
      heldBack: hasContradiction
        ? `Held back: ${latestContradiction.title}`
        : undefined,
      isNew: hasContradiction,
      ...constraintQuote,
    },
    humanApprover: {
      id: 'node-human',
      name: 'Human Operator',
      role: 'Reviews AI recommendation and signs off final action',
      actions: ['Approve', 'Edit', 'Reject'],
      ...constraintQuote,
    },
    selectedNodeId: regionJustAdded ? 'gcp-firestore' : 'gcp-cloudrun',
    summary: `GCP architecture and multi-agent workflow tailored for ${company}.`,
    patchNote: regionJustAdded
      ? 'Patched GCP diagram with asia-southeast1 (Singapore) region boundary'
      : `Updated architecture from live call: ${deltaSummary[0] || anchor.quote.slice(0, 72)}`,
  };
}

function buildFallbackBlueprint(
  session: SessionState,
  prev: ArchBlueprint | null,
  anchor: AudioAnchor,
  deltaSummary: string[],
): ArchBlueprint {
  const domain = detectDomain(session);
  const cleanPrev = prev ? stripNewFlags(prev) : null;
  if (domain === 'kestrel') return buildKestrelFallback(session, cleanPrev, anchor, deltaSummary);
  if (domain === 'chillpath') return buildChillpathFallback(session, cleanPrev, anchor, deltaSummary);
  if (domain === 'northpoint') return buildNorthpointFallback(session, cleanPrev, anchor, deltaSummary);
  return buildGenericFallback(session, cleanPrev, anchor, deltaSummary);
}

function validateBlueprint(candidate: unknown): candidate is ArchBlueprint {
  if (!candidate || typeof candidate !== 'object') return false;
  const bp = candidate as Partial<ArchBlueprint>;
  if (!bp.title || !bp.companyName) return false;
  if (!Array.isArray(bp.gcpNodes) || bp.gcpNodes.length < 3) return false;
  if (!Array.isArray(bp.gcpEdges) || bp.gcpEdges.length < 2) return false;
  if (!bp.orchestrator || !Array.isArray(bp.specialists) || bp.specialists.length < 1) return false;
  if (!bp.guardrail || !bp.humanApprover) return false;
  const validNodeIds = new Set(bp.gcpNodes.map((n) => n.id));
  for (const n of bp.gcpNodes) {
    if (!n.id || !n.label || typeof n.col !== 'number' || typeof n.row !== 'number') return false;
    if (n.col < 0 || n.col > 3 || n.row < 0 || n.row > 2) return false;
  }
  for (const e of bp.gcpEdges) {
    if (!validNodeIds.has(e.from) || !validNodeIds.has(e.to)) return false;
  }
  return true;
}

async function generateBlueprintWithGemini(opts: {
  session: SessionState;
  prev: ArchBlueprint | null;
  baseline: ArchBlueprint;
  anchor: AudioAnchor;
  deltaSummary: string[];
  signal?: AbortSignal;
}): Promise<ArchBlueprint | null> {
  if (!isGeminiConfigured()) return null;

  const model = getModels().build;

  const transcriptLines = opts.session.transcript
    .slice(-18)
    .map((t) => `[${formatMs(t.startMs)}] ${t.speakerName} (${t.speaker}): ${t.text}`)
    .join('\n');

  const specsLines = opts.session.specs
    .slice(-12)
    .map((s) => `- (${s.category}) ${s.title}: ${s.detail} [quote: "${s.anchor.quote}"]`)
    .join('\n');

  const contradictionsLines = opts.session.contradictions
    .map((c) => `- CONFLICT: ${c.title} — ${c.explanation}`)
    .join('\n');

  const systemInstruction = `You are a Principal Google Cloud & Agentic AI Solutions Architect.
Return ONLY valid JSON matching the exact ArchBlueprint schema of the baseline JSON provided.
Rules:
1. PATCH-IN-PLACE: If a previous blueprint is provided, preserve existing node ids and col/row positions so the diagram updates cleanly without redrawing from scratch. Only add/update what the new conversation delta requires (e.g., adding the "asia-southeast1 (Singapore)" region boundary, adding a BigQuery sink, adding a specialist agent, or setting guardrail.heldBack on a contradiction).
2. NEVER include "v1", "v2", or "v3" labels anywhere in titles, labels, notes, or summaries.
3. Ground EVERY node's "quote", "speaker", and "timestampMs" in the actual client transcript.
4. Keep col in [0,1,2,3] and row in [0,1,2], and ensure no two non-external gcpNodes share the exact same (col, row) pair.
5. Keep labels concise (max 24 chars), sublabels concise (max 28 chars), and tool names in snake_case.
6. NEVER IMPLEMENT CONTRADICTED FEATURES: When Contradictions are present (such as auto-decline >90% conflicting with human-only denials), NEVER switch the workflow to auto-decline and NEVER write patchNote like "Added >90% auto-decline threshold". Keep the Decision Guardrail node enforcing "Human Adjuster Decides (Auto-Decline Held Back)" and set guardrail.heldBack to a descriptive STRING (NEVER a boolean true/false!), e.g. "HELD BACK (Contradiction Flagged): Auto-decline >90% fraud".
7. SINGAPORE REGION RESIDENCY: Whenever "Singapore" or "asia-southeast1" appears anywhere in the transcript or extracted specs, you MUST set region to { "id": "asia-southeast1", "label": "asia-southeast1 (Singapore)", "note": "In-region data residency enforced across compute, Gemini, and storage" } and NEVER leave region undefined or "REGION UNSPECIFIED".`;

  const prompt = `Company: ${opts.session.companyName || opts.session.title}
Latest anchor [${formatMs(opts.anchor.startMs)}] ${opts.anchor.speakerName}: "${opts.anchor.quote}"
Delta summary: ${opts.deltaSummary.join('; ') || 'Update architecture'}

Recent transcript:
${transcriptLines || '(none)'}

Extracted specs:
${specsLines || '(none)'}

Contradictions:
${contradictionsLines || '(none)'}

${opts.prev ? `Previous blueprint (PATCH THIS IN PLACE):\n${JSON.stringify(stripNewFlags(opts.prev))}` : `Baseline schema & reference:\n${JSON.stringify(opts.baseline)}`}

Return the updated ArchBlueprint JSON object only.`;

  try {
    const raw = await generateTextWithTimeout({
      model,
      thinkingLevel: 'low',
      systemInstruction,
      prompt,
      jsonMode: true,
      temperature: 0.2,
      signal: opts.signal,
      timeoutMs: 28_000,
    });
    if (!raw) return null;
    const cleaned = raw
      .trim()
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```$/i, '')
      .trim();
    const parsed = JSON.parse(cleaned);
    if (!validateBlueprint(parsed)) return null;

    // Ensure no accidental (col, row) collisions among in-region nodes
    const usedSlots = new Set<string>();
    for (const n of parsed.gcpNodes) {
      if (n.external) continue;
      const key = `${n.col}:${n.row}`;
      if (usedSlots.has(key)) return null;
      usedSlots.add(key);
    }
    return parsed;
  } catch (err) {
    if ((err as Error)?.message !== 'aborted') {
      console.warn(`[ArchBuilder] Gemini generation fell back (${model}):`, (err as Error)?.message);
    }
    return null;
  }
}

function getKindMeta(kind: GcpNodeKind): { badge: string; accent: string; softBg: string; iconSvg: string } {
  switch (kind) {
    case 'source':
      return {
        badge: 'SOURCE',
        accent: '#52525B',
        softBg: '#F4F4F5',
        iconSvg:
          '<path d="M4 6h16v12H4z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M4 7l8 6 8-6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
      };
    case 'pubsub':
      return {
        badge: 'PUB/SUB',
        accent: '#0284C7',
        softBg: '#F0F9FF',
        iconSvg:
          '<circle cx="12" cy="12" r="2.5" fill="currentColor"/><circle cx="5" cy="7" r="2" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="19" cy="7" r="2" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="19" r="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M6.8 8.2L10 10.5M17.2 8.2L14 10.5M12 14.5V17" stroke="currentColor" stroke-width="1.6"/>',
      };
    case 'cloud-run':
      return {
        badge: 'CLOUD RUN',
        accent: '#09090B',
        softBg: '#ECFCCB',
        iconSvg:
          '<path d="M7 5l11 7-11 7V5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M4 8l3 4-3 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
      };
    case 'vertex':
      return {
        badge: 'VERTEX AI',
        accent: '#059669',
        softBg: '#ECFDF5',
        iconSvg:
          '<path d="M12 3l2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4L12 3z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
      };
    case 'storage':
      return {
        badge: 'STORAGE',
        accent: '#0D9488',
        softBg: '#F0FDFA',
        iconSvg:
          '<rect x="4" y="5" width="16" height="5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.8"/><rect x="4" y="14" width="16" height="5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="8" cy="7.5" r="1" fill="currentColor"/><circle cx="8" cy="16.5" r="1" fill="currentColor"/>',
      };
    case 'bigquery':
      return {
        badge: 'BIGQUERY',
        accent: '#D97706',
        softBg: '#FFFBEB',
        iconSvg:
          '<circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M16 16l4 4M8.5 13v-2.5M11 13V8.5M13.5 13v-3.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
      };
    case 'firestore':
      return {
        badge: 'FIRESTORE',
        accent: '#059669',
        softBg: '#ECFDF5',
        iconSvg:
          '<path d="M5 7l7-3 7 3-7 3-7-3z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M5 12l7 3 7-3M5 17l7 3 7-3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
      };
    case 'guardrail':
      return {
        badge: 'GUARDRAIL',
        accent: '#059669',
        softBg: '#ECFDF5',
        iconSvg:
          '<path d="M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6l7-3z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M9 12l2 2 4-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
      };
    case 'mobile':
      return {
        badge: 'MOBILE WEB',
        accent: '#3F3F46',
        softBg: '#F4F4F5',
        iconSvg:
          '<rect x="7" y="3" width="10" height="18" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M11 18h2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
      };
    case 'legacy':
      return {
        badge: 'EXTERNAL',
        accent: '#71717A',
        softBg: '#FAFAFA',
        iconSvg:
          '<rect x="4" y="5" width="16" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-dasharray="3 2"/><path d="M8 10h8M8 14h5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
      };
    case 'webapp':
    default:
      return {
        badge: 'WEB APP',
        accent: '#18181B',
        softBg: '#F4F4F5',
        iconSvg:
          '<rect x="3" y="4" width="18" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M3 9h18" stroke="currentColor" stroke-width="1.8"/>',
      };
  }
}

function enforceBlueprintInvariants(
  bp: ArchBlueprint,
  session: SessionState,
  baseline: ArchBlueprint,
  prev: ArchBlueprint | null,
  anchor: AudioAnchor,
  deltaSummary: string[],
): ArchBlueprint {
  // 1. Enforce Singapore region whenever Singapore or asia-southeast1 is mentioned in specs or transcript
  const inSingapore = hasSingaporeInSession(session, anchor, deltaSummary, prev);
  const regionJustAdded = inSingapore && !prev?.region;
  const sanitizedRegion: ArchRegionBoundary | undefined = inSingapore
    ? {
        id: 'asia-southeast1',
        label: 'asia-southeast1 (Singapore)',
        note:
          cleanOptionalString(bp.region?.note)?.replace(/region\s+unspecified/gi, '').trim() ||
          'In-region data residency enforced across compute, Gemini, and storage',
        isNew: regionJustAdded || Boolean(bp.region?.isNew),
      }
    : bp.region && cleanOptionalString(bp.region.label) && !/unspecified/i.test(bp.region.label)
      ? {
          id: cleanRequiredString(bp.region.id, 'gcp-region'),
          label: cleanRequiredString(bp.region.label, 'Google Cloud'),
          note: cleanRequiredString(bp.region.note, 'Google Cloud deployment boundary'),
          isNew: Boolean(bp.region.isNew),
        }
      : undefined;

  // 2. Sanitize nodes & edges so booleans/nulls never leak as literal text
  const inRegionKinds = new Set<GcpNodeKind>(['vertex', 'storage', 'bigquery', 'firestore', 'guardrail']);
  const gcpNodes: ArchGcpNode[] = bp.gcpNodes.map((n) => ({
    ...n,
    label: cleanRequiredString(n.label, 'GCP Service'),
    sublabel: cleanRequiredString(n.sublabel, ''),
    description: cleanRequiredString(n.description, ''),
    quote: cleanRequiredString(n.quote, anchor.quote || ''),
    speaker: cleanRequiredString(n.speaker, anchor.speakerName || 'Client'),
    inRegionBadge: Boolean(n.inRegionBadge) || (inSingapore && !n.external && inRegionKinds.has(n.kind)),
  }));

  const gcpEdges: ArchGcpEdge[] = bp.gcpEdges.map((e) => ({
    ...e,
    label: cleanRequiredString(e.label, 'data flow'),
  }));

  const sanitizeAgent = (a: ArchAgentNode): ArchAgentNode => ({
    ...a,
    name: cleanRequiredString(a.name, 'Agent'),
    role: cleanRequiredString(a.role, ''),
    model: cleanRequiredString(a.model, 'Gemini Flash'),
    tools: Array.isArray(a.tools)
      ? a.tools.map((t) => cleanOptionalString(t)).filter((t): t is string => Boolean(t))
      : [],
    note: cleanOptionalString(a.note),
    handoverIn: cleanOptionalString(a.handoverIn),
    handoverOut: cleanOptionalString(a.handoverOut),
    quote: cleanRequiredString(a.quote, anchor.quote || ''),
    speaker: cleanRequiredString(a.speaker, anchor.speakerName || 'Client'),
  });

  let orchestrator = sanitizeAgent(bp.orchestrator);
  let specialists = bp.specialists.map(sanitizeAgent);

  // 3. Enforce contradiction & auto-decline guardrails (never activate contradicted features, never render "true")
  const hasAnyContradiction = session.contradictions.length > 0;
  const autoDeclineConflict = hasAutoDeclineContradiction(session, anchor, deltaSummary);
  let heldBack = cleanOptionalString(bp.guardrail.heldBack);
  let guardrailName = cleanRequiredString(bp.guardrail.name, baseline.guardrail.name);
  let guardrailEngine = cleanRequiredString(bp.guardrail.engine, baseline.guardrail.engine);
  let guardrailRule = cleanRequiredString(bp.guardrail.rule, baseline.guardrail.rule);
  let guardrailIsNew = Boolean(bp.guardrail.isNew);
  let patchNote = cleanRequiredString(bp.patchNote, baseline.patchNote);
  let summary = cleanRequiredString(bp.summary, baseline.summary);

  if (autoDeclineConflict) {
    guardrailName = 'Decision Guardrail';
    guardrailRule =
      'Human Adjuster Decides (Auto-Decline Held Back) — AI recommends only; autonomous claim denial is blocked.';
    heldBack =
      'HELD BACK (Contradiction Flagged): Auto-decline >90% fraud (conflicts with human-only denial rule)';
    guardrailIsNew = true;

    const claimsActiveAutoDecline = (text: string) =>
      /(auto[\s-]?decline|auto[\s-]?reject|90%\s*(threshold|fraud|auto))/i.test(text) &&
      !/(held\s*back|blocked|flagged|conflict|contradiction)/i.test(text);

    if (claimsActiveAutoDecline(patchNote) || /added.*auto[\s-]?decline|added.*90%/i.test(patchNote)) {
      patchNote =
        'Guardrail enforced: Human Adjuster Decides — Auto-decline >90% fraud held back (contradiction flagged)';
    }
    if (claimsActiveAutoDecline(summary)) {
      summary = baseline.summary;
    }

    const scrubAutoDecline = (agent: ArchAgentNode): ArchAgentNode => ({
      ...agent,
      role: claimsActiveAutoDecline(agent.role)
        ? 'Scores risk and recommends to human adjuster (auto-decline held back)'
        : agent.role,
      note:
        agent.note && claimsActiveAutoDecline(agent.note)
          ? 'Auto-decline held back pending client sign-off'
          : agent.note,
    });
    orchestrator = scrubAutoDecline(orchestrator);
    specialists = specialists.map(scrubAutoDecline);
  } else if (hasAnyContradiction) {
    const latest = session.contradictions[session.contradictions.length - 1];
    if (!heldBack) {
      heldBack =
        cleanOptionalString(baseline.guardrail.heldBack) ||
        `HELD BACK (Contradiction Flagged): ${latest.title}`;
    } else if (!/held\s*back/i.test(heldBack)) {
      heldBack = `HELD BACK (Contradiction Flagged): ${heldBack}`;
    }
    guardrailIsNew = true;
  }

  return {
    ...bp,
    title: cleanRequiredString(bp.title, baseline.title),
    subtitle: cleanRequiredString(bp.subtitle, baseline.subtitle),
    companyName: cleanRequiredString(bp.companyName, baseline.companyName),
    region: sanitizedRegion,
    gcpNodes,
    gcpEdges,
    orchestrator,
    specialists,
    guardrail: {
      ...bp.guardrail,
      name: guardrailName,
      engine: guardrailEngine,
      rule: guardrailRule,
      heldBack,
      isNew: guardrailIsNew,
      quote: cleanRequiredString(bp.guardrail.quote, baseline.guardrail.quote),
      speaker: cleanRequiredString(bp.guardrail.speaker, baseline.guardrail.speaker),
    },
    humanApprover: {
      ...bp.humanApprover,
      name: cleanRequiredString(bp.humanApprover.name, baseline.humanApprover.name),
      role: cleanRequiredString(bp.humanApprover.role, baseline.humanApprover.role),
      actions: Array.isArray(bp.humanApprover.actions)
        ? bp.humanApprover.actions
            .map((act) => cleanOptionalString(act))
            .filter((act): act is string => Boolean(act))
        : baseline.humanApprover.actions,
      quote: cleanRequiredString(bp.humanApprover.quote, baseline.humanApprover.quote),
      speaker: cleanRequiredString(bp.humanApprover.speaker, baseline.humanApprover.speaker),
    },
    summary,
    patchNote,
  };
}

function renderGcpSvg(bp: ArchBlueprint): string {
  const hasExternal = bp.gcpNodes.some((n) => n.external);
  const nodeById = new Map(bp.gcpNodes.map((n) => [n.id, n]));
  const hasBottomCrossColEdge = bp.gcpEdges.some((e) => {
    const fn = nodeById.get(e.from);
    const tn = nodeById.get(e.to);
    return (
      fn &&
      tn &&
      !fn.external &&
      !tn.external &&
      Math.abs(fn.col - tn.col) > 1 &&
      fn.row === 2 &&
      tn.row === 2
    );
  });

  const svgWidth = 1120;
  const regionH = hasBottomCrossColEdge ? 404 : 376;
  const svgHeight = hasExternal ? (hasBottomCrossColEdge ? 526 : 498) : hasBottomCrossColEdge ? 434 : 408;

  const colX = [36, 316, 602, 910];
  const colW = [176, 182, 204, 184];
  const rowY = [68, 178, 288];
  const nodeH = 78;

  interface Rect {
    x: number;
    y: number;
    w: number;
    h: number;
  }

  interface CubicBezier {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    x3: number;
    y3: number;
  }

  const nodeRects = new Map<string, Rect>();

  for (const node of bp.gcpNodes) {
    if (node.external) {
      const w = 248;
      const h = 72;
      const x = Math.round((svgWidth - w) / 2);
      const y = hasBottomCrossColEdge ? 440 : 412;
      nodeRects.set(node.id, { x, y, w, h });
    } else {
      const x = colX[node.col] ?? 36;
      const w = colW[node.col] ?? 180;
      const y = rowY[node.row] ?? 68;
      nodeRects.set(node.id, { x, y, w, h: nodeH });
    }
  }

  const allNodeRects = Array.from(nodeRects.values());

  const rectsIntersect = (r1: Rect, r2: Rect, pad = 0): boolean =>
    r1.x < r2.x + r2.w + pad &&
    r1.x + r1.w > r2.x - pad &&
    r1.y < r2.y + r2.h + pad &&
    r1.y + r1.h > r2.y - pad;

  const evalCubic = (b: CubicBezier, t: number): { x: number; y: number } => {
    const mt = 1 - t;
    const mt2 = mt * mt;
    const t2 = t * t;
    return {
      x: mt2 * mt * b.x0 + 3 * mt2 * t * b.x1 + 3 * mt * t2 * b.x2 + t2 * t * b.x3,
      y: mt2 * mt * b.y0 + 3 * mt2 * t * b.y1 + 3 * mt * t2 * b.y2 + t2 * t * b.y3,
    };
  };

  const evalCubicTangent = (b: CubicBezier, t: number): { dx: number; dy: number } => {
    const mt = 1 - t;
    return {
      dx: 3 * mt * mt * (b.x1 - b.x0) + 6 * mt * t * (b.x2 - b.x1) + 3 * t * t * (b.x3 - b.x2),
      dy: 3 * mt * mt * (b.y1 - b.y0) + 6 * mt * t * (b.y2 - b.y1) + 3 * t * t * (b.y3 - b.y2),
    };
  };

  const formatCubicPath = (b: CubicBezier): string =>
    `M ${b.x0.toFixed(1)} ${b.y0.toFixed(1)} C ${b.x1.toFixed(1)} ${b.y1.toFixed(1)}, ${b.x2.toFixed(1)} ${b.y2.toFixed(1)}, ${b.x3.toFixed(1)} ${b.y3.toFixed(1)}`;

  const curveHitsObstacle = (b: CubicBezier, excludeIds: Set<string>, pad = 6): boolean => {
    for (let i = 1; i <= 15; i++) {
      const pt = evalCubic(b, i / 16);
      for (const [id, nr] of nodeRects.entries()) {
        if (excludeIds.has(id)) continue;
        if (
          pt.x >= nr.x - pad &&
          pt.x <= nr.x + nr.w + pad &&
          pt.y >= nr.y - pad &&
          pt.y <= nr.y + nr.h + pad
        ) {
          return true;
        }
      }
    }
    return false;
  };

  const regionSvg = bp.region
    ? `<g class="region-boundary ${bp.region.isNew ? 'just-patched' : ''}">
        <rect x="16" y="14" width="1088" height="${regionH}" rx="16"
          fill="#F7FEE7" fill-opacity="0.34"
          stroke="${bp.region.isNew ? '#65A30D' : '#10B981'}"
          stroke-width="1.75" stroke-dasharray="7 5" />
        <g transform="translate(30, 24)">
          <rect x="0" y="0" width="${Math.max(220, bp.region.label.length * 7.8 + 46)}" height="26" rx="13"
            fill="#FFFFFF" stroke="${bp.region.isNew ? '#84CC16' : '#A7F3D0'}" stroke-width="1.2" />
          <circle cx="14" cy="13" r="4" fill="#A3E635" />
          <text x="26" y="17" font-family="'Geist Mono', monospace" font-size="11.5" font-weight="600" fill="#09090B">${escapeHtml(bp.region.label)}</text>
        </g>
        <text x="1088" y="40" text-anchor="end" font-family="'Geist', Inter, sans-serif" font-size="11" font-weight="500" fill="#047857">${escapeHtml(bp.region.note)}</text>
      </g>`
    : `<g>
        <rect x="16" y="14" width="1088" height="${regionH}" rx="16"
          fill="none" stroke="#E4E4E7" stroke-width="1" stroke-dasharray="4 4" />
        <text x="32" y="38" font-family="'Geist Mono', monospace" font-size="11" font-weight="500" fill="#71717A">GOOGLE CLOUD PLATFORM · REGION UNSPECIFIED</text>
      </g>`;

  const edgePaths: string[] = [];
  const edgeLabels: string[] = [];
  const placedLabelRects: Rect[] = [];

  for (const edge of bp.gcpEdges) {
    const a = nodeRects.get(edge.from);
    const b = nodeRects.get(edge.to);
    if (!a || !b) continue;

    const fromNode = nodeById.get(edge.from);
    const toNode = nodeById.get(edge.to);
    const excludeIds = new Set([edge.from, edge.to]);

    const aCx = a.x + a.w / 2;
    const aCy = a.y + a.h / 2;
    const bCx = b.x + b.w / 2;
    const bCy = b.y + b.h / 2;
    const dx = bCx - aCx;
    const dy = bCy - aCy;

    const colSpan =
      fromNode && toNode && !fromNode.external && !toNode.external
        ? Math.abs(fromNode.col - toNode.col)
        : 0;

    let bezier: CubicBezier;
    let isFlatHorizontal = false;

    if (colSpan > 1 && fromNode && toNode && fromNode.row === toNode.row) {
      // Long same-row cross-column edge: arch cleanly below or above intermediate nodes
      if (fromNode.row === 2) {
        const yEdge = a.y + a.h;
        const bendY = yEdge + 40;
        bezier = { x0: aCx, y0: yEdge, x1: aCx, y1: bendY, x2: bCx, y2: bendY, x3: bCx, y3: yEdge };
      } else if (fromNode.row === 0) {
        const yEdge = a.y + a.h;
        const bendY = yEdge + 22;
        bezier = { x0: aCx, y0: yEdge, x1: aCx, y1: bendY, x2: bCx, y2: bendY, x3: bCx, y3: yEdge };
      } else {
        const below: CubicBezier = {
          x0: aCx,
          y0: a.y + a.h,
          x1: aCx,
          y1: a.y + a.h + 22,
          x2: bCx,
          y2: b.y + b.h + 22,
          x3: bCx,
          y3: b.y + b.h,
        };
        const above: CubicBezier = {
          x0: aCx,
          y0: a.y,
          x1: aCx,
          y1: a.y - 22,
          x2: bCx,
          y2: b.y - 22,
          x3: bCx,
          y3: b.y,
        };
        bezier = !curveHitsObstacle(below, excludeIds) ? below : above;
      }
    } else if (Math.abs(dx) >= Math.abs(dy)) {
      const x1 = dx > 0 ? a.x + a.w : a.x;
      const y1 = aCy;
      const x2 = dx > 0 ? b.x : b.x + b.w;
      const y2 = bCy;
      const curve = Math.max(26, Math.abs(x2 - x1) * 0.42);
      const c1x = dx > 0 ? x1 + curve : x1 - curve;
      const c2x = dx > 0 ? x2 - curve : x2 + curve;
      bezier = { x0: x1, y0: y1, x1: c1x, y1, x2: c2x, y2, x3: x2, y3: y2 };
      isFlatHorizontal = Math.abs(dy) < 12;

      if (colSpan > 1 && curveHitsObstacle(bezier, excludeIds)) {
        const minY = Math.min(a.y, b.y);
        const maxY = Math.max(a.y + a.h, b.y + b.h);
        const altCurves: CubicBezier[] = [
          { x0: x1, y0: y1, x1: c1x, y1: Math.max(48, minY - 36), x2: c2x, y2: Math.max(48, minY - 36), x3: x2, y3: y2 },
          { x0: x1, y0: y1, x1: c1x, y1: Math.min(regionH + 6, maxY + 36), x2: c2x, y2: Math.min(regionH + 6, maxY + 36), x3: x2, y3: y2 },
          { x0: x1, y0: y1, x1: c1x, y1: y2, x2: c2x, y2, x3: x2, y3: y2 },
          { x0: x1, y0: y1, x1: c1x, y1, x2: c2x, y2: y1, x3: x2, y3: y2 },
        ];
        const clearAlt = altCurves.find((c) => !curveHitsObstacle(c, excludeIds));
        if (clearAlt) {
          bezier = clearAlt;
          isFlatHorizontal = false;
        }
      }
    } else {
      const x1 = aCx;
      const y1 = dy > 0 ? a.y + a.h : a.y;
      const x2 = bCx;
      const y2 = dy > 0 ? b.y : b.y + b.h;
      const curve = Math.max(22, Math.abs(y2 - y1) * 0.42);
      const c1y = dy > 0 ? y1 + curve : y1 - curve;
      const c2y = dy > 0 ? y2 - curve : y2 + curve;
      bezier = { x0: x1, y0: y1, x1, y1: c1y, x2, y2: c2y, x3: x2, y3: y2 };

      if (curveHitsObstacle(bezier, excludeIds)) {
        const altCurves: CubicBezier[] = [
          { x0: x1, y0: y1, x1: x1 - 96, y1: c1y, x2: x2 - 96, y2: c2y, x3: x2, y3: y2 },
          { x0: x1, y0: y1, x1: x1 + 96, y1: c1y, x2: x2 + 96, y2: c2y, x3: x2, y3: y2 },
        ];
        const clearAlt = altCurves.find((c) => !curveHitsObstacle(c, excludeIds));
        if (clearAlt) bezier = clearAlt;
      }
    }

    const pathD = formatCubicPath(bezier);
    const strokeColor = edge.isNew ? '#65A30D' : edge.dashed ? '#A1A1AA' : '#71717A';
    const markerEnd = edge.isNew
      ? 'url(#arrow-lime)'
      : edge.dashed
        ? 'url(#arrow-muted)'
        : 'url(#arrow-zinc)';
    const labelText = cleanRequiredString(edge.label, '');
    const pillW = Math.max(76, labelText.length * 7.2 + 22);

    edgePaths.push(
      `<g class="arch-edge">
        <path d="${pathD}" fill="none" stroke="${strokeColor}" stroke-width="${edge.isNew ? 2 : 1.5}"
          ${edge.dashed ? 'stroke-dasharray="5 4"' : ''} marker-end="${markerEnd}" />
      </g>`,
    );

    if (labelText) {
      const mid = evalCubic(bezier, 0.5);
      let lx = mid.x;
      let ly = mid.y - (isFlatHorizontal ? 9 : 0);

      const candidateTs = [0.5, 0.32, 0.68, 0.25, 0.75];
      const perpOffsets = [0, -18, 18, -30, 30];

      const makeLabelRect = (cx: number, cy: number): Rect => ({
        x: cx - pillW / 2,
        y: cy - 11,
        w: pillW,
        h: 22,
      });

      const candidates: Array<{ x: number; y: number; rect: Rect }> = [];
      if (isFlatHorizontal) {
        const clampedX = Math.max(pillW / 2 + 8, Math.min(svgWidth - pillW / 2 - 8, lx));
        const clampedY = Math.max(14, Math.min(svgHeight - 14, ly));
        candidates.push({ x: clampedX, y: clampedY, rect: makeLabelRect(clampedX, clampedY) });
      }
      for (const t of candidateTs) {
        const pt = evalCubic(bezier, t);
        const tan = evalCubicTangent(bezier, t);
        const len = Math.hypot(tan.dx, tan.dy) || 1;
        const nx = -tan.dy / len;
        const ny = tan.dx / len;
        for (const off of perpOffsets) {
          const cx = Math.max(pillW / 2 + 8, Math.min(svgWidth - pillW / 2 - 8, pt.x + nx * off));
          const cy = Math.max(14, Math.min(svgHeight - 14, pt.y + ny * off));
          candidates.push({ x: cx, y: cy, rect: makeLabelRect(cx, cy) });
        }
      }

      const hitsNode = (r: Rect, pad: number) => allNodeRects.some((nr) => rectsIntersect(r, nr, pad));
      const hitsLabel = (r: Rect, pad: number) => placedLabelRects.some((lr) => rectsIntersect(r, lr, pad));

      const chosen =
        candidates.find((c) => !hitsNode(c.rect, 8) && !hitsLabel(c.rect, 4)) ??
        candidates.find((c) => !hitsNode(c.rect, 8)) ??
        candidates.find((c) => !hitsNode(c.rect, 2) && !hitsLabel(c.rect, 2)) ??
        candidates.find((c) => !hitsNode(c.rect, 0)) ??
        candidates[0];

      lx = chosen.x;
      ly = chosen.y;
      placedLabelRects.push(chosen.rect);

      edgeLabels.push(
        `<g class="arch-edge-label" pointer-events="none">
          <rect x="${(lx - pillW / 2).toFixed(1)}" y="${(ly - 10).toFixed(1)}" width="${pillW.toFixed(1)}" height="20" rx="10"
            fill="#FFFFFF" stroke="${edge.isNew ? '#BEF264' : '#E4E4E7'}" stroke-width="1" />
          <text x="${lx.toFixed(1)}" y="${(ly + 3.5).toFixed(1)}" text-anchor="middle"
            font-family="'Geist Mono', monospace" font-size="9.5" font-weight="500"
            fill="${edge.isNew ? '#3F6212' : edge.dashed ? '#71717A' : '#3F3F46'}">${escapeHtml(labelText)}</text>
        </g>`,
      );
    }
  }

  const edgePathsSvg = edgePaths.join('\n');
  const edgeLabelsSvg = edgeLabels.join('\n');

  const nodesSvg = bp.gcpNodes
    .map((node) => {
      const rect = nodeRects.get(node.id);
      if (!rect) return '';
      const meta = getKindMeta(node.kind);
      const isSelected = bp.selectedNodeId === node.id;

      return `<g class="arch-node ${node.isNew ? 'just-patched' : ''} ${isSelected ? 'is-selected' : ''}"
        data-node-id="${escapeHtml(node.id)}" tabindex="0" role="button" aria-label="${escapeHtml(node.label)}"
        transform="translate(${rect.x}, ${rect.y})">
        <rect class="node-card" x="0" y="0" width="${rect.w}" height="${rect.h}" rx="12"
          fill="#FFFFFF"
          stroke="${node.isNew ? '#84CC16' : node.external ? '#D4D4D8' : '#E4E4E7'}"
          stroke-width="${node.isNew ? '2' : '1.35'}"
          ${node.external ? 'stroke-dasharray="5 3"' : ''} />
        <rect x="12" y="13" width="28" height="28" rx="8" fill="${meta.softBg}" />
        <g transform="translate(16, 17) scale(0.84)" color="${meta.accent}">${meta.iconSvg}</g>
        <text x="48" y="25" font-family="'Geist', Inter, sans-serif" font-size="12.5" font-weight="600" fill="#09090B">${escapeHtml(node.label)}</text>
        <text x="48" y="40" font-family="'Geist', Inter, sans-serif" font-size="10.5" fill="#71717A">${escapeHtml(node.sublabel)}</text>
        <text x="12" y="${rect.h - 12}" font-family="'Geist Mono', monospace" font-size="9.5" font-weight="500" fill="${meta.accent}">${meta.badge}</text>
        ${
          node.inRegionBadge
            ? `<g transform="translate(${rect.w - 64}, ${rect.h - 23})">
                <rect x="0" y="0" width="54" height="16" rx="8" fill="#ECFDF5" stroke="#A7F3D0" stroke-width="1" />
                <text x="27" y="11" text-anchor="middle" font-family="'Geist Mono', monospace" font-size="8.5" font-weight="600" fill="#047857">IN-REGION</text>
              </g>`
            : ''
        }
        ${
          node.isNew
            ? `<circle cx="${rect.w - 10}" cy="10" r="4.5" fill="#A3E635" stroke="#3F6212" stroke-width="1" />`
            : ''
        }
      </g>`;
    })
    .join('\n');

  return `<svg viewBox="-16 -8 ${svgWidth + 32} ${svgHeight + 16}" overflow="visible" class="diagram-svg" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Google Cloud Architecture Diagram">
    <defs>
      <marker id="arrow-zinc" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
        <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="#71717A" />
      </marker>
      <marker id="arrow-lime" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
        <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="#65A30D" />
      </marker>
      <marker id="arrow-muted" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
        <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="#A1A1AA" />
      </marker>
    </defs>
    ${regionSvg}
    ${edgePathsSvg}
    ${nodesSvg}
    ${edgeLabelsSvg}
  </svg>`;
}

function renderWorkflowSvg(bp: ArchBlueprint): string {
  const heldBackText = cleanOptionalString(bp.guardrail.heldBack);
  const hasHeldBack = Boolean(heldBackText);
  const svgWidth = 1000;
  const specCount = bp.specialists.length;
  const guardH = hasHeldBack ? 216 : 178;
  const svgHeight = Math.max(specCount >= 3 ? 414 : 360, guardH + 80);

  const orchRect = { x: 24, y: Math.round((svgHeight - 148) / 2), w: 192, h: 148 };
  const guardRect = { x: 566, y: Math.round((svgHeight - guardH) / 2), w: 214, h: guardH };
  const humanRect = { x: 816, y: Math.round((svgHeight - 148) / 2), w: 160, h: 148 };

  const specW = 242;
  const specX = 266;
  const specH = specCount >= 3 ? 104 : 116;
  const specGap = 18;
  const totalSpecH = specCount * specH + (specCount - 1) * specGap;
  const specStartY = Math.round((svgHeight - totalSpecH) / 2);

  const specRects = bp.specialists.map((s, idx) => ({
    agent: s,
    x: specX,
    y: specStartY + idx * (specH + specGap),
    w: specW,
    h: specH,
  }));

  const stageHeaders = `
    <text x="${orchRect.x + orchRect.w / 2}" y="22" text-anchor="middle" font-family="'Geist Mono', monospace" font-size="10" font-weight="600" fill="#71717A">1 · ORCHESTRATOR</text>
    <text x="${specX + specW / 2}" y="22" text-anchor="middle" font-family="'Geist Mono', monospace" font-size="10" font-weight="600" fill="#71717A">2 · PARALLEL SPECIALISTS</text>
    <text x="${guardRect.x + guardRect.w / 2}" y="22" text-anchor="middle" font-family="'Geist Mono', monospace" font-size="10" font-weight="600" fill="#047857">3 · GUARDRAIL</text>
    <text x="${humanRect.x + humanRect.w / 2}" y="22" text-anchor="middle" font-family="'Geist Mono', monospace" font-size="10" font-weight="600" fill="#D97706">4 · HUMAN APPROVER</text>
  `;

  const edgesOutOfOrch = specRects
    .map(({ agent, x, y, h }) => {
      const x1 = orchRect.x + orchRect.w;
      const y1 = orchRect.y + orchRect.h / 2;
      const x2 = x;
      const y2 = y + h / 2;
      const pathD = `M ${x1} ${y1} C ${x1 + 26} ${y1}, ${x2 - 26} ${y2}, ${x2} ${y2}`;
      return `<path d="${pathD}" fill="none" stroke="${agent.isNew ? '#65A30D' : '#A1A1AA'}" stroke-width="${agent.isNew ? 2 : 1.5}" marker-end="${agent.isNew ? 'url(#wf-arrow-lime)' : 'url(#wf-arrow-zinc)'}" />`;
    })
    .join('\n');

  const edgesIntoGuard = specRects
    .map(({ agent, x, y, w, h }) => {
      const x1 = x + w;
      const y1 = y + h / 2;
      const x2 = guardRect.x;
      const y2 = guardRect.y + guardRect.h / 2;
      const pathD = `M ${x1} ${y1} C ${x1 + 26} ${y1}, ${x2 - 26} ${y2}, ${x2} ${y2}`;
      return `<path d="${pathD}" fill="none" stroke="${agent.isNew ? '#65A30D' : '#A1A1AA'}" stroke-width="${agent.isNew ? 2 : 1.5}" marker-end="${agent.isNew ? 'url(#wf-arrow-lime)' : 'url(#wf-arrow-zinc)'}" />`;
    })
    .join('\n');

  const guardToHuman = `<path d="M ${guardRect.x + guardRect.w} ${guardRect.y + guardRect.h / 2} L ${humanRect.x} ${humanRect.y + humanRect.h / 2}" fill="none" stroke="#059669" stroke-width="1.8" marker-end="url(#wf-arrow-emerald)" />`;

  const renderToolChips = (tools: string[], maxW: number, startY: number): string => {
    let cx = 12;
    let cy = startY;
    const chips: string[] = [];
    for (const tool of tools.slice(0, 3)) {
      const w = Math.min(maxW - 24, tool.length * 6.1 + 14);
      if (cx + w > maxW - 10) {
        cx = 12;
        cy += 21;
      }
      chips.push(`
        <g transform="translate(${cx}, ${cy})">
          <rect x="0" y="0" width="${w.toFixed(0)}" height="17" rx="5" fill="#F4F4F5" stroke="#E4E4E7" stroke-width="1" />
          <text x="${(w / 2).toFixed(1)}" y="11.5" text-anchor="middle" font-family="'Geist Mono', monospace" font-size="9" fill="#3F3F46">${escapeHtml(tool)}</text>
        </g>
      `);
      cx += w + 6;
    }
    return chips.join('');
  };

  const modelPill = (model: string, tier: 'flash' | 'pro' | 'rules', x: number, y: number): string => {
    const bg = tier === 'pro' ? '#FEF3C7' : '#ECFDF5';
    const border = tier === 'pro' ? '#FCD34D' : '#A7F3D0';
    const fg = tier === 'pro' ? '#92400E' : '#047857';
    const w = Math.min(160, model.length * 6.2 + 16);
    return `<g transform="translate(${x}, ${y})">
      <rect x="0" y="0" width="${w.toFixed(0)}" height="18" rx="9" fill="${bg}" stroke="${border}" stroke-width="1" />
      <text x="${(w / 2).toFixed(1)}" y="12" text-anchor="middle" font-family="'Geist Mono', monospace" font-size="9.2" font-weight="600" fill="${fg}">${escapeHtml(model)}</text>
    </g>`;
  };

  const orchSelected = bp.selectedNodeId === bp.orchestrator.id;
  const orchSvg = `<g class="arch-node ${orchSelected ? 'is-selected' : ''}" data-node-id="${escapeHtml(bp.orchestrator.id)}" tabindex="0" role="button" transform="translate(${orchRect.x}, ${orchRect.y})">
    <rect class="node-card" x="0" y="0" width="${orchRect.w}" height="${orchRect.h}" rx="14" fill="#FFFFFF" stroke="#09090B" stroke-width="1.6" />
    <rect x="0" y="0" width="${orchRect.w}" height="6" rx="3" fill="#A3E635" />
    <text x="12" y="28" font-family="'Geist', Inter, sans-serif" font-size="13" font-weight="600" fill="#09090B">${escapeHtml(bp.orchestrator.name)}</text>
    ${modelPill(bp.orchestrator.model, bp.orchestrator.modelTier, 12, 36)}
    <foreignObject x="12" y="60" width="${orchRect.w - 24}" height="44">
      <div xmlns="http://www.w3.org/1999/xhtml" style="font-family:Geist,Inter,sans-serif;font-size:10.5px;line-height:1.35;color:#52525B;">${escapeHtml(bp.orchestrator.role)}</div>
    </foreignObject>
    ${renderToolChips(bp.orchestrator.tools, orchRect.w, 108)}
  </g>`;

  const specsSvg = specRects
    .map(({ agent, x, y, w, h }) => {
      const isSelected = bp.selectedNodeId === agent.id;
      return `<g class="arch-node ${agent.isNew ? 'just-patched' : ''} ${isSelected ? 'is-selected' : ''}" data-node-id="${escapeHtml(agent.id)}" tabindex="0" role="button" transform="translate(${x}, ${y})">
        <rect class="node-card" x="0" y="0" width="${w}" height="${h}" rx="12" fill="#FFFFFF" stroke="${agent.isNew ? '#84CC16' : '#E4E4E7'}" stroke-width="${agent.isNew ? '2' : '1.35'}" />
        <text x="12" y="23" font-family="'Geist', Inter, sans-serif" font-size="12.5" font-weight="600" fill="#09090B">${escapeHtml(agent.name)}</text>
        ${modelPill(agent.model, agent.modelTier, w - Math.min(140, agent.model.length * 6.2 + 24), 10)}
        <foreignObject x="12" y="32" width="${w - 24}" height="32">
          <div xmlns="http://www.w3.org/1999/xhtml" style="font-family:Geist,Inter,sans-serif;font-size:10.5px;line-height:1.3;color:#52525B;">${escapeHtml(agent.role)}</div>
        </foreignObject>
        ${renderToolChips(agent.tools, w, h - 38)}
        ${agent.isNew ? `<circle cx="${w - 8}" cy="8" r="4" fill="#A3E635" stroke="#3F6212" stroke-width="1" />` : ''}
      </g>`;
    })
    .join('\n');

  const guardSelected = bp.selectedNodeId === bp.guardrail.id;
  const guardSvg = `<g class="arch-node ${bp.guardrail.isNew ? 'just-patched' : ''} ${guardSelected ? 'is-selected' : ''}" data-node-id="${escapeHtml(bp.guardrail.id)}" tabindex="0" role="button" transform="translate(${guardRect.x}, ${guardRect.y})">
    <rect class="node-card" x="0" y="0" width="${guardRect.w}" height="${guardRect.h}" rx="14"
      fill="${hasHeldBack ? '#FFFBEB' : '#ECFDF5'}"
      stroke="${hasHeldBack ? '#DC2626' : '#10B981'}" stroke-width="1.75" />
    <g transform="translate(12, 13) scale(0.9)" color="${hasHeldBack ? '#DC2626' : '#059669'}">
      <path d="M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6l7-3z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/>
      <path d="M9 12l2 2 4-4" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>
    </g>
    <text x="38" y="25" font-family="'Geist', Inter, sans-serif" font-size="12.5" font-weight="600" fill="#09090B">${escapeHtml(bp.guardrail.name)}</text>
    <text x="38" y="39" font-family="'Geist Mono', monospace" font-size="9.5" fill="${hasHeldBack ? '#B91C1C' : '#047857'}">${escapeHtml(bp.guardrail.engine)}</text>
    <foreignObject x="12" y="48" width="${guardRect.w - 24}" height="${hasHeldBack ? 64 : 112}">
      <div xmlns="http://www.w3.org/1999/xhtml" style="font-family:Geist,Inter,sans-serif;font-size:10.3px;line-height:1.35;color:#27272A;">${escapeHtml(bp.guardrail.rule)}</div>
    </foreignObject>
    ${
      hasHeldBack
        ? `<foreignObject x="10" y="114" width="${guardRect.w - 20}" height="92">
            <div xmlns="http://www.w3.org/1999/xhtml" style="font-family:Geist,Inter,sans-serif;font-size:9.5px;line-height:1.32;color:#991B1B;background:#FEF2F2;border:1px solid #FCA5A5;border-radius:8px;padding:6px 8px;">
              <div style="display:inline-block;font-family:'Geist Mono',monospace;font-size:8.5px;font-weight:700;letter-spacing:0.03em;color:#FFFFFF;background:#DC2626;border-radius:4px;padding:1.5px 5px;margin-bottom:4px;">HELD BACK · CONTRADICTION</div>
              <div style="font-weight:500;">${escapeHtml(heldBackText || '')}</div>
            </div>
          </foreignObject>`
        : `<g transform="translate(12, ${guardRect.h - 28})">
            <rect x="0" y="0" width="96" height="18" rx="9" fill="#FFFFFF" stroke="#A7F3D0" stroke-width="1" />
            <text x="48" y="12" text-anchor="middle" font-family="'Geist Mono', monospace" font-size="9" font-weight="600" fill="#047857">POLICY ACTIVE</text>
          </g>`
    }
  </g>`;

  const humanSelected = bp.selectedNodeId === bp.humanApprover.id;
  const humanSvg = `<g class="arch-node ${humanSelected ? 'is-selected' : ''}" data-node-id="${escapeHtml(bp.humanApprover.id)}" tabindex="0" role="button" transform="translate(${humanRect.x}, ${humanRect.y})">
    <rect class="node-card" x="0" y="0" width="${humanRect.w}" height="${humanRect.h}" rx="14" fill="#FFFFFF" stroke="#F59E0B" stroke-width="1.6" />
    <rect x="0" y="0" width="${humanRect.w}" height="6" rx="3" fill="#F59E0B" />
    <text x="12" y="29" font-family="'Geist', Inter, sans-serif" font-size="12.5" font-weight="600" fill="#09090B">${escapeHtml(bp.humanApprover.name)}</text>
    <foreignObject x="12" y="38" width="${humanRect.w - 24}" height="46">
      <div xmlns="http://www.w3.org/1999/xhtml" style="font-family:Geist,Inter,sans-serif;font-size:10.5px;line-height:1.35;color:#52525B;">${escapeHtml(bp.humanApprover.role)}</div>
    </foreignObject>
    <foreignObject x="12" y="88" width="${humanRect.w - 24}" height="52">
      <div xmlns="http://www.w3.org/1999/xhtml" style="display:flex;flex-wrap:wrap;gap:4px;">
        ${bp.humanApprover.actions
          .map(
            (act, i) =>
              `<span style="font-family:Geist,Inter,sans-serif;font-size:9.5px;font-weight:600;padding:3px 7px;border-radius:6px;background:${i === 0 ? '#09090B' : '#F4F4F5'};color:${i === 0 ? '#FFFFFF' : '#27272A'};border:1px solid ${i === 0 ? '#09090B' : '#E4E4E7'};">${escapeHtml(act)}</span>`,
          )
          .join('')}
      </div>
    </foreignObject>
  </g>`;

  return `<svg viewBox="-12 -8 ${svgWidth + 24} ${svgHeight + 16}" overflow="visible" class="diagram-svg" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Agent Workflow Diagram">
    <defs>
      <marker id="wf-arrow-zinc" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
        <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="#71717A" />
      </marker>
      <marker id="wf-arrow-lime" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
        <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="#65A30D" />
      </marker>
      <marker id="wf-arrow-emerald" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
        <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="#059669" />
      </marker>
    </defs>
    ${stageHeaders}
    ${edgesOutOfOrch}
    ${edgesIntoGuard}
    ${guardToHuman}
    ${orchSvg}
    ${specsSvg}
    ${guardSvg}
    ${humanSvg}
  </svg>`;
}

interface InspectorRecord {
  id: string;
  title: string;
  kindLabel: string;
  description: string;
  model?: string;
  tools?: string[];
  note?: string;
  heldBack?: string;
  quote: string;
  speaker: string;
  timestamp: string;
  isNew?: boolean;
}

function buildInspectorMap(bp: ArchBlueprint): Record<string, InspectorRecord> {
  const map: Record<string, InspectorRecord> = {};

  for (const n of bp.gcpNodes) {
    map[n.id] = {
      id: n.id,
      title: n.label,
      kindLabel: `${getKindMeta(n.kind).badge}${n.inRegionBadge && bp.region ? ` · ${bp.region.id}` : ''}`,
      description: n.description,
      quote: n.quote,
      speaker: n.speaker,
      timestamp: formatMs(n.timestampMs),
      isNew: n.isNew,
    };
  }

  const addAgent = (a: ArchAgentNode, kindLabel: string) => {
    map[a.id] = {
      id: a.id,
      title: a.name,
      kindLabel,
      description: a.role,
      model: a.model,
      tools: a.tools,
      note: a.note,
      quote: a.quote,
      speaker: a.speaker,
      timestamp: formatMs(a.timestampMs),
      isNew: a.isNew,
    };
  };

  addAgent(bp.orchestrator, 'ORCHESTRATOR AGENT');
  for (const s of bp.specialists) {
    addAgent(s, 'SPECIALIST AGENT');
  }

  map[bp.guardrail.id] = {
    id: bp.guardrail.id,
    title: bp.guardrail.name,
    kindLabel: `GUARDRAIL · ${bp.guardrail.engine.toUpperCase()}`,
    description: bp.guardrail.rule,
    heldBack: bp.guardrail.heldBack,
    quote: bp.guardrail.quote,
    speaker: bp.guardrail.speaker,
    timestamp: formatMs(bp.guardrail.timestampMs),
    isNew: bp.guardrail.isNew,
  };

  map[bp.humanApprover.id] = {
    id: bp.humanApprover.id,
    title: bp.humanApprover.name,
    kindLabel: 'HUMAN IN THE LOOP',
    description: `${bp.humanApprover.role} (${bp.humanApprover.actions.join(' / ')})`,
    quote: bp.humanApprover.quote,
    speaker: bp.humanApprover.speaker,
    timestamp: formatMs(bp.humanApprover.timestampMs),
  };

  return map;
}

function renderArchitectureHtml(bp: ArchBlueprint): string {
  const gcpSvg = renderGcpSvg(bp);
  const workflowSvg = renderWorkflowSvg(bp);
  const inspectorMap = buildInspectorMap(bp);
  const initialSelectedId =
    bp.selectedNodeId && inspectorMap[bp.selectedNodeId]
      ? bp.selectedNodeId
      : bp.gcpNodes[0]?.id || bp.orchestrator.id;

  const safeBlueprintJson = JSON.stringify(bp).replace(/</g, '\\u003c');
  const safeInspectorJson = JSON.stringify(inspectorMap).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(bp.title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&family=Geist+Mono:wght@400;500;600&display=swap" rel="stylesheet" />
<style>
  *, *::before, *::after { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: #FFFFFF;
    color: #09090B;
    font-family: 'Geist', Inter, -apple-system, BlinkMacSystemFont, sans-serif;
    font-size: 13.5px;
    -webkit-font-smoothing: antialiased;
  }
  .mono { font-family: 'Geist Mono', ui-monospace, SFMono-Regular, monospace; }
  .shell {
    min-height: 100vh;
    display: flex;
    flex-direction: column;
    background: #FFFFFF;
  }
  .topbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 14px 20px;
    border-bottom: 1px solid #E4E4E7;
    background: #FFFFFF;
  }
  .title-group { display: flex; flex-direction: column; gap: 3px; }
  .title-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .title { font-size: 15px; font-weight: 600; letter-spacing: -0.015em; color: #09090B; margin: 0; }
  .subtitle { font-size: 12.5px; color: #71717A; margin: 0; }
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 9px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 500;
    border: 1px solid #E4E4E7;
    background: #FAFAFA;
    color: #27272A;
  }
  .pill-region {
    background: #ECFDF5;
    border-color: #A7F3D0;
    color: #047857;
  }
  .dot-lime {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: #A3E635;
    box-shadow: 0 0 0 2px rgba(163, 230, 53, 0.35);
  }
  .segmented {
    display: inline-flex;
    padding: 3px;
    border-radius: 9px;
    background: #F4F4F5;
    border: 1px solid #E4E4E7;
    gap: 2px;
  }
  .seg-btn {
    border: 0;
    background: transparent;
    color: #71717A;
    font-family: inherit;
    font-size: 12.5px;
    font-weight: 500;
    padding: 6px 12px;
    border-radius: 6px;
    cursor: pointer;
    transition: background 0.15s ease, color 0.15s ease;
  }
  .seg-btn:hover { color: #09090B; }
  .seg-btn.active {
    background: #FFFFFF;
    color: #09090B;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06);
  }
  .patch-strip {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 8px 20px;
    background: #FAFAFA;
    border-bottom: 1px solid #E4E4E7;
    font-size: 12px;
    color: #52525B;
  }
  .patch-left { display: flex; align-items: center; gap: 8px; }
  .content {
    flex: 1;
    padding: 16px 20px 20px;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .diagram-card {
    border: 1px solid #E4E4E7;
    border-radius: 14px;
    background-color: #FFFFFF;
    background-image: radial-gradient(#E4E4E7 1px, transparent 1px);
    background-size: 20px 20px;
    overflow: hidden;
  }
  .diagram-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 16px;
    background: rgba(255, 255, 255, 0.94);
    border-bottom: 1px solid #E4E4E7;
  }
  .diagram-title { font-size: 12.5px; font-weight: 600; color: #09090B; }
  .diagram-hint { font-size: 11.5px; color: #71717A; }
  .diagram-body { padding: 10px 12px 12px; overflow-x: auto; }
  .diagram-svg {
    width: 100%;
    min-width: 720px;
    height: auto;
    display: block;
    overflow: visible;
  }
  .arch-node { cursor: pointer; outline: none; }
  .arch-node .node-card {
    transition: stroke 0.15s ease, filter 0.15s ease;
    filter: drop-shadow(0 1px 2px rgba(9, 9, 11, 0.04));
  }
  .arch-node:hover .node-card {
    stroke: #09090B;
    filter: drop-shadow(0 4px 10px rgba(9, 9, 11, 0.09));
  }
  .arch-node.is-selected .node-card {
    stroke: #09090B;
    stroke-width: 2.2;
    filter: drop-shadow(0 0 0 3px rgba(163, 230, 53, 0.45));
  }
  @keyframes patchPulse {
    0% { opacity: 0.45; }
    50% { opacity: 1; }
    100% { opacity: 1; }
  }
  .just-patched { animation: patchPulse 0.9s ease-out; }
  .hidden { display: none !important; }
  .inspector {
    border: 1px solid #E4E4E7;
    border-radius: 14px;
    background: #FFFFFF;
    padding: 14px 18px;
    display: grid;
    grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
    gap: 16px;
    align-items: start;
    box-shadow: 0 2px 8px rgba(9, 9, 11, 0.04);
  }
  @media (max-width: 740px) {
    .inspector { grid-template-columns: 1fr; }
  }
  .ins-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 6px; }
  .ins-title { font-size: 14.5px; font-weight: 600; color: #09090B; margin: 0; }
  .ins-badge {
    font-size: 10.5px;
    font-weight: 600;
    padding: 2px 8px;
    border-radius: 999px;
    background: #F4F4F5;
    color: #3F3F46;
    border: 1px solid #E4E4E7;
  }
  .ins-new {
    background: #ECFCCB;
    border-color: #BEF264;
    color: #3F6212;
  }
  .ins-desc { margin: 0 0 8px; font-size: 13px; line-height: 1.5; color: #3F3F46; }
  .ins-tools { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
  .tool-tag {
    font-size: 11px;
    padding: 2px 8px;
    border-radius: 6px;
    background: #F4F4F5;
    border: 1px solid #E4E4E7;
    color: #27272A;
  }
  .ins-held {
    margin-top: 8px;
    padding: 8px 10px;
    border-radius: 8px;
    background: #FEF2F2;
    border: 1px solid #FECACA;
    color: #991B1B;
    font-size: 12px;
    font-weight: 500;
  }
  .quote-card {
    background: #FAFAFA;
    border: 1px solid #E4E4E7;
    border-left: 3px solid #A3E635;
    border-radius: 10px;
    padding: 11px 14px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .quote-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11px;
    color: #71717A;
  }
  .quote-text {
    margin: 0;
    font-size: 12.8px;
    line-height: 1.5;
    color: #09090B;
  }
</style>
</head>
<body>
<div class="shell">
  <header class="topbar">
    <div class="title-group">
      <div class="title-row">
        <h1 class="title">${escapeHtml(bp.title)}</h1>
        ${
          bp.region
            ? `<span class="pill pill-region mono"><span class="dot-lime"></span>${escapeHtml(bp.region.label)}</span>`
            : `<span class="pill mono">Google Cloud</span>`
        }
      </div>
      <p class="subtitle">${escapeHtml(bp.subtitle)}</p>
    </div>

    <div class="segmented" role="tablist" aria-label="Diagram view">
      <button type="button" class="seg-btn ${bp.defaultView === 'gcp' ? 'active' : ''}" data-view="gcp" role="tab">GCP Architecture</button>
      <button type="button" class="seg-btn ${bp.defaultView === 'workflow' ? 'active' : ''}" data-view="workflow" role="tab">Agent Workflow</button>
      <button type="button" class="seg-btn ${bp.defaultView === 'both' ? 'active' : ''}" data-view="both" role="tab">Both</button>
    </div>
  </header>

  <div class="patch-strip">
    <div class="patch-left">
      <span class="dot-lime"></span>
      <span>${escapeHtml(bp.patchNote)}</span>
    </div>
    <span class="mono" style="color:#71717A;">Click any node to inspect grounded quote</span>
  </div>

  <main class="content">
    <section id="panel-gcp" class="diagram-card ${bp.defaultView === 'workflow' ? 'hidden' : ''}">
      <div class="diagram-header">
        <span class="diagram-title">GCP Architecture</span>
        <span class="diagram-hint">Interactive service topology &amp; data flows</span>
      </div>
      <div class="diagram-body">${gcpSvg}</div>
    </section>

    <section id="panel-workflow" class="diagram-card ${bp.defaultView === 'gcp' ? 'hidden' : ''}">
      <div class="diagram-header">
        <span class="diagram-title">Agent Workflow</span>
        <span class="diagram-hint">Orchestrator → Parallel Specialists → Guardrail → Human Approver</span>
      </div>
      <div class="diagram-body">${workflowSvg}</div>
    </section>

    <section id="inspector" class="inspector" aria-live="polite">
      <div>
        <div class="ins-head">
          <h2 id="ins-title" class="ins-title"></h2>
          <span id="ins-badge" class="ins-badge mono"></span>
          <span id="ins-new" class="ins-badge ins-new mono hidden">UPDATED</span>
        </div>
        <p id="ins-desc" class="ins-desc"></p>
        <div id="ins-tools" class="ins-tools"></div>
        <div id="ins-held" class="ins-held hidden"></div>
      </div>
      <div class="quote-card">
        <div class="quote-meta">
          <span>Grounded client requirement</span>
          <span id="ins-speaker" class="mono"></span>
        </div>
        <p id="ins-quote" class="quote-text"></p>
      </div>
    </section>
  </main>
</div>

<script id="arch-blueprint" type="application/json">${safeBlueprintJson}</script>
<script>
(function() {
  var INSPECTOR = ${safeInspectorJson};
  var initialId = ${JSON.stringify(initialSelectedId)};

  var panelGcp = document.getElementById('panel-gcp');
  var panelWorkflow = document.getElementById('panel-workflow');
  var buttons = document.querySelectorAll('.seg-btn');

  function setView(view) {
    buttons.forEach(function(btn) {
      btn.classList.toggle('active', btn.getAttribute('data-view') === view);
    });
    if (view === 'gcp') {
      panelGcp.classList.remove('hidden');
      panelWorkflow.classList.add('hidden');
    } else if (view === 'workflow') {
      panelGcp.classList.add('hidden');
      panelWorkflow.classList.remove('hidden');
    } else {
      panelGcp.classList.remove('hidden');
      panelWorkflow.classList.remove('hidden');
    }
  }

  buttons.forEach(function(btn) {
    btn.addEventListener('click', function() {
      setView(btn.getAttribute('data-view'));
    });
  });

  function selectNode(nodeId) {
    var rec = INSPECTOR[nodeId];
    if (!rec) return;

    document.querySelectorAll('.arch-node').forEach(function(el) {
      el.classList.toggle('is-selected', el.getAttribute('data-node-id') === nodeId);
    });

    document.getElementById('ins-title').textContent = rec.title;
    document.getElementById('ins-badge').textContent = rec.kindLabel;
    document.getElementById('ins-desc').textContent = rec.description;
    document.getElementById('ins-speaker').textContent = rec.speaker + ' · ' + rec.timestamp;
    document.getElementById('ins-quote').textContent = '“' + rec.quote + '”';

    var newBadge = document.getElementById('ins-new');
    newBadge.classList.toggle('hidden', !rec.isNew);

    var toolsEl = document.getElementById('ins-tools');
    toolsEl.innerHTML = '';
    if (rec.model) {
      var m = document.createElement('span');
      m.className = 'tool-tag mono';
      m.style.background = '#ECFDF5';
      m.style.borderColor = '#A7F3D0';
      m.style.color = '#047857';
      m.textContent = 'model: ' + rec.model;
      toolsEl.appendChild(m);
    }
    if (Array.isArray(rec.tools)) {
      rec.tools.forEach(function(t) {
        var chip = document.createElement('span');
        chip.className = 'tool-tag mono';
        chip.textContent = t + '()';
        toolsEl.appendChild(chip);
      });
    }
    if (rec.note) {
      var n = document.createElement('span');
      n.className = 'tool-tag';
      n.style.background = '#FFFBEB';
      n.style.borderColor = '#FDE68A';
      n.style.color = '#92400E';
      n.textContent = rec.note;
      toolsEl.appendChild(n);
    }

    var heldEl = document.getElementById('ins-held');
    if (rec.heldBack) {
      heldEl.textContent = rec.heldBack;
      heldEl.classList.remove('hidden');
    } else {
      heldEl.classList.add('hidden');
    }
  }

  document.querySelectorAll('.arch-node').forEach(function(node) {
    node.addEventListener('click', function() {
      selectNode(node.getAttribute('data-node-id'));
    });
    node.addEventListener('keydown', function(ev) {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        selectNode(node.getAttribute('data-node-id'));
      }
    });
  });

  selectNode(initialId);
})();
</script>
</body>
</html>`;
}

export async function buildArchitectureArtifact(opts: {
  session: SessionState;
  latestArtifact?: ArtifactVersion;
  anchor: AudioAnchor;
  deltaSummary: string[];
  signal?: AbortSignal;
}): Promise<ArchBuildOutput> {
  const prevBlueprint = extractPreviousBlueprint(opts.latestArtifact);
  const rawFallbackBlueprint = buildFallbackBlueprint(
    opts.session,
    prevBlueprint,
    opts.anchor,
    opts.deltaSummary,
  );
  const fallbackBlueprint = enforceBlueprintInvariants(
    rawFallbackBlueprint,
    opts.session,
    rawFallbackBlueprint,
    prevBlueprint,
    opts.anchor,
    opts.deltaSummary,
  );

  if (isGeminiConfigured()) {
    const geminiBlueprint = await generateBlueprintWithGemini({
      session: opts.session,
      prev: prevBlueprint,
      baseline: fallbackBlueprint,
      anchor: opts.anchor,
      deltaSummary: opts.deltaSummary,
      signal: opts.signal,
    });
    if (geminiBlueprint) {
      const enforcedGeminiBlueprint = enforceBlueprintInvariants(
        geminiBlueprint,
        opts.session,
        fallbackBlueprint,
        prevBlueprint,
        opts.anchor,
        opts.deltaSummary,
      );
      return {
        html: renderArchitectureHtml(enforcedGeminiBlueprint),
        sections: { blueprint: JSON.stringify(enforcedGeminiBlueprint) },
        summary: enforcedGeminiBlueprint.summary,
        patchNote: enforcedGeminiBlueprint.patchNote,
        engine: 'gemini',
      };
    }
  }

  return {
    html: renderArchitectureHtml(fallbackBlueprint),
    sections: { blueprint: JSON.stringify(fallbackBlueprint) },
    summary: fallbackBlueprint.summary,
    patchNote: fallbackBlueprint.patchNote,
    engine: 'fallback',
  };
}
