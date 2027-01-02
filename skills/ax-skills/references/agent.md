# Core AxAgent Construction and Runtime Contracts

Use for `agent(...)`, tool-using assistants, identity, child delegation, namespaced functions, discovery, `bubbleErrors`, host-side completion, clarification, and public run/state APIs. Generate the smallest correct factory-based shape. Source API snapshot: `@ax-llm/ax` 25.6.19.

## Choose the Agent Shape

| Need | Shape or companion reference |
| --- | --- |
| Use tools and answer | Plain `agent(...)` with local functions; minimal configuration, no extra observability |
| Delegate distinct specialist responsibilities | Child agents in `functions: [...]`; set each child's `agentIdentity.namespace` for call sites such as `team.writer(...)` |
| Discover unstable callable names or schemas | Enable discovery; generate discovery-first actor code |
| Let selected fatal errors escape the loop | `bubbleErrors` with Error classes; propagation covers function handlers, actor code, and `llmQuery(...)` sub-queries |
| Inspect large context with code, long-running execution, RLM, or `llmQuery(...)` | [RLM](agent-rlm.md); split at decisions that require new evidence, not at every computation |
| Inspect stage paths, pins, skips and outcomes | [Stage execution](#stage-execution-in-typescript); compare execution strategies with [top-level `optimize(agent, options)`](agent-optimize.md) |
| Callbacks, debugging, logs, traces, progress, tool/chat logs, or usage | [Agent observability](agent-observability.md) |
| Admit or deny execution centrally; attach trusted usage attribution | [Global execution guard](agent-observability.md#global-execution-guard) |
| Check an answer before releasing it | [Answer Verification](#answer-verification); do not use post-answer checks to approve writes |
| Recall, dynamic memory/skill guides, `discover({ skills })`, loaded/used tracking | [Memory and runtime skills](agent-memory-skills.md) |
| `agent.optimize(...)`, prompt/demo tuning, evaluation, judge setup, task datasets, saved optimization artifacts | [Agent optimization](agent-optimize.md) |
| Scripted code-stage replies | [Code-stage reply contracts](#code-stage-reply-contracts) |
| Weight training, SFT rows, training turn records or agent step serving | [Training](train.md) |
| MCP clients, native modules, transports, authentication, catalogs, subscriptions, tasks, Apps, server handlers, recording/replay, or event-driven wake/resume | [MCP](mcp.md); [event runtime](event-runtime.md) covers wake/resume orchestration |

Start with one generative service for all stages. A Boolean output or `axGlobals.decisionModel` does not route the agent to a decision service. To use Jev for the final decision, explicitly set `responderOptions: { ai: jev }` and check that the **entire** final signature is [compatible](typesafe.md); keep generative services for the actors. A pinned service different from the primary does not inherit the primary's forward-time `model` or `modelConfig`; configure it on its own stage. [`decisionOptions`](#discovery-mode) is separate and selects discovery context, not the responder.

## Defaults and Execution Constraints

- Use `agent(...)`, not `new AxAgent(...)`, for new code.
- Prefer string signatures or `f()` signatures to hand-written signature objects, and `fn(...)` host functions to hand-written JSON Schema.
- `ai` supplies instance defaults; delegated child calls receive the caller's runtime AI. For a distinct child model, set `contextOptions: { ai: childAI }`, `executorOptions: { ai: childAI }`, and `responderOptions: { ai: childAI }`. Use `judgeAI` for the default judge/teacher and `agentIdentity` for child metadata.
- Prefer namespaced functions, e.g. `utils.search(...)` and `kb.find(...)`.
- Delegate through explicit child agents in `functions`, not recursive `llmQuery(...)`.
- Actor responses must contain one executable program. Multiple fenced code blocks reject the entire turn without executing any block; the runtime asks for one program. This applies to text and structured JSON responses, with LF or CRLF line endings.
- JavaScript actor code uses the `javascriptCode` wire key; other runtimes derive their own code field. Structured handling uses `json_schema` where supported, or a validated `json_object` for a compatible singleton string/code field when the selected model advertises that mode. Consult [DeepSeek Notes](ai.md#deepseek-notes) for native DeepSeek model capabilities; do not assume support for a tool-free JSON-object actor path.
- Keep same-turn actor [cutoff recovery](agent-rlm.md#actor-output-cutoff-versus-runtime-replay-truncation) separate from runtime execution, generic generation retries and `maxTurns`. For generated ports, see [generated-runtime scope](agent-rlm.md#generated-runtime-scope).
- Use sufficiently fresh evidence, not a console-per-turn rule. Continue deterministically when evidence is sufficient; read new inspection or discovery feedback before guarded actions. Obtain needed evidence through available, authorized capabilities before asking for clarification. See [RLM actor rules](agent-rlm.md#rlm-actor-code-rules).
- Preserve original task instructions and conditions; enrich only contextual facts, not requirements. This is [stage prompt policy](agent-rlm.md#mental-model), not semantic validation or permission: host authorization determines allowed effects.

### Direct-response default

`directResponse` defaults to `'auto'`. When no executor authority is needed, a distiller `respond(task, evidence)` skips the executor: zero executor model calls. With no functions, child agents, or native MCP/UCP operations, the distiller prompt offers only `respond` for successful completion. With that authority present, use `respond` only for work answerable from supplied evidence without live state, side effects, or a listed function/module's domain. This is not an authorization check or a fixed route for every reply. Set `directResponse: 'off'` to disable the shortcut. See [Direct respond](agent-rlm.md#direct-respond-executor-skip); the host-function `final(...)` protocol is separate.

## Canonical Pattern

```typescript
import { agent, ai, f } from '@ax-llm/ax';

const llm = ai({
  name: 'openai',
  apiKey: process.env.OPENAI_APIKEY!,
});
const assistant = agent(
  f().input('query', f.string()).output('answer', f.string()).build(),
  {
    agentIdentity: { name: 'Assistant', description: 'Answers user questions' },
    contextFields: [],
  }
);
const result = await assistant.forward(llm, { query: 'What is TypeScript?' });
console.log(result.answer);
```

## Audio Inputs and Speech Outputs

Audio input fields are transcribed before planner/executor/responder stages; internal stages receive text transcripts, not base64 audio. After selection of the final structured response, `:audio` output fields are synthesized as scripted speech artifacts.

```typescript
const voiceAgent = agent(
  'recording:audio, question:string -> speech:audio, summary:string',
  {
    agentIdentity: { name: 'Voice Assistant', description: 'Answers spoken requests' },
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
      transcribe: { model: 'gpt-transcribe' },
      speak: { voice: 'alloy', format: 'mp3' },
    },
  }
);
console.log(result.summary);
console.log(result.speech.data);
```

Use direct `ax(...)` or `.chat()` for native model audio instead of the transcript-first agent pipeline. See [audio](audio.md) for speech details and [generators](gen.md) for direct `ax(...)` use.

## Child Agents, Identity, and Namespaces

Pass children directly in the parent's `functions` array, alongside `fn(...)` tools. There is no separate `agents` option for new code. A child's `agentIdentity.namespace` determines its runtime module; the default is `utils`, not `agents.*`.

```typescript
const writer = agent('draft:string -> revision:string', {
  agentIdentity: {
    name: 'Writer',
    description: 'Polishes drafts',
    namespace: 'team',
  },
  contextFields: [],
});
const coordinator = agent('query:string -> answer:string', {
  functions: [writer],
  contextFields: [],
});
```

With `AxJSRuntime`, actor calls are:

```javascript
const result = await team.writer({ draft: '...' });
```

Without the child's namespace override:

```javascript
const result = await utils.writer({ draft: '...' });
```

`onFunctionCall` observers report `kind: 'internal'` for agent-derived calls and `kind: 'external'` for user-registered tools. A rejected specialist attempt can appear there without invoking the child. Count dispatch only at the admitted call boundary; verify completion from the child's result or an authoritative receipt. See [observability](agent-observability.md).

### Reserved namespace names

Neither `agentIdentity.namespace` nor agent-function namespaces may use these injected runtime globals:

```text
inputs
llmQuery
batch
final
askClarification
reportSuccess
reportFailure
inspectRuntime
mcp
ucp
discover
recall
```

Choose another lowercase identifier, such as `utils`, `kb`, `tools`, `team`, or `db`.

### Explicit parent-field threading

Children receive only actor-passed arguments, not automatic parent inputs. Declare required parent fields in the child signature and pass `inputs.<field>` explicitly:

```typescript
const writingCoach = agent('draft:string, audience:string -> revision:string', {
  agentIdentity: {
    name: 'Writing Coach',
    description: 'Polishes summaries for a target audience',
    namespace: 'team',
  },
  contextFields: [],
});
const analyst = agent('context:string, audience:string, query:string -> answer:string', {
  functions: [writingCoach],
  contextFields: ['context'],
});
```

Actor call:

```javascript
const polished = await team.writingCoach({
  draft: summary,
  audience: inputs.audience,
});
```

If many children need the same value on every call, use `inputUpdateCallback` to inject it before each executor turn; do not assume automatic propagation.

## Tool Functions and Schemas

```typescript
import { agent, f, fn } from '@ax-llm/ax';

const findSnippets = fn('findSnippets')
  .description('Find handbook snippets by topic')
  .namespace('kb')
  .arg('topic', f.string('Topic keyword'))
  .returns(f.string('Matching snippet').array())
  .example({
    title: 'Find severity guidance',
    code: 'await kb.findSnippets({ topic: "severity" });',
  })
  .handler(async ({ topic }) => [])
  .build();
const analyst = agent('query:string -> answer:string', {
  functions: [findSnippets],
  contextFields: [],
});
```

Actor call:

```javascript
const snippets = await kb.findSnippets({ topic: 'severity' });
```

- Default namespace is `utils`; prefer an explicit meaningful namespace.
- `AxJSRuntime` calls use `await <namespace>.<name>({...})`. Custom runtimes should expose equivalent namespaced calls through their own `formatCallable()` guidance.
- `.arg()` and `.returns()` accept Ax field helpers or any Standard Schema v1 validator directly.
- Registered tools and child agents default to inspection. The actor saves the result; a bounded preview appears automatically on the next model turn, before another guarded tool, semantic query, or actor completion can proceed. No `console.log(...)` is required.
- Set `.resultPolicy('data')` (or `AxFunction.resultPolicy: 'data'` on a plain function definition) only when the documented successful return value can be consumed deterministically without interpreting fresh prose, caveats, or instructions. Describe argument constraints and return fields/allowed values in the schema and descriptions; inline and discovered docs carry those details. Successful `data` calls can chain or finish in one turn. Failures still produce evidence; this option does not relax handler validation, authorize effects, or change AxGen's native tool loop.
- For independently known arguments to non-native executor tools, use the [executor `batch(...)` primitive](agent-rlm.md#executor-batches), not concurrent generated calls that bypass the normal observation sequence. Exclude active native background tools and use their results from the native loop.

See `AxFunction` and `AxFunctionBuilder` in the [TypeScript declarations](https://unpkg.com/@ax-llm/ax@25.6.19/index.d.ts). For paged results, document the first request, next request and end condition. Publish the cursor's [omission and null contract](gen.md#tool-argument-validation-and-dispatch) before dispatch; see [bounded read recovery](agent-rlm.md#recover-bounded-reads) for resumption.

### Handler usage attribution

A TypeScript host function can read optional `extra?.usageContext` in `.handler((args, extra) => ...)`. [Agent runtime dispatch](https://github.com/ax-llm/ax/blob/25.6.19/src/ax/agent/agentInternal/runtimeGlobals.ts) passes run attribution and the qualified `executionPath` separately from actor-authored arguments, including for batched tools. AxGen function dispatch can also forward `usageContext` without an actor `protocol`. Do not assume every tool, custom runtime, or generated package supplies the same metadata. Set attribution from trusted application context, not model arguments; it is not itself authorization. Preserve the environment's `runId` in [measured comparisons](agent-observability.md#environment-diagnostics).

## Grouped Function Modules

Use `AxAgentFunctionGroup` in discovery mode to establish namespace trees such as `kb.find(...)` or `metrics.score(...)` without a namespace on every `fn(...)`:

```typescript
const parent = agent('query:string -> answer:string', {
  functions: [
    {
      namespace: 'kb',
      title: 'Knowledge Base',
      selectionCriteria: 'Use for handbook and documentation lookups.',
      description: 'Knowledge base lookups',
      functions: [findSnippetsFn, searchPagesFn],
    },
    {
      namespace: 'workflow',
      title: 'Workflow Controls',
      description: 'Small control functions the actor should always see',
      alwaysInclude: true,
      functions: [completeFn],
    },
  ],
  functionDiscovery: true,
  contextFields: [],
});
```

- Group shape: `{ namespace, title, functions: [...] }`, with optional `description`, `selectionCriteria`, and `alwaysInclude`. See [authoring option boundaries](#agent-authoring-option-boundaries) for validation.
- `selectionCriteria` tells the actor when to choose the module. Namespace, title, selection criteria, and description appear in discovery module docs.
- `alwaysInclude: true` keeps the group's full callable definitions inline even with discovery enabled.
- Keep `functions` entirely flat or entirely grouped; runtime validation rejects mixed plain entries and groups.
- Flat lists accept `fn(...)` tools and child agents directly. Groups contain callable entries; expose a child using `childAgent.getFunction()`.
- `relevanceRanking` defaults to local, advisory `### Likely Relevant` hints in a dynamic executor field. [Rank mode](agent-memory-skills.md#rank-mode) can rerank them with one explicit service. Set `relevanceRanking: false` to disable both local hints and decision reranking.

### Agent authoring option boundaries

Use the [25.6.19 TypeScript declarations](https://unpkg.com/@ax-llm/ax@25.6.19/index.d.ts) for new code: `AxAgentFunctionGroup` requires `namespace` and `title`, `AxAgentFunctionExample` requires `code`, and `functionDiscovery` takes a boolean. Do not use JavaScript tolerance to omit required fields or pass truthy strings.

- A missing or nullish group `title` in an untyped call falls back to the trimmed namespace in discovery docs. An explicitly blank title is rejected: `Agent function group "<namespace>" must define a non-empty title`.
- A missing or blank group namespace is rejected: `Agent function group namespace must be a non-empty string`. The flat tool default `utils` does not apply.
- Missing, non-string, or blank example `code` is rejected: `Agent function "<name>" example at index <index> must define non-empty code` (zero-based index).

These are TypeScript runtime behaviors, not optional public types. Do not depend on the same errors in generated bindings. The offline `09-agents/authoring-option-boundaries` case in [agent examples](../examples/09-agents.ts) checks the TypeScript actor catalog and both missing-field errors.

## Native MCP/UCP Attachment and Inheritance

Attach clients through the native execution context, not `functions`. Ax initializes them once, exposes `mcp.<namespace>` / `ucp.<namespace>` modules, and propagates them through actor stages, `llmQuery`, RLM, and children. Native `mcp` attachment preserves tasks, resources, subscriptions, elicitation, sampling, authorization, cancellation, and protocol metadata. Use [MCP](mcp.md) for client construction, transport/authentication, server handlers, subscription policies, task continuations, and recording/replay.

```typescript
const parent = agent('query:string -> answer:string', {
  mcp: [memoryClient, searchClient],
  mcpInheritance: 'all',
  functionDiscovery: true,
  contextFields: [],
});
// Restrict clients passed to children, not the parent's own stages.
await parent.forward(llm, { query }, { mcpInheritance: ['memory'] });
```

- The parent's distiller and executor retain attached clients. Apply `mcpInheritance` on child delegation, not between stages of one agent.
- A child's explicitly configured clients take precedence over inherited clients.
- `none` and an empty namespace list pass no parent clients.
- Resource wake-ups use `AxMCPEventSource` and an explicit authenticated `wake` route. MCP sessions are not tenant identity; obtain identity from the application's authenticated token mapping.
- An endpoint does not imply a resource URI. Inspect `client.inspectCatalog()` and choose `resourceSubscriptions` explicitly: omission selects none; `'all'` selects all discovered concrete resources; selectors can match names, descriptions, MIME types, URIs, and annotations. Templates are not expanded.
- Map events with a signature-aware `.wakeInput(...)` plan or reuse `eventInput()`. Callback `mapInput` remains signature-validated and cannot inject undeclared Agent fields.
- Multiple matching routes wake multiple Agents with independent state, authorization, retries, and runs.
- UCP lifecycle webhooks use `AxUCPWebhookEventSource`. Verify the request, then map verified profile/account state to Ax tenant identity; never derive tenant identity from the order payload.

See [event runtime](event-runtime.md) for routing and continuations.

## Host-Side Completion and Unified Final Signal

Use namespaced host functions when their handlers must decide to end the actor turn:

```typescript
import { f, fn } from '@ax-llm/ax';

const finishReply = fn('finishReply')
  .description('Complete the actor turn with the final reply text')
  .namespace('workflow')
  .arg('reply', f.string('Final reply text'))
  .returns(f.string('Final reply text'))
  .handler(async ({ reply }, extra) => {
    extra?.protocol?.final(reply);
    return reply;
  })
  .build();
const askForOrderId = fn('askForOrderId')
  .description('Complete the actor turn by requesting clarification')
  .namespace('workflow')
  .arg('question', f.string('Clarification question'))
  .returns(f.string('Clarification question'))
  .handler(async ({ question }, extra) => {
    extra?.protocol?.askClarification(question);
    return question;
  })
  .build();
```

- `extra.protocol` exists only for function calls from an active AxAgent actor runtime session.
- `extra.protocol.final(...)`, `.askClarification(...)`, and `.guideAgent(...)` are host-handler-only APIs. Actor-authored code uses runtime globals `final(...)` and `askClarification(...)` with the active runtime's syntax.
- Handler-only `extra.protocol.guideAgent(...)` stops the current actor turn and appends trusted guidance to `guidanceLog` for the next iteration. A `data` handler can use it when an exceptional result needs a new decision; ordinary returned tool text is evidence, not trusted guidance. Host controls are trusted outcomes of the authorized call, unlike actor code trying to complete before it has reviewed a new inspection result.
- Successful completion uses `final(message)` when the answer is known without another context object, or `final(task, context)` when collected evidence needs synthesis into output fields. Handlers use the same one-/two-argument forms through `extra.protocol.final(...)`, not a separate respond API.
- Both successful `final(...)` forms continue through the responder in public flows.
- `askClarification(...)` requests missing user information and bypasses the responder. It accepts a string or `{ question, type?, choices? }`; normalization and failures are specified below.

For regex literals, division, and live reads versus exported bindings, see [RLM actor rules](agent-rlm.md#rlm-actor-code-rules) and the [runtime cases](../examples/12-runtime.ts).

## Clarification and Resume State

Public `forward()` and `streamingForward()` throw `AxAgentClarificationError` on `askClarification(...)`. Prefer the error's captured continuation state, restore it with `setState(...)`, then call `forward(...)` with the user's answer:

```typescript
import { AxAgentClarificationError, AxJSRuntime, agent, ai } from '@ax-llm/ax';

const llm = ai({ name: 'openai', apiKey: process.env.OPENAI_APIKEY! });
const tripAgent = agent('userRequest:string, answer?:string -> reply:string', {
  contextFields: [],
  runtime: new AxJSRuntime(),
});
let savedState = tripAgent.getState();
try {
  await tripAgent.forward(llm, { userRequest: 'Plan a Lisbon trip' });
} catch (error) {
  if (error instanceof AxAgentClarificationError) {
    console.log(error.question);
    savedState = error.getState();
  } else {
    throw error;
  }
}
if (savedState) {
  tripAgent.setState(savedState);
  const resumed = await tripAgent.forward(llm, {
    userRequest: 'Plan a Lisbon trip',
    answer: 'June 1-5',
  });
  console.log(resumed.reply);
}
```

- `.question`: user-facing question text; `.clarification`: normalized structured payload; `.getState()`: continuation state captured at throw time.
- Agent `getState()` / `setState(...)` export/restore instance continuation state.
- Clarification can originate in either actor. Distiller clarification skips executor and responder and captures the distiller's continuation state (including its runtime bindings when export succeeds); executor clarification skips the responder and captures executor state. Restore the error's state rather than assuming agent-level `getState()` is from the stage that asked.
- `test(...)` is a harness/debug exception to public flow: it returns structured completion payloads rather than throwing clarification exceptions.

### Payload constraints

String shorthand is valid: `askClarification("What dates should I use?")`. Prefer structured payloads for richer UIs:

```javascript
askClarification({
  question: 'Which route should I use?',
  type: 'single_choice',
  choices: ['Fastest', 'Scenic'],
});
```

- Supported `type`: `text`, `number`, `date`, `single_choice`, `multiple_choice`.
- Choice entries are strings or `{ label, value? }` objects.
- Missing, empty, or malformed `single_choice.choices` downgrades to a plain clarification question instead of failing the turn.
- `multiple_choice` requires at least two valid choices; otherwise the actor turn fails with a corrective runtime error.
- Invalid payloads, such as a missing `question`, are actor-turn runtime errors, not successful clarification completions.

### State constraints

- `runtimeBindings` restores execution state; `runtimeEntries`, `actionLogEntries`, and `checkpointState` restore prompt context.
- Resume adds no fake rehydration action-log turn; provenance remains the original actor code that set the value.
- Only serializable/structured-clone-friendly values are guaranteed to round-trip.
- Reserved globals (`inputs`, tools, protocol helpers) are rebuilt fresh, not saved.
- A mutable resumed agent instance is conversation-scoped. Follow the [invocation and cancellation boundary](#invocation-and-cancellation); never retry an uncertain effect on the strength of a saved binding or action log.

## Bubble Errors

Normally the actor loop catches errors and returns `[ERROR] ...` strings for recovery. Use `bubbleErrors` only for fatal infrastructure failures that must escape `.forward()`, such as database outage, authentication failure, or quota exhaustion:

```typescript
import { agent, f, fn } from '@ax-llm/ax';

class DatabaseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DatabaseError';
  }
}
const dbTool = fn('queryUsers')
  .description('Query the user database')
  .namespace('db')
  .arg('filter', f.string('Filter expression'))
  .returns(f.string('JSON result'))
  .handler(async ({ filter }) => {
    if (!isConnected()) throw new DatabaseError('DB connection refused');
    return JSON.stringify(await db.query(filter));
  })
  .build();
const myAgent = agent('query:string -> answer:string', {
  contextFields: [],
  functions: [dbTool],
  bubbleErrors: [DatabaseError],
});
```

- The option is an array of Error constructor classes, matched with `instanceof`.
- Matching errors from handlers, actor execution, or `llmQuery(...)` sub-queries bypass actor-loop catches and propagate immediately to `.forward()`.
- Do not list expected recoverable tool errors; let the actor handle `[ERROR] ...`.
- `AxAgentClarificationError` and `AxAIServiceAbortedError` always bubble unconditionally.

For Go `Forward` and `StreamingForward` errors, use `errors.As` to inspect `AxGenerateError` or `AxError` and `errors.Unwrap` to inspect a wrapped provider cause. Do not confuse the returned error's wrapping with the actor's `bubbleErrors` policy.

## Discovery Mode

Enable discovery to inspect modules and fetch callable definitions on demand:

```typescript
const analyst = agent('context:string, query:string -> answer:string', {
  agentIdentity: {
    name: 'Analyst',
    description: 'Analyzes long context',
    namespace: 'team',
  },
  contextFields: ['context'],
  functions: [writer, ...tools],
  functionDiscovery: true,
});
```

Supported actor API forms:

```typescript
await discover(item: string): void
await discover(items: string[]): void
await discover({ tools?: string | string[], skills?: string | string[] }): void
```

String and array shorthand request tools. In the object form, supply at least one of `tools` and `skills`; every requested channel must be enabled. `tools` requires function discovery. `skills` requires `onSkillsSearch` or a [static catalog](agent-memory-skills.md#static-catalog-no-callback) with entries left after normalization. If only skill search is configured, use `discover({ skills })`.

TypeScript validates inside `discover`: a bad request throws `[POLICY]` in actor code. If uncaught, it becomes runtime step feedback rather than ending the whole forward by itself.

In Python, Go, Java, C++, and Rust, [AxIR validates the pending request after actor execution, before logging the step](https://github.com/ax-llm/ax/blob/25.6.6/ir/axcore/agent.axir). For example, string/array shorthand and `{ tools }` fail when function discovery is off. Ax drops the invalid request and records `[POLICY]` feedback for the next actor turn if budget remains; the validation does not end the whole forward by itself. Actor JavaScript `try/catch` cannot intercept this validation, and earlier effects are not rolled back. See the [disabled-tools conformance fixture](https://github.com/ax-llm/ax/blob/25.6.6/ir/conformance/axagent/runtime-forward-discover-tools-disabled-continues.json) and [generated runtime scope](agent-rlm.md#generated-runtime-scope) for the separate observation opt-in.

In TypeScript with `AxJSRuntime`, a successful lookup pauses execution, even when called through an alias. In generated bindings, pausing requires a runtime that opts in. Docs and skill bodies appear in the next actor prompt, not in a return value.

- `discover('kb')`: callable list for discoverable module `kb`.
- `discover('kb.findSnippets')`: full callable definition.
- `discover('lookup')`: resolves to `utils.lookup`.
- `discover({ tools: ['kb'], skills: ['release-checklist'] })`: tool docs and skill bodies in one turn.
- Group known modules, callables, and skills in one `discover(...)` request; do not use repeated calls or `Promise.all(...)`. Read the next prompt's “Discovered Tool Docs” and “Loaded Skills” before writing dependent code. No discovery hoisting, automatic splitting, or replay of later code occurs.
- Prefer exact qualified names. In discovery mode, invoking a registered executor callable without its exact contract loads the contract and pauses **before the handler runs**, including through an alias of that function. Finding a module only lists callables. Already loaded contracts, inline `alwaysInclude` definitions, and inline docs when discovery is off need no discovery turn.
- A miss is bounded recovery feedback, not a newly loaded callable. Mixed lookups retain valid docs and report misses. If a guessed name fails, use the available module list and exact callable contract rather than guessing similar names.
- The distiller can discover metadata and skills but cannot run external callables. Its tool stubs reject calls without loading contracts, so use explicit `discover(...)` when available. The responder does not use discovery. For memory recall and skills, see [memory and runtime skills](agent-memory-skills.md).

See [`09-agents/discovery-modules`](../examples/09-agents.ts) for TypeScript module and callable lookup. For the `Discovery loaded skill guides:` confirmation, including repeated loads, see [actor action-log feedback](agent-memory-skills.md#actor-action-log-feedback).

Set `decisionOptions: { ai: selector }` to preload context, or `decisionOptions: { ai: selector, mode: 'rank' }` to rerank executor hints without loading entries. In generated Rust, set `decisionOptions.mode` to `"rank"` and bind the client with `with_decision_service`. Without an explicit selector, hints stay local. Neither mode routes the responder, executes tools or grants access. See [selection, disclosure and opt-out](agent-memory-skills.md#optional-context-selection).

## Core Configuration

```typescript
agent(signature, {
  ai,
  judgeAI,
  agentIdentity,
  contextFields,
  functions,
  functionDiscovery,
  autoUpgrade,
  playbook,
  citations,
  ...agentOptions,
});
```

`ai` is an optional instance-default service; `.forward(ai, ...)` can still supply the runtime service. `judgeAI` is the optional default judge/teacher for optimization flows. Identity controls user-facing prompts and child-function metadata:

```typescript
agentIdentity?: {
  name: string;
  description: string;
  namespace?: string;
}
```

- `name` is camelCase-normalized for child function names.
- `name` and `description` appear in actor/responder prompts as user-facing identity.
- `namespace` replaces the default child module `utils`, e.g. with `team`.

### Context field inline policies

Choose how each `contextFields` entry appears in the distiller prompt:

- `'field'`: keep the value runtime-only.
- `{ field }`: inline the whole value only if its estimated size is at most 1,200 characters.
- `{ field, promptMaxChars: N }`: set an explicit threshold. Above it, the value stays runtime-only; no excerpt is shown.
- `{ field, keepInPromptChars: N, reverseTruncate?: boolean }`: inline strings of at most `N` characters unchanged. For longer strings, retain the first `N` characters plus a truncation notice, or retain the last `N` when `reverseTruncate: true`. Non-strings stay runtime-only.

`promptMaxChars` and `keepInPromptChars` are mutually exclusive on one field; `reverseTruncate` requires `keepInPromptChars`. See [context selection](agent-context.md) and [RLM stage handoff](agent-rlm.md#mental-model).

### Auto-upgrade defaults and precedence

`autoUpgrade` is on by default and applies discovery/context controls based on character counts:

```typescript
autoUpgrade?: boolean | {
  functionDiscovery?: boolean | { aboveFunctionDocChars?: number }; // default 10_000
  contextFields?: boolean | { promoteAboveChars?: number; previewChars?: number }; // 8_000 / 1_200
}
```

- When `functionDiscovery` is unset and estimated inline docs for discoverable functions exceed approximately 10,000 characters, discovery turns on. Explicit `functionDiscovery: true | false` always wins.
- Per run, an undeclared input value over 8,000 serialized characters is kept runtime-only, with a 1,200-character truncated prompt preview and `contextMetadata` entry. The full value remains `inputs.<field>`; the responder gets the same preview.
- Explicitly declared `contextFields` retain their declared configuration.
- Required non-string fields (arrays, objects, numbers, media) are never auto-promoted; explicitly declare them as context fields when potentially large.
- Set `autoUpgrade: false`, or disable one side, for manual behavior.
- Each promotion emits `field_auto_promoted` through `onContextEvent`, with field name, original size, and preview size; see [observability](agent-observability.md).

### Learning and citations

Construction-time `playbook` and `citations` both default off. The TypeScript contracts follow below; upstream also reports generated Python, Java, C++, Go, and Rust support, which is not established by this package's declarations or offline fixtures.

**`playbook`** attaches an ACE playbook:

- When attached, `learn` defaults on. Runs with failure signals (error turns, dead ends, failing tool calls) trigger one bounded update of durable avoidance rules for the next actor prompt. Clean runs incur zero learning LLM cost.
- Restore with `playbook: { playbook: snapshot }`; snapshot can be `{ playbook, artifact }` or a bare playbook. Upstream reports the same generated-package shape and a deprecated `seed` snapshot alias; verify those package-specific migration rules before use.
- Persist via `onUpdate`; read the live handle via `getPlaybook()` or its language-shaped equivalent.
- Gate with `learn: { minSignals, dedupe }`; disable with `learn: false`.
- Reflection/curation uses `teacherAI`, defaulting first to the agent's `judgeAI`, then its `ai`. An `isExpensive` teacher also requires `teacherOptions: { useExpensiveModel: 'yes' }`; otherwise updates curate nothing.
- Evolve the same playbook from a task set with a held-out verification gate using the agent-bound evolve method; see [playbooks](playbook.md).

**`citations`** adds an optional `evidenceCitations: string[]` responder output naming used evidence: top-level curated-evidence keys and memory IDs. In-pipeline validation prevents citations to uncollected evidence; it checks existence, not entailment. Pass `true` or `{ field?, surface?: 'output' | 'hidden', includeMemoryIds?, onCitations? }`.

### Stage guidance and generated-language spellings

In TypeScript, the pipeline returned by `agent(...)` has **no `setInstruction` method**. Use `assistant.distiller.setInstruction(text)` or `assistant.executor.setInstruction(text)` to **replace** that actor's stage-owned instruction; `assistant.addActorInstruction(text)` **appends** an executor-only standing rule. These are separate from the construction-time [stage descriptions](agent-rlm.md#stage-prompt-controls): `contextOptions.description` belongs to the distiller, `executorOptions.description` to the executor, and `responderOptions.description` to the responder. None grants tool authority.

Keep the canonical rules in application state and explicitly reapply the replacement after changing the signature:

```typescript
const assistant = agent('query:string -> reorderUnits:number', {
  contextFields: [], directResponse: 'off',
});
let executorRule = 'Propose enough units to reach ten units in stock.';
const packingRule = 'Round the proposed units up to a multiple of four.';
assistant.executor.setInstruction(executorRule);
executorRule = 'Propose enough units to reach twelve units in stock.';
assistant.executor.setInstruction(executorRule); // replaces ten; does not append
assistant.addActorInstruction(packingRule);     // separate additive channel
assistant.setSignature('query:string, requestTag?:string -> reorderUnits:number');
assistant.executor.setInstruction(executorRule); // reassert application policy
```

**Rebuild boundary:** `setSignature(...)` retains the stage objects and rebuilds their inner programs. Stage-owned instructions and executor addenda survive; instructions on recreated inner programs can disappear. Restoring `AxAgentState` on a fresh agent does not restore those rules. Keep them in application state, set the replacement instruction on the fresh stage, and append each standing rule once. Do not append again after `setSignature(...)` on the same executor.

Inspect the current executor rule with `assistant.executor.getInstruction()`. In the pipeline's `getOptimizableComponents()` inventory, the default actor IDs are scoped by key: `ctx.root::instruction` for the distiller and `task.root::instruction` for the executor. See [stage-specific actor components](agent-optimize.md#stage-specific-actor-components) for optimization and artifact compatibility. The [stage-instructions case](../examples/09-agents.ts) changes the schema, checks retention before reapplying the canonical rule, and verifies isolated prompt guidance, a single addendum, and a typed proposal based on an actual stock read.

Generated-language names below use their own APIs; they do not imply a TypeScript pipeline setter or identical retention boundaries.

The generated-language spellings below are upstream-reported navigation, not verified cross-language API, persistence, or observer-failure guarantees. Check the target package's versioned declarations/examples before porting.

| Language | Reported citations observer | Reported gated playbook evolve |
| --- | --- | --- |
| Python | `citations.onCitations` | `agent.playbook().evolve(dataset, options)` |
| Java | `citations.onCitations` (`Consumer`) | `agent.playbook(null).evolve(dataset, options)` |
| C++ | `set_citations_observer(...)` | `agent.get_playbook()->evolve(dataset, options)` |
| Go | `citations.onCitations` (`func([]Value)`) | `agent.GetPlaybook().EvolveAgent(ctx, dataset, options)` |
| Rust | `set_citations_observer(...)` | `playbook.evolve_agent(&mut agent, client, dataset, options)` |

Upstream reports `set_playbook_observer(...)` for C++/Rust learning updates and native `playbook.onUpdate` callbacks for Python/Java/Go.

### Code-stage reply contracts

Use `assistant.getReplyContract(stage)` to author scripted replies for `'executor'` (default) or `'distiller'`. It describes the code language, code-field name/title and output fields. Use `AxAgent.replyContractFor(signature, config, stage)` with the same signature and configuration when constructing the contract outside an episode. It constructs an agent but runs no model turn. Use the contract rather than copying rendered prompt text. Neither method selects a responder contract or grants code/tool authority. See [Training](train.md) for scripted and backend-driven reply routing.

For targeted training, `AxStepServer` uses `stages` (default `['executor']`); train only selected stages and route other calls separately. This selector is not `agent.optimize(...)`'s `target` or the reply-contract method's code-stage argument. Confirm that the selected stage actually runs: `directResponse: 'auto'` can skip executor calls. Use [Training](train.md) for rollout routing, `onTurnRecord` and backend-driven prompt layout selection. For ordinary instrumentation, use [Agent observability](agent-observability.md) instead.

## Invocation and Cancellation

Run one TypeScript invocation at a time per `AxAgent` instance. The stream owns the instance once iteration starts, until the iterator finishes or closes. Concurrent calls and `setState(...)` while a run is active are rejected. Use separate instances for concurrent requests.

- Active `stop()` requests cancellation of that run. Wait for it to settle or for the iterator to close before reusing the instance.
- Idle `stop()` cancels the next invocation with `AxAIServiceAbortedError` before any model call. Later invocations can run normally without resetting the instance.
- Cancellation does not roll back dispatched effects. Use a host-owned request ID and receipt to reconcile writes before deciding how to continue. An [executor turn limit](agent-rlm.md#actor-turn-budget) is also incomplete, not clearance to proceed.

See [`32-executor-context/run-lifecycle-turn-limit`](../examples/32-executor-context.ts) for the idle and active stop boundary, reuse, and partial state after a committed fixture effect. These are TypeScript contracts; check the target package before translating them.

## Stage Execution in TypeScript

`forward(...)` and `streamingForward(...)` use the same AxFlow graph. Before a call, inspect `agent.getExecutionPlan({ detail: true }).operations` for stage paths and pins. During the call, use `onProgress` for path events or `onRun` for the [final report](agent-observability.md#stage-progress-and-run-reports). The plan lists possibilities, not actual dispatches.

| Stage | Path | Stage config |
| --- | --- | --- |
| Distiller | `root/distiller` | `contextOptions` |
| Executor | `root/executor` | `executorOptions` |
| Responder | `root/responder` | `responderOptions` |

- Supply `nodeModels: { 'root/executor': alternateAI }` as a run option to route an unpinned path. A stage-local `ai` or `model` pins that path and takes precedence. A configured instance `ai` also pins the distiller; an explicit distiller service takes precedence there. A per-run path override cannot force a skipped stage to execute.
- An accepted [direct response](agent-rlm.md#direct-respond-executor-skip) skips the executor, not the responder. See [`09-agents/direct-response`](../examples/09-agents.ts) for the skip, model routing and run report.
- With a [context map](agent-memory-skills.md#context-map), consume `streamingForward(...)` to completion for the finished answer to reach the map update. Receiving a delta is not completion; closing or cancelling early skips the update.

In a detailed TypeScript plan, `canSkipDistiller` means no declared context fields or `contextOptions`; `contextPinned` means `decisionOptions` is configured. These describe execution-search constraints, not a `skipDistiller` forward option. See [agent optimization](agent-optimize.md) for top-level execution search and [RLM stage controls](agent-rlm.md#stage-prompt-controls) for prompt and model guidance.

### Generated stage plans

In Python, Go, Java, C++ and Rust, inspect the [direct agent plan and latest report](agent-observability.md#stage-progress-and-run-reports) around either delivery mode. Path overrides respect constructor pins. A direct answer can skip the executor. Separately, a generated `skipDistiller` request requires a fresh run without declared context fields, distiller configuration or a respond-only distiller. Saved runtime/session state or action history keeps the distiller. Check actual stage events rather than inferring a skip from the requested option. See [generated stage reporting](https://github.com/ax-llm/ax/blob/25.6.19/ir/axcore/agent_stage_reporting.axir).

## Answer Verification

- Keep original evidence, including exceptions and negations, for judgments about wording. Compute exact facts such as totals and counts in code. Check required reads, outcomes and committed effects against application-owned receipts, not actor source, tool-call counts alone or claims in the draft.
- For a semantic answer, optionally send only the application-projected evidence and question to an explicitly configured decision service. Compare its independent answer with the mechanically complete candidate. Without the semantic check, do not label the result verified by it.
- On disagreement, ask at most one explicitly chosen, tool-free specialist to reassess the same evidence. Recheck the proposed revision against the original evidence, the decision result and the deterministic requirements before releasing it. Return `incomplete` for missing requirements and route unresolved or uncertain cases to `manual`; do not accept the draft in either case. See the tagged [verification flow](https://github.com/ax-llm/ax/blob/25.6.14/src/examples/typescript/flows/verified-routing.ts).
- Authorize a write in the application **before** dispatch. A responder or post-answer reviewer cannot authorize or undo an earlier effect.

## Public Surface and Tuning Boundary

| Area | Methods/options | Details |
| --- | --- | --- |
| Running | `forward(ai, values, options?)`, `streamingForward(ai, values, options?)` | Prefer `forward`; stream only when the caller needs streamed responder output |
| Forward-time retrieval | `skills`, `onUsedMemories`, `onUsedSkills` | [Memory and runtime skills](agent-memory-skills.md) |
| State/control | `getState()`, `setState(state?)`, `getContextMap()`, `setContextMap(map?)`, `stop()`, `getSignature()`, `setSignature(signature)`, `getFunction()`, `getId()`, `setId(id)` | Context-map evolve policy is on `AxAgentContextMap`: `infiniteEvolve`, `evolveSteps`, `maxChars`, not agent config |
| Observability | `getExecutionPlan({ detail: true })`, `onProgress`, `onRun`, `getChatLog()`, `getUsage()`, `getStagedUsage()`, `resetUsage()`, `getTraces()` | [Agent observability](agent-observability.md) |
| Demos/tuning | `setDemos(...)`, `namedPrograms()`, `namedProgramInstances()`, `optimize(...)`, `applyOptimization(...)`, `getOptimizableComponents()`, `applyOptimizedComponents(...)` | [Agent optimization](agent-optimize.md) |
| Learning | `playbook()`, `getPlaybook()` | `playbook()` returns an agent-aware handle with `update(...)`, `render()`, state/load methods, and verified dataset evolution; `getPlaybook()` reads the live handle. Upstream reports language-shaped generated-package names; see [playbooks](playbook.md) |

- `getFunction()` requires `agentIdentity` for child-tool metadata.
- `setSignature(...)` must retain configured `contextFields`; a missing configured field throws.
- Low-level component methods are advanced hooks; normal tuning examples use `agent.optimize(...)` / `agent.applyOptimization(...)`.
- For tuning, use eval-safe tools; treat `judgeOptions` as optimize configuration; use an objective `metric` for mechanical scoring and the built-in judge for qualitative run review. Runtime authoring stays here; tuning belongs in [agent optimization](agent-optimize.md).
- See [Context Map](agent-memory-skills.md#context-map) for provider-backed persistence and finite evolution.

## Event-Driven Agents

`AxEventRuntime` wakes or resumes Agents while retaining logical state. Use `createProgram(instance)` for multi-tenant Agents; do not run one mutable Agent object concurrently for multiple instance keys. Clarification and remote task completion are owned continuations, not synthetic user turns.

Declare the signature with `eventTarget('id').createProgram(signature, factory)` and map values using `eventPath`. Before invocation, the runtime verifies each created Agent against that signature. Fan out with multiple matching routes so each Agent has its own authorization, instance serialization, retry policy, and run record. See [event runtime](event-runtime.md).

## Automatic Sessions (TypeScript)

- On supporting providers, declared-background tools become native actor tools after discovery. Their results already return through the model tool loop, not the generated-code observation gate. Use that evidence; do not invoke the native tool again from generated code.
- Stateful code remains serialized. Pass the shared controller through forward options.
- Both delivery modes use the same [stage paths](#stage-execution-in-typescript) for run control. A steer targeting a stage scope applies to that stage in either mode.
- Run control uses `root` for the invocation and stage scopes for stages that run. If a streaming consumer stops early, the in-flight stage and `root` end with `aborted`.

## Working Examples and Resources

- [Agents](../examples/09-agents.ts): stage routing, direct response, discovery and instructions.
- [Delegation](../examples/10-agent-delegation.ts): child agents and host tools.
- [Executor and context](../examples/32-executor-context.ts): handoff, cancellation, turn limits and cutoff recovery.
- [Memory and skills](../examples/14-memory-skills.ts), [observability](../examples/15-observability.ts) and [playbooks](../examples/25-playbooks.ts): retrieval, telemetry and learning.
