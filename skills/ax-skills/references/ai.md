# AI providers, models, and runtime configuration

Use for `ai()`, deployment profiles, model catalogs/presets, routing and balancing, embeddings, thinking, service tiers, caching, cancellation, and provider-specific request contracts. Prefer short copyable code, not tutorial prose unless requested. Audio task-specific detail belongs in [audio](audio.md); signature design in [signatures](signature.md); agent/runtime design is outside this reference.

## Factory and deployment profiles

```typescript
import { ai } from '@ax-llm/ax';

const openai = ai({ name: 'openai', apiKey: 'sk-...' });
const claude = ai({ name: 'anthropic', apiKey: 'sk-ant-...' });
const gemini = ai({ name: 'google-gemini', apiKey: 'AIza...' });
const azure = ai({ name: 'azure-openai', apiKey: 'your-key', resourceName: 'your-resource', deploymentName: 'your-deployment' });
const deepseek = ai({ name: 'deepseek', apiKey: 'sk-...' });
const mistral = ai({ name: 'mistral', apiKey: 'your-key' });
const cohere = ai({ name: 'cohere', apiKey: 'your-key' });
const custom = ai({
  name: 'openai-compatible',
  apiKey: process.env.PROVIDER_API_KEY,
  apiURL: 'https://example.com/v1',
  config: { model: 'provider/model-name' },
});
const reka = ai({ name: 'reka', apiKey: 'your-key' });
const grok = ai({ name: 'grok', apiKey: 'your-key' });
```

`name` selects a deployment profile; `config.model` sets Ax's default model for that profile. For Azure OpenAI, the endpoint built from `resourceName` and `deploymentName` selects the deployment, not `config.model`. Never infer provider behavior from a model ID. For example, `name: 'together'` with a `deepseek-ai/...` model uses Together's profile rules, not DeepSeek's native request shape.

Use `axAIProfiles()` to discover the complete named catalog and `axGetAIProfile(name)` to inspect endpoint requirements, authentication, operations, capabilities, model rules, sources, and review dates. Use `name: 'openai-compatible'` plus `apiURL` for an unlisted custom endpoint; unknown names are errors.

Use `ai({ name: ... })` for Azure OpenAI, Cohere, DeepSeek, DeepSeek Responses, Mistral, Reka, and Grok. Provider model enums and catalogs are available separately from the factory.

