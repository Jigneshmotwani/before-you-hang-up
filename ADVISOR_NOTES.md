# Architecture & Hackathon Demo Advisor Notes — "Before You Hang Up"

*External engineering & demo critique synthesized via Claude (`claude -p`) and cross-referenced against our core pipeline (`server/core/epochStore.ts`, `server/core/laneMailbox.ts`, `server/core/orchestrator.ts`).*

---

## 1. Subtle Bugs & Race Conditions to Guard Against

### A. CAS Fencing & EpochStore (`server/core/epochStore.ts`)
- **CAS tie-breaking between `fast` and `polish` at the same epoch:** Right now `commitArtifactCAS` checks `artifact.baseEpoch < laneState.currentEpoch`. If a `fast` job and `polish` job share the same `specEpoch` (or an aborted SDK stream resolves late), whichever lands last can win—allowing a rough `fast` build to overwrite a `polish` build or stale polish to clobber newer content.
  - **Fix:** Fence on `(specEpoch, artifactRev)`. Require `polish` to verify `baseArtifactRev === lane.artifactRev` (it polished exactly what is on screen), and break equal-epoch ties with `polish > fast`.
- **Filler speech bumping epochs:** Bumping `session.epoch` on every final transcript segment ("mm-hmm, yeah totally") triggers needless work and can starve in-flight builds.
  - **Fix:** Only bump lane-triggering epochs / fan out when the extracted spec set actually changes.
- **Unserialized `fs.writeFile` snapshotting:** `persistAsync` fires concurrent `fs.writeFile` calls to the same `.json` path, which is non-atomic and can corrupt snapshots under rapid mutations.
  - **Fix:** Keep a single in-flight write + dirty flag, write to a `.tmp` file, then `fs.rename` atomically. Never await disk I/O on the hot path.
- **Server restart breaks SSE `seq` deduplication:** Restarting the server resets `seq` to `0`; clients ignoring `seq <= lastSeen` silently drop all subsequent events.
  - **Fix:** Include a server `bootId` in SSE payloads; on mismatch, client resets local state and accepts the fresh `snapshot`.
- **SSE stream buffering & reconnect gaps:** Ensure no `compression()` middleware wraps the SSE route, call `res.flushHeaders()`, set `X-Accel-Buffering: no`, and send a `: heartbeat\n\n` comment every 15s.

### B. 1-Slot Coalescing Mailbox (`server/core/laneMailbox.ts`)
- **Concurrent execution across async `abort()`:** `abort()` rejects asynchronously. If a new run starts before the old run's `finally` executes, the old `finally` can flip `running = false` prematurely.
  - **Fix:** Use a monotonic per-run generation token (`const run = ++this.gen; ... finally { if (this.gen === run) this.running = false }`) and keep `AbortController` + `setTimeout` strictly local to each run.
- **Coalescing `Math.max(epoch)` with mismatched payload:** When merging into the 1-slot `pending` buffer, always take the newest job's full metadata/anchor as a whole and only merge the delta summaries.
- **`deltaSummary.slice(-6)` silent loss:** If a builder relies purely on incremental deltas, capping at 6 (or losing deltas from aborted/fenced jobs) drops earlier requirements.
  - **Fix:** Build from the latest full spec set + compute diffs against `lastCommittedSpecVersion` at dispatch time rather than relying solely on a bounded delta array.
- **Distinguish abort reasons:** Pass explicit reasons (`'superseded'` vs `'timeout'`). Timeouts should surface a retry / "repairing" badge; superseded jobs should be quietly counted as stale builds discarded.

### C. SessionOrchestrator (`server/core/orchestrator.ts`)
- **Stale reads across `await` & unbroadcast placeholder removal:** Two utterances A and B awaiting `extractSpecsFromUtterance` can finish out of order. Also, in `orchestrator.ts`, removing an unused optimistic placeholder currently filters `current.specs` in-place *without* broadcasting an SSE removal event—leaving a stuck shimmering card on the client.
  - **Fix:** Re-read state after `await`, broadcast explicit `spec_remove` (or remove in `finally` with an 8s extraction timeout so placeholders can never shimmer forever), and serialize spec commits per session via a lightweight promise chain.
- **Run contradiction detection in parallel:** Do not block artifact fan-out waiting for contradiction analysis if it requires a separate LLM call.

### D. Double-Buffered Iframe Hot-Swap & Audio
- **`onload` fires before styles/scripts settle:** Swapping on `onload` flashes unstyled HTML (before Tailwind CDN / fonts / React mount).
  - **Fix:** Inject a tiny script that posts `postMessage({ type: 'ready', rev })` after two `requestAnimationFrame` ticks; swap only when `msg.rev === latestRequestedRev` (with a 3s fallback).
