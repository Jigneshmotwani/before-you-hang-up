/**
 * Generates Sample Call A (Kestrel General Insurance: "Claims Copilot") audio and
 * millisecond-accurate transcript timing:
 *   - public/audio/kestrel.mp3
 *   - public/audio/kestrel-transcript.json
 *
 * Primary TTS: ElevenLabs Text-to-Speech API (`ELEVENLABS_API_KEY` from `.env`)
 *   - Model: `eleven_turbo_v2_5` (fallback: `eleven_multilingual_v2`), output `mp3_44100_128`
 *   - Voices: resolved from `GET /v1/voices` (preferred: George for Alex FDE, Daniel/Brian for Daniel Ong)
 * Automatic fallback: Gemini TTS via `@google/genai` (`GEMINI_TTS_MODEL` / `gemini-3.8-flash-tts`)
 *   - Alex (FDE): Puck
 *   - Daniel Ong (Head of Claims Operations): Charon
 */

import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import { KESTREL_SCRIPT, type ScriptLine } from '../server/data/calls/kestrel.js';
import type { SampleCallUtterance } from '../shared/types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const OUTPUT_DIR = path.join(ROOT_DIR, 'public', 'audio');
const OUTPUT_MP3 = path.join(OUTPUT_DIR, 'kestrel.mp3');
const OUTPUT_JSON = path.join(OUTPUT_DIR, 'kestrel-transcript.json');

const FFMPEG = fs.existsSync('/opt/homebrew/bin/ffmpeg') ? '/opt/homebrew/bin/ffmpeg' : 'ffmpeg';
const FFPROBE = fs.existsSync('/opt/homebrew/bin/ffprobe') ? '/opt/homebrew/bin/ffprobe' : 'ffprobe';
const SAY = '/usr/bin/say';

const ELEVENLABS_API_KEY = process.env.ELEVENLABS_API_KEY || '';
const ELEVENLABS_BASE_URL = 'https://api.elevenlabs.io/v1';
const ELEVENLABS_MODELS = [
  process.env.ELEVENLABS_MODEL || 'eleven_turbo_v2_5',
  'eleven_multilingual_v2',
].filter((m, idx, arr) => Boolean(m) && arr.indexOf(m) === idx);

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_TTS_MODEL = process.env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-tts';
const GEMINI_FALLBACK_MODELS = [
  GEMINI_TTS_MODEL,
  'gemini-3.8-flash-tts',
  'gemini-2.5-flash-preview-tts',
].filter((m, idx, arr) => Boolean(m) && arr.indexOf(m) === idx);

const SAMPLE_RATE = 44100;
const LEAD_IN_MS = 300;
const CONCURRENCY = 4;

const ai = GEMINI_API_KEY ? new GoogleGenAI({ apiKey: GEMINI_API_KEY }) : null;

const PREFERRED_ENGINEER_VOICES = [
  { id: 'JBFqnCBsd6RMkjVDRZzb', name: 'George' },
  { id: 'TX3LPaxmHKxFdv7VOQHJ', name: 'Liam' },
  { id: 'cjVigY5qzO86Huf0OWal', name: 'Eric' },
];

const PREFERRED_CLIENT_VOICES = [
  { id: 'onwK4e9ZLuTAKqWW03F9', name: 'Daniel' },
  { id: 'nPczCjzI2devNBz1zQrb', name: 'Brian' },
  { id: 'iP95p4xoKVk53GoZ742B', name: 'Chris' },
];

interface ElevenLabsVoice {
  voice_id: string;
  name: string;
  labels?: Record<string, string>;
}

interface ResolvedVoice {
  id: string;
  name: string;
}

function probeDurationSec(filePath: string): number {
  const out = execFileSync(
    FFPROBE,
    [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      filePath,
    ],
    { encoding: 'utf8' }
  ).trim();
  const sec = Number.parseFloat(out);
  if (!Number.isFinite(sec) || sec <= 0) {
    throw new Error(`Invalid duration from ffprobe for ${filePath}: "${out}"`);
  }
  return sec;
}

function generateSilenceWav(durationMs: number, outPath: string): number {
  const durationSec = (durationMs / 1000).toFixed(4);
  execFileSync(
    FFMPEG,
    [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      `anullsrc=r=${SAMPLE_RATE}:cl=mono`,
      '-t',
      durationSec,
      '-c:a',
      'pcm_s16le',
      outPath,
    ],
    { stdio: 'inherit' }
  );
  return probeDurationSec(outPath);
}

