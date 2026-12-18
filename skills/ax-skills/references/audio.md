# Audio inputs, speech artifacts, and realtime turns

Use for batch speech-to-text (`ai.transcribe()`), batch text-to-speech (`ai.speak()`), synthesized `speech:audio` signature outputs, agent audio handling, and conversational/realtime `.chat()` audio. Choose the smallest matching surface; use forward-time `speech` for structured artifacts and `modelConfig.audio` for chat turns. General provider setup and routing belong in [AI configuration](ai.md).

## Audio values and execution boundaries

- Input `:audio` is an audio input value: `{ data, format?, mimeType?, sampleRate?, channels? }`.
- Output `:audio` is a scripted audio artifact. The model returns plain text for that field; Ax synthesizes it after structured output parsing.
- Output audio JSON schema is model-facing `string`, not a binary object.
- Agents transcribe input audio fields before planner/executor/responder stages by default, so agent stages see text instead of base64 audio.
- Realtime and conversational audio still use `.chat()` and `modelConfig.audio`.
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

For TypeScript `speak()`, selection is based on the operation's request, not the service's default chat model:

| `speak()` request | Model and transport | Output if `format` is omitted |
|---|---|---|
| No model; default `alloy` or another Realtime voice, no compressed format | `gpt-realtime-2.1-mini`, Realtime WebSocket | Mono 24 kHz WAV |
| No model; format `mp3`, `aac`, `flac`, or `opus`, or voice `fable`, `nova`, or `onyx` | `gpt-audio-1.5`, HTTP `/chat/completions` | WAV when selected by voice alone |
| Explicit `gpt-audio-1.5` | HTTP `/chat/completions` | MP3 |
| Explicit legacy TTS model such as `gpt-4o-mini-tts` | HTTP `/audio/speech` | MP3 |

For Realtime batch speech, provide a WebSocket constructor that can send authorization headers (`options.webSocket` when the runtime default cannot). Use `format: 'pcm16'` or `'pcm'` for raw mono 24 kHz samples instead of WAV. Realtime rejects other formats and limits `speed` to 0.25–1.5. The Chat Completions route conveys `speed` as a model instruction, not a numeric audio setting. Explicit models take precedence over implicit voice and format selection. Generated SDKs default to the HTTP `gpt-audio-1.5` route with MP3; do not infer the TypeScript WebSocket default there.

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

Use `axAIOpenAIAudioDefaultConfig()` for OpenAI request-based audio chat:

- model: `gpt-audio-mini`
- output enabled
- voice: `alloy`
- output format: `wav`
- transcript enabled
- streaming disabled by default
- audio input formats: `wav`, `mp3`
- audio output formats: `wav`, `mp3`, `flac`, `opus`, `aac`, `pcm16`

```typescript
import { ai, axAIOpenAIAudioDefaultConfig } from '@ax-llm/ax';

const openai = ai({
  name: 'openai',
  apiKey: process.env.OPENAI_APIKEY!,
  config: axAIOpenAIAudioDefaultConfig(),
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

Use `axAIOpenAIRealtimeDefaultConfig()` for OpenAI realtime speech-to-speech. `gpt-realtime-2.1` and `gpt-realtime-2.1-mini` are reasoning options on the same Realtime endpoint:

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
import { ai, axAIOpenAIRealtimeDefaultConfig } from '@ax-llm/ax';

const openai = ai({
  name: 'openai',
  apiKey: process.env.OPENAI_APIKEY!,
  config: axAIOpenAIRealtimeDefaultConfig(),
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

Gemini Live uses a one-turn WebSocket call under `.chat()`. It expects PCM input for native audio turns; use `format: 'pcm16'` or `mimeType: 'audio/pcm;rate=16000'`.

The TypeScript Gemini Live implementation requires `globalThis.WebSocket`; unlike the OpenAI/Grok paths, it does not read the per-call `webSocket` option.

`content` is the transcript of what the model said. Native audio models can also send thought summaries, even without `showThoughts`; those arrive in `thought`. When a model acknowledges the request before it thinks, `.chat()` waits for the answer, and `content` and `audio` hold both utterances.

For audio returned by a function in GenerateContent, see [Gemini multimodal tool results](ai.md#gemini-multimodal-tool-results), not Gemini Live.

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
- [Realtime turns](../examples/22-audio-live.ts): `gemini-binary-live-turn` and `grok-voice-turn`.
- [Streaming and Meta captions](../examples/31-audio-streams.ts): `openai-http-deltas`, `meta-caption-revisions`, `meta-delta-partials`, `meta-cancel-upload`, and `meta-errors-and-encoding`.

These offline cases use deterministic provider transport fixtures. They demonstrate SDK request mapping, parsing, and lifecycle behavior, not recognition, synthesis quality, or live model entitlement.