Choose the deployment protocol before selecting tools or structured output. See [AWS Bedrock](#aws-bedrock) for the separate Chat, Responses, and native Converse contracts, and [Grok routing and replay](#grok-routing-and-replay) for direct xAI.

Use `ai()` for standard providers. For explicit OpenAI Chat Completions with GPT-6 Luna, see the [fast preset](#openai-defaults-and-presets). `axAIProfiles()` is authoritative for names: `openai`, `openai-compatible`, `openai-responses`, `anthropic`, `google-gemini`, `azure-openai`, `deepseek`, `baseten`, `meta`, `meta-chat`, `meta-messages`, `mistral`, `cohere`, `grok`, routers `together`, `openrouter`, `orcarouter`, hosted inference profiles, and configurable local runtimes. Azure requires both `resourceName` and `deploymentName`. Do not mix `thinkingTokenBudget` with explicit `temperature` on Anthropic thinking models: adaptive models omit `temperature`, `topP`, and `topK`; older thinking models ignore `temperature` and `topK`, and send `topP` only at >= 0.95. See the detailed sampling rules below for the source's explicit-value exceptions. Do not invent Meta image, file, model-listing, or response-lifecycle methods: Muse Image uses `chat()`, Voice uses `transcribe()` or realtime `chat()`, and inline data/URLs use normal chat content.

## Typesafe / Jev (TypeScript)

For focused semantic judgments rather than freeform generation, start with [Typesafe/Jev](typesafe.md); it covers question design, rich criteria, native scoring, transport settings and hybrid composition. Original resource: https://github.com/ax-llm/ax/blob/main/src/ax/skills/ax-typesafe.md. Choose the interface by output contract:

| Need | Interface |
|---|---|
| Required boolean/class/rubric score outputs through Ax signatures | `ai({ name: 'typesafe', apiKey, trueThreshold: 0.9 })` and `ax(...).forward()` |
| Explicit provider request shapes or structured state/criteria | `typesafe({ apiKey }).systemOne({ state, questions })` |

Use `.withEvidence()` on boolean/class fields or `f.score(levels).withEvidence()` to retain probabilities, native scores, and supplied confidence through normal AxGen outputs. String forms use `(evidence)`. See [decision evidence and reranking](typesafe.md#evidence-provenance-and-reranking) and the compact [provider differences](typesafe.md#provider-differences) matrix for Jev, OpenAI Decisions and Gemini Decisions; their native APIs and refusal/media contracts are not interchangeable.

Both default to `jev-latest`. Set the adapter's model with `config.model`; set native defaults with `model`. Native `listModels()` retrieves the provider's catalog without changing configured Ax model aliases.

Scalar boolean conversion uses `noul >= trueThreshold`; the default is `0.5`, and the finite threshold must be in `[0, 1]`. It applies to scalar booleans on that provider instance. Boolean evidence uses its field threshold, default `0.5`, independently of the provider threshold. Neither local policy is sent to the server; native Noul remains unthresholded. Choice preserves the selected label without an automatic confidence cutoff. For ordered rules and uncertainty handling, read [Atomic judgments and host policy](typesafe.md#atomic-judgments-and-host-policy).

Value descriptions from `boolean(true "...", false "...")` and `class "support, billing"(support "...", billing "...")` become native criteria. The same annotations render as readable descriptions for conventional providers. See [signatures](signature.md) for string and fluent `.describeValues(...)` forms. Original resource: https://github.com/ax-llm/ax/blob/main/src/ax/skills/ax-signature.md.

Numeric outputs, including bounded numbers, are unsupported; scoring uses explicit `score` rubrics in signatures. Required single `box` outputs and PNG/JPEG image inputs are supported in TypeScript; see [Typesafe image and Box contracts](typesafe.md) for exact model, image, and localization requirements. Freeform text, optional/array/nested outputs, audio, files, tools, and sampling controls remain unsupported. Ax sends its normal prompt as state. Use a separate generative program for prose or tools.

Typesafe-only balancers retain schema-required generation. Mixed pools select Typesafe only when the actual request already contains a supported schema. Incompatible requests are excluded from fallbacks even with degradation enabled. Usage and raw adapter answers remain in the existing usage and chat-log APIs. Python, Java, C++, Go, and Rust also implement these interfaces. Use each generated package's native API syntax.

## Renewable Credentials

Use `credentialProvider` for expiring bearer tokens. The callback runs for each request attempt and receives `{ profile, operation, method, url }`. Fresh headers override static authentication headers.

```typescript
const vertex = ai({
  name: 'vertex-ai',
  apiURL: process.env.VERTEX_AI_API_URL!,
  config: { model: 'google/gemma-4-26b-a4b-it-maas' },
  credentialProvider: async ({ operation, url }) => ({
    Authorization: `Bearer ${await tokenSource.fresh({ operation, url })}`,
  }),
});
```

- Authentication-required profiles accept `apiKey` or `credentialProvider`.
- The hook covers chat, stream, embeddings, Responses, transcription, speech,
  and retry attempts. A hook error stops before transport.
- Do not expect an automatic replay after a completed 401 or 403; generation
  requests are not safely idempotent.
- Keep ADC or cloud-SDK dependencies in the host. Ax core only owns the neutral
  callback contract.

Vertex capability rules are model-aware. Documented Gemini MaaS IDs prefer native schema. The exact `google/gemma-4-26b-a4b-it-maas` rule prefers `json_object`, excludes native schema, defaults thinking to `max`, writes `chat_template_kwargs.enable_thinking`, and extracts/replays `reasoning_content`. Unknown Vertex models remain conservative.

WebLLM is browser-only and requires a host-created WebLLM engine. The host loads or reloads models with WebLLM APIs such as `CreateMLCEngine(...)`; Ax only forwards chat requests to that loaded engine. Do not present WebLLM as a portable AxIR provider or a server-side default.

```typescript
import { ai, AxAIWebLLMModel } from '@ax-llm/ax';

const engine = await CreateMLCEngine(AxAIWebLLMModel.Llama32_3B_Instruct);
const llm = ai({
  name: 'webllm',
  engine,
  config: {
    model: AxAIWebLLMModel.Llama32_3B_Instruct,
    stream: false,
    supportsFunctions: false,
  },
});
```

### Chrome Built-in AI (TypeScript/JavaScript only)

The `chrome-ai` provider calls Chrome's browser `LanguageModel` API and runs Gemini Nano locally without an API key. It is available only to the TypeScript/JavaScript package inside Chrome, not to server-side JavaScript runtimes such as Bun or Node.js, or to the generated Python, Java, C++, Go, and Rust packages. Do not list it as a portable AxIR provider.

```typescript
import { ai, ax } from '@ax-llm/ax';

const llm = ai({ name: 'chrome-ai' });
const program = ax('question -> answer');
// Call from a user interaction in a supported Chrome browser.
const result = await program.forward(llm, { question: 'What is 2+2?' });
```

The default uses Chrome's sampling settings. Chrome extensions can specify `temperature` and `topK` together; when only one is supplied, Ax obtains the other from `LanguageModel.params()`. An incomplete pair without defaults fails before session creation. Web pages do not support these legacy numeric settings. Streaming chunks contain successive text and are passed through unchanged. Ax releases each session on completion, cancellation, or failure. The adapter supports native JSON Schema output and text conversations, with no tools or embeddings. For a runnable browser demo, build Ax and open `src/examples/chrome-ai-chat.html` through a local web server.

The local [browser entry](../examples/browser/chrome-ai.html) uses the same public imports; [adapter fixtures](../examples/33-browser-ai.ts) separately verify wire conversion and session cleanup. Build with `bun run --no-env-file --cwd examples build:browser`, serve the browser directory over localhost, and check Chrome's current desktop/hardware/model prerequisites. Fixture success is not local-model inference.

## Model Presets

```typescript
import { ai, AxAIGoogleGeminiModel } from '@ax-llm/ax';

const gemini = ai({
  name: 'google-gemini',
  apiKey: process.env.GOOGLE_APIKEY!,
  config: { model: AxAIGoogleGeminiModel.Gemini38Flash },
  models: [
    { key: 'tiny', model: AxAIGoogleGeminiModel.Gemini35FlashLite, description: 'Fast + cheap', modelConfig: { maxTokens: 1024 } },
    { key: 'simple', model: AxAIGoogleGeminiModel.Gemini38Flash, description: 'Balanced' },
  ],
});

await gemini.chat({ model: 'tiny', chatPrompt: [{ role: 'user', content: 'Hi' }] });
```

`config.model` names the provider's default model. Use preset keys such as `'tiny'` or `'simple'` in per-call `model` overrides; preset settings belong in `modelConfig`.

## OpenAI defaults and presets

In TypeScript, `ai({ name: 'openai', apiKey })` now routes to Responses with `gpt-6-luna` when no model is set. Pass a preset helper's return value as `config`; these helpers are not per-call model aliases.

| TypeScript client and configuration | Model | Chat protocol |
|---|---|---|
| `ai({ name: 'openai', … })`, no model or `axAIOpenAIDefaultConfig()` | `gpt-6-luna` | Responses |
| `openai` factory with `axAIOpenAICreativeConfig()` or `axAIOpenAIFastConfig()` | `gpt-6-luna` | Responses |
| `openai` factory with `axAIOpenAIBestConfig()` | `gpt-5.4` | Chat Completions |
| `new AxAIOpenAI({ apiKey, config: axAIOpenAIFastConfig() })` | `gpt-6-luna` | Chat Completions |

The fast preset sets `reasoningEffort: 'none'`. On the direct Chat Completions client, this sends `reasoning_effort: 'none'` so GPT-6 Luna can use function tools. Passing the same preset to the `openai` factory does not override its [GPT-6 routing](https://github.com/ax-llm/ax/blob/25.6.16/src/ax/ai/wrap.ts).

The direct `openai-responses` factory also defaults to `gpt-6-luna`. The generated profiles for Python, Java, C++, Go, and Rust agree on the default model ID for both names; that metadata is not a guarantee of TypeScript routing or session parity.

The [generated `azure-openai` profile](https://github.com/ax-llm/ax/blob/25.6.15/src/ax/ai/provider_profiles.generated.ts) still defaults to `gpt-5.4-mini`. This sets the chat request body's `model` and Ax's usage model label, not the deployment or its capabilities. The endpoint routes by `deploymentName`; look up that deployment to identify which model runs. For retirement dates, see the [Azure model retirement schedule](https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/model-retirement-schedule).

Ax does not remap an explicit `config.model`, per-call model, or alias target. The [Chat Completions](https://github.com/ax-llm/ax/blob/25.6.16/src/ax/ai/openai/chat_types.ts#L3-L54) and [Responses](https://github.com/ax-llm/ax/blob/25.6.16/src/ax/ai/openai/responses_types.ts#L12-L55) enums annotate published shutdown dates for the hosted OpenAI API. If a hosted pin returns `model_not_found`, check [OpenAI's deprecations](https://developers.openai.com/api/docs/deprecations) and account availability. Replace unavailable pins explicitly and check current pricing before switching models. These shutdown dates do not apply to Azure deployments or Bedrock inference profiles.

See the [tagged TypeScript config helpers](https://github.com/ax-llm/ax/blob/25.6.16/src/ax/ai/openai/api.ts#L95-L131) and the offline fixture [`04-providers/openai-current-defaults`](../examples/04-providers.ts).

## Model Catalog

Other changed chat defaults are Anthropic `claude-haiku-5-5` (see [adaptive thinking rules](#anthropic-model-specific-behavior)), Gemini `gemini-3.8-flash`, Cohere `command-a-03-2025`, and Reka `reka-edge-2603`. Pin `config.model` if the application was evaluated on the previous default. A newly listed model is not necessarily the default: for example, select `reka-flash-3` explicitly for native JSON Schema and reasoning. Flash 3 exposes thoughts, but does not advertise a configurable thinking budget or native function tools. Check `getFeatures(model)` for the exact model rather than inheriting Reka's default function capability or assuming that every reasoning model accepts `thinkingTokenBudget`.

```typescript
import { axGetSupportedAIModels } from '@ax-llm/ax';

const providers = axGetSupportedAIModels();
const openai = providers.find((provider) => provider.name === 'openai');
console.log(openai?.models[0]?.promptTokenCostPer1M);
console.log(openai?.capabilities.serviceTiers);

const reasoningModel = openai?.models.find(
  (model) => model.capabilities.thinkingLevels.includes('high')
);
console.log(reasoningModel?.capabilities.thinkingLevels);

const textProviders = axGetSupportedAIModels({ type: 'text' });
const embeddingProviders = axGetSupportedAIModels({ type: 'embeddings' });
```

Use `axGetSupportedAIModels()` to build provider/model selectors before creating an `ai(...)` instance. It returns bundled static metadata: provider names, display names, default models, raw `AxModelInfo` pricing/details, model type (`'text'`, `'embeddings'`, `'code'`, `'audio'`, or `'image'`), operation availability, provider-training data use, and normalized capabilities for thinking, thoughts, structured outputs, audio, image output, temperature, top-p, portable thinking levels, and verified service tiers. Provider capabilities describe the default deployment profile; each static model also carries its resolved `capabilities.thinkingLevels` and `capabilities.serviceTiers`. Portable thinking levels can collapse onto the same provider-native value. `serviceTiers` lists verified explicit tiers; `serviceTier: 'auto'` remains available as the provider-delegated policy.

Provider groups and models are sorted cheapest to most expensive based on bundled input + output token pricing; unpriced models sort last. Dynamic profiles remain useful even when `models` is empty because their provider-level capability metadata is still returned.

Filter with `{ type: 'all' | 'text' | 'embeddings' | 'code' | 'audio' | 'image' }` or an array of those values. The `'text'` filter includes code-capable models; use `'code'` to show only code-first models.

Dynamic providers such as Azure OpenAI deployments are marked with `isDynamic: true` and may have an empty or static-limited model list.

The same AxIR-backed catalog is public in every generated package: Python `get_supported_ai_models()`, Java `Ax.getSupportedAIModels()`, C++ `get_supported_ai_models()`, Go `GetSupportedAIModels(...)`, and Rust `get_supported_ai_models()` (with `get_supported_ai_models_with_options(...)` for filters). It includes the named OpenAI-compatible profiles accepted by `ai(...)`, including `azure-openai`, `openrouter`, `together`, `fireworks`, and the explicit `openai-compatible` fallback. These entries are usually dynamic, so inspect provider-level `capabilities` even when `models` is empty.

## Portable Inference Service Tiers

Use the shared `serviceTier` option with `auto`, `standard`, `flex`, or `priority`. Set it per call, as an instance option, or on a model-key preset; the narrower setting wins. `auto` delegates to the provider and is omitted when that provider has no explicit auto value. Ax rejects unsupported explicit tiers before transport.

```typescript
import { ai, AxAIGoogleGeminiModel } from '@ax-llm/ax';

const gemini = ai({
  name: 'google-gemini',
  apiKey: process.env.GOOGLE_APIKEY!,
  config: { model: AxAIGoogleGeminiModel.Gemini35Flash },
});

const response = await gemini.chat(
  { chatPrompt: [{ role: 'user', content: 'Run this when capacity is free.' }] },
  { serviceTier: 'flex' },
);
```

Inspect `ai.getFeatures(model).serviceTiers` for the verified tiers on a named profile or exact model. Named OpenAI, Gemini, Azure, Bedrock, Mistral, Groq, OpenRouter, DeepInfra, Cerebras, Grok, Databricks, and Fireworks profiles map the portable value to their provider dialect. Exact `modelInfo.supported` metadata can opt a conservative custom deployment into a tier.

The applied provider value is normalized into `response.modelUsage.tokens.serviceTier`; aliases such as `default`, `on_demand`, and `performance` become `standard` or `priority`. Add `serviceTierPricing.flex` or `.priority` to `AxModelInfo` when tier pricing differs, and cost estimates will use the tier that actually served the request. Gemini service tiers remain GenerateContent-only: Vertex AI and Gemini Live reject explicit tiers. Anthropic `speed: 'fast'` remains a separate API.

## Routing And Balancing

Choose the primitive by responsibility:

- `AxMultiServiceRouter` combines model lists and dispatches the model key the caller already selected. It does not select a model.
- `AxProviderRouter` selects a provider by request capability and may degrade unsupported media through configured processors. When the selected provider supports images natively, each image remains an image object with its payload, MIME type, detail level, cache and optimization hints, alt text, and ordering with surrounding text intact.
- `AxBalancer` without a strategy orders equivalent services once with a comparator, retries transient provider failures, and fails over in that order.
- `AxBalancer` with `strategy.type: 'adaptive'` selects among services exposing the same logical model aliases using learned provider reliability, successful latency, and estimated cost.

In TypeScript, `capabilities.requiresAudioOutput` or `modelConfig.audio.output.enabled` requires a service with `media.audio.output.supported`. Audio input and output are separate requirements. Balancer output formats come only from children that support output; compatibility reports count requested input and output independently.

Generated provider routers expose `get_compatibility_report` (Python, C++, Rust), `GetCompatibilityReport` (Go), and `getCompatibilityReport` (Java). Reports count requested audio input and output independently and include ranked provider names, scores, missing/supported capabilities, and a summary for request-compatible providers. These are capability-compatibility scores, not semantic-quality evaluations.

Adaptive balancing is operational routing, not semantic prompt-to-model routing. Every provider model behind an alias must be an acceptable substitute for that application. Keep quality evaluation and content-aware model selection outside the balancer.

```typescript
import { AxBalancer, AxInMemoryBalancerStatsStore } from '@ax-llm/ax';

const statsStore = new AxInMemoryBalancerStatsStore();
const routeKeys = new Map<string, string>([
  [openai.getId(), 'openai-primary'],
  [anthropic.getId(), 'anthropic-primary'],
]);

const llm = AxBalancer.create([openai, anthropic] as const, {
  strategy: {
    type: 'adaptive',
    deadlineMs: 6_000,
    badOutcomeCost: 0.02,
    expectedTokens: { promptTokens: 1_200, completionTokens: 300 },
    namespace: 'support-v1',
    routeKey: (service) => {
      const key = routeKeys.get(service.getId());
      if (!key) throw new Error('Missing stable route key.');
      return key;
    },
    slice: ({ options }) =>
      options?.customLabels?.workflow ?? 'default-workflow',
    statsStore,
    onRoutingEvent: (event) => telemetry.emit('llm.route', event),
  },
});
```

The score is estimated request cost plus `badOutcomeCost` times the probability of provider failure or missing `deadlineMs`. `badOutcomeCost` and estimated cost must use the same currency or unit. By default, cost uses `expectedTokens`, the route's concrete model mapping, and `getEstimatedCost()`; missing catalog pricing contributes zero, while `estimateCost` can supply application pricing. Failures use an EWMA; successful latency is modeled in log space with a Normal-Inverse-Gamma posterior, and Thompson sampling supplies the deadline risk. Capability filtering still runs before ranking.

Rules:

- Reuse the in-memory store across balancers in one process. For multiple processes, implement `AxBalancerStatsStore` with Redis or an application database; its `observe()` operation must be atomic.
- A custom store requires stable, unique `routeKey` values. Stats are partitioned by `namespace`, `slice`, logical model, and route.
- `statsStore` is decision state. `onRoutingEvent` is best-effort telemetry and must not be used as the authoritative routing state.
- Routing events contain scores, route metadata, and sanitized failure categories, never prompts, responses, or raw provider errors.
- Adaptive mode attempts each candidate once. Provider-client retries remain controlled by `AxAIServiceOptions.retry`.
- Streaming can fail over before the first emitted chunk. A mid-stream transient failure is learned but cannot be replayed after partial output; caller cancellation is not recorded.
- Adaptive selection applies to chat. Embedding, transcription, and speech keep existing balancer behavior.

Do not infer batch `speak()` / `transcribe()` failover from chat routing. In the pinned [spoken-assistant control](../examples/26-architecture.ts), primary batch failures propagate; the application explicitly selects an alternate. This is separate from conversational chat fallback before output starts.

See the [adaptive balancer example](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/typescript/generation/adaptive-balancer.ts) for complete provider setup.

## Generated Runtime Cancellation

Generated Python, Java, C++, and Rust packages expose a reusable `AxCancellationToken`; Go keeps its idiomatic `context.Context` API. Pass the token/context to chat, streaming, embeddings, transcription, speech, or `AxGen`/`AxAgent`/`AxFlow` forwarding. The same cancellation propagates through provider routers, multi-service routing, balancers, retries, and cancellation-aware custom transports.

Cancellation is thread-safe, one-shot, and first-reason-wins. It stops before a new transport attempt, wakes retry backoff, and terminates an active stream at the next blocking-I/O boundary. The surfaced error is always the non-retryable `AxAIServiceAbortedError`, so routers and balancers must not retry or fail over. Existing methods remain available; use the added cancellation variants/options when cancellation is needed. Realtime WebSocket turns retain their separate lifecycle.

## Chat

```typescript
const res = await llm.chat({
  chatPrompt: [
    { role: 'system', content: 'You are concise.' },
    { role: 'user', content: 'Write a haiku about the ocean.' },
  ],
}, { stream: false });
if (!('results' in res)) throw new Error('Expected a non-streaming chat response');
console.log(res.results[0]?.content);
```

Raw `chat()` streams by default; choose the response mode explicitly before consuming it. The [raw chat example](../examples/04-providers.ts) drains the default stream and separately validates a completed response.

### OpenAI Chat Completions stream errors

An HTTP 200 Chat Completions SSE stream can carry an `{"error": ...}` frame. In [TypeScript 25.6.16](https://github.com/ax-llm/ax/blob/25.6.16/src/ax/ai/openai/stream_error.ts), Ax first checks `error.code` for an HTTP status (an integer from 400 to 599, including a numeric string), then for a known named code, then falls back to `error.type`. For example, `code: 'model_not_found'` wins over `type: 'invalid_request_error'` and gives 404; `server_is_overloaded` gives 503, `slow_down` gives 429, and type `overloaded_error` gives 529.

Ax throws `AxAIServiceStatusError` for a recognized status, `AxTokenLimitError` for a recognized context/token limit at 400, or `AxAIServiceAuthenticationError` at 401 or 403. With no recognized status, it throws `AxAIServiceResponseError` with the provider's message rather than inventing a status. On a TypeScript status error, `error.responseBody.responseBody.error` contains the original provider error. Treat it as provider data, not safe user-facing text.

Raw `chat()` peeks at the first parsed provider frame before returning the stream. A status in `retry.retryableStatusCodes` can reopen the request if `retry.maxRetries` allows it. A non-retryable first-frame error or one that exhausts the budget is handed to the stream reader. A later error goes straight to the reader without a replay, even if the first frame carried only metadata. Handle both opening (which can fail on transport or abort) and consumption. A balancer can fail over before it emits a chunk, not after. AxGen has its own [mid-stream retry and replacement versions](gen.md#streaming-output-and-replacement-versions). See [`04-providers/openai-stream-error-frames`](../examples/04-providers.ts) for the raw boundary.

[Upstream #1068](https://github.com/ax-llm/ax/commit/6fc7f0fd) ports this classification and first-frame retry to generated Python, Go, Java, Rust, and C++ source newer than the 25.6.16 tag. Catch the native error type or inspect its kind and status; the provider's `error` is retained in the native response payload, not at the TypeScript property path above. A later error is surfaced after any delivered content, not replayed.

### Workers AI Tool-Call Replay

The `cloudflare-workers-ai` profile serializer adds `content: ''` to assistant `tool_calls` messages with absent or null `content` and preserves existing strings. The public `AxAI.chat()` API accepts omitted or string content on assistant tool-call messages and rejects caller-supplied `null` before serialization. Omit `content` when there is no text: Workers AI sends `''`, while `openai-compatible` omits the field. This rule does not decode Granite's double-encoded tool arguments.

See [`04-providers/workers-ai-tool-call-content`](../examples/04-providers.ts) and [streamed tool-call arguments](gen.md#streamed-tool-call-arguments) for response assembly.

### OpenAI routed chat state

For `name: 'openai'`, routing resolves a per-call model key to its underlying model; without a per-call model it uses `config.model` or, if unset, the `openai` profile's default model. Recognized GPT-6 family models go to Responses, including the [typed Bedrock OpenAI IDs](#aws-bedrock) that match this family. Other models use Chat Completions; the separate `amazon-bedrock` profile does not auto-route to Responses.

Regular `.chat()` clears `lastSessionModel`, so `getLastUsedChatModel()` and `getLastUsedModelConfig()` both read the selected service. `getMetrics()` reports chat latency/errors for that service, not combined Chat/Responses counters; non-chat metrics still come from the primary service. These are instance snapshots, not per-request telemetry. `openChatSession()` can separately set the last-used chat model.

See [`04-providers/openai-routed-chat-state`](../examples/04-providers.ts).

### Grok routing and replay

For TypeScript `name: 'grok'`, the default `grok-4.7` uses `https://api.grok.com/v1/responses`. The router resolves model preset keys before choosing the protocol. Use `grok-responses` to select Responses explicitly or `grok-chat` to pin Chat Completions (`https://api.x.ai/v1/chat/completions`). Legacy `searchParameters` on `grok` keep the call on Chat Completions; the Responses profile does not provide the Chat profile's audio operations.

On the default Grok 4.7 Responses path, Ax sends `store: false`, requests `reasoning.encrypted_content`, and defaults to `reasoning: { effort: 'xhigh' }`. `none` cannot disable reasoning. When managing history for raw chat, keep returned assistant `thoughtBlocks` alongside assistant text and tool calls: Ax serializes the opaque encrypted blocks back as reasoning items. Do not substitute display `thought` text for encrypted replay or carry these blocks into an unrelated deployment protocol. See [`04-providers/grok-routing-and-replay`](../examples/04-providers.ts).

### Native OpenAI sessions

Use `openChatSession()` on supported OpenAI Astra deployments; `getFeatures(model).asyncTools` indicates the session capability. This is a streaming Responses session, not [OpenAI Realtime audio](audio.md#openai-defaults). `axGlobals.beforeExecution` checks `chat` admission before the first request or WebSocket connection and before each follow-up response send. It also checks immediate native WebSocket steering. `submitToolResults()` and next-response steering queue input; the check occurs when `continue()` sends it.

With `axGlobals.onUsage` installed, Ax emits a streaming chat usage event once per response ID within that session if the normalized completion reports token counts. This includes `response.incomplete` with reason `steered`, which Ax treats as completion. The event includes the supplied `sessionId` and merged service/per-call `usageContext`. Other incomplete responses fail the session; failure and cancellation do not themselves emit usage. Do not infer cross-session deduplication, fallback, or provider retention or TTL.

See [global execution guard](agent-observability.md#global-execution-guard) and [`27-provider-replay/native-session-guard`](../examples/27-provider-replay.ts).

### OpenAI Responses function arguments

Ax sends Responses function definitions with `strict: false` to prevent the provider from making optional arguments required. Declare optional arguments with `f.string().optional()` (or `.optional()` on the corresponding field type). Ax forwards the parameter schema without rewriting `required` lists, including those inside optional objects and array items. Omit an optional value instead of inventing an empty string or `null`. This setting is for function definitions; a `responseFormat: { type: 'json_schema', schema: ... }` keeps its separate output-schema `strict` setting.

If a value explicitly admits `null`, publish that type separately from optionality. See [tool argument validation](gen.md#tool-argument-validation-and-dispatch) and [`03-tools-streaming/responses-optional-arguments`](../examples/03-tools-streaming.ts).

## Meta Muse

Use `meta` for the Responses API (the recommended default), `meta-chat` for Chat Completions, or `meta-messages` for Anthropic-compatible Messages. All three use `MODEL_API_KEY`; `muse-spark-1.3` is the default model.

```typescript
import { ai, AxAIMetaModel } from '@ax-llm/ax';

const muse = ai({
  name: 'meta',
  apiKey: process.env.MODEL_API_KEY!,
  config: { model: AxAIMetaModel.MuseSpark13 },
});

const result = await muse.chat({
  chatPrompt: [{ role: 'user', content: 'Summarize the attached brief.' }],
});
```

`thinkingTokenBudget: 'highest'` maps to Meta `xhigh`; `none` is rejected. Responses reasoning IDs, summaries, encrypted content, and message phases are retained in Ax chat memory so stateless multi-turn replay works. Streaming Ax programs also retain the final-answer phase. Responses failure events raise errors; token-limited streams are not accepted as completed program output. Generated Responses clients retain parallel tool calls and their provider call IDs, and completion events do not repeat text or arguments already streamed. Assistant turns containing only generated images or encrypted reasoning can be replayed without adding placeholder text.

All three Spark profiles support function-based structured output. When Ax selects its internal `__axOutput` tool, the profiles require that sole tool using the protocol's unnamed required choice. Explicit caller-named choices remain unsupported, including a caller naming `__axOutput` directly.

Use `muse-image-1.0` through the same `chat()` method. Text and reference images belong in normal chat content, and generated images arrive in `result.results[0].images`. Muse Image rejects ordinary function tools. Use `transcribe()` for Muse Voice batch audio and streaming `chat()` with PCM16 for realtime transcription; Ax adds no Meta-specific service methods.

The [generated-image case](../examples/04-providers.ts) consumes `AxChatImageOutput` with `stream: false` and retains its opaque provider image ID for stateless replay. Its valid PNG is an explicit transport fixture, not live image synthesis or localization evidence.

Muse Glimmer is self-hosted. Point Ax's `vllm`, `llama-cpp`, `ollama`, or `lm-studio` profile at the server you operate. Ax does not download, serve, or manage Glimmer weights.

## Batch audio

Use `ai.transcribe()` for speech-to-text and `ai.speak()` for a standalone audio artifact. Use forward-time `speech` for signature audio artifacts and `modelConfig.audio` for conversational chat audio. Check the [batch API defaults and selection rules](audio.md#direct-batch-apis) and [operation admission](audio.md#batch-audio-admission) for the selected profile; a `speak()` call can use a WebSocket without being a chat turn.

## Common Options

- `stream` (boolean): enable SSE; true by default
- `thinkingTokenBudget`: `'minimal'` | `'low'` | `'medium'` | `'high'` | `'highest'` | `'none'`
- `showThoughts`: include thoughts in output
- `functionCallMode`: `'auto'` | `'native'` | `'prompt'`
- `debug`, `logger`, `tracer`, `rateLimiter`, `timeout`
- Per-call `timeout`, `fetch`, and `corsProxy` override service options for `chat()` and `embed()`.
- `timeout` (milliseconds) bounds the wait for response headers per attempt. A request that exceeds it fails with `AxAIServiceTimeoutError`. It does not limit a stream after headers arrive.

### Caller cancellation during retry

Pass `abortSignal` to TypeScript `chat()` or `embed()` to cancel the call. If the retry policy permits a retry after a retryable HTTP status or network error, caller abort interrupts the backoff, including an accepted `Retry-After` on a 429. The call rejects with `AxAIServiceAbortedError` without another fetch.

The per-request `timeout` does not end backoff. Use a caller deadline such as `AbortSignal.timeout(...)` to include retry waits. The provider may continue work. Cancellation does not undo effects from an earlier attempt.

See [`04-providers/abort-during-retry-backoff`](../examples/04-providers.ts).

## Sampling Parameters

Each provider starts from its own defaults: `temperature: 0` for OpenAI Chat, Anthropic and Gemini, and `temperature: 0.7` with `topP: 1` for `openai-responses`. Model info lists the sampling parameters a model rejects (`notSupported`: `temperature`, `topP`, `topK`, `presencePenalty`, `frequencyPenalty`):

- A provider default for such a parameter is never sent.
- An explicit value is sent when the model accepts it for that request, and
  otherwise dropped with a one-time `console.warn` naming the setting and the
  model. Explicit values come from the AI's `config`, a model key's
  `modelConfig`, or the request's `modelConfig`.
- Models whose info sets `supported.temperatureOne` still take an explicit
  `temperature: 1`: every OpenAI model below, and the Anthropic models that
  deprecated sampling.
- GPT-5.1 to 5.4 take sampling while they don't reason, which is their
  default. GPT-5.5 and 5.6 take it only with reasoning effort `none`
  (`thinkingTokenBudget: 'none'`, or `reasoningEffort: 'none'` in the
  config). gpt-5, gpt-5-mini, gpt-5-nano and the o-series never take it; the
  o-series still get `maxTokens` and `n`.
- A profile without model info (`azure-openai`, `openai-compatible`, ...)
  uses OpenAI's info for an exact o-series model name.
- Anthropic: Opus 4.7 and later, Opus 5, Fable 5 and Sonnet 5 deprecated
  sampling, so they take only `temperature: 1` (no `topP` or `topK`). The
  other Claude models take every value with thinking off; while thinking,
  only `temperature: 1`, `topP` of 0.95 or above, and no `topK`. They reject
  `temperature` and `topP` together (`notSupported.temperatureWithTopP`): an
  explicit `topP` goes alone in place of the default temperature, and an
  explicit `temperature` wins over it with a warning. The default
  `temperature: 0` is sent only without thinking, as before. Claude on Vertex
  keeps that older rule for explicit values too, and warns about a drop.
- Gemini: the server-managed Flash models ignore `temperature`, `topP` and
  `topK`; the Gemini API rejects `presencePenalty` and `frequencyPenalty`.
  Gemini 3 returns one candidate, so `n` above 1 is dropped (AxGen then gets
  one sample), and Ax raises a temperature below 1 to 1, as Google recommends,
  with a one-time warning for an explicit value. Vertex keeps its request
  shape; `presencePenalty` is never sent to Gemini and is warned about.

```typescript
import { ai, AxAIOpenAIModel } from '@ax-llm/ax';

const llm = ai({ name: 'openai', apiKey, config: { model: AxAIOpenAIModel.GPT6Luna } });
// GPT-6 Luna takes temperature with reasoning off, so this one is sent.
await gen.forward(llm, values, {
  thinkingTokenBudget: 'none',
  modelConfig: { temperature: 0.2 },
});
```

A profile without a base URL of its own (`openai-compatible`, `databricks`, `amazon-bedrock`, `vertex-ai`, ...) needs `apiURL`: `ai(...)` throws `<Name> requires apiURL` without it.

## Global Runtime Defaults

Use `axGlobals` when the app wants one live default for AI requests, generator runs, flows, or metrics:

```typescript
import { ai, axGlobals, axCreateDefaultColorLogger } from '@ax-llm/ax';
import { metrics, trace } from '@opentelemetry/api';

axGlobals.rateLimiter = async (next, info) => next();
axGlobals.tracer = trace.getTracer('my-app');
axGlobals.meter = metrics.getMeter('my-app');
axGlobals.debug = true;
axGlobals.logger = axCreateDefaultColorLogger();
axGlobals.customLabels = { service: 'api' };
axGlobals.onUsage = (event) => usageQueue.enqueue(event);

const llm = ai({ name: 'openai', apiKey: process.env.OPENAI_APIKEY! });
```

Rules:

- `axGlobals.rateLimiter`, `tracer`, `meter`, `logger`, `debug`, `abortSignal`, and `customLabels` are live runtime defaults; each operation snapshots them at its start, even if the AI instance already exists.
- Precedence is: per-call options, then explicit AI/service options, then current `axGlobals`, then built-in defaults.
- The limiter receives `next` plus operation, provider, model, streaming state, and previous service usage. It wraps chat and embedding provider execution, including streaming and retries; its errors propagate. It may delay, reject, skip, or invoke `next` multiple times.
- Tracer, meter, and usage-observer failures are fail-open. Limiter failures are fail-closed.
- Runtime-hook telemetry contains metadata and usage only, never prompts, outputs, tool arguments, or tool results.
- External meter instruments are independent of balancer-local `getMetrics()` snapshots. Adapt `AxMeter` to OpenTelemetry at the application boundary; generated packages do not require an OpenTelemetry dependency.
- `customLabels` merge from globals to service to call options; later sources override earlier keys.
- `abortSignal` values are merged, so either a global shutdown signal or a local request signal can cancel the request.
- `axGlobals.onUsage` receives one immutable normalized event for each completed chat or embedding call that reports token usage. A fully consumed stream emits once.
- Usage observers are best-effort and fail-open. Ax does not await them; synchronously enqueue events and persist or aggregate them out of band.

For admission policy before model or program execution, use the [global execution guard](agent-observability.md#global-execution-guard), not the usage observer.

Clear process-wide hooks during shutdown or test teardown:

```typescript
axGlobals.rateLimiter = undefined;
axGlobals.beforeExecution = undefined;
axGlobals.tracer = undefined;
axGlobals.meter = undefined;
```

Use `usageContext` for multi-tenant and request attribution:

```typescript
const llm = ai({
  name: 'openai',
  apiKey: process.env.OPENAI_APIKEY!,
  options: {
    usageContext: {
      tenantId: 'tenant-42',
      feature: 'support-chat',
      attributes: { environment: 'production' },
    },
  },
});

await llm.chat(request, {
  usageContext: {
    userId: user.id,
    requestId: requestId,
    runId: runId,
  },
});
```

Per-call context overrides service defaults, while `attributes` are shallow-merged. Events include normalized tokens, provider/model, available session and remote IDs, and a streaming flag. They do not estimate currency cost; calculate that downstream against a versioned pricing table.

## DeepSeek Notes

```typescript
import { ai, AxAIDeepSeekModel } from '@ax-llm/ax';

const deepseek = ai({
  name: 'deepseek',
  apiKey: process.env.DEEPSEEK_APIKEY!,
  config: { model: AxAIDeepSeekModel.DeepSeekFlash },
});
```

Both `deepseek` (native Chat, `/chat/completions`) and `deepseek-responses` (`/responses`) default to `deepseek-flash` (DeepSeek V4.1-Flash). For repeatable routing, select the intended deployment and model explicitly. `AxAIDeepSeekModel.DeepSeekV4Pro` (`deepseek-v4-pro`) remains a separate, text-input model. `DeepSeekV4Flash` (`deepseek-v4-flash`) is deprecated; the SDK cites DeepSeek's retirement and server-alias policy, not a verified live route. Deprecated `DeepSeekChat` (`deepseek-chat`), `DeepSeekCoder` (`deepseek-coder`), and `DeepSeekReasoner` (`deepseek-reasoner`) remain enum members for source compatibility; neither enum membership nor catalog aliases prove live availability or grant the current Flash model rules.

The current Flash catalog declares text/image input and text output, with a 1,048,576-token context window and 393,216 maximum output tokens. Both native profiles advertise image input for the exact Flash model in `getFeatures(model).media.images.supported`. Chat serializes base64 image content as an `image_url` data URL; the injected fixture verifies that request shape, not live image acceptance or understanding. The catalog limits are not request defaults: set `maxTokens` for the job, which Chat sends as `max_tokens` and Responses sends as `max_output_tokens`.

For native Chat's V4 rules (`deepseek-flash`, `deepseek-v4-flash`, `deepseek-v4-flash-vision-exp`, and `deepseek-v4-pro`), logical `max` is the fallback only when neither `thinkingTokenBudget` nor `config.reasoningEffort` specifies an effort. It sends `thinking: { type: "enabled" }` and `reasoning_effort: "max"`. `thinkingTokenBudget: 'none'`, or `config.reasoningEffort: 'none'` on its own, sends disabled thinking and omits effort. Logical budgets `minimal`/`low` map to `low`, `medium` and `high` are preserved, and `highest`/`xhigh`/`max` map to `max`. Enabled thinking removes incompatible sampling parameters. `deepseek-reasoner` has a separate rule, not this V4 budget mapping. DeepSeek Responses has a separate Flash image capability rule; its reasoning dialect filters the `reasoning` object to `effort` and does not inherit the Chat thinking/default-max rules.

For raw `service.chat()` calls on those V4 IDs, the native Chat rules omit `functionCall: 'auto'` while retaining tool definitions. Caller `required` or named forced choices fail before transport, including a caller naming `__axOutput`; `functionCall: 'none'` removes tools and choice.

Those native Chat rules advertise **function-only** structured output. When structured handling is selected, use the advertised function rung (auto or `structuredOutputMode: 'function'`) and leave `functionCall` unset so AxGen can select its output tool. Without user tools, AxGen may replace a caller-supplied choice with its generated `__axOutput` choice; the Chat profile strips that generated choice but retains the tool definition. The published tool-free `json_object` claim for a singleton, including actor `javascriptCode`, does not hold for those rules. Ordinary non-complex signatures do not themselves select any structured rung. See [generation capability rungs](gen.md#structured-outputs-and-provider-capability-rungs) and the [offline Flash capability case](../examples/04-providers.ts).

DeepSeek Chat returns thinking traces as `reasoning_content`. During a tool loop, Ax preserves that field on the assistant tool-call message and sends it back on the following request together with non-null `content` and the original tool calls. This compatibility mode is declared by the DeepSeek deployment profile; the official OpenAI Chat adapter does not emit or expose `reasoning_content`.

The same logical default is declared independently for verified DeepSeek V4 rules in Together, Fireworks, and OpenRouter, then mapped to each deployment's own dialect: Together uses `reasoning_effort` without native `thinking`, OpenRouter uses nested `reasoning`, and Fireworks uses its own effort mapping. Keep hosted model IDs unchanged; native model names or server aliases do not confer hosted capabilities or pricing. A custom `openai-compatible` endpoint never inherits reasoning rules from a DeepSeek-looking model ID. The [deployment-reasoning-dialects case](../examples/04-providers.ts) checks the released native default, actual pre-transport rejection, and native/Together/custom wire distinctions with injected HTTP, not live provider quality or generated-language parity.

Other verified deployment rules follow the same policy. Grok 4.6 maps logical `max` to `xhigh`, while Grok 4.5 and 4.3 map it to `high`. Groq GPT-OSS and Cerebras GPT-OSS map it to `high`; Groq Qwen 3.6 maps it to its documented reasoning-enabled `default`; Cerebras Gemma 4 and DeepInfra DeepSeek R1 map it to `high`. An explicit `none` is sent only for model/deployment combinations that document disabling reasoning. Grok 4.6/4.5 and GPT-OSS on Groq or Cerebras reject `none` before network I/O because those APIs do not support disabling reasoning for those models.

Hugging Face Router remains conservative: routing policies such as `:fastest` may choose a different inference provider without changing the base model ID, so Ax does not attach one provider's reasoning contract to that dynamic route.

## Baseten Model APIs

```typescript
const baseten = ai({
  name: 'baseten',
  apiKey: process.env.BASETEN_API_KEY!,
  config: { model: 'deepseek-ai/DeepSeek-V4.1-Flash-1017' },
  options: { promptCacheKey: opaqueConversationKey },
});
```

Pass the exact model ID. This bearer-authenticated profile supports streaming and non-streaming Chat Completions on Baseten Model APIs, not dedicated deployment endpoints or other operations. Ax sends `max_tokens: 40000` by default; `config.maxTokens` and then per-call `modelConfig.maxTokens` override it. Ax omits `store`. Use `axGetSupportedAIModels()` for bundled pricing and context sizes.

Without a configured or per-call effort, Ax omits `reasoning_effort`. A per-call `thinkingTokenBudget` overrides `config.reasoningEffort`. Ax maps to supported effort for each exact model; an unknown model rejects an explicit budget. Examples:

| Model | `none` | `minimal` | `low` | `medium` | `high` | `highest` |
|---|---|---|---|---|---|---|
| DeepSeek V4.1 Flash 1017 / 1214 | `none` | `low` | `low` | `medium` | `high` | `max` |
| `zai-org/GLM-5.2` | `none` | `none` | `high` | `high` | `high` | `max` |
| `zai-org/GLM-5.3` / `moonshotai/Kimi-K3` | `none` | `low` | `low` | `high` | `high` | `max` |

GLM 5.2 also gets `chat_template_args.enable_thinking: true` for an enabled effort. Ax normalizes returned `reasoning_content` to `thought` and replays it only for the exact DeepSeek V4.1 Flash 1017 and 1214 IDs.

Baseten caches prefixes itself. When set, `promptCacheKey` goes in the `x-session-affinity` header, including streaming requests; a per-call key overrides the service key. Use a stable opaque value per conversation. Ax URL-encodes it, not hashes it; hash a sensitive identifier in the host before passing it. Ax does not send `sessionId` or use it as a fallback, and `contextCache` is rejected.

### Images in tool results

Ax sends a typed image in tool-result `content` as an `image_url` data URL in the corresponding Chat Completions `tool` message only for Baseten's exact `deepseek-ai/DeepSeek-V4.1-Flash-1017` and `deepseek-ai/DeepSeek-V4.1-Flash-1214` rules. The `-Fast` variant does not opt in. Without that rule, ordinary Chat Completions tool messages contain the image's `altText` or a placeholder, not the image. A result with no image stays a string. This is a tool-result rule, not a claim about other kinds of image input.

Baseten documents a 16 MB JSON body limit, including base64, and up to 256 images for these Flash IDs. Size requests against the full wire payload; these are [provider limits](https://docs.baseten.co/inference/model-apis/vision), not local Ax validation. See [returning media from a tool](gen.md#returning-media-from-a-tool) and [`04-providers/baseten-model-api`](../examples/04-providers.ts).

## Extended Thinking

```typescript
import { ai, AxAIAnthropicModel } from '@ax-llm/ax';

const claude = ai({
  name: 'anthropic',
  apiKey: process.env.ANTHROPIC_APIKEY!,
  config: { model: AxAIAnthropicModel.Claude55Opus },
});

const res = await claude.chat(
  { chatPrompt: [{ role: 'user', content: 'Solve step by step...' }] },
  { stream: false, thinkingTokenBudget: 'medium', showThoughts: true },
);
if (!('results' in res)) throw new Error('Expected a non-streaming chat response');
console.log(res.results[0]?.thought);
console.log(res.results[0]?.content);
```

### Gemini multimodal tool results

In a raw chat prompt, follow the assistant call with a function result using the same call ID. For Gen handlers, see [returning media from a tool](gen.md#returning-media-from-a-tool).

```typescript
import type { AxChatRequest } from '@ax-llm/ax';

function previewResult(callId: string, base64Png: string) {
  return {
    role: 'function',
    functionId: callId,
    result: 'Preview ready', // Used only if content is missing or empty.
    content: [
      { type: 'text', text: 'Render from the approved source.' },
      { type: 'image', mimeType: 'image/png', image: base64Png },
    ],
  } satisfies Extract<AxChatRequest['chatPrompt'][number], { role: 'function' }>;
}
```

For GenerateContent, non-empty typed `content` takes precedence over `.result`, even in hand-built messages that disagree. Ax joins the text of each part in order with newlines in `functionResponse.response.result`. This includes text, URL cached content or title/description/URL, and media descriptions (`altText`, `transcription`, `extractedText`) or placeholders. Ax sends no sibling text or URL parts. Missing or empty `content` falls back to `.result`.

Gemini 3 and newer receive images, audio, and files in `functionResponse.parts`. Each `inlineData.displayName`, such as `media-1`, matches a `{ $ref: 'media-1' }` in `functionResponse.response.media`. Earlier models receive the attachments as adjacent `inlineData` parts without references. Attachments retain their order in both forms.

With native MCP content, raw protocol JSON (including attachment base64) is not copied into `response.result`; `protocolResult.value.structuredContent` maps to `response.structuredContent`. When native MCP supplies non-empty typed content, that content determines the wire result instead of a custom `functionResultFormatter`.

Normal requests, explicit cache creation, and dynamic replay with a cache use the same mapping. This is not a Gemini Live contract. See [`04-providers/gemini-tool-media`](../examples/04-providers.ts).

### Gemini 4

Use `name: 'google-gemini'` with an `AxAIGoogleGeminiModel` value. The output caps below apply to one response segment, including when `maxTokens` is set alongside a thinking level. Ax rejects larger caps locally; it does not continue automatically.

| Enum / model ID | `highest` and native `xhigh` | Provider default if omitted | Developer API or streaming Vertex cap | Non-streaming Vertex cap |
|---|---|---|---:|---:|
| `Gemini4Hydrogen` / `gemini-4-hydrogen` | `xhigh` | `high` | 65,536 | 65,536 |
| `Gemini4Neon` / `gemini-4-neon` | `xhigh` | `high` | 65,536 | 65,536 |
| `Gemini4Carbon` / `gemini-4-carbon` | `high` | `medium` | 65,536 | 32,768 |
| `Gemini4Argon` / `gemini-4-argon` (deprecated) | `high` | `medium` | 65,536 | 32,768 |

Choose Carbon for new integrations rather than Argon. Ax preserves the legacy Argon ID on the wire. Google's [Argon notice](https://aistudio.google.com/docs/models/gemini-4-argon) describes server-side routing to Carbon for existing Developer API projects; that does not establish the same alias on Vertex.

Logical `none`, `minimal`, and `low` map to `low`; `none` also hides returned thoughts. `medium` and `high` map directly. The clamp applies to `config.thinking.thinkingLevel` and to levels selected through `thinkingLevelMapping` after preset resolution. Ax omits an unrequested level and rejects numeric thinking budgets. It also omits `temperature`, `topP`, `topK`, penalties, and multiple candidates. The 1,048,576-token context counts input and output. Explicit `contextCache` is unsupported; Google's implicit caching does not require Ax cache options.

GenerateContent supports native JSON Schema, tools, streaming, and multimodal input. The Neon, Carbon, and Argon catalog entries list text, image, audio, video, and PDF input and text output; audio input does not imply speech output. Use the [GenerateContent tool-media contract](#gemini-multimodal-tool-results) for attachments returned by tools and [audio](audio.md) for speech or Live turns. Native Gemini on Vertex uses the [project/location route](#vertex-ai-locations), not the OpenAI-compatible `vertex-ai` profile. Developer API catalog tier rates do not enable explicit Vertex service tiers.

See [`04-providers/gemini4-vertex-boundaries`](../examples/04-providers.ts) for wire checks on endpoints, auth, thinking and caps.

#### Gemini 4 Hydrogen

Select `AxAIGoogleGeminiModel.Gemini4Hydrogen` for the Hydrogen row of the [Gemini 4 request contract](#gemini-4). The [Hydrogen fixtures](../examples/04-providers.ts) show preset thinking overrides and native JSON Schema with tools and streaming.

### Anthropic document citations

Send a `document` chat part, or the same value without `type` as an AxGen `file` / `f.file()` input:

```typescript
import { ai, type AxDocumentInput } from '@ax-llm/ax';

const source: AxDocumentInput = {
  source: { type: 'text', data: 'Returns are accepted within 30 days.' },
  title: 'Returns policy',
  context: 'Use this policy as the supplied evidence.',
  citations: { enabled: true },
  cache: true,
};
const claude = ai({ name: 'anthropic', apiKey });
const response = await claude.chat({
  chatPrompt: [{ role: 'user', content: [
    { type: 'document', ...source },
    { type: 'text', text: 'State the return window and cite the policy.' },
  ] }],
}, { stream: false });
if (!('results' in response)) throw new Error('Expected a completed response');
console.log(response.results[0]?.textBlocks);
```

`AxDocumentSource` accepts all five forms:

| Source | Value |
|---|---|
| Plain text | `{ type: 'text', data: 'plain UTF-8 text' }` |
| Inline PDF | `{ type: 'base64', mediaType: 'application/pdf', data: base64Pdf }` |
| Hosted document | `{ type: 'url', url: 'https://example.com/source.pdf' }` |
| Uploaded document | `{ type: 'file', fileId: 'file_...' }` (first-party Files API only, not Vertex) |
| Custom citable blocks | `{ type: 'content', content: [{ type: 'text', text: 'one citable block' }] }` |

Text, file IDs, PDF data, and every custom text block must be nonempty; URLs must use HTTP(S). `title` / `context` must be strings, and `citations.enabled` a boolean. These are local shape checks, not PDF decoding, remote-file validation, or evidence-quality checks. Existing PDF `file` parts (`data` or `fileUri`) also accept `title`, `context`, `citations`, and `cache`; non-PDF file citations fail locally.

Enable citations on **every document across the whole request**, including earlier user messages and legacy PDF files, or on none. Native JSON Schema (`responseFormat.type: 'json_schema'`, mapped to `output_config.format`) is incompatible with enabled citations and fails before transport, including AxGen `.useStructured()`. Use a text signature with a citation instruction in its output description; Ax does not silently weaken an explicit JSON contract.

`results[i].textBlocks` preserves each output passage as `{ index, text, citations? }`. A streaming block update is a **complete snapshot**: replace by `(result.index, block.index)`, never append its `text`. Ordinary `result.content` remains a text delta. Later citation-only updates can add associations without adding display text; earlier snapshots remain unchanged.

Document citations have no `url`. Inspect `type`, `documentIndex`, `documentTitle`, optional `fileId`, and `snippet`, plus the matching range: `startCharIndex` / `endCharIndex`, `startPageNumber` / `endPageNumber`, or `startBlockIndex` / `endBlockIndex`. End positions are exclusive; pages start at 1 and content blocks at 0. These ranges locate **input evidence**, not output text. URL/web-search citations still use `url`.

After either generation mode, [per-round-trip chat-log blocks](gen.md#normalized-chat-logs-and-usage) retain passage associations and `resultIndex`. `getUsage()[i].citations` is a flat source list, not a passage map. Document indices are request-local, never global source IDs: keep the corresponding request's document order. Routers preserve native documents and cited PDFs and exclude incompatible providers even with media degradation enabled; do not strip citations to force fallback.

The [document examples](../examples/37-document-citations.ts) illustrate the contract with scripted HTTP/SSE, not inference. Generated Python, Java, C++, Go, and Rust also support document sources and validation. Their results/logs use `text_blocks`, logs add `result_index`, and flat usage uses `citations`; location fields retain camelCase. Log access is `get_chat_log()` in Python/C++/Rust, `getChatLog()` in Java, and `ChatLog` in Go.

### Budget Levels

| Level | Anthropic (tokens) | Gemini 2.5 (tokens) | Gemini 3 level |
|---|---|---|---|
| `'none'` | disabled; lowest effort where thinking is always on | 0 on Flash/Lite; minimum on Pro | lowest supported, thoughts hidden |
| `'minimal'` | 1,024 | 200 | `minimal`, or `low` when `minimal` is unsupported |
| `'low'` | 5,000 | 800 | `low` |
| `'medium'` | 10,000 | 5,000 | `medium`, or the nearest image/legacy level |
| `'high'` | 20,000 | 10,000 | `high` |
| `'highest'` | 32,000 | 24,500 | `high` |

Gemini 3 uses `thinkingLevel`; Gemini 2.5 and older models use numeric `thinkingBudget`. Ax selects the wire field after resolving a named model preset to its real model. Gemini 3.8 Flash, Gemini 3.7 Flash, and Gemini 3.1 Pro clamp `minimal` to `low`; image and legacy Gemini 3 models clamp to their documented two-level sets. Numeric Gemini 3 budgets fail locally. `none` always hides returned thoughts, even when the model must still perform its minimum amount of thinking. Gemini 3.8 Live accepts no thinking settings, so Ax sends none. Gemini 3.8 Live Extended Thinking requires a level: Ax sends `medium` when none is requested and clamps `minimal` to `low`.

The native `google-gemini` deployment profile and its aliases use these Gemini rules, including when configured for Vertex with `projectId` and `region`. The separate OpenAI-compatible `vertex-ai` profile keeps its own request rules and does not inherit native Gemini fields from a Gemini-looking model ID.

For GPT-5.6 and GPT-6 (Astra, Sol, Luna, GPT-6.1 Sol), these map to `none`, `low`, `low`, `medium`, `high`, and a top rung that depends on the API surface: `xhigh` on Chat Completions, which rejects `max`, and `max` on the Responses API, which is the only place it is served. These models default an omitted effort to `medium`, so `none` is sent explicitly; GPT-6 Astra and GPT-6.1 Sol refuse `none` and Ax throws. Earlier OpenAI models retain their existing mapping.

### Anthropic Model-Specific Behavior

- Opus 5.5, Fable 5.2, Fable 5.1, Fable 5, Opus 5, Opus 4.8, 4.7, and 4.6 plus Sonnet 5, Sonnet 5.5, and Haiku 5.5:
  adaptive thinking, no manual `budget_tokens`, and no `temperature` / `topP` /
  `topK`. When thoughts are requested, Ax asks Anthropic for summarized
  display; when they are hidden, Ax explicitly requests `display: 'omitted'`.
- Opus 5.5 and Fable 5/5.1/5.2 always think, so `thinkingTokenBudget:
  'none'` sends the lowest effort with thoughts hidden instead of disabling it.
- Opus 5 and Sonnet 5 think by default, so `'none'` sends
  `thinking: { type: 'disabled' }`. Opus 5 only allows that at effort `'high'`
  or below, so Ax rejects `'none'` combined with `'xhigh'` or `'max'`.
- Sonnet 5.5 uses `thinking: { type: 'between_tools' }` for `'none'`,
  allowed at effort `'high'` or below. Its signed between-tool updates are
  retained in `thoughtBlocks` for replay even when display thoughts are hidden.
  Streaming and non-streaming responses preserve both thinking and redacted
  blocks; `showThoughts: false` suppresses the display `thought` field.
  The generated Python, Go, Java, C++, and Rust clients share these rules,
  including effort validation, native structured output, and signed replay.
- Opus 5.5, Sonnet 5.5, and Fable 5.1/5.2 refuse forced tool choice: Ax throws for
  `functionCall: 'required'` or a named function, and structured output uses
  the native `output_config.format` path.
- Haiku 5.5 (`AxAIAnthropicModel.Claude55Haiku`, also on Vertex):
  adaptive thinking defaults to medium effort. `'none'` sends
  `thinking: { type: 'disabled' }`; combining it with `'xhigh'` or `'max'`
  fails locally. Other thinking levels use adaptive thinking with effort.
  Forced tool choice is supported, as are native JSON Schema and function-based
  structured outputs. Empty signed thinking blocks remain available for replay;
  keep history append-only, including later system messages on both APIs.
  The context window is 1M tokens and the output limit is 128K. Per million
  tokens, input/output pricing is $0.10/$0.50 through 100K input tokens and
  $0.50/$2.50 above 100K, counting cached input toward the threshold. Cache
  reads and 5-minute writes use the corresponding tier. These semantics are
  shared with the generated Python, Go, Java, C++, and Rust packages.
- Opus 4.8, Opus 5, Opus 5.5, Sonnet 5.5, Haiku 5.5, Fable 5, Fable 5.1, and Fable 5.2 keep a later system
  message in place on the first-party API; other models hoist it into the
  system prompt. Sonnet 5.5 and Haiku 5.5 preserve later system messages on Vertex,
  keeping the prefix before signed thinking unchanged.
- Opus 4.5: budget_tokens + effort levels (capped at `'high'`)
- Other thinking models: budget tokens only

For assistant replay, empty visible text (`content: ''`) adds no synthetic text block. Cache markers attach only to text or tool-use blocks, never to signed or redacted thinking.

Anthropic `modelConfig.effort` can be set directly on a request. Fast mode and task budgets are Anthropic-only opt-ins; `taskBudget.total` must be at least 20,000 tokens.

```typescript
const res = await claude.chat({
  chatPrompt: [{ role: 'user', content: 'Review this migration plan.' }],
  modelConfig: {
    effort: 'xhigh',
    speed: 'fast',
    taskBudget: { type: 'tokens', total: 64_000 },
  },
});
```

### Custom Thinking Levels

```typescript
const claude = ai({
  name: 'anthropic',
  apiKey: '...',
  config: {
    model: AxAIAnthropicModel.Claude48Opus,
    thinkingTokenBudgetLevels: {
      minimal: 2048,
      low: 8000,
      medium: 16000,
      high: 25000,
      highest: 40000,
    },
    effortLevelMapping: {
      minimal: 'low',
      low: 'medium',
      medium: 'high',
      high: 'high',
      highest: 'max',
    },
  },
});
```

The [custom thinking-level case](../examples/04-providers.ts) contrasts a legacy numeric budget with an adaptive model using the same custom effort map. Adaptive thinking does not consume the numeric budget ladder; hidden display thoughts do not disable thinking.

## Embeddings

```typescript
const { embeddings } = await llm.embed({
  texts: ['hello', 'world'],
  embedModel: 'text-embedding-005',
});
```

## Vertex AI Locations

When `projectId` and `region` are set for Google Gemini or Anthropic on Vertex AI, Ax selects the service hostname from the location automatically:

- `global` uses `aiplatform.googleapis.com`
- `us` and `eu` use the multi-region `.rep.googleapis.com` endpoints
- regional locations such as `us-central1` use
  `{region}-aiplatform.googleapis.com`

Pass the canonical lower-case Vertex location ID. Ax preserves the supplied value and does not normalize or validate it.

`gemini-embedding-2` is the exception: Vertex serves it only at `global` through `:embedContent`, so Ax sends its embeddings there whatever `region` is set. Each request embeds exactly one text (pass several and `embed()` throws, because Vertex would fuse them into one vector), and no task type is sent even when `embedType` is configured, since Vertex ignores one for this model. Put task instructions in the text itself, e.g. `task: search result | query: {content}`. Other embedding models keep the regional `:predict` endpoint.

For native Gemini on Vertex, set both `projectId` and `region`. These select the Vertex project/location path (`/projects/{projectId}/locations/{region}/publishers/google/...` for publisher models). The credential type does not change the path.

| `vertexAuth` on `google-gemini` | Credential source in TypeScript | Header |
|---|---|---|
| `'bearer'` (default) | Host obtains an OAuth access token and returns it from the `apiKey` callback; a static `apiKey` string is rejected. Or supply an authorization header through `credentialProvider`. | `Authorization: Bearer <access token>` |
| `'api-key'` | Pass a Google Cloud API key for the Vertex route as `apiKey` (string or async supplier). | `x-goog-api-key` |

```typescript
const vertexGemini = ai({
  name: 'google-gemini',
  projectId: 'my-project',
  region: 'global',
  vertexAuth: 'api-key',
  apiKey: process.env.GOOGLE_CLOUD_API_KEY!,
  config: { model: AxAIGoogleGeminiModel.Gemini4Neon },
});
```

Without the project and region, Ax uses the Gemini Developer API and its API-key header. The Vertex API-key option is not an Anthropic or Gemini Live setting. See [renewable credentials](#renewable-credentials) for host-supplied auth and [`04-providers/gemini4-vertex-boundaries`](../examples/04-providers.ts) for injected project-path/header checks.

Generated Python, Java, C++, Go, and Rust clients accept `projectId` / `project_id`, `region`, optional `endpointId` / `endpoint_id`, and `vertexAuth` / `vertex_auth` for Gemini. For API-key mode, pass the Cloud key as `apiKey` / `api_key`; for OAuth, supply an access token (or `GOOGLE_VERTEX_ACCESS_TOKEN`). ADC acquisition and refresh remain host-owned. An explicit `baseUrl` / `base_url` takes precedence in the generated clients.

## Context Caching

```typescript
const result = await gen.forward(llm, { code, language }, {
  mem,
  sessionId: 'code-review-session',
  contextCache: {
    ttlSeconds: 3600,
    cacheBreakpoint: 'after-examples',
  },
});
```

Breakpoint values: `'system'` | `'after-functions'` | `'after-examples'`

Provider behavior:

- Supported Google Gemini models: explicit caching with cache resource ID and
  auto TTL refresh; failed refreshes recreate or fall back uncached, and
  rejected Ax-managed caches retry once without the cache. [Gemini 4](#gemini-4)
  does not support explicit caching.
- [Baseten](#baseten-model-apis): provider-managed prefix caching and optional
  affinity header; no `contextCache` or `sessionId` fallback.
- Anthropic: implicit via `cache_control` markers
- Meta Responses and Chat Completions cache automatically and accept an optional
  `promptCacheKey`; Responses also accepts `promptCacheRetention: 'in_memory' |
  '24h'`. Meta Messages has no cache marker or cache-key field, so Ax strips
  generic `cache_control` annotations on that profile.
- OpenAI: explicit `prompt_cache_breakpoint` markers, **GPT-5.6+ only**; GPT-6
  also gets `ttl: '30m'` in `prompt_cache_options`. Earlier families cache
  automatically and predate the parameters, so nothing is sent to them. Only the `openai` provider opts in — Azure OpenAI shares the request
  builder and the same model enum, so a `gpt-5.6-*` deployment sends nothing,
  and `openai-responses` sends breakpoints for GPT-6 only (it does report
  `cacheCreationTokens`, which is provider-wide)

### Gemini system instructions and cache breakpoints

Gemini cache creation retains every system message in order, including those after the content breakpoint. Ax joins their contents with a space, as for ordinary requests. Only non-system messages through the last `cache: true` message belong to the cached content prefix; later non-system messages are sent dynamically. Recreate the cache when the system instructions change. See [`27-provider-replay/gemini-ordered-system-cache`](../examples/27-provider-replay.ts).

### OpenAI prompt cache keys

GPT-5.6+ needs a key that is stable per conversation to match reliably; it routes the request to the shard the cache lives on. Set `promptCacheKey`, or let it fall back to `sessionId`. Keep it under roughly 15 requests/minute per key.

Every OpenAI Responses request sends `prompt_cache_key`, with or without caching: the `promptCacheKey`, else the `sessionId`, the call's before the service's. Chat Completions sends it only with GPT-5.6+ caching.

```typescript
const result = await gen.forward(llm, values, {
  mem,
  promptCacheKey: `review:${pullRequestId}`,
  contextCache: {},
});
```

AxGen forwards these provider options after merging program defaults with the per-call options. Generated language packages preserve the same `promptCacheKey` / `sessionId` / `contextCache` forwarding contract.

**Markers must not move.** A breakpoint marker is part of its content block, so marking only "the newest stable message" each turn un-marks what the previous turn marked, changing the prefix and voiding the entry that turn wrote. Ax marks by absolute index from the front, which is stable for an append-only conversation. Anything that rewrites the front of the history — dynamically added functions changing the system prompt, or `mem.rewindToTag` — costs a cache miss.

**Keep caching on for the whole conversation.** The provider marks all or nothing, so a turn that omits `contextCache` sends the prompt unmarked and the next turn rewrites the cache from scratch.

### External Registry (serverless)

```typescript
const accountId = getRequiredAccountId();
const registry: AxContextCacheRegistry = {
  get: async (key) => {
    const value = await redis.get(`context-cache:${accountId}:${key}`);
    return value ? JSON.parse(value) : undefined;
  },
  set: async (key, entry) => {
    const ttl = Math.max(1, Math.ceil((entry.expiresAt - Date.now()) / 1000));
    await redis.set(
      `context-cache:${accountId}:${key}`,
      JSON.stringify(entry),
      { ex: ttl }
    );
  },
};
```

Ax registry keys are content-based and are not account-scoped. Require a stable tenant/account namespace when cross-account cache sharing is unsafe; do not silently fall back to a global namespace.

## AWS Bedrock

Use `amazon-bedrock` for `/chat/completions` or `amazon-bedrock-responses` for `/responses`. Both require an explicit regional Bedrock OpenAI base URL, bearer credentials, and the deployed model ID; neither uses the AWS SDK:

```typescript
const bedrock = ai({
  name: 'amazon-bedrock-responses', // Use 'amazon-bedrock' for Chat Completions.
  apiURL: 'https://bedrock-runtime.us-west-2.amazonaws.com/openai/v1',
  apiKey: process.env.AWS_BEARER_TOKEN_BEDROCK!,
  config: { model: 'global.xai.grok-4.7' },
});
```

Use the region and inference profile available to your AWS account. For Amazon Ergo 1.0 and hosted Grok 4.7, the verified IDs are `global.amazon.ergo-1.0` and `global.xai.grok-4.7` (also their `us.` variants). Neither uses the direct xAI endpoint. Both advertise native JSON Schema and function structured output; Ergo advertises Standard/Flex and always reasons without an advertised thinking budget. Hosted Grok additionally advertises Priority and maps `max` to `xhigh`; it also cannot disable reasoning. Chat sends flat `reasoning_effort`; Responses sends nested `reasoning.effort`. See [`04-providers/bedrock-transport-constraints`](../examples/04-providers.ts).

For Bedrock GPT deployments, the Chat profile supports native JSON Schema and maps `thinkingTokenBudget` for these IDs, including geographic prefixes such as `us.` and `global.`:

| Models / IDs | Reasoning and function tools on `amazon-bedrock` |
| --- | --- |
| GPT-6 Sol (`openai.gpt-6-sol`), Luna (`openai.gpt-6-luna`), GPT-5.6 Sol (`openai.gpt-5.6-sol`) | Function tools require explicit `thinkingTokenBudget: 'none'` or `config.reasoningEffort: 'none'`; an omitted or enabled effort is rejected locally when tools are present. |
| GPT-6 Astra (`openai.gpt-6-astra`), GPT-6.1 Sol (`openai.gpt-6.1-sol`), GPT-6.2 Sol/Astra (`openai.gpt-6.2-sol` / `openai.gpt-6.2-astra`), GPT-6.3 Astra (`openai.gpt-6.3-astra`) | Reasoning is required: disabling it is rejected locally. Function tools are rejected on this profile, without function emulation. |

For these models, the public `thinkingTokenBudget` levels map as follows: `minimal` → `low`; `low`, `medium`, and `high` retain their names; `highest` → `xhigh`; `none` disables reasoning only where permitted above. Requests omit `temperature`, `top_p`, and `stop`. Standard service tier is accepted; unsupported Flex/Priority requests fail locally before transport. GPT-OSS and unknown-model defaults are unchanged; do not extend these verified rules to every Bedrock ID.

For complex signatures, AxGen defaults to native schema output (`response_format: json_schema`), not a function tool. Schema-only output therefore does not require disabling reasoning. For reasoning **and function tools**, choose `amazon-bedrock-responses` with the same Bedrock base URL to use the Bedrock profile's Responses rules. These are deployment-profile rules, not native AWS `Converse` rules.

The `openai` and `openai-responses` factory types accept `openai.${string}` and geographically prefixed IDs such as `us.openai.gpt-6-sol` or `global.openai.gpt-6-astra` without a cast. The ID is not a capability check. For recognized Bedrock IDs, Ax applies built-in model info, the GPT-5.6/GPT-6 effort ladders, and the required reasoning rules of Astra and GPT-6.1 Sol. `openai` routes the GPT-6 family to `<apiURL>/responses`. Bedrock GPT Chat Completions omits cache breakpoints, and the Bedrock Astra ID does not expose native chat sessions. See [routed chat state](#openai-routed-chat-state) and the [tagged factory types](https://github.com/ax-llm/ax/blob/25.6.15/src/ax/ai/wrap.ts).

```typescript
const gpt = ai({
  name: 'openai',
  apiURL: 'https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1',
  apiKey: process.env.BEDROCK_API_KEY!,
  config: { model: 'us.openai.gpt-6-astra' },
});
```

Responses uses string `tool_choice` values (`'auto'`, `'none'`, `'required'`) or a named `{ type: 'function', name }`. This is the Responses request shape, not a guarantee that every deployment accepts each choice.

### Native AWS Converse

Install the optional [`@ax-llm/ax-ai-aws-bedrock@25.6.16`](https://www.npmjs.com/package/@ax-llm/ax-ai-aws-bedrock/v/25.6.16) package for native `Converse` and `ConverseStream`, not Mantle Chat Completions or OpenAI Responses:

```typescript
import { AxAIBedrock, AxAIBedrockModel } from '@ax-llm/ax-ai-aws-bedrock';

const bedrock = new AxAIBedrock({
  region: 'eu-west-1',
  fallbackRegions: ['eu-west-3'],
  config: { model: AxAIBedrockModel.ClaudeSonnet55EU },
});
```

The [Claude EU inference profiles](https://github.com/ax-llm/ax/blob/25.6.16/src/aws-bedrock/types.ts#L13-L16) are `AxAIBedrockModel.ClaudeSonnet55EU` (`eu.anthropic.claude-sonnet-5-5`) and `AxAIBedrockModel.ClaudeHaiku55EU` (`eu.anthropic.claude-haiku-5-5`). The example explicitly configures both the primary and fallback source regions. Ax defaults EU profiles to `eu-west-1` with no client-side fallback and rejects unsupported source regions. AWS chooses the inference destination.

The native client uses the [AWS SDK credential chain](https://github.com/ax-llm/ax/blob/21205f98be12ed598c68c00337fcf92cf984c93a/src/aws-bedrock/README.md#authentication). GPT requests use `gptRegion` (default `us-west-2`) and `gptFallbackRegions` (default `['us-east-1']`), not the `region` and `fallbackRegions` in the Claude example. Confirm model entitlement for the AWS account and configured regions. The AWS SDK is a dependency of the optional package, not of `@ax-llm/ax`.

Claude models advertise native functions, streaming, image/document input, prompt-cache breakpoints, and model-specific thinking modes. The native GPT-6 family advertises native tools, image input, streaming, and reasoning. GPT-6.2 Sol (`AxAIBedrockModel.Gpt62Sol`, `us.openai.gpt-6.2-sol`), GPT-6.2 Astra (`Gpt62Astra`, `us.openai.gpt-6.2-astra`), and GPT-6.3 Astra (`Gpt63Astra`, `us.openai.gpt-6.3-astra`) advertise the Standard tier and `['native', 'function']` structured-output modes. Query `bedrock.getFeatures(model)` for the exact model; these capabilities do not carry over to the `amazon-bedrock` Chat profile. See the [model IDs](https://github.com/ax-llm/ax/blob/21205f98be12ed598c68c00337fcf92cf984c93a/src/aws-bedrock/types.ts) and [capability catalog](https://github.com/ax-llm/ax/blob/21205f98be12ed598c68c00337fcf92cf984c93a/src/aws-bedrock/info.ts).

For strict JSON Schema with reasoning on GPT-6.3 Astra, choose `AxAIBedrockModel.Gpt63Astra` and call `chat()` with `responseFormat: { type: 'json_schema', schema }` and the option `stream: false`. Require every property in the object schema and set `additionalProperties: false`; no function tool is needed. Ax sets the Converse schema in `outputConfig.textFormat` and adds `text.format.strict: true` to `additionalModelRequestFields` without overwriting `reasoning.effort`. It does not send OpenAI `response_format`. The catalog lists ceilings of 1,050,000 context tokens and 130,000 output tokens. See the [tagged GPT-6.3 Astra example](https://github.com/ax-llm/ax/blob/21205f98be12ed598c68c00337fcf92cf984c93a/src/examples/typescript/generation/aws-bedrock-gpt-63-astra.ts).

Native Converse omits `toolConfig` for `functionCall: 'none'` or no functions. With functions, it maps default/`'auto'` to `{ auto: {} }`, `'required'` to `{ any: {} }`, and a named choice to `{ tool: { name } }`. Keep these wire rules separate from Responses and the `amazon-bedrock` Chat profile.

For a Converse function result, pass a serialized JSON object for a `json` block. The [Converse mapper](https://github.com/ax-llm/ax/blob/25.6.16/src/aws-bedrock/api.ts#L632-L700) sends arrays, scalars, `null`, and non-JSON strings as `text`.

In the separate AWS package, `AxAIBedrockModel.ClaudeHaiku55` is `us.anthropic.claude-haiku-5-5`. Haiku 5.5 uses adaptive thinking by default but permits `thinkingTokenBudget: 'none'`. It omits `temperature` and `topP` even with thinking disabled, and advertises both native and function structured-output modes (`['native', 'function']`). This applies to the native AWS client, not to generated packages or other profiles.

Use `contextCache.ttlSeconds` for a 5-minute or supported 1-hour cache point, and `thinkingTokenBudget` for legacy budget thinking or the corresponding adaptive-thinking effort on current Claude models:

```typescript
const response = await bedrock.chat(
  {
    chatPrompt: [
      { role: 'system', content: 'Use the supplied policy.', cache: true },
      { role: 'user', content: 'Summarize the policy.' },
    ],
  },
  {
    stream: true,
    contextCache: { ttlSeconds: 3600 },
    thinkingTokenBudget: 'medium',
  }
);
```

On the native Bedrock client, Claude Sonnet 5 and Opus 5.5 always use adaptive thinking and reject `thinkingTokenBudget: 'none'`; Claude Opus 5 permits disabling it. On GPT-6, `thinkingTokenBudget` sets reasoning effort (`minimal` → `low`, `highest` → `max`). GPT-6 Astra, GPT-6.1 Sol, both GPT-6.2 models, and GPT-6.3 Astra reject `'none'` before sending; GPT-6 Sol and Luna permit it. GPT-6 requests omit `temperature` and `topP`.

## Vercel AI SDK Integration

```typescript
import { generateText } from 'ai';
import { ai } from '@ax-llm/ax';
import { AxAIProvider } from '@ax-llm/ax-ai-sdk-provider';

const axAI = ai({
  name: 'openai',
  apiKey: process.env.OPENAI_APIKEY ?? '',
});
const model = new AxAIProvider(axAI);

const result = await generateText({
  model,
  prompt: 'Hello!',
});
```

Use `@ax-llm/ax-ai-sdk-provider@25.6.16` with Ax `25.6.16`. The [integration examples](../examples/34-vercel.ts) use Bun and `ai@7.1.1`. Both the adapter and `ai` publish `engines.node: ">=22"`; the Bun fixtures do not require a Node runtime. Keep their shared provider types coherent; the example package pins `@ai-sdk/provider@4.0.40` and `@ai-sdk/provider-utils@5.0.88` through overrides.

`AxAIProvider` does not forward `abortSignal`, `providerOptions`, `responseFormat`, or effective Vercel sampling settings to Ax chat. Vercel typed-output validation is client-side, not native schema enforcement. See the [25.6.15 adapter source](https://github.com/ax-llm/ax/blob/21205f98be12ed598c68c00337fcf92cf984c93a/src/aisdk/provider.ts). The fixtures use actual adapter and SDK code with scripted model I/O.

`AxAgentProvider.parameters` converts the agent's function input schema to Zod without invoking the agent or updating messages. The [converter](https://github.com/ax-llm/ax/blob/21205f98be12ed598c68c00337fcf92cf984c93a/src/aisdk/util.ts) handles strings, numbers, booleans, arrays and objects; it is not a general JSON Schema validator. See [`34-vercel/agent-parameters`](../examples/34-vercel.ts) for nested required and optional fields. Bound request size in the host before parsing untrusted input.

## MCP transport and event ingestion

```typescript
import { AxMCPClient } from '@ax-llm/ax';
import { axCreateMCPStdioTransport } from '@ax-llm/ax-tools';

const transport = axCreateMCPStdioTransport({
  command: 'bunx',
  args: ['@modelcontextprotocol/server-memory'],
});
const client = new AxMCPClient(transport);
```

For MCP integration detail see [MCP](mcp.md); for wake/resume and signed ingestion see [event runtime](event-runtime.md). For server notifications, call `client.startListening({ signal, onError })` or attach the client through `AxMCPEventSource`. The event adapter is preferred for autonomous work because protocol callbacks only enqueue; explicit routes decide whether to observe, invalidate, resume, or wake.

For signed UCP lifecycle requests, mount `AxUCPWebhookEventSource.ingest(request)` in application-owned HTTP hosting. Signature, profile, digest, freshness, and replay verification completes before the event runtime sees the request.

## External working examples

Fetch these for full working code:

- [Embeddings](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/embed.ts) — embedding generation
- [Anthropic Thinking](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/anthropic-thinking-function.ts) — extended thinking with functions
- [Anthropic Thinking Separation](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/anthropic-thinking-separation.ts) — thinking separation
- [Anthropic Web Search](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/anthropic-web-search.ts) — Anthropic web search
- [OpenAI Web Search](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/openai-web-search.ts) — OpenAI web search
- [OpenAI Responses](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/openai-responses.ts) — OpenAI responses API
- [o3 Reasoning](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/reasoning-o3-example.ts) — o3 reasoning
- [Gemini Context Cache](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/gemini-context-cache.ts) — Gemini context caching
- [Gemini Files](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/gemini-file-support.ts) — Gemini file handling
- [Grok Live Search](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/grok-live-search.ts) — Grok live search
- [OpenAI-Compatible](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/openai-compatible.ts) — custom OpenAI-compatible base URL
- [Meta Muse](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/meta-muse.ts) — Muse Spark and Muse Image through `chat()`
- [Meta Voice](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/meta-voice-transcribe.ts) — Muse Voice batch transcription
- [Vertex AI Auth](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/vertex-auth-example.ts) — Vertex AI authentication
- [MCP Stdio](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/mcp-client-memory.ts) — MCP stdio transport
- [MCP HTTP](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/mcp-client-pipedream.ts) — MCP HTTP transport
- [Telemetry](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/telemetry.ts) — OpenTelemetry tracing
- [Multi-Modal](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/multi-modal.ts) — image handling

## GPT-6 Astra and automatic sessions (TypeScript)

Select `ai({ name: 'openai', config: { model: AxAIOpenAIModel.GPT6Astra }, apiKey })`. Import `ai` and `AxAIOpenAIModel` from `@ax-llm/ax`. Ax automatically routes Astra through Responses. Use `thinkingTokenBudget: 'low'` and `serviceTier: 'standard'`. Astra requires reasoning; `minimal` maps to `low` and `none` throws. Unsupported sampling and log-probability options are removed. EU residency does not support priority processing.

GPT-6 Sol (`AxAIOpenAIModel.GPT6Sol`) and Luna (`AxAIOpenAIModel.GPT6Luna`) also route through Responses, since Chat Completions refuses their function tools while they reason. Unlike Astra they accept `thinkingTokenBudget: 'none'`, and chat sessions and `configuration_update` remain Astra-only. OpenAI reports a GPT-6 priority request's served tier as `fast`; Ax records it as `priority`.

GPT-6.1 Sol (`AxAIOpenAIModel.GPT61Sol`) routes through Responses, caches at breakpoints with `ttl: '30m'`, and drops sampling and log-probability options while reasoning. Like Astra it cannot disable reasoning, so `thinkingTokenBudget: 'none'` throws and Chat Completions refuses its function tools at every effort. Ax does not expose chat sessions or `configuration_update` for this model.

A served `fast` tier is recorded as `priority` for cost accounting. Check provider pricing for the served tier, context size, and cache reads/writes. On profiles without model metadata, fixed Bedrock OpenAI IDs use the corresponding OpenAI sampling restrictions; unknown IDs remain unchanged.

Keep calling `forward()` and `streamingForward()`. Declare independent tools with `fn('lookup').description('...').execution('background').handler(...).build()`. Ordinary tools default to blocking. JavaScript promises and MCP annotations do not opt a tool into background execution. Set `asyncMode: 'off'` to use the ordinary tool loop. Providers without session support retain that loop.

Use `const control = runControl()` and pass `{ control }` in forward options. Call `control.steer(text)`, `control.setThinkingTokenBudget('high')`, or `control.abort()`. `control.onEvent(listener)` observes queued/applied updates, run lifecycle, tool activity, and model output activity. A run emits `started`, then `completed` or `failed` (with its `error`). `control.abort()` emits `aborted` at once, and the run then ends as `failed` with the abort error. A consumer that stops a `streamingForward` early (for example with `break`) ends the run as `aborted` instead. Untargeted updates apply to the root and future descendants. `{ target: 'root/nodeName' }` restricts an update to a flow node and its descendants. Completed nodes are not rerun. Controller-attached runs bypass result caching; provider prompt caching remains enabled.

HTTP streaming needs no WebSocket dependency. With a configured host `options.webSocket`, steering can apply natively during generation; otherwise it applies at the next response boundary. Observe the applied event's `timing`. An update queued while a request is in flight applies when the next step starts. If that request gave the final answer, the run takes one more step to apply it, and the answer comes from that step; a steer stays in the conversation for the steps after it. Reasoning updates use continuation input items, retaining the original prefix. Steering that awaits tool input is continued even when its pending notification arrives after completion. Duplicate acknowledgements do not apply an update twice.

Ax owns tool execution and result submission. Only completed calls execute; pending results are incorporated before successful final output. Streaming clients reset accumulated output when `version` changes; provisional answers never count as successful completion. Sessions pin the selected provider and model and do not reconnect or replay calls after a failure. Cancellation requests tool cancellation; it does not undo external work. The native Responses wire client is internal. Custom providers may implement the optional normalized `openChatSession` contract; existing `.chat()` services work. Session adapters should expose their transport abort signal so pending host work does not prevent cancellation or disconnection from ending the run. Sessions preserve provider defaults and model-alias settings; explicit request settings win.

See the upstream [Astra generation examples](https://github.com/ax-llm/ax/tree/25.6.6/src/examples/typescript/generation) for session lifecycle, steering, reasoning updates, and background tools. Use the generated language's own session examples and capability checks rather than assuming TypeScript session parity.

### Files through provider routing

Provider routing preserves native file items when the selected provider and model support files, including filename, MIME type, cache flags, and extraction metadata. Supplying extracted text does not replace a file that the provider can consume natively. For unsupported providers, extracted text or a configured file-to-text callback supplies text; fallback policy can degrade, skip, or reject the file. The original conversation retains the file for later turns. Generated Python, Go, Java, C++, and Rust routers apply this policy in shared Core after selection.

## Google Gemini Decisions

Use `ai({ name: 'google-gemini-decisions', apiKey })` for required flat boolean/class/rubric score signatures, defaulting to `gemini-decision-1`, or `googleGeminiDecisions({ apiKey }).create({ input, questions })` for native named questions and multimodal blocks. This separate Developer API profile posts to `/v1beta/decisions` with `x-goog-api-key`; it is not ordinary Gemini GenerateContent or Vertex AI.

Evidence includes native probabilities and required confidence, including boolean confidence. Scalar booleans use provider `trueThreshold`; evidence uses its field threshold, both defaulting to `0.5`. Usage is input-only with zero output tokens. Safety blocks are HTTP errors, not per-question refusal unions. There is no token stream, Box, prose, tools, caching, thinking or Flex/Priority inference. Native Score supports 2–255 levels, but signature rubrics remain 2–10. Read [Gemini's exact input, key, threshold and evidence contracts](typesafe.md#google-gemini-decisions) before implementation; do not infer parity from the shared signature surface.

## OpenAI Decisions

Use `ai({ name: 'openai-decisions', apiKey })` for required boolean, class, and rubric score outputs through the dedicated `/v1/decisions` endpoint. The default model is `gpt-6-luna`. This is a separate provider profile from OpenAI Chat and Responses.

```typescript
import { ai, ax } from '@ax-llm/ax';
const model = ai({ name: 'openai-decisions', apiKey, trueThreshold: 0.9 });
const triage = ax('ticket:string -> urgent:boolean, team:class "support, billing"');
const values = await triage.forward(model, { ticket: 'I was charged twice.' });

const judge = ax(
  'query:string, document:string -> relevant:boolean(evidence, threshold 0.7), relevance:score "Irrelevant, Related, Partial answer, Direct answer"(evidence)'
);
const result = await judge.forward(model, {
  query: 'How do I request a refund?',
  document: 'Request a refund through your account billing page.',
});
console.log(result.relevant.probability, result.relevance.value);
```

The signature adapter maps booleans to predicates, classes to choices, and ordered `score` labels to native score levels. Boolean value descriptions become question instruction lines; class value descriptions become each choice's `description`. `trueThreshold` defaults to `0.5`, must be finite in `[0, 1]`, and converts probabilities with an inclusive comparison. It is local conversion policy. Raw native answers remain in `program.getChatLog().at(-1)?.providerMetadata?.openaiDecisions?.answers`. Evidence-bearing fields retain probabilities, provider-selected classes, continuous scores, and native confidence in normal program outputs. Boolean evidence uses its field threshold, defaulting to `0.5`; scalar fields retain `trueThreshold`. Ax attaches provenance, and a generative model uses the same signature with `source: 'elicited'`, values derived from probabilities, and no native confidence. These shared shapes do not imply comparable calibration across providers.

Usage uses existing `getUsage()` APIs. Evidence refusals raise terminal `AxDecisionRefusalError` by default; `(evidence, refusal return)` gives an answered/refused union without correction retries. Optional, numeric, array, nested, and freeform outputs, tools, and generation controls are rejected before transport. A completed result can be delivered through `streamingForward()`; the endpoint has no token stream.

For custom native question/request shapes and provider-specific input, use `openaiDecisions({ apiKey, model?, apiURL?, credentialProvider?, headers?, options? }).create(request, options?)`. Questions are an ordered array of `predicate`, `choice`, and `score` objects. Each has string `instructions` and an optional unique `name`. Choices use `choices: [{ value: string | boolean, description?: string }]`; boolean values and strings with the same spelling stay distinct. Choice requires 2–255 options. Scores require 2–10 levels and use `levels: [{ label, description? }, ...]`. The score is a fractional native level index starting at zero. Ax does not infer rubrics from numeric bounds.

The response preserves answer order, model, full usage, and per-question `{ type: 'refusal', name }` outcomes. Narrow refusals before accessing values. Predicates return `probability`; choices return `choice`, `confidence`, and `probabilities: [{ value, probability }]`; scores return `score`, `confidence`, and `probabilities: [{ value, label, probability }]`. Ax validates the response against the questions and preserves probabilities without normalization (an inclusive `0.01` sum tolerance accommodates rounding). Question dependencies require separate requests.

The standalone [OpenAI Decisions wire case](../examples/06-decisions.ts) uses the real adapter with synthetic HTTP answers. It preserves native selection, fractional score and ordered evidence; it does not measure inference quality or calibration.

**Native Ax client limitations:** `openaiDecisions().create()` accepts `input` as text or an array of user messages. Each message contains a string or an array of text and/or inline image parts: `{ role: 'user', content: [{ type: 'input_text', text }, { type: 'input_image', image_url: 'data:image/png;base64,...', detail: 'auto' }] }`. The [request validator](https://github.com/ax-llm/ax/blob/25.6.6/src/ax/ai/openai-decisions/validate.ts) accepts at most 128 images per request and rejects hosted image URLs, file IDs, audio, non-user roles, and tool items. The signature adapter preserves Ax's text prompt/history as role-labelled evidence in a user message and passes inline images through without giving the labels native role authority. The [OpenAI endpoint documentation](https://developers.openai.com/api/docs/guides/decisions) describes a broader API; do not assume the Ax Decisions client accepts all of its inputs or shares the ordinary `openai-responses` client's contract.

Both interfaces accept `apiURL` including `/v1` (default `https://api.openai.com/v1`) and renewable credentials. Native and adapter transport options support fetch, timeout, retry, and cancellation. Both instance and per-call cancellation apply to native requests. Credential-provider headers override static credentials and native custom headers regardless of header-name capitalization. Native requests can include `safety_identifier`; adapter instances accept `safetyIdentifier`. Unsupported requests are excluded from router/balancer selection and fallbacks.

In an Ax source checkout, run the upstream examples from its repository root. Supply approved credentials through the environment; these commands do not automatically load `.env` files:

```bash
bun --no-env-file src/examples/typescript/generation/decision-evidence.ts
bun --no-env-file src/examples/typescript/generation/openai-decisions.ts
bun --no-env-file src/examples/typescript/generation/openai-decisions-native.ts
bun --no-env-file src/examples/typescript/generation/openai-decisions-image.ts
```

They use `OPENAI_API_KEY` or `OPENAI_APIKEY`. Python, Java, C++, Go, and Rust also support the signature adapter and native ordered questions. Their native factories are `openai_decisions`, `Ax.openaiDecisions`, `axllm::openai_decisions`, `axllm.OpenAIDecisions`, and `openai_decisions`, respectively. Native requests and responses use the language JSON map/value representation and preserve refusals and all usage fields. Runnable examples are under each language generation directory as `openai-decisions` and `openai-decisions-native` (Java uses `OpenAIDecisionsExample` and `OpenAIDecisionsNativeExample`). See the [Decisions guide](https://developers.openai.com/api/docs/guides/decisions) for the current provider contract and availability.

## Streaming Usage And Incomplete Responses

OpenAI Responses reports a token-limit stop as `length` and a content-filter stop as `content_filter`. The terminal response status takes precedence even when no message was produced or an earlier message completed. Incomplete streams retain their token usage and the served service tier. Reusing a client keeps each stream's usage separate; consume the terminal event for final totals.

Anthropic `message_delta` counts are cumulative. Present input and cache counts replace earlier counts, including explicit zero; omitted or null fields retain previous values. Successive deltas retain the latest input, cache, and speed metadata while updating output tokens.
