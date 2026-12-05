import 'dotenv/config';
import http from 'node:http';
import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import type {
  SampleCallCatalogEntry,
  SampleCallUtterance,
  TranscriptSegment,
} from '../shared/types.js';
import { epochStore } from './core/epochStore.js';
import { orchestrator } from './core/orchestrator.js';
import { isGeminiConfigured, setRuntimeApiKey, getModels } from './agents/geminiClient.js';
import { getOrGenerateFollowUpEmail, prewarmFollowUpEmail } from './agents/emailAgent.js';
import { attachRoleplayWebSocket } from './roleplay/liveVoiceBridge.js';
import { ROLEPLAY_SCENARIOS } from './roleplay/scenarios.js';
import { KESTREL_CALL_META } from './data/calls/kestrel.js';
import { CHILLPATH_CALL_META } from './data/calls/chillpath.js';
import { NORTHPOINT_CALL_META } from './data/calls/northpoint.js';

const app = express();
app.set('trust proxy', true);
app.use(cors());
app.use(express.json({ limit: '4mb' }));

function buildShareUrl(req: express.Request, sessionId: string): string {
  const rawHost = req.get('x-forwarded-host') || req.get('host') || 'localhost:8080';
  const host = rawHost.split(',')[0].trim();
  const forwardedProto = req.get('x-forwarded-proto') || '';
  const firstProto = forwardedProto.split(',')[0].trim() || req.protocol || 'http';
  const proto =
    host.endsWith('.run.app') || forwardedProto.toLowerCase().includes('https')
      ? 'https'
      : firstProto;
  return `${proto}://${host}/share/${sessionId}`;
}

const ROOT_DIR = process.cwd();
const PUBLIC_DIR = path.resolve(ROOT_DIR, 'public');
const DIST_DIR = path.resolve(ROOT_DIR, 'dist');

app.use('/audio', express.static(path.join(PUBLIC_DIR, 'audio')));

const CALL_METAS = [KESTREL_CALL_META, CHILLPATH_CALL_META, NORTHPOINT_CALL_META] as const;

function loadSampleCallEntry(callId: 'kestrel' | 'chillpath' | 'northpoint'): SampleCallCatalogEntry {
  const meta = CALL_METAS.find((m) => m.id === callId) ?? KESTREL_CALL_META;
  const jsonPath = path.join(PUBLIC_DIR, 'audio', `${meta.id}-transcript.json`);
  const mp3Path = path.join(PUBLIC_DIR, 'audio', `${meta.id}.mp3`);
  const hasAudio = fs.existsSync(mp3Path);

  let utterances: SampleCallUtterance[] = [];
  let durationMs = 120_000;

  if (fs.existsSync(jsonPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf-8')) as {
        utterances: SampleCallUtterance[];
        durationMs: number;
      };
      utterances = parsed.utterances || [];
      durationMs = parsed.durationMs || durationMs;
    } catch {
      // ignore parse errors
    }
  }

  return {
    id: meta.id,
    title: meta.title,
    companyName: meta.companyName,
    clientName: meta.clientName,
    clientRole: meta.clientRole,
    domain: meta.domain,
    description: meta.description,
    audioUrl: hasAudio ? `/audio/${meta.id}.mp3` : null,
    durationMs,
    utterances,
  };
}

function loadAllSampleCalls(): SampleCallCatalogEntry[] {
  return (['kestrel', 'chillpath', 'northpoint'] as const).map(loadSampleCallEntry);
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    geminiConfigured: isGeminiConfigured(),
    models: getModels(),
  });
});

app.get('/api/sample-calls', (_req, res) => {
  res.json({ calls: loadAllSampleCalls() });
});

app.get('/api/sample-call', (req, res) => {
  const rawId = typeof req.query.id === 'string' ? req.query.id : 'kestrel';
  const callId =
    rawId === 'chillpath' || rawId === 'northpoint' ? rawId : 'kestrel';
  res.json(loadSampleCallEntry(callId));
});

app.get('/api/roleplay/scenarios', (_req, res) => {
  res.json({
    scenarios: Object.values(ROLEPLAY_SCENARIOS).map((s) => ({
      id: s.id,
      title: s.title,
      company: s.companyName,
      clientName: s.clientName,
      clientRole: s.clientRole,
      briefForUser: s.summary,
    })),
  });
});

app.post('/api/config/key', (req, res) => {
  const apiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey : '';
  setRuntimeApiKey(apiKey);
  res.json({ ok: true, geminiConfigured: isGeminiConfigured() });
});

app.post('/api/sessions', (req, res) => {
  const mode: 'sample' | 'roleplay' = req.body?.mode === 'roleplay' ? 'roleplay' : 'sample';
  const roleplayUserSide: 'engineer' | 'client' =
    req.body?.roleplayUserSide === 'client' ? 'client' : 'engineer';
  const isOpenClientRoleplay = mode === 'roleplay' && roleplayUserSide === 'client';

  const callId: 'kestrel' | 'chillpath' | 'northpoint' | undefined = isOpenClientRoleplay
    ? undefined
    : req.body?.callId === 'chillpath' || req.body?.callId === 'northpoint'
      ? req.body.callId
      : mode === 'roleplay'
        ? 'chillpath'
        : 'kestrel';

  const sample = callId ? loadSampleCallEntry(callId) : null;
  const id = crypto.randomBytes(4).toString('hex');

  const title =
    typeof req.body?.title === 'string' && req.body.title.trim()
      ? req.body.title.trim()
      : isOpenClientRoleplay
        ? 'Live Discovery Prototype'
        : sample!.title;
  const companyName =
    typeof req.body?.companyName === 'string' && req.body.companyName.trim()
      ? req.body.companyName.trim()
      : isOpenClientRoleplay
        ? 'Live Client Discovery'
        : sample!.companyName;

  const session = epochStore.createSession({
    id,
    mode,
    roleplayUserSide: mode === 'roleplay' ? roleplayUserSide : undefined,
    callId,
    title,
    companyName,
    audioUrl: mode === 'sample' ? sample?.audioUrl ?? undefined : undefined,
    durationMs: mode === 'sample' ? sample?.durationMs : undefined,
    geminiConfigured: isGeminiConfigured(),
  });

  orchestrator.setShareUrl(session.id, buildShareUrl(req, session.id));
  res.json({ session });
});

