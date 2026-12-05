import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SAMPLE_CALL_SCRIPT } from '../server/data/sampleCall.js';
import type { SampleCallUtterance } from '../shared/types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const OUTPUT_DIR = path.join(ROOT_DIR, 'public', 'audio');
const OUTPUT_MP3 = path.join(OUTPUT_DIR, 'sample-call.mp3');
const OUTPUT_JSON = path.join(OUTPUT_DIR, 'sample-call-transcript.json');

const FFMPEG = fs.existsSync('/opt/homebrew/bin/ffmpeg') ? '/opt/homebrew/bin/ffmpeg' : 'ffmpeg';
const FFPROBE = fs.existsSync('/opt/homebrew/bin/ffprobe') ? '/opt/homebrew/bin/ffprobe' : 'ffprobe';
const SAY = '/usr/bin/say';

const SPEECH_RATE_WPM = 185;
const SAMPLE_RATE = 44100;
const LEAD_IN_MS = 300;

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

function synthesizeUtteranceWav(
  voice: string,
  text: string,
  aiffPath: string,
  wavPath: string
): number {
  execFileSync(SAY, ['-v', voice, '-r', String(SPEECH_RATE_WPM), '-o', aiffPath, '--', text], {
    stdio: 'inherit',
  });

  // Normalize to consistent 44.1kHz mono 16-bit PCM WAV with gentle loudness leveling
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

function main() {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'byhu-sample-audio-'));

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

    for (let i = 0; i < SAMPLE_CALL_SCRIPT.length; i++) {
      const item = SAMPLE_CALL_SCRIPT[i];
      const idx = String(i + 1).padStart(2, '0');
      const voice = item.voice || (item.speaker === 'engineer' ? 'Daniel' : 'Samantha');

      const aiffPath = path.join(tmpDir, `${idx}-${item.id}.aiff`);
      const wavPath = path.join(tmpDir, `${idx}-${item.id}.wav`);

      console.log(`[${idx}/${SAMPLE_CALL_SCRIPT.length}] Synthesizing ${item.id} (${voice})...`);
      const speechSec = synthesizeUtteranceWav(voice, item.text, aiffPath, wavPath);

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
    console.log(`Wrote transcript timing to ${OUTPUT_JSON} (${utterances.length} utterances).`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main();
