import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import { CHILLPATH_SCRIPT } from '../server/data/calls/chillpath.js';
import type { SampleCallUtterance } from '../shared/types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const OUTPUT_DIR = path.join(ROOT_DIR, 'public', 'audio');
const OUTPUT_MP3 = path.join(OUTPUT_DIR, 'chillpath.mp3');
const OUTPUT_JSON = path.join(OUTPUT_DIR, 'chillpath-transcript.json');

const FFMPEG = fs.existsSync('/opt/homebrew/bin/ffmpeg') ? '/opt/homebrew/bin/ffmpeg' : 'ffmpeg';
const FFPROBE = fs.existsSync('/opt/homebrew/bin/ffprobe') ? '/opt/homebrew/bin/ffprobe' : 'ffprobe';
const SAY = '/usr/bin/say';

const ELEVENLABS_API_KEY = process.env.ELEVENLABS_API_KEY;
const ELEVENLABS_MODEL_ID = process.env.ELEVENLABS_MODEL_ID || 'eleven_turbo_v2_5';
const ELEVENLABS_OUTPUT_FORMAT = 'mp3_44100_128';

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_TTS_MODEL = process.env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-tts';

const SPEECH_RATE_WPM = 175;
const SAMPLE_RATE = 44100;
const LEAD_IN_MS = 300;

interface ResolvedVoice {
  voiceId: string;
  name: string;
}

interface ElevenLabsVoiceItem {
  voice_id: string;
  name: string;
  labels?: {
    gender?: string;
    accent?: string;
    description?: string;
  };
}

class ElevenLabsAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ElevenLabsAuthError';
  }
}

const PREFERRED_ELEVENLABS_VOICES: Record<
  'engineer' | 'client',
  Array<{ voiceId: string; name: string }>
> = {
  engineer: [
    { voiceId: 'JBFqnCBsd6RMkjVDRZzb', name: 'George' },
    { voiceId: 'TX3LPaxmHKxFdv7VOQHJ', name: 'Liam' },
  ],
  client: [
    { voiceId: 'EXAVITQu4vr4xnSDxMaL', name: 'Sarah' },
    { voiceId: 'Xb7hH8MSUJpSbSDYk0k2', name: 'Alice' },
  ],
};

const GEMINI_VOICE_BY_SPEAKER: Record<'engineer' | 'client', string> = {
  engineer: 'Puck',
  client: 'Aoede',
};

const SAY_VOICE_BY_SPEAKER: Record<'engineer' | 'client', string> = {
  engineer: 'Daniel',
  client: 'Samantha',
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

async function fetchAvailableElevenLabsVoices(apiKey: string): Promise<ElevenLabsVoiceItem[]> {
  const res = await fetch('https://api.elevenlabs.io/v1/voices', {
    headers: {
      'xi-api-key': apiKey,
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Failed to fetch ElevenLabs /v1/voices (${res.status}): ${body}`);
  }
  const data = (await res.json()) as { voices?: ElevenLabsVoiceItem[] };
  return data.voices ?? [];
}

async function resolveElevenLabsVoices(
  apiKey: string
): Promise<Record<'engineer' | 'client', ResolvedVoice>> {
  let available: ElevenLabsVoiceItem[] = [];
  try {
    available = await fetchAvailableElevenLabsVoices(apiKey);
  } catch (err) {
    console.warn(
      'Could not pre-fetch /v1/voices; using preferred default IDs directly:',
      err instanceof Error ? err.message : err
    );
    return {
      engineer: PREFERRED_ELEVENLABS_VOICES.engineer[0],
      client: PREFERRED_ELEVENLABS_VOICES.client[0],
    };
  }

  const byId = new Map(available.map((v) => [v.voice_id, v]));

  const pickForRole = (
    role: 'engineer' | 'client',
    desiredGender: 'male' | 'female',
    excludeId?: string
  ): ResolvedVoice => {
    for (const pref of PREFERRED_ELEVENLABS_VOICES[role]) {
      const match = byId.get(pref.voiceId);
      if (match && match.voice_id !== excludeId) {
        return { voiceId: match.voice_id, name: match.name };
      }
    }
    const genderMatch = available.find(
      (v) =>
        v.voice_id !== excludeId &&
        v.labels?.gender?.toLowerCase() === desiredGender
    );
    if (genderMatch) {
      return { voiceId: genderMatch.voice_id, name: genderMatch.name };
    }
    const anyMatch = available.find((v) => v.voice_id !== excludeId);
    if (anyMatch) {
      return { voiceId: anyMatch.voice_id, name: anyMatch.name };
    }
    return PREFERRED_ELEVENLABS_VOICES[role][0];
  };

  const engineer = pickForRole('engineer', 'male');
  const client = pickForRole('client', 'female', engineer.voiceId);
  return { engineer, client };
}

async function synthesizeWithElevenLabs(
  apiKey: string,
  voiceId: string,
  text: string,
  mp3Path: string,
  wavPath: string
): Promise<number> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(
        voiceId
      )}?output_format=${ELEVENLABS_OUTPUT_FORMAT}`;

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
            style: 0.15,
            use_speaker_boost: true,
          },
        }),
      });

      if (res.status === 401 || res.status === 403) {
        const errBody = await res.text().catch(() => '');
        throw new ElevenLabsAuthError(`ElevenLabs TTS HTTP ${res.status}: ${errBody}`);
      }

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        throw new Error(`ElevenLabs TTS HTTP ${res.status}: ${errBody}`);
      }

      const audioArrayBuffer = await res.arrayBuffer();
      const audioBuffer = Buffer.from(audioArrayBuffer);
      if (audioBuffer.length < 128) {
        throw new Error(
          `ElevenLabs TTS returned empty/tiny audio payload (${audioBuffer.length} bytes)`
        );
      }

      fs.writeFileSync(mp3Path, audioBuffer);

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
      if (attempt < 3) {
        console.warn(
          `  ElevenLabs TTS attempt ${attempt} failed, retrying in ${1.5 * attempt}s...`,
          err instanceof Error ? err.message : err
        );
        await sleep(1500 * attempt);
      }
    }
  }

  throw lastError;
}

