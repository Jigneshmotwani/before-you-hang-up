<img src="assets/icon.svg" width="64" height="64" alt="">

# Before You Hang Up

**An AI teammate for forward deployed engineers. It listens to your client call and builds a working prototype before you hang up.**

**Live demo:** https://before-you-hang-up-833942816896.asia-southeast1.run.app/ (runs on Google Cloud Run, `asia-southeast1`)

Forward deployed engineers spend discovery calls taking notes, then spend days turning them into a spec, a prototype, an architecture diagram and a follow-up email. By then, the client has forgotten half of what they said. Their requirements have also quietly started to contradict each other.

Before You Hang Up does all of that **during the call**. As the client talks, you watch the spec fill in. The clickable HTML prototype goes from v1 to v2 to v3. A Google Cloud architecture diagram draws itself. When the client says something that contradicts an earlier requirement, it is flagged on the spot, with both audio moments one click away. By the end of the call you can show the client the prototype, send them a share link, and send a follow-up email that is already drafted.

---

## What you can do

| | |
|---|---|
| **Play a sample call** | Pick one of three recorded client calls (insurance claims triage, cold-chain logistics, pharmacy assistant). The workspace builds live while the call plays. |
| **Roleplay a live call** | Talk to Gemini Live by voice. You can play the engineer while Gemini plays the client, or the other way round. |
| **Live spec** | Requirements, constraints and open questions are pulled from each sentence as it is spoken. Every spec card links back to the exact moment it came from. |
| **Evolving prototype** | A real, clickable HTML/Tailwind prototype that is rebuilt as requirements arrive (v1 → v2 → v3). You can inspect it and interact with it inside the app. |
| **Architecture and agent diagram** | A Google Cloud architecture (Cloud Run, Vertex AI, Pub/Sub, BigQuery and more) plus the multi-agent workflow, drawn from what the client asked for. |
| **Slides** | When the client asks for a deck, one is generated, with a language switcher. |
| **Contradiction catcher** | Flags requirements that conflict (e.g. *"AI must never reject a claim"* vs *"auto-decline anything over 90% fraud"*). The contradicted feature is held back from the prototype until it is resolved. |
| **Click to verify** | Play the two audio moments that conflict, back to back. Nobody has to argue about who said what. |
| **Show client** | A clean presentation view with internal notes hidden, ready to screen-share. |
| **Share link and follow-up email** | A read-only page for the client, plus a drafted follow-up email covering what was agreed and what is still open. |

---

## Where Gemini does the work

Every artifact on screen is produced by Gemini. The app's own code handles orchestration, ordering and safety.

| Step | Gemini model | What it does |
|---|---|---|
| Live roleplay voice | **Gemini Live** (native audio, via `ai.live.connect`) | Two-way voice. It plays the client or the engineer, with input and output transcription streamed into the pipeline. |
| Spec extraction | Gemini fast model, JSON mode, low thinking | Turns each utterance into structured requirements, constraints and open questions, each tied to an audio anchor. |
| Contradiction detection | Gemini fast model | Runs in parallel with extraction. It compares each new requirement against the existing spec. |
| Prototype build | Gemini build model, medium thinking | Writes and patches the full HTML/Tailwind prototype for each spec version. |
| Background polish | Gemini build model | Refines the latest prototype while nobody is talking. It is cancelled as soon as a new requirement arrives. |
| Architecture and slides | Gemini build model | Produces the Google Cloud architecture, the agent workflow and the deck. |
| "Show client" closer | Gemini reasoning model | A final, higher-quality polish pass on the prototype when the call ends. |
| Follow-up email | Gemini | Drafted in the background so it is ready the moment you hang up. |

Model IDs are set through environment variables (`GEMINI_FAST_MODEL`, `GEMINI_BUILD_MODEL`, `GEMINI_REASON_MODEL`, `GEMINI_LIVE_MODEL`, `GEMINI_TTS_MODEL`). If a model is rejected, `geminiClient.ts` retries without `thinkingConfig` and then falls back to `gemini-2.5-flash`.

The three sample-call recordings were generated ahead of time with ElevenLabs text-to-speech, falling back to Gemini TTS (`scripts/gen-call-*.ts`). Everything built during the call is done by Gemini.

**Google Cloud:** the whole app (React frontend, Express API, server-sent events (SSE) stream and Gemini Live WebSocket bridge) runs as a single container on **Cloud Run**. It is configured with session affinity, a one-hour request timeout, CPU always allocated and one warm instance, so live calls never hit a cold start. See `scripts/deploy-cloudrun.sh`.

---

## How it works