function parsePcmRate(mimeType?: string): number {
  if (!mimeType) return 24000;
  const match = mimeType.match(/rate=(\d+)/i);
  if (match) {
    const parsed = Number.parseInt(match[1], 10);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 24000;
}

async function fetchAvailableVoices(): Promise<ElevenLabsVoice[]> {
  const res = await fetch(`${ELEVENLABS_BASE_URL}/voices`, {
    headers: {
      'xi-api-key': ELEVENLABS_API_KEY,
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`ElevenLabs GET /v1/voices failed (${res.status}): ${body.slice(0, 300)}`);
  }
  const data = (await res.json()) as { voices?: ElevenLabsVoice[] };
  return data.voices ?? [];
}

async function resolveElevenLabsVoices(): Promise<{
  engineer: ResolvedVoice;
  client: ResolvedVoice;
}> {
  let available: ElevenLabsVoice[] = [];
  try {
    available = await fetchAvailableVoices();
    console.log(`Fetched ${available.length} voices from ElevenLabs /v1/voices.`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`Could not list /v1/voices (${msg}); using default voice IDs directly.`);
    return {
      engineer: PREFERRED_ENGINEER_VOICES[0],
      client: PREFERRED_CLIENT_VOICES[0],
    };
  }

  const byId = new Map(available.map((v) => [v.voice_id, v]));

  const pickPreferred = (
    preferred: ResolvedVoice[],
    excludeId?: string
  ): ResolvedVoice | null => {
    for (const candidate of preferred) {
      if (candidate.id === excludeId) continue;
      const found = byId.get(candidate.id);
      if (found) {
        return { id: found.voice_id, name: found.name };
      }
    }
    return null;
  };

  const maleVoices = available.filter(
    (v) => v.labels?.gender?.toLowerCase() === 'male'
  );
  const pool = maleVoices.length >= 2 ? maleVoices : available;

  let engineer = pickPreferred(PREFERRED_ENGINEER_VOICES);
  if (!engineer && pool.length > 0) {
    engineer = { id: pool[0].voice_id, name: pool[0].name };
  }
  if (!engineer) {
    engineer = PREFERRED_ENGINEER_VOICES[0];
  }

  let client = pickPreferred(PREFERRED_CLIENT_VOICES, engineer.id);
  if (!client) {
    const fallbackClient = pool.find((v) => v.voice_id !== engineer!.id);
    if (fallbackClient) {
      client = { id: fallbackClient.voice_id, name: fallbackClient.name };
    } else {
      client = PREFERRED_CLIENT_VOICES[0];
    }
  }

  return { engineer, client };
}

class ElevenLabsAuthError extends Error {}

async function synthesizeWithElevenLabs(
  item: ScriptLine,
  voice: ResolvedVoice,
  mp3Path: string,
  wavPath: string
): Promise<{ sec: number; modelUsed: string; voiceUsed: string }> {
  if (!ELEVENLABS_API_KEY) {
    throw new ElevenLabsAuthError('ELEVENLABS_API_KEY is not set');
  }

  let lastErr: unknown;

  for (const modelId of ELEVENLABS_MODELS) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const url = `${ELEVENLABS_BASE_URL}/text-to-speech/${encodeURIComponent(
          voice.id
        )}?output_format=mp3_44100_128`;

        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'xi-api-key': ELEVENLABS_API_KEY,
            'Content-Type': 'application/json',
            Accept: 'audio/mpeg',
          },
          body: JSON.stringify({
            text: item.text,
            model_id: modelId,
            voice_settings: {
              stability: 0.45,
              similarity_boost: 0.78,
              style: 0.15,
              use_speaker_boost: true,
            },
          }),
        });

        if (res.status === 401 || res.status === 403) {
          const errBody = await res.text().catch(() => '');
          throw new ElevenLabsAuthError(
            `ElevenLabs TTS HTTP ${res.status}: ${errBody.slice(0, 300)}`
          );
        }

        if (!res.ok) {
          const errBody = await res.text().catch(() => '');
          throw new Error(
            `ElevenLabs TTS HTTP ${res.status} (${modelId}, voice=${voice.name}): ${errBody.slice(0, 300)}`
          );
        }

        const audioBuf = Buffer.from(await res.arrayBuffer());
        if (audioBuf.length < 256) {
          throw new Error(`ElevenLabs returned unexpectedly small audio (${audioBuf.length} bytes)`);
        }

        fs.writeFileSync(mp3Path, audioBuf);

        execFileSync(
          FFMPEG,
          [
            '-y',
            '-v',
            'error',
            '-i',
            mp3Path,
            '-ar',
            String(SAMPLE_RATE),
            '-ac',
            '1',
            '-af',
            'highpass=f=80,dynaudnorm=f=150:g=11',
            '-c:a',
            'pcm_s16le',
            wavPath,
          ],
          { stdio: 'inherit' }
        );

        const sec = probeDurationSec(wavPath);
        return { sec, modelUsed: `elevenlabs:${modelId}`, voiceUsed: voice.name };
      } catch (err) {
        if (err instanceof ElevenLabsAuthError) {
          throw err;
        }
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('HTTP 404')) {
          break;
        }
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 1000 * attempt));
        }
      }
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

