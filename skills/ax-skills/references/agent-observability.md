# AxAgent Observability

Use for execution admission, runtime visibility, usage accounting, progress, callbacks, logs, and traces in `@ax-llm/ax`. Source API snapshot: 25.6.4. See [agent authoring](agent.md), [RLM execution and replay](agent-rlm.md), and [memory and skills](agent-memory-skills.md).

## Choose the smallest hook

| Need | Surface |
| --- | --- |
| Allow or deny work before it starts | [`axGlobals.beforeExecution`](#global-execution-guard) |
| Development prompt/runtime trace | `debug: true` |
| Structured per-turn submitted code, runtime result, observation/replay output, provider thoughts, actor stage | `actorTurnCallback` |
| Context pressure and compaction | `onContextEvent` |
| Actor-emitted real-time task progress | `agentStatusCallback` |
| Calls that reach a host runtime binding, before handler execution | `onFunctionCall` |
| Model prompts/responses after a run | `getChatLog()` |
| Route or label an individual model call by stage | [`AxAIServiceOptions.stageIdentity`](#stage-identity) |
| Capture a stage model reply, its prompt, and its verdict | [`onTurnRecord`](#turn-records) |
| Centralized chat/embedding usage across APIs, users, agents, services | `axGlobals.onUsage` with `usageContext` |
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
- **Tool handlers and wrappers.** Agent runtime tool handlers receive program/run attribution in `extra?.usageContext`, not the service-enriched guard context. The field exists on the shared handler type, but AxGen's built-in tool dispatcher does not forward it in 25.4.14. `AxFlow.toFunction()` uses `extra.ai` without forwarding `extra.usageContext`. Bind trusted attribution in host code and pass it explicitly to any further calls that a handler makes.
- **Scope.** Service checks cover the standard Ax base methods, not an arbitrary `AxAIService` implementation or every dedicated provider API. Check the actual route, including wrappers and provider-specific sessions. There is no `tool` operation: enforce authorization and idempotency at the host tool boundary. Use the guard for admission, `rateLimiter` for model-execution scheduling, and [`onUsage`](#centralized-usage-observer) for non-awaited, fail-open, post-use telemetry. Counting guard calls is not a hard per-retry request or billing tally.
- **Denial.** Treat `AxExecutionDeniedError` as a local policy decision, not a reason to retry or switch providers. Ordinary AxGen and balancer retries do not classify it as transient. Do not assume every wrapper surfaces it unmodified: the agent can discard failures in best-effort context-map upkeep, and the AI router's already-entered media fallback loop catches errors from fallback candidates, including a denial. A denial protects the operation it blocks; it does not undo earlier or concurrent work.

**Batch audio scope in TypeScript 25.4.14.** The `speak` and `transcribe` events are not a contract for every provider exposing those methods. [`AxBaseAI`](https://github.com/ax-llm/ax/blob/d11752fa300a5f3790f14ff89b4f057a3ba37897/src/ax/ai/base.ts#L1087-L1141) checks before calling the corresponding implementation method. [Gemini](https://github.com/ax-llm/ax/blob/d11752fa300a5f3790f14ff89b4f057a3ba37897/src/ax/ai/google-gemini/api.ts#L2510-L2523) inherits both checks: its [transcription](https://github.com/ax-llm/ax/blob/d11752fa300a5f3790f14ff89b4f057a3ba37897/src/ax/ai/google-gemini/api.ts#L813) and [speech](https://github.com/ax-llm/ax/blob/d11752fa300a5f3790f14ff89b4f057a3ba37897/src/ax/ai/google-gemini/api.ts#L892) methods live on the implementation. [OpenAI Chat batch methods](https://github.com/ax-llm/ax/blob/d11752fa300a5f3790f14ff89b4f057a3ba37897/src/ax/ai/openai/api.ts#L1173-L1240), [OpenAI-compatible Chat profile batch methods](https://github.com/ax-llm/ax/blob/d11752fa300a5f3790f14ff89b4f057a3ba37897/src/ax/ai/provider_profiles.ts#L1006-L1114) where supported, and [Meta Muse Voice batch transcription](https://github.com/ax-llm/ax/blob/d11752fa300a5f3790f14ff89b4f057a3ba37897/src/ax/ai/provider_profiles.ts#L1324-L1397) override the base methods and dispatch without those checks. The [`ai()` wrapper forwards both calls](https://github.com/ax-llm/ax/blob/d11752fa300a5f3790f14ff89b4f057a3ba37897/src/ax/ai/wrap.ts#L507-L519); it does not add admission.

For an unguarded audio route, authenticate and authorize in the host before issuing the audio request. A Gen or Agent entry check does not separately admit preprocessing transcription or output synthesis. See [audio admission](audio.md#batch-audio-admission) for placement and the distinction from realtime turns.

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

Local TypeScript cases: [`15-observability/attributed-execution-guard`](../examples/15-observability.ts) and [`16-flow/execution-guard-before-cache`](../examples/16-flow.ts). For language-specific names and evidence scope, see [Generated 25.4.14 contracts](llm.md#generated-25414-contracts).

Tagged source: [guard](https://github.com/ax-llm/ax/blob/25.4.14/src/ax/ai/executionGuard.ts), [attribution merge](https://github.com/ax-llm/ax/blob/25.4.14/src/ax/ai/usage.ts), [Gen](https://github.com/ax-llm/ax/blob/25.4.14/src/ax/dsp/generate.ts), [Gen tool dispatch](https://github.com/ax-llm/ax/blob/25.4.14/src/ax/dsp/functions.ts#L336-L384), [Flow](https://github.com/ax-llm/ax/blob/25.4.14/src/ax/flow/flow.ts), [agent pipeline](https://github.com/ax-llm/ax/blob/25.4.14/src/ax/agent/agentInternal/pipelineForward.ts), [agent tool dispatch](https://github.com/ax-llm/ax/blob/25.4.14/src/ax/agent/agentInternal/runtimeGlobals.ts#L226-L235), [AI base methods](https://github.com/ax-llm/ax/blob/25.4.14/src/ax/ai/base.ts), and [router](https://github.com/ax-llm/ax/blob/25.4.14/src/ax/ai/router.ts#L392-L437).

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
- `executorResult` is the full current-stage actor payload; the historical name remains for compatibility.
- `isError` marks execution paths treated as errors; `usage` covers this actor turn only. `model` is populated when explicitly set by `executorModelPolicy`.
- `thought` exists only if the underlying `AxGen` call enabled `showThoughts` and the provider returned that field.
- `chatLogMessages` is the raw turn ChatML conversation and is populated only when the callback is set.
- `actionLogEntryCount` and `guidanceLogEntryCount` are live sizes after turn processing, including resumed runs.
- The top-level callback is executor-owned, not an all-stage observer. Child agents in `functions: [...]` need their own callback for internal executor turns; parent `onFunctionCall` observes the parent-side child invocation.
- Unlike fail-open `onContextEvent`, runtime `onFunctionCall`, and global usage observation, `actorTurnCallback` is awaited without a failure guard. Catch telemetry-sink failures inside this callback if the run must continue. Source: [25.4.13 source map](https://unpkg.com/@ax-llm/ax@25.4.13/index.js.map), `../agent/agentInternal/actorLoopTurn.ts:435–454,497–521,580–599`; the [observer failure control](../examples/32-executor-context.ts) contrasts the two paths.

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

`onContextEvent` reports prompt pressure and compaction for logs, evals, and dashboards; it does not directly change model behavior.

| Event | Meaning/payload |
| --- | --- |
| `budget_check` | Character-based pressure before an actor turn; detailed metrics stay out of the actor prompt |
| `checkpoint_created`, `checkpoint_cleared` | Lifecycle, covered turns, reason |
| `tombstone_created` | Compact resolved-error summary creation |
| `action_compacted` | An action rendered in less space in replay; `stage`, action `turn`, `mode: 'distill' \| 'compact'`, `reason`, `originalChars`, `renderedChars`. `mode: 'compact'` with `reason: 'older_observation'` describes an older paused observation replayed as an excerpt, not tool-result deletion or a new call. |
| `relevance_ranking` | Once per ranked domain per forward when `relevanceRanking` is enabled; `domain: 'modules' \| 'skills' \| 'memories'`, most-relevant-first `shortlist: { id, score }[]`, `suppressed` true if the low-confidence guard emitted no hint |
| `field_auto_promoted` | Once per field/run when `autoUpgrade` keeps an oversized undeclared input runtime-only; `fieldName`, `originalChars`, `promptPreviewChars` (undefined if no inline preview was kept) |

Measure advisory-hint usefulness by joining each forward's `relevance_ranking.shortlist` IDs to subsequent loads: modules use internal `discover` calls (`onFunctionCall`, `kind: 'internal'`, `name: 'discover'`, `args.request`) plus module parts of external `qualifiedName`s; skills use `onLoadedSkills` / `used(id)`; memories use `onLoadedMemories` / `used(id)`.

Prompt `contextPressure` is intentionally only `ok`, `watch`, or `critical` plus one short instruction. Character-based metrics are provider-neutral; read the callback rather than scraping actor prompts. Compaction events describe replay rendering, not a once-per-action audit log. `onContextEvent` is fail-open; do not treat it as a durable trace. See [RLM Context Policy Presets](agent-rlm.md#context-policy-presets) for behavior configuration.

Exact source: [25.4.13 package source map](https://unpkg.com/@ax-llm/ax@25.4.13/index.js.map), embedded `../agent/contextEvents.ts:35–48` (event), `../agent/contextManager.ts:766–813,1828–1853` (older replay), `../agent/agentInternal/actorLoopTurn.ts:269–278,566–590` (emission and turn payload), and `../agent/agentInternal/runtimeExecutionHelpers.ts:98–139,160–189` (pause result).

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

Compare turn `code` with `output` and observed calls to diagnose a pause. The observation gate blocks subsequent tool/child calls before dispatch, so their presence in submitted code does not count as a call. Paused replay omits submitted code and uses recorded call names where available. `onFunctionCall` alone does not prove success, a side effect, or complete telemetry. Source: the [25.4.13 package source map](https://unpkg.com/@ax-llm/ax@25.4.13/index.js.map), embedded `../agent/agentInternal/runtimeGlobals.ts:156–161,203–244,696–815` and `../agent/contextManager.ts:468–479,1759–1767`.

## Chat logs, usage, and traces

AxAgent exposes actor and responder subprograms, but its reporting methods have different scopes. Usage aggregates, chat-log snapshots, and program traces are not interchangeable request ledgers. After a successful or interrupted run, correlate available records by provider request/response IDs rather than assuming every completed request appears in every instance view.

### `getChatLog()`

This returns a flat `AxChatLogEntry[]` instance view, not a guaranteed full history of all completed provider requests. The coordinator returns `pipelineFlow.getChatLog()` immediately when that snapshot is nonempty; only an empty flow log triggers reconstruction from distiller, executor, and responder program logs. `getTraces()` similarly prefers nonempty flow traces over stage-program fallback. Source: [25.4.13 source map](https://unpkg.com/@ax-llm/ax@25.4.13/index.js.map), `../agent/agentInternal/coordinator.ts:693–715` (`getChatLog()`) and `606–616` (`getTraces()`).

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

`getUsage()` splits actor/responder usage. Each array contains an `AxProgramUsage` entry per model/run, merged by `(ai, model)`. `getStagedUsage()` splits pipeline stages: `ctx` has only distiller actor; `task` has executor actor plus responder. `getTraces()` returns pipeline Ax program traces rather than chat messages or token summaries. `resetUsage()` resets actor and responder together.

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
