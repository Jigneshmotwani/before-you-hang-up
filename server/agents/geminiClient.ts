import { GoogleGenAI, ThinkingLevel } from '@google/genai';

export type GeminiThinkingLevel = 'low' | 'medium' | 'high';

const THINKING_LEVEL_MAP: Record<GeminiThinkingLevel, ThinkingLevel> = {
  low: ThinkingLevel.LOW,
  medium: ThinkingLevel.MEDIUM,
  high: ThinkingLevel.HIGH,
};

let runtimeApiKeyOverride: string | null = null;

export function setRuntimeApiKey(key: string | null) {
  runtimeApiKeyOverride = key?.trim() || null;
}

export function getApiKey(): string | undefined {
  return runtimeApiKeyOverride || process.env.GEMINI_API_KEY?.trim() || undefined;
}

export function isGeminiConfigured(): boolean {
  return Boolean(getApiKey());
}

export function getModels() {
  return {
    fast: process.env.GEMINI_FAST_MODEL || 'gemini-4-hydrogen',
    build: process.env.GEMINI_BUILD_MODEL || 'gemini-4-hydrogen',
    reason: process.env.GEMINI_REASON_MODEL || 'gemini-4-neon',
    live: process.env.GEMINI_LIVE_MODEL || 'gemini-3.8-live',
    tts: process.env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-tts',
  };
}

export function createGeminiClient(): GoogleGenAI | null {
  const apiKey = getApiKey();
  if (!apiKey) return null;
  return new GoogleGenAI({ apiKey });
}

function isModelRejectionError(err: unknown): boolean {
  const msg = ((err as Error)?.message || '').toLowerCase();
  return (
    msg.includes('404') ||
    msg.includes('not found') ||
    msg.includes('not supported') ||
    msg.includes('invalid model') ||
    msg.includes('unknown model')
  );
}

async function callGenerateContentOnce(
  ai: GoogleGenAI,
  opts: {
    model: string;
    systemInstruction?: string;
    prompt: string;
    jsonMode?: boolean;
    temperature?: number;
    maxOutputTokens?: number;
    thinkingLevel?: GeminiThinkingLevel;
    signal?: AbortSignal;
    timeoutMs: number;
  },
): Promise<string | null> {
  if (opts.signal?.aborted) {
    throw new Error('aborted');
  }

  let timer: NodeJS.Timeout | undefined;
  let onAbort: (() => void) | undefined;

  const racePromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('gemini_timeout')), opts.timeoutMs);
    if (opts.signal) {
      onAbort = () => reject(new Error('aborted'));
      opts.signal.addEventListener('abort', onAbort, { once: true });
    }
  });

  try {
    const callStartedAt = Date.now();
    const call = ai.models.generateContent({
      model: opts.model,
      contents: opts.prompt,
      config: {
        systemInstruction: opts.systemInstruction,
        temperature: opts.temperature ?? 0.3,
        ...(typeof opts.maxOutputTokens === 'number' ? { maxOutputTokens: opts.maxOutputTokens } : {}),
        ...(opts.jsonMode ? { responseMimeType: 'application/json' } : {}),
        ...(opts.thinkingLevel
          ? { thinkingConfig: { thinkingLevel: THINKING_LEVEL_MAP[opts.thinkingLevel] } }
          : {}),
      },
    });
    const res = await Promise.race([call, racePromise]);
    const text = res.text ?? null;
    const elapsedMs = Date.now() - callStartedAt;
    const thoughts = res.usageMetadata?.thoughtsTokenCount;
    console.log(
      `[Gemini] OK (${opts.model}, thinking=${opts.thinkingLevel ?? 'default'}) in ${elapsedMs}ms (${text?.length ?? 0} chars${typeof thoughts === 'number' ? `, thoughts=${thoughts}` : ''})`,
    );
    return text;
  } finally {
    if (timer) clearTimeout(timer);
    if (opts.signal && onAbort) {
      opts.signal.removeEventListener('abort', onAbort);
    }
  }
}

export async function generateTextWithTimeout(opts: {
  model: string;
  systemInstruction?: string;
  prompt: string;
  jsonMode?: boolean;
  temperature?: number;
  maxOutputTokens?: number;
  thinkingLevel?: GeminiThinkingLevel;
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<string | null> {
  const ai = createGeminiClient();
  if (!ai) return null;

  const models = getModels();
  const defaultTimeoutMs =
    opts.model === models.reason
      ? 35_000
      : opts.thinkingLevel
        ? 30_000
        : 12_000;
  const timeoutMs = opts.timeoutMs ?? defaultTimeoutMs;
  const startedAt = Date.now();

  try {
    return await callGenerateContentOnce(ai, {
      ...opts,
      timeoutMs,
    });
  } catch (err) {
    const msg = (err as Error)?.message || '';
    if (msg === 'aborted' || opts.signal?.aborted) {
      return null;
    }

    if (msg === 'gemini_timeout') {
      console.warn(`[Gemini] Call timed out (${opts.model}) after ${timeoutMs}ms`);
      return null;
    }

    const remainingMs = Math.max(4_000, timeoutMs - (Date.now() - startedAt));

    // Retry once without thinkingConfig if thinkingLevel was supplied (or if model string was rejected)
    if (opts.thinkingLevel) {
      console.warn(
        `[Gemini] Call failed with thinkingLevel=${opts.thinkingLevel} (${opts.model}): ${msg}. Retrying without thinkingConfig...`,
      );
      try {
        return await callGenerateContentOnce(ai, {
          ...opts,
          thinkingLevel: undefined,
          timeoutMs: remainingMs,
        });
      } catch (retryErr) {
        const retryMsg = (retryErr as Error)?.message || '';
        if (retryMsg === 'aborted' || opts.signal?.aborted) return null;

        // If the model string itself is rejected by the API, fall back once to gemini-2.5-flash without thinkingConfig
        if (isModelRejectionError(retryErr) && opts.model !== 'gemini-2.5-flash') {
          console.warn(
            `[Gemini] Model ${opts.model} rejected (${retryMsg}). Retrying once on gemini-2.5-flash without thinkingConfig...`,
          );
          try {
            return await callGenerateContentOnce(ai, {
              ...opts,
              model: 'gemini-2.5-flash',
              thinkingLevel: undefined,
              timeoutMs: Math.max(4_000, timeoutMs - (Date.now() - startedAt)),
            });
          } catch (fallbackErr) {
            if ((fallbackErr as Error)?.message !== 'aborted') {
              console.warn(`[Gemini] Fallback call failed (gemini-2.5-flash):`, (fallbackErr as Error)?.message);
            }
            return null;
          }
        }

        console.warn(`[Gemini] Retry without thinkingConfig failed (${opts.model}):`, retryMsg);
        return null;
      }
    }

    // No thinkingLevel was set, but if the model string itself was rejected, retry once on gemini-2.5-flash
    if (isModelRejectionError(err) && opts.model !== 'gemini-2.5-flash') {
      console.warn(
        `[Gemini] Model ${opts.model} rejected (${msg}). Retrying once on gemini-2.5-flash...`,
      );
      try {
        return await callGenerateContentOnce(ai, {
          ...opts,
          model: 'gemini-2.5-flash',
          thinkingLevel: undefined,
          timeoutMs: remainingMs,
        });
      } catch (fallbackErr) {
        if ((fallbackErr as Error)?.message !== 'aborted') {
          console.warn(`[Gemini] Fallback call failed (gemini-2.5-flash):`, (fallbackErr as Error)?.message);
        }
        return null;
      }
    }

    console.warn(`[Gemini] Call failed (${opts.model}):`, msg);
    return null;
  }
}
