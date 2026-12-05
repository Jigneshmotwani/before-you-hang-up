import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import { NORTHPOINT_SCRIPT } from '../server/data/calls/northpoint.js';
import type { SampleCallUtterance } from '../shared/types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

const OUTPUT_DIR = path.join(ROOT_DIR, 'public', 'audio');
const OUTPUT_MP3 = path.join(OUTPUT_DIR, 'northpoint.mp3');
const OUTPUT_JSON = path.join(OUTPUT_DIR, 'northpoint-transcript.json');

const FFMPEG = fs.existsSync('/opt/homebrew/bin/ffmpeg') ? '/opt/homebrew/bin/ffmpeg' : 'ffmpeg';
const FFPROBE = fs.existsSync('/opt/homebrew/bin/ffprobe') ? '/opt/homebrew/bin/ffprobe' : 'ffprobe';

const ELEVENLABS_API_KEY = process.env.ELEVENLABS_API_KEY?.trim();
const ELEVENLABS_BASE_URL = 'https://api.elevenlabs.io/v1';
const ELEVENLABS_MODEL_ID = process.env.ELEVENLABS_TTS_MODEL?.trim() || 'eleven_turbo_v2_5';
const ELEVENLABS_OUTPUT_FORMAT = 'mp3_44100_128';

const GEMINI_API_KEY = process.env.GEMINI_API_KEY?.trim();
const GEMINI_TTS_MODEL = process.env.GEMINI_TTS_MODEL?.trim() || 'gemini-3.8-flash-tts';

// Preferred ElevenLabs voices: George (Alex FDE) & Jessica / Matilda (Dr Farah Rahman)
const PREFERRED_ENGINEER_VOICES = [
  { id: 'JBFqnCBsd6RMkjVDRZzb', name: 'George' },
  { id: 'TX3LPaxmHKxFdv7VOQHJ', name: 'Liam' },
  { id: 'iP95p4xoKVk53GoZ742B', name: 'Chris' },
];

const PREFERRED_CLIENT_VOICES = [
  { id: 'cgSgspJ2msm6clMCkdW9', name: 'Jessica' },
  { id: 'XrExE9yKIg1WjnnlVkGX', name: 'Matilda' },
  { id: 'EXAVITQu4vr4xnSDxMaL', name: 'Sarah' },
];

const GEMINI_VOICES = {
  engineer: 'Puck',
  client: 'Kore',
} as const;

const SAMPLE_RATE = 44100;
const LEAD_IN_MS = 300;

interface ElevenLabsVoice {
  voice_id: string;
  name: string;
  labels?: Record<string, string>;
}

interface ResolvedVoice {
  id: string;
  name: string;
}

class ElevenLabsAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ElevenLabsAuthError';
  }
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

