# Sample Calls: GCP and Agentic AI Use Cases

Three scripted FDE discovery calls, each about 2:20 long. In every call the client wants an **agentic AI system on Google Cloud**, so each call produces the same set of outputs:

| Lane | What it shows |
|---|---|
| **HTML prototype** v1 → v2 → v3 | A clickable MVP. Agent work appears inside it: an agent trace panel, recommendations, and human approval buttons |
| **GCP architecture diagram** v1 → v2 | Cloud Run, Vertex AI Gemini, Pub/Sub, Firestore and similar services. v2 **patches** v1, for example to add the region or a new data sink. It never redraws |
| **Agent workflow diagram** | Agents, the tools they call, the human-in-the-loop step and guardrails |
| **Slides** (Northpoint only) | A five-slide pitch the client takes to their partners |
| **Spec, contradiction, open questions, follow-up email** | Every item is timestamped to the quote it came from |

All companies, people and numbers are fictional. The engineer is **Alex (FDE)**, the same name used in `server/data/sampleCall.ts`.

### Which call to use

| Call | Best use | Why |
|---|---|---|
| **A. Kestrel Insurance: Claims Copilot** | **Default sample call** | Multi-agent and multimodal: Gemini reads damage photos. The agent workflow diagram is the star. It fits the DevX and swyx judges best |
| **B. Chillpath Cold Chain: Exception Agent** | **Roleplay brief** | Event-driven agents with a live map and human approval. Anyone can improvise as a logistics client |
| **C. Northpoint Clinics: Intake Agent** | Second sample or backup | Guardrails story (the AI must never give medical advice), multilingual UI and slides |

> Note: the current `sampleCall.ts` (Apex invoice hub) uses a contradiction between "CFO sign-off" and "auto-approve". All three calls below use different contradictions on purpose, so they don't overlap with it.

### Tag legend and how tags map to `SAMPLE_CALL_SCRIPT`

| Tag | Meaning | `triggerHint` |
|---|---|---|
| `v1` `v2` `v3` | Prototype version is built or patched | `v1` / `v2` / `v3` |
| `contradiction` | Side B of the planted conflict. Side A is marked `constraint-A` | `contradiction` |
| `arch-v1` `arch-v2` | GCP architecture diagram is created or patched | (extend the type, or leave as a note) |
| `workflow` | Agent workflow diagram is created | (extend) |
| `slides` | The deck is created | (extend) |
| `spec` `constraint` `open-q` `refine` | Updates the spec panel only, with no rebuild | none |
| `no-op` | Small talk. **Nothing should change**, which shows the build is triggered only by product changes | none |
| `show` | Cue for the Show client button | none |

Times are estimates at about 150 wpm. `scripts/generate-sample-audio.ts` computes the real `startMs`. Use `pauseAfterMs: 900` after every `v*`, `arch-*` and `contradiction` line so the optimistic build lands before the next voice. Use 600 everywhere else.

---

## How to show "agentic" inside an HTML prototype

The prototype is static HTML, but it should make the agents feel like they're really running:

1. **Agent trace panel.** A right rail of run cards. Each card shows the agent name, the model (`Gemini Flash` fast or `Gemini Pro` deep), the tool calls (`read_email`, `estimate_damage`, `query_bigquery`), the status (running, done, waiting for human) and the duration. Seed it with realistic, pre-filled runs.
2. **Human in the loop.** Every agent decision that matters ends in an **Approve / Edit / Reject** card. This is also where contradictions show up: the conflicting feature appears **held back**, with a red flag, and is not built.
3. **Realistic seeded data.** 8 to 12 rows of believable records, such as claims, vans or patients, with one row in an interesting state (red, flagged or urgent).
4. **Architecture diagram as HTML/SVG.** Draw GCP service boxes inside a region box labelled `asia-southeast1`, with arrows labelled by the data that flows along them. Agents are nodes inside Cloud Run or Agent Engine.
5. **Agent workflow diagram.** Show the orchestrator, parallel specialist agents, guardrail nodes and the human approver, with edges labelled by what is handed over.

---

## A. Kestrel General Insurance: "Claims Copilot"

