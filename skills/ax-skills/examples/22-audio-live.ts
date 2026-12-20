import assert from 'node:assert/strict';
import {
  AxAIGoogleGeminiModel,
  ai,
  axAIGoogleGeminiLiveAudioDefaultConfig,
  axAIGrokVoiceDefaultConfig,
  axAIOpenAIRealtimeDefaultConfig,
  axAIOpenAIRealtimeTranscriptionDefaultConfig,
} from '@ax-llm/ax';
import type { Example } from './support.ts';

// Protocol frames mirror the pinned SDK sources: openai/realtime.ts,
// google-gemini/{live_audio,realtime}.ts and x-grok/api.ts.
// This is a transport seam, not a replacement for Ax's session or parser logic.
function fixtureSocket(onSend: (socket: Socket, frame: Record<string, unknown>) => void) {
  const sockets: Socket[] = [];
  class Socket extends EventTarget {
    readonly url: string;
    binaryType = 'arraybuffer';
    closed = false;
    readonly sent: Record<string, unknown>[] = [];
    constructor(url: string) {
      super();
      this.url = url;
      sockets.push(this);
      queueMicrotask(() => this.dispatchEvent(new Event('open')));
    }
    send(data: string): void {
      assert.equal(this.closed, false, 'No sends after socket close');
      const frame = JSON.parse(data) as Record<string, unknown>;
      this.sent.push(frame);
      onSend(this, frame);
    }
    receive(frame: object, binary = false): void {
      queueMicrotask(() => {
        if (this.closed) return;
        const text = JSON.stringify(frame);
        this.dispatchEvent(
          new MessageEvent('message', {
            data: binary ? new TextEncoder().encode(text).buffer : text,
          }),
        );
      });
    }
    close(): void {
      if (this.closed) return;
      this.closed = true;
      this.dispatchEvent(new Event('close'));
    }
  }
  return { Socket, sockets };
}
// Only the send/receive contract is relevant; no socket ever reaches a network.
interface Socket {
  readonly url: string;
  readonly sent: Record<string, unknown>[];
  readonly closed: boolean;
  receive(frame: object, binary?: boolean): void;
}

