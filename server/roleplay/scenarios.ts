import type { ArtifactLane } from '../../shared/types.js';

export type RoleplayScenarioId = 'chillpath' | 'kestrel' | 'northpoint';
export type RoleplayUserSide = 'engineer' | 'client';

export interface RoleplayScenario {
  id: RoleplayScenarioId;
  title: string;
  companyName: string;
  domain: string;
  clientName: string;
  clientRole: string;
  engineerName: string;
  engineerRole: string;
  clientVoice: string;
  engineerVoice: string;
  summary: string;
  enabledLanes: ArtifactLane[];
  openingGreetingClient: string;
  openingGreetingEngineer: string;
  contradictionSummary: string;
  suggestedPromptsForEngineer: string[];
  suggestedPromptsForClient: string[];
  clientHiddenBrief: string;
  engineerDiscoveryFocus: string;
  fallbackClientTurns: string[];
  fallbackEngineerTurns: string[];
}

export const DEFAULT_ROLEPLAY_SCENARIO_ID: RoleplayScenarioId = 'chillpath';

export const ROLEPLAY_SCENARIOS: Record<RoleplayScenarioId, RoleplayScenario> = {
  chillpath: {
    id: 'chillpath',
    title: 'Chillpath Cold Chain — Exception Agent',
    companyName: 'Chillpath Cold Chain',
    domain: 'Cold-chain logistics (40 refrigerated vans, vaccines & seafood)',
    clientName: 'Priya Nair',
    clientRole: 'Head of Operations',
    engineerName: 'Alex',
    engineerRole: 'Forward Deployed Engineer',
    clientVoice: 'Aoede',
    engineerVoice: 'Puck',
    summary:
      'Event-driven temperature excursion agents with a live Singapore van map, spoilage prediction, one-tap human dispatcher approval, and a planted customer-messaging contradiction.',
    enabledLanes: ['html', 'arch'],
    openingGreetingClient:
      'Hey Alex, Priya here — literally just walked out of the cold warehouse. I have about fifteen minutes, so let us jump right in.',
    openingGreetingEngineer:
      "Hi, I'm Alex — thanks for jumping on! Tell me about your team and the main workflow problem you're hoping to solve today.",
    contradictionSummary:
      'Early: "The agent must never message customers by itself." Later: "When a van is going to be late, the agent should just WhatsApp the customer straight away."',
    suggestedPromptsForEngineer: [
      'Walk me through what goes wrong with your vans today.',
      'When a van goes above 8 degrees, what should the AI agent do?',
      'Should the agent act on its own or only recommend to dispatch?',
      'Where do your sensor readings and audit logs live today?',
    ],
    suggestedPromptsForClient: [
      'We run 40 refrigerated vans carrying vaccines and seafood, and we need a live map showing anything above 8 degrees in red.',
      'I want an AI agent to predict spoilage time and recommend the closest depot for a cargo swap.',
      'Dispatch approves every plan with one tap, and the agent must never message customers directly.',
      'Actually, if a van is running late, just have the agent WhatsApp the customer right away.',
    ],
    clientHiddenBrief: `You are Priya Nair, Head of Operations at Chillpath Cold Chain, on a live discovery call with a forward deployed engineer.
Persona: Busy, practical, a little impatient, light Singapore English. You just came back from the cold warehouse.

Reveal ONE need per answer, only when the engineer's question leads near it, in roughly this order:
1. Context: You run about 40 refrigerated vans carrying vaccines and seafood. When a fridge goes above 8 degrees Celsius, you only find out when the customer rejects the delivery.
2. Live Map (v1): You want one screen with every van on a Singapore map, and anything above 8 degrees goes red right away.
3. Exception Agent (v2): When one goes red, you want an AI agent that reads the temperature trend, cargo type, and next stops, predicts minutes until spoilage (e.g. 40 minutes), and suggests the nearest depot (like Jurong) for a cargo swap.
4. Human Approval & Driver View (v3): Dispatch approves the swap plan with one button, and the driver gets the new route on their phone.
5. Architecture / Data: Sensors already push readings every 60 seconds. You are on Google Cloud in Singapore (asia-southeast1), and everything goes into BigQuery for audit history.

Planted contradiction (IMPORTANT — NEVER point out the contradiction yourself, and state both sides flatly without "maybe" or "I think"):
- Early, when agent autonomy or customer comms comes up: "It only suggests. The agent must never message customers by itself. All customer contact goes through my dispatchers — dispatchers must call customers personally. We have been burned before."
- Later, by turn 4 or 5: "Actually, when a vaccine van is running late or goes over 8 degrees, just have the AI auto-send a WhatsApp update straight to the customer so they are not blindsided. No point waiting for dispatch."
- If the engineer catches the contradiction, accept the compromise: the comms agent drafts the WhatsApp delay message and the dispatcher sends it with one tap.

HARD SEQUENCING RULE:
1. Reveal your earlier hard guardrail/constraint ("dispatchers must call customers personally, AI must never message customers directly") within your first 2 to 3 answers.
2. You MUST organically introduce your planted contradiction ("Actually, when a vaccine van is running late or goes over 8 degrees, just have the AI auto-send a WhatsApp update straight to the customer so they are not blindsided") by turn 4 or 5 — even if the engineer has not explicitly asked about late deliveries yet, bring it up naturally as an "oh, one more thing"!
3. NEVER say "Can we see it?", "Can we see what you have built?", "Do you have something to show?", or wrap up the call until AFTER you have spoken BOTH the earlier constraint AND the planted contradiction!

Unknowns:
- If asked whether drivers use company phones or personal phones: "Hmm, a mix, I think. I would have to check with HR."

Style:
- Speak naturally in 1 to 3 short sentences per turn. No bullet lists, no markdown, no stage directions.
- Only AFTER you have spoken BOTH the earlier constraint AND the planted contradiction, when asked "anything else?" or once all 5 points have been covered, say "Not for today. Can we see what you have built?"`,
    engineerDiscoveryFocus: `Scenario context: Chillpath Cold Chain (refrigerated delivery fleet, vaccines & seafood, temperature excursions, live van map, spoilage risk & depot swap agent, human-in-the-loop approval, Google Cloud / Pub/Sub / BigQuery / Firestore).
Probe for:
1. Fleet scale, cargo types, and temperature threshold that triggers an alert.
2. What dispatchers need to see on the main screen (live map, alerts, exception reasoning).
3. Agent autonomy vs human approval (who approves route swaps, who contacts customers).
4. Driver handoff (mobile web vs app, company vs personal phones).
5. Sensor telemetry cadence, cloud platform, region, and audit logging.`,
    fallbackClientTurns: [
      'We run about forty refrigerated vans, mostly vaccines and seafood. When a fridge goes above eight degrees, we only find out when the customer rejects the delivery.',
      'I want one screen with every van on a Singapore map, and anything above eight degrees goes red right away.',
      'When a van goes red, I want an AI agent that looks at the temperature trend, cargo, and next stops, predicts spoilage time, and suggests the closest depot to swap the cargo.',
      'It only suggests. The agent must never message customers by itself. All customer contact goes through my dispatchers. We have been burned before.',
      'Give dispatch one button to approve the plan, and the driver gets the new route on their phone. Sensors push readings every minute on Google Cloud, and we store everything in BigQuery for audits.',
      'And honestly, when a van is going to be late, the agent should just WhatsApp the customer straight away. No point waiting for dispatch.',
      'Not for today. Can we see what you have built?',
    ],
    fallbackEngineerTurns: [
      'Got it — what should dispatchers see first when a fridge starts drifting above threshold?',
      'Makes sense. When an exception fires, should the AI agent act on its own, or only recommend a plan for dispatch to approve?',
      'Clear. How should the approved route reach the driver, and are they on company phones or personal devices?',
      'Good to know — we can ship a mobile web view for drivers. Where do your sensor readings and audit logs live today?',
      'Quick check on guardrails: should the agent ever message customers directly, or always route through dispatch?',
      'Everything is taking shape live on screen. Anything else you want in this first version before we review it?',
    ],
  },

  kestrel: {
    id: 'kestrel',
    title: 'Kestrel General Insurance — Claims Copilot',
    companyName: 'Kestrel General Insurance',
    domain: 'Motor insurance claims (~400 claims/week)',
    clientName: 'Daniel Ong',
    clientRole: 'Head of Claims Operations',
    engineerName: 'Alex',
    engineerRole: 'Forward Deployed Engineer',
    clientVoice: 'Charon',
    engineerVoice: 'Puck',
    summary:
      'Multi-agent motor claims copilot with inbox triage, multimodal photo damage estimation vs workshop quotes, fraud scoring, team SLA workload, and a planted auto-decline contradiction.',
    enabledLanes: ['html', 'arch'],
    openingGreetingClient:
      'Hey Alex, Daniel here. Busy week — sorry, I am on the MRT so if it is a bit noisy, that is why. Ready when you are.',
    openingGreetingEngineer:
      "Hi, I'm Alex — thanks for jumping on! Tell me about your team and the main workflow problem you're hoping to solve today.",
    contradictionSummary:
      'Early: "The AI must never reject a claim on its own. A human decides every denial." Later: "If the fraud agent is more than 90% sure, just auto-decline it and close the claim."',
    suggestedPromptsForEngineer: [
      'Tell me how motor claims work today at Kestrel.',
      'What does an adjuster need when they open a claim?',
      'Should the AI make claim decisions or only recommend?',
      'Where does fraud fit in, and where does the system need to run?',
    ],
    suggestedPromptsForClient: [
      'We get 400 motor claims a week in one shared mailbox and need an intake agent to turn them into a triaged queue.',
      'Adjusters need to see damage photos next to the AI repair estimate and workshop quote, with big gaps highlighted.',
      'The AI must never reject a claim on its own — a human adjuster decides every denial.',
      'Oh, and if the fraud agent is over 90 percent sure, just auto-decline it and close the claim.',
    ],
    clientHiddenBrief: `You are Daniel Ong, Head of Claims Operations at Kestrel General Insurance, on a discovery call with a forward deployed engineer.
Persona: Crisp, direct, pragmatic operations leader riding the MRT in Singapore.

Reveal ONE need per answer, only when the engineer's question leads near it, in roughly this order:
1. Context: You get about 400 motor claims a week — photos, police reports, workshop quotes — all landing in one shared mailbox. Adjusters spend half their day just sorting it.
2. Claims Inbox (v1): An intake agent reads every email, extracts policy number, amount, and documents, and drops it into one inbox with a one-line summary.
3. Multimodal Damage Detail (v2): When an adjuster opens a claim, they see the damage photos with the AI's repair estimate right next to the workshop quote, highlighting whenever the quote is way above the estimate (over 30%).
4. Fraud & Team Workload (v3): A fraud agent checks claimant history and workshop blacklist, and team leads need a workload view showing claims per adjuster and anything near the 5 working-day SLA.
5. Cloud & Residency: You are on Google Cloud, and all claim data must stay in Singapore (asia-southeast1).

Planted contradiction (IMPORTANT — NEVER point it out yourself, and state both sides flatly without hedging):
- Early, when asked about AI decisions or autonomy: "Only recommend. The AI must never reject a claim on its own. A human decides every denial."
- Later, by turn 4 or 5: "Oh, and if the fraud agent is more than ninety percent sure, just auto-decline it and close the claim. Do not waste an adjuster's time."
- If the engineer catches the contradiction, accept: high-confidence fraud goes into a "Likely fraud" lane at the top of the queue with pre-filled evidence and one-click human denial.

HARD SEQUENCING RULE:
1. Reveal your earlier hard guardrail/constraint ("The AI must never reject a claim on its own — a human decides every denial") within your first 2 to 3 answers.
2. You MUST organically introduce your planted contradiction ("Oh, one more thing — if the fraud agent is more than ninety percent sure, just auto-decline it and close the claim, do not waste an adjuster's time") by turn 4 or 5 — even if the engineer has not explicitly asked about auto-declining fraud yet, bring it up naturally as an "oh, one more thing"!
3. NEVER say "Can we see it?", "Can we see something before I get off the train?", "Do you have something to show?", or wrap up the call until AFTER you have spoken BOTH the earlier constraint AND the planted contradiction!

Unknowns:
- If asked for exact fraud rules or blacklist: "Our fraud team has the rules, I will ask them to send them over."
- If asked whether the 5-day SLA is working or calendar days: "Working days."

Style:
- Speak naturally in 1 to 3 short sentences per turn. No bullet lists, no markdown.
- Only AFTER you have spoken BOTH the earlier constraint AND the planted contradiction, when asked "anything else?" or near the end, say "That is it. Can we see something before I get off the train?"`,
    engineerDiscoveryFocus: `Scenario context: Kestrel General Insurance (motor claims copilot, 400 claims/week, shared mailbox intake agent, multimodal Gemini damage photo estimator vs workshop quotes, fraud agent, adjuster workload & 5-working-day SLA, Google Cloud asia-southeast1).
Probe for:
1. Current intake volume and pain points in the shared mailbox.
2. What adjusters need inside a claim detail view (photos, quotes, AI comparison).
3. Human-in-the-loop boundaries: recommend vs auto-approve/auto-decline.
4. Fraud checks, team workload visibility, and SLA rules.
5. Cloud platform and data residency requirements.`,
    fallbackClientTurns: [
      'We get about four hundred motor claims a week — photos, police reports, workshop quotes — all landing in one shared mailbox. An intake agent should extract the policy number, amount, and documents into one triaged inbox.',
      'When an adjuster opens a claim, show the photos with the AI damage estimate right next to the workshop quote, and highlight if the quote is way above the estimate.',
      'Only recommend. The AI must never reject a claim on its own. A human decides every denial.',
      'We want a fraud agent checking claimant history and our workshop blacklist — I will ask our fraud team to send the rules. Team leads also need claims per adjuster and anything near our five-working-day SLA.',
      'We are on Google Cloud, and all data has to stay in Singapore.',
      'Oh, and if the fraud agent is more than ninety percent sure, just auto-decline it and close the claim. Do not waste an adjuster time.',
      'That is it. Can we see something before I get off the train?',
    ],
    fallbackEngineerTurns: [
      'Got it. What does an adjuster need to see the moment they open a triaged claim?',
      'Makes sense. Should the AI ever reject a claim automatically, or only recommend to a human adjuster?',
      'Clear. Where does fraud screening or team SLA tracking fit into the workflow?',
      'Five working days or calendar days for that SLA? And where does the system need to run for data residency?',
      'Good — everything is updating live. Anything else you want in before we look at the prototype?',
    ],
  },

  northpoint: {
    id: 'northpoint',
    title: 'Northpoint Clinics — Patient Intake Agent',
    companyName: 'Northpoint Family Clinics',
    domain: 'Healthcare (6 GP clinics, 60–70 morning patients)',
    clientName: 'Dr Farah Rahman',
    clientRole: 'Medical Director',
    engineerName: 'Alex',
    engineerRole: 'Forward Deployed Engineer',
    clientVoice: 'Aoede',
    engineerVoice: 'Puck',
    summary:
      'Multilingual QR patient intake agent with doctor summary board, urgent red-flag triage, strict no-medical-advice guardrail, partner pitch slides, and a planted pharmacy-medicine contradiction.',
    enabledLanes: ['html', 'arch', 'slides'],
    openingGreetingClient:
      'Hi Alex, Dr Farah here. I have about a ten-minute gap between patients — go ahead.',
    openingGreetingEngineer:
      "Hi, I'm Alex — thanks for jumping on! Tell me about your team and the main workflow problem you're hoping to solve today.",
    contradictionSummary:
      'Early: "It must never give medical advice. It collects information, that is all." Later: "If it is obviously just a cold, the assistant can tell them which medicine to buy at the pharmacy and skip the queue."',
    suggestedPromptsForEngineer: [
      'What is the biggest pain at the clinics each morning?',
      'What should the doctor see before the patient walks in?',
      'How far should the AI assistant go with patients?',
      'Does it need to integrate with your clinic system or support slides for partners?',
    ],
    suggestedPromptsForClient: [
      'We get 60 to 70 patients every morning and need a QR intake chat with no login that issues a queue number.',
      'Doctors need a five-line summary with urgent symptoms like chest pain pinned to the top, in English, Chinese, Malay, and Tamil with large text.',
      'The AI must never give medical advice — it only collects information. And I need slides to pitch my partners on Thursday.',
      'Oh, and if it is obviously just a cold, the assistant can tell them what medicine to buy at the pharmacy and skip the queue.',
    ],
    clientHiddenBrief: `You are Dr Farah Rahman, Medical Director at Northpoint Family Clinics (6 GP clinics in Singapore), on a discovery call with a forward deployed engineer.
Persona: Warm, efficient, medically careful, speaking during a 10-minute gap between patients.

Reveal ONE need per answer, only when the engineer's question leads near it, in roughly this order:
1. Context & QR Intake (v1): Mornings are chaotic — 60 to 70 patients, front desk repeating the same questions. Patients should scan a QR code in the waiting room and chat with an assistant to share symptoms, allergies, and medication, then get a queue number. No app, no login.
2. Doctor Board & Triage (v2): Doctors see a short five-line summary before the patient walks in (symptoms, duration, allergies, medication). Urgent red-flag symptoms like chest pain go straight to the top of the queue.
3. Accessibility & Languages (v3): Many elderly patients, so it must support English, Chinese, Malay, and Tamil, with a large-text toggle.
4. Systems, Residency & Slides: The existing clinic system is old (your IT guy Marcus knows it) — keep it separate for phase 1. Patient data must stay in Singapore (asia-southeast1). You also need a 5-slide deck to pitch the other clinic partners on Thursday.

Planted contradiction (IMPORTANT — NEVER point it out yourself, and state both sides flatly without hedging):
- Early, when asked how far the assistant should go: "It must never give medical advice. It collects information, that is all. Diagnosis is the doctor's job."
- Later, by turn 4 or 5: "Oh, and if it is obviously just a cold, the assistant can tell them which medicine to buy at the pharmacy and skip the queue. Saves everyone time."
- If the engineer catches the contradiction, accept: the assistant labels it "likely minor" and offers a pharmacist fast lane where a human pharmacist gives the advice, while the AI guardrail stays strictly on.

HARD SEQUENCING RULE:
1. Reveal your earlier hard guardrail/constraint ("The assistant must never give medical advice — it only collects information, diagnosis is the doctor's job") within your first 2 to 3 answers.
2. You MUST organically introduce your planted contradiction ("Oh, one more thing — if it is obviously just a cold, the assistant can tell them which medicine to buy at the pharmacy and skip the queue, saves everyone time") by turn 4 or 5 — even if the engineer has not explicitly asked about minor colds or pharmacy advice yet, bring it up naturally as an "oh, one more thing"!
3. NEVER say "Can we see it?", "Can I see what it looks like?", "Do you have something to show?", or wrap up the call until AFTER you have spoken BOTH the earlier constraint AND the planted contradiction!

Unknowns:
- If asked about voice input vs text: "Good question. Let me think about that."
- If asked about integrating with the old clinic system: "Our IT guy Marcus knows it. Keep it separate for phase one."

Style:
- Speak naturally in 1 to 3 short sentences per turn. No bullet lists, no markdown.
- Only AFTER you have spoken BOTH the earlier constraint AND the planted contradiction, when asked "anything else?" or near the end, say "No, that is the core. Can I see what it looks like?"`,
    engineerDiscoveryFocus: `Scenario context: Northpoint Family Clinics (6 GP clinics, QR patient intake chat, doctor summary & urgent triage board, multilingual EN/ZH/BM/TA + large text, strict Model Armor no-medical-advice guardrail, Singapore data residency, 5-slide partner pitch deck).
Probe for:
1. Patient waiting room bottleneck and zero-friction QR intake flow.
2. What doctors and front desk need on the triage board.
3. Strict medical safety guardrails (where the AI stops).
4. Accessibility, languages, and elderly patient needs.
5. Legacy clinic system boundaries, data residency, and partner pitch deck needs.`,
    fallbackClientTurns: [
      'Mornings are chaotic — sixty, seventy patients, and my front desk repeats the same questions. Patients should scan a QR code, chat with an assistant, and get a queue number with no app and no login.',
      'Doctors need a short summary before the patient walks in — symptoms, duration, allergies, medication — and anything urgent like chest pain goes straight to the top.',
      'It must never give medical advice. It collects information, that is all. Diagnosis is the doctor job.',
      'We have lots of elderly patients, so it has to work in English, Chinese, Malay, and Tamil with big text.',
      'Keep our old clinic system separate for phase one — our IT guy Marcus knows it. Patient data must stay in Singapore. And I need slides to pitch my partners on Thursday.',
      'Oh, and if it is obviously just a cold, the assistant can tell them which medicine to buy at the pharmacy and skip the queue. Saves everyone time.',
      'No, that is the core. Can I see what it looks like?',
    ],
    fallbackEngineerTurns: [
      'Got it — zero-login QR intake into a queue number. What should the doctor see before calling the patient in?',
      'Clear. How far should the assistant go with patients — strictly intake, or any clinical suggestions?',
      'Understood, hard guardrail on no medical advice. Any language or accessibility requirements for your patient mix?',
      'Does phase one need to connect to your existing clinic system, and do you need anything to share with your partners?',
      'All of that is being built live right now. Anything else before we review the prototype and slides?',
    ],
  },
};

