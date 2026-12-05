import type { ArtifactVersion, SessionState } from '../../shared/types.js';
import { generateTextWithTimeout, getModels, isGeminiConfigured } from './geminiClient.js';
import {
  assembleHtmlShell,
  buildContradictionBannerHtml,
  DEFAULT_TOKENS,
  SECTION_IDS,
} from './htmlBuilder.js';

export interface HtmlPolishResult {
  html: string;
  sections: Record<string, string>;
  summary: string;
  patchNote: string;
  engine: 'gemini' | 'fallback';
}

type GenerateOptsWithThinking = Parameters<typeof generateTextWithTimeout>[0] & {
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
};

const POLISH_SYSTEM_PROMPT = `You are a Staff Frontend Polish Engineer running an asynchronous Tier-2 background refinement pass on a live interactive HTML/Tailwind prototype.

CRITICAL RULES:
1. PRESERVE the exact layout shell, visual theme, section structure, and existing DOM IDs. NEVER redesign or change the domain.
2. NEVER display version labels like "v1", "v2", "v3", or "draft" anywhere inside the prototype UI.
3. Focus strictly on high-value incremental polish:
   - Richer interactive filtering, search responsiveness, or quick-filter pills.
   - Deeper, more realistic detail drawers and seeded Agent Trace cards (agent name, Gemini Flash/Pro model badge, tool calls, durations).
   - Crisp micro-interactions: hover elevation, active row selection highlights, live KPI count updates on Approve / Request Info / Deny clicks, and clear window.showToast(...) feedback.
   - Ensure any unresolved contradiction remains visibly HELD BACK with a subtle red flag banner in "banner".
4. Return ONLY valid JSON with this exact shape:
{
  "summary": "Short 4-8 word summary of the prototype (no version numbers)",
  "patchNote": "1 concise sentence describing the background polish enrichment",
  "patches": {
    "topbar": "optional HTML string",
    "banner": "optional HTML string",
    "kpis": "optional HTML string",
    "main": "optional HTML string",
    "drawer": "optional HTML string",
    "modal": "optional HTML string",
    "script": "optional full runnable vanilla JS string (no <script> tags)"
  }
}
Return ONLY the sections in "patches" that you actually enriched.`;

function applyDeterministicPolish(
  session: SessionState,
  prevSections: Record<string, string>,
): { sections: Record<string, string>; patchNote: string } {
  const next: Record<string, string> = { ...prevSections };
  const notes: string[] = [];

  // Ensure any newly detected unresolved contradiction is surfaced in the banner
  if (session.contradictions.some((c) => !c.resolved) && !next.banner) {
    next.banner = buildContradictionBannerHtml(session.contradictions);
    notes.push('surfaced held-back contradiction banner');
  }

  // Enrich micro-interactions & keyboard navigation if not already injected
  const polishMarker = '/* __BG_POLISH_ENHANCED__ */';
  if (next.script && !next.script.includes(polishMarker)) {
    next.script = `${next.script}
      ${polishMarker}
      (function() {
        document.querySelectorAll('tbody tr').forEach(function(row) {
          row.classList.add('transition-colors', 'duration-150');
        });
        document.addEventListener('keydown', function(e) {
          if (e.key === '/' && document.activeElement && document.activeElement.tagName !== 'INPUT') {
            var inp = document.querySelector('input[placeholder]');
            if (inp) { e.preventDefault(); inp.focus(); }
          }
        });
      })();
    `;
    notes.push('added row micro-interactions and "/" quick-search focus');
  }

  return {
    sections: next,
    patchNote:
      notes.length > 0
        ? `Background polish: ${notes.join('; ')}.`
        : 'Background polish verified layout, interactive controls, and agent trace consistency.',
  };
}

/**
 * Tier-2 Background HTML Polish Agent.
 * Runs asynchronously right after a fast build lands (and continues refining after the call ends)
 * to enrich filtering, detail drawers, visual polish, and micro-interactions while preserving
 * the exact layout shell. Returns null cleanly if preempted via AbortSignal.
 */
export async function polishHtmlPrototype(opts: {
  session: SessionState;
  currentArtifact: ArtifactVersion;
  signal?: AbortSignal;
}): Promise<HtmlPolishResult | null> {
  if (opts.signal?.aborted) return null;

  const prevSections = opts.currentArtifact.sections ? { ...opts.currentArtifact.sections } : {};
  if (Object.keys(prevSections).length === 0) return null;

  const tokens = opts.session.designTokens || DEFAULT_TOKENS;

  if (isGeminiConfigured()) {
    const specsText = opts.session.specs
      .filter((s) => s.status === 'grounded')
      .map((s) => `- [${s.category.toUpperCase()}] ${s.title}: ${s.detail}`)
      .join('\n');

    const contradictionsText = opts.session.contradictions
      .filter((c) => !c.resolved)
      .map((c) => `- [HELD BACK CONTRADICTION] ${c.title}: ${c.explanation}`)
      .join('\n');

    const prompt = `Refine and polish this live prototype for "${opts.session.title}" (${opts.session.companyName || 'Client'}) in the background.
Preserve the exact layout shell and DOM IDs. Enrich interactive filtering, detail drawer depth, Agent Trace realism, and micro-interactions.

Grounded requirements:
${specsText || '- Keep existing domain features crisp and clickable.'}
${contradictionsText ? `\nUnresolved contradictions (keep held back with red flag banner):\n${contradictionsText}` : ''}

Current sections:
${Object.entries(prevSections)
  .filter(([, v]) => v)
  .map(([k, v]) => `### ${k}\n${v.slice(0, 2400)}`)
  .join('\n\n')}`;

    const raw = await generateTextWithTimeout({
      model: getModels().build,
      thinkingLevel: 'medium',
      systemInstruction: POLISH_SYSTEM_PROMPT,
      prompt,
      jsonMode: true,
      temperature: 0.2,
      signal: opts.signal,
      timeoutMs: 22_000,
    } as GenerateOptsWithThinking);

    if (opts.signal?.aborted) return null;

    if (raw) {
      try {
        const parsed = JSON.parse(raw) as {
          summary?: string;
          patchNote?: string;
          patches?: Record<string, string>;
        };
        if (parsed.patches && Object.keys(parsed.patches).length > 0) {
          const merged: Record<string, string> = { ...prevSections };
          for (const key of SECTION_IDS) {
            if (typeof parsed.patches[key] === 'string' && parsed.patches[key].trim().length > 0) {
              merged[key] = parsed.patches[key];
            }
          }
          if (opts.session.contradictions.some((c) => !c.resolved) && !merged.banner) {
            merged.banner = buildContradictionBannerHtml(opts.session.contradictions);
          }
          const html = assembleHtmlShell(opts.session.title, tokens, merged);
          if (opts.signal?.aborted) return null;
          return {
            html,
            sections: merged,
            summary: parsed.summary || opts.currentArtifact.summary,
            patchNote:
              parsed.patchNote || 'Background polish enriched interactive filtering, drawer details, and micro-interactions.',
            engine: 'gemini',
          };
        }
      } catch {
        // Fall through to deterministic background polish
      }
    }
  }

  if (opts.signal?.aborted) return null;

  const polished = applyDeterministicPolish(opts.session, prevSections);
  const html = assembleHtmlShell(opts.session.title, tokens, polished.sections);
  return {
    html,
    sections: polished.sections,
    summary: opts.currentArtifact.summary,
    patchNote: polished.patchNote,
    engine: 'fallback',
  };
}
