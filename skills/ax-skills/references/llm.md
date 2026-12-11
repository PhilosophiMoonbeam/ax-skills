# Ax Library Quick Reference

Ax (`@ax-llm/ax`) is a TypeScript library for type-safe LLM signatures, streaming, and multiple providers. Use this overview for `ax()`, `ai()`, `f()`, `s()`, `agent()`, `flow()`, `AxGen`, `AxAgent`, and `AxFlow`; use the focused companion references for detailed contracts. Source API snapshot: Ax 25.6.4.

Companion guidance: [AI providers](ai.md) covers providers, routing, and adaptive balancing; [Typesafe/Jev](typesafe.md) covers focused semantic judgments, host-owned policy, criteria and native scoring; [signatures](signature.md) covers signatures and types; [generators](gen.md) covers generator behavior. For agents, select [core agents/tools](agent.md), [runtime/RLM/delegation](agent-rlm.md), [callbacks/logs/usage](agent-observability.md), [recall/dynamic skills](agent-memory-skills.md), or [tuning/evaluation](agent-optimize.md). See [flows](flow.md) for workflows and [GEPA](gepa.md) for top-level `optimize(...)`, BootstrapFewShot-to-GEPA migration, and Pareto optimization.

## Imports and Factories

Prefer `ax()`, `ai()`, `agent()`, and `flow()` over class constructors. The [Standard Schema v1 converter](gen.md#standard-schema-signatures-and-tools) supports Zod only, with synchronous validators; Zod is optional when using native signature fields. Valibot/ArkType compatibility claims in older quickstarts do not describe this converter.

```typescript
import { ax, ai, f, s, fn, agent, flow, AxMemory, AxMCPClient } from '@ax-llm/ax';
import { z } from 'zod';

const llm = ai({ name: 'openai', apiKey: process.env.OPENAI_APIKEY });
const gen = ax('question:string -> answer:string');

const fluentGen = ax(
  f()
    .input('question', f.string('User question'))
    .output('answer', f.string('AI response'))
    .build()
);

const zodGen = ax(
  f()
    .input(z.object({ question: z.string().describe('User question') }))
    .output(z.object({ answer: z.string().describe('AI response') }))
    .build()
);

const sig = s('question:string, context:string[] -> answer:string');
const myAgent = agent('userMessage:string -> assistantReply:string', {
  agentIdentity: { name: 'helper', description: 'A helpful assistant' },
});

const wf = flow<{ userQuestion: string }, { answer: string }>()
  .node('step1', 'userQuestion:string -> answer:string')
  .execute('step1', (state) => ({ userQuestion: state.userQuestion }))
  .returns((state) => ({ answer: state.step1Result.answer }));

// Native fluent function tool.
const tool = fn('search')
  .description('Search the web')
  .arg('query', f.string('Search query'))
  .returns(f.string('Search results'))
  .handler(({ query }) => searchWeb(query))
  .build();

// Standard Schema tool; retain its validator for the host boundary.
const taxInput = z.object({
  amount: z.number().positive().describe('Pre-tax amount in USD'),
  region: z.string().regex(/^(US|EU|UK)$/).describe('Tax region: US, EU or UK'),
});
const zodTool = fn('calculateTax')
  .description('Calculate tax for an amount')
  .arg(taxInput)
  .returns(z.object({
    tax: z.number(), total: z.number(), status: z.enum(['estimated', 'final']),
  }))
  .handler(async (args) => {
    const { amount } = taxInput.parse(args);
    return { tax: amount * 0.1, total: amount * 1.1, status: 'estimated' };
  })
  .build();
```

The tax region is an input, so it uses a string validator: `z.enum(...)` maps to output-only Ax `class`. On generator outputs, Zod enums advertise and validate labels and preserve literal unions, including enum arrays and optional arrays. Tool schemas describe and infer fields; they do not invoke original validators around the handler. `taxInput.parse(args)` enforces this host boundary; validate returned values explicitly when needed. See [Standard Schema: Zod](signature.md#standard-schema-zod) and [`03-tools-streaming/standard-schema-fields`](../examples/03-tools-streaming.ts).

## Running and Forward Types

```typescript
const result = await gen.forward(llm, { question: 'What is 2+2?' });

for await (const chunk of gen.streamingForward(llm, { question: 'Tell a story' })) {
  if (chunk.delta.answer) process.stdout.write(chunk.delta.answer);
}
```

Programs use `forward(ai, values, options?)` and `streamingForward(ai, values, options?)`. For AI service type `T`, use forward-option types, not constructor options:

| Program | Forward options | Streaming options |
| --- | --- | --- |
| `AxGen` | `AxProgramForwardOptionsWithModels<T>` | `AxProgramStreamingForwardOptionsWithModels<T>` |
| `AxAgent` | `AxAgentForwardOptions<T>` | `AxAgentStreamingForwardOptions<T>` |
| `AxFlow` | `AxFlowForwardOptions<T>` | `AxProgramStreamingForwardOptionsWithModels<T>` |

`forward()` returns `Promise<OUT>`; `streamingForward()` returns `AxGenStreamingOut<OUT>` with `{ version, index, delta }` chunks. Agent inputs can include a per-run `memories` array. `AxAgentOptions<IN>` constructs an agent; it is not a forward-call option type.

- `AxGen` exposes `setExamples(...)`, `addAssert(...)`, `addStreamingAssert(...)`, `addFieldProcessor(...)`, `addStreamingFieldProcessor(...)`, and `stop()`. See [generator callback contracts](gen.md).
- `AxAgent.getFunction()` exposes a child-agent tool and requires `agentIdentity` at construction. See [agents](agent.md).
- `AxFlow` defines nodes with `.node(...)`, runs them with `.execute(...)`, and selects outputs with `.returns(...)`. See [flows](flow.md).

## Selected Contracts

Load only the owning section for the task, then select its module through the [examples index](../examples/INDEX.md):

| Need | Owning section and example |
| --- | --- |
| Preserve text accompanying streamed tool calls in later model history | [Generator streaming](gen.md#streaming-output-and-replacement-versions); `03-tools-streaming/mixed-tool-text-history`. |
| Configure Hydrogen thinking levels, schema/tools and bounded output | [Gemini 4 Hydrogen](ai.md#gemini-4-hydrogen); the two Hydrogen cases in `04-providers`. |
| Supply citable documents, reject incompatible native JSON, retain request-local source/passage associations | [Anthropic document citations](ai.md#anthropic-document-citations), then [normalized logs/usage](gen.md#normalized-chat-logs-and-usage) only for generation accounting; `37-document-citations`. Native citation provenance records attribution, not answer truth. |
| Distinguish repeated object references from real ancestor cycles | [Shared-reference serialization](agent-rlm.md#shared-references-are-not-cycles); `32-executor-context/shared-reference-serialization`. |
| Read command output or logs from a Docker session | [Docker session output](#docker-session-output); `41-docker-session/framed-output`. |

## Migrating from 25.6.2 to 25.6.4

Install `@ax-llm/ax@25.6.4`; if used, pin `@ax-llm/ax-tools@25.6.4` and `@ax-llm/ax-ai-sdk-provider@25.6.4` to match. The provider package requires Node.js >=22. All three npm packages report `gitHead` `865258f21fd1fda1eb51e2e1f26b4b7b943d9d15`, the [25.6.4 tag commit](https://github.com/ax-llm/ax/tree/25.6.4). The separate Python package is [PyPI `axllm==25.6.4`](https://pypi.org/project/axllm/25.6.4/).

- **Docker output ([#991](https://github.com/ax-llm/ax/pull/991)).** Core TypeScript returns decoded output from `executeCommand(...)` and `getContainerLogs()` instead of exposing valid Docker frame headers. See [Docker session output](#docker-session-output).
- **Rust and C++ website quick starts ([#992](https://github.com/ax-llm/ax/pull/992)).** Set `OPENAI_API_KEY` and omit an explicit key: use `ai("openai", json!({}))?` in [Rust](https://github.com/ax-llm/ax/blob/25.6.4/website/content-src/languages/rust.json) and `axllm::ai("openai")` in [C++](https://github.com/ax-llm/ax/blob/25.6.4/website/content-src/languages/cpp.json). Rust also accepts `OPENAI_APIKEY`. The old Rust `std::env::var("OPENAI_API_KEY")?` failed to compile because `AxError` does not implement `From<VarError>`. The old C++ snippet produced `openai requires api_key or credential_provider` when the key was unset, not a null-pointer crash: `Value(const char*)` maps null to an empty string.
- **OpenAI model selection ([#995](https://github.com/ax-llm/ax/pull/995)).** Review [OpenAI defaults and presets](ai.md#openai-defaults-and-presets) before relying on implicit models. TypeScript Chat, TypeScript Responses, Azure, and generated provider profiles do not all use the same defaults.
- **Training skill discovery ([#993](https://github.com/ax-llm/ax/pull/993)).** Python, Go, Java, Rust, and C++ packages add training skill routes. See [Generated language training skills](train.md#generated-language-training-skills) for what each package documents; a discovery route does not imply runtime parity.

## Migrating from 25.4.20 to 25.6.2

Historical migration: `@ax-llm/ax`, `@ax-llm/ax-tools`, and `@ax-llm/ax-ai-sdk-provider` at `25.6.2` reported `gitHead` `7f190f5a52fbed6657e7a0f16df4f75950a023f1`, the [25.6.2 tag commit](https://github.com/ax-llm/ax/tree/25.6.2). The provider package declared Node.js >=22. [PyPI `axllm==25.6.2`](https://pypi.org/project/axllm/25.6.2/) required Python >=3.10.

- **TypeScript transport fixes.** Streamable HTTP MCP starts cancelling unread bodies before safe retries on 429/502/503/504 without awaiting cancellation. It leaves the returned response and non-retried requests alone ([#971](https://github.com/ax-llm/ax/pull/971)). Aborting a `chat()` or `embed()` call during HTTP-status or network-error backoff rejects with `AxAIServiceAbortedError` without another request; the request timeout does not shorten backoff ([#987](https://github.com/ax-llm/ax/pull/987)). Python, Go, Java, Rust and C++ are unchanged: their MCP transports make one attempt per request, and their provider backoff already wakes on cancellation.
- **Parser and cutoff.** In TypeScript and all five generated ports, an unparseable non-streaming reply with finish reason `length` now reports the max-token cutoff instead of a parse correction. Existing agent cutoff retry applies; streaming, `stop` parse failures and post-parse assertions and processors are unchanged ([#978](https://github.com/ax-llm/ax/pull/978)). The ports now accept unlabelled executor code as TypeScript did; this does not align their general single-output generator parsers ([#974](https://github.com/ax-llm/ax/pull/974)).
- **Stage identity, records and reply contracts.** TypeScript and all five ports expose agent stage identity, per-call turn records and distiller/executor reply contracts; Java custom streaming AI services now receive call options. Summarizers are staged and recorded; `llmQuery` helpers are not. AxGen labels its own calls, AxFlow labels calls by node, and agents retain their own stages instead of flow node labels ([#974](https://github.com/ax-llm/ax/pull/974), [#975](https://github.com/ax-llm/ax/pull/975)). The opt-in executor-only `promptLayout: 'append'` preserves prior prompt prefixes for text replies, grows the prompt without log compaction and disables executor checkpoint summaries. Native function calls or turns without a used reply restart the prefix; `fresh` remains the default ([#980](https://github.com/ax-llm/ax/pull/980)).
- **Step servers.** The [tagged `ax-step/1` protocol](https://github.com/ax-llm/ax/blob/25.6.2/docs/AGENT_TRAINING_STEP_PROTOCOL.md) describes revision 2, including optional examples, finish reasons and result metadata. Servers run agents only, not remote AxGen or AxFlow. The host owns the agent runtime; the protocol does not provide one. Python `axllm.train.remote.StepServer` reaps idle episodes itself; Go `train.StepServer` is an `http.Handler` and its host calls `Reap` or `ReapUntil`. Java `dev.axllm.ax.AxStepServer` is a JDK `HttpHandler` with a built-in JDK server. Rust and C++ `axllm::train::StepServer` expose `handle()` for host HTTP integration; Rust's built-in server uses standard threads, and C++'s built-in server is POSIX-only and serializes agent execution ([#974](https://github.com/ax-llm/ax/pull/974), [#979](https://github.com/ax-llm/ax/pull/979)). The tagged harness uses an injected literal runtime for Python, goja for Go and QuickJS profiles for Java, Rust and C++; these are harness choices, not protocol requirements.
- **Training data.** Chat logs and turn records share the output contract classification (`json_schema`, `json_object`, `function`, `text`) in TypeScript and all five ports. An offered or forced `__axOutput` counts as `function`. Python `axllm.train` adds `code_reply` and the 95% Wilson interval helper `pass_rate_interval` ([#983](https://github.com/ax-llm/ax/pull/983)). Import `example_rows` and `example_of` from `axllm.train.verl_data` to write datasets without installing verl; the verl loop still requires verl ([#985](https://github.com/ax-llm/ax/pull/985)).
- **Source-index bookkeeping.** [#982](https://github.com/ax-llm/ax/pull/982) refreshes the committed index for `AxAgentSummarizerTurns` and `axAgentSummarizerTurns`. It adds no published exports relative to the preceding release: the release build already regenerated the index.

See [training](train.md) and the [tagged training guide](https://github.com/ax-llm/ax/blob/25.6.2/docs/AGENT_TRAINING.md) for the full workflow. These are upstream source contracts. Local offline examples exercise TypeScript; they do not qualify generated ports, live providers or training engines.

## Generated 25414 contracts

These are historical, bounded Ax 25.4.14 source and upstream conformance claims, not five-language runtime qualification by this collection. See [Generated 25.4.17 contracts](#generated-25417-contracts) for superseding runtime boundary rules and [central observability](agent-observability.md#centralized-usage-observer) for attribution.

- The generated process-wide execution guard follows the attributed policy in [#922](https://github.com/ax-llm/ax/pull/922). Install a callback through the binding below; clear it using the same setter:

  | Binding | Setter | Clear |
  | --- | --- | --- |
  | Python | `set_before_execution` | `set_before_execution(None)` |
  | C++ | `axllm::set_before_execution` | `axllm::set_before_execution({})` |
  | Rust | `set_before_execution` | `set_before_execution(None)` |
  | Go | `axllm.SetBeforeExecution` | `axllm.SetBeforeExecution(nil)` |
  | Java | `AxGlobals.setBeforeExecution` | `AxGlobals.setBeforeExecution(null)` |

- The [tagged AxIR backlog](https://raw.githubusercontent.com/ax-llm/ax/25.4.14/docs/AXIR_BACKLOG.md) records embedded-JavaScript coverage for discovery before dispatch, observation pauses, ordered data batches with failed members, and replay that retains initialized bindings without representing unexecuted statements as effects. Separate forward and streaming clarification fixtures cover restoring shared distiller bindings. Detached rejections are reported to their owning turn; the runtime fixtures also cover handled rejections, stale resolvers, and timeout recovery.
- The Python [`runtime-quickjs` extra](https://raw.githubusercontent.com/ax-llm/ax/25.4.14/packages/python/pyproject.toml) runs QuickJS through Wasmtime; Java's [optional QuickJS profile](https://raw.githubusercontent.com/ax-llm/ax/25.4.14/packages/java/examples/runtime_profiles/README.md) runs it through Chicory. The rejection-tracker evidence is for these tagged profiles, not arbitrary embedded engines.
- [#916](https://github.com/ax-llm/ax/pull/916) fixes an internal TypeScript LRU: stored falsy values refresh recency and falsy keys remain eligible for eviction. `LRUCache` is not exported from `@ax-llm/ax`; there is no new API or setting. The [shared generated scanner](https://raw.githubusercontent.com/ax-llm/ax/25.4.14/ir/axcore/stream.axir) recomputes partial prefixes and has no LRU or eviction path.

## Generated 25.4.17 contracts

These are source-backed changes in the Python, Go, Java, C++ and Rust ports. The examples in this collection exercise TypeScript, not generated bindings or live providers.

| Contract | Scope |
| --- | --- |
| [Plain tool content (#925)](https://github.com/ax-llm/ax/pull/925) | Plain tools can return multimodal content parts. Ax keeps the original call ID and maps the parts to provider-native media or text alternatives. OpenAI Responses session continuation retains the multimodal tool result. See [tool return contracts](gen.md#returning-media-from-a-tool). |
| [Observation opt-in (#927)](https://github.com/ax-llm/ax/pull/927) | A custom runtime that does not declare observation boundaries runs host calls directly; it gets no `agentCallables` pause protocol, `batch`, result-policy labels or boundary-specific actor instructions. See [generated runtime scope](agent-rlm.md#generated-runtime-scope). |
| [Observation limits (#931)](https://github.com/ax-llm/ax/pull/931) | Non-opt-in runtimes receive no `observationChars` limit and keep their own output limits. Built-in boundary runtimes preserve an explicit truncation notice instead of bare ellipses. This limits feedback, not the saved value. |
| [Gemini tool text (#932)](https://github.com/ax-llm/ax/pull/932) | When content parts are present, Gemini sends their text once in the function response and preserves media placement for the model generation. MCP `structuredContent` is retained; raw MCP JSON is not a second copy of the output. See [Gemini multimodal tool results](ai.md#gemini-multimodal-tool-results). |
| [Stage instruction keys (#935)](https://github.com/ax-llm/ax/pull/935) | `ctx.root::instruction` affects only the distiller and `task.root::instruction` only the executor. An untagged `root::instruction` aliases the executor in the ports, with the tagged executor key taking precedence; TypeScript applies the untagged key to both actor stages. The ports do not expose TypeScript actor template or primitive components and reject unknown component IDs. Do not assume full GEPA artifact portability. See [stage-specific actor components](agent-optimize.md#stage-specific-actor-components). |
| [Responder cutoff retry (#935)](https://github.com/ax-llm/ax/pull/935) | A final answer cut off at the output limit gets up to three unchanged responder reasks, including in streaming. Retried streams use newer delta versions so consumers replace partial output. See [cutoff versus replay truncation](agent-rlm.md#actor-output-cutoff-versus-runtime-replay-truncation). |

## Generated 25.4.18 Contracts

These changes describe Python, Go, Rust, Java, and C++ in the [25.4.18 tag](https://github.com/ax-llm/ax/tree/25.4.18). The local offline examples exercise TypeScript only; they do not qualify generated runtimes, live providers, or distribution artifacts.

- [Workers AI assistant replay (#942)](https://github.com/ax-llm/ax/pull/942): Only the `cloudflare-workers-ai` profile sends `content: ""` on an assistant message with `tool_calls` when content is missing or null. Existing text is preserved. This does not add a second decode for double-encoded arguments.
- [Streamed tool calls (#944)](https://github.com/ax-llm/ax/pull/944): The shared stream fold treats missing or null stored tool-call text as empty when joining fragments. An initial delta with absent or null `params` can be followed by argument text.
- [Skill catalogs and responder memories (#943)](https://github.com/ax-llm/ax/pull/943): A `skillsCatalog` entry can be listed without `content`; built-in search cannot load a bodyless entry, so supply the body through `onSkillsSearch`. With memories enabled, `responderMemories: true` adds optional responder input for loaded forward-time and recalled memories. It is off by default, and `responderOptions.excludeFields: ['memories']` still removes the field. See [memory and skills](agent-memory-skills.md).
- [Agent option shapes (#945)](https://github.com/ax-llm/ax/pull/945): `contextFields` accepts names or objects. An object adds an optional cached slot to the distiller signature; a plain name does not. `{ field }` uses a 1,200-character inline threshold. `promptMaxChars` sets that threshold, above which the value remains runtime-only and the slot is unfilled. `keepInPromptChars` instead keeps the leading characters of a string, or the trailing characters with `reverseTruncate: true`; non-strings remain runtime-only in this mode. Context Metadata reports the `prompt=` mode. Limits must be finite and nonnegative; do not combine the two limits or use `reverseTruncate` without `keepInPromptChars`. Fields must exist in the input signature.
- [Agent flags and prompts (#945)](https://github.com/ax-llm/ax/pull/945): Explicit `autoUpgrade: false` and `false` for either nested `contextFields` or `functionDiscovery` toggle are honored. Boolean context values are labeled `boolean`. Untyped discovery values are read by truthiness; use a boolean in TypeScript. The `lean` and `adaptive` context-policy presets expose `inspectRuntime`. The default responder citations description now formats the record identifier as `id`.
- [Event list paths and AxIR validation (#947)](https://github.com/ax-llm/ax/pull/947): List paths use numeric segments for lookup and projection. Out-of-range indexes and named list keys do not resolve. The compiler rejects literal `core.type_is` names outside `object`, `list`, `string`, `number`, `boolean`, `null`, `json`, and `date`. See [array path mapping](event-runtime.md#array-path-mapping).

The [#945 audit](https://github.com/ax-llm/ax/pull/945) does not establish general option parity. Ports still use code-point rather than locale-dependent ordering for skills and memories, inline flat functions during discovery, calculate the discovery auto-upgrade threshold differently, and do not implement TypeScript's `agentIdentity` prompt or `recursionOptions` for `llmQuery`. Renaming `citations.field` also derives a different field title in the ports. Do not assume identical prompts, validation, or discovery behavior across bindings.

[#948](https://github.com/ax-llm/ax/pull/948) is release preparation, not a separate behavior change. The TypeScript catalog normalization in [#946](https://github.com/ax-llm/ax/pull/946) shipped in 25.4.19, not 25.4.18.

## Generated 25.4.19 contracts

- [Discovery step recovery (#950)](https://github.com/ax-llm/ax/pull/950): Go, Python, Java, C++, and Rust validate a pending `discover(...)` request [after actor execution, before logging the step](https://github.com/ax-llm/ax/blob/25.4.19/ir/axcore/agent.axir#L6712-L6746). For example, string or array shorthand and `{ tools }` are invalid with function discovery off. The ports drop the invalid request and record a `[POLICY]` step error. A later actor turn sees the feedback if budget remains; the error does not end the whole forward by itself. Actor JavaScript `try/catch` cannot intercept this validation. Do not assume earlier effects were rolled back. Valid requests are unchanged. Upstream conformance covers this path; the local TypeScript fixtures do not qualify the ports.
- [Catalog normalization and shape CI (#946)](https://github.com/ax-llm/ax/pull/946): The constructor normalization is a TypeScript change; the ports already normalized these entries. See [Static catalog (no callback)](agent-memory-skills.md#static-catalog-no-callback). Separately, upstream CI checks the generated option schema and shared IR drop guards, and compares first actor requests from TypeScript and Python for four list-of-object options: constructor `skillsCatalog`, `skills`, and `memoriesCatalog`, and forward `skills`. Differences on inputs outside the TypeScript types are only reported. This scope establishes neither general option parity nor a public strict mode or diagnostics API.

## Docker session output

Import `AxDockerSession` from core `@ax-llm/ax`. Python, Go, Java, Rust, and C++ do not have a generated Docker session.

In 25.6.4, `executeCommand(...)` (which starts exec with `Tty: false`) and `getContainerLogs()` read Docker's non-TTY frames and return a single string in frame order. Ax strips the 8-byte headers and decodes UTF-8 across payload boundaries, even for a response labeled `application/vnd.docker.raw-stream`. It does not split stdout and stderr. If the body is not valid frames from start to end, Ax decodes the **entire** body as plain UTF-8, including any valid-looking prefix. Ordinary TTY text passes through unchanged.

See [#991](https://github.com/ax-llm/ax/pull/991), the [tagged implementation](https://github.com/ax-llm/ax/blob/25.6.4/src/ax/funcs/docker.ts), and [`41-docker-session/framed-output`](../examples/41-docker-session.ts). The local fixture exercises the published SDK over loopback HTTP without a Docker daemon or shell execution; it does not qualify daemon access or permissions.

## Docker session fixes (25.4.13)

`AxDockerSession` is exported from core `@ax-llm/ax`, not `@ax-llm/ax-tools`.

- [`stopContainers(...)` (#907)](https://github.com/ax-llm/ax/pull/907) uses the Docker list response's string `State === 'running'`; inspection responses still use the `State.Status` object field. Use an explicit, approved daemon endpoint and scope stop/remove to tags you own: omitting `tag` targets every listed container.
- [`pullImage(...)` (#909)](https://github.com/ax-llm/ax/pull/909) rejects in-band `error` or `errorDetail` records in Docker's NDJSON progress response, even after HTTP success. When `createContainer(...)` pulls the image, it awaits the pull, so a rejected pull prevents the create request.

Source: [25.4.13 core package source map](https://unpkg.com/@ax-llm/ax@25.4.13/index.js.map), embedded `../funcs/docker.ts:3–10,44–45,56–99,202–243`. These fixes do not establish daemon reachability or permissions.

## Forward Options

Provider capabilities determine applicable outputs and options. Typesafe/Jev, OpenAI Decisions and Gemini Decisions support required boolean/class/rubric score signatures. Jev additionally supports PNG/JPEG image inputs with native Box localization outputs; OpenAI Decisions and Gemini Decisions support image inputs but not Box outputs, so provider capabilities are not uniform. Use `(evidence)` or `.withEvidence()` for probabilities, scores, and provider-supplied confidence through AxGen; provenance distinguishes native from elicited evidence. Use native Ax clients for advanced request shapes and generative providers for prose or tools. Read [Native decisions](typesafe.md) for each provider's input, refusal and option limits before applying these general generation options.

| Goal | Option | Example |
| --- | --- | --- |
| Model override | `model` | `{ model: 'gpt-5.4-mini' }` |
| Temperature | `modelConfig.temperature` | `{ modelConfig: { temperature: 0.8 } }` |
| Max tokens | `modelConfig.maxTokens` | `{ modelConfig: { maxTokens: 500 } }` |
| Retry on failure | `maxRetries` | `{ maxRetries: 3 }` |
| Max agent steps | `maxSteps` | `{ maxSteps: 10 }` |
| Fail fast | `fastFail` | `{ fastFail: true }` |
| Thinking budget | `thinkingTokenBudget` | `{ thinkingTokenBudget: 'medium' }` |
| Show thoughts | `showThoughts` | `{ showThoughts: true }` |
| Context caching | `contextCache` | `{ contextCache: { cacheBreakpoint: 'after-examples' } }` |
| Multi-sampling | `sampleCount` | `{ sampleCount: 5 }` |
| Debug logging | `debug` | `{ debug: true }` |
| Abort signal | `abortSignal` | `{ abortSignal: controller.signal }` |
| Memory | `mem` | `{ mem: new AxMemory() }` |
| Stop function | `stopFunction` | `{ stopFunction: 'finalAnswer' }` |
| Function mode | `functionCallMode` | `{ functionCallMode: 'auto' }` |

## Global Defaults and Runtime Hooks

`axGlobals` supplies live defaults for future AI, AxGen, and AxFlow calls:

```typescript
import { axGlobals, axCreateDefaultColorLogger } from '@ax-llm/ax';
import { metrics, trace } from '@opentelemetry/api';

axGlobals.rateLimiter = async (next, info) => next();
axGlobals.tracer = trace.getTracer('my-app');
axGlobals.meter = metrics.getMeter('my-app');
axGlobals.debug = true;
axGlobals.logger = axCreateDefaultColorLogger();
```

Hook precedence: forward/direct-call hooks → enclosing program defaults → child-program defaults → AI-service hooks → globals snapshotted at operation start. Hooks are native run-scoped values, excluded from AxIR JSON state, cache keys, exported state, traces, and optimizer artifacts. Agent and flow forwards propagate them through every internal generator/model call without mutating children or leaking across concurrent runs. Limiter failures propagate; tracer, meter, and usage-observer failures are fail-open. `customLabels` merge by precedence. Combined `abortSignal` values permit either global or local cancellation.

## Memory and Examples

Reuse `AxMemory` across turns:

```typescript
const conversation = ax('userMessage:string -> assistantReply:string');
const memory = new AxMemory();
await conversation.forward(llm, { userMessage: 'My name is Alice' }, { mem: memory });
const r = await conversation.forward(llm, { userMessage: 'What is my name?' }, { mem: memory });
```

Supply few-shot examples with `setExamples(...)`:

```typescript
const classifier = ax('reviewText:string -> sentiment:class "positive, negative, neutral"');
classifier.setExamples([
  { reviewText: 'I love this!', sentiment: 'positive' },
  { reviewText: 'Terrible.', sentiment: 'negative' },
  { reviewText: 'It works.', sentiment: 'neutral' },
]);
```

Runnable scope: [`02-generation/memory-few-shot`](../examples/02-generation.ts) demonstrates shared conversation memory and few-shot examples with scripted model I/O, not provider-quality acceptance.

## Common Patterns

### Classification

For bounded semantic judgments, first consider [Native decisions](typesafe.md) instead of generating a label and a numeric confidence field. Use code for exact facts, arithmetic, policy and authorization; use a separate generative step when prose is needed. The example below illustrates general-generation validation, not native decision evidence.

```typescript
const classifier = ax(
  f()
    .input('emailBody', f.string())
    .output('category', f.class(['spam', 'ham', 'uncertain']))
    .output('confidence', f.number().min(0).max(1))
    .build()
);
```

The [generative classification example](../examples/02-generation.ts) validates class membership and corrects out-of-range confidence. This numeric field is elicited text, not a calibrated probability; use [native decision evidence](typesafe.md) when the application needs provider-produced probabilities.

### Extraction

```typescript
const extractor = ax(
  f()
    .input('articleText', f.string())
    .output('entities', f.object({
      people: f.string().array(),
      organizations: f.string().array(),
      locations: f.string().array()
    }))
    .build()
);
```

### Images

```typescript
const analyzer = ax(
  f()
    .input('productPhoto', f.image('Image to analyze'))
    .input('question', f.string('Question').optional())
    .output('description', f.string())
    .output('objects', f.string().array())
    .build()
);

const result = await analyzer.forward(llm, {
  productPhoto: { mimeType: 'image/jpeg', data: base64Data },
  question: 'What objects are in this image?'
});
```

### Chaining Generators

```typescript
const researcher = ax('topic:string -> research:string, keyFacts:string[]');
const writer = ax('research:string, keyFacts:string[] -> article:string');
const research = await researcher.forward(llm, { topic: 'AGI' });
const draft = await writer.forward(llm, { research: research.research, keyFacts: research.keyFacts });
```

See [`02-generation/direct-generator-chain`](../examples/02-generation.ts) for explicit output-to-input composition without a Flow graph.

## Errors and Debugging

```typescript
import { AxGenerateError, AxAIServiceError, AxAIServiceAbortedError } from '@ax-llm/ax';

try {
  const result = await gen.forward(llm, { question: 'test' });
} catch (error) {
  if (error instanceof AxGenerateError) {
    console.error('Generation failed:', error.details.model, error.details.signature);
  } else if (error instanceof AxAIServiceAbortedError) {
    console.log('Request was aborted');
  } else if (error instanceof AxAIServiceError) {
    console.error('AI service error:', error.message);
  }
}
```

Use per-call logging and OpenTelemetry hooks, or live app-wide defaults:

```typescript
import { axCreateDefaultColorLogger, axGlobals } from '@ax-llm/ax';

const result = await gen.forward(llm, { question: 'test' }, {
  debug: true,
  logger: axCreateDefaultColorLogger(),
  tracer: openTelemetryTracer,
  meter: openTelemetryMeter,
});
axGlobals.tracer = openTelemetryTracer;
axGlobals.meter = openTelemetryMeter;
```

## MCP Integration

See [MCP](mcp.md) for native clients, transports, authentication, catalogs, tasks, subscriptions, events, and replay.

```typescript
import { AxMCPClient, agent } from '@ax-llm/ax';
import { AxMCPStdioTransport } from '@ax-llm/ax-tools';

const transport = new AxMCPStdioTransport({
  command: 'bunx',
  args: ['@modelcontextprotocol/server-memory'],
});
const mcpClient = new AxMCPClient(transport, { namespace: 'memory' });

// Initialize native MCP context once; all agent stages inherit it.
const myAgent = agent('userMessage:string -> assistantReply:string', {
  mcp: mcpClient,
  functionDiscovery: true,
  contextFields: [],
});
const result = await myAgent.forward(llm, { userMessage: 'Remember this.' });
await mcpClient.close(); // Caller-owned clients remain caller-owned.
```

### Remote HTTP Transport

```typescript
import { AxMCPStreamableHTTPTransport } from '@ax-llm/ax';

const transport = new AxMCPStreamableHTTPTransport('https://remote.example/mcp', {
  headers: { 'x-pd-project-id': projectId },
  authorization: `Bearer ${accessToken}`,
});
```

### Native MCP and UCP Behavior

- Pass `mcp` and `ucp` to AxGen, streaming AxGen, chat, AxAgent, AxFlow, optimization, or evaluation options.
- `mcpContext` injects attributed prompts/resources before the first model call.
- `mcpInheritance: 'all' | 'none' | string[]` restricts child programs.
- Tool calls retain raw MCP content, metadata, errors, tasks, and protocol provenance in memory.
- AxAgent exposes native modules as `mcp.<namespace>` and `ucp.<namespace>`.
- `inspectCatalog()` discovers tool/prompt names, concrete resources, and URI templates from only an endpoint. Resource event sources subscribe to nothing by default; require an explicit all/URI/selector policy.
- `toFunction()` is only a compatibility adapter; native Ax execution never uses it.
- Live optimization is rejected by default. Use recording/replay or explicitly opt into live MCP evaluation.

```typescript
const catalog = await mcpClient.inspectCatalog();
const tools = catalog.tools;
const prompts = await mcpClient.listPrompts();
const resource = await mcpClient.readResource('docs://guide');
const tasks = await mcpClient.listTasks();
```

### Function Overrides

```typescript
const mcpClient = new AxMCPClient(transport, {
  functionOverrides: [
    { name: 'search_documents', updates: { name: 'findDocs', description: 'Search docs' } }
  ]
});
```

## Event-Driven Programs

Use `eventRuntime()` for notifications, webhooks, timers, or remote tasks that wake/resume an Ax program. Sources publish to an inbox; explicit routes select `observe`, `invalidate`, `wake`, or `resume`. Event payloads are never inserted automatically as user messages. See [event runtime](event-runtime.md).

Select [`18-event-resume/owned-pause-resume`](../examples/18-event-resume.ts) for an owned continuation fixture. For native MCP, [`19-mcp/catalog-raw-errors`](../examples/19-mcp.ts) covers catalogs, resources, subscriptions and client lifecycle; `19-mcp/native-gen` covers attributed resource context. Setup, exact-case selection and effects are in the [examples index](../examples/INDEX.md).

## Resources

Prefer the bundled [examples index](../examples/INDEX.md) for version-pinned runnable cases and their evidence. These upstream quickstart routes are tagged source, not local execution evidence:

- [Standard Schema (zod)](https://raw.githubusercontent.com/ax-llm/ax/25.4.14/src/examples/standard-schema.ts): zod with `f()` and `fn()`.
- [Chat Log](https://raw.githubusercontent.com/ax-llm/ax/25.4.14/src/examples/chat-log.ts): conversation history and multi-step tool calls.
- [Marketing](https://raw.githubusercontent.com/ax-llm/ax/25.4.14/src/examples/marketing.ts): product use case.
- [MCP Integration](https://raw.githubusercontent.com/ax-llm/ax/25.4.14/src/examples/mcp-client-memory.ts): MCP integration.
- [Upstream Typesafe/Jev guidance](https://raw.githubusercontent.com/ax-llm/ax/25.4.14/src/ax/skills/ax-typesafe.md): local guidance is [Typesafe/Jev](typesafe.md).
