# Ax Library Quick Reference

Use `@ax-llm/ax` **25.6.19** for typed signatures, streaming and multi-provider execution in TypeScript.

Companion guidance: [AI providers](ai.md) covers providers, routing, and adaptive balancing; [Typesafe/Jev](typesafe.md) covers focused semantic judgments, host-owned policy, criteria and native scoring; [signatures](signature.md) covers signatures and types; [generators](gen.md) covers generator behavior. For agents, select [core agents/tools](agent.md), [runtime/RLM/delegation](agent-rlm.md), [callbacks/logs/usage](agent-observability.md), [recall/dynamic skills](agent-memory-skills.md), or [tuning/evaluation](agent-optimize.md). See [flows](flow.md) for workflows and [GEPA](gepa.md) for top-level `optimize(...)` and Pareto optimization.

## Imports and Factories

Prefer `ax()`, `ai()`, `agent()`, and `flow()` over class constructors. The [Standard Schema v1 converter](gen.md#standard-schema-signatures-and-tools) supports Zod only, with synchronous validators; Zod is optional when using native signature fields.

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

const wf = flow({ signature: 'userQuestion:string -> answer:string' })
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

The tax region uses a string validator because `z.enum(...)` maps to output-only Ax `class`. The built-in generator dispatcher validates arguments against the tool schema; it does not call the original Zod parser around the handler. Keep domain checks and authorization in the host. See [tool argument validation and dispatch](gen.md#tool-argument-validation-and-dispatch) and [`03-tools-streaming/standard-schema-fields`](../examples/03-tools-streaming.ts).

## Running and Forward Types

```typescript
const result = await gen.forward(llm, { question: 'What is 2+2?' });

let version = -1;
let answer = '';
for await (const chunk of gen.streamingForward(llm, { question: 'Tell a story' })) {
  if (version !== chunk.version) {
    version = chunk.version;
    answer = '';
  }
  if (chunk.index === 0) answer += chunk.delta.answer ?? '';
}
console.log(answer);
```

Programs use `forward(ai, values, options?)` and `streamingForward(ai, values, options?)`. For AI service type `T`, use forward-option types, not constructor options:

| Program | Forward options | Streaming options |
| --- | --- | --- |
| `AxGen` | `AxProgramForwardOptionsWithModels<T>` | `AxProgramStreamingForwardOptionsWithModels<T>` |
| `AxAgent` | `AxAgentForwardOptions<T>` | `AxAgentStreamingForwardOptions<T>` |
| `AxFlow` | `AxFlowForwardOptions<T>` | `AxProgramStreamingForwardOptionsWithModels<T>` |

`forward()` returns `Promise<OUT>`; `streamingForward()` returns `AxGenStreamingOut<OUT>` with `{ version, index, delta }` chunks. Agent inputs can include a per-run `memories` array. `AxAgentOptions<IN>` constructs an agent; it is not a forward-call option type.

The example keeps one string sample. For multiple samples, merge by `index` and reset all samples on a new `version`. Replace previews in place; an append-only sink cannot retract a rejected draft. [Raw `chat()`](ai.md#chat) returns provider responses or a stream, not AxGen field deltas.

- `AxGen` exposes `setExamples(...)`, `addAssert(...)`, `addStreamingAssert(...)`, `addFieldProcessor(...)`, `addStreamingFieldProcessor(...)`, and `stop()`. See [generator callback contracts](gen.md).
- `AxAgent.getFunction()` exposes a child-agent tool and requires `agentIdentity` at construction. See [agents](agent.md).
- Give `AxFlow` a [public signature](flow.md#public-contract) for typed, validated input/output. `.execute(...)` maps node inputs; `.returns(...)` selects public outputs. Raw `.toFunction()` exposes every declared public input, including trusted ones; use a narrower host tool wrapper.

## Selected Contracts

Load only the owning section for the task, then select its module through the [examples index](../examples/INDEX.md):

| Need | Owning section and example |
| --- | --- |
| Diagnose transport versus output failures | [Chat Completions SSE errors](ai.md#openai-chat-completions-stream-errors) for first-frame retry; [AxGen versions](gen.md#streaming-output-and-replacement-versions) for divergent retries or split JSON escapes. See `04-providers/openai-stream-error-frames`, `02-generation/infrastructure-stream-retry`, `03-tools-streaming/code-and-json-deltas`. |
| Preserve text accompanying streamed tool calls in later model history | [Generator streaming](gen.md#streaming-output-and-replacement-versions); `03-tools-streaming/mixed-tool-text-history`. |
| Configure the exact Gemini 4, Baseten or Vertex deployment | [Gemini 4](ai.md#gemini-4), [Baseten model APIs](ai.md#baseten-model-apis), [Vertex AI locations](ai.md#vertex-ai-locations); `04-providers`. |
| Route and monitor a Flow | [Decision routing](flow.md#dynamic-ai-context-multi-model) and [progress and run reports](flow.md#progress-and-run-reports); `16-flow/mermaid-guarded-decision` exercises guarded routing, not deployment. |
| Rank measured scores or search assignments | `axSelectExecution` ranks existing scores; `optimize(program, options)` evaluates [Flow](flow.md#execution-search) or [agent plans](agent-optimize.md#execution-search). Neither deploys one. See `24-agent-optimize/execution-receipt-gate`. |
| Use an extra decision service in an agent | [Optional context selection](agent-memory-skills.md#optional-context-selection) for discovery context; [answer verification](agent.md#answer-verification) for release checks. These are separate from responder configuration. |
| Group independent native judgments | [Batch decision helpers](typesafe.md#batch-decision-helpers). |
| Fix an existing program or compare policies | Start with a [focused regression](improve.md). Use [paired validation and trials](train.md#compare-policies-on-the-same-cases) for model-dependent changes; `40-training/paired-comparison`. |
| Optimize instructions and demos | [GEPA](gepa.md) via `optimize(program, examples, metric, options)` or [agent targets](agent-optimize.md) via `agent.optimize(...)`. [Weight training](train.md) is separate. |
| Supply citable documents, reject incompatible native JSON, retain request-local source/passage associations | [Anthropic document citations](ai.md#anthropic-document-citations), then [normalized logs/usage](gen.md#normalized-chat-logs-and-usage) only for generation accounting; `37-document-citations`. Native citation provenance records attribution, not answer truth. |
| Distinguish repeated object references from real ancestor cycles | [Shared-reference serialization](agent-rlm.md#shared-references-are-not-cycles); `32-executor-context/shared-reference-serialization`. |
| Read command output or logs from a Docker session | [Docker session output](#docker-session-output); `41-docker-session/framed-output`. |

## Supported packages

Install `@ax-llm/ax@25.6.19`. Pin optional `@ax-llm/ax-tools@25.6.19` and `@ax-llm/ax-ai-sdk-provider@25.6.19` to match. The [Vercel AI SDK adapter](ai.md#vercel-ai-sdk-integration) and `ai` require Node.js >=22 on Node. The npm `gitHead` matches the [25.6.19 tag](https://github.com/ax-llm/ax/tree/25.6.19) at `b84348d86765ca2e2b1caa25d5a4e11e3e4ded7d`. Python ships separately as [PyPI `axllm==25.6.19`](https://pypi.org/project/axllm/25.6.19/).

## Generated-language bindings

Python, Go, Java, Rust, and C++ expose generated Ax bindings. Check the exact target package and runtime; the bundled offline examples exercise TypeScript, not generated bindings or live providers.

| Task | Read |
| --- | --- |
| Pin a model | [OpenAI defaults and presets](ai.md#openai-defaults-and-presets); [model catalog](ai.md#model-catalog). Hosted OpenAI shutdown metadata is not a capability flag, an automatic remap or a retirement date for Azure or Bedrock. |
| Handle stream errors and cancellation | [Chat Completions errors](ai.md#openai-chat-completions-stream-errors), [AxGen replay and replacement](gen.md#streaming-output-and-replacement-versions), [generated cancellation](ai.md#generated-runtime-cancellation). Use the binding’s error payload, not a TypeScript property path. [MCP retries](mcp.md#transports-and-protocol-eras) are separate. |
| Validate field patterns and tool arguments | [Fluent validation](signature.md#fluent-creators-modifiers-validation-and-caching) and [tool dispatch](gen.md#tool-argument-validation-and-dispatch). Exercise Unicode property escapes on the target runtime; schema acceptance does not authorize a call. |
| Configure agent context, discovery, and recovery | [Agent authoring options](agent.md#agent-authoring-option-boundaries); [discovery](agent.md#discovery-mode); [memory and skills](agent-memory-skills.md) |
| Check runtime boundaries and recover from truncation | [Generated runtime scope](agent-rlm.md#generated-runtime-scope); [cutoff versus replay truncation](agent-rlm.md#actor-output-cutoff-versus-runtime-replay-truncation) |
| Install execution admission or record model calls | [Global execution guard](agent-observability.md#global-execution-guard); [stage identity](agent-observability.md#stage-identity) and [turn records](agent-observability.md#turn-records) |
| Select or bind a plan | [Flow search](flow.md#execution-search) and [agent stages](agent-optimize.md#execution-search). For per-call `nodeModels`, bind model names or router keys in generated SDKs, service objects in TypeScript. Preserve fixed assignments. |
| Compare policies across repeated trials | [Verified pairs and native report APIs](train.md#compare-policies-on-the-same-cases). Preserve baseline order and request validation explicitly. Use `compare_report` in Python, Rust and C++, `CompareReport` in Go, `compareReport` in Java; TypeScript uses `compare` and `report.summary()`. |
| Port stage instructions or training workflows | [Stage-specific actor components](agent-optimize.md#stage-specific-actor-components); [generated-language training skills](train.md#generated-language-training-skills) |
| Map events or host a generated event worker | [Array path mapping](event-runtime.md#array-path-mapping); [generated event runtimes](event-runtime.md#generated-event-runtimes) |

For OpenAI credentials, set `OPENAI_API_KEY` and omit the explicit key: use `ai("openai", json!({}))?` in [Rust](https://github.com/ax-llm/ax/blob/25.6.19/website/content-src/languages/rust.json) and `axllm::ai("openai")` in [C++](https://github.com/ax-llm/ax/blob/25.6.19/website/content-src/languages/cpp.json). The [Rust binding](https://github.com/ax-llm/ax/blob/25.6.19/packages/rust/src/lib.rs) also accepts `OPENAI_APIKEY`.

For embedded JavaScript, the optional Python [`runtime-quickjs` extra](https://github.com/ax-llm/ax/blob/25.6.19/packages/python/pyproject.toml) uses Wasmtime; the optional [Java QuickJS profile](https://github.com/ax-llm/ax/blob/25.6.19/packages/java/examples/runtime_profiles/README.md) uses Chicory. Do not infer embedded engine or rejection-handling parity for arbitrary runtimes.

A custom [Java `AiClient`](https://github.com/ax-llm/ax/blob/25.6.19/packages/java/dev/axllm/ax/AiClient.java) can consume per-call stream options by overriding `openStream(request, options, cancellation)`; the default overload delegates without the options.

## Docker session output

Import `AxDockerSession` from core `@ax-llm/ax`. Python, Go, Java, Rust, and C++ do not have a generated Docker session.

`executeCommand(...)` (which starts exec with `Tty: false`) and `getContainerLogs()` read Docker's non-TTY frames and return a single string in frame order. Ax strips the 8-byte headers and decodes UTF-8 across payload boundaries, even for a response labeled `application/vnd.docker.raw-stream`. It does not split stdout and stderr. If the body is not valid frames from start to end, Ax decodes the **entire** body as plain UTF-8, including any valid-looking prefix. Ordinary TTY text passes through unchanged.

- `stopContainers(...)` checks the Docker list response's string `State === 'running'`; inspection responses use `State.Status`. Use an explicit, approved daemon endpoint and scope stop/remove operations to tags you own: omitting `tag` targets every listed container.
- `pullImage(...)` rejects in-band `error` or `errorDetail` records in Docker's NDJSON progress response even when HTTP succeeds. When `createContainer(...)` pulls the image, it awaits the pull, so a rejected pull prevents the create request.

See the [Docker session implementation](https://github.com/ax-llm/ax/blob/25.6.19/src/ax/funcs/docker.ts) and [`41-docker-session/framed-output`](../examples/41-docker-session.ts). The fixture exercises output decoding over loopback HTTP without a Docker daemon or shell execution; it does not establish daemon reachability or permissions.

## Forward Options

Provider capabilities determine applicable outputs and options. Typesafe/Jev, OpenAI Decisions and Gemini Decisions support required boolean/class/rubric score signatures. Jev additionally supports PNG/JPEG image inputs with native Box localization outputs; OpenAI Decisions and Gemini Decisions support image inputs but not Box outputs, so provider capabilities are not uniform. Use `(evidence)` or `.withEvidence()` for probabilities, scores, and provider-supplied confidence through AxGen; provenance distinguishes native from elicited evidence. Use native Ax clients for advanced request shapes and generative providers for prose or tools. Read [Native decisions](typesafe.md) for each provider's input, refusal and option limits before applying these general generation options.

| Goal | Option | Example |
| --- | --- | --- |
| Model override | `model` | `{ model: 'gpt-5.4-mini' }` |
| Temperature | `modelConfig.temperature` | `{ modelConfig: { temperature: 0.8 } }` |
| Max tokens | `modelConfig.maxTokens` | `{ modelConfig: { maxTokens: 500 } }` |
| Retry on failure | `maxRetries` | `{ maxRetries: 3 }` |
| Generator step limit | `maxSteps` | `{ maxSteps: 10 }` |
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

// Attach the native client; stage-specific tool access follows agent configuration.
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

Use the bundled [examples index](../examples/INDEX.md) for setup and exact case IDs. Start with [generation](../examples/02-generation.ts), [Zod and tools](../examples/03-tools-streaming.ts), [native MCP](../examples/19-mcp.ts) or [decision patterns](../examples/39-decision-patterns.ts). Scripted fixtures exercise SDK contracts, not provider acceptance.