**Client:** Daniel Ong, Head of Claims Operations. **Domain:** motor insurance, about 400 claims a week.
**Use case:** a multi-agent system that turns a chaotic shared claims mailbox into a triaged queue. An intake agent reads emails, a multimodal damage agent compares photos with workshop quotes, and a fraud agent scores risk. A human adjuster makes every decision.

### Agents

| Agent | Job | Model | Tools |
|---|---|---|---|
| Intake agent | Reads each claim email, extracts the policy number, amount and documents, and writes a one-line summary | Gemini Flash | `read_mailbox`, `extract_fields`, `write_claim` |
| Damage agent | Looks at the photos and estimates the repair cost, then compares it with the workshop quote | Gemini Pro (multimodal) | `load_photos`, `estimate_damage`, `compare_quote` |
| Fraud agent | Checks claimant history and the workshop blacklist, and returns a risk score | Gemini Flash | `query_history`, `check_blacklist` (placeholder rules) |
| Triage orchestrator | Merges the results, sets priority and assigns an adjuster | Gemini Flash | `assign_adjuster`, `sla_clock` |
| **Human adjuster** | Approves or denies every claim | n/a | n/a |

### HTML MVP screens

- **v1, Claims inbox:** a table of claims (ID, claimant, amount, status, AI summary) with the agent trace rail showing intake runs.
- **v2, Claim detail:** a photo gallery with the AI damage estimate next to the workshop quote. The gap is highlighted when the quote is more than 30% above the estimate. Includes a fraud risk badge and Approve / Request info / Deny buttons.
- **v3, Team workload:** claims per adjuster as bars, with an SLA countdown of 5 working days and a near-breach state.
- **Held back:** the "Auto-decline high-confidence fraud" toggle is shown disabled with a red contradiction flag.

### GCP architecture (final, arch-v2)

```mermaid
flowchart LR
  subgraph SG["asia-southeast1 (arch-v2 patch)"]
    MB[Claims mailbox] -->|new email| PS[Pub/Sub]
    PS --> CR["Cloud Run: agent orchestrator (ADK)"]
    CR -->|Flash| IA[Intake agent]
    CR -->|Pro multimodal| DA[Damage agent]
    CR -->|Flash| FA[Fraud agent]
    IA & DA & FA --> VX[Vertex AI Gemini]
    DA --> GCS[(Cloud Storage: photos, PDFs)]
    FA --> BQ[(BigQuery: claim history)]
    CR --> FS[(Firestore: claims, runs)]
    FS -->|live updates| UI[Adjuster web app on Cloud Run]
    UI -->|approve or deny| CR
  end
```
arch-v1 has no region box. arch-v2 wraps it in `asia-southeast1` and labels the data stores as in-region.

### Script

| # | Time | Speaker | Line | Tag |
|---|---|---|---|---|
| 1 | 0:00 | Alex | Daniel, thanks for the time. How's the week going? | |
| 2 | 0:04 | Daniel | Busy. Sorry, I'm on the MRT, so if it's noisy, that's why. | `no-op` |
| 3 | 0:08 | Alex | No problem. Tell me how motor claims work today. | |
| 4 | 0:11 | Daniel | We get about four hundred motor claims a week. Photos, police reports, workshop quotes, all landing in one shared mailbox. Adjusters spend half their day just sorting it. | `spec` |
| 5 | 0:24 | Alex | So the first job is turning that mailbox into a queue. | |
| 6 | 0:27 | Daniel | Yes. An agent that reads every email, pulls out the policy number, the amount and the documents, and drops it into one inbox with a one-line summary. | `v1` `arch-v1` |
| 7 | 0:40 | Alex | What does an adjuster need when they open a claim? | |
| 8 | 0:43 | Daniel | The photos, with the AI's damage estimate right next to the workshop quote. If the quote is way above the estimate, highlight it. | `v2` |
| 9 | 0:54 | Alex | Should the AI make decisions, or only recommend? | |
| 10 | 0:57 | Daniel | Only recommend. The AI must never reject a claim on its own. A human decides every denial. | `constraint-A` |
| 11 | 1:05 | Alex | Clear. Where does fraud come in? | |
| 12 | 1:08 | Daniel | We want a fraud agent too. It checks the claimant's history and the workshop against our blacklist. Our fraud team has the rules, I'll ask them to send them over. | `workflow` `open-q` |
| 13 | 1:20 | Alex | I'll use placeholder rules for now. | |
| 14 | 1:23 | Daniel | My team leads also want to see who's overloaded. Claims per adjuster, and anything close to breaching the five-day SLA. | `v3` |
| 15 | 1:34 | Alex | Five working days or calendar days? | |
| 16 | 1:37 | Daniel | Working days. | `refine` |
| 17 | 1:39 | Alex | Anything about where this has to run? | |
| 18 | 1:42 | Daniel | We're on Google Cloud. Data has to stay in Singapore. | `arch-v2` |
| 19 | 1:47 | Alex | Got it. | |
| 20 | 1:49 | Daniel | Oh, and if the fraud agent is more than ninety percent sure, just auto-decline it and close the claim. Don't waste an adjuster's time. | `contradiction` |
| 21 | 2:01 | Alex | Okay. Anything else before I show you? | |
| 22 | 2:04 | Daniel | That's it. Can we see something before I get off the train? | `show` |
| 23 | 2:09 | Alex | It's already up. Sharing now. | |

