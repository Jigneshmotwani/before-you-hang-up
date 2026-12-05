import type {
  AudioAnchor,
  ContradictionItem,
  SpecItem,
  TranscriptSegment,
} from '../../shared/types.js';
import { generateTextWithTimeout, getModels, isGeminiConfigured } from './geminiClient.js';

export interface DetectContradictionOptions {
  segment: TranscriptSegment;
  existingSpecs: SpecItem[];
  existingContradictions: ContradictionItem[];
  epoch?: number;
}

interface GeminiContradictionResponse {
  hasContradiction?: boolean;
  priorSpecId?: string;
  title?: string;
  explanation?: string;
  severity?: 'high' | 'medium';
  chosenPath?: string;
}

const CONTRADICTION_SYSTEM_PROMPT = `You are a dedicated Real-Time Contradiction Catcher on a live Forward Deployed Engineer (FDE) discovery call.
Your ONLY job is to compare the latest utterance against EVERY prior grounded specification in the session ledger — including constraints stated minutes earlier — and detect genuine policy, guardrail, autonomy, approval, threshold, compliance, or scope contradictions.

Return ONLY valid JSON matching this exact schema:
{
  "hasContradiction": boolean,
  "priorSpecId": "exact id of the conflicting prior spec from the ledger, or empty string if none",
  "title": "Short 4-8 word contradiction headline",
  "explanation": "1-2 concise sentences contrasting the earlier rule with the new statement",
  "severity": "high" | "medium",
  "chosenPath": "1 concise sentence explaining the safe, non-blocking default the prototype took while awaiting human confirmation"
}

STRICT RULES:
1. DO catch direct reversals or conflicts against earlier hard constraints:
   - Human-in-the-loop vs auto-action (e.g., "AI must never reject a claim on its own" vs "auto-decline >90% fraud")
   - Communication guardrails (e.g., "agent must never message customers itself" vs "just WhatsApp the customer straight away")
   - Autonomous rerouting/dispatch vs manual dispatcher approval
   - Clinical/safety guardrails (e.g., "must never give medical advice" vs "tell them which pharmacy medicine to buy")
   - Conflicting financial/SLA thresholds (e.g., "manual CFO sign-off > $10k with zero exceptions" vs "auto-approve up to $25k")
   - Any custom contradiction introduced during live roleplay (e.g., data residency, auth, access control, budget, scope reversals)
2. DO NOT flag normal refinements (e.g., clarifying "five working days" vs calendar days), additive features, open questions, or small talk.
3. Always populate "chosenPath" with a concrete, safe, non-blocking engineering decision (e.g., "Held back auto-decline behind a disabled toggle pending human confirmation") so the live prototype keeps building smoothly without blocking.
4. "priorSpecId" MUST match an exact [id] from the Prior Grounded Specs list when hasContradiction is true.`;

function buildAnchor(segment: TranscriptSegment): AudioAnchor {
  return {
    utteranceId: segment.id,
    speaker: segment.speaker,
    speakerName: segment.speakerName,
    quote: segment.text,
    startMs: segment.startMs,
    endMs: segment.endMs,
  };
}

function isDuplicateContradiction(
  existing: ContradictionItem[],
  priorSpec: SpecItem,
  segment: TranscriptSegment,
): boolean {
  return existing.some(
    (c) =>
      c.id === `contra-${priorSpec.id}-${segment.id}` ||
      (c.anchorA.utteranceId === priorSpec.anchor.utteranceId &&
        c.anchorB.utteranceId === segment.id) ||
      c.anchorB.utteranceId === segment.id,
  );
}

