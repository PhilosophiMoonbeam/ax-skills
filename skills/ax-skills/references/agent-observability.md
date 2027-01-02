# AxAgent Observability

Use for execution admission, runtime visibility, usage accounting, progress, callbacks, logs, and traces in `@ax-llm/ax`. Source API snapshot: 25.6.19. See [agent authoring](agent.md), [RLM execution and replay](agent-rlm.md), and [memory and skills](agent-memory-skills.md).

## Choose the smallest hook

| Need | Surface |
| --- | --- |
| Allow or deny work before it starts | [`axGlobals.beforeExecution`](#global-execution-guard) |
| Development prompt/runtime trace | `debug: true` |
| Structured per-turn submitted code, runtime result, observation/replay output, provider thoughts, actor stage | `actorTurnCallback` |
| Context selection, relevance hints, prompt pressure, and compaction | [`onContextEvent`](#context-event-observability) |
| Planned stages, actual paths, skips, duration and run usage | [`getExecutionPlan`, `onProgress`, `onRun`](#stage-progress-and-run-reports) |
| Actor-emitted real-time task progress | `agentStatusCallback` |
| Calls that reach a host runtime binding, before handler execution | `onFunctionCall` |
| Model prompts/responses after a run | `getChatLog()` |
| Route or label an individual model call by stage | [`AxAIServiceOptions.stageIdentity`](#stage-identity) |
| Capture a stage model reply, its prompt, and its verdict | [`onTurnRecord`](#turn-records) |
| Centralized chat/embedding usage across APIs, users, agents, services | `axGlobals.onUsage` with `usageContext` |
| Compare policy attempts in a TypeScript environment | [`diagnostics: true` and `ctx.runOptions`](#environment-diagnostics) |
| Actor/responder token usage | `getUsage()`, `resetUsage()` |
| Context/task stage usage | `getStagedUsage()` |
| Ax program traces | `getTraces()` |

Add multiple hooks only when each output stream is needed. In particular, combine `debug: true` and `actorTurnCallback` only for both unstructured prompt/runtime visibility and structured telemetry. Do not scrape prompts or action logs when a callback exposes the data. Enable `showThoughts` only for needed provider-supported thought diagnostics; these are optional provider-returned fields, not guaranteed thoughts elicited by the callback.

## Global runtime defaults

```typescript
import { axGlobals, axCreateDefaultColorLogger } from '@ax-llm/ax';
import { metrics, trace } from '@opentelemetry/api';

axGlobals.rateLimiter = async (next, info) => next();
axGlobals.tracer = trace.getTracer('agent-app');
axGlobals.meter = metrics.getMeter('agent-app');
axGlobals.debug = true;
axGlobals.logger = axCreateDefaultColorLogger();
axGlobals.onUsage = (event) => usageQueue.enqueue(event);
```

Each run snapshots the limiter, tracer, and meter globals. Forward-scoped `rateLimiter`, `tracer`, or `meter` overrides agent defaults, child-generator defaults, service hooks, and globals for that invocation. Ax propagates it through distiller, executor, responder, repeated actor turns, citation repair, built-in `llmQuery`, context-map work, checkpoint/tombstone summaries, and other direct internal model calls without mutating child programs or leaking between concurrent runs. Ax reads `beforeExecution` when it checks an operation and `onUsage` when it emits usage.

The limiter wraps model execution; its failures propagate. Tracer, meter, and usage-observer failures are fail-open. Runtime-hook spans contain metadata only, never prompts, outputs, tool arguments, or results, and preserve agent → internal AxGen → provider/tool parentage. External meter instruments neither replace nor derive from balancer-local `getMetrics()` snapshots. Use agent callbacks for structured turn events rather than spans/metrics.

## Global execution guard

In TypeScript, register `axGlobals.beforeExecution` once at application startup. There is no guard by default. Ax awaits the `AxBeforeExecution` callback: return `true` or `void` to allow, or return `false`, throw, or reject to deny with `AxExecutionDeniedError`. A thrown or rejected value is preserved as `error.cause`. In tests, save the previous hook and restore it in `finally`; do not swap the process-wide hook per request.

| `operation` | Check boundary and available metadata |
| --- | --- |
| `gen`, `agent`, `flow` | Program entry, before result-cache lookup, steps, or tools for that invocation. Includes `programId`, not a resolved provider or model. Gen and Agent report `streaming`; Flow omits it. |
| `chat`, `embed` | Standard AI base methods, after provider/model resolution and before transport. Includes `provider`, `model`, and `streaming` (`false` for embed). |
| `speak`, `transcribe` | Standard AI base methods, before dispatch to a supported implementation. Includes `provider`; `model` is set only if the request names one. No `streaming` flag. |

`AxBeforeExecutionEvent` is metadata only. Ax shallow-freezes the event, a copy of its `context` (empty when no attribution is set), and a copy of `context.attributes` when present. `executionPath` is optional: supply it in run options or use the path set by a composed call. `programId` is not a request ID. Caller-supplied IDs such as `requestId` and `runId` belong in `context`; there are no provider response IDs at this boundary. Never put prompts, outputs, tool payloads, or secrets in attribution.

- **Nested work and streams.** An allowed outer program does not authorize nested programs or model calls. Each reached boundary checks again; a cache hit still needs program approval but skips work behind the hit. Gen, Agent, and Flow `streamingForward()` check when iteration begins, not when the iterator is created. Agent streams only its responder; Flow delegates to `forward()` and emits one final delta. A standard streaming `chat()` checks before opening the stream, not per chunk. See [Native OpenAI sessions](ai.md#native-openai-sessions) for checks on session response requests and steering.
- **Attribution precedence.** For a checked operation the selected AI service's `usageContext` is the low-priority default, then program construction options, then run options. Later top-level fields win; `attributes` merges by key, with later values winning for duplicate keys. Direct base methods merge service defaults with their call options. Attribute requests using authenticated server identity, not user-provided IDs or model arguments. Keep result caches scoped to the applicable tenant, user, and policy; the guard does not partition the cache.
- **Flow and agent propagation.** Flow merges factory and forward context, then overlays `.execute(..., { options: { usageContext } })` for that node. A built-in child program treats this merged context as its run options, over its own constructor defaults; a node AI override supplies that service's defaults. Agent passes run attribution through distiller, executor, and responder work. Built-in `llmQuery` merges parent context with recursion options, and agent-managed context-map upkeep receives the run context and path.
- **Tool handlers and wrappers.** Agent runtime tool handlers receive program/run attribution in `extra?.usageContext`, not the service-enriched guard context. AxGen's built-in dispatcher passes `usageContext` from its dispatch options to handlers that accept the extra argument. `AxFlow.toFunction()` uses `extra.ai` without forwarding `extra.usageContext`. Bind trusted attribution in host code and pass it explicitly to any further calls that a handler makes. See [generator dispatch](https://github.com/ax-llm/ax/blob/25.6.6/src/ax/dsp/functions.ts) and the [Flow wrapper](https://github.com/ax-llm/ax/blob/25.6.6/src/ax/flow/flow.ts).
- **Scope.** Service checks cover the standard Ax base methods, not an arbitrary `AxAIService` implementation or every dedicated provider API. Check the actual route, including wrappers and provider-specific sessions. There is no `tool` operation: enforce authorization and idempotency at the host tool boundary. Use the guard for admission, `rateLimiter` for model-execution scheduling, and [`onUsage`](#centralized-usage-observer) for non-awaited, fail-open, post-use telemetry. Counting guard calls is not a hard per-retry request or billing tally.
- **Denial.** Treat `AxExecutionDeniedError` as a local policy decision, not a reason to retry or switch providers. Ordinary AxGen and balancer retries do not classify it as transient. Do not assume every wrapper surfaces it unmodified: the agent can discard failures in best-effort context-map upkeep, and the AI router's already-entered media fallback loop catches errors from fallback candidates, including a denial. A denial protects the operation it blocks; it does not undo earlier or concurrent work.

**Batch audio scope.** The base `speak` and `transcribe` checks cover Gemini batch methods, not every provider exposing those methods. OpenAI Chat and the supported OpenAI-compatible Chat implementations override the base route; Meta Muse Voice batch transcription also requires host admission. Authenticate and authorize unguarded audio requests in the host before dispatch. A Gen or Agent entry check does not separately admit preprocessing transcription or output synthesis. See [batch audio admission](audio.md#batch-audio-admission) for exact routes and the distinction from realtime turns.

For example, require identity on covered operations and set the feature once on the generator. Supply `auth` from authenticated server middleware; this check verifies attribution is present, not that an identity was authenticated.

```typescript
import { ax, axGlobals, type AxAIService } from '@ax-llm/ax';

const support = ax('question:string -> answer:string', {
  usageContext: { feature: 'support' },
});

axGlobals.beforeExecution = ({ context }) =>
  Boolean(context.tenantId && context.userId);

function runSupport(
  llm: AxAIService,
  question: string,
  auth: { tenantId: string; userId: string },
  requestId: string,
) {
  return support.forward(llm, { question }, {
    usageContext: { tenantId: auth.tenantId, userId: auth.userId, requestId },
  });
}
```

Local TypeScript cases: [`15-observability/attributed-execution-guard`](../examples/15-observability.ts) and [`16-flow/execution-guard-before-cache`](../examples/16-flow.ts). See the [TypeScript guard implementation](https://github.com/ax-llm/ax/blob/25.6.6/src/ax/ai/executionGuard.ts).

The generated bindings also expose a process-wide, attributed execution guard. Set it at application startup; use the same setter to clear it. The TypeScript cases above do not exercise the generated bindings or establish provider-route parity.

| Binding | Setter | Clear |
| --- | --- | --- |
| [Python](https://github.com/ax-llm/ax/blob/25.6.6/packages/python/axllm/__init__.py) | `set_before_execution` | `set_before_execution(None)` |
| [C++](https://github.com/ax-llm/ax/blob/25.6.6/packages/cpp/axllm/axllm.hpp) | `axllm::set_before_execution` | `axllm::set_before_execution({})` |
| [Rust](https://github.com/ax-llm/ax/blob/25.6.6/packages/rust/src/lib.rs) | `set_before_execution` | `set_before_execution(None)` |
| [Go](https://github.com/ax-llm/ax/blob/25.6.6/packages/go/axllm.go) | `axllm.SetBeforeExecution` | `axllm.SetBeforeExecution(nil)` |
| [Java](https://github.com/ax-llm/ax/blob/25.6.6/packages/java/dev/axllm/ax/AxGlobals.java) | `AxGlobals.setBeforeExecution` | `AxGlobals.setBeforeExecution(null)` |

## Centralized usage observer

Use the process-wide observer for application accounting across agents, routes, tenants, and users; keep `getUsage()` for one agent instance after a run, not as the centralized source of truth across shared agents or processes.

```typescript
import { axGlobals } from '@ax-llm/ax';

axGlobals.onUsage = (event) => {
  usageQueue.enqueue(event); // Enqueue synchronously and return immediately.
};

await supportAgent.forward(
  llm,
  { query: request.body.query },
  {
    usageContext: {
      tenantId: auth.tenantId,
      userId: auth.userId,
      requestId: request.id,
      runId: crypto.randomUUID(),
      feature: 'support-chat',
      attributes: { environment: 'production' },
    },
  }
);
```

- One immutable normalized event is emitted per completed chat or embedding call reporting provider usage. Fully consumed streams emit once; unconsumed/cancelled streams may not emit.
- Events include `operation`, `ai`, `model`, normalized `tokens`, `streaming`, optional `context`, and available session/remote request IDs. See [AI services](ai.md) for direct calls and the complete event shape.
- Put stable application/environment attribution in service-level `usageContext`; tenant, user, request, run, and feature attribution belongs in per-call/per-forward context. See the [guard's attribution rules](#global-execution-guard) for merge precedence.
- Ax does not await the best-effort observer and ignores its failures. Enqueue synchronously; persist/aggregate out of band. Never perform database or network work inline.
- Registration is process-wide; reassignment replaces the observer. In tests restore the previous observer in `finally`; set `axGlobals.onUsage = undefined` to clear it when appropriate.
- Multi-process/serverless accounting requires a shared durable pipeline, not an in-memory application-wide total. The best-effort observer is not itself a durable ledger or provider billing reconciliation; missing events do not prove zero provider cost.
- Keep identifiers opaque and attributes low-cardinality; exclude prompts, responses, secrets, and sensitive payloads.
- Token events do not estimate currency cost; apply a versioned provider/model pricing table downstream.

## Environment diagnostics

In a TypeScript [paired comparison](train.md#compare-policies-on-the-same-cases), enable `diagnostics: true` and forward **both** parts of the policy's `ctx.runOptions`. For example, with an attempt-local agent and authenticated application attribution:

```typescript
return assistant.forward(llm, ctx.input, {
  ...ctx.runOptions,
  usageContext: { ...trustedAttribution, ...ctx.runOptions.usageContext },
});
```

- `onTurnRecord` supplies the recorded turns, correction count and execution errors. The environment's `usageContext.runId` correlates instrumented model calls, retries and tool outcomes while that attempt runs. Passing only `ctx.onTurnRecord`, replacing the ID or dropping it in a wrapper loses metering. Preserve trusted tenant/user attribution separately; the ID neither authorizes work nor isolates state.
- The [attempt meter](https://github.com/ax-llm/ax/blob/25.6.19/src/ax/util/runDiagnostics.ts) closes before verification. `modelCalls` is `null` without metered calls; `tokens` is `null` without complete totals. Recorded-turn usage can differ. A pre-dispatch `toolRejections` count is separate from dispatched `toolCalls`; `toolInterrupted` counts dispatches without a recorded completion or failure. None proves whether an effect committed.
- Diagnostics do not require or replace `axGlobals.onUsage`. Use the observer for attributed, reported provider usage across calls, not to reconstruct an attempt's execution or bill.

## Stage progress and run reports

Inspect the [stage plan](agent.md#stage-execution-in-typescript) before a run. In TypeScript, pass `onProgress` and/or `onRun` to `forward` or `streamingForward`:

- `onProgress(event)` reports path transitions, not actor-authored status messages. `path` and `status` identify the event; `route`, `model`, `turn`, `durationMs` and `tokens` are optional. A direct answer reports `root/executor` as `skipped`, not `completed`.
- `onRun(report)` receives the `AxFlowRunReport`: `runId`, `status`, `durationMs`, `events` and `usage`. Capture it in the callback. A report can have a generated ID even when `stageIdentity.runId` is absent; supply `usageContext.runId` to correlate across hooks. Closing a stream during responder output reports the responder and run as `aborted`, not a completed answer.
- These are execution metadata, not prompts, per-retry records or tool receipts. Use [turn records](#turn-records) for replies and [agent optimization](agent-optimize.md) to compare plans. See [`09-agents/direct-response`](../examples/09-agents.ts).

[Generated agents](agent.md#generated-stage-plans) expose stage progress and a final report for direct calls in either delivery mode. Read the latest report before reuse for stage outcomes, elapsed time and run usage. Early stream stop reports an aborted responder and run. Python, Rust and C++ use `get_execution_plan` / `get_last_run_report`, Go uses `GetExecutionPlan` / `GetLastRunReport`, and Java uses `getExecutionPlan` / `getLastRunReport`. TypeScript uses the callback, not a report getter.

## Stage identity

Read `options.stageIdentity` in an `AxAIService.chat(request, options)` wrapper. The complete `AxStageIdentity` is available on the call before any reply or execution. Use it to route to a model or training policy, label metrics, or correlate requests with records without inspecting prompts. Pass the call options through when delegating.

| Field | Meaning |
| --- | --- |
| `agentId` | Agent execution path, normally `root` at top level. A composed path can include a Flow node or child invocation. Ax removes the stage's final path segment. |
| `stage` | Pipeline role: `distiller`, `executor`, `responder`, or `summarizer`. This is not a chat message role. |
| `componentId` | Trace component, `agent.stage.<stage>`. It is shared by agents running that stage. |
| `turn` | Zero-based stage turn. Model retries within a turn share the identity; a new actor iteration advances it. `summarizer` counts summary invocations across the agent run. |
| `runId` | `usageContext.runId`, if set for the run. Ax does not generate it here. |

Ax sets the identity per call. A child agent derives its own identity from its own path; it does not inherit the parent's stage. An agent inside a Flow likewise keeps its own stages rather than taking the Flow node name. Treat identity as a grouping key, not as a unique request or attempt ID.

The `summarizer` stage covers model calls for trajectory compression and resolved-error tombstones. This includes the model-backed trajectory portion of checkpoint generation, not deterministic checkpoint assembly, fallback text, or checkpoint lifecycle events. Built-in `llmQuery`, context-map upkeep, and playbook learning are unstaged helpers; host tool dispatch is not a stage model call.

`stageIdentity` is per-call options metadata, not a provider request field or an `AxUsageEvent` field. A chat wrapper sees dispatch even when no reply or usage follows. Use [`axGlobals.onUsage`](#centralized-usage-observer) for normalized completed-call usage and `usageContext` for application attribution. `getStagedUsage()` instead groups instance usage into `ctx` and `task`.

## Turn records

Pass `onTurnRecord` to `forward()` or `streamingForward()`. Within each stage invocation, Ax emits `AxTurnRecord`s in model-call order once it knows the verdict and any execution. Retry requests can precede delivery of their records. Ax awaits the callback; a throw or rejection stops the foreground run without undoing earlier work. Model-backed tombstones run in the background: their records can arrive out of order relative to other stages, and a callback failure there is non-fatal. Register a callback on a child forward to capture that child's records; the parent hook does not automatically record tool-invoked children.

```typescript
import type { AxTurnRecord } from '@ax-llm/ax';

const records: Readonly<AxTurnRecord>[] = [];
await analyst.forward(llm, input, {
  usageContext: { runId },
  onTurnRecord: (record) => {
    records.push(record);
  },
});
```

- **Request and reply.** `identity` is the call's stage identity. `messages` captures the prompt at the Ax chat boundary, before provider serialization and without Ax's remembered assistant `finishReason`. `functions`, `responseFormat`, and `outputContract` describe the request. `reply` is the first sample's text, with native `functionCalls` separate. `usage` is optional reported token usage.
- **Refusal and retry.** `accepted: false` means Ax did not take the reply as valid for that step. For a validation retry, `correction` contains the feedback added to the retry prompt. A terminal validation refusal still has a record, but no `correction`. Actor code-policy refusals, such as multiple fenced blocks, record the policy feedback without `execution`; another actor iteration can follow. A request that fails before the recorder receives a chat response produces no record. An opened stream can leave a partial or empty reply. Covered replies can still be reported on a failed run; unstaged helper calls are not recorded.
- **Execution.** The accepted code-stage reply can carry `execution: { code, output, isError }`. `output` is shaped replay feedback, not raw stdout or a full tool trace. A runtime error is still an accepted reply with `execution.isError: true`. Do not infer task success from acceptance or replay output.
- **Native calls, UI, and cutoff.** An accepted native function step can have no actor `execution`; `functionCalls` describes what the model requested, not handler outcomes or UI events. A cutoff can be recorded as unaccepted without validation `correction` or actor execution, and a reask can keep the same identity. Non-streaming native function dispatch can precede the cutoff check. Neither refusal nor a missing execution field proves that nothing happened. Use [runtime function observation](#runtime-function-calls) or the [event runtime](event-runtime.md) for their respective events. See [RLM cutoff recovery](agent-rlm.md#actor-output-cutoff-versus-runtime-replay-truncation).
- **Privacy.** Raw prompts, replies, tool arguments, and replay feedback can expose private inputs, retrieved material, and prior outputs. `excludeContentFromTrace` does not redact records. Restrict access and retention; redact or exclude sensitive data before export. These records describe Ax request provenance, not a complete provider wire, transport, or billing ledger.

### Reply contracts

`agent.getReplyContract('executor' | 'distiller')` returns `language`, `codeFieldName`, `codeFieldTitle`, and `outputFields`; the default stage is `executor`. `AxAgent.replyContractFor(signature, config, stage)` reads the same contract from the supplied signature and config before a run. Use field names for JSON or function-argument replies and field titles for text replies. Do not hard-code a JavaScript field name for other runtimes. Permissive parsing can treat unlabelled text as code and report a runtime error rather than a format refusal.

[AxGen](gen.md) and [AxFlow](flow.md) also accept `onTurnRecord`. AxGen uses its `stage` label (default `gen` with recording), `gen.<stage>` as its component, and turn `0`; `gen.getReplyContract()` returns its output fields. AxFlow labels generator calls by node (`flow.node.<name>`), with a zero-based turn per node invocation. Use `flow.getNodeNames()` and `flow.getReplyContract(node)` for node contracts. Agent nodes retain agent identities.

See [training](train.md) for rollout and replay requirements, including when to use an append-only executor prompt. See [the offline stage and turn-record example](../examples/15-observability.ts), `15-observability/stage-turn-records`.

## Actor turn callback

`actorTurnCallback` provides structured telemetry for each actor turn: debug UIs, traces/analytics, supported internal thought diagnostics, and per-turn artifacts without scraping replay logs.

```typescript
actorTurnCallback?: (turn: {
  stage: 'distiller' | 'executor';
  turn: number;
  actionLogEntryCount: number;
  guidanceLogEntryCount: number;
  executorResult: Record<string, unknown>;
  code: string;
  result: unknown;
  output: string;
  isError: boolean;
  thought?: string;
  usage?: AxProgramUsage[];
  model?: string;
  chatLogMessages?: ReadonlyArray<{ role: string; content: string }>;
}) => void | Promise<void>;
```

- `code` is normalized actor-generated JavaScript, not a record of executed statements; `stage` identifies distiller/executor. A pause can leave part of the submitted code unexecuted.
- `result` is the raw runtime return when available. On a pause it can be `undefined` or carry the runtime's pause value; it is not the last successful tool result. `output` is the processed action-log text, including bounded observations on a pause, not raw stdout. A recognized observation pause is not itself an error. Object replay preserves values shared by sibling keys or arrays, within its depth and size limits; ancestor back-references become `[Circular]`. See [shared-reference serialization](agent-rlm.md#shared-references-are-not-cycles) and the [serialization regression](../examples/32-executor-context.ts).
- `executorResult` is the full current-stage actor payload.
- `isError` marks execution paths treated as errors; `usage` covers this actor turn only. `model` is populated when explicitly set by `executorModelPolicy`.
- `thought` exists only if the underlying `AxGen` call enabled `showThoughts` and the provider returned that field.
- `chatLogMessages` is the raw turn ChatML conversation and is populated only when the callback is set.
- `actionLogEntryCount` and `guidanceLogEntryCount` are live sizes after turn processing, including resumed runs.
- The top-level callback is executor-owned, not an all-stage observer. Child agents in `functions: [...]` need their own callback for internal executor turns; parent `onFunctionCall` observes the parent-side child invocation.
- Unlike fail-open `onContextEvent`, runtime `onFunctionCall`, and global usage observation, `actorTurnCallback` is awaited without a failure guard. Catch telemetry-sink failures inside this callback if the run must continue. The [observer failure control](../examples/32-executor-context.ts) contrasts the two paths.

```typescript
const supportAgent = agent('query:string -> answer:string', {
  contextFields: ['query'],
  runtime,
  actorTurnCallback: ({
    stage, turn, actionLogEntryCount, guidanceLogEntryCount,
    code, result, output, thought, isError, usage, model,
  }) => {
    console.log({
      turn, stage, model, actionLogEntryCount, guidanceLogEntryCount,
      isError, code, rawResult: result, replayOutput: output, thought, usage,
    });
  },
  executorOptions: { model: 'gpt-5.4-mini', showThoughts: true },
});
```

## Context event observability

`onContextEvent` observes context management; it does not directly change model behavior.

| Event | Meaning/payload |
| --- | --- |
| `context_selection` | [Preload mode](agent-memory-skills.md#optional-context-selection): `stage`, `turn`, candidate count `candidates`, and preloaded IDs in `skills`, `memories`, `namespaces`, and `tools` (qualified names). `outcome`: `selected` loaded something; `unneeded` loaded nothing (including no approved item that fit); `unavailable` the attempt failed without a terminal error; `budget` no shared subquery slot was available. |
| `budget_check` | Character-based pressure before an actor turn; detailed metrics stay out of the actor prompt |
| `checkpoint_created`, `checkpoint_cleared` | Lifecycle, covered turns, reason |
| `tombstone_created` | Compact resolved-error summary creation |
| `action_compacted` | An action rendered in less space in replay; `stage`, action `turn`, `mode: 'distill' \| 'compact'`, `reason`, `originalChars`, `renderedChars`. `mode: 'compact'` with `reason: 'older_observation'` describes an older paused observation replayed as an excerpt, not tool-result deletion or a new call. |
| `relevance_ranking` | Local or decision-ranked hints, once per ranked domain per forward: `stage`, `domain: 'modules' \| 'skills' \| 'memories'`, `taskChars`, surfaced `shortlist: { id, score }[]`, and `suppressed` when the shortlist is empty |
| `field_auto_promoted` | Once per field/run when `autoUpgrade` keeps an oversized undeclared input runtime-only; `fieldName`, `originalChars`, `promptPreviewChars` (undefined if no inline preview was kept) |

Preload mode emits no selection event if there is no task text or no candidate. Cancellation and execution denial are not fallback outcomes. Selection events omit task text and bodies, but IDs may be sensitive. A `selected` event is not a dispatch or use record.

Join `relevance_ranking.shortlist` or `context_selection` IDs per run with `onLoadedSkills` / `onLoadedMemories` and separately with `onUsedSkills` / `onUsedMemories`. For tools, distinguish internal `discover` requests (`args.request`) from external `onFunctionCall` bindings and host receipts. None of these streams alone measures answer quality.

Prompt `contextPressure` is intentionally only `ok`, `watch`, or `critical` plus one short instruction. Character-based metrics are provider-neutral; read the callback rather than scraping actor prompts. Compaction events describe replay rendering, not a once-per-action audit log. `onContextEvent` is fail-open; do not treat it as a durable trace. See [RLM Context Policy Presets](agent-rlm.md#context-policy-presets) for behavior configuration.

See the [context event types](https://github.com/ax-llm/ax/blob/25.6.14/src/ax/agent/contextEvents.ts) and [actor turn implementation](https://github.com/ax-llm/ax/blob/25.6.14/src/ax/agent/agentInternal/actorLoopTurn.ts).

```typescript
const supportAgent = agent('query:string -> answer:string', {
  contextFields: ['query'],
  runtime,
  contextPolicy: { preset: 'checkpointed', budget: 'balanced' },
  onContextEvent: (event) => {
    if (event.kind === 'budget_check') {
      console.log(event.pressure, event.mutablePromptChars);
    }
  },
});

// Option type
onContextEvent?: (event: AxAgentContextEvent) => void | Promise<void>;
```

## Agent status callback

Set `agentStatusCallback` for real-time actor progress. It automatically exposes `reportSuccess(message)` and `reportFailure(message)` in the actor prompt and instructs the actor to update the user; actor JavaScript can call `await reportSuccess(message)` or `await reportFailure(message)`. These names become reserved runtime names. Child agents inherit the callback through RLM config.

```typescript
const supportAgent = agent('query:string -> answer:string', {
  contextFields: ['query'],
  runtime,
  agentStatusCallback: (message, status) => {
    console.log(`[${status}] ${message}`);
  },
});

// Option type
agentStatusCallback?: (
  message: string,
  status: 'success' | 'failed'
) => void | Promise<void>;
```

## Runtime function calls

Agent `onFunctionCall` observes host runtime calls before their handler executes. It is independent of DSP-layer `AxProgramForwardOptions.onFunctionCall`, which observes LLM tool calls and does not observe AxAgent's injected runtime functions.

```typescript
const supportAgent = agent('query:string -> answer:string', {
  contextFields: ['query'],
  runtime,
  functions: [helperAgent, lookupOrderTool],
  onFunctionCall: ({ name, qualifiedName, args, kind }) => {
    console.log(`[${kind}] ${qualifiedName}`, args);
  },
});

// Option type
onFunctionCall?: (call: {
  name: string;
  qualifiedName: string;
  args: Record<string, unknown>;
  kind: 'internal' | 'external';
}) => void | Promise<void>;
```

`name` is bare (`'lookupOrder'`); `qualifiedName` is actor-visible/namespaced (`'tools.lookupOrder'`) or equals `name` for unnamespaced globals. `args` is the resolved positional/named argument object. The source classifies caller-registered `functions` as `'external'` and agent-injected globals (child agents, `discover`, `recall`, `used`) as `'internal'`. Callback exceptions are swallowed and cannot break the actor loop. Do not use the DSP hook for runtime calls or let telemetry-hook failures break runs.

Compare turn `code` with `output` and observed calls to diagnose a pause. The observation gate blocks subsequent tool/child calls before dispatch, so their presence in submitted code does not count as a call. Paused replay omits submitted code and uses recorded call names where available. `onFunctionCall` alone does not prove success, a side effect, or complete telemetry. See the [runtime bindings](https://github.com/ax-llm/ax/blob/25.6.6/src/ax/agent/agentInternal/runtimeGlobals.ts) and [replay rendering](https://github.com/ax-llm/ax/blob/25.6.6/src/ax/agent/contextManager.ts).

## Chat logs, usage, and traces

AxAgent exposes actor and responder subprograms, but its reporting methods have different scopes. Usage aggregates, chat-log snapshots, and program traces are not interchangeable request ledgers. After a successful or interrupted run, correlate available records by provider request/response IDs rather than assuming every completed request appears in every instance view.

### `getChatLog()`

This returns a flat `AxChatLogEntry[]` instance view, not a guaranteed full history of all completed provider requests. The [coordinator](https://github.com/ax-llm/ax/blob/25.6.6/src/ax/agent/agentInternal/coordinator.ts) returns `pipelineFlow.getChatLog()` immediately when that snapshot is nonempty; only an empty flow log triggers reconstruction from distiller, executor, and responder program logs. `getTraces()` similarly prefers nonempty flow traces over stage-program fallback.

Each available entry represents a normalized model round trip and can contain sensitive prompts and responses. Optional `name` identifies its producing program; `stage`, when present, distinguishes `ctx` from `task`. Correlate `remoteRequestId` and `remoteId` with actual completed provider requests, then explicitly report requests missing from this view. A normal run can omit completed requests, including distiller requests; do not infer all-stage coverage from a nonempty log or require a fixed entry count. There is no public `getStagedChatLog()` in this SDK.

`outputContract` describes how the request was rendered, not how the model actually replied. Turn records and AxGen chat log entries use the same detection: `function` if the request forced or offered `__axOutput`, including alongside user tools; otherwise `json_schema` or `json_object` when requested; otherwise `text`. Match this contract when collecting training data.

The [observability example](../examples/15-observability.ts), `accounting-and-runtime-events`, checks actual request ownership for global usage events, compares staged token totals, and exports visible versus omitted log request IDs without exporting log payloads. This fixture demonstrates correlation, not a durable accounting guarantee. `excludeContentFromTrace` does not redact chat logs: the example verifies that a real private marker reaches the provider prompt but is absent from normalized usage events, and checks the marker in the distiller log only when that request is visible.

```typescript
const log = myAgent.getChatLog();
for (const entry of log) {
  console.log(entry.name, entry.model);
  for (const msg of entry.messages) {
    console.log(`[${msg.role}]`, msg.content);
  }
}

type AxChatLogMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string }
  | { role: 'tool'; name: string; content: string };

type AxChatLogEntry = {
  name?: string; // distiller, executor, responder
  model: string;
  messages: AxChatLogMessage[];
  remoteRequestId?: string;
  outputContract?: 'json_schema' | 'json_object' | 'function' | 'text';
  remoteId?: string;
  modelUsage?: AxProgramUsage;
  stage?: 'ctx' | 'task';
};
```

### Usage and trace access

TypeScript `getUsage()` splits actor/responder usage. `getStagedUsage()` splits pipeline stages: `ctx` has distiller actor usage; `task` has executor actor and responder usage. Reported [context decision](agent-memory-skills.md#optional-context-selection) usage belongs to the actor stage that made the decision, not the responder. Generated agent usage can expose a separate `decisions` list; its rows also enter the generated run report. Do not count them twice or assume that field exists in TypeScript.

Use [`axGlobals.onUsage`](#centralized-usage-observer) for centralized reported usage rather than counting context events. `getTraces()` returns program traces, not chat messages or token summaries. `resetUsage()` resets actor and responder usage together.

```typescript
const usage = myAgent.getUsage();
console.log('Actor tokens:', usage.actor[0]?.tokens);
console.log('Responder tokens:', usage.responder[0]?.tokens);

const staged = myAgent.getStagedUsage();
console.log(staged.ctx?.actor);
console.log(staged.task.actor);
console.log(staged.task.responder);

const traces = myAgent.getTraces();
myAgent.resetUsage();

// AxAgent
agent.getChatLog(): readonly AxChatLogEntry[]
agent.getUsage(): { actor: AxProgramUsage[]; responder: AxProgramUsage[] }
agent.getStagedUsage(): { ctx?: AxAgentUsage; task: AxAgentUsage }
agent.getTraces(): AxProgramTrace[]
agent.resetUsage(): void

// AxGen / AxFlow
 gen.getChatLog(): readonly AxChatLogEntry[]
 gen.getUsage(): AxProgramUsage[]
```