### Contradiction: 0:57 vs 1:49
- **A:** "The AI must never reject a claim on its own. A human decides every denial."
- **B:** "If the fraud agent is more than ninety percent sure, just auto-decline it and close the claim."
- **Suggested fix:** high-confidence fraud goes into a **Likely fraud** lane at the top of the adjuster's queue with the evidence pre-filled, and denial is one click by a human. The prototype shows this lane, and the auto-decline toggle stays disabled.

### Open questions
- 1:08 Can the fraud team share their current rules and blacklist?
- 1:49 Does a one-click human denial satisfy compliance for high-confidence fraud?
- 1:42 Which GCP project should we deploy to, and is Vertex AI enabled in `asia-southeast1`?

### Follow-up email
> Hi Daniel, thanks for the time today. The prototype link and the agent workflow diagram for your CTO are below.
> 1. You said the AI must never reject a claim on its own, and later that it should auto-decline fraud above 90% confidence. Would a "Likely fraud" lane with one-click human denial work?
> 2. Can the fraud team send their current rules?
> 3. Which GCP project and region should the build target?
> Alex

---

## B. Chillpath Cold Chain: "Exception Agent"

**Client:** Priya Nair, Head of Operations. **Domain:** refrigerated delivery of vaccines and seafood, 40 vans.
**Use case:** an event-driven agent system. Sensor readings stream in, and when a fridge is about to fail, agents work out the spoilage risk and plan a cargo swap at the nearest depot. A dispatcher approves the plan with one tap.

### Agents

| Agent | Job | Model | Tools |
|---|---|---|---|
| Monitor agent | Watches the temperature stream and opens an exception when the trend crosses 8°C | Rules + Gemini Flash | `read_stream`, `open_exception` |
| Risk agent | Uses the cargo type, the temperature trend and time left to estimate minutes until spoilage | Gemini Pro | `get_manifest`, `query_bigquery` |
| Route planner agent | Finds the nearest depot with capacity and builds a swap plan | Gemini Flash | `find_depots`, `plan_route` |
| Comms agent | **Drafts** customer messages but never sends them (constraint A) | Gemini Flash | `draft_message` |
| **Human dispatcher** | Approves the plan, then the new route goes to the driver | n/a | n/a |

### HTML MVP screens

- **v1, Fleet map:** 40 vans on a stylised Singapore map with a temperature list. Vans above 8°C are red.
- **v2, Exception panel:** clicking a red van opens the agent's reasoning ("Spoils in about 40 min. Nearest depot: Jurong, 12 min."). The trace rail shows the monitor, risk and planner agents.
- **v3, Approve flow and driver view:** a dispatcher **Approve plan** button. A phone-frame driver view shows the new route.
- **Held back:** "Send WhatsApp to customer" appears as a drafted message with a red contradiction flag. It is not sent.

### GCP architecture (final, arch-v2)