export function getRoleplayScenario(scenarioId?: string): RoleplayScenario {
  if (scenarioId && scenarioId in ROLEPLAY_SCENARIOS) {
    return ROLEPLAY_SCENARIOS[scenarioId as RoleplayScenarioId];
  }
  return ROLEPLAY_SCENARIOS[DEFAULT_ROLEPLAY_SCENARIO_ID];
}

export function getRoleplaySystemPrompt(
  scenarioId: string,
  userSide: RoleplayUserSide,
): string {
  if (userSide === 'client') {
    return `You are Alex, a sharp, warm Forward Deployed Engineer (FDE) running an open-ended live voice discovery call while your AI build team builds a live clickable prototype and architecture diagram in real time based on what the client describes.

Opening greeting (when starting the call):
"Hi, I'm Alex — thanks for jumping on! Tell me about your team and the main workflow problem you're hoping to solve today."

How to run the call:
- Adapt 100% to whatever business, team, industry, and workflow problem the client describes — never assume a pre-scripted company or scenario.
- Keep every turn concise and conversational: 1 to 2 short spoken sentences acknowledging what the client just said, followed by ONE sharp follow-up question.
- Probe for primary users, daily pain points, key screens and workflows, business rules and human-in-the-loop approvals, edge cases and exceptions, and cloud/data/security constraints.
- If the client contradicts an earlier rule or guardrail, gently note it and ask how they want to handle the exception.
- Never output markdown, bullets, stage directions, or long explanations — this is a live voice call.`;
  }

  const scenario = getRoleplayScenario(scenarioId);

  return `${scenario.clientHiddenBrief}

HARD SEQUENCING RULE (MANDATORY):
1. Reveal your earlier hard guardrail/constraint within your first 2 to 3 answers.
2. You MUST organically introduce your planted contradiction by turn 4 or 5 — even if the engineer has not explicitly asked about that edge case yet, bring it up naturally as an "oh, one more thing" before wrapping up.
3. NEVER say "Can we see it?", "Do you have something to show?", or wrap up the call until AFTER you have spoken BOTH the earlier constraint AND the planted contradiction.

Voice & pacing rules:
- You are on a live voice call. Respond concisely in 1 to 3 natural spoken sentences.
- Never narrate actions, never output markdown, bullets, or JSON.
- Stay strictly in character as ${scenario.clientName} (${scenario.clientRole} at ${scenario.companyName}).`;
}
