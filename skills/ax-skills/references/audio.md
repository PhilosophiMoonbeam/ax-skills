# Audio inputs, speech artifacts, and realtime turns

Use `ai.transcribe()` and `ai.speak()` for batch audio, forward-time `speech` for structured `speech:audio` artifacts, `modelConfig.audio` for conversational `.chat()` turns, and Gemini `openRealtimeSession()` for a persistent interaction. General provider setup and routing belong in [AI configuration](ai.md).

## Audio values and execution boundaries

- Input `:audio` is an audio input value: `{ data, format?, mimeType?, sampleRate?, channels? }`.
- Output `:audio` is a scripted audio artifact. The model returns plain text for that field; Ax synthesizes it after structured output parsing.
- Output audio JSON schema is model-facing `string`, not a binary object.
- Agents transcribe input audio fields before planner/executor/responder stages by default, so agent stages see text instead of base64 audio.
- Request-based realtime and conversational audio use `.chat()` and `modelConfig.audio`; [persistent Gemini Live sessions](#persistent-gemini-live-sessions) have their own methods and events.
- Batch signature audio artifacts use forward-time `speech` options, not `modelConfig.audio`.

## Batch Audio Admission

In TypeScript, Gemini batch `transcribe()` and `speak()` run the [global execution guard](agent-observability.md#global-execution-guard). OpenAI Chat batch methods, batch operations on OpenAI-compatible Chat profiles that support them, and Meta Muse Voice batch transcription bypass those checks. The OpenAI `speak()` override bypasses them whether it selects HTTP or a Realtime WebSocket. See [`21-audio/batch-openai-speech-selection`](../examples/21-audio.ts) for the HTTP/WebSocket boundary and Gemini denial before fetch.

Authenticate the caller in the host and pass trusted attribution to covered methods. For an unguarded route, authorize the actual audio operation in the host before dispatch: before the direct call, or at the speech or transcription service boundary when Ax invokes it internally. If that boundary cannot enforce policy, use a covered route or perform the admitted audio operation separately in the host. Gen or Agent entry admission alone does not separately check preprocessing transcription or scripted synthesis.

These are batch operation boundaries, not a policy for opening, using, or closing a realtime session. One-turn realtime audio uses `.chat()`; check the selected chat route, and enforce any separate session lifecycle policy in the host. Admission does not promise a check per transport retry or roll back work already dispatched.

## Direct Batch APIs

```typescript
import { ai } from '@ax-llm/ax';

const llm = ai({ name: 'openai', apiKey: process.env.OPENAI_APIKEY! });

const transcript = await llm.transcribe({
  audio: { data: base64Wav, format: 'wav' },
  language: 'en',
  prompt: 'Product support call',
});

const speech = await llm.speak({ text: transcript.text });

console.log(transcript.text);
console.log(speech.data);
console.log(speech.transcript);
```

Providers without the requested batch audio capability throw `AxMediaNotSupportedError`.

### OpenAI Batch Model Selection

`transcribe()` defaults to `gpt-transcribe` (`AxAIOpenAIModel.GPTTranscribe`) via multipart `/audio/transcriptions`. It supports `responseFormat: 'json'` (default) or `'text'`. Do not request `verbose_json` on this model.

OpenAI `speak()` selects a transport from the speech request, not the default chat model. TypeScript and generated Python, Go, Java, Rust, and C++ clients use these rules:

| `speak()` request | Model and transport | Output if `format` is omitted |
|---|---|---|
| No model; default `alloy` or another Realtime voice, no compressed format | `gpt-realtime-2.1-mini`, Realtime WebSocket | Mono 24 kHz WAV |
| No model; format `mp3`, `aac`, `flac`, or `opus`, or voice `fable`, `nova`, or `onyx` | `gpt-audio-1.5`, HTTP `/chat/completions` | WAV when selected by voice alone |
| Explicit `gpt-audio-1.5` | HTTP `/chat/completions` | MP3 |
| Explicit legacy TTS model such as `gpt-4o-mini-tts` | HTTP `/audio/speech` | MP3 |

Explicit models win. For raw mono 24 kHz PCM16, request `format: 'pcm16'` or `'pcm'`. Realtime accepts only WAV or raw PCM and `speed` from 0.25 to 1.5. Chat Completions conveys speed as an instruction. If WebSocket is unavailable, **select HTTP up front**: request MP3 without a model, or pin `gpt-audio-1.5` with `format: 'wav'`. The voice/format rules are not failover after a socket error. Avoid legacy TTS pins: [hosted shutdown](ai.md#model-catalog) is scheduled for 2027-01-06.

Realtime speech is one cancellable batch operation, not an open chat session. The client uses the configured OpenAI base path plus `/realtime?model=…` over WS(S) with request headers and fresh credentials at the handshake. Require completion and nonempty audio; do not accept a disconnected or incomplete turn as a successful artifact.

### WebSocket prerequisites

- TypeScript OpenAI: use a constructor that supports authorization headers. Set `options.webSocket` (for example, the `ws` package in Node) if the runtime default cannot send them.
- Generated clients, for both OpenAI Realtime speech and [Gemini Live sessions](#generated-sdk-boundary): Python `pip install 'axllm[realtime]'`; Rust `cargo add axllm --features realtime`; C++ CMake `-DAXLLM_ENABLE_REALTIME=ON`. Go 1.23+ pulls `github.com/coder/websocket`; Java uses the JDK WebSocket client.

### Mistral Batch Speech

Mistral's `speak()` defaults to `voxtral-mini-tts-2603` and sends the voice as `voice_id`.

### Gemini Batch Audio

Gemini's `speak()` defaults to `gemini-3.8-flash-tts` (`gemini-3.8-flash-lite-tts` is the cheaper tier) and `transcribe()` to the dedicated `gemini-3.5-transcribe` model. Pick one of Gemini's prebuilt voices, such as `Kore`, `Puck`, or `Charon`. Gemini takes no output format, so the returned mime type sets the label: 3.8 TTS returns WAV, while earlier TTS models return raw 24 kHz PCM, reported as `pcm16` with `sampleRate` and `channels`.

```typescript
import { ai, AxAIGoogleGeminiModel } from '@ax-llm/ax';

const gemini = ai({ name: 'google-gemini', apiKey: process.env.GOOGLE_APIKEY! });

const speech = await gemini.speak({
  text: 'Your order has shipped.',
  model: AxAIGoogleGeminiModel.Gemini38FlashLiteTTS,
  voice: 'Puck',
});

const heard = await gemini.transcribe({
  audio: { data: speech.data, format: speech.format },
});
console.log(speech.format, heard.text);
```

## Signature Audio Artifacts

```typescript
import { ai, ax } from '@ax-llm/ax';

const llm = ai({ name: 'openai', apiKey: process.env.OPENAI_APIKEY! });
const say = ax('question:string -> speech:audio, summary:string');

const result = await say.forward(
  llm,
  { question: 'Explain retries in one sentence.' },
  {
    speech: {
      speak: { voice: 'alloy', format: 'mp3' },
      fields: {
        speech: { voice: 'alloy' },
      },
    },
  }
);

console.log(result.summary);
console.log(result.speech.data);
console.log(result.speech.mimeType);
console.log(result.speech.transcript);
```

The model emits a text script for `speech`; Ax replaces it with `AxChatAudioOutput` after result selection. If the field already contains an audio artifact with `{ data }` or `{ id }`, Ax leaves it alone.

An audio input given as a string, or as an audio object with a string `transcript` (such as `result.speech` above, passed to the next program), reaches the model as text: the transcript. An audio object without a transcript is sent as an audio part with its `format` (`wav` when it has none) and `data`.

## Agent Audio Inputs

```typescript
import { agent, ai } from '@ax-llm/ax';

const llm = ai({ name: 'openai', apiKey: process.env.OPENAI_APIKEY! });

const voiceAgent = agent(
  'recording:audio, question:string -> speech:audio, summary:string',
  {
    agentIdentity: {
      name: 'Voice Assistant',
      description: 'Answers spoken requests with spoken and written output',
    },
    contextFields: [],
  }
);

const result = await voiceAgent.forward(
  llm,
  {
    recording: { data: base64Wav, format: 'wav' },
    question: 'What should I do next?',
  },
  {
    speech: {
      transcribe: { language: 'en' },
      speak: { voice: 'alloy', format: 'mp3' },
    },
  }
);

console.log(result.summary);
console.log(result.speech.data);
```

Use direct `ax(...)` or `.chat()` for native model audio understanding; the agent example transcribes `recording` before internal stages.

## Conversational `.chat()` Audio

Use `modelConfig.audio` for conversational audio turns where audio is part of the chat response instead of a structured signature field.

```typescript
const res = await llm.chat({
  chatPrompt: [{ role: 'user', content: 'Say hello out loud.' }],
  modelConfig: {
    audio: { output: { enabled: true, voice: 'alloy', format: 'wav' } },
  },
}, { stream: false });

if (!('results' in res)) throw new Error('Expected a non-streaming chat response');
console.log(res.results[0]?.content);
console.log(res.results[0]?.audio?.data);
console.log(res.results[0]?.audio?.transcript);
```

## Config Shape

```typescript
type AxAudioFormat =
  | 'wav'
  | 'mp3'
  | 'flac'
  | 'opus'
  | 'aac'
  | 'pcm16'
  | 'pcm'
  | 'ogg'
  | 'raw'
  | 'mulaw'
  | 'ulaw'
  | 'alaw';

type AxSpeechConfig = {
  transcribe?: {
    model?: string;
    language?: string;
    prompt?: string;
  };
  speak?: {
    model?: string;
    voice?: string;
    format?: AxAudioFormat;
  };
  fields?: Record<
    string,
    {
      model?: string;
      voice?: string;
      format?: AxAudioFormat;
    }
  >;
};
```

## OpenAI Defaults

`axAIOpenAIAudioDefaultConfig()` configures OpenAI audio **chat**, not batch speech. Its `gpt-audio-mini` default has a [hosted shutdown date](ai.md#model-catalog) of 2027-01-20. For a new deployment, evaluate an explicit `gpt-audio-1.5` override. Helper defaults:

- model: `gpt-audio-mini`
- output enabled
- voice: `alloy`
- output format: `wav`
- transcript enabled
- streaming disabled by default
- audio input formats: `wav`, `mp3`
- audio output formats: `wav`, `mp3`, `flac`, `opus`, `aac`, `pcm16`

```typescript
import { ai, AxAIOpenAIModel, axAIOpenAIAudioDefaultConfig } from '@ax-llm/ax';

const openai = ai({
  name: 'openai',
  apiKey: process.env.OPENAI_APIKEY!,
  config: { ...axAIOpenAIAudioDefaultConfig(), model: AxAIOpenAIModel.GPTAudio15 },
});

const res = await openai.chat({
  chatPrompt: [
    {
      role: 'user',
      content: [
        { type: 'text', text: 'What is in this recording?' },
        { type: 'audio', data: base64Wav, format: 'wav' },
      ],
    },
  ],
}, { stream: false });

if (!('results' in res)) throw new Error('Expected a non-streaming chat response');
console.log(res.results[0]?.content);
console.log(res.results[0]?.audio?.data);
```

`axAIOpenAIRealtimeDefaultConfig()` configures one-turn speech-to-speech chat. Its `gpt-realtime-2` default has a hosted shutdown date of 2027-06-01. `gpt-realtime-2.1` and `gpt-realtime-2.1-mini` are reasoning options on the same Realtime endpoint. Helper defaults:

- model: `gpt-realtime-2`
- output enabled
- voice: `marin`
- output format: `pcm16`
- input default: `audio/pcm`, mono, 24000 Hz
- turn timeout: `30000`
- streaming disabled by default

Use `axAIOpenAIRealtimeTranscriptionDefaultConfig()` for realtime transcript deltas:

- model: `gpt-realtime-whisper`
- input default: `audio/pcm`, mono, 24000 Hz
- output audio disabled; transcript text is returned on `content`

Realtime models use a one-turn WebSocket call under `.chat()`. In Node, pass a WebSocket constructor through request options:

```typescript
import WebSocket from 'ws';
import { ai, AxAIOpenAIModel, axAIOpenAIRealtimeDefaultConfig } from '@ax-llm/ax';

const openai = ai({
  name: 'openai',
  apiKey: process.env.OPENAI_APIKEY!,
  config: { ...axAIOpenAIRealtimeDefaultConfig(), model: AxAIOpenAIModel.GPTRealtime21Mini },
});

const stream = await openai.chat(
  {
    chatPrompt: [{ role: 'user', content: 'Say hello out loud.' }],
  },
  { stream: true, webSocket: WebSocket }
);
```

For follow-up turns, keep the assistant audio reference in history:

```typescript
await openai.chat({
  chatPrompt: [
    { role: 'assistant', audio: { id: previousAudioId } },
    { role: 'user', content: 'Repeat that more slowly.' },
  ],
});
```

For streaming Responses session admission and usage, see [Native OpenAI sessions](ai.md#native-openai-sessions). That interface is separate from these one-turn Realtime audio calls.

## Gemini Live Defaults

Use `axAIGoogleGeminiLiveAudioDefaultConfig()` for Gemini native audio. Gemini 3.8 Live accepts no thinking settings; for reasoning, use `gemini-3.8-live-extended-thinking`, which requires a thinking level (Ax sends `medium` unless `thinkingTokenBudget` asks otherwise).

- model: `gemini-3.8-live`
- output enabled
- voice: `Kore`
- output format: `pcm16`
- output sample rate: `24000`
- input default: `audio/pcm;rate=16000`, mono
- transcript enabled
- turn timeout: `30000`
- streaming disabled by default

```typescript
import { ai, axAIGoogleGeminiLiveAudioDefaultConfig } from '@ax-llm/ax';

const gemini = ai({
  name: 'google-gemini',
  apiKey: process.env.GOOGLE_APIKEY!,
  config: axAIGoogleGeminiLiveAudioDefaultConfig(),
});

const res = await gemini.chat({
  chatPrompt: [
    {
      role: 'user',
      content: [
        { type: 'text', text: 'Answer this spoken question.' },
        {
          type: 'audio',
          data: base64Pcm16,
          format: 'pcm16',
          sampleRate: 16000,
          channels: 1,
        },
      ],
    },
  ],
}, { stream: false });

if (!('results' in res)) throw new Error('Expected a non-streaming chat response');
console.log(res.results[0]?.content);
console.log(res.results[0]?.audio?.data);
```

Gemini `.chat()` native audio uses the one-turn `BidiGenerateContent` WebSocket. It expects PCM input; use `format: 'pcm16'` or `mimeType: 'audio/pcm;rate=16000'`. This path requires `globalThis.WebSocket` and does not read the per-call `webSocket` option.

`content` is the transcript of what the model said. Native audio models can also send thought summaries, even without `showThoughts`; those arrive in `thought`. When a model acknowledges the request before it thinks, `.chat()` waits for the answer, and `content` and `audio` hold both utterances.

For audio returned by a function in GenerateContent, see [Gemini multimodal tool results](ai.md#gemini-multimodal-tool-results), not Gemini Live.

## Persistent Gemini Live Sessions

Choose the Gemini Developer API, not Vertex AI. The TypeScript routes are:

| Model | Choose it for | Setup and text |
|---|---|---|
| `gemini-live-1` (`GeminiLive1`) | Persistent `openRealtimeSession()`, or a separate one-turn `.chat()` with audio output enabled | Session `thinkingLevel` accepts `minimal`, `low`, `medium`, or `high`. Use `sendText()` for discrete text during the session. |
| `gemini-live-duplex-1` (`GeminiLiveDuplex1`) | Continuous input and output on `openRealtimeSession()` only; `.chat()` rejects it | Text is setup-only: `systemInstruction` sets behavior and `initialContext` is silent input. `sendText()` rejects; if setting `thinkingLevel`, use `low`, `medium`, or `high`, not `minimal`. |
| `gemini-3.8-live` / `gemini-3.8-live-extended-thinking` | One-turn `.chat()` with native audio; not accepted by `openRealtimeSession()` | See [3.8 defaults and thinking rules](#gemini-live-defaults). |

Provision with `systemInstruction`, `initialContext`, `thinkingLevel`, `voice`, `language`, and `functions` as needed. Unlike `sendText()`, `initialContext` does not request an immediate response. Select the model explicitly or configure it on the client; the audio helper defaults to 3.8. See [generated SDKs](#generated-sdk-boundary) for the WebSocket API outside TypeScript.

### WebSocket input and events

Without `webRTC`, `openRealtimeSession()` uses an interaction-scoped WebSocket and waits for the server to acknowledge the connection. This path supports `options.webSocket`, falling back to `globalThis.WebSocket`. Keep sending and consuming events on the same session:

- `sendAudio(base64)` sends raw signed little-endian PCM16, mono, 16 kHz (no WAV header). Duplex needs continuous input; Ax fills gaps with silence on WebSocket.
- `sendVideo(base64)` sends a JPEG frame; pace it to at most one frame per second.
- `sendText(text)` sends discrete text on Live 1. Handle `tool.call` in the host and reply once with `submitToolResult(call.id, result, isError?)`.
- Consume `events()` with one async iterator. `audio` carries base64 24 kHz mono PCM and an optional `streamId`. `transcript` has `source` (`user` or `model`), `transcriptId`, `phase` (`start`, `delta`, `stop`), and optional text and `interim`. Track captions by ID and distinguish interim from confirmed text.
- Treat `interrupted` as a signal to stop playing stale output, not to close the session. `status: idle` is not terminal. `reconnect` notifies the host that the provider requires reconnection; Ax does not reconnect automatically.

Call and await `complete()` when the interaction is finished. It stops further input and waits for terminal acknowledgement. Keep consuming events through the end to receive any final usage and terminal status. `close()` immediately releases the transport without waiting for final usage; breaking out of `events()` also closes it. An abort signal stops the session, and server cancellation emits `status: cancelled` and rejects `complete()` rather than counting as successful completion. Use `close()` in `finally` for cleanup.

`usage` events expose provider data as received: `cumulative: false` is an incremental update; `cumulative: true` is a running or final total from a status or terminal event. Do not add a cumulative total to previously counted deltas, or count the same terminal and status total twice. For Live 1, the Ax usage observer emits token deltas with cumulative totals reconciled against already reported tokens. Duplex is duration-billed; read fields such as `total_audio_seconds` and `total_audio_video_seconds` from session usage, not the token observer.

### Server token and browser WebRTC

On a trusted backend, authenticate and authorize the caller, then call Gemini `createRealtimeSessionToken(config)` with the developer API key. Ax creates an interaction and mints `{ model, interactionId, authToken }` scoped to it. Send only those scoped credentials to the browser; keep the long-lived key on the backend and avoid logging the token or token-bearing URLs. A trusted WebSocket client can alternatively omit `credentials` and let `openRealtimeSession(config)` perform both provisioning steps. When supplying credentials, put model setup on the backend at minting time; opening an existing interaction does not reconfigure it.

In the browser, call `openRealtimeSession({ credentials, webRTC: { mediaStream, onTrack } })`. The Gemini client constructor requires an API key or credential provider in this release even for an already provisioned session. A lazy `apiKey` callback that throws if called satisfies the constructor without exposing a key or allowing accidental browser provisioning:

```typescript
import { ai } from '@ax-llm/ax';

const gemini = ai({
  name: 'google-gemini',
  apiKey: async () => {
    throw new Error('Gemini provisioning must run on the server');
  },
});

const mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
try {
  const session = await gemini.openRealtimeSession({
    credentials, // AxRealtimeSessionCredentials from your authenticated backend
    webRTC: {
      mediaStream,
      onTrack(event) {
        remoteAudio.srcObject = event.streams[0] ?? new MediaStream([event.track]);
      },
    },
  });
  try {
    await runConversation(session); // App consumes events and awaits complete() on finish.
  } finally {
    session.close();
  }
} finally {
  for (const track of mediaStream.getTracks()) track.stop();
}
```

WebRTC uses native media tracks for media and an event data channel for interaction messages. Handle browser microphone permission and playback in the host. Duplex requires an audio track; do not feed microphone PCM through `sendAudio()` in WebRTC mode (it rejects). Use `onTrack` to receive remote media instead of relying on PCM events for playback.

### Generated SDK boundary

Python, Rust, and C++ use `open_realtime_session` / `next_event`; Go uses `OpenRealtimeSession` / `NextEvent`; Java uses `openRealtimeSession` / `nextEvent`. These are [WebSocket](#websocket-prerequisites) sessions, not browser WebRTC. Live 1 also supports one-turn audio chat; Duplex requires Live Interactions. Neither changes the Gemini 3.8 Live preset.

- Provision with the Gemini Developer API or supply saved scoped credentials. Config and credential maps use `system_instruction`, `initial_context`, `thinking_level`, `interaction_id`, and `auth_token` regardless of method naming. Ax maps initial context to silent `input` and sends `interaction.connect` with the interaction ID, not a one-turn `BidiGenerateContent` request.
- Keep one event reader active while sending base64 16 kHz mono PCM16, JPEG frames, or asynchronous tool results. Live 1 accepts interleaved text. Duplex accepts setup text only, uses low/medium/high thinking, and sends idle silence between microphone frames.
- Consume audio, transcript, tool, usage, and status events. For Live 1, count `token_delta` when present rather than adding cumulative totals. On `reconnect`, reattach with saved credentials after disconnect; token totals can restart. Reconcile cumulative Duplex duration by interaction ID.
- Complete gracefully to drain through terminal acknowledgement and final usage. Close or leave the resource scope to detach; do not count cancellation or disconnect as completion.

## Grok Voice Defaults

Use `axAIGrokVoiceDefaultConfig()` for xAI Grok Voice Agent:

- model: `grok-voice-think-fast-1.0`
- output enabled
- voice: `eve`
- output format: `pcm16`
- output sample rate: `24000`
- input default: `audio/pcm`, mono, 24000 Hz
- transcript enabled
- turn timeout: `30000`
- streaming disabled by default

```typescript
import WebSocket from 'ws';
import { ai, axAIGrokVoiceDefaultConfig } from '@ax-llm/ax';

const grok = ai({
  name: 'grok',
  apiKey: process.env.GROK_API_KEY!,
  config: axAIGrokVoiceDefaultConfig(),
});

const res = await grok.chat(
  {
    chatPrompt: [{ role: 'user', content: 'Say hello out loud.' }],
  },
  { stream: false, webSocket: WebSocket }
);

if (!('results' in res)) throw new Error('Expected a non-streaming chat response');
console.log(res.results[0]?.content);
console.log(res.results[0]?.audio?.data);
```

Grok Voice uses a one-turn WebSocket call under `.chat()`. It expects PCM input for spoken input turns; use `format: 'pcm16'` or `mimeType: 'audio/pcm'`.

## Meta Muse Voice

Use the `meta` profile for both Muse Voice surfaces. Batch transcription stays on `transcribe()` and can request endpointing mode, language bias, keywords, partial behavior, audio progress, and a caller session ID:

```typescript
import { ai, AxAIMetaModel } from '@ax-llm/ax';

const meta = ai({
  name: 'meta',
  apiKey: process.env.MODEL_API_KEY!,
});

const transcript = await meta.transcribe({
  model: AxAIMetaModel.MuseVoiceTranscribe10,
  audio: { data: base64Wav, format: 'wav' },
  mode: 'diarization',
  languageBias: ['en', 'es'],
  keywords: ['Ax'],
  partialMode: 'delta',
  emitAudioProgress: true,
});

console.log(transcript.text, transcript.segments, transcript.sessionId);
```

For realtime transcription, select `muse-voice-transcribe-1.0`, pass PCM16 audio through streaming `chat()`, and provide a WebSocket implementation on runtimes that need one. Ax folds cumulative or delta partials, overlapping turns, speaker labels, progress events, errors, and graceful `endStream` completion into ordinary streaming chat results. Muse Voice is speech-to-text only; it does not synthesize audio.

Meta partials can revise or remove earlier words. For live captions, replace the snapshot for each result `id` with `result.transcript.text`; `isFinal` marks a final snapshot (`is_final` in generated languages). Do not concatenate partial snapshots. `content` contains each finalized turn exactly once, in speech-start order, and can be accumulated normally. Sending PCM and receiving partials run concurrently; cancelling a stream stops pending audio transmission.

Declare the sample rate and channel count on audio items or in `audio.input`; when both are present, they must agree. Meta requires mono PCM16 at 16 or 24 kHz. A normal connection close succeeds only after the audio upload and `endStream`; an earlier close is reported as an error.

## Streaming Audio

OpenAI audio chat, OpenAI Realtime, Gemini Live, and Grok Voice default to non-streaming. Meta's Responses profile defaults to streaming. Pass `{ stream: true }` explicitly when consuming audio or transcription deltas.

```typescript
const stream = await llm.chat(
  {
    chatPrompt: [{ role: 'user', content: 'Say hello.' }],
  },
  { stream: true }
);

for await (const chunk of stream) {
  const audio = chunk.results[0]?.audio;
  if (audio?.isDelta) {
    playAudioChunk(audio.data);
  }
}
```

## Structured Outputs

For structured speech artifacts, declare signature audio outputs:

```typescript
const gen = ax('question:string -> answer:string, speech:audio');
```

Use `.chat()` audio when the response itself is a conversational audio turn. Do not combine `.chat()` audio output with provider-native structured response formats unless that provider explicitly supports the combination.

## Selected executable examples

- [Batch audio and structured artifacts](../examples/21-audio.ts): `batch-openai-speech-selection`, `batch-provider-boundaries`, `batch-openai` (explicit legacy models), `batch-meta`, `scripted-signature`, and `conversation-contract`.
- [Realtime turns and sessions](../examples/22-audio-live.ts): `gemini-binary-live-turn` contrasts the 3.8 turn with persistent Live 1 and Duplex; `grok-voice-turn` covers the separate Grok transport.
- [Streaming and Meta captions](../examples/31-audio-streams.ts): `openai-http-deltas`, `meta-caption-revisions`, `meta-delta-partials`, `meta-cancel-upload`, and `meta-errors-and-encoding`.

These offline cases use deterministic provider transport fixtures. They demonstrate SDK request mapping, parsing, and lifecycle behavior, not recognition, synthesis quality, or live model entitlement.