```mermaid
flowchart LR
  A[Call audio<br/>sample recording or Gemini Live] --> B[Transcript utterance]
  B --> C[Spec extractor<br/>Gemini fast]
  B --> D[Contradiction catcher<br/>Gemini fast]
  C --> E{Epoch store<br/>spec version N}
  D --> E
  E --> F[HTML lane mailbox]
  E --> G[Arch lane mailbox]
  E --> H[Slides lane mailbox]
  F --> F1[Build / patch<br/>Gemini build] --> F2[Polish<br/>Gemini build]
  G --> G1[GCP + agent diagram<br/>Gemini build]
  H --> H1[Deck<br/>Gemini build]
  F2 --> I[CAS commit gate]
  F1 --> I
  G1 --> I
  H1 --> I
  I -->|SSE| J[Browser workspace]
```

### The hard part: keeping several AI builders in sync with a live conversation

A client can say three things in ten seconds, but a prototype build takes 10–30 seconds. A naive pipeline either queues up stale builds or lets an old build overwrite a newer one. Most of the engineering went into making that safe:

- **One-slot coalescing mailbox per artifact lane** (`server/core/laneMailbox.ts`). Each lane (prototype, architecture, slides) holds at most one pending job. Rapid statements merge into a single update instead of piling up. A new client requirement cancels any background polish that is still running (`AbortController`). Every job has a hard timeout, so a lane can never hang.
- **Epoch fencing with compare-and-swap commits** (`server/core/epochStore.ts`). Every spec change increases an epoch number. A finished build is only committed if it was based on the current epoch, so a slow, stale build can never overwrite newer work. These blocked commits are counted and shown in the telemetry readout as "stale builds discarded".
- **Lanes run independently.** The prototype, the diagram and the slides each have their own mailbox, so a slow deck never blocks the prototype.
- **Audio provenance.** Every spec, contradiction and prototype version keeps an `AudioAnchor` (speaker, quote, start and end time). That is what powers click-to-verify.
- **Graceful degradation.** If Gemini times out mid-call, the HTML lane keeps the last good prototype or falls back to a deterministic scaffold for the current domain. The demo never shows a blank screen.

### How we checked it

- Full end-to-end runs **on the deployed Cloud Run URL**, driven through a real Chrome browser, for all three sample calls. We confirmed that the spec fills in, the prototype reaches v3, the contradiction is flagged, the contradicted feature is held back, and Show client, the share page and the email all work.
- Live roleplay was tested both ways, with synthetic speech fed into the microphone input. Gemini Live answered by voice, the spoken requirements became spec cards, a prototype was built for a scenario nobody had scripted, and a spoken contradiction was caught.
- The telemetry readout shows lane status, stale builds discarded and commit latency live, so ordering problems are visible during a run.

---

## Run it locally

Requires Node 22+ and a Gemini API key from [Google AI Studio](https://aistudio.google.com/).

```bash
git clone https://github.com/Jigneshmotwani/before-you-hang-up.git
cd before-you-hang-up
npm install
cp .env.example .env        # then set GEMINI_API_KEY
npm run dev                 # API on :8080, Vite dev server with hot reload
```

Production build:

```bash
npm run build && npm start  # serves the built app on http://localhost:8080
```

## Deploy to Cloud Run

```bash
gcloud auth login
gcloud config set project YOUR_PROJECT_ID
./scripts/deploy-cloudrun.sh          # builds from source, deploys to asia-southeast1
```

The script enables the required APIs and copies the Gemini variables from `.env` into the service. It then deploys with `--min-instances=1 --session-affinity --timeout=3600 --no-cpu-throttling`.

---

## Project structure

```
server/
  index.ts              Express API, SSE stream, share pages, static hosting
  core/                 epochStore (CAS fencing), laneMailbox (coalescing), orchestrator
  agents/               specExtractor, contradictionAgent, htmlBuilder, htmlPolishAgent,
                        archBuilder, slidesBuilder, emailAgent, geminiClient
  roleplay/             Gemini Live WebSocket bridge and roleplay scenarios
  data/calls/           Timed transcripts for the three sample calls
src/
  components/           Home, workspace, spec panel, sandbox, contradiction card, share page
  hooks/                Audio clock, SSE session stream, roleplay voice (mic → 16 kHz PCM)
shared/types.ts         Types shared by client and server
public/audio/           Sample call recordings and transcripts
docs/SAMPLE_CALLS.md    Scripts for the demo calls
scripts/                Cloud Run deploy and sample-call generation
```

## Tech

React 19, Vite, Tailwind CSS v4, Framer Motion · Node 22, Express, server-sent events, WebSockets · `@google/genai` (Gemini + Gemini Live) · Google Cloud Run

## License

MIT, see [LICENSE](LICENSE).