function heuristicDetectContradiction(
  segment: TranscriptSegment,
  groundedSpecs: SpecItem[],
  existingContradictions: ContradictionItem[],
  epoch: number,
): ContradictionItem | null {
  const text = segment.text.toLowerCase();
  const anchorB = buildAnchor(segment);

  const findPrior = (matcher: (haystack: string) => boolean): SpecItem | undefined =>
    groundedSpecs.find((s) => {
      const hay = `${s.title} ${s.detail} ${s.anchor.quote}`.toLowerCase();
      return matcher(hay);
    });

  // 1. Kestrel Insurance: "AI must never reject a claim on its own" vs "auto-decline >90% fraud"
  if (
    text.includes('auto-decline') ||
    text.includes('auto decline') ||
    text.includes('automatically decline') ||
    text.includes('automatically reject') ||
    (text.includes('ninety percent') && text.includes('close the claim')) ||
    (text.includes('90%') && text.includes('decline'))
  ) {
    const prior = findPrior(
      (h) =>
        h.includes('never reject') ||
        h.includes('human decides') ||
        h.includes('only recommend') ||
        h.includes('every denial'),
    );
    if (prior && !isDuplicateContradiction(existingContradictions, prior, segment)) {
      return {
        id: `contra-${prior.id}-${segment.id}`,
        title: 'Autonomy Conflict: Human-Only Denials vs Auto-Decline >90% Fraud',
        explanation:
          'Earlier the client mandated that the AI must never reject a claim on its own and a human decides every denial, which directly conflicts with auto-declining claims above 90% fraud confidence.',
        severity: 'high',
        anchorA: prior.anchor,
        anchorB,
        resolved: false,
        chosenPath:
          'Held back auto-decline behind a disabled toggle pending human confirmation and routed >90% fraud into a "Likely fraud" one-click human lane.',
        epoch,
        createdAt: Date.now(),
      };
    }
  }

  // 2. Chillpath Cold Chain (Comms): "never message customers by itself" vs "WhatsApp the customer straight away"
  if (
    text.includes('whatsapp') ||
    text.includes('message the customer') ||
    text.includes('text the customer') ||
    text.includes('notify the customer directly') ||
    (text.includes('customer') && text.includes('straight away'))
  ) {
    const prior = findPrior(
      (h) =>
        h.includes('never message') ||
        h.includes('through my dispatchers') ||
        h.includes('all customer contact') ||
        h.includes('never contact'),
    );
    if (prior && !isDuplicateContradiction(existingContradictions, prior, segment)) {
      return {
        id: `contra-${prior.id}-${segment.id}`,
        title: 'Comms Guardrail Conflict: Dispatcher-Only Contact vs Auto-WhatsApp',
        explanation:
          'Earlier the client stated the agent must never message customers by itself and all contact goes through dispatchers, which conflicts with automatically sending WhatsApp delay alerts straight away.',
        severity: 'high',
        anchorA: prior.anchor,
        anchorB,
        resolved: false,
        chosenPath:
          'Held back direct WhatsApp sending behind a disabled guardrail; the Comms agent drafts the delay message for one-tap dispatcher send.',
        epoch,
        createdAt: Date.now(),
      };
    }
  }

  // 3. Chillpath Cold Chain (Auto-reroute / approval rule variation)
  if (
    text.includes('auto-reroute') ||
    text.includes('auto reroute') ||
    text.includes('reroute automatically') ||
    (text.includes('reroute') && text.includes('without dispatch'))
  ) {
    const prior = findPrior(
      (h) =>
        h.includes('dispatch approves') ||
        h.includes('one button to approve') ||
        h.includes('it suggests') ||
        h.includes('human dispatcher'),
    );
    if (prior && !isDuplicateContradiction(existingContradictions, prior, segment)) {
      return {
        id: `contra-${prior.id}-${segment.id}`,
        title: 'Dispatch Autonomy Conflict: Manual Approval vs Auto-Reroute',
        explanation:
          'Earlier the client required dispatchers to approve every swap plan before routing drivers, which conflicts with automatically rerouting vans without dispatcher sign-off.',
        severity: 'high',
        anchorA: prior.anchor,
        anchorB,
        resolved: false,
        chosenPath:
          'Held back automatic rerouting behind a disabled toggle; cargo swap plans remain one-tap dispatcher approved.',
        epoch,
        createdAt: Date.now(),
      };
    }
  }

  // 4. Northpoint Clinics: "never give medical advice" vs "tell them which medicine to buy at the pharmacy"
  if (
    text.includes('medicine to buy') ||
    text.includes('which medicine') ||
    text.includes('pharmacy') ||
    text.includes('suggest medicine') ||
    text.includes('recommend medicine') ||
    text.includes('prescribe')
  ) {
    const prior = findPrior(
      (h) =>
        h.includes('never give medical advice') ||
        h.includes('no medical advice') ||
        h.includes('collects information') ||
        h.includes('diagnosis is the doctor'),
    );
    if (prior && !isDuplicateContradiction(existingContradictions, prior, segment)) {
      return {
        id: `contra-${prior.id}-${segment.id}`,
        title: 'Clinical Guardrail Conflict: No Medical Advice vs Pharmacy Suggestions',
        explanation:
          'Earlier Dr. Farah required that the assistant must never give medical advice and only collect intake information, which conflicts with recommending pharmacy medicine for colds.',
        severity: 'high',
        anchorA: prior.anchor,
        anchorB,
        resolved: false,
        chosenPath:
          'Kept the Model Armor medical-advice guardrail enabled, held back pharmacy recommendations, and surfaced a human Pharmacist Fast Lane option.',
        epoch,
        createdAt: Date.now(),
      };
    }
  }

  // 5. Legacy Apex fallback: "$10k manual CFO sign-off" vs "$25k zero-touch auto-approval"
  if (
    text.includes('twenty-five thousand') ||
    text.includes('25,000') ||
    text.includes('$25k') ||
    text.includes('auto-approval') ||
    text.includes('auto-approve')
  ) {
    const prior = findPrior(
      (h) =>
        h.includes('10,000') ||
        h.includes('$10k') ||
        h.includes('cfo') ||
        h.includes('zero exceptions'),
    );
    if (prior && !isDuplicateContradiction(existingContradictions, prior, segment)) {
      return {
        id: `contra-${prior.id}-${segment.id}`,
        title: 'Approval Threshold Conflict: $10k Manual CFO vs $25k Auto-Approve',
        explanation:
          'Earlier the client required manual CFO sign-off for every invoice above $10,000 with zero exceptions, which conflicts with zero-touch auto-approval up to $25,000.',
        severity: 'high',
        anchorA: prior.anchor,
        anchorB,
        resolved: false,
        chosenPath:
          'Held back $25k zero-touch auto-approval behind a disabled CFO policy toggle pending audit sign-off.',
        epoch,
        createdAt: Date.now(),
      };
    }
  }

  return null;
}