// Mirrors the 25.6.15 Gemini realtime transport tests. Both HTTP endpoints and
// the persistent socket are fixture-only; credentials and PCM are synthetic.
async function exerciseGeminiSessions(abortSignal: AbortSignal) {
  const pcm = 'AQI=';
  const incremental = { total_input_tokens: 10, total_output_tokens: 5 };
  const totals = { total_input_tokens: 20, total_output_tokens: 10 };
  const duration = { total_audio_seconds: 12, total_audio_video_seconds: 3 };
  const gemini = ai({ name: 'google-gemini', apiKey: 'fixture-not-a-key' });

  for (const model of [
    AxAIGoogleGeminiModel.GeminiLive1,
    AxAIGoogleGeminiModel.GeminiLiveDuplex1,
  ]) {
    const duplex = model === AxAIGoogleGeminiModel.GeminiLiveDuplex1;
    const fixture = fixtureSocket((socket, frame) => {
      if (frame.event_type === 'interaction.connect') {
        assert.equal(frame.id, 'interaction-1');
        socket.receive({ event_type: 'interaction.connected' });
      }
      if (frame.event_type === 'interaction.complete') {
        socket.receive(
          duplex
            ? { event_type: 'interaction.completed', usage: duration }
            : { event_type: 'interaction.cancelled' },
        );
      }
    });
    const base = 'https://generativelanguage.googleapis.com/v1beta/interactions';
    const posts: string[] = [];
    const lookup = { name: 'lookup', description: 'Look up dispatch availability' };
    const session = await gemini.openRealtimeSession(
      {
        model,
        systemInstruction: 'Answer briefly.',
        initialContext: 'The caller is asking about dispatch.',
        thinkingLevel: duplex ? 'low' : 'minimal',
        ...(duplex ? { functions: [lookup] } : {}),
      },
      {
        abortSignal,
        webSocket: fixture.Socket,
        async fetch(input, init) {
          const url = String(input);
          posts.push(url);
          assert.equal(init?.method, 'POST');
          assert.equal(new Headers(init?.headers).get('x-goog-api-key'), 'fixture-not-a-key');
          if (url === base) {
            assert.deepEqual(JSON.parse(String(init?.body)), {
              model,
              store: false,
              system_instruction: 'Answer briefly.',
              input: 'The caller is asking about dispatch.',
              input_mode: 'silent',
              ...(duplex ? { tools: [{ type: 'function', ...lookup }] } : {}),
              generation_config: {
                thinking_level: duplex ? 'low' : 'minimal',
                audio_config: { input_stream: 'audio/pcm;rate=16000' },
              },
            });
            return Response.json({ id: 'interaction-1' });
          }
          assert.equal(url, `${base}/interaction-1/auth_tokens`);
          return Response.json({ auth_token: 'auth_tokens/fixture' });
        },
      },
    );

    try {
      assert.deepEqual(posts, [base, `${base}/interaction-1/auth_tokens`]);
      const [socket] = fixture.sockets;
      assert.ok(socket);
      assert.equal(
        socket.url,
        'wss://generativelanguage.googleapis.com/v1beta/interactions/live?auth_token=auth_tokens%2Ffixture',
      );
      const reader = session.events()[Symbol.asyncIterator]();
      session.sendAudio(pcm);
      assert.deepEqual(socket.sent.at(-1), { event_type: 'input.audio.append', data: pcm });

      if (duplex) {
        assert.throws(() => session.sendText('Not a setup message.'), /initial context/);
        session.sendVideo('ABCD');
        assert.deepEqual(socket.sent.at(-1), {
          event_type: 'input.video.append',
          mime_type: 'image/jpeg',
          data: 'ABCD',
        });
        socket.receive({
          event_type: 'output.audio.append',
          stream_id: 'audio-1',
          data: pcm,
        });
        assert.deepEqual((await reader.next()).value, {
          type: 'audio',
          streamId: 'audio-1',
          data: pcm,
          sampleRate: 24000,
        });
        socket.receive({
          event_type: 'function_call',
          call_id: 'call-1',
          name: 'lookup',
          arguments: { item: 'dispatch' },
        });
        const call = (await reader.next()).value;
        assert.deepEqual(call, {
          type: 'tool.call',
          call: { id: 'call-1', name: 'lookup', arguments: { item: 'dispatch' } },
        });
        assert.ok(call?.type === 'tool.call');
        session.submitToolResult(call.call.id, { available: true });
        assert.deepEqual(socket.sent.at(-1), {
          event_type: 'function_result',
          call_id: 'call-1',
          name: 'lookup',
          result: { available: true },
          is_error: false,
        });
        await session.complete();
        assert.deepEqual((await reader.next()).value, {
          type: 'usage',
          cumulative: true,
          usage: duration,
        });
        assert.deepEqual((await reader.next()).value, { type: 'status', status: 'completed' });
      } else {
        session.sendText('The background task is done.');
        assert.deepEqual(socket.sent.at(-1), {
          event_type: 'input',
          content: [{ type: 'text', text: 'The background task is done.' }],
        });
        socket.receive({ event_type: 'output.interrupted' });
        socket.receive({ event_type: 'usage_update', usage: incremental });
        socket.receive({ event_type: 'interaction.status_update', status: 'idle', usage: totals });
        assert.deepEqual((await reader.next()).value, { type: 'interrupted' });
        assert.deepEqual((await reader.next()).value, {
          type: 'usage',
          cumulative: false,
          usage: incremental,
        });
        assert.deepEqual((await reader.next()).value, {
          type: 'usage',
          cumulative: true,
          usage: totals,
        });
        assert.deepEqual((await reader.next()).value, { type: 'status', status: 'idle' });
        assert.equal(socket.closed, false);
        await assert.rejects(session.complete(), /cancelled/);
        assert.deepEqual((await reader.next()).value, { type: 'status', status: 'cancelled' });
      }

      assert.deepEqual(socket.sent.at(-1), { event_type: 'interaction.complete' });
      assert.equal((await reader.next()).done, true);
      assert.equal(socket.closed, true);
    } finally {
      session.close();
    }
  }
}