async function synthesizeWithGeminiTts(
  ai: GoogleGenAI,
  voiceName: string,
  text: string,
  tmpBasePath: string,
  wavPath: string
): Promise<number> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: GEMINI_TTS_MODEL,
        contents: [{ role: 'user', parts: [{ text }] }],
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
        throw new Error('Gemini TTS returned no inlineData audio payload');
      }

      const mimeType = (inlineData.mimeType || 'audio/L16;rate=24000').toLowerCase();
      const audioBuffer = Buffer.from(inlineData.data, 'base64');

      if (mimeType.includes('l16') || mimeType.includes('pcm')) {
        const rateMatch = mimeType.match(/rate=(\d+)/);
        const pcmRate = rateMatch ? Number.parseInt(rateMatch[1], 10) : 24000;
        const pcmPath = `${tmpBasePath}.pcm`;
        fs.writeFileSync(pcmPath, audioBuffer);

        execFileSync(
          FFMPEG,
          [
            '-y',
            '-v',
            'error',
            '-f',
            's16le',
            '-ar',
            String(pcmRate),
            '-ac',
            '1',
            '-i',
            pcmPath,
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
      } else {
        const rawPath = `${tmpBasePath}.audio`;
        fs.writeFileSync(rawPath, audioBuffer);

        execFileSync(
          FFMPEG,
          [
            '-y',
            '-v',
            'error',
            '-i',
            rawPath,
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
      }

      return probeDurationSec(wavPath);
    } catch (err) {
      lastError = err;
      if (attempt < 3) {
        console.warn(
          `  Gemini TTS attempt ${attempt} failed, retrying in ${1.5 * attempt}s...`,
          err instanceof Error ? err.message : err
        );
        await sleep(1500 * attempt);
      }
    }
  }

  throw lastError;
}

function synthesizeWithSayFallback(
  voice: string,
  text: string,
  aiffPath: string,
  wavPath: string
): number {
  execFileSync(SAY, ['-v', voice, '-r', String(SPEECH_RATE_WPM), '-o', aiffPath, '--', text], {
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

async function main() {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'byhu-chillpath-audio-'));

  const ai = GEMINI_API_KEY ? new GoogleGenAI({ apiKey: GEMINI_API_KEY }) : null;
  let elevenLabsEnabled = Boolean(ELEVENLABS_API_KEY);
  let elevenLabsVoices: Record<'engineer' | 'client', ResolvedVoice> = {
    engineer: PREFERRED_ELEVENLABS_VOICES.engineer[0],
    client: PREFERRED_ELEVENLABS_VOICES.client[0],
  };

  if (ELEVENLABS_API_KEY) {
    elevenLabsVoices = await resolveElevenLabsVoices(ELEVENLABS_API_KEY);
    console.log(
      `Primary TTS: ElevenLabs (${ELEVENLABS_MODEL_ID}, ${ELEVENLABS_OUTPUT_FORMAT}) — Alex: ${elevenLabsVoices.engineer.name} [${elevenLabsVoices.engineer.voiceId}], Priya: ${elevenLabsVoices.client.name} [${elevenLabsVoices.client.voiceId}]`
    );
  } else {
    console.warn('WARNING: ELEVENLABS_API_KEY not found; skipping directly to Gemini TTS fallback.');
  }

  if (ai) {
    console.log(
      `Fallback TTS: Gemini TTS (${GEMINI_TTS_MODEL}) — Alex: ${GEMINI_VOICE_BY_SPEAKER.engineer}, Priya: ${GEMINI_VOICE_BY_SPEAKER.client}`
    );
  } else {
    console.warn('WARNING: GEMINI_API_KEY not found; macOS say will be used if ElevenLabs fails.');
  }

  let elevenLabsCount = 0;
  let geminiCount = 0;
  let sayCount = 0;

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

    for (let i = 0; i < CHILLPATH_SCRIPT.length; i++) {
      const item = CHILLPATH_SCRIPT[i];
      const idx = String(i + 1).padStart(2, '0');
      const elevenVoice = elevenLabsVoices[item.speaker];
      const geminiVoice = GEMINI_VOICE_BY_SPEAKER[item.speaker];
      const sayVoice = SAY_VOICE_BY_SPEAKER[item.speaker];

      const tmpBasePath = path.join(tmpDir, `${idx}-${item.id}`);
      const mp3Path = `${tmpBasePath}.mp3`;
      const aiffPath = `${tmpBasePath}.aiff`;
      const wavPath = `${tmpBasePath}.wav`;

      let speechSec: number | null = null;

      if (elevenLabsEnabled && ELEVENLABS_API_KEY) {
        try {
          console.log(
            `[${idx}/${CHILLPATH_SCRIPT.length}] ElevenLabs TTS ${item.id} (${elevenVoice.name} / ${elevenVoice.voiceId})...`
          );
          speechSec = await synthesizeWithElevenLabs(
            ELEVENLABS_API_KEY,
            elevenVoice.voiceId,
            item.text,
            mp3Path,
            wavPath
          );
          elevenLabsCount++;
        } catch (err) {
          if (err instanceof ElevenLabsAuthError) {
            console.warn(
              `[${idx}/${CHILLPATH_SCRIPT.length}] ElevenLabs auth/permission error (${err.message}); switching remaining turns to Gemini TTS fallback.`
            );
            elevenLabsEnabled = false;
          } else {
            console.warn(
              `[${idx}/${CHILLPATH_SCRIPT.length}] ElevenLabs TTS failed for ${item.id}, falling back to Gemini TTS:`,
              err instanceof Error ? err.message : err
            );
          }
        }
      }

      if (speechSec === null && ai) {
        try {
          console.log(
            `[${idx}/${CHILLPATH_SCRIPT.length}] Gemini TTS ${item.id} (${geminiVoice})...`
          );
          speechSec = await synthesizeWithGeminiTts(
            ai,
            geminiVoice,
            item.text,
            tmpBasePath,
            wavPath
          );
          geminiCount++;
        } catch (err) {
          console.warn(
            `[${idx}/${CHILLPATH_SCRIPT.length}] Gemini TTS failed for ${item.id}, falling back to macOS say (${sayVoice}):`,
            err instanceof Error ? err.message : err
          );
        }
      }

      if (speechSec === null) {
        console.log(`[${idx}/${CHILLPATH_SCRIPT.length}] macOS say ${item.id} (${sayVoice})...`);
        speechSec = synthesizeWithSayFallback(sayVoice, item.text, aiffPath, wavPath);
        sayCount++;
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
      `Wrote transcript timing to ${OUTPUT_JSON} (${utterances.length} utterances: ${elevenLabsCount} ElevenLabs, ${geminiCount} Gemini TTS, ${sayCount} macOS say).`
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