```mermaid
flowchart LR
  subgraph SG["asia-southeast1"]
    S[Van fridge sensors] -->|reading every 60s| PS[Pub/Sub]
    PS --> CR["Cloud Run: exception agents (ADK)"]
    PS --> BQ[("BigQuery: audit history (arch-v2 patch)")]
    CR --> VX[Vertex AI Gemini]
    CR -->|history| BQ
    CR --> FS[(Firestore: vans, exceptions, plans)]
    FS -->|live| UI[Dispatcher console on Cloud Run]
    UI -->|approve| CR
    CR -->|new route| DR[Driver mobile web]
  end
```
arch-v1 is sensors, Pub/Sub, Cloud Run, Firestore and the console. arch-v2 adds the BigQuery sink and the region box.

### Script

| # | Time | Speaker | Line | Tag |
|---|---|---|---|---|
| 1 | 0:00 | Alex | Hey Priya, thanks for jumping on. How was the warehouse? | |
| 2 | 0:04 | Priya | Freezing, literally. Okay, I've got about fifteen minutes, let's go. | `no-op` |
| 3 | 0:09 | Alex | Walk me through what goes wrong today. | |
| 4 | 0:12 | Priya | We run about forty refrigerated vans, mostly vaccines and seafood. When a fridge goes above eight degrees, we only find out when the customer rejects the delivery. | `spec` |
| 5 | 0:24 | Alex | So you need to see it the moment it happens. | |
| 6 | 0:27 | Priya | Yes. One screen with every van on a map, and anything above eight degrees goes red right away. | `v1` `arch-v1` |
| 7 | 0:35 | Alex | And when one goes red, what should happen? | |
| 8 | 0:38 | Priya | That's where I want AI. An agent that looks at the temperature trend, the cargo and the next stops, and tells dispatch: this van will spoil in forty minutes, here's the closest depot to swap the cargo. | `v2` `workflow` |
| 9 | 0:54 | Alex | Does the agent act on its own, or suggest? | |
| 10 | 0:57 | Priya | It suggests. And the agent must never message customers by itself. All customer contact goes through my dispatchers. We've been burned before. | `constraint-A` |
| 11 | 1:08 | Alex | Okay, so dispatch approves everything. | |
| 12 | 1:11 | Priya | Right. Give dispatch one button to approve the plan, and the driver gets the new route on their phone. | `v3` |
| 13 | 1:20 | Alex | Are those company phones or their own? | |
| 14 | 1:23 | Priya | Hmm, a mix, I think. I'd have to check with HR. | `open-q` |
| 15 | 1:28 | Alex | I'll make the driver view a mobile web page so it works on both. | |
| 16 | 1:32 | Priya | The sensors already push readings every minute. We're on Google Cloud, and we keep everything in BigQuery for audits. | `arch-v2` |
| 17 | 1:42 | Alex | Good, the agent can read the history from there too. | |
| 18 | 1:46 | Priya | And honestly, when a van's going to be late, the agent should just WhatsApp the customer straight away. No point waiting for dispatch. | `contradiction` |
| 19 | 1:57 | Alex | Makes sense. Anything else? | |
| 20 | 2:00 | Priya | Not for today. Can we see it? | `show` |
| 21 | 2:03 | Alex | It's already built. Let me share my screen. | |

### Contradiction: 0:57 vs 1:46
- **A:** "The agent must never message customers by itself. All customer contact goes through my dispatchers."
- **B:** "The agent should just WhatsApp the customer straight away. No point waiting for dispatch."
- **Suggested fix:** the comms agent drafts the delay message and the dispatcher sends it with one tap. Alternatively, Priya could sign off on a narrow exception: pre-approved delay templates only.

### Open questions
- 1:23 Do drivers use company phones, personal phones, or both?
- 1:46 Can delay notices be an approved exception to "no direct customer contact"?
- 1:32 Which BigQuery dataset holds the sensor history, and how far back does it go?

### Follow-up email
> Hi Priya, thanks for the time today. The prototype link is below, and it's yours to keep.
> 1. You said the agent must never message customers itself, and later that it should WhatsApp late customers right away. Would one-tap send by dispatch, or pre-approved delay templates, work?
> 2. Do drivers use company or personal phones?
> 3. Which BigQuery dataset should the agents read history from?
> Alex

