# AxGen execution, streaming, and validation

Use for `ax()`, `AxGen`, `forward()`, `streamingForward()`, structured outputs, assertions, processors, hooks, and self-tuning. Source snapshot: Ax 25.6.2. Prefer short, modern, copyable code; add tutorial prose only when requested. Use [signature reference](signature.md) for field contracts, [AI reference](ai.md) for providers, [refine reference](refine.md) for reward-scored selection, [MCP reference](mcp.md) for MCP construction/transports/prompts/resources/tools/tasks/subscriptions/authentication/events, and [event runtime reference](event-runtime.md) for wake/resume routing.

## Construction and execution defaults

- Use `ax(...)`, not `new AxGen(...)`.
- Pass an `ai(...)` instance as `forward()`'s first argument, never raw API keys/configuration.
- Stream with `streamingForward()`, not `forward()` with a stream option.
- Use schemas for field shape/constraints, `addAssert()` for whole-output hard invariants, and `addStreamingAssert()` for partial-output hard invariants. Streaming assertions are not reward/refine mechanisms.
- Use `bestOfN()` / `refine()` for reward-scored complete outputs.
- Multi-step execution continues until all outputs are filled, a stop function fires, or `maxSteps` is reached; do not assume one LLM call.
- Hook mutations are queued, then consumed at defined boundaries: `beforeStep` changes apply before the current generation step's initial request, not every provider request or retry; `afterFunctionExecution` / `afterStep` changes apply before the next step's initial request.

```typescript
import { ai, ax, s } from '@ax-llm/ax';

const llm = ai({
  name: 'openai',
  apiKey: process.env.OPENAI_APIKEY!,
});

const gen = ax('userMessage:string -> assistantReply:string, reasoning:string');
const sig = s('question:string, context:string[] -> answer:string');
const gen2 = ax(sig);
const gen3 = ax('userMessage -> assistantReply', {
  description: 'A helpful assistant',
  maxRetries: 3,
  maxSteps: 10,
  modelConfig: { temperature: 0.7 },
});

const result = await gen.forward(llm, { userMessage: 'Hello world' });
console.log(result.assistantReply);
```

### Standard Schema signatures and tools