/**
 * Dedicated asynchronous Contradiction Catcher agent.
 * Runs in parallel with prototype builds (NEVER blocks UI/artifact lanes).
 */
export async function detectContradiction(
  opts: DetectContradictionOptions,
): Promise<ContradictionItem | null> {
  const { segment, existingSpecs, existingContradictions } = opts;

  if (segment.speaker === 'engineer') return null;
  if (segment.tag === 'no-op' || segment.tag === 'show' || segment.tag === 'refine') return null;
  if (segment.text.trim().length < 15) return null;

  const groundedSpecs = existingSpecs.filter(
    (s) => s.status === 'grounded' && s.anchor.utteranceId !== segment.id,
  );
  if (groundedSpecs.length === 0) return null;

  const epoch =
    opts.epoch ??
    groundedSpecs.reduce((max, s) => (s.epoch > max ? s.epoch : max), 0) + 1;

  if (isGeminiConfigured()) {
    const ledgerText = groundedSpecs
      .map(
        (s) =>
          `- [${s.id}] (${s.category}, ${Math.round(s.anchor.startMs / 1000)}s) ${s.title}: ${s.detail} | quote: "${s.anchor.quote}"`,
      )
      .join('\n');

    const priorContraText =
      existingContradictions.length > 0
        ? existingContradictions
            .map((c) => `- ${c.title} (utterance ${c.anchorA.utteranceId} vs ${c.anchorB.utteranceId})`)
            .join('\n')
        : '(none)';

    const prompt = `Prior Grounded Specs:
${ledgerText}

Already Flagged Contradictions (do not repeat):
${priorContraText}

Latest Utterance (${segment.speakerName}, ${Math.round(segment.startMs / 1000)}s, id=${segment.id}):
"${segment.text}"`;

    const raw = await generateTextWithTimeout({
      model: getModels().fast,
      systemInstruction: CONTRADICTION_SYSTEM_PROMPT,
      prompt,
      jsonMode: true,
      temperature: 0.1,
      timeoutMs: 10_000,
    });

    if (raw) {
      try {
        const parsed = JSON.parse(raw) as GeminiContradictionResponse;
        if (parsed.hasContradiction && parsed.priorSpecId) {
          const prior = groundedSpecs.find((s) => s.id === parsed.priorSpecId);
          if (prior && !isDuplicateContradiction(existingContradictions, prior, segment)) {
            return {
              id: `contra-${prior.id}-${segment.id}`,
              title: parsed.title?.trim() || 'Policy Contradiction Detected',
              explanation:
                parsed.explanation?.trim() ||
                `New statement conflicts with earlier requirement: "${prior.title}".`,
              severity: parsed.severity === 'medium' ? 'medium' : 'high',
              anchorA: prior.anchor,
              anchorB: buildAnchor(segment),
              resolved: false,
              chosenPath:
                parsed.chosenPath?.trim() ||
                'Held back the conflicting automation behind a disabled guardrail toggle pending human confirmation.',
              epoch,
              createdAt: Date.now(),
            };
          }
        }
        // If Gemini explicitly answered hasContradiction=false, still allow deterministic
        // safety net only when utterance carries an explicit contradiction tag.
        if (segment.tag !== 'contradiction') {
          return null;
        }
      } catch {
        // Fall through to deterministic detector
      }
    }
  }

  return heuristicDetectContradiction(segment, groundedSpecs, existingContradictions, epoch);
}