function parseSampleRate(mimeType: string | undefined): number {
  if (!mimeType) return 24000;
  const match = mimeType.match(/rate=(\d+)/i);
  if (match) {
    const parsed = Number.parseInt(match[1], 10);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 24000;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function resolveElevenLabsVoices(apiKey: string): Promise<{
  engineer: ResolvedVoice;
  client: ResolvedVoice;
}> {
  try {
    const res = await fetch(`${ELEVENLABS_BASE_URL}/voices`, {
      headers: {
        'xi-api-key': apiKey,
        Accept: 'application/json',
      },
    });
    if (!res.ok) {
      throw new Error(`GET /v1/voices returned ${res.status} ${res.statusText}`);
    }
    const data = (await res.json()) as { voices?: ElevenLabsVoice[] };
    const available = data.voices ?? [];
    const byId = new Map(available.map((v) => [v.voice_id, v]));

    let engineer: ResolvedVoice | undefined;
    for (const pref of PREFERRED_ENGINEER_VOICES) {
      const hit = byId.get(pref.id);
      if (hit) {
        engineer = { id: hit.voice_id, name: hit.name };
        break;
      }
    }
    if (!engineer) {
      const maleFallback = available.find(
        (v) => v.labels?.gender?.toLowerCase() === 'male'
      );
      if (maleFallback) {
        engineer = { id: maleFallback.voice_id, name: maleFallback.name };
      } else if (available[0]) {
        engineer = { id: available[0].voice_id, name: available[0].name };
      }
    }

    let client: ResolvedVoice | undefined;
    for (const pref of PREFERRED_CLIENT_VOICES) {
      const hit = byId.get(pref.id);
      if (hit && hit.voice_id !== engineer?.id) {
        client = { id: hit.voice_id, name: hit.name };
        break;
      }
    }
    if (!client) {
      const femaleFallback = available.find(
        (v) =>
          v.voice_id !== engineer?.id &&
          v.labels?.gender?.toLowerCase() === 'female'
      );
      if (femaleFallback) {
        client = { id: femaleFallback.voice_id, name: femaleFallback.name };
      } else {
        const distinct = available.find((v) => v.voice_id !== engineer?.id) ?? available[0];
        if (distinct) {
          client = { id: distinct.voice_id, name: distinct.name };
        }
      }
    }

    if (engineer && client) {
      return { engineer, client };
    }
  } catch (err) {
    console.warn(
      `Could not fetch ElevenLabs /v1/voices (${err instanceof Error ? err.message : String(err)}); using preferred default voice IDs.`
    );
  }

  return {
    engineer: PREFERRED_ENGINEER_VOICES[0],
    client: PREFERRED_CLIENT_VOICES[0],
  };
}

async function synthesizeWithElevenLabs(
  apiKey: string,
  voiceId: string,
  text: string,
  mp3Path: string,
  wavPath: string
): Promise<number> {
  const url = `${ELEVENLABS_BASE_URL}/text-to-speech/${encodeURIComponent(
    voiceId
  )}?output_format=${ELEVENLABS_OUTPUT_FORMAT}`;

  let lastError: unknown;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'xi-api-key': apiKey,
          'Content-Type': 'application/json',
          Accept: 'audio/mpeg',
        },
        body: JSON.stringify({
          text,
          model_id: ELEVENLABS_MODEL_ID,
          voice_settings: {
            stability: 0.45,
            similarity_boost: 0.78,
            style: 0.2,
            use_speaker_boost: true,
          },
        }),
      });

      if (!res.ok) {
        const bodyText = await res.text().catch(() => '');
        const msg = `ElevenLabs TTS failed (${res.status} ${res.statusText}): ${bodyText.slice(0, 300)}`;
        if (res.status === 401 || res.status === 403) {
          throw new ElevenLabsAuthError(msg);
        }
        throw new Error(msg);
      }

      const arrayBuf = await res.arrayBuffer();
      const audioBuf = Buffer.from(arrayBuf);
      if (audioBuf.length === 0) {
        throw new Error('ElevenLabs TTS returned empty audio buffer');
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

      return probeDurationSec(wavPath);
    } catch (err) {
      if (err instanceof ElevenLabsAuthError) {
        throw err;
      }
      lastError = err;
      if (attempt < 2) {
        await sleep(1000);
      }
    }
  }

  throw lastError;
}

async function synthesizeWithGeminiTts(
  ai: GoogleGenAI,
  voiceName: string,
  text: string,
  rawPath: string,
  wavPath: string
): Promise<number> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: GEMINI_TTS_MODEL,
        contents: text,
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName,
              },
            },
          },
        },
      });

      const parts = response.candidates?.[0]?.content?.parts ?? [];
      const audioPart = parts.find((p) => p.inlineData?.data);
      const inlineData = audioPart?.inlineData;
      if (!inlineData?.data) {
        throw new Error('Gemini TTS response did not include inline audio data');
      }

      const audioBuf = Buffer.from(inlineData.data, 'base64');
      if (audioBuf.length === 0) {
        throw new Error('Gemini TTS returned empty audio buffer');
      }

      const mimeType = inlineData.mimeType || 'audio/L16;rate=24000';
      const isRawPcm = /audio\/(l16|pcm)/i.test(mimeType) || !mimeType.includes('/');
      const inputRate = parseSampleRate(mimeType);

      fs.writeFileSync(rawPath, audioBuf);

      const inputArgs = isRawPcm
        ? ['-f', 's16le', '-ar', String(inputRate), '-ac', '1', '-i', rawPath]
        : ['-i', rawPath];

      execFileSync(
        FFMPEG,
        [
          '-y',
          '-v',
          'error',
          ...inputArgs,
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
    } catch (err) {
      lastError = err;
      if (attempt < 3) {
        await sleep(1200 * attempt);
      }
    }
  }

  throw lastError;
}