`ax()` accepts `f().build()` signatures. `f().input()` / `.output()` accept [Standard Schema v1](https://standardschema.dev) Zod validators per field or as a whole-object schema. Automatic external-schema conversion requires vendor `zod`; Valibot and ArkType do not work merely because they implement Standard Schema. Unsupported vendors fail during construction. Validators must be synchronous. Use native `f.*()` field types when conversion is unavailable:

```typescript
import { z } from 'zod';
import { ax, f } from '@ax-llm/ax';

const gen = ax(f()
  .input(z.object({
    productName: z.string(),
    buyerProfile: z.string(),
  }))
  .output(z.object({
    headline: z.string(),
    recommendation: z.enum(['buy', 'wait', 'skip']),
  }))
  .build());
```

Constraints (`.min()`, `.email()`, `.regex()`) and custom `.refine()`, `.transform()`, `.superRefine()` run in normal validation/retries at parse time on complete field values, including streaming field boundaries. Ax hints use companion options: `.input('ctx', z.string(), { cache: true })`, `.output('reasoning', z.string(), { internal: true })`.

The converter reads Zod 4 enums from `def.entries` and array element schemas from `def.element`; original whole-object validators still run after conversion, including cross-field refinements. Prefer the native `z.enum(...)` above when the schema must advertise its choices; a refined string validates membership but does not advertise an enum. The [Standard Schema examples](../examples/01-signatures.ts) cover enum, array, and original-validator contracts. Native Ax `.output('recommendation', f.class(['buy', 'wait', 'skip'] as const))` remains an alternative.

`fn().arg()` / `.returns()` accept per-argument or whole-object schemas and infer handler argument types:

Tool conversion and inference do not wrap the handler in the original Zod validator. Parse untrusted arguments with the retained schema before host effects; validate returned values explicitly when their constraints matter. See [`03-tools-streaming/standard-schema-fields`](../examples/03-tools-streaming.ts) for mixed fields and host-owned validation.

```typescript
import { z } from 'zod';
import { ax, fn } from '@ax-llm/ax';

const lookupProduct = fn('lookupProduct')
  .description('Look up a product by name')
  .arg(z.object({
    productName: z.string().min(1),
    includeSpecs: z.boolean().optional(),
  }))
  .returns(z.object({
    price: z.number(),
    inStock: z.boolean(),
    rating: z.number().min(1).max(5),
  }))
  .handler(async ({ productName, includeSpecs }) => ({
    price: 79.99, inStock: true, rating: 4.3,
  }))
  .build();

// Supply the input values required by gen's signature.
const result = await gen.forward(llm, {
  productName: 'Headphones', buyerProfile: 'Commuter',
}, { functions: [lookupProduct] });
```

## Forward calls, defaults, and option precedence

```typescript
const result = await gen.forward(llm, { userMessage: 'Hello world' });
const configuredResult = await gen.forward(llm, { userMessage: 'Hello world' }, {
  maxRetries: 5,
  model: 'gpt-5.4-mini',
  modelConfig: { temperature: 0.9, maxTokens: 1000 },
  debug: true,
});
```

### Live global defaults

```typescript
import { axGlobals } from '@ax-llm/ax';
import { trace } from '@opentelemetry/api';

const responseCache = new Map<string, any>();
axGlobals.rateLimiter = async (next, info) => next();
axGlobals.tracer = trace.getTracer('my-app');
axGlobals.debug = true;
axGlobals.cachingFunction = async (key, value?) => {
  if (value !== undefined) {
    responseCache.set(key, value);
    return;
  }
  return responseCache.get(key);
};
```

- Runtime-hook precedence: forward options → generator options → AI service options → globals snapshotted at run start.
- Forward-scoped `rateLimiter`, `tracer`, `meter` reach every retry/provider call without serialization or generator mutation; concurrent forwards remain isolated.
- Limiter failures propagate; tracer/meter failures are ignored. Telemetry contains metadata, not prompts, outputs, or tool payloads.
- Global `abortSignal` merges with local forward signals. `customLabels` merge globals → AI service → forward options.
- `cachingFunction` / `functionResultFormatter` fall back to current globals when local options are absent.
- The [global execution guard](agent-observability.md#global-execution-guard) is separate from those defaults. Ax awaits it before result-cache access or generation; for `streamingForward()` this happens when iteration starts.
- For agent-specific usage/callback telemetry, see [agent observability reference](agent-observability.md).

### Constructor defaults

Provider-facing forward options merge with constructor defaults before chat; per-call values win. This includes `promptCacheKey`, `sessionId`, `contextCache` in TypeScript and every generated language package.

Constructor forward options default every call, including:
- `model`, `modelConfig`, `sampleCount`, `showThoughts`, `thinkingTokenBudget`, `stepHooks`, `onFunctionCall`, `disableMemoryCleanup`, `selfTuning`, `asyncMode`, `resultPicker`, `strictMode`, `maxRetries`, `maxSteps`.
- Run options: `control`, `stream`, `sessionId`, `abortSignal`, `timeout`, `fetch`, `webSocket`, `traceContext`, `executionPath`, `eventContext`, `speech`.
- Service options passed to provider chat: `serviceTier`, `verbose`, `beta`, `corsProxy`, `includeRequestBodyInErrors`, `promptCacheRetention`, `excludeContentFromTrace`.

`modelConfig` and `customLabels` merge key by key: constructor `{ temperature: 0.2 }` plus call `{ maxTokens: 500 }` sends both. Constructor `control` applies to every forward and skips cache, as call-scoped control does. The `stream` option's default inheritance does not replace the requirement to use `streamingForward()` for streaming generation.

Set `usageContext` in `ax(signature, { usageContext })` for generator defaults and in `forward()` or `streamingForward()` for request attribution. Run fields override constructor fields, which override AI service defaults at guard and standard provider boundaries; `attributes` merges by key. AxGen's built-in tool dispatcher does not pass this context to handlers in 25.4.14. See [Global execution guard](agent-observability.md#global-execution-guard) for boundary details.

### Stage identity and reply contracts

- A standalone AxGen is one stage. Set `stage` in the constructor or on a forward; the call option overrides the constructor. When AxGen supplies an identity, it uses `{ agentId: 'root', stage, componentId: 'gen.<stage>', turn: 0 }` with optional `runId` from `usageContext`. Without a stage name, `onTurnRecord` enables the default identity (`stage: 'gen'`, `componentId: 'gen.gen'`). Setting `stage` alone labels calls without recording them.
- `gen.getReplyContract()` requires no run. It returns `{ outputFields: [{ name, title, isOptional }] }` in signature order. `name` is the field key, `title` is its display label, and `isOptional` is a boolean. This describes the signature fields, not the request's output transport.
- For a standalone run, `onTurnRecord` receives one record per model call, including correction attempts, in call order at the end of `forward()` or `streamingForward()`. Records distinguish accepted replies from rejected attempts and include any correction sent. An enclosing recorder owns nested calls. See [observability](agent-observability.md) for record fields and [training](train.md) for using the records.

## Streaming output and replacement versions

```typescript
const stream = gen.streamingForward(llm, { userMessage: 'Write a long story' });
for await (const chunk of stream) {
  if (chunk.delta.assistantReply) process.stdout.write(chunk.delta.assistantReply);
}
```

- Chunks are `{ version, index, delta }`. Merge per `index`: append strings/arrays; replace other values. Reset accumulated output when `version` changes.
- Versions never decrease. Validation/refusal retries and later steps replacing already-emitted output (such as processor feedback) start a new version; thought accumulated so far is re-emitted.
- In TypeScript, partial JSON repair preserves string text such as `, t`, `, n`, trailing punctuation, and commas before brackets inside strings. Structural repair applies outside strings so these fragments do not change into literals or repeat in merged deltas. [PR #862](https://github.com/ax-llm/ax/pull/862) aligns partial-JSON string and escaped-quote repair across generated Python, C++, Rust, Go, and Java ports; this is a scoped repair-parity claim, not blanket streaming parity.
- Streamed `code` drops fences regardless of chunk split. Incomplete possible fences and partial labels are held back so merged deltas equal non-streaming values.
- Text labels are case-sensitive and signature-derived: `javascriptCode` is titled `Javascript Code`, not `JavaScript Code`. Match that label (or the exact field name) and its colon before testing code-fence stripping; otherwise singleton fallback can preserve the unmatched label as content. See the [code-and-json-deltas example](../examples/03-tools-streaming.ts).
- Deltas never end in half a surrogate pair: a trailing high surrogate waits for its low half.
- Error/token-limit terminal results are rejected even if the final chunk is empty and earlier chunks already form valid output.
- Text accompanying streamed tool calls accumulates with preceding text in assistant history, and later text chunks parse that complete content. Tool-call chunks still do not trigger field extraction themselves. The [mixed-text regression](../examples/03-tools-streaming.ts) checks next-request history, exactly-once tool execution, and merged output with/without a later text-only chunk. [PR #887](https://github.com/ax-llm/ax/pull/887) fixes TypeScript; [#891](https://github.com/ax-llm/ax/pull/891) ports parser-state retention to generated Python, Java, C++, Go, and Rust. This is bounded source parity evidence, not execution of those packages here.

### Streamed Tool-Call Arguments

Ax 25.4.18 joins nonempty text fragments in order for each call ID. When concatenating, a missing or null `name` or `params` on the stored call counts as empty text. A later null delta does not erase accumulated text. Ax assembles each call before parsing and validating its complete arguments for dispatch; do not parse individual argument fragments as JSON.

Tool arguments are separate from assistant text. Mixed tool-call chunks still retain assistant text in history without triggering field extraction. See [PR #944](https://github.com/ax-llm/ax/pull/944) and the [offline streaming example](../examples/03-tools-streaming.ts) (`03-tools-streaming/stream-tool-argument-deltas`). For the separate request rule, see [Workers AI tool-call replay](ai.md#workers-ai-tool-call-replay).

## Stopping and cancellation

```typescript
import { AxAIServiceAbortedError } from '@ax-llm/ax';

const timer = setTimeout(() => gen.stop(), 3_000);
try {
  const result = await gen.forward(llm, { topic: 'Long document' }, {
    abortSignal: AbortSignal.timeout(10_000),
  });
} catch (err) {
  if (err instanceof AxAIServiceAbortedError) console.log('Aborted');
}
```

`gen.stop()` gracefully stops multi-step execution at the next boundary; `abortSignal` immediately cancels the underlying AI service call. Catch `AxAIServiceAbortedError` for either mechanism.

## Validation, selection, and hard guards

```typescript
import { ax, bestOfN, f } from '@ax-llm/ax';
import { z } from 'zod';

const gen = ax(f()
  .input('topic', z.string().min(1))
  .output('summary', z.string().min(50))
  .build());

const selected = bestOfN(gen, {
  n: 4,
  rewardFn: ({ prediction }) => prediction.summary.length,
});

gen.addAssert(
  (output) => output.summary.includes(topic) || 'Summary must mention the topic.'
);
gen.addStreamingAssert(
  'summary',
  (text) => !text.includes('forbidden'),
  'Output contains forbidden text'
);
```

- Schemas retry with parser/constraint feedback.
- `addAssert()` checks complete parsed output after validation/processors; failures retry with correction feedback. Assertions/processors run on answering steps, not tool-calling steps.
- `bestOfN()` scores complete candidates; returns highest reward or first threshold hit.
- `refine()` runs rounds and can inject reward-derived advice into instruction components between rounds; see [refine reference](refine.md).
- `addStreamingAssert()` targets string/code output, receives partial text so far, and fails the current attempt with `AxStreamingAssertionError`; AxGen retries with correction feedback.

### Token-limit failures

- In `forward()`, `finishReason: 'length'` on a malformed text or JSON reply reports a token cutoff instead of its extraction error. AxGen does not send parser correction for that reply. An empty `length` reply also fails. The same malformed content tagged `stop` follows normal validation and can receive a correction when retries remain.
- A parseable `length` reply is not a successful result. The non-streaming cutoff check still follows field processors and whole-output assertions on a parsed answer. Those callbacks can run first, and their failures can still take precedence.
- Streaming already rejects a `length` chunk before parsing that chunk or finalizing the reply. Earlier chunks may have emitted deltas or run streaming assertions and processors before the cutoff arrives. Do not treat those deltas as a completed answer.
- The cutoff surfaces as `AxGenerateError`. Its `cause` reports `Max tokens reached before completion` and includes the reply content seen so far. See [PR #978](https://github.com/ax-llm/ax/pull/978) and [`02-generation/length-before-validation`](../examples/02-generation.ts).

## Field processors

```typescript
gen.addFieldProcessor('summary', (value) =>
  String(value).length > 200 ? 'Keep the summary under 200 characters.' : null
);
gen.addStreamingFieldProcessor('content', (partialValue) =>
  String(partialValue).includes('TODO') ? 'Finish every section.' : null
);
```

`addFieldProcessor()` runs once after field completion; `addStreamingFieldProcessor()` runs on every target-field chunk. Results are feedback, not replacement field values. Except `undefined`, `null`, `''`, and strings `"null"` / `"undefined"`, feedback becomes a user message with one text part, causing another step whose answer replaces the prior answer. Streaming feedback waits until step end, follows the full answer, and precedes final-processor feedback.

## Function calling and stop functions

```typescript
const result = await gen.forward(llm, { question: '...' }, {
  functions: tools,
  functionCallMode: 'auto',
  stopFunction: 'finalAnswer',
});
```

- `functionCallMode`: `'auto'` (default), `'native'`, `'prompt'` (prompt emulation).
- **Pinned prompt-tool boundaries:** emit the exact wire keys requested by `<output_fields>`: the [prompt-tools example](../examples/03-tools-streaming.ts) uses `lookup_price_product_name: Notebook` for the emulated call and `priceUsd: 12` for the answer, not their display titles. In the [25.4.13 package source map](https://unpkg.com/@ax-llm/ax@25.4.13/index.js.map), `../dsp/response/nonStreaming.ts:83–109,125–138` shows that `forward()` records parsed emulated calls in memory but executes only the original native `result.functionCalls`. In `streamingForward()`, `../dsp/response/finalize.ts:161–211` shows the host handler executing before the emulated assistant call is recorded; the last-memory-role check in `../dsp/response/continueSteps.ts:10–41` therefore prevents a follow-up request in this case. The example asserts the parsed name and semantic arguments in both modes, then distinguishes absent non-streaming execution from streamed execution with a correlated result but no continuation. For a complete host-tool/answer loop, use a provider supporting native functions with `functionCallMode: 'native'`; the example also checks that control with the same handler and a grounded final price. These limits apply to prompt emulation, not all tool support.
- `functionCall`: `'auto'`, `'none'`, `'required'`, or `{ type: 'function', function: { name: 'search' } }` for a forced named call.
- Forced `'required'` / named calls apply only on the first step. Subsequent steps remove the force and tools to allow an answer. In the `function` structured-output rung, the forced step omits `__axOutput` so forcing reaches a user tool.
- `stopFunction` accepts string or string[]; matching calls halt multi-step without an answer. Output retains every step's thought, including the stop step, streamed or not.
- Otherwise continue until outputs are filled or `maxSteps` is reached.
- In TypeScript AxGen, an unknown function name receives a result for its own call ID with `isError: true` and the available registered names. Its plain error text bypasses `functionResultFormatter`. Valid sibling calls run normally and their completed results remain in history; every call ID in that batch is answered before the next model request, allowing correction on the next step without discarding successful results. This applies to `forward()` and `streamingForward()`.
- Unknown-name recovery does not swallow arbitrary validation/runtime failures or authorize replaying completed effects. Unexpected handler and result-formatter errors still fail the run; application code owns authorization, idempotency and replay policy.
- As historical generated-port evidence, [PR 883](https://github.com/ax-llm/ax/pull/883) reports TypeScript-derived fixture conformance in generated Python, Java, C++, Go, and Rust for unknown calls first, middle, last, or alone in both forward modes: call ID, plain error text, error flag, formatter bypass, and continued sibling execution. Generated clients already continued such batches; the change removed JSON wrapping of the unknown-call error. The PR does not establish blanket generated-port or agent/RLM parity.

### Returning media from a tool

Return a non-empty `AxFunctionResultContent` array from a plain (non-protocol) AxGen tool. Every entry must match a `text`, `image`, `audio`, `file`, or `url` part. AxGen keeps the array as `content` in function-result history under the original `functionId` and bypasses `functionResultFormatter`. Empty arrays, arrays with invalid or unrecognized entries, and other ordinary results go to the formatter; a failed part match does not throw a validation error.

```typescript
import { fn, type AxFunctionResultContent } from '@ax-llm/ax';

const productPhotoTool = (pngBase64: string) =>
  fn('getProductPhoto')
    .description('Return the product photo')
    .handler(() => [
      { type: 'text', text: 'Front view' },
      { type: 'image', mimeType: 'image/png', image: pngBase64, altText: 'Blue notebook' },
    ] satisfies AxFunctionResultContent)
    .build();
```

Text fallback joins parts with newlines. It uses each text part verbatim, `altText` for images, `transcription` for audio, and `extractedText` for files; undescribed media use short placeholders. URL parts use `cachedContent` or join the available title, description, and URL. The provider adapter controls which parts are sent natively; see [Gemini multimodal tool results](ai.md#gemini-multimodal-tool-results). Native OpenAI Responses session continuation sends a `function_call_output` with the original `call_id` and maps supported parts to typed `output` items, such as `input_text` and `input_image`, rather than flattening them to fallback text.

This is the plain AxGen tool contract, not an RLM tool or [native MCP attachment](#native-mcpucp-attachment) contract. See [`03-tools-streaming/tool-content-results`](../examples/03-tools-streaming.ts), [PR #925](https://github.com/ax-llm/ax/pull/925), and the tagged [dispatcher](https://github.com/ax-llm/ax/blob/25.4.17/src/ax/dsp/functions.ts), [fallback mapping](https://github.com/ax-llm/ax/blob/25.4.17/src/ax/ai/util.ts), and [Responses session adapter](https://github.com/ax-llm/ax/blob/25.4.17/src/ax/ai/openai/chat_session.ts).

## Response/context caching and sampling

```typescript
const gen = ax('question:string -> answer:string', {
  cachingFunction: async (key, value?) => {
    if (value !== undefined) {
      await cache.set(key, value);
      return;
    }
    return await cache.get(key);
  },
});
const result = await gen.forward(llm, { question: '...' }, {
  contextCache: { cacheBreakpoint: 'after-examples' },
});
```

`cachingFunction(key)` reads; `(key, value)` writes. Both `forward()` and `streamingForward()` store finished results, with or without result pickers. `contextCache` enables provider prompt caching for long context. Constructor/call merging follows the defaults section; run control bypasses cache.

```typescript
const result = await gen.forward(llm, { question: '...' }, {
  sampleCount: 3,
  resultPicker: async (samples) => {
    // Evaluate the samples and return the selected sample index.
    return bestIndex;
  },
});
```

`sampleCount` generates completions in parallel; `resultPicker` receives all samples and must return the chosen index.

## Extended thinking

```typescript
const result = await gen.forward(llm, { question: '...' }, {
  thinkingTokenBudget: 'medium',
  showThoughts: true,
});
console.log(result.thought);
```

`thinkingTokenBudget` accepts `'none'`, `'minimal'`, `'low'`, `'medium'`, `'high'`, `'highest'`. Numeric provider configuration is only for models exposing numeric budgets, such as Gemini 2.5; Gemini 3 uses model-aware levels. `showThoughts: true` includes reasoning in `result.thought`.

## Structured outputs and provider capability rungs

In TypeScript, providers advertising `requiresStructuredOutput` (for example Typesafe) automatically receive schemas even for scalar-only signatures. Ax renders JSON instructions/examples and parses objects without changing the signature. Typesafe/OpenAI Decisions support required boolean, class, and ordered rubric score outputs. Value descriptions become native criteria; conventional providers receive readable prompt/schema descriptions. See [Typesafe reference](typesafe.md) for native questions, thresholds, hybrid text generation; original resource: [ax-typesafe](https://github.com/ax-llm/ax/blob/main/src/ax/skills/ax-typesafe.md). Providers disabling native functions and `functionEmulation` reject tool-bearing programs before rendering prompts.

Schema rendering and shape validation do not expand a decision provider's supported outputs. The rich structured example below needs a compatible generative provider, not Jev. A schema-valid judgment still needs a host semantic acceptance/uncertainty gate; neither schema validity nor automatic rendering authorizes an effect.

```typescript
const sig = f()
  .input('articleText', f.string())
  .output('summary', f.string())
  .output('metadata', f.json().optional())
  .useStructured()
  .build();
```

- `.useStructured()` requests native schema-constrained JSON where supported, including OpenAI, Anthropic, Gemini.
- Prompt contracts retain exact wire keys, required/optional status, types, constraints, nested shapes, even when provider capability fallback occurs.
- `structuredOutputMode: 'auto'` follows the profile/model's ordered `structuredOutputModes`. Exact caller `modelInfo` overrides beat profile model rules/defaults.
- Ordinary non-complex signatures use text parsing unless the model requires structured output. An explicit `structuredOutputMode` chooses a rung only after structured handling is selected; it does not activate it.
- Once selected, without native schema support, one required non-array string/code output can use `json_object` when supported. It uses exact-shape prompts, client validation, and bounded correction retries without provider-visible tools. The [native DeepSeek Flash/V4/Reasoner rules](ai.md#deepseek-notes) instead advertise only the function rung, including for a structured singleton.
- Richer shapes use the first advertised rung. `json_object` never sends synthetic `__axOutput`; exact-shape prompts, strict parsing, correction retries remain.
- Declared tools/forced `functionCall` never change `auto` rung selection. Explicitly choose `'function'` to answer through `__axOutput` alongside tools.
- Ax advertises only `__axOutput`, accepts legacy inbound `__finalResult` for stored-trajectory replay, and rejects user-function collisions with either reserved name.
- `'native'` requires native schema enforcement; unsupported requirements error rather than silently weaken.
- `'function'` requires function arguments; unavailable function calling errors before requests.
- Meta profiles require the sole Ax output tool with an unnamed choice; this does not enable unsupported caller-named tool choices.
- `'json_object'` requires verified JSON object capability for rich or singleton outputs; unsupported profile/models error before transport.
- Direct `json_schema` / `json_object` chat requests validate their respective capabilities independently. `structuredOutputs` aliases native JSON Schema only.
- Chat-log provenance records `providerMetadata.ax.structured_output_rung`: `native`, `function`, `json_object`.
- Native schemas mark every object property required, set `additionalProperties: false`, and represent optional fields with nullable types.
- `AxChatLogEntry.outputContract` from `gen.getChatLog()` and `onTurnRecord`'s `outputContract` describe the request, not which reply the model produced. The value is `'function'` if the request forces or offers `__axOutput`, including alongside user tools. Otherwise it is `'json_schema'` or `'json_object'` from `responseFormat.type`, or `'text'` if neither applies. Ordinary user tools do not imply `'function'`. Use the per-call contract to match training and serving formats; see [training](train.md).
- Flexible `json` / unshaped `object` values become JSON-encoded native-schema strings, parsed back to JavaScript values.
- Values must match declared types. Numeric strings become numbers; `"true"` / `"false"` become booleans as in text contracts. Other mismatches (number for string, string for array, invalid class value) fail validation and retry with correction.
- Streaming rejects error/token-limit terminal results even when prior chunks form valid output and the last chunk has no content.

## Step hooks and pending mutation

```typescript
const result = await gen.forward(llm, values, {
  stepHooks: {
    beforeStep: (ctx) => {
      if (ctx.functionsExecuted.has('complexanalysis')) {
        ctx.setModel('smart');
        ctx.setThinkingBudget('high');
      }
    },
    afterStep: (ctx) => {
      console.log(`Usage: ${ctx.usage.totalTokens} tokens`);
    },
  },
});
```

Read-only `AxStepContext`:
- `stepIndex`: current step number; `maxSteps`: configured maximum; `isFirstStep`: first-step flag.
- `functionsExecuted`: `Set<string>` of called names; `lastFunctionCalls`: most recent call results.
- `usage`: token statistics; `state`: current step state.

Mutators:
- `setModel(model)`: select model; `setThinkingBudget(budget)`: thinking budget.
- `setTemperature(temp)`, `setMaxTokens(max)`: temperature/output-token limit.
- `setOptions(opts)`: arbitrary forward options.
- `addFunctions(fns)`: add functions; `removeFunctions(...names)`: remove by name (rest arguments, not an array).
- `stop()`: terminate after an executed step; observe the pinned early-stop/result-value limitation below.

Mutations are queued until the generator consumes them. `beforeStep` runs once per generation step, and its mutations apply before that step's initial provider request. Infrastructure and validation retries within the step can issue additional provider requests without rerunning `beforeStep`, so it is not a per-request budget-enforcement hook. The generator consumes `afterFunctionExecution` / `afterStep` mutations as each hook returns; changes to request options or tools affect subsequent requests, not the one that just completed. Use `afterFunctionExecution` to react to specific function results. `state` is an application-owned mutable `Map`, not a pending-options mutator.

**Pinned source/guide disagreement:** the bundled official guide says all hook mutations apply at the next step boundary. The [25.4.13 package source map](https://unpkg.com/@ax-llm/ax@25.4.13/index.js.map) instead shows `applyStepContextMutations()` at loop start and immediately after `beforeStep` (`../dsp/generate.ts:2422–2426,2475–2482`), and immediately after each post-step hook (`../dsp/generate.ts:2804–2839`). Use the variadic `removeFunctions(...names: string[])` form implemented in `../dsp/stepContext.ts:103–105`, not the guide's array-like pseudocode. The offline [hook-timing case](../examples/28-advanced-generation.ts) captures provider requests to distinguish the effects of `beforeStep` and `afterStep`; it does not establish generated-language parity.

**Pinned hook-stop limitation:** `AxStepContext.stop(resultValues)` stores stop values and exposes `_stopValues` (`../dsp/stepContext.ts:107–110,175–182` in the same source map), but the generator never consumes those values. A `beforeStep` stop breaks the outer loop and reaches the max-steps error without a provider call (`../dsp/generate.ts:2475–2486,3174–3189`). An `afterStep` stop can prevent subsequent work and retain already-emitted output, but cannot replace it with supplied stop values (`../dsp/generate.ts:2830–2855`). The [cancellation example](../examples/28-advanced-generation.ts) checks both hook limits separately from `gen.stop()` cancellation, pre-aborted run control, and successful non-aborted completion.

## Self-tuning

```typescript
const result = await gen.forward(llm, values, { selfTuning: true });
const granularResult = await gen.forward(llm, values, {
  selfTuning: {
    model: true,
    thinkingBudget: true,
    functions: [searchWeb, calculate],
  },
});
```

`true` injects `adjustGeneration` with model and thinking-budget controls; it does not optimize invisibly or prove improved quality. Model selection, including the default for `true`, requires an AI `models` list with **at least two chat entries** (`model`, not `embedModel`). The [25.4.13 package source map](https://unpkg.com/@ax-llm/ax@25.4.13/index.js.map) shows this check in `../dsp/generate.ts:2007–2034` and builds the tool's `model` enum from configured entry **keys** in `../dsp/selfTuning.ts:32–53`. Granular configuration tunes aspects independently; `selfTuning.functions` supplies a pool the tuner may add/remove per step. The [self-tuning example](../examples/28-advanced-generation.ts) uses two fixture chat entries and checks a model-key switch in both modes without contacting an external provider.

## Errors and strict labels

```typescript
import { AxGenerateError } from '@ax-llm/ax';
try {
  const result = await gen.forward(llm, { userMessage: 'Hello world' });
} catch (error) {
  if (error instanceof AxGenerateError) {
    console.log(error.details.model, error.details.signature);
  }
}
```

- `AxGenerateError.details` contains `model`, `signature`.
- Failed forwards use `Generate failed: <reason>` with wrapped error as `cause`. Exhausted validation/assertion/refusal retries use `Generate failed: Unable to fix validation error: <last error>`, ending with `LLM Output:` and last-attempt answers (samples joined with `---`).
- Token-limit truncation fails with `Generate failed: Max tokens reached before completion`, streamed or not.
- A refusal retry removes the refused assistant turn and resends from the same user or function-result message, including when refusal follows already-streamed partial content. This request-history cleanup does not undo text already presented to the caller; apply the streaming version-reset rules.
- Wrapping follows type, not message: `ValidationError` / `AxAssertionError` outside retries surface unchanged. `AxExecutionDeniedError` also surfaces unchanged; treat it as [local policy denial](agent-observability.md#global-execution-guard), not a correction retry or provider fallback.
- `stop()` / `abortSignal` cancellation throws `AxAIServiceAbortedError`.
- Constructor/call `strictMode: true` requires the answer to start with its first required field's label. Unlabeled answers retry with correction instead of being treated as single-field answers; call value wins.

## Normalized chat logs and usage

`gen.getChatLog()` returns every `ai.chat()` round-trip after `forward()` or `streamingForward()`: system prompt, all messages, model responses. Logs reset at each `.forward()` start; multi-step tool generators produce one entry per step.

```typescript
import type { AxChatResponseTextBlock } from '@ax-llm/ax';

await gen.forward(llm, { question: 'What is 2+2?' });
for (const entry of gen.getChatLog()) {
  console.log('model:', entry.model);
  for (const msg of entry.messages) {
    console.log(`[${msg.role}]`, msg.content);
  }
  console.log('tokens:', entry.modelUsage?.tokens);
}

type AxChatLogMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string }
  | { role: 'tool'; name: string; content: string };

type AxChatLogEntry = {
  name?: string;
  model: string;
  messages: AxChatLogMessage[];
  modelUsage?: AxProgramUsage;
  textBlocks?: (AxChatResponseTextBlock & { resultIndex: number })[];
};

// Return contract:
// gen.getChatLog(): readonly AxChatLogEntry[]
```

Assistant content uses inline `<think>...</think>` for reasoning and `<tool_call>\n{...}\n</tool_call>` for invocations. System messages include a `<tools>` JSON block when functions exist.

For [Anthropic document citations](ai.md#anthropic-document-citations), use a text signature and a native document value in a `file` field:

```typescript
const cited = ax('source:file -> answer:string "Answer from the supplied document and cite it"');
const result = await cited.forward(claude, {
  source: {
    source: { type: 'text', data: 'Returns are accepted within 30 days.' },
    title: 'Returns policy',
    citations: { enabled: true },
  },
});
const blocks = cited.getChatLog()[0]?.textBlocks;
// Each block retains its original passage, citations, index, and resultIndex.
```

All five native source forms work here, as do legacy PDF file values with citation metadata. Enabled citations require every document in the full request history to opt in and reject native structured JSON locally; do not add `.useStructured()`. Both `forward()` and `streamingForward()` retain complete per-block snapshots in each round trip's `getChatLog()[i].textBlocks`. These original passages include provider labels and need not equal parsed field values. `resultIndex` distinguishes response candidates; block `index` distinguishes passages within a candidate. Do not mix either with `citation.documentIndex`, which selects an input document in that request.

`getUsage()[i].citations` retains flat source locations but cannot recover which output passage they support. Usage aggregates across steps and calls; identical document citations from distinct round trips remain separate because source indices are request-local. Retain the matching per-request log/document order rather than treating an aggregated index as a stable document ID. See the [offline source/association cases](../examples/37-document-citations.ts). Generated Python/Java/C++/Go/Rust logs use `text_blocks` with `result_index` and flat `usage.citations`; their source-level support does not establish local execution.

`getUsage()` returns `AxProgramUsage[]` aggregated by `(ai, model)` across steps. Provider cache reports split uncached `promptTokens` from `cacheReadTokens` / `cacheCreationTokens`. `resetUsage()` clears usage:

```typescript
const usage = gen.getUsage();
console.log(usage[0]?.tokens?.promptTokens);
gen.resetUsage();
```

`AxAgent` / `AxFlow` also return flat `AxChatLogEntry[]`; composite programs set `entry.name` for node/stage filtering. See [agent reference](agent.md) and [flow reference](flow.md).

## Native MCP/UCP attachment

Use [MCP reference](mcp.md) for client construction, transports, authentication, catalogs/tasks, subscriptions, event routing, recording/replay. AxGen accepts live clients in constructor/forward options:

```typescript
const gen = ax('question:string -> answer:string', { mcp: [docs, search] });
const result = await gen.forward(llm, { question }, {
  mcpContext: [
    { client: 'docs', resource: { uri: 'docs://guide' } },
  ],
});
```

Models receive native tool definitions. Structured, image, audio, resource-link, embedded-resource, metadata, task, error results remain preserved until provider adapters map supported content. MCP progress/task streaming events remain separate from Ax output. Never use `toFunction()` for native integration.

With endpoint-only configuration, `client.inspectCatalog()` discovers server tool/prompt names, concrete resource URIs, and URI templates. Event sources require explicit none/all/URI/selector resource subscription policies; they never implicitly create wake routes.

Under event targets, required task-backed tools automatically register owning `namespace:taskId` continuations. `AxMCPEventSource` plus `axMCPEventRoutes` observe progress and resume targets on `input_required` or terminal states.

## Event targets and input mapping

Wrap with `eventTarget('id').program(gen).ai(ai).input(...).build()` for explicit wake/resume routes. Use segment-safe `eventPath` selectors; projection/explicit fields are validated against the generator signature before invocation. `.wakeInput()` and `.resumeInput()` separate action contracts. Streaming targets persist each chunk before optional chunk sinks and final results before final sinks.

Use reusable `eventInput().project(...).field(...)` for callback-free mapping. Callback `mapInput` results are cloned, stripped to declared generator inputs, and signature-validated before the first model call; mapper exceptions cause non-retryable `event_input_invalid` deliveries. See [event runtime reference](event-runtime.md).

## Automatic sessions in TypeScript

Declare independent host tools with `.execution('background')`. AxGen uses supported async sessions automatically, submits results, and validates final answers after pending work. `asyncMode: 'off'` selects the ordinary loop. Attach `runControl()` via `{ control }` for steering, reasoning updates, cancellation.

Session streaming is provisional until completion. Each response streams ordinary chunks; later responses after tool results or corrections start a new version. Reset accumulation on version changes; final outputs still pass field validation/assertions. Streaming assertions run before provisional text emits; correction prompts preserve partial answers as in plain streams. Assertions may correct before tools begin; once host work starts, mid-stream assertions fail the run without replaying that work.

Automatic tool/controller-attached runs resolve and pin a router/balancer provider before execution. Mixed balancers use sessions only if the selected provider supports them. Chat-only providers (`.chat()`) use the ordinary loop.

Generated-language status: C++ session tools using raw JSON schemas validate required properties/argument types before handlers start. Invalid arguments enter correction; exhausted step limits fail. This is not support for every JSON Schema constraint. Generated-session parity remains open; source checkout resource: `docs/COMPILER.md`.

## Decision model outputs

Boolean/class `.withEvidence()` and `f.score(levels).withEvidence()` retain probabilities/native confidence through `forward()`. String forms: `boolean(evidence)`, `score "Low, Medium, High"(evidence)`. These are normal outputs: processors, assertions, result selection, traces, caches receive decoded evidence. See [decision evidence](typesafe.md#evidence-provenance-and-reranking) for shapes, provenance, refusal policy, reranking.

Decoded evidence is not an acceptance policy: host code must distinguish negative/inapplicable, unresolved and failed judgments, then check authority before effects. Result-cache reuse does not establish freshness, isolation or Jev server prompt-cache support; scope and invalidate reuse for changed evidence, questions/rubrics, model and applicable policy. Assertions enforce declared invariants, not semantic correctness or calibration; a valid middle-band judgment should not be forced into confidence by correction retries. Rewards and selection preferences likewise confer no correctness or authority. See [General decision patterns](typesafe.md#general-decision-patterns) and [Ax composition and optimization](typesafe.md#ax-composition-and-optimization) for cache and refinement boundaries.

For reward-scored retries and advice, retain the provider restrictions in the [refine reference](refine.md); do not infer native Jev multi-completion support from generic selection helpers.

## Novel F1 evaluation

`AxEvalUtil.novelF1ScoreOptimized(history, prediction, groundTruth, returnRecall)` normalizes text, excludes stopwords and history tokens, and measures multiset word overlap between the remaining prediction and ground truth. Each repeated word contributes the minimum of its prediction and ground-truth occurrence counts; repeating a prediction word cannot add matches beyond the ground-truth count.

The default returns F1; passing `true` as `returnRecall` returns recall. Two empty filtered inputs score `1`; exactly one empty filtered input scores `0`. These are filtered-input semantics, including inputs emptied by stopword or history exclusion.

Generated Python, C++, and Rust expose `novel_f1_score`; Go exposes `NovelF1Score`; Java exposes `Ax.novelF1Score`. They share the same Core metric, including Unicode normalization, stopword/history exclusion, multiset overlap, F1/recall selection, and finite empty-input scores. [PR #862](https://github.com/ax-llm/ax/pull/862) preserves TypeScript punctuation and literal-backslash behavior in this cross-port metric work; do not infer a new TypeScript normalization contract.

The official optimization examples score a rationale returned by a real provider. That is a source observation, not evidence of local provider execution. Novel F1 measures lexical novelty overlap, not factual correctness or confidence calibration. It does not replace holistic judging or explicit action invariants; see [metric versus judge](agent-optimize.md#metric-versus-judge) for agent optimization.

For ordinary overlap, use the unchanged TypeScript `AxEvalUtil.f1Score(prediction, groundTruth)`. It measures normalized token multiset overlap without the novelty metric's stopword or history exclusion. [PR #911](https://github.com/ax-llm/ax/pull/911) adds the generated-source adapters `f1_score` (Python, C++, Rust), `F1Score` (Go), and `Ax.f1Score` (Java). These are source contracts for those targets, not new TypeScript aliases.

## Working examples

- [Streaming](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/streaming.ts): field-by-field streaming.
- [Best Of N](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/best-of-n.ts): reward-scored selection.
- [Refine](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/refine.ts): retry rounds with generated feedback.
- [Streaming Assert](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/streaming-asserts.ts): fail-fast partial-output correction.
- [Structured Output](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/structured_output.ts): fluent validation.
- [Debug Logging](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/debug-logging.ts): debug mode/hooks.
- [Stop Function](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/stop-function.ts): stop functions.
- [Fibonacci](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/fibonacci.ts): streaming/thinking.
- [Extraction](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/extract.ts): information extraction.
- [Multi-Sampling](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/sample-count.ts): sample count.
