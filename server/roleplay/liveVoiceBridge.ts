import type http from 'node:http';
import crypto from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { Modality, type LiveServerMessage, type Session } from '@google/genai';
import type { SpeakerRole, TranscriptSegment } from '../../shared/types.js';
import {
  createGeminiClient,
  generateTextWithTimeout,
  getModels,
} from '../agents/geminiClient.js';
import { orchestrator } from '../core/orchestrator.js';
import {
  getRoleplayScenario,
  getRoleplaySystemPrompt,
  type RoleplayScenario,
  type RoleplayUserSide,
} from './scenarios.js';

interface BrowserClientMessage {
  type: 'audio_chunk' | 'audio_stream_end' | 'text_turn' | 'end_call';
  data?: string;
  text?: string;
}

interface HistoryTurn {
  role: 'user' | 'model';
  text: string;
}

function cleanTranscript(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function parseSampleRate(mimeType?: string): number {
  if (!mimeType) return 24000;
  const match = /rate=(\d+)/i.exec(mimeType);
  if (match) {
    const parsed = Number(match[1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 24000;
}

export function attachRoleplayWebSocket(server: http.Server): void {
  const wss = new WebSocketServer({ server, path: '/ws/roleplay' });

  wss.on('connection', (ws: WebSocket, req: http.IncomingMessage) => {
    const host = req.headers.host || 'localhost';
    const url = new URL(req.url || '/ws/roleplay', `http://${host}`);

    const sessionId = (url.searchParams.get('sessionId') || '').trim();
    const scenarioId = (url.searchParams.get('scenarioId') || 'chillpath').trim();
    const userSideParam = url.searchParams.get('userSide');
    const userSide: RoleplayUserSide = userSideParam === 'client' ? 'client' : 'engineer';

    if (!sessionId) {
      sendJson(ws, {
        type: 'status',
        status: 'error',
        message: 'Missing sessionId query parameter.',
      });
      ws.close(1008, 'Missing sessionId');
      return;
    }

    const scenario: RoleplayScenario = getRoleplayScenario(scenarioId);
    const systemInstruction = getRoleplaySystemPrompt(scenario.id, userSide);

    const userSpeakerRole: SpeakerRole = userSide === 'engineer' ? 'engineer' : 'client';
    const aiSpeakerRole: SpeakerRole = userSide === 'engineer' ? 'client' : 'engineer';
    const userSpeakerName =
      userSide === 'engineer' ? 'You (FDE)' : `You (${scenario.clientName})`;
    const aiSpeakerName =
      userSide === 'engineer'
        ? scenario.clientName
        : `${scenario.engineerName} (FDE)`;
    const voiceName =
      userSide === 'engineer' ? scenario.clientVoice : scenario.engineerVoice;

    const sessionStartedAtMs = Date.now();
    let mode: 'connecting' | 'live' | 'fallback' | 'closed' = 'connecting';
    const isClosed = () => mode === 'closed';
    let liveSession: Session | null = null;
    let fallbackTurnIdx = 0;
    let textTurnInFlight = false;
    let openedOnce = false;

    const history: HistoryTurn[] = [];

    // Live transcription accumulators & independent turn timing refs
    let inputBuffer = '';
    let userTurnStartMs: number | null = null;
    let outputBuffer = '';
    let aiTurnStartMs: number | null = null;
    let lastUserEndMs = 0;

    const nowRelMs = () => Math.max(0, Date.now() - sessionStartedAtMs);

    const emitFinalUtterance = (
      speaker: SpeakerRole,
      speakerName: string,
      rawText: string,
      startMs: number,
      endMs: number,
    ) => {
      const text = cleanTranscript(rawText);
      if (!text) return;

      const safeStart = Math.max(0, Math.round(startMs));
      const safeEnd = Math.max(safeStart + 100, Math.round(endMs));

      if (speaker === userSpeakerRole) {
        lastUserEndMs = Math.max(lastUserEndMs, safeEnd);
      }

      const segment: TranscriptSegment = {
        id: `rp-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
        speaker,
        speakerName,
        text,
        startMs: safeStart,
        endMs: safeEnd,
        isFinal: true,
      };

      history.push({
        role: speaker === userSpeakerRole ? 'user' : 'model',
        text,
      });
      if (history.length > 24) {
        history.splice(0, history.length - 24);
      }

      sendJson(ws, {
        type: 'transcript_final',
        speaker,
        speakerName,
        text,
        startMs: safeStart,
        endMs: safeEnd,
      });

      void orchestrator.ingestUtterance(sessionId, segment);
    };

    const flushInputBuffer = (endMsOverride?: number) => {
      const text = cleanTranscript(inputBuffer);
      const endMs =
        endMsOverride !== undefined
          ? Math.max(0, Math.round(endMsOverride))
          : nowRelMs();
      const startMs =
        userTurnStartMs !== null
          ? Math.min(userTurnStartMs, Math.max(0, endMs - 100))
          : Math.max(0, endMs - 1500);
      inputBuffer = '';
      userTurnStartMs = null;
      if (text) {
        emitFinalUtterance(userSpeakerRole, userSpeakerName, text, startMs, endMs);
      }
    };

    const flushOutputBuffer = () => {
      const text = cleanTranscript(outputBuffer);
      const endMs = nowRelMs();
      const startMs =
        aiTurnStartMs !== null
          ? aiTurnStartMs
          : Math.max(lastUserEndMs > 0 ? lastUserEndMs + 100 : 0, Math.max(0, endMs - 1500));
      outputBuffer = '';
      aiTurnStartMs = null;
      if (text) {
        emitFinalUtterance(aiSpeakerRole, aiSpeakerName, text, startMs, Math.max(startMs + 500, endMs));
      }
    };

    const beginAiTurnIfNeeded = () => {
      if (aiTurnStartMs === null) {
        aiTurnStartMs = nowRelMs();
        if (inputBuffer.trim()) {
          flushInputBuffer(Math.max(0, aiTurnStartMs - 100));
        }
        if (lastUserEndMs > 0 && aiTurnStartMs <= lastUserEndMs) {
          aiTurnStartMs = lastUserEndMs + 100;
        }
      } else if (inputBuffer.trim()) {
        flushInputBuffer(Math.max(0, aiTurnStartMs - 100));
      }
    };

    const activateFallback = (reason: string, emitGreeting: boolean) => {
      if (mode === 'closed') return;
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // ignore close errors
        }
        liveSession = null;
      }

      mode = 'fallback';
      sendJson(ws, {
        type: 'status',
        status: 'fallback',
        message: reason,
        scenarioId: scenario.id,
        userSide,
        aiName: aiSpeakerName,
        userName: userSpeakerName,
      });

      if (emitGreeting && history.length === 0) {
        const greeting =
          userSide === 'engineer'
            ? scenario.openingGreetingClient
            : scenario.openingGreetingEngineer;
        const start = nowRelMs();
        emitFinalUtterance(aiSpeakerRole, aiSpeakerName, greeting, start, start + 2400);
        sendJson(ws, {
          type: 'ai_text',
          text: greeting,
          speakerName: aiSpeakerName,
        });
      }
    };

    const handleTextTurn = async (userTextRaw: string) => {
      const userText = cleanTranscript(userTextRaw);
      if (!userText || mode === 'closed') return;

      // Flush any partial buffers before processing explicit text turn
      flushInputBuffer();
      flushOutputBuffer();

      const userStart = nowRelMs();
      const userEnd = userStart + Math.min(6000, Math.max(1200, userText.length * 45));
      emitFinalUtterance(
        userSpeakerRole,
        userSpeakerName,
        userText,
        userStart,
        userEnd,
      );

      if (textTurnInFlight) return;
      textTurnInFlight = true;

      try {
        const transcriptContext = history
          .slice(-14)
          .map((t) => `${t.role === 'user' ? userSpeakerName : aiSpeakerName}: ${t.text}`)
          .join('\n');

        const prompt = `Live discovery call transcript so far:\n${transcriptContext}\n\nRespond naturally in character as ${aiSpeakerName} in 1 to 3 short spoken sentences. Output ONLY the spoken reply (no speaker label, no markdown).`;

        const aiStart = Math.max(nowRelMs(), userEnd + 100);
        const generated = await generateTextWithTimeout({
          model: getModels().fast,
          systemInstruction,
          prompt,
          temperature: 0.6,
          timeoutMs: 12_000,
        });

        let reply = generated ? cleanTranscript(generated) : '';
        if (!reply) {
          const scriptedPool =
            userSide === 'engineer'
              ? scenario.fallbackClientTurns
              : scenario.fallbackEngineerTurns;
          reply =
            scriptedPool[Math.min(fallbackTurnIdx, scriptedPool.length - 1)] ||
            'Got it — let us review what we have so far.';
          fallbackTurnIdx += 1;
        }

        if (isClosed()) return;

        const aiEnd = Math.max(aiStart + 1500, nowRelMs());
        emitFinalUtterance(aiSpeakerRole, aiSpeakerName, reply, aiStart, aiEnd);
        sendJson(ws, {
          type: 'ai_text',
          text: reply,
          speakerName: aiSpeakerName,
        });
      } finally {
        textTurnInFlight = false;
      }
    };

    const handleLiveServerMessage = (message: LiveServerMessage) => {
      if (mode === 'closed') return;

      const serverContent = message.serverContent;
      if (!serverContent) return;

      // 1. User input transcription (streaming)
      const inputChunk = serverContent.inputTranscription?.text;
      if (inputChunk) {
        if (userTurnStartMs === null && inputChunk.trim().length > 0) {
          userTurnStartMs = nowRelMs();
        }
        inputBuffer += inputChunk;
        const cleanedInput = cleanTranscript(inputBuffer);
        if (cleanedInput) {
          sendJson(ws, {
            type: 'transcript_partial',
            speaker: userSpeakerRole,
            speakerName: userSpeakerName,
            text: cleanedInput,
          });
        }
      }

      // 2. Barge-in interruption from Gemini Live
      if (serverContent.interrupted) {
        flushOutputBuffer();
        sendJson(ws, { type: 'interrupted' });
      }

      // 3. Model audio output parts
      const parts = serverContent.modelTurn?.parts;
      if (parts && parts.length > 0) {
        const audioParts = parts.filter((part) => Boolean(part.inlineData?.data));
        if (audioParts.length > 0) {
          // Once the model starts speaking, set aiTurnStartMs and flush pending user speech first
          beginAiTurnIfNeeded();

          for (const part of audioParts) {
            const inline = part.inlineData!;
            sendJson(ws, {
              type: 'audio_out',
              data: inline.data,
              mimeType: inline.mimeType || 'audio/pcm;rate=24000',
              sampleRate: parseSampleRate(inline.mimeType),
            });
          }
        }
      }

      // 4. AI output transcription (streaming)
      const outputChunk = serverContent.outputTranscription?.text;
      if (outputChunk) {
        if (outputChunk.trim().length > 0) {
          beginAiTurnIfNeeded();
        }
        outputBuffer += outputChunk;
        const cleanedOutput = cleanTranscript(outputBuffer);
        if (cleanedOutput) {
          sendJson(ws, {
            type: 'transcript_partial',
            speaker: aiSpeakerRole,
            speakerName: aiSpeakerName,
            text: cleanedOutput,
          });
        }
      }

      // 5. Turn complete -> finalize AI utterance
      if (serverContent.turnComplete) {
        if (inputBuffer.trim()) {
          flushInputBuffer(
            aiTurnStartMs !== null ? Math.max(0, aiTurnStartMs - 100) : undefined,
          );
        }
        flushOutputBuffer();
        sendJson(ws, { type: 'turn_complete' });
      }
    };

    const connectGeminiLive = async () => {
      sendJson(ws, {
        type: 'status',
        status: 'connecting',
        scenarioId: scenario.id,
        userSide,
        aiName: aiSpeakerName,
        userName: userSpeakerName,
      });

      const ai = createGeminiClient();
      if (!ai) {
        activateFallback(
          'Gemini API key not configured — running in text roleplay fallback mode.',
          true,
        );
        return;
      }

      try {
        const session = await ai.live.connect({
          model: getModels().live,
          config: {
            responseModalities: [Modality.AUDIO],
            systemInstruction,
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName,
                },
              },
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
          },
          callbacks: {
            onopen: () => {
              if (isClosed()) return;
              openedOnce = true;
              mode = 'live';
              sendJson(ws, {
                type: 'status',
                status: 'live',
                scenarioId: scenario.id,
                userSide,
                aiName: aiSpeakerName,
                userName: userSpeakerName,
              });
            },
            onmessage: (msg) => {
              handleLiveServerMessage(msg);
            },
            onerror: (err) => {
              const errMsg =
                (err as { message?: string })?.message || 'Gemini Live stream error';
              console.warn('[RoleplayLive] Gemini Live error:', errMsg);
              if (mode !== 'closed' && mode !== 'fallback') {
                activateFallback(
                  `Live voice interrupted (${errMsg}) — switched to text fallback.`,
                  !openedOnce,
                );
              }
            },
            onclose: (ev) => {
              const reason =
                (ev as { reason?: string })?.reason || 'Live audio session closed';
              if (mode !== 'closed' && mode !== 'fallback') {
                activateFallback(
                  `Live voice ended (${reason}) — text fallback active.`,
                  !openedOnce,
                );
              }
            },
          },
        });

        if (mode === 'closed') {
          session.close();
          return;
        }

        liveSession = session;

        // Kick off the call naturally with an opening greeting from the AI persona
        const kickoffPrompt =
          userSide === 'engineer'
            ? `The discovery call just connected. Greet Alex briefly in 1 to 2 natural sentences as ${scenario.clientName} and invite them to start.`
            : `The discovery call just connected. Greet ${scenario.clientName} briefly in 1 to 2 natural sentences as Alex (FDE) and ask your first opening discovery question.`;

        session.sendClientContent({
          turns: [{ role: 'user', parts: [{ text: kickoffPrompt }] }],
          turnComplete: true,
        });
      } catch (err) {
        const message = (err as Error)?.message || 'Failed to connect to Gemini Live API';
        console.warn('[RoleplayLive] Connect failed, falling back:', message);
        activateFallback(
          `Gemini Live unavailable (${message}) — switched to fast text roleplay.`,
          true,
        );
      }
    };

    ws.on('message', (rawData) => {
      if (mode === 'closed') return;

      let msg: BrowserClientMessage | null = null;
      try {
        const text = typeof rawData === 'string' ? rawData : rawData.toString('utf8');
        msg = JSON.parse(text) as BrowserClientMessage;
      } catch {
        return;
      }

      if (!msg || typeof msg.type !== 'string') return;

      switch (msg.type) {
        case 'audio_chunk': {
          if (mode === 'live' && liveSession && typeof msg.data === 'string' && msg.data.length > 0) {
            try {
              liveSession.sendRealtimeInput({
                audio: {
                  data: msg.data,
                  mimeType: 'audio/pcm;rate=16000',
                },
              });
            } catch (err) {
              console.warn('[RoleplayLive] sendRealtimeInput failed:', (err as Error)?.message);
            }
          }
          break;
        }
        case 'audio_stream_end': {
          if (mode === 'live' && liveSession) {
            try {
              liveSession.sendRealtimeInput({ audioStreamEnd: true });
            } catch {
              // ignore
            }
          }
          break;
        }
        case 'text_turn': {
          if (typeof msg.text === 'string' && msg.text.trim()) {
            void handleTextTurn(msg.text);
          }
          break;
        }
        case 'end_call': {
          flushInputBuffer();
          flushOutputBuffer();
          mode = 'closed';
          if (liveSession) {
            try {
              liveSession.close();
            } catch {
              // ignore
            }
            liveSession = null;
          }
          ws.close(1000, 'Call ended');
          break;
        }
      }
    });

    const cleanup = () => {
      if (mode === 'closed') return;
      flushInputBuffer();
      flushOutputBuffer();
      mode = 'closed';
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // ignore
        }
        liveSession = null;
      }
    };

    ws.on('close', cleanup);
    ws.on('error', cleanup);

    void connectGeminiLive();
  });
}
