import type { ContradictionItem, SessionState, SpecItem } from '../../shared/types.js';
import { generateTextWithTimeout, getModels, isGeminiConfigured } from './geminiClient.js';

export interface FollowUpEmailResult {
  subject: string;
  body: string;
  openQuestions: string[];
  contradictionNotes: string[];
  engine: 'gemini' | 'fallback';
}

interface GeminiEmailPayload {
  subject?: string;
  body?: string;
  openQuestions?: string[];
  contradictionNotes?: string[];
}

function formatMs(ms?: number): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '0:00';
  const totalSec = Math.floor(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function getClientGreetingName(session: SessionState): string {
  const clientSeg = session.transcript.find((t) => t.speaker === 'client' && t.speakerName?.trim());
  if (clientSeg?.speakerName) {
    const raw = clientSeg.speakerName.trim();
    if (/^dr\.?\s+/i.test(raw)) {
      const parts = raw.split(/\s+/);
      return parts.slice(0, 2).join(' ');
    }
    return raw.split(/\s+/)[0];
  }
  return 'there';
}

function getEngineerName(session: SessionState): string {
  const engSeg = session.transcript.find((t) => t.speaker === 'engineer' && t.speakerName?.trim());
  if (engSeg?.speakerName) {
    return engSeg.speakerName.trim().split(/\s+/)[0];
  }
  return 'Alex';
}

function stripInternalVersionLabels(text: string): string {
  return text
    .replace(/[ \t]*\(\s*v\d+(?:\.\d+)?\s*\)/gi, '')
    .replace(/[ \t]*\bv\d+(?:\.\d+)?\b/gi, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ ([.,;:!?])/g, '$1')
    .trim();
}

function buildArtifactSummaryLines(session: SessionState): string[] {
  const lines: string[] = [];
  const htmlVersions = session.artifacts.html ?? [];
  const archVersions = session.artifacts.arch ?? [];
  const slidesVersions = session.artifacts.slides ?? [];

  if (htmlVersions.length > 0) {
    const latest = htmlVersions[htmlVersions.length - 1];
    const summary = stripInternalVersionLabels(latest.summary);
    lines.push(
      summary
        ? `The interactive prototype: ${summary}`
        : 'The interactive prototype tailored to your workflow',
    );
  }
  if (archVersions.length > 0) {
    const latest = archVersions[archVersions.length - 1];
    const summary = stripInternalVersionLabels(latest.summary);
    lines.push(
      summary
        ? `The GCP & agent architecture: ${summary}`
        : 'The GCP & agent architecture for production deployment',
    );
  }
  if (slidesVersions.length > 0) {
    const latest = slidesVersions[slidesVersions.length - 1];
    const summary = stripInternalVersionLabels(latest.summary);
    lines.push(
      summary
        ? `The proposal slides: ${summary}`
        : 'The proposal slides summarizing scope and pilot plan',
    );
  }

  if (lines.length === 0) {
    const reqs = session.specs.filter((s) => s.category === 'requirement');
    lines.push(
      reqs.length > 0
        ? `The interactive prototype & specification covering ${reqs
            .slice(0, 3)
            .map((r) => stripInternalVersionLabels(r.title))
            .join(', ')}`
        : 'The interactive prototype and timestamped requirements specification',
    );
  }

  return lines;
}

function formatOpenQuestions(session: SessionState): string[] {
  const openQs = session.specs.filter((s: SpecItem) => s.category === 'open_question');
  return openQs.map((q) => {
    const ts = formatMs(q.anchor?.startMs);
    const detail = q.detail && q.detail.toLowerCase() !== q.title.toLowerCase() ? ` — ${q.detail}` : '';
    return `[${ts}] ${q.title}${detail}`;
  });
}

function formatContradictionNotes(session: SessionState): string[] {
  return session.contradictions.map((c: ContradictionItem) => {
    const tA = formatMs(c.anchorA?.startMs);
    const tB = formatMs(c.anchorB?.startMs);
    const status = c.resolved && c.chosenPath ? `Proposed resolution: ${c.chosenPath}` : c.explanation;
    return `${c.title} (${tA} "${c.anchorA.quote}" vs. ${tB} "${c.anchorB.quote}") — ${status}`;
  });
}

function buildFallbackEmail(opts: { session: SessionState; shareUrl: string }): FollowUpEmailResult {
  const { session, shareUrl } = opts;
  const company = session.companyName?.trim() || session.title || 'our discovery session';
  const clientName = getClientGreetingName(session);
  const engineerName = getEngineerName(session);

  const builtLines = buildArtifactSummaryLines(session);
  const openQuestions = formatOpenQuestions(session);
  const contradictionNotes = formatContradictionNotes(session);

  const subject = `${company} — Live prototype & quick items to confirm`;

  const sections: string[] = [
    `Hi ${clientName},`,
    `Thanks for making the time today. Here is the shareable link to everything we built live on the call — it is yours to explore and share with your team:\n${shareUrl}`,
    `What we built live:\n${builtLines.map((l) => `- ${l}`).join('\n')}`,
  ];

  const numberedItems: string[] = [];

  for (const c of session.contradictions) {
    const tA = formatMs(c.anchorA?.startMs);
    const tB = formatMs(c.anchorB?.startMs);
    const proposed =
      c.chosenPath ||
      c.explanation ||
      'keeping the human-in-the-loop guardrail enabled with a one-click fast lane';
    numberedItems.push(
      `Confirm guardrail policy (${c.title}): At ${tA} you mentioned "${c.anchorA.quote}", and later at ${tB} "${c.anchorB.quote}". We held the conflicting action back behind a guardrail — would you like us to proceed with ${proposed}?`,
    );
  }

  for (const q of openQuestions) {
    numberedItems.push(q);
  }

  if (numberedItems.length > 0) {
    sections.push(
      `Quick items to confirm before we kick off the 2-week pilot:\n${numberedItems
        .map((item, idx) => `${idx + 1}. ${item}`)
        .join('\n')}`,
    );
  } else {
    sections.push(
      `Next step: if the live prototype looks aligned, reply with your preferred GCP project in asia-southeast1 and we can stand up the 2-week shadow pilot right away.`,
    );
  }

  sections.push(`Best,\n${engineerName}`);

  return {
    subject: stripInternalVersionLabels(subject),
    body: stripInternalVersionLabels(sections.join('\n\n')),
    openQuestions,
    contradictionNotes,
    engine: 'fallback',
  };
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

export async function generateFollowUpEmail(opts: {
  session: SessionState;
  shareUrl: string;
}): Promise<FollowUpEmailResult> {
  const { session, shareUrl } = opts;
  const fallback = buildFallbackEmail(opts);

  if (!isGeminiConfigured()) {
    return fallback;
  }

  const company = session.companyName?.trim() || session.title || 'Client';
  const clientName = getClientGreetingName(session);
  const engineerName = getEngineerName(session);
  const builtLines = buildArtifactSummaryLines(session);
  const hasHtml = (session.artifacts.html?.length ?? 0) > 0;
  const hasArch = (session.artifacts.arch?.length ?? 0) > 0;
  const hasSlides = (session.artifacts.slides?.length ?? 0) > 0;
  const allowedArtifactLabels = [
    ...(hasHtml ? ['"the interactive prototype"'] : []),
    ...(hasArch ? ['"the GCP & agent architecture"'] : []),
    ...(hasSlides ? ['"the proposal slides"'] : []),
  ];
  const artifactRefGuidance =
    allowedArtifactLabels.length > 0
      ? `Summarize ONLY the artifacts listed under Built Artifacts, referring cleanly to ${allowedArtifactLabels.join(', ')}.`
      : 'Summarize ONLY the artifacts listed under Built Artifacts.';

  const specsContext = session.specs
    .map(
      (s) =>
        `- (${s.category}, ${formatMs(s.anchor?.startMs)}) ${s.title}: ${s.detail}`,
    )
    .join('\n');

  const contradictionsContext = session.contradictions
    .map(
      (c) =>
        `- ${c.title}: [${formatMs(c.anchorA?.startMs)}] "${c.anchorA.quote}" vs [${formatMs(
          c.anchorB?.startMs,
        )}] "${c.anchorB.quote}". Explanation: ${c.explanation}${
          c.chosenPath ? ` | Chosen/Proposed: ${c.chosenPath}` : ''
        }`,
    )
    .join('\n');

  const transcriptExcerpt = session.transcript
    .slice(-12)
    .map((t) => `[${formatMs(t.startMs)}] ${t.speakerName}: ${t.text}`)
    .join('\n');

  const prompt = `Draft a crisp, warm, Forward Deployed Engineer (FDE) follow-up email right after a live discovery call.

Client greeting name: ${clientName}
Company: ${company}
Engineer sign-off name: ${engineerName}
Shareable live workspace URL (MUST be included verbatim in body): ${shareUrl}

Built Artifacts:
${builtLines.map((l) => `- ${l}`).join('\n')}

Grounded Specs & Open Questions:
${specsContext || '(none)'}

Flagged Contradictions (politely ask to confirm each one, referencing both moments and suggesting a practical human-in-the-loop resolution):
${contradictionsContext || '(none)'}

Recent transcript context:
${transcriptExcerpt || '(none)'}

Guidelines:
- Keep it concise, warm, human, and scannable (under 220 words). No corporate fluff.
- Include the exact link ${shareUrl}.
- ${artifactRefGuidance}${!hasSlides ? ' Do NOT mention slides, a slide deck, or a presentation.' : ''}
- NEVER include internal version numbers or iteration labels (such as v1, v2, v3.0, v8.1, or (vX.Y)) anywhere in the subject or body.
- Number the confirmation items cleanly: first any flagged contradictions (politely contrasting A vs B and offering a practical middle ground), followed by every grounded open question.
- Return ONLY valid JSON with this exact schema:
{
  "subject": "string",
  "body": "string (plain text email body with \\n\\n paragraph breaks)",
  "openQuestions": ["string (each grounded open question)"],
  "contradictionNotes": ["string (each flagged contradiction summary)"]
}`;

  const raw = await generateTextWithTimeout({
    model: getModels().reason,
    thinkingLevel: 'medium',
    systemInstruction:
      'You are an experienced Forward Deployed Engineer writing a crisp, warm, executive-ready follow-up email immediately after a client discovery call. STRICT ARTIFACT ACCURACY: Mention ONLY the artifacts explicitly listed under Built Artifacts. If Slides are NOT listed, NEVER mention slides, a deck, or a presentation. Output strict JSON only.',
    prompt,
    jsonMode: true,
    temperature: 0.35,
    timeoutMs: 32_000,
  });

  if (raw) {
    const parsed = parseJsonSafely<GeminiEmailPayload>(raw);
    if (parsed && typeof parsed.subject === 'string' && typeof parsed.body === 'string') {
      const bodyWithLink = parsed.body.includes(shareUrl)
        ? parsed.body.trim()
        : `${parsed.body.trim()}\n\nLive prototype link: ${shareUrl}`;

      const openQuestions =
        Array.isArray(parsed.openQuestions) && parsed.openQuestions.length > 0
          ? parsed.openQuestions.map((x) => String(x))
          : fallback.openQuestions;

      const contradictionNotes =
        Array.isArray(parsed.contradictionNotes) && parsed.contradictionNotes.length > 0
          ? parsed.contradictionNotes.map((x) => String(x))
          : fallback.contradictionNotes;

      return {
        subject: stripInternalVersionLabels(parsed.subject.trim() || fallback.subject),
        body: stripInternalVersionLabels(bodyWithLink),
        openQuestions,
        contradictionNotes,
        engine: 'gemini',
      };
    }
  }

  return fallback;
}

interface CachedEmailEntry {
  epoch: number;
  createdAt: number;
  specCount: number;
  contradictionCount: number;
  artifactKey: string;
  shareUrl: string;
  promise: Promise<FollowUpEmailResult>;
}

const EMAIL_CACHE_TTL_MS = 90_000;
const emailCache = new Map<string, CachedEmailEntry>();

function buildArtifactCacheKey(session: SessionState): string {
  const hasHtml = (session.artifacts.html?.length ?? 0) > 0 ? '1' : '0';
  const hasArch = (session.artifacts.arch?.length ?? 0) > 0 ? '1' : '0';
  const hasSlides = (session.artifacts.slides?.length ?? 0) > 0 ? '1' : '0';
  return `${hasHtml}-${hasArch}-${hasSlides}`;
}

export function clearFollowUpEmailCache(sessionId: string): void {
  emailCache.delete(sessionId);
}

export function prewarmFollowUpEmail(
  session: SessionState,
  shareUrl?: string,
): Promise<FollowUpEmailResult> {
  const resolvedShareUrl = shareUrl?.trim() || `/share/${session.id}`;
  const existing = emailCache.get(session.id);
  const now = Date.now();
  const artifactKey = buildArtifactCacheKey(session);

  if (existing) {
    const sameEpoch = existing.epoch === session.epoch;
    const unchangedContentWithinWindow =
      existing.specCount === session.specs.length &&
      existing.contradictionCount === session.contradictions.length &&
      existing.artifactKey === artifactKey &&
      Math.abs(session.epoch - existing.epoch) <= 2 &&
      now - existing.createdAt <= EMAIL_CACHE_TTL_MS;
    if (sameEpoch || unchangedContentWithinWindow) {
      return existing.promise;
    }
  }

  const promise = generateFollowUpEmail({
    session,
    shareUrl: resolvedShareUrl,
  }).catch((err) => {
    const current = emailCache.get(session.id);
    if (current?.promise === promise) {
      emailCache.delete(session.id);
    }
    throw err;
  });

  emailCache.set(session.id, {
    epoch: session.epoch,
    createdAt: now,
    specCount: session.specs.length,
    contradictionCount: session.contradictions.length,
    artifactKey,
    shareUrl: resolvedShareUrl,
    promise,
  });

  return promise;
}

export async function getOrGenerateFollowUpEmail(
  session: SessionState,
  shareUrl: string,
): Promise<FollowUpEmailResult> {
  const normalizedShareUrl = shareUrl.trim() || `/share/${session.id}`;
  const existing = emailCache.get(session.id);
  const now = Date.now();

  const canReuseCache =
    Boolean(existing) &&
    (existing!.epoch === session.epoch ||
      (Math.abs(session.epoch - existing!.epoch) <= 2 &&
        now - existing!.createdAt <= EMAIL_CACHE_TTL_MS));

  if (existing && canReuseCache) {
    const cached = await existing.promise;
    if (existing.shareUrl === normalizedShareUrl) {
      return cached;
    }
    const updatedBody = cached.body.includes(existing.shareUrl)
      ? cached.body.split(existing.shareUrl).join(normalizedShareUrl)
      : cached.body.includes(normalizedShareUrl)
        ? cached.body
        : `${cached.body}\n\nLive prototype link: ${normalizedShareUrl}`;
    return {
      ...cached,
      body: updatedBody,
    };
  }

  return prewarmFollowUpEmail(session, normalizedShareUrl);
}