export const examples: readonly Example[] = [
  {
    id: '22-audio-live/openai-realtime-turn',
    title: 'Complete one OpenAI realtime speech turn through the public socket seam',
    features: ['openai-realtime', 'session.update', 'pcm16', 'audio-transcript', 'turn-close'],
    modes: ['offline'],
    async run(ctx) {
      const pcm = Buffer.from([0, 0, 1, 0]).toString('base64');
      const fixture = fixtureSocket((socket, frame) => {
        if (frame.type === 'session.update') {
          assert.match(JSON.stringify(frame), /marin/);
          socket.receive({ type: 'session.updated' });
        }
        if (frame.type === 'response.create') {
          socket.receive({ type: 'response.created', response: { id: 'turn-1' } });
          socket.receive({
            type: 'response.output_audio.delta',
            response_id: 'turn-1',
            delta: pcm,
          });
          socket.receive({ type: 'response.output_audio_transcript.delta', delta: 'Ready ' });
          socket.receive({ type: 'response.output_audio_transcript.delta', delta: 'to ship.' });
          socket.receive({
            type: 'response.output_audio_transcript.done',
            transcript: 'Ready to ship.',
          });
          socket.receive({
            type: 'response.done',
            response: {
              id: 'turn-1',
              usage: { prompt_tokens: 2, completion_tokens: 3, total_tokens: 5 },
            },
          });
        }
      });
      const openai = ai({
        name: 'openai',
        apiKey: 'fixture-not-a-key',
        config: axAIOpenAIRealtimeDefaultConfig(),
      });
      const result = await openai.chat(
        {
          chatPrompt: [
            {
              role: 'user',
              content: [
                { type: 'text', text: 'Confirm the shipping request.' },
                { type: 'audio', data: pcm, format: 'pcm16', sampleRate: 24000, channels: 1 },
              ],
            },
          ],
          modelConfig: { maxTokens: 512 },
        },
        { webSocket: fixture.Socket, stream: false, abortSignal: ctx.signal },
      );
      assert.ok('results' in result);
      assert.equal(result.results[0]?.content, 'Ready to ship.');
      assert.equal(result.results[0]?.audio?.transcript, 'Ready to ship.');
      assert.equal(result.results[0]?.audio?.data, pcm);
      const socket = fixture.sockets[0];
      assert.ok(socket);
      assert.match(socket.url, /^wss:\/\/api\.openai\.com\/v1\/realtime\?model=/);
      assert.deepEqual(
        socket.sent.map((frame) => frame.type),
        [
          'session.update',
          'input_audio_buffer.append',
          'input_audio_buffer.commit',
          'conversation.item.create',
          'response.create',
        ],
      );
      assert.equal(socket.closed, true);
      return {
        transcript: result.results[0]?.content,
        audioBytes: 4,
        sessionClosed: socket.closed,
        proof:
          'SDK one-turn handshake, upload, decode and completion; synthetic PCM is not voice quality',
        realPrerequisite:
          'OpenAI Realtime model entitlement and WebSocket implementation; no microphone required',
      };
    },
  },
  {
    id: '22-audio-live/openai-realtime-transcription',
    title: 'Use transcription-only realtime without an output-audio capability',
    features: [
      'openai-realtime-transcription',
      'independent-output-capability',
      'input-transcript',
    ],
    modes: ['offline'],
    async run(ctx) {
      const fixture = fixtureSocket((socket, frame) => {
        if (frame.type === 'transcription_session.update') {
          assert.match(JSON.stringify(frame), /gpt-realtime-whisper/);
          socket.receive({ type: 'transcription_session.updated' });
        }
        if (frame.type === 'input_audio_buffer.commit') {
          socket.receive({
            type: 'conversation.item.input_audio_transcription.delta',
            delta: 'Order ',
          });
          socket.receive({
            type: 'conversation.item.input_audio_transcription.completed',
            transcript: 'Order seven.',
          });
        }
      });
      const openai = ai({
        name: 'openai',
        apiKey: 'fixture-not-a-key',
        config: axAIOpenAIRealtimeTranscriptionDefaultConfig(),
      });
      const capability = openai.getFeatures().media?.audio;
      assert.equal(capability?.output?.supported, false);
      const response = await openai.chat(
        {
          chatPrompt: [
            {
              role: 'user',
              content: [
                {
                  type: 'audio',
                  data: 'AAAAAA==',
                  format: 'pcm16',
                  sampleRate: 24000,
                  channels: 1,
                },
              ],
            },
          ],
        },
        { webSocket: fixture.Socket, stream: false, abortSignal: ctx.signal },
      );
      assert.ok('results' in response);
      assert.equal(response.results[0]?.content, 'Order seven.');
      assert.equal(response.results[0]?.audio, undefined);
      const socket = fixture.sockets[0];
      assert.ok(socket);
      assert.match(socket.url, /transcription_sessions/);
      assert.ok(!socket.sent.some((frame) => frame.type === 'response.create'));
      assert.equal(socket.closed, true);
      return {
        transcript: response.results[0]?.content,
        outputAudio: false,
        realPrerequisite:
          'OpenAI realtime transcription endpoint access; this is not speech-to-speech',
      };
    },
  },
  {
    id: '22-audio-live/grok-voice-turn',
    title: 'Map Grok Voice onto its own realtime session contract',
    features: ['grok-voice', 'voice', 'realtime-pcm16', 'provider-boundary'],
    modes: ['offline'],
    async run(ctx) {
      const fixture = fixtureSocket((socket, frame) => {
        if (frame.type === 'session.update') {
          assert.deepEqual(frame.session, {
            voice: 'eve',
            turn_detection: null,
            audio: {
              input: { format: { type: 'audio/pcm', rate: 24000 } },
              output: { format: { type: 'audio/pcm', rate: 24000 } },
            },
          });
          socket.receive({ type: 'session.updated' });
        }
        if (frame.type === 'response.create') {
          socket.receive({ type: 'response.audio.delta', delta: 'AAABAA==' });
          socket.receive({
            type: 'response.audio_transcript.delta',
            delta: 'Hello from dispatch.',
          });
          socket.receive({ type: 'response.done', response: { id: 'grok-turn' } });
        }
      });
      const grok = ai({
        name: 'grok',
        apiKey: 'fixture-not-a-key',
        config: axAIGrokVoiceDefaultConfig(),
      });
      const response = await grok.chat(
        { chatPrompt: [{ role: 'user', content: 'Greet the dispatch team.' }] },
        { webSocket: fixture.Socket, stream: false, abortSignal: ctx.signal },
      );
      assert.ok('results' in response);
      assert.equal(response.results[0]?.audio?.transcript, 'Hello from dispatch.');
      assert.equal(response.results[0]?.audio?.data, 'AAABAA==');
      const socket = fixture.sockets[0];
      assert.ok(socket);
      assert.match(socket.url, /^wss:\/\/api\.x\.ai\/v1\/realtime/);
      assert.equal(socket.closed, true);
      return {
        transcript: response.results[0]?.content,
        voice: 'eve',
        endpoint: 'xAI realtime, not OpenAI',
        realPrerequisite: 'xAI Grok Voice access and runtime WebSocket constructor',
      };
    },
  },
  {
    id: '22-audio-live/gemini-binary-live-turn',
    title: 'Compare Gemini 3.8 one-turn audio with persistent Live 1 and Duplex',
    features: [
      'gemini-live',
      'binary-frames',
      'turn-complete',
      'thought',
      'output-transcription',
      'voice',
      'gemini-live-1',
      'gemini-live-duplex-1',
    ],
    modes: ['offline'],
    async run(ctx) {
      await exerciseGeminiSessions(ctx.signal);
      const fixture = fixtureSocket((socket, frame) => {
        if (frame.setup) {
          assert.match(JSON.stringify(frame), /"model":"models\/gemini-3\.8-live"/);
          assert.match(JSON.stringify(frame), /Kore/);
          assert.match(JSON.stringify(frame), /outputAudioTranscription/);
          socket.receive({ setupComplete: {} }, true);
        }
        const realtime = frame.realtimeInput;
        if (typeof realtime === 'object' && realtime !== null && 'audioStreamEnd' in realtime) {
          socket.receive(
            {
              serverContent: {
                outputTranscription: { text: 'Checking.' },
                modelTurn: {
                  parts: [{ inlineData: { data: 'AAAA', mimeType: 'audio/pcm;rate=24000' } }],
                },
                turnComplete: true,
                interactionStatus: 'IN_PROGRESS',
              },
            },
            true,
          );
          socket.receive(
            {
              serverContent: {
                modelTurn: { parts: [{ text: 'Checking the schedule.', thought: true }] },
              },
            },
            true,
          );
          socket.receive(
            {
              serverContent: {
                outputTranscription: { text: 'Ready.' },
                modelTurn: {
                  parts: [{ inlineData: { data: 'AQAA', mimeType: 'audio/pcm;rate=24000' } }],
                },
                turnComplete: true,
              },
              usageMetadata: { promptTokenCount: 2, responseTokenCount: 3, totalTokenCount: 5 },
            },
            true,
          );
        }
      });
      // Gemini Live uses globalThis.WebSocket, not options.webSocket.
      // Own this global replacement for the awaited call only;
      // run sequentially and always restore it, even on error. No live credentials.
      const original = Object.getOwnPropertyDescriptor(globalThis, 'WebSocket');
      Object.defineProperty(globalThis, 'WebSocket', {
        value: fixture.Socket,
        configurable: true,
        writable: true,
      });
      try {
        const gemini = ai({
          name: 'google-gemini',
          apiKey: 'fixture-not-a-key',
          config: axAIGoogleGeminiLiveAudioDefaultConfig(),
        });
        const response = await gemini.chat(
          {
            chatPrompt: [
              {
                role: 'user',
                content: [
                  { type: 'text', text: 'Confirm the dispatch schedule.' },
                  {
                    type: 'audio',
                    data: 'AAAAAA==',
                    format: 'pcm16',
                    sampleRate: 16000,
                    channels: 1,
                  },
                ],
              },
            ],
          },
          { stream: false, abortSignal: ctx.signal },
        );
        assert.ok('results' in response);
        assert.equal(response.results[0]?.content, 'Checking. Ready.');
        assert.equal(response.results[0]?.thought, 'Checking the schedule.');
        assert.equal(response.results[0]?.audio?.format, 'pcm16');
        assert.equal(response.results[0]?.audio?.sampleRate, 24000);
        assert.equal(response.results[0]?.audio?.channels, 1);
        assert.equal(Buffer.from(response.results[0]?.audio?.data ?? '', 'base64').length, 6);
        const socket = fixture.sockets[0];
        assert.ok(socket);
        assert.match(socket.url, /GenerativeService\.BidiGenerateContent/);
        assert.equal(socket.closed, true);
        assert.match(JSON.stringify(socket.sent), /audioStreamEnd/);
        return {
          transcript: response.results[0]?.content,
          thought: response.results[0]?.thought,
          inputHz: 16000,
          outputHz: 24000,
          audioBytes: 6,
          closed: socket.closed,
          persistentSessions: { live1: 'cancelled', duplex: 'completed' },
          realPrerequisite:
            'Gemini Live entitlement, global WebSocket and mono PCM input; text-provider keys alone do not establish Live access',
        };
      } finally {
        if (original) Object.defineProperty(globalThis, 'WebSocket', original);
        else Reflect.deleteProperty(globalThis, 'WebSocket');
      }
    },
  },
];