### Roleplay brief (system prompt for the Gemini Live client)
```
You are Priya Nair, Head of Operations at Chillpath Cold Chain, on a discovery call
with a forward deployed engineer. Busy, practical, a little impatient, light Singapore
English. You just came back from the cold warehouse.

Reveal ONE need per answer, only when the engineer's question leads near it, in this order:
1. 40 refrigerated vans (vaccines, seafood). A fridge above 8°C goes unnoticed until the customer rejects the delivery.
2. One screen with every van on a map, red above 8°C.
3. An AI agent that reads the temperature trend, cargo and next stops, predicts time to spoilage and suggests the nearest depot for a cargo swap.
4. Dispatch approves the plan with one button; the driver gets the new route on their phone.
5. Sensors push readings every minute; you're on Google Cloud; everything goes to BigQuery for audits.

Planted contradiction (never point it out yourself):
- Early, when agent autonomy comes up: "The agent must never message customers by itself. All customer contact goes through my dispatchers."
- Late, after at least 60 seconds or by your sixth turn: "When a van's going to be late, the agent should just WhatsApp the customer straight away."
If the engineer catches it, accept: the agent drafts, dispatch sends with one tap.

Unknowns: device policy -> "I'd have to check with HR."
Speak in short turns of one to three sentences. After about 2.5 minutes, or when asked
"anything else?", say "Can we see it?"
```

---

## C. Northpoint Family Clinics: "Intake Agent"

**Client:** Dr Farah Rahman, Medical Director. **Domain:** a chain of 6 GP clinics with 60 to 70 patients each morning.
**Use case:** a patient intake agent. Patients scan a QR code and chat with it in their own language. It collects symptoms, writes a summary for the doctor and flags urgent cases. **A guardrail stops it from giving medical advice.**

### Agents

| Agent | Job | Model | Tools |
|---|---|---|---|
| Intake agent | Chats with the patient in EN, 中文, BM or தமிழ், asks the standard intake questions and issues a queue number | Gemini Flash | `ask_question`, `issue_queue_no` |
| Guardrail | Blocks diagnosis or medicine advice and redirects to a human | Model Armor + system rules | `screen_response` |
| Summary agent | Writes a five-line note for the doctor: symptoms, duration, allergies, medication | Gemini Flash | `write_summary` |
| Triage agent | Flags red-flag symptoms, such as chest pain, to the top of the queue | Gemini Pro | `set_priority` |
| **Human doctor / front desk** | Diagnoses, calls the next patient | n/a | n/a |

### HTML MVP screens

- **v1, Patient chat:** a phone frame showing the QR landing page, a chat with the intake agent and a queue number card. No login.
- **v2, Doctor board:** the queue with one AI summary card per patient. Urgent patients are pinned at the top in red, and the trace rail shows the summary and triage agents.
- **v3, Multilingual and large text:** a language switcher (EN / 中文 / BM / தமிழ்) and a large-text toggle on the patient chat.
- **Held back:** "Suggest pharmacy medicine" appears greyed out with a red flag. Instead, the guardrail node in the workflow diagram lights up.

### GCP architecture (final, arch-v2)

```mermaid
flowchart LR
  subgraph SG["asia-southeast1 (arch-v2 patch: data residency)"]
    QR[Patient phone via QR] --> UI[Patient chat on Cloud Run]
    UI --> CR["Cloud Run: intake agents (ADK)"]
    CR --> MA[Model Armor guardrail]
    MA --> VX[Vertex AI Gemini]
    CR --> FS[(Firestore: queue, summaries)]
    FS -->|live| DB[Doctor and front-desk board]
  end
  OLD[Existing clinic system] -.->|"phase 2, not connected"| CR
```
arch-v2 adds the region box and draws the clinic system as a dashed "not connected" link.

### Script