async function synthesizeWithGeminiTts(
  item: ScriptLine,
  rawPath: string,
  wavPath: string
): Promise<{ sec: number; modelUsed: string; voiceUsed: string }> {
  if (!ai) {
    throw new Error('GEMINI_API_KEY is not set');
  }

  const voiceName = item.speaker === 'engineer' ? 'Puck' : 'Charon';
  let lastErr: unknown;

  for (const model of GEMINI_FALLBACK_MODELS) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents: [{ parts: [{ text: item.text }] }],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
          },
        });

        const parts = response.candidates?.[0]?.content?.parts ?? [];
        const audioPart = parts.find((p) => p.inlineData?.data);
        const inlineData = audioPart?.inlineData;
        if (!inlineData?.data) {
          throw new Error(`No inlineData audio returned by ${model}`);
        }

        const audioBuf = Buffer.from(inlineData.data, 'base64');
        const mimeType = inlineData.mimeType || 'audio/L16;rate=24000';
        fs.writeFileSync(rawPath, audioBuf);

        const isRawPcm =
          mimeType.toLowerCase().includes('l16') || mimeType.toLowerCase().includes('pcm');

        const ffmpegArgs = isRawPcm
          ? [
              '-y',
              '-v',
              'error',
              '-f',
              's16le',
              '-ar',
              String(parsePcmRate(mimeType)),
              '-ac',
              '1',
              '-i',
              rawPath,
            ]
          : ['-y', '-v', 'error', '-i', rawPath];

        ffmpegArgs.push(
          '-ar',
          String(SAMPLE_RATE),
          '-ac',
          '1',
          '-af',
          'highpass=f=80,dynaudnorm=f=150:g=11',
          '-c:a',
          'pcm_s16le',
          wavPath
        );

        execFileSync(FFMPEG, ffmpegArgs, { stdio: 'inherit' });
        const sec = probeDurationSec(wavPath);
        return { sec, modelUsed: model, voiceUsed: voiceName };
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('404') || msg.includes('NOT_FOUND') || msg.includes('not found')) {
          break;
        }
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 1200 * attempt));
        }
      }
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

function synthesizeWithMacSay(item: ScriptLine, aiffPath: string, wavPath: string): number {
  const macVoice = item.speaker === 'engineer' ? 'Reed (English (US))' : 'Daniel';
  execFileSync(SAY, ['-v', macVoice, '-r', '175', '-o', aiffPath, '--', item.text], {
    stdio: 'inherit',
  });
  execFileSync(
    FFMPEG,
    [
      '-y',
      '-v',
      'error',
      '-i',
      aiffPath,
      '-ar',
      String(SAMPLE_RATE),
      '-ac',
      '1',
      '-af',
      'highpass=f=80,dynaudnorm=f=150:g=11',
      '-c:a',
      'pcm_s16le',
      wavPath,
    ],
    { stdio: 'inherit' }
  );
  return probeDurationSec(wavPath);
}

async function runPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;

  async function next() {
    while (nextIdx < items.length) {
      const i = nextIdx++;
      results[i] = await worker(items[i], i);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => next());
  await Promise.all(workers);
  return results;
}