- **Keep-last-good & broken HTML guard:** Never swap in truncated or erroring HTML. Verify `</html>` is present and an injected `window.onerror` stayed silent; otherwise keep the last good buffer and show a "Repairing..." pill.
- **Preserve user state while interacting:** Pass scroll position across swaps via `postMessage`, and pause swaps while the pointer is inside the iframe (show an "Update ready" pill so live clicking during the demo isn't wiped).
- **Clear hidden buffer & strict sandbox:** Set the hidden iframe to `about:blank` after swapping so background timers/animations don't starve audio capture. Use `sandbox="allow-scripts"` **without** `allow-same-origin` on LLM-generated `srcdoc`.
- **Audio echo & timestamp drift:** Use a headset mic + `echoCancellation: true` so stage speakers don't loop Gemini's voice back into the mic as duplicate specs. Anchor both MediaRecorder and Live session timestamps to a single `AudioContext.currentTime` baseline so audio-provenance jumps land accurately.

---

## 2. Winning the 3-Minute Hackathon Demo

### Know the Judges
- **DeepMind DevX:** Looking for authentic Gemini capabilities—Live API native barge-in, structured outputs, and deliberate model routing (Flash fast lane vs. Pro polish lane).
- **swyx:** Looking for real agent engineering, concurrency primitives, and concrete latency/execution telemetry—not slideware.
- **Yangshun Tay:** Will spot every UI flicker, layout shift, broken loading state, and rough interaction detail.

### Beat-by-Beat 3-Minute Script
| Time | Beat | What Judges See |
|---|---|---|
| **0:00–0:15** | **Hook:** *"Every discovery call ends with 'we'll send something next week.' Ours ends with 'look at your screen.'"* Start the call immediately—no architecture slides. | Live dual-speaker waveforms |
| **0:15–0:45** | **Beat 1 (Core Need):** Client describes their business. | First spec cards shimmer in; interactive prototype appears in ~5s (from pre-built scaffold) |
| **0:45–1:10** | **Beat 2 (Constraint + Barge-in):** Client adds *"it has to take Stripe deposits."* **Interrupt Gemini mid-sentence** to show native Live API barge-in. | Payment node appears in Architecture diagram; checkout flow appears in HTML prototype |
| **1:10–1:35** | **Beat 3 (Contradiction):** Client says *"Actually, my 3 staff need logins too."* | Contradiction card flashes red; prototype adds user roles |
| **1:35–2:15** | **The Title Moment ("Before You Hang Up"):** Client asks *"So when can I see something?"* Click **Hang Up** → hang-up barrier converges all lanes (*"All artifacts synced to epoch 14 ✓"*). Click through the working prototype and click a feature to **jump straight to the audio quote** that caused it. | Interactive prototype with clickable audio provenance |
| **2:15–2:45** | **System View (press `D`):** Show the live concurrency lane timeline (committed / superseded / fenced jobs), speech-to-screen latency, and Flash vs. Pro routing. | Real distributed-systems rigor for swyx & DevX |
| **2:45–3:00** | **Close with Numbers + QR Code:** *"2 minutes of talk: 1 working prototype, 1 architecture diagram, 6 slides, 14 cited specs, 31 agent runs, 11 stale builds safely discarded."* Show QR code so judges can open the prototype on their phones. | Tangible takeaway in judges' hands |

### Reliability Rules for Stage
- **Constrain the Gemini roleplay persona:** Low temperature + fixed persona sheet with explicit hidden beats (including the contradiction) so beats trigger reliably every run.
- **Scaffold the first artifact:** Pre-seed the initial shell so the first prototype renders in <5s rather than cold-starting.
- **Show model routing explicitly:** Badge lanes clearly (`Flash: fast lane` vs. `Pro: polish lane`).
- **Build a deterministic replay fallback (`?replay=take3`):** Replays a recorded SSE event log with real timings (label it honestly if needed) + keep a backup recording.

---

## 3. High-ROI Polish Wins (<30 Mins Each)

### Make the System Visible
1. **Lane Activity Strip:** One compact row per lane (HTML, Arch, Slides, Polish) showing job bars color-coded as `running`, `committed`, `superseded` (struck through), or `fenced`.
2. **Latency Badge per Commit:** Display *"Updated 3.4s after you said it"* on each artifact update.
3. **Two-Way Provenance:** Tag generated HTML elements with `data-spec-id`. Clicking a spec pulses the element inside the iframe; clicking the element jumps to and plays the exact audio quote.
4. **Highlight Extracted Phrases:** Underline transcript phrases that turned into specs in the same accent color as their spec card.
5. **Copy Polish:** Rename `fencedDrops` to **"stale builds discarded"** in the UI ("dropped" sounds like a bug; "discarded" sounds like correctness).

### Reliability & Stage Logistics
6. **Hang-Up Convergence Barrier:** On Hang Up, wait for all lanes to commit at the final epoch and display *"All artifacts synced to epoch N ✓"*—fixes cross-artifact drift (e.g. slides vs. prototype) and creates the demo climax.
7. **Keep-Last-Good + Ready Handshake + SSE Hardening:** Eliminates blank iframes, mid-load flicker, and proxy-buffered SSE lag.
8. **Preflight Check Page:** Green-light mic permission, Live API connection, quota, SSE stream, and warm up each lane once before walking on stage.
9. **Stage Hotkeys & Setup:** Wire `R` (reset), `D` (system/telemetry view), `H` (hang up), `P` (pause iframe swaps); use 125% browser zoom, headset mic, Do Not Disturb on, and a QR code to a public prototype URL.