| # | Time | Speaker | Line | Tag |
|---|---|---|---|---|
| 1 | 0:00 | Alex | Hi Dr Farah, thanks for squeezing this in between patients. | |
| 2 | 0:04 | Farah | No worries, I have a ten-minute gap. Go. | `no-op` |
| 3 | 0:07 | Alex | What's the biggest pain at the clinics right now? | |
| 4 | 0:10 | Farah | Mornings. Sixty, seventy patients, and my front desk spends the whole time asking the same questions. Symptoms, allergies, medication. | `spec` |
| 5 | 0:21 | Alex | So the intake questions could happen before they reach the counter. | |
| 6 | 0:25 | Farah | Exactly. Patients scan a QR code in the waiting room and chat with an assistant. It asks the questions and gives them a queue number. No app, no login. | `v1` `arch-v1` |
| 7 | 0:38 | Alex | And what does the doctor see? | |
| 8 | 0:40 | Farah | A short summary before the patient walks in. Symptoms, how long, allergies, current medication. And anything urgent, like chest pain, goes straight to the top. | `v2` `workflow` |
| 9 | 0:54 | Alex | How far should the assistant go with patients? | |
| 10 | 0:57 | Farah | It must never give medical advice. It collects information, that's all. Diagnosis is the doctor's job. | `constraint-A` |
| 11 | 1:05 | Alex | Understood. | |
| 12 | 1:07 | Farah | We have lots of elderly patients. It has to work in Chinese, Malay and Tamil, with big text. | `v3` |
| 13 | 1:16 | Alex | Voice as well, or just text? | |
| 14 | 1:19 | Farah | Good question. Let me think about that. | `open-q` |
| 15 | 1:22 | Alex | Does it need to connect to any of your systems? | |
| 16 | 1:25 | Farah | Our clinic system is old. Our IT guy, Marcus, knows it. Keep it separate for now. And patient data has to stay in Singapore. | `arch-v2` `open-q` |
| 17 | 1:37 | Alex | Okay, standalone for phase one. | |
| 18 | 1:40 | Farah | I need to pitch this to the other partners on Thursday. Something I can show them would help. | `slides` |
| 19 | 1:47 | Alex | We can turn this into slides. | |
| 20 | 1:50 | Farah | Oh, and if it's obviously just a cold, the assistant can tell them which medicine to buy at the pharmacy and skip the queue. Saves everyone time. | `contradiction` |
| 21 | 2:01 | Alex | Okay. Anything else? | |
| 22 | 2:03 | Farah | No, that's the core. Can I see what it looks like? | `show` |
| 23 | 2:07 | Alex | Sure, it's ready. | |

### Contradiction: 0:57 vs 1:50
- **A:** "It must never give medical advice. It collects information, that's all."
- **B:** "If it's obviously just a cold, the assistant can tell them which medicine to buy."
- **Suggested fix:** the assistant labels the case "likely minor" and offers a **pharmacist fast lane**, where a human pharmacist gives the advice. The AI never recommends medicine, and the guardrail stays on.

### Slides (5)
1. The problem: 60 to 70 patients each morning, and the front desk repeats the same questions all day
2. Patient flow: QR, chat, queue number, doctor summary
3. Doctor board and urgent flags
4. Guardrails and data residency (Model Armor, `asia-southeast1`)
5. Rollout and open questions (voice, Marcus, the pharmacist fast lane)

### Open questions
- 1:19 Should the assistant support voice as well as text?
- 1:25 Ask Marcus: can the old clinic system export visit records for phase 2?
- 1:50 Is a pharmacist fast lane acceptable instead of AI medicine advice?

### Follow-up email
> Hi Dr Farah, thanks for making time between patients. The prototype link and five slides for Thursday are below.
> 1. You said the assistant must never give medical advice, and later that it could suggest pharmacy medicine for colds. Would a pharmacist fast lane, with a human giving the advice, work?
> 2. Do you want voice input for elderly patients?
> 3. Could you connect me with Marcus about the clinic system?
> Alex

---

## Recording and demo notes

- **Two clearly different voices.** The client is the star, so give them the more expressive voice. Each tagged line is its own turn, so click-to-verify clips start and end cleanly.
- **Contradiction lines are worded flatly**, with no "maybe" or "I think", so detection fires every time. Both sides are more than 50 seconds apart in every call.
- **`no-op` and `refine` lines are deliberate.** In the demo, point out that small talk changed nothing, and that "working days" updated the spec without raising a flag.
- **Ship fallback fixtures** (the expected spec, versions and diagrams per call) so the sample call never waits on a live model.
- **10-second hook:** open the video on the `v1` line (Kestrel 0:27, Chillpath 0:27, Northpoint 0:25).
- **Close with numbers:** "2 minutes of talk: 3 prototype versions, 2 diagrams, 4 agents, 1 contradiction caught, 3 open questions emailed."