async function main() {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'byhu-kestrel-audio-'));

  try {
    let elevenLabsEnabled = Boolean(ELEVENLABS_API_KEY);
    let elVoices = {
      engineer: PREFERRED_ENGINEER_VOICES[0],
      client: PREFERRED_CLIENT_VOICES[0],
    };

    if (elevenLabsEnabled) {
      elVoices = await resolveElevenLabsVoices();
      console.log(
        `ElevenLabs primary voices -> Alex (FDE): ${elVoices.engineer.name} (${elVoices.engineer.id}), Daniel Ong: ${elVoices.client.name} (${elVoices.client.id})`
      );
    } else {
      console.warn('ELEVENLABS_API_KEY not set; using Gemini TTS fallback.');
    }

    console.log(
      `Synthesizing ${KESTREL_SCRIPT.length} utterances (primary: ElevenLabs ${ELEVENLABS_MODELS[0]}, fallback: Gemini TTS ${GEMINI_TTS_MODEL})...`
    );

    const synthesized = await runPool(KESTREL_SCRIPT, CONCURRENCY, async (item, i) => {
      const idx = String(i + 1).padStart(2, '0');
      const mp3Path = path.join(tmpDir, `${idx}-${item.id}.mp3`);
      const rawPath = path.join(tmpDir, `${idx}-${item.id}.pcm`);
      const aiffPath = path.join(tmpDir, `${idx}-${item.id}.aiff`);
      const wavPath = path.join(tmpDir, `${idx}-${item.id}.wav`);

      if (elevenLabsEnabled) {
        try {
          const voice = item.speaker === 'engineer' ? elVoices.engineer : elVoices.client;
          const { sec, modelUsed, voiceUsed } = await synthesizeWithElevenLabs(
            item,
            voice,
            mp3Path,
            wavPath
          );
          console.log(
            `[${idx}/${KESTREL_SCRIPT.length}] ${item.id} (${voiceUsed} via ${modelUsed}): ${sec.toFixed(2)}s`
          );
          return { item, wavPath, speechSec: sec, engine: modelUsed, voiceUsed };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (err instanceof ElevenLabsAuthError) {
            if (elevenLabsEnabled) {
              console.warn(
                `ElevenLabs auth/permission error (${msg}); switching remaining utterances to Gemini TTS fallback (${GEMINI_TTS_MODEL}).`
              );
              elevenLabsEnabled = false;
            }
          } else {
            console.warn(
              `[${idx}/${KESTREL_SCRIPT.length}] ElevenLabs failed for ${item.id} (${msg}); falling back to Gemini TTS.`
            );
          }
        }
      }

      try {
        const { sec, modelUsed, voiceUsed } = await synthesizeWithGeminiTts(item, rawPath, wavPath);
        console.log(
          `[${idx}/${KESTREL_SCRIPT.length}] ${item.id} (${voiceUsed} via ${modelUsed}): ${sec.toFixed(2)}s`
        );
        return { item, wavPath, speechSec: sec, engine: modelUsed, voiceUsed };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(
          `[${idx}/${KESTREL_SCRIPT.length}] Gemini TTS failed for ${item.id} (${msg}); falling back to macOS say.`
        );
        const sec = synthesizeWithMacSay(item, aiffPath, wavPath);
        return { item, wavPath, speechSec: sec, engine: 'macos-say', voiceUsed: 'macOS-say' };
      }
    });

    const concatEntries: string[] = [];
    const utterances: SampleCallUtterance[] = [];
    let cursorSec = 0;

    if (LEAD_IN_MS > 0) {
      const leadInPath = path.join(tmpDir, '00-lead-in.wav');
      const leadInSec = generateSilenceWav(LEAD_IN_MS, leadInPath);
      concatEntries.push(leadInPath);
      cursorSec += leadInSec;
    }

    for (let i = 0; i < synthesized.length; i++) {
      const { item, wavPath, speechSec } = synthesized[i];
      const idx = String(i + 1).padStart(2, '0');

      const startMs = Math.round(cursorSec * 1000);
      cursorSec += speechSec;
      const endMs = Math.round(cursorSec * 1000);

      concatEntries.push(wavPath);

      utterances.push({
        id: item.id,
        speaker: item.speaker,
        speakerName: item.speakerName,
        text: item.text,
        startMs,
        endMs,
        ...(item.tags ? { tags: item.tags } : {}),
        ...(item.triggerHint ? { triggerHint: item.triggerHint } : {}),
      });

      if (item.pauseAfterMs > 0) {
        const pausePath = path.join(tmpDir, `${idx}-${item.id}-pause.wav`);
        const pauseSec = generateSilenceWav(item.pauseAfterMs, pausePath);
        concatEntries.push(pausePath);
        cursorSec += pauseSec;
      }
    }

    const concatListPath = path.join(tmpDir, 'concat.txt');
    const concatBody = concatEntries
      .map((p) => `file '${p.replace(/'/g, "'\\''")}'`)
      .join('\n');
    fs.writeFileSync(concatListPath, `${concatBody}\n`, 'utf8');

    console.log(`Concatenating ${concatEntries.length} segments -> ${OUTPUT_MP3}...`);
    execFileSync(
      FFMPEG,
      [
        '-y',
        '-v',
        'error',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        concatListPath,
        '-ar',
        String(SAMPLE_RATE),
        '-ac',
        '1',
        '-c:a',
        'libmp3lame',
        '-b:a',
        '128k',
        OUTPUT_MP3,
      ],
      { stdio: 'inherit' }
    );

    const finalMp3Sec = probeDurationSec(OUTPUT_MP3);
    const durationMs = Math.round(finalMp3Sec * 1000);

    const payload = {
      durationMs,
      utterances,
    };

    fs.writeFileSync(OUTPUT_JSON, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');

    const engineCounts = synthesized.reduce<Record<string, number>>((acc, s) => {
      acc[s.engine] = (acc[s.engine] || 0) + 1;
      return acc;
    }, {});
    const mp3SizeKb = (fs.statSync(OUTPUT_MP3).size / 1024).toFixed(1);
    console.log(
      `Done! Generated ${OUTPUT_MP3} (${mp3SizeKb} KB, ${(durationMs / 1000).toFixed(2)}s / ${durationMs}ms)`
    );
    console.log(
      `Wrote transcript timing to ${OUTPUT_JSON} (${utterances.length} utterances, engines: ${JSON.stringify(engineCounts)}).`
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