app.get('/api/sessions/:id', (req, res) => {
  const session = epochStore.getSession(req.params.id);
  if (!session) {
    res.status(404).json({ error: 'Session not found' });
    return;
  }
  orchestrator.setShareUrl(session.id, buildShareUrl(req, session.id));
  res.json({ session });
});

app.get('/api/sessions/:id/stream', (req, res) => {
  const session = epochStore.getSession(req.params.id);
  if (!session) {
    res.status(404).json({ error: 'Session not found' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const unsubscribe = epochStore.subscribe(req.params.id, res);
  const heartbeat = setInterval(() => {
    res.write(': ping\n\n');
  }, 15_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
});

app.post('/api/sessions/:id/utterance', (req, res) => {
  const session = epochStore.getSession(req.params.id);
  if (!session) {
    res.status(404).json({ error: 'Session not found' });
    return;
  }

  const body = req.body as Partial<TranscriptSegment>;
  if (!body?.text || !body?.speaker) {
    res.status(400).json({ error: 'Missing utterance text or speaker' });
    return;
  }

  const segment: TranscriptSegment = {
    id: body.id || `utt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    speaker: body.speaker,
    speakerName:
      body.speakerName ||
      (body.speaker === 'steer'
        ? 'You (Steer)'
        : body.speaker === 'client'
          ? 'Client'
          : 'Alex (FDE)'),
    text: body.text,
    startMs: typeof body.startMs === 'number' ? body.startMs : 0,
    endMs: typeof body.endMs === 'number' ? body.endMs : 3000,
    isFinal: body.isFinal !== false,
    tag: body.tag,
  };

  res.status(202).json({ accepted: true, utteranceId: segment.id });
  void orchestrator.ingestUtterance(req.params.id, segment, buildShareUrl(req, session.id));
});

app.post('/api/sessions/:id/steer', (req, res) => {
  const session = epochStore.getSession(req.params.id);
  if (!session) {
    res.status(404).json({ error: 'Session not found' });
    return;
  }
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  const currentMs = typeof req.body?.currentMs === 'number' ? req.body.currentMs : 0;
  if (!text) {
    res.status(400).json({ error: 'Missing steer text' });
    return;
  }

  res.status(202).json({ accepted: true });
  void orchestrator.ingestSteer(req.params.id, text, currentMs, buildShareUrl(req, session.id));
});

app.post('/api/sessions/:id/closer', async (req, res) => {
  const session = epochStore.getSession(req.params.id);
  if (!session) {
    res.status(404).json({ error: 'Session not found' });
    return;
  }
  const bodyShareUrl =
    typeof req.body?.shareUrl === 'string' && req.body.shareUrl.trim()
      ? req.body.shareUrl.trim().replace(/^http:\/\/([^/]+\.run\.app)/i, 'https://$1')
      : '';
  const shareUrl = bodyShareUrl || buildShareUrl(req, session.id);
  res.status(202).json({ accepted: true });
  void orchestrator.runCloserPass(req.params.id, shareUrl);
  void prewarmFollowUpEmail(session, shareUrl);
});

app.post('/api/sessions/:id/email', async (req, res) => {
  const session = epochStore.getSession(req.params.id);
  if (!session) {
    res.status(404).json({ error: 'Session not found' });
    return;
  }
  const bodyShareUrl =
    typeof req.body?.shareUrl === 'string' && req.body.shareUrl.trim()
      ? req.body.shareUrl.trim().replace(/^http:\/\/([^/]+\.run\.app)/i, 'https://$1')
      : '';
  const shareUrl = bodyShareUrl || buildShareUrl(req, session.id);
  const draft = await getOrGenerateFollowUpEmail(session, shareUrl);
  res.json(draft);
});

app.post('/api/sessions/:id/reset', (req, res) => {
  const old = epochStore.getSession(req.params.id);
  if (!old) {
    res.status(404).json({ error: 'Session not found' });
    return;
  }
  orchestrator.resetSession(req.params.id);
  const fresh = epochStore.createSession({
    id: old.id,
    mode: old.mode,
    roleplayUserSide: old.roleplayUserSide,
    callId: old.callId,
    title: old.title,
    companyName: old.companyName,
    audioUrl: old.audioUrl,
    durationMs: old.durationMs,
    geminiConfigured: isGeminiConfigured(),
  });
  orchestrator.setShareUrl(fresh.id, buildShareUrl(req, fresh.id));
  res.json({ session: fresh });
});

// Serve built frontend in production (including /share/:id SPA fallback)
if (fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
}

const server = http.createServer(app);
attachRoleplayWebSocket(server);

const PORT = Number(process.env.PORT || 8080);
server.listen(PORT, '0.0.0.0', () => {
  console.log(`[Before You Hang Up] Server + WS running on http://0.0.0.0:${PORT}`);
  console.log(`[Gemini] Configured: ${isGeminiConfigured()} | Models:`, getModels());
});