async function main() {
  if (!ELEVENLABS_API_KEY && !GEMINI_API_KEY) {
    throw new Error(
      'Neither ELEVENLABS_API_KEY nor GEMINI_API_KEY is configured in .env.'
    );
  }

  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'byhu-northpoint-audio-'));

  const geminiAi = GEMINI_API_KEY ? new GoogleGenAI({ apiKey: GEMINI_API_KEY }) : null;
  let elevenLabsEnabled = Boolean(ELEVENLABS_API_KEY);
  const elevenVoices = elevenLabsEnabled
    ? await resolveElevenLabsVoices(ELEVENLABS_API_KEY!)
    : { engineer: PREFERRED_ENGINEER_VOICES[0], client: PREFERRED_CLIENT_VOICES[0] };

  if (elevenLabsEnabled) {
    console.log(
      `Primary TTS: ElevenLabs (${ELEVENLABS_MODEL_ID}, ${ELEVENLABS_OUTPUT_FORMAT}) — Alex: ${elevenVoices.engineer.name} (${elevenVoices.engineer.id}), Dr Farah: ${elevenVoices.client.name} (${elevenVoices.client.id})`
    );
  }
  if (geminiAi) {
    console.log(
      `Fallback TTS: Gemini (${GEMINI_TTS_MODEL}) — Alex: ${GEMINI_VOICES.engineer}, Dr Farah: ${GEMINI_VOICES.client}`
    );
  }

  let elevenLabsCount = 0;
  let geminiCount = 0;

  try {
    const concatEntries: string[] = [];
    const utterances: SampleCallUtterance[] = [];
    let cursorSec = 0;

    if (LEAD_IN_MS > 0) {
      const leadInPath = path.join(tmpDir, '00-lead-in.wav');
      const leadInSec = generateSilenceWav(LEAD_IN_MS, leadInPath);
      concatEntries.push(leadInPath);
      cursorSec += leadInSec;
    }

    for (let i = 0; i < NORTHPOINT_SCRIPT.length; i++) {
      const item = NORTHPOINT_SCRIPT[i];
      const idx = String(i + 1).padStart(2, '0');
      const elevenVoice =
        item.speaker === 'engineer' ? elevenVoices.engineer : elevenVoices.client;
      const geminiVoice = GEMINI_VOICES[item.speaker];

      const mp3Path = path.join(tmpDir, `${idx}-${item.id}.mp3`);
      const pcmPath = path.join(tmpDir, `${idx}-${item.id}.pcm`);
      const wavPath = path.join(tmpDir, `${idx}-${item.id}.wav`);

      let speechSec: number | null = null;

      if (elevenLabsEnabled && ELEVENLABS_API_KEY) {
        try {
          console.log(
            `[${idx}/${NORTHPOINT_SCRIPT.length}] Synthesizing ${item.id} (${item.speakerName}) via ElevenLabs (${elevenVoice.name})...`
          );
          speechSec = await synthesizeWithElevenLabs(
            ELEVENLABS_API_KEY,
            elevenVoice.id,
            item.text,
            mp3Path,
            wavPath
          );
          elevenLabsCount++;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (err instanceof ElevenLabsAuthError) {
            console.warn(
              `[${idx}/${NORTHPOINT_SCRIPT.length}] ElevenLabs auth/permission error (${msg}); switching remaining utterances to Gemini TTS fallback.`
            );
            elevenLabsEnabled = false;
          } else {
            console.warn(
              `[${idx}/${NORTHPOINT_SCRIPT.length}] ElevenLabs failed for ${item.id} (${msg}); falling back to Gemini TTS (${geminiVoice}).`
            );
          }
        }
      }

      if (speechSec === null) {
        if (!geminiAi) {
          throw new Error(
            `Cannot fall back to Gemini TTS for ${item.id}: GEMINI_API_KEY is not set.`
          );
        }
        console.log(
          `[${idx}/${NORTHPOINT_SCRIPT.length}] Synthesizing ${item.id} (${item.speakerName}) via Gemini TTS (${geminiVoice})...`
        );
        speechSec = await synthesizeWithGeminiTts(
          geminiAi,
          geminiVoice,
          item.text,
          pcmPath,
          wavPath
        );
        geminiCount++;
      }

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
        ...(item.tags && item.tags.length > 0 ? { tags: item.tags } : {}),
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

    const mp3SizeKb = (fs.statSync(OUTPUT_MP3).size / 1024).toFixed(1);
    console.log(
      `Done! Generated ${OUTPUT_MP3} (${mp3SizeKb} KB, ${(durationMs / 1000).toFixed(2)}s / ${durationMs}ms)`
    );
    console.log(
      `Wrote transcript timing to ${OUTPUT_JSON} (${utterances.length} utterances: ${elevenLabsCount} ElevenLabs, ${geminiCount} Gemini TTS).`
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
