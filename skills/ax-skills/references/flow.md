# AxFlow workflows, DAGs, and execution contracts

Use `flow()` and `AxFlow` for typed workflows, parallel execution, conditional routing and list processing. Examples use `@ax-llm/ax` **25.6.19** (TypeScript). For Python, Go, Java, C++ and Rust, see [Generated Flow SDKs](#generated-flow-sdks). See also [AI services](ai.md), [Generators](gen.md) and [Event runtime](event-runtime.md).

## Builder rules and boundaries

- Import `import { ai, flow, f } from '@ax-llm/ax';`; use the `flow()` factory, never `new AxFlow(...)` for new code.
- Define each `.node()` before its `.execute()`; reversed order throws. `.execute()` maps current state to node inputs; `.map()` shapes state without AI calls; `.returns()` maps final state to the output contract.
- Use [a public signature](#public-contract) across tool or event boundaries. For local builders without one, use `flow<InputType, OutputType>()` and finish with `.returns()` or `.r()`; type arguments alone do not install runtime validation.
- Keep state flat; do not create deeply nested objects in `.map()`. Use descriptive node names (`documentSummarizer`, not `proc1`) and field names (`userInput`, `responseText`, not generic `text`, `result`, `data`, `input`, `output`).
- Independent executes and derives safely auto-parallelize by default when metadata reads/writes are known and non-conflicting. Do not add unnecessary execute dependencies. Conditions must change; feedback needs a maximum-iteration guard. Access untaken branch results with optional chaining after `.merge()`.
- Aliases: `.n()` = `.node()`, `.nx()` = `.nodeExtended()`, `.m()` = `.map()`, `.r()` = `.returns()`.

## Canonical typed flow

```typescript
import { ai, flow } from '@ax-llm/ax';

const llm = ai({ name: 'openai', apiKey: process.env.OPENAI_APIKEY! });

const wf = flow({ signature: 'userInput:string -> responseText:string' })
  .node('reply', 'userInput:string -> responseText:string')
  .executeFields('reply', { userInput: 'userInput' })
  .returnsNode('reply');

const result = await wf.forward(llm, { userInput: 'Hello world' });
console.log(result.responseText);
```

## Factory options

```typescript
// Basic
const wf = flow();

// With options
const wf = flow({ autoParallel: false });

// Typed
const wf = flow<InputType, OutputType>();

// Typed with options
const wf = flow<InputType, OutputType>({ autoParallel: true, batchSize: 5 });
```

Set `flow({ usageContext: { feature: 'support' } })` for workflow attribution defaults. `wf.forward(..., { usageContext })` overrides factory fields; `.execute(..., { options: { usageContext } })` overrides them for one node only. `attributes` merges by key. For node program defaults and selected AI service defaults, see [Global execution guard](agent-observability.md#global-execution-guard).

## Public contract

`flow({ signature })` accepts an inline signature string or a typed `AxSignature`
(for example, from `f().input(...).output(...).build()`). Both forms infer input
and output types; `.returns()` must satisfy the declared output type. Direct calls
project and validate declared non-internal fields at entry and exit, including
on a [whole-flow cache hit](#result-caching). Extra keys are dropped, absent
optional fields are omitted, and invalid or missing required values reject.
Validation includes nested objects and declared constraints and decision evidence;
a projection does not make incorrect evidence valid.

Declare host inputs even when only application code reads them. For example,
`flow({ signature: 'ticket:string, failuresIn5m:number -> escalate:boolean' })`
can send only `ticket` via `.executeFields('triage', { ticket: 'ticket' })` and
read `failuresIn5m` in `.returns()`. This keeps the count out of that node's
request, **not** out of the schema from `.toFunction()`: the schema exposes both
declared public inputs. For a model-facing tool, expose only caller-supplied
arguments and bind trusted facts in its application-owned handler before calling
the flow. Apply the same distinction to [event input mappings](event-runtime.md).

## State Evolution

Executed nodes extend state under `${nodeName}Result`; access fields as `state.${nodeName}Result.${fieldName}`. In excerpts, `wf` is a `flow()` instance with referenced nodes and input fields already defined; call builder methods on that instance, not the factory.

```typescript
// Initial state: { userInput: 'Hello' }
wf.execute('processor', (state) => ({ sourceText: state.userInput }));
// State: { userInput: 'Hello', processorResult: { processedText: '...' } }

wf.execute('analyzer', (state) => ({ sourceText: state.processorResult.processedText }));
// State: { ..., analyzerResult: { sentiment: '...', confidence: 0.8 } }
```

## Node Definition

For a Typesafe/Jev judgment node, use required boolean/class outputs or explicit
`score`-rubric signatures and pass results to a later generative step when prose
is needed. The direct `typesafe(...).systemOne(...)` client is needed only for
advanced request shapes such as structured criteria. Keep authoritative facts,
ordered policy and effects in host code; preserve uncertain higher-priority
rules before lower-priority branches. See [Atomic judgments and host policy](typesafe.md#atomic-judgments-and-host-policy)
and [Typesafe/Jev integration](typesafe.md) for TypeScript contracts
and the two-program hybrid pattern.

The generic signatures below are broader than Jev's required flat decision outputs; freeform, optional, array, nested and ordinary numeric outputs are not Jev contracts. Independent output fields sharing sufficient state can be judged in one node call; they must not read sibling answers. A judgment needing an earlier answer to select evidence or candidates needs a later node/request. Parallel Flow branches are separate calls, not a promise of native batching or statistical independence. See [General decision patterns](typesafe.md#general-decision-patterns) and `39-decision-patterns/speculative-truth-table` in [39 decision patterns](../examples/39-decision-patterns.ts).

```typescript
// String signature (creates AxGen automatically)
wf.node('processor', 'sourceText:string -> processedText:string');

// Multiple outputs
wf.node('analyzer', 'sourceText:string -> sentiment:string, confidence:number');

// Array outputs
wf.node('extractor', 'documentText:string -> entities:string[]');

// Short alias
wf.n('processorAlias', 'sourceText:string -> processedText:string');
```

### Rich Node Contracts (String Grammar)

Node signatures accept the full extended string grammar — constraint bags, class decisions, optional fields, and nested objects (full modifier table: [Signatures](signature.md)):

```typescript
wf
  .node('triage', 'ticketText:string -> ticketClass:class "bug, billing, question", severityScore:number(min 1, max 5)')
  .node('draft', 'ticketText:string, ticketClass:string, severityScore:number -> replyText:string(max 400)')
  .node('audit', 'replyText:string -> approved:boolean, flaggedSpans:object{ spanText:string, reasonNote:string }[]');
```

- `class` is output-only: a downstream node consuming the decision declares it `:string`.
- Optional marks go on the name (`note?:string`), never after the type.
- `toString()` serializes these contracts losslessly into `%%ax` directives, so rich contracts survive the diagram round-trip.

## Extended Nodes (nx)

Add fields to a base signature without rewriting it:

```typescript
import { f, flow } from '@ax-llm/ax';

const wf = flow();

// Chain-of-thought reasoning
wf.nx('reasoner', 'question:string -> answer:string', {
  prependOutputs: [
    { name: 'reasoning', type: f.string('Step-by-step reasoning').internal() },
  ],
});

// Add confidence scoring
wf.nx('analyzer', 'sourceText:string -> analysisText:string', {
  appendOutputs: [{ name: 'confidence', type: f.number('Confidence 0-1') }],
});

// Add optional context input
wf.nx('processor', 'query:string -> responseText:string', {
  appendInputs: [{ name: 'context', type: f.string('Extra context').optional() }],
});
```

Extension options: `prependInputs`, `appendInputs`, `prependOutputs`, `appendOutputs`.

## Execute With Input Mapping

```typescript
wf.execute('summarizer', (state) => ({ documentText: state.document }));

// With AI override (use a different model for this node)
wf.execute('processor', (state) => ({ sourceText: state.data }), { ai: alternativeAI });
```

For direct, typed wiring use `.executeFields('summarizer', { documentText: 'document' })`.
Binding keys are node inputs; values are compatible top-level state fields.
For an opaque callback use `.execute(name, mapper, { reads: ['document'] })` and
declare every state read. Without an explicit read set, ambiguous access (such as
computed keys or nested destructuring) is a scheduling barrier.

## Map (State Transformation)

`.map()` is a barrier: later steps wait for a single transform or all parallel transforms. A single transform returns the next state. Parallel transforms share the same input state; Flow merges each transform's changed or new top-level values relative to that shared input in declaration order. Later changes win on duplicate keys. Do not mutate the input.

```typescript
// Sync
wf.map((state) => ({ ...state, upperText: state.rawText.toUpperCase() }));

// Async
wf.map(async (state) => {
  const data = await fetchFromAPI(state.query);
  return { ...state, enrichedData: data };
});

// Parallel async transforms
wf.map([
  async (state) => ({ result1: await api1(state.data) }),
  async (state) => ({ result2: await api2(state.data) }),
], { parallel: true });
```

The [`16-flow/async-parallel-map`](../examples/16-flow.ts) case exercises async transforms and explicit parallel map composition; this is separate from automatic execute/derive scheduling below.

## Returns (Final Output)

```typescript
const wf = flow<{ input: string }>()
  .map((state) => ({ ...state, upper: state.input.toUpperCase(), len: state.input.length }))
  .returns((state) => ({ upper: state.upper, isLong: state.len > 20 }));

// Result is typed as { upper: string; isLong: boolean }
const result = await wf.forward(llm, { input: 'test' });
```

For incremental `streamingForward()` output, put `.returnsNode('draft')`
immediately after the top-level execution of the terminal AxGen node. It is an
identity projection, not a rename or filter; the terminal fields must match
the explicit public signature if present. Earlier steps finish before that
node streams. An arbitrary `.returns()` projection, multi-sample run or
whole-flow cache hit emits one final update. Provider and generator capabilities
still determine whether incremental deltas are available. A streamed delta
is not a promise that the invocation will complete successfully.

## Sequential Processing

```typescript
const wf = flow<{ sourceText: string }, { finalResult: string }>()
  .node('step1', 'sourceText:string -> intermediateText:string')
  .node('step2', 'intermediateText:string -> processedText:string')
  .execute('step1', (state) => ({ sourceText: state.sourceText }))
  .execute('step2', (state) => ({ intermediateText: state.step1Result.intermediateText }))
  .returns((state) => ({ finalResult: state.step2Result.processedText }));
```

## Auto-Parallel Execution

`autoParallel: true` is the default. Independent execute steps with known, non-conflicting metadata run in parallel:

```typescript
const wf = flow<{ sourceText: string }, { combined: string }>()
  .node('sentimentAnalyzer', 'sourceText:string -> sentiment:string')
  .node('topicExtractor', 'sourceText:string -> topics:string[]')
  .node('entityRecognizer', 'sourceText:string -> entities:string[]')
  // These three run in parallel (all depend only on state.sourceText)
  .execute('sentimentAnalyzer', (state) => ({ sourceText: state.sourceText }))
  .execute('topicExtractor', (state) => ({ sourceText: state.sourceText }))
  .execute('entityRecognizer', (state) => ({ sourceText: state.sourceText }))
  // This waits for all three
  .returns((state) => ({
    combined: JSON.stringify({
      sentiment: state.sentimentAnalyzerResult.sentiment,
      topics: state.topicExtractorResult.topics,
      entities: state.entityRecognizerResult.entities,
    }),
  }));

// Inspect execution plan
const plan = wf.getExecutionPlan();
console.log(plan.parallelGroups, plan.maxParallelism);
```

Planner rules:
- Independent `.execute()` and `.derive()` steps may parallelize.
- `.map()`, `.returns()`, `.branch()`, `.while()`, `.feedback()`, `.executeEach()`, and explicit `.parallel()` are barriers.
- Branch, while, and feedback bodies still use the same planner internally.
- A parallel group ends as running its steps one after another would: each step's changes merge into the state in step order.
- Use `autoParallel: false` to turn off automatic grouping; explicit parallel map and sub-flows still request parallel execution.
- `getExecutionPlan({ detail: true })` adds the signature and logical operations, including paths, reads/writes, pins, decision eligibility, and guard arms or loop limits where known. Check `unhandled` for missing Mermaid outcomes. The plan does not resolve the actual provider or path taken by a run.

Disable auto-parallel:

```typescript
const wf = flow({ autoParallel: false });
// or per execution:
await wf.forward(llm, input, { autoParallel: false });
```

## Conditional Branching

```typescript
const wf = flow<{ query: string; expertMode: boolean }, { responseText: string }>()
  .node('simple', 'query:string -> responseText:string')
  .node('expert', 'query:string -> responseText:string')
  .branch((state) => state.expertMode)
    .when(true)
      .execute('expert', (state) => ({ query: state.query }))
    .when(false)
      .execute('simple', (state) => ({ query: state.query }))
  .merge()
  .returns((state) => ({
    responseText: state.expertResult?.responseText ?? state.simpleResult?.responseText,
  }));
```

After `.merge()`, narrow branch-only results before reading them. If no `.when()` matches, the original state continues unchanged.

## While Loops

```typescript
const wf = flow<{ content: string }, { finalContent: string }>()
  .node('processor', 'content:string -> processedContent:string')
  .node('qualityChecker', 'content:string -> qualityScore:number')
  .map((state) => ({ currentContent: state.content, iteration: 0, qualityScore: 0 }))
  .while((state) => state.iteration < 3 && state.qualityScore < 0.8)
    .map((state) => ({ ...state, iteration: state.iteration + 1 }))
    .execute('processor', (state) => ({ content: state.currentContent }))
    .execute('qualityChecker', (state) => ({
      content: state.processorResult.processedContent,
    }))
    .map((state) => ({
      ...state,
      currentContent: state.processorResult.processedContent,
      qualityScore: state.qualityCheckerResult.qualityScore,
    }))
  .endWhile()
  .returns((state) => ({ finalContent: state.currentContent }));
```

Rules:
- Every `.while()` needs a matching `.endWhile()`.
- Ensure the loop condition can change to avoid infinite loops.

## Feedback Loops (label/feedback)

```typescript
const wf = flow<{ prompt: string }, { generatedText: string }>()
  .node('gen', 'prompt:string -> generatedText:string, quality:number')
  .map((state) => ({ ...state, tries: 0 }))
  .label('retry')
    .map((state) => ({ ...state, tries: state.tries + 1 }))
    .execute('gen', (state) => ({ prompt: state.prompt }))
  .feedback((state) => state.genResult.quality < 0.9 && state.tries < 3, 'retry')
  .returns((state) => ({ generatedText: state.genResult.generatedText }));
```

Rules:
- Define the label before referencing it in `.feedback()`.
- Always include a max-iteration guard to avoid infinite loops.

## Explicit Parallel Sub-Flows

If an explicit branch fails, Flow aborts the group's peer signal, rejects the
run, and skips the merge and later steps. A sibling already inside a callback
may finish that callback, but cannot start another Flow step after the abort.
In-flight work must honor the signal for prompt cancellation; failure neither
waits for arbitrary callback cleanup nor rolls back completed effects.

```typescript
wf
  .parallel([
    (sub) => sub.execute('analyzer1', (state) => ({ sourceText: state.input })),
    (sub) => sub.execute('analyzer2', (state) => ({ sourceText: state.input })),
    (sub) => sub.execute('analyzer3', (state) => ({ sourceText: state.input })),
  ])
  .merge('combinedResults', (r1, r2, r3) => ({
    a1: r1.analyzer1Result.analysis,
    a2: r2.analyzer2Result.analysis,
    a3: r3.analyzer3Result.analysis,
  }));
```

## Derive (Batch/Array Processing)

`.derive()` awaits transforms on scalar, serial-array and parallel-array paths.
A transform that accepts the state argument is a barrier; a transform
depending only on the declared input field can participate in auto-parallel
groups.

```typescript
const wf = flow<{ items: string[] }, { processed: string[] }>({ batchSize: 3 })
  .derive('processed', 'items', (item, index) => `processed-${item}-${index}`, {
    batchSize: 2,
  });
```

### Execute a node for each item

```typescript
wf.executeEach('filter', (s) => s.docs, {
  id: (doc) => doc.id,
  input: (doc) => ({ documentText: doc.text }),
  concurrency: 4,
});
```

`input(item, state)` receives the item and the same pre-batch state. The step
writes `{ id, output }[]` to `filterResult` in input order. IDs must be nonempty
and unique within the batch; use stable, opaque IDs because paths include
`root/items/<encoded-id>/filter`. `concurrency` is a positive integer (defaults
to the flow's `batchSize`); `autoParallel: false` runs items serially. Abort stops
pending work and signals active requests; an item failure also signals peers.
Use forward options such as `nodeModels` for per-path settings; `.executeEach()`
has no per-item dynamic context argument.

## Dynamic AI Context (Multi-Model)

Pass `{ ai: decisionAI }` to `.execute()` to pin a compatible decision node, or
set optional `decisionModel` for automatic routing. The default resolves
`forward` > flow options > `axGlobals.decisionModel`; `false` stops that default
lookup. Flow resolves the default once per run; a nested flow routes its own
generators using its configured default, if any, or the inherited run default.
Standalone generators do not inherit the Flow setting.

Automatic routing considers only AxGen nodes whose **entire** output is
decision-compatible: required, flat, non-array decision fields such as boolean,
class, explicit `score` rubrics and supported `box` fields. Mixed prose and
decisions stay intact on the primary service. Request preflight checks provider
and input limits (for example, supported media for Box) before sending; an
ineligible automatic route leaves the primary in place. Tool-bearing calls and
explicit service/model pins stay out of automatic routing. Once a provider
is selected, its operational error propagates without silently calling another
provider. See [Typesafe/Jev integration](typesafe.md) for field contracts.

Use `forward(..., { nodeModels: { 'root/triage': service } })` for an explicit
per-path candidate, or `nodeDecisionModels` for per-path alternatives that
require decision preflight. Pins win over either. These options do not install a
new workflow default.

```typescript
const wf = flow<{ ticketText: string }, { replyText: string }>()
  .node('classify', 'ticketText:string -> ticketClass:class "billing, support"')
  .node('draft', 'ticketText:string, ticketClass:string -> replyText:string')
  .execute('classify', (state) => ({ ticketText: state.ticketText }), { ai: decisionAI })
  .execute('draft', (state) => ({
    ticketText: state.ticketText,
    ticketClass: state.classifyResult.ticketClass,
  }))
  .returns((state) => ({ replyText: state.draftResult.replyText }));

const result = await wf.forward(generalAI, { ticketText });
```

## Description and toFunction

```typescript
const wf = flow<{ userQuestion: string }, { responseText: string }>()
  .node('qa', 'userQuestion:string -> responseText:string')
  .execute('qa', (state) => ({ userQuestion: state.userQuestion }))
  .returns((state) => ({ responseText: state.qaResult.responseText }))
  .description('Question Answerer', 'Answers user questions concisely.');

const fn = wf.toFunction();
// fn.name, fn.parameters (JSON Schema), fn.func
```

Declare an explicit [public contract](#public-contract) when exposing a flow as
a tool. A description does not hide fields or authorize an invocation.

## Runtime Hooks And Instrumentation

```typescript
import { ai, flow } from '@ax-llm/ax';
import { context, trace } from '@opentelemetry/api';

const tracer = trace.getTracer('axflow');
const llm = ai({ name: 'openai', apiKey: '...' });

const wf = flow<{ userQuestion: string }>()
  .node('summarizer', 'documentText:string -> summaryText:string')
  .execute('summarizer', (s) => ({ documentText: s.userQuestion }))
  .returns((s) => ({ answer: s.summarizerResult.summaryText }));

const result = await wf.forward(llm, { userQuestion: 'hi' }, {
  tracer,
  traceContext: context.active(),
});
```

Flow tracing also respects live app-wide defaults:

```typescript
import { axGlobals } from '@ax-llm/ax';
import { metrics } from '@opentelemetry/api';

axGlobals.tracer = tracer;
axGlobals.meter = metrics.getMeter('axflow');
axGlobals.rateLimiter = async (next, info) => next();

const result = await wf.forward(llm, { userQuestion: 'hi' });
```

Rules:

- `wf.forward(..., { rateLimiter, tracer, meter })` overrides flow defaults and `axGlobals`.
- Constructor/factory flow defaults override `axGlobals`.
- Resolution is: forward hooks, enclosing flow defaults, child-program defaults, AI-service hooks, then globals snapshotted at flow start.
- `AxFlow` carries the resolved hooks to every explicit, generated, extended, and Mermaid node, including branches, loops, feedback bodies, parallel groups, and nested flows or agents. It does not modify child programs, and it restores the run scope on success, failure, cancellation, and stream termination.
- Flow spans preserve Flow → nested program → AxGen → provider/tool parentage. Hook telemetry is metadata-only.
- Limiter failures propagate; tracing and metric failures are fail-open. External meter output is separate from balancer `getMetrics()` state.
- `axGlobals.abortSignal` is merged with flow-level abort signals.
- The [global execution guard](agent-observability.md#global-execution-guard) is awaited before result-cache reads and DAG execution, even on a cache hit. For `streamingForward()` the same check runs on first iteration; the `flow` event has no `streaming` flag.

For a real tracer provider, exporter and shutdown lifecycle, select [`16-flow/opentelemetry-lifecycle`](../examples/16-flow.ts). It uses `@opentelemetry/api` and `@opentelemetry/sdk-trace` at the versions pinned in the [examples index](../examples/INDEX.md#select-then-run).

### Progress and run reports

`onProgress(event)` receives metadata (`path`, `status`, and where applicable
`turn`, `branchIndex`, `route`, `model`, `durationMs`, `tokens`) as the flow runs,
including skipped steps and hits. `onRun(report)` receives one report per
invocation with `runId`, `durationMs`, final `status` (`completed`, `failed`,
`aborted`, or `cached`), `events`, and `usage`. Use these reports to distinguish
overlapping runs: ordinary usage, trace, and chat getters refer to the latest
finished run. A whole-flow cache hit has no node usage or chat. Progress paths,
item IDs and caller-supplied run IDs should not contain private content. Prompts
and replies require separate handling through turn records or chat logs.

## Node turn records and reply contracts

Pass `onTurnRecord(record)` to `wf.forward(llm, input, options)` to receive model-call records from child programs that support recording. Flow passes the callback to the node program; it does not synthesize a record for each `.execute()` or `.map()` step. For direct AxGen nodes, Flow supplies `identity.stage` as the node name and `identity.componentId` as `flow.node.<name>`, rather than using the enclosing Flow's stage override. Nested flows label their own nodes; agent children can emit their own stage identities.

`identity.turn` is the zero-based count of forwards for that node within the current Flow run. Repeated execution advances only that node's count. Multiple model calls in a single AxGen forward, including validation retries, share the same node turn. AxGen awaits record delivery when its forward ends. Parallel children can deliver records in completion order, not definition, plan, or state-merge order. This callback is separate from Flow logging, execution guards, and usage telemetry. Records include prompts and replies; apply content handling rules before storing them.

- `wf.getNodeNames()` lists all defined names in definition order, including nodes not taken on a particular run.
- `wf.getReplyContract(node)` calls that child's `getReplyContract()` and returns `unknown`. An unknown node throws `Node '<name>' not found`; a node without a callable contract method throws `Node '<name>' has no reply contract`. This is not a recursive contract lookup or the Flow's `.returns()` contract.
- For a known AxGen child, narrow the result to `AxGenReplyContract`. Its `outputFields` list contains `name`, `title`, and `isOptional`. Use names for JSON or function output keys and titles for text field labels. The actual request format is `record.outputContract`; field metadata alone does not determine it.

See [Training](train.md) for selecting stages and [Turn records](agent-observability.md#turn-records) for record contents. The [`16-flow/node-turn-contracts`](../examples/16-flow.ts) case binds node contracts and turn identities to sequential model calls.

## Program IDs and Demos

```typescript
const wf = flow<{ sourceText: string }>()
  .node('summarizer', 'sourceText:string -> summary:string')
  .node('classifier', 'sourceText:string -> category:string');

// Discover program IDs
console.log(wf.namedPrograms());
// [{ id: 'root.summarizer', ... }, { id: 'root.classifier', ... }]

// Set demos (TypeScript catches typos)
wf.setDemos([{ programId: 'root.summarizer', traces: [] }]);

// Apply optimization
wf.applyOptimization(optimizedProgram);
```

For GEPA prompt tuning, use top-level `optimize(wf, train, metric, options)` as
covered in [GEPA optimization](gepa.md). For model assignments and execution
strategies, use the [execution search](#execution-search) overload.

A compatible decision node may be a student; freeform nodes and instruction-proposing teachers require generative capability. Optimize only compatible components, leaving facts, uncertainty policy and effect authority in host code; see [Ax composition and optimization](typesafe.md#ax-composition-and-optimization).

## Chat Logs

`AxFlow.getChatLog()` returns a flat `readonly AxChatLogEntry[]` after `forward()`. Each child-node entry is tagged with `entry.name` so callers can filter by node:

```typescript
const log = wf.getChatLog();
for (const entry of log) {
  console.log(entry.name, entry.model);
}
```

## Result Caching

Pass `cachingFunction` in `forward()` options, or set
`axGlobals.cachingFunction`; factory options take neither a cache nor a cache
namespace. In TypeScript the whole-flow key uses the signature, projected
inputs when declared, flow instance, child revisions, and primary/decision
service and model scope. Reuse the same flow instance to hit the cache.
Changing an instruction, examples, or demos on a retained AxGen invalidates
both the whole-flow result and that node's cached output; nested Flow revisions
also participate. Do not assume reusable keys across instances or processes,
or that a key tracks external state, opaque callback behavior, or authorization.

The execution guard runs before the whole-flow cache read. A hit skips node
execution, but the [public boundary](#public-contract) still projects and
validates the cached value; an invalid stored result rejects. Flow ignores
errors thrown by its own cache callbacks, not validation errors after reading.
The cache function also reaches child AxGen programs via scoped keys, with
their own cache semantics. Controller-attached runs and explicit `nodeModels`
or `nodeDecisionModels` evaluations bypass result caching. Cache only
repeatable work; a cached result is not an effect ledger.

```typescript
const cache = new Map<string, unknown>();
const result = await wf.forward(llm, input, {
  cachingFunction: async (key, value) => {
    if (value === undefined) return cache.get(key);
    cache.set(key, value);
  },
});
```

## Error Handling

```typescript
try {
  const result = await wf.forward(llm, input);
} catch (error) {
  console.error('Flow execution failed:', error);
}
```

Common errors:
- `AxExecutionDeniedError` is [local policy denial](agent-observability.md#global-execution-guard), not a cache read error or a retry/fallback signal. The denied program or model operation does not start; earlier work or parallel siblings may already have run.
- `"Node 'x' not found"` -- define `.node()` before `.execute()`.
- `"endWhile() without matching while()"` -- every `.while()` needs `.endWhile()`.
- `"when() without matching branch()"` -- `.when()` must be inside `.branch()`/`.merge()`.
- `"merge() without matching branch()"` -- every `.branch()` needs `.merge()`.
- `"Label 'x' not found"` -- define `.label()` before `.feedback()` references it.

## Native MCP/UCP

Use [MCP](mcp.md) for client construction, transport/authentication policy, subscriptions, tasks, event routing, and replay. This section covers how Flow
inherits and coordinates the resulting live execution context.

Set `mcp`/`ucp` on the flow or a node. Sequential nodes reuse sessions; parallel nodes multiplex through each client's concurrency policy. If an explicit parallel branch fails, Flow attempts to cancel remote tasks registered since the group began. That cleanup is separate from the [peer abort signal](#explicit-parallel-sub-flows). Structured protocol values stay structured in flow state.

```typescript
const wf = flow({ mcp: [inventory], ucp: [merchant] })
  .node('lookup', lookupProgram)
  .node('checkout', checkoutProgram);
```

`.node(name, program)` accepts two arguments. Put node-specific `mcp`/`ucp`
and inheritance options on the program when constructing it, or use the
`options` property in `.execute(name, mapper, { options: { mcpInheritance } })`.

## Mermaid Source (Author or Serialize Flows)

A whole flow can be written as (or exported to) a mermaid flowchart. Pass the
diagram string straight to `flow()` — a string argument compiles the AxFlow
mermaid dialect into a runnable flow (an options object still constructs an
empty builder). `String(wf)` / `wf.toString()` renders any flow back, so
`flow(String(wf))` round-trips.

```typescript
import { flow } from '@ax-llm/ax';

const wf = flow<{ documentText: string }, { finalReport?: string }>(`
flowchart TD
  %%ax summarize: documentText:string -> summaryText:string(max 500)
  %%ax check: summaryText:string -> verdict:class "pass, fail", note?:string
  %%ax format: summaryText:string, note?:string -> finalReport:string

  summarize[Summarize document] --> check{verdict}
  check -->|pass| format
  check -->|fail, max 3| summarize
`);

const { finalReport } = await wf.forward(llm, { documentText });
console.log(String(wf)); // render back to the same dialect
```

Dialect:
- `%%ax nodeId: <signature>` comment directives carry node contracts (mermaid renderers ignore them); the full string-signature grammar applies (`?` optional on the name, constraint bags, `object{ ... }`).
- Data auto-wires by field name: each node input binds to the nearest upstream node that outputs that field; a field no node produces becomes a flow input.
- A diamond `nodeId{field}` names a decision field. Every value-labeled edge is guarded, even a lone forward edge; leave it unlabeled for unconditional continuation. Boolean labels match `true`/`false`, class labels match their choice, and decision evidence uses its `.value`. An unmatched outcome runs no arm. A skipped terminal supplies no field; type guarded terminal outputs as optional if they may be absent.
- Use `(evidence, refusal return)` on the decision and `-->|refused|` for an explicit refusal route. A value-labeled back-edge (`-->|fail, max 3|`) is feedback; when still failing at the cap it stops unless there is an `-->|exhausted|` route. A named `while` back-edge (`-->|while cond, max N|`) uses a bound host predicate.

Render options and bindings:
- `wf.toString({ direction: 'LR' })` when you need render options; bare `String(wf)` uses defaults (`flowchart TD`).
- `bindings` supplies closures the dialect can't inline: `{ nodes: { normalize: (s) => ({...}) }, conditions: { keepGoing: (s) => ... } }` for map steps and conditions. Use `bindings.options` for flow defaults such as `decisionModel`.
- For revision, declare optional inputs on the loop target and bind them to outputs within that loop, for example `{ carry: { draft: { prior: 'draft.draftText', note: 'review.editorNote' } } }`. The first pass omits them; later passes receive the previous draft and review evidence.

### Flow Gallery

Every diagram below compiles with `flow(text)` as written (the while loop additionally needs its `conditions` binding).

These are generic topology examples, not whole-flow Jev contracts. A class always selects an offered label; host applicability and uncertainty gates must decide whether that branch may proceed. Names such as `send` and `publish` neither perform nor authorize external effects: any real effect needs separate host authorization and current authoritative facts.

Linear pipeline — three nodes auto-wired by field name:

```text
flowchart TD
  %%ax extract: contractText:string -> parties:string[], effectiveDate?:string(format date)
  %%ax summarize: contractText:string, parties:string[] -> summaryText:string(max 300)
  %%ax redline: summaryText:string -> riskNotes:string(item "one risk")[]

  extract --> summarize --> redline
```

Decision branch — a class diamond routes to per-branch responders, then re-joins:

```text
flowchart TD
  %%ax classify: requestText:string -> routeClass:class "support, sales"
  %%ax supportReply: requestText:string -> replyText:string(max 300)
  %%ax salesReply: requestText:string -> replyText:string(max 300)
  %%ax send: replyText:string -> deliveredReply:string

  classify{routeClass}
  classify -->|support| supportReply
  classify -->|sales| salesReply
  supportReply --> send
  salesReply --> send
```

Retry loop — a reviewer sends drafts back with a capped revise edge:

```text
flowchart TD
  %%ax draft: briefText:string -> articleText:string(max 800)
  %%ax review: articleText:string -> verdict:class "publish, revise", editorNote?:string
  %%ax publish: articleText:string, editorNote?:string -> finalPost:string

  draft --> review{verdict}
  review -->|publish| publish
  review -->|revise, max 2| draft
```

Fan-out / fan-in — two perspectives run in parallel, then a judge joins them:

```text
flowchart TD
  %%ax outline: topicText:string -> questionText:string
  %%ax proponent: questionText:string -> proArgument:string
  %%ax skeptic: questionText:string -> conArgument:string
  %%ax judge: proArgument:string, conArgument:string -> verdictSummary:string

  outline --> proponent & skeptic
  proponent & skeptic --> judge
```

While loop — repeat until a host-owned condition says stop (`flow(text, { conditions: { keepPolishing } })`):

```text
flowchart TD
  %%ax polish: draftText:string -> polishedText:string
  %%ax grade: polishedText:string -> qualityScore:number(min 0, max 1)

  polish --> grade
  grade -->|while keepPolishing, max 5| polish
```

Three-way branch and re-join — triage routes to one of three handlers before delivery:

```text
flowchart TD
  %%ax triage: ticketText:string -> ticketClass:class "bug, billing, question"
  %%ax bugHandler: ticketText:string -> replyText:string(max 300)
  %%ax billingHandler: ticketText:string -> replyText:string(max 300)
  %%ax questionHandler: ticketText:string -> replyText:string(max 300)
  %%ax send: replyText:string -> deliveredReply:string

  triage{ticketClass}
  triage -->|bug| bugHandler
  triage -->|billing| billingHandler
  triage -->|question| questionHandler
  bugHandler --> send
  billingHandler --> send
  questionHandler --> send
```

Judge panel — three independent drafts fan out, then converge on one verdict:

```text
flowchart TD
  %%ax outline: topicText:string -> outlineText:string
  %%ax draftA: outlineText:string -> draftAText:string
  %%ax draftB: outlineText:string -> draftBText:string
  %%ax draftC: outlineText:string -> draftCText:string
  %%ax judge: draftAText:string, draftBText:string, draftCText:string -> verdictText:string

  outline --> draftA & draftB & draftC
  draftA & draftB & draftC --> judge
```

Escalation ladder — topology only: the second answer is another candidate, not verified success. Before release or any separately authorized effect, verify the fallback against its named source in a later request; negative or uncertain verification remains rejected/held, and operational errors remain failures. The direct `l2Answer --> send` edge below omits that required application gate. See [General decision patterns](typesafe.md#general-decision-patterns) and `39-decision-patterns/verify-escalate` in [39 decision patterns](../examples/39-decision-patterns.ts).

```text
flowchart TD
  %%ax l1Answer: ticketText:string -> answerText:string
  %%ax qualityGate: answerText:string -> verdict:class "pass, escalate"
  %%ax l2Answer: ticketText:string -> answerText:string
  %%ax send: answerText:string -> deliveredAnswer:string

  l1Answer --> qualityGate{verdict}
  qualityGate -->|pass| send
  qualityGate -->|escalate| l2Answer --> send
```

Itinerary planner — rich contracts stay attached to a simple linear graph:

```text
flowchart TD
  %%ax parse: requestText:string -> destinationName:string, stayWindow:dateRange, travelerCount:number(min 1, max 12), budgetUsd?:number(min 0)
  %%ax plan: destinationName:string, stayWindow:dateRange, travelerCount:number, budgetUsd?:number -> itineraryItems:object{ dayNumber:number(min 1), activityText:string }[]
  %%ax price: itineraryItems:object{ dayNumber:number, activityText:string }[], travelerCount:number -> estimatedTotalUsd:number(min 0), bookingNotes?:string(max 300)

  parse --> plan --> price
```

Fan-out with capped revision — two sections join, then review can send the assembly back twice:

```text
flowchart TD
  %%ax outline: briefText:string -> outlineText:string
  %%ax sectionA: outlineText:string -> sectionAText:string
  %%ax sectionB: outlineText:string -> sectionBText:string
  %%ax assemble: sectionAText:string, sectionBText:string -> articleText:string
  %%ax review: articleText:string -> verdict:class "approve, revise", reviewNote?:string
  %%ax publish: articleText:string, reviewNote?:string -> publishedArticle:string

  outline --> sectionA & sectionB
  sectionA & sectionB --> assemble --> review{verdict}
  review -->|approve| publish
  review -->|revise, max 2| assemble
```

## Execution search

- **Replay pure policy, evaluate changed execution.** `axFlowPolicy(version, decide)` takes a synchronous, side-effect-free rule. `record(id, input)` snapshots the evidence you supply and its route. A new rule's `replay(records)` reports changed IDs and `covered` unchanged routes without running a flow or provider. Changed routes have unknown downstream outcomes. Run fresh evaluation when prompts, demos, models or context change.
- **Compare named services at one path.** `axCompareFlowModels(wf, { ai, path, candidates, examples, score, price, accept })` runs each named service on held-out `{ id, input, label }` cases at a path like `root/triage`. Return `correct` and `resolved` from `score(output, label, report)`; add task metrics such as `missedIncident` as needed. Provide actual usage prices and hard coverage/quality limits in `accept`. Pins take precedence; no observed candidate execution at the path rejects. Results sort eligible first, then cost per resolution and p95 latency. Nothing is deployed.
- **Search and validate before applying.** `optimize(wf, { ai, revision, models, decisionModels, examples, validationExamples, metric, objective, constraints, budget, replaySafe: true })` tries named assignments and supported strategies. Use disjoint selection and held-out `{ input, expected? }` sets and a 0–1 `metric(prediction, example, reports)`. Set `constraints.minQuality`; optionally limit regression, latency and cost. Minimize mean `'tokens'`, mean `'cost'` (supply `price(report)`), or p95 `'latency'`. `budget.maxEvaluations` counts program executions, including baseline, held-out runs and escalation, not model calls. For already measured scores, `axSelectExecution` filters on matched coverage and constraints; a negative `index` keeps the original.
- **Isolate effects and constrain paths.** Use pure fixtures, simulated sinks or resettable/read-only tools before declaring `replaySafe: true`; provide `createProgram(input)` for fresh stateful evaluation instances. Restrict candidates with `paths` and require mandatory operations with `constraints.requiredPaths`. Pins remain fixed; inspect actually observed paths. Optional `rewrites: { fuse, split, omitOptional }` are for supported signature-defined generator chains with a public signature, `executeFields` wiring and `returnsNode`. Name only optional inputs for omission; keep opaque callbacks, tools and required effects outside rewrites.
- **Route before execution.** Numeric `features(input)` can fit a threshold router; missing or out-of-range values use the original. With one `decisionModel`, `routing: { path, query, when, minProbability }` asks trusted questions keyed by allowed model names about `query(input)`. Only answered positives compete; a unique highest probability wins. A tie for first or no match keeps the original. This chooses a model for one unpinned path, not a branch or permission.
- **Check before release.** `verification: { evidence, checks, minProbability, onFailure: 'reject' }` requires every [check](typesafe.md#batch-decision-helpers) on `evidence(input, output)` to pass. For repeatable work only, `onFailure: 'escalate', replaySafe: true` allows one run of the original, subject to the same verification. A separate `escalation: { replaySafe: true, accept }` tests the candidate deterministically before verification and falls back to the original on rejection. Operational errors propagate. Verification, a guarded candidate or required paths produce one final stream update on success. No check rolls back earlier effects.
- **Deploy a versioned artifact, not a mutation.** Inspect trials, held-out scores and `validationReason`; only `status: 'recommended'` supplies a plan. Save the versioned JSON separately from credentials and evaluation data, then call `axApplyExecutionPlan(wf, plan, bindings)` with the matching revision, named services and configured features/guards. Bump the revision when opaque code, tools, model bindings or guards change. The wrapper leaves the original untouched; use the original or the previous compatible artifact to roll back.

## Generated Flow SDKs

Python, Go, Java, C++ and Rust expose these AxIR contracts. Use the target SDK's names and callback signatures, not the TypeScript builder syntax.

- **Public data.** Declare a signature. Core projects nested objects to declared fields and validates inputs, outputs and cached results. Pass the generator to the step; bind named inputs to state paths. Use explicit carry bindings for values that must reach the next loop iteration.
- **Lists.** Specify a collection path, an opaque item ID field and item-relative input paths such as `body` or `meta.title`. Core validates all IDs before invoking the node. Results are `{ id, output }` pairs in input order, even with bounded concurrency. Progress paths include the escaped ID; escaping does not redact it.
- **Progress and delivery.** Read the run report for run ID, status, duration, progress events and usage. Owned workers deliver progress in plan order when the group joins, not necessarily in wall-clock order. Bind the final generator with `returnsNode` for field deltas; a general return projection emits one completed result.
- **Isolation.** Each AxGen invocation owns its conversation and traces, even in serial execution. The retained generator supplies the current configuration. Changing instructions, examples or demos invalidates its result and enclosing Flow results, including nested flows. Do not share cache keys across SDKs.
- **Parallel work.** Built-in clients and programs support owned workers. If a custom client or program lacks a worker factory, the entire group runs serially (`flow_parallel_fallback`). Each worker owns its client, program, pending calls, control path and cancellation scope. A failure preserves completed state, cancels active siblings and identifies unresolved work. Late results cannot change the run; neither failure nor disconnect replays work. Reconcile effects separately.
- **Policy replay.** Apply a synchronous rule to copies of recorded inputs to compare routes, not outcomes. To compare models, run explicit candidates on held-out cases with host scoring, pricing and acceptance rules. Candidate evaluation bypasses the application result cache.

### Generated execution search

Use the [execution search](#execution-search) evaluation design: isolated replay-safe runs, disjoint search and validation sets, a 0–1 metric, named models, a revision and a budget counting executions, not model calls. Include baseline, validation, escalation and decision-service costs. For [agent plans](agent-optimize.md#generated-agent-plans), start from the agent's execution flow.

| SDK | Search entry point |
| --- | --- |
| Python, Java | `optimize(program, options)` with `ai` in options |
| Go | `OptimizeExecution(ctx, program, client, options)` |
| C++ | `optimize_execution(program, client, options)` |
| Rust | `optimize_execution(&mut flow, &mut client, options, metric, price, callbacks)` |

- For one call, bind absolute paths in `nodeModels` to model names or router keys, not TypeScript service objects. Explicit models take precedence over `nodeDecisionModels` for compatible generators. Search respects pins and `constraints.requiredPaths`; explicitly allow only supported declarative rewrites (fuse, split, omit optional inputs). A fitted numeric router falls back to the original outside its training range.
- Bind `decisionModel` locally for routing or verification. Ask `when` questions together on `query(input)` for one path; ties, refusals or no passing match retain the original. Verify only selected evidence (`evidence({input, output})` in Core notation). Both thresholds default to `0.5`. Reject unless all checks pass, or permit one replay-safe escalation to the original and verify it too. Guarded streams deliver only the accepted result.
- Save only a `recommended` plan. Pass its JSON as `executionPlan` to forward or streaming forward with local `executionBindings` for the matching revision, named models, decision service, callbacks and guards. The plan fingerprints criteria and thresholds; Ax checks graph, signature, revision, paths and bindings on use. Change the revision for opaque behavior changes. Do not assume TypeScript artifacts or application wrappers transfer.

## Examples

Local executable contracts: [`16-flow`](../examples/16-flow.ts), cases `typesafe-rubric-score`, `serial-contracts`, `node-turn-contracts`, `branch-boundaries`, `parallel-merge`, `map-reduce`, `async-parallel-map`, `bounded-state-loops`, `program-cache`, `execution-guard-before-cache`, `automatic-session-control`, `mermaid-roundtrip`, `mermaid-guarded-decision`, `automatic-planning`, and `opentelemetry-lifecycle`.

For measured selection with an effect gate, see [`24-agent-optimize/execution-receipt-gate`](../examples/24-agent-optimize.ts). For service balancing rather than workflow search, see [AI services](ai.md).

## Event-Triggered Flows

An AxFlow is an `AxProgrammable` event target. The runtime maps an event into
the Flow's typed initial state and propagates `eventContext`, cancellation, and
idempotency metadata to every node. Abandoned branches still use normal Flow
cancellation semantics.

Task-backed MCP tools called by a Flow node register a continuation on the
shared event context. `axMCPEventRoutes` observes progress and resumes the Flow
on input-required or terminal task notifications.

For resource-driven wake, discover the endpoint with `inspectCatalog()` and
give `AxMCPEventSource` an explicit `resourceSubscriptions` policy. Managed
subscriptions reconcile list changes and reconnect separately from the Flow;
subscription alone never starts or resumes a Flow.

UCP lifecycle webhooks use the same continuation boundary through
`AxUCPWebhookEventSource`. Correlate on `ucp.checkout` or `ucp.order` only after
the signed request has been verified and mapped to application identity.

Use `eventTarget('id').program(flow).wakeInput(...).resumeInput(...)` when wake
and resume events have different shapes. Segment-safe `eventPath` mappings are
validated against the Flow signature before any node executes; a declarative
`.waitFor(kind, path)` creates the owned continuation consumed by the resume
route.

Reusable `eventInput()` plans are the preferred callback-free boundary.
Callback `mapInput` is normalized against the Flow signature before any node
runs. In generated hosts, immediate publications dispatch inline; the host uses
`nextDueAt()` and `runDue()` for delayed retries, debounce, and continuation
expiry.

## Automatic sessions (TypeScript)

Pass `{ control: runControl() }` to `forward()`. Each node receives its own `root/<nodeName>` scope and conversation. Target that path to restrict an update; root updates also apply to future nodes. Completed nodes are not rerun and controller-attached runs bypass result caching.

The standalone [automatic-session control case](../examples/16-flow.ts) verifies node-targeted versus root updates, separate conversations, completed-node preservation, cache bypass and session cleanup. Its provider-session events are explicit fixtures, not live transport or model-compliance qualification.


Runnable TypeScript examples under `src/examples/typescript/flows/`:

- `astra-parallel-tools.ts`: independent background lookups with isolated node results and automatic parallel scheduling.
- `astra-targeted-control.ts`: steering and reasoning changes scoped to a review node, preserving the completed baseline.
- `astra-cancel-pending.ts`: cancellation while both branches have host tools pending; the example verifies rejection rather than successful completion.

Deterministic coverage lives in `src/ax/flow/flow.sessions.test.ts`, including both automatic and explicit parallel execution, delayed results, active/future root updates, targeted updates, cache bypass, cancellation, and chat-only provider fallback. These session examples and tests are TypeScript-only.

For [generated workers](#generated-flow-sdks), controllers reach active and future matching descendants without rerunning completed nodes. Controlled runs bypass result caching, not provider prompt caching.
