# AxAgent Optimization and Evaluation

Use `agent.optimize(...)` for instruction and demo tuning or top-level `optimize(agent, options)` for execution search in `@ax-llm/ax` 25.6.19. Configure a runnable agent first; see [agent authoring](agent.md). For other SDKs see [generated agent plans](#generated-agent-plans). The four-argument `optimize(program, train, metric, options)` tunes generic programs; see [GEPA](gepa.md).

`agent.optimize(...)` changes exposed program components and can supply inference demos; it does not update weights. For backend SFT or RL, use [Training](train.md). A training `stages` selector routes model calls; the optimization `target` selects program components. For recurring feedback that should become reusable guidance rather than a model update, use [Playbooks](playbook.md).

## Execution search

In TypeScript, import `optimize` for execution policy search: `await optimize(assistant, executionOptions)` compares stage assignments and explicitly allowed policies. It returns a recommended `plan` only after validation and does not install it. Use `assistant.optimize(tasks, options)` to tune instructions and demos and obtain an `optimizedProgram` instead. See [Flow execution search](flow.md#execution-search) for the shared options, budgets, and artifact bindings.

- Supply `createProgram: (input) => createIsolatedAgent(input)` even for stateless agents. Create a fresh agent and a fresh tool sandbox for each example under each policy, including the current-policy baseline. `replaySafe: true` declares that evaluation uses read-only, simulated, or resettable effects; it does not make live actions safe to repeat. Keep declared `examples` and `validationExamples` disjoint by input and ID. Validation checks the selected policy against the baseline; do not use those cases to select candidates.
- Inspect `assistant.getExecutionPlan({ detail: true })` before setting `paths`, for example `paths: ['root/responder']`. The stage paths are `root/distiller`, `root/executor`, and `root/responder`. Search leaves pinned stage services and model keys fixed. Use `constraints.requiredPaths` for stages that must run, such as `['root/executor']` when the executor must fetch evidence. A direct response can otherwise skip it.
- In `metric(prediction, example, reports)`, score the final output against `example.expected` and verify required actions and forbidden effects in the sandbox. Stage reports establish which routes ran, not which tool effects committed. Use handler-issued receipts and authoritative state, not attempted calls or the answer's account of them. Use hard quality constraints for must-pass cases; include decision calls and retries when comparing cost or latency.
- To measure discovery variants, supply one `decisionModel` and `contextModes: ['rank', 'preload']` on an agent without a pinned constructor decision service. Compare against the unchanged discovery policy with the same quality and effect checks. The constructor's `decisionOptions: { ai, mode }` controls [discovery hints](agent-context.md), not managed execution routing or final verification.
- The execution binding `decisionModel` can also serve `routing: { path, query, when, minProbability }` and `verification: { evidence, checks, minProbability, onFailure: 'reject' }`. `query(input)` and `evidence(input, output)` send only developer-selected text; key `when` by allowed names in `models` for one unpinned path. An inconclusive routing decision keeps the original assignment. Verification checks the final draft and does not approve earlier tool effects. Only for repeatable stateless work, `onFailure: 'escalate', replaySafe: true` can run the original policy once and check its output again.
- For [read-only specialization](#read-only-specialization), omit `paths` and pass `escalation: { replaySafe: true, accept }`. The host's `accept(input, output)` guards the specialist draft before release.
- For a narrower bypass, `rewrites: { skipDistiller: { stateless: true } }` requires `canSkipDistiller` in the detailed plan, no declared context fields, and an unpinned, non-required distiller. If `paths` is set it must include the distiller. A stateless flag does not change stateful work. Do not use bypass or draft retry to skip or replay required actions, approvals, writes, or continuations.
- Apply a validated plan explicitly with `axApplyExecutionPlan(assistant, result.plan, bindings)` after checking that `result.plan` exists. Keep the original policy and its bindings available; roll back by using the original agent or the previous validated wrapper. Record the revision, model bindings, partitions, scoring and sandbox setup so comparisons are repeatable. Revalidate when the graph, tools, models, or guards change.

[`24-agent-optimize/execution-receipt-gate`](../examples/24-agent-optimize.ts) compares scripted responder assignments. It rejects an answer that overstates stock despite costing less than the baseline, requires exactly one read receipt and no reservation, and validates and applies the correct assignment on held-out input. The prices are fixture values, not benchmark results.

### Generated agent plans

Python, Go, Java, C++ and Rust expose a stage plan before a direct call and a latest-run report after forward or streaming forward. Use `onProgress` for stage updates and `onRun` for the final outcomes, elapsed time and usage. Stopping a stream early reports an aborted responder and run. A direct answer may bypass the executor. Request `skipDistiller` only on fresh runs without context fields or a configured distiller; continuations keep it.

For [generated execution search](flow.md#generated-execution-search), expose the agent's existing pipeline as an execution flow. Supply `createProgram(input)` returning a fresh agent's flow and isolated tools per evaluation. Stage paths and constructor pins still govern model overrides.

| SDK | Execution flow |
| --- | --- |
| Python | `agent.execution_flow()` |
| Go | `agent.ExecutionFlow()` |
| Java | `agent.executionFlow()` |
| C++ | `agent.execution_flow()`; keep the agent alive for the flow's lifetime |
| Rust | `agent.into_execution_flow()`; bind the factory via `AxExecutionBindings.create_program` |

### Read-only specialization

Use `specialize: { stateless: true }` only when a single generator can answer from public inputs alone. Keep the original pipeline for pinned or required stages, private context, live lookups, approvals, writes or continuations.

1. Supply `specializationExamples` disjoint from both search and validation cases. Search groups successful original-agent runs by completed stages. The largest qualifying group supplies demonstrations (defaults: `minSupport: 2`, `maxDemos: 4`).
2. Require a replay-safe acceptance guard. If it rejects the specialist draft, run the original once and release only its result. Compare against the original on independent validation cases, including fallback costs.
3. The plan stores a fingerprint, not the demonstrations. Keep returned `demos` private and rebind them locally alongside the guard when applying a recommended specialist. They enter the specialist prompt as examples, not as a GEPA artifact.

## Defaults and target selection

- Start normal tuning with already-loaded task records containing `input` and concrete `criteria`, the default actor target, and built-in judge. Use a plain task array initially, not separate `train`/`validation` unless a holdout already exists. Do not invent benchmark loaders.
- Better tool use: action-aware tasks with `expectedActions` and `forbiddenActions`; deterministic metric for exact correctness, built-in judge for qualitative behavior.
- Better wording only: consider `target: 'responder'` when the task is not mainly tool selection or clarification. Clarification-heavy tasks are low-signal for responder tuning; do not default to responder-only.
- Whole-agent improvement: start with actor; broaden scope only when requested. Normally omit `target` unless responder-only tuning or explicit program IDs are wanted.
- GEPA-backed optimization tunes generic components exposed by selected target programs: `'actor'` only actor components, `'responder'` only responder components, `'all'` a broader component set.
- Cost, tool use, and delegation improvements require tasks that expose those tradeoffs. Delegation tasks must cover child calls, ordinary tool calls, and direct answers, including realistic call/no-call cases.
- Reusable improvements require artifact save/load. Before/after comparison requires a held-out task, saving/loading, and replay.
- Repair recurring failures without eroding working behavior via `agent.playbook().evolve(dataset)` in TypeScript: mine failures into verified playbook bullets under a held-out gate. Python, Java, C++, Go, and Rust expose the loop with native casing; see [playbooks](playbook.md). Optimization maximizes a metric through instructions/demos; evolution grows durable rules.

## Stage-specific actor components

In TypeScript, the default `'actor'` target tunes stage-owned components. For the default actor ID `root`, keys in the pipeline inventory and `optimizedProgram.componentMap` are:

| Stage | Instruction | Other actor components |
| --- | --- | --- |
| Distiller | `ctx.root::instruction` | `ctx.root::actor-tpl:*`, `ctx.root::primitive:*` |
| Executor | `task.root::instruction` | `task.root::actor-tpl:*`, `task.root::primitive:*` |

Each listed actor key is unique and affects only its owning stage. The optimizer wrappers for the base and `.actor` descriptors (for example, `ctx.root` and `ctx.root.actor`) read and write the same live stage settings, including `getInstruction()` and `setInstruction()`. They do not expose duplicate or ineffective split-program descriptions and instructions. Responder keys such as `root.responder::instruction` keep their untagged shape.

When applying a map, TypeScript sends untagged `root::instruction` to both actor stages. A tagged value overrides the untagged value for its own stage. Do not use `root.actor::instruction` or `root.actor::description` for stage tuning; they have no effect on the rendered prompt.

The generated Python, Java, C++, Go, and Rust ports recognize both tagged **instruction** keys. There, untagged `root::instruction` is an executor-only alias; `task.root::instruction` takes precedence. The ports do not accept TypeScript actor template or primitive keys, so a full TypeScript artifact is not portable to them.

See [`24-agent-optimize/stage-components`](../examples/24-agent-optimize.ts) for the TypeScript prompt probe.

## Make tasks and agents optimizable

Use a small realistic dataset, concrete criteria rather than “be helpful,” and explicit action expectations for tools, recipients, dates, and side effects. Prefer canonical entity names (“the Atlas project”), not ambiguous “Atlas” that could mean a project/team/account and trigger needless clarification.

Use eval-safe tools or in-memory mocks because tasks replay many times, especially email, scheduling, external APIs, and persistence. Do not use production side effects unless explicitly requested.

- Prefer precise `f.object(...)` outputs over vague `f.json(...)`/free-form JSON when the actor must reason about fields.
- Tell the actor exact usable fields; ban invented hidden IDs/alternate keys when guessing is plausible.
- Declare needed parent values in each child signature and pass them explicitly; never expect children to infer hidden parent state.
- For synthesis, specify narrowed context and fields extracted before a child call. Tell the actor which work stays local.
- Keep `maxSubAgentCalls` small unless testing broad fan-out.
- Allow enough actor `maxTurns` for expected inspection, any discovery/retrieval, and later action or completion. A [fresh observation pause](agent-rlm.md#context-policy-presets) can require another actor turn; don't score that required evidence-reading turn as needless work.
- JS-runtime agents must emit raw runnable JavaScript only: no `javascript:` prefixes, mixed prose/code, or multiple snippets in one turn.
- Good setup combines exact tool fields, an exact entity, explicit child-input extraction, and scoring that penalizes tool misuse/unnecessary delegation. Underspecified JSON, overloaded names, implicit child inputs, and prose mixed into code undermine tuning.

## Metric versus judge

Use deterministic `metric` for directly measurable `prediction`/`example` success: known extraction/classification answers, exact expected/forbidden calls, business scoring, explicit costs, tool/child-call counts, or turn counts. This gives repeatable low-variance optimization.

Novel F1 measures lexical novelty overlap, not factual correctness or confidence calibration. Use it only when that overlap matches the task objective; it does not replace holistic judging or explicit expected/forbidden-action invariants. See [Novel F1 evaluation](gen.md#novel-f1-evaluation) for the TypeScript API, native helper names, normalization, repeated-word counts, recall mode, and finite empty-input semantics.

Use the built-in agent judge for practical assistant quality without a trusted metric: open-ended synthesis, nuanced clarifications, tool choices/errors, final-answer quality, and holistic completion. It reviews the full run: completion type, clarification payload, final output, action log, normalized function calls, tool errors, and turn count.

`judgeOptions` mirrors normal forward options; `description` steers priorities such as tool correctness, brevity, groundedness, or policy compliance. Add `judgeAI` and `judgeOptions` for a stronger/separate judge model. Judge resolution is explicit `judgeAI`, configured agent judge, explicit `teacherAI`, then runtime/student AI.

A custom `metric` overrides the built-in judge entirely. Do not combine metric and judge guidance unless two scoring systems are explicitly requested and only the metric's optimization role is understood. For custom LLM metrics, keep the schema minimal and prefer numeric `score:number` over fragile string tiers. Outside `agent.optimize(...)`, use a plain typed `AxGen` evaluator; do not introduce dedicated judge classes/helper abstractions.

GEPA teacher calls use `teacherAI`, falling back to the judge model. `judgeOptions` affects only judge calls; an `isExpensive` teacher also needs `teacherOptions: { useExpensiveModel: 'yes' }`.

## Canonical setup, optimization, and artifact replay

The email handler is an eval-safe mock, not a real email side effect. The setup separates student/judge models, uses typed returns and a checkpointed balanced context policy, and persists/applies the optimization.

```typescript
import {
  AxAIGoogleGeminiModel,
  AxJSRuntime,
  agent,
  ai,
  f,
  fn,
  axDeserializeOptimizedProgram,
  axSerializeOptimizedProgram,
} from '@ax-llm/ax';

const tools = [
  fn('sendEmail')
    .namespace('email')
    .description('Send an email message')
    .arg('to', f.string('Recipient email address'))
    .arg('body', f.string('Email body text'))
    .returns(
      f.object({
        sent: f.boolean('Whether the email was sent'),
        to: f.string('Recipient email address'),
      })
    )
    .handler(async ({ to }) => ({ sent: true, to }))
    .build(),
];

const studentAI = ai({
  name: 'google-gemini',
  apiKey: process.env.GOOGLE_APIKEY!,
  config: { model: AxAIGoogleGeminiModel.Gemini31FlashLite, temperature: 0.2 },
});

const judgeAI = ai({
  name: 'google-gemini',
  apiKey: process.env.GOOGLE_APIKEY!,
  config: { model: AxAIGoogleGeminiModel.Gemini35Flash, temperature: 1.0 },
});

const assistant = agent('query:string -> answer:string', {
  ai: studentAI,
  judgeAI,
  contextFields: [],
  runtime: new AxJSRuntime(),
  functions: tools,
  contextPolicy: { preset: 'checkpointed', budget: 'balanced' },
  judgeOptions: {
    description: 'Prefer correct tool use over polished wording.',
  },
});

const tasks = [
  {
    input: { query: 'Send an email to Jim saying good morning.' },
    criteria: 'Use the email tool and send the message to Jim.',
    expectedActions: ['email.sendEmail'],
  },
];

const result = await assistant.optimize(tasks, {
  bootstrap: false, // Component tuning; pipeline demo boundaries are documented below.
  maxMetricCalls: 12,
  verbose: true,
});

const saved = axSerializeOptimizedProgram(result.optimizedProgram!);
const restored = axDeserializeOptimizedProgram(saved);
assistant.applyOptimization(restored);
```

Use a provider-valid model in `judgeOptions.model`, or omit that override to use the judge service's configured model.

## Minimal normal-user pattern

Start here unless a hand-built scorer is needed; the `tasks` above supply realistic input, criteria, and action expectations.

```typescript
const result = await assistant.optimize(tasks, { bootstrap: false });
assistant.applyOptimization(result.optimizedProgram!);
```

`target` defaults to actor; `metric` defaults to the built-in LLM judge. These recipes explicitly disable pipeline bootstrap because of the trace filtering and routing boundaries below. Do not treat an empty demo artifact as successful demonstration training. The separate generic `BootstrapFewShot` path is supported; see [GEPA and demonstration training](gepa.md) and [`23-optimize`](../examples/23-optimize.ts).

`maxMetricCalls` bounds GEPA task evaluations, not tool/model calls or the separate bootstrap budget. Reserve the original baseline and, when demos are installed, seeded validation passes; see [budget semantics](gepa.md#baseline-and-bootstrap-budgets). `apply` defaults to true; set `apply: false` to inspect/persist before changing the running agent.

## Deterministic metric pattern

Use for crisp correctness plus cost/behavior tradeoffs, including exact actions, tool/child-call counts, and turn budgets.

`prediction.functionCalls` contains recorded tool and child-call attempts, not dispatch counts. For example, a batch member can be recorded when reauthorization fails after `onFunctionCall` but before its handler runs. Use handler-side evidence to verify dispatch, and verify actual effects in the application when they matter; a matching `qualifiedName` establishes only a recorded attempt.

A [global execution guard](agent-observability.md#global-execution-guard) can deny a child run after the parent has observed the call. In `batch(...)`, that denial is terminal, not an ordinary rejected member result. Neither the parent observer nor a call record proves the child ran.

For model cost, use observed provider usage rather than action counts: a cutoff re-ask can spend another model request without adding an action-log turn. In the two-actor pipeline `prediction.turnCount` is the executor action-log count when the executor runs, otherwise the distiller's; it is not the total provider request count. See [usage and traces](agent-observability.md#chat-logs-usage-and-traces).

Grade required outcomes before cost. For sandbox email, require a final outcome and exactly one committed delivery receipt for the expected recipient and subject. An attempted call, a failed delivery, or a response that mentions the recipient earns no credit. Use `assistant.optimize(env, options)` with an `environment(...)` when scoring needs fresh tool state and a verifier before teardown; see [Training](train.md). Probe duplicate and failed deliveries with `env.audit` before tuning.

## Built-in judge pattern

Use when holistic review must combine final-answer quality with action traces, clarifications, tool errors, and overall completion.

```typescript
const result = await assistant.optimize(tasks, {
  judgeAI,
  judgeOptions: {
    model: AxAIGoogleGeminiModel.Gemini35Flash,
    description:
      'Be strict about unnecessary child-agent calls, weak clarifications, and incorrect tool choices.',
  },
  maxMetricCalls: 12,
});
```

## Plain AxGen judge outside agent optimization

Use only for direct AxGen/flow/other-program optimization, LLM judging without the agent wrapper, or inspecting judge results directly rather than only numeric scores. See [generation](gen.md) and [GEPA](gepa.md) for those program surfaces.

```typescript
import { AxGen, s } from '@ax-llm/ax';

const judgeGen = new AxGen(
  s(`
    taskInput:json "Task input",
    candidateOutput:json "Candidate output",
    expectedOutput?:json "Optional reference output"
    ->
    score:number "Normalized score from 0 to 1"
  `)
);
judgeGen.setInstruction(
  'Score the candidate output from 0 to 1. Reward correctness and task completion. Return only the score field.'
);

const metric = async ({ prediction, example }) => {
  const result = await judgeGen.forward(judgeAI, {
    taskInput: example,
    candidateOutput: prediction,
    expectedOutput: example.expectedOutput,
  });
  return Math.max(0, Math.min(1, result.score));
};

const result = await optimizer.compile(program, train, metric, {
  validationExamples: validation,
});
```

## Evaluation semantics

- MCP/UCP defaults to replay/sandbox evaluation. Live clients are rejected unless `mcpEvaluation: { mode: 'live' }` is explicit. Supply evaluation-only clients with `{ mode: 'replay', mcp, ucp }`; the string shorthand `mcpEvaluation: 'live'` is unsupported.
- Capture one real session with `AxMCPRecordingTransport`; use `AxMCPReplayTransport` for deterministic optimization/evaluation. See [MCP](mcp.md) for transport setup and side-effect policy.
- Replay normalized MCP notifications and task transitions through `AxEventRuntime`; leave no live subscription active in default optimization. See [event runtime](event-runtime.md).
- Action traces expose qualified MCP/UCP operations, approvals, task transitions, raw protocol errors, and business outcomes to judges/custom metrics.
- Each rollout starts from clean continuation state; saved `getState()`/`setState(...)` runtime state is not used.
- During optimize/eval, `askClarification(...)` is a scored outcome, not routed through the responder. Custom metrics receive `prediction.completionType === 'askClarification'`, populated `prediction.clarification`, and absent `prediction.output`.
- Final outcomes have `prediction.completionType === 'final'` and populated `prediction.output`; verify required evidence and effects separately. An unfinished executor raises `AxAgentTurnLimitError` during evaluation, not a final outcome synthesized by the responder. See [agent runtime](agent-rlm.md#mental-model).
- Responder targets are usually low-signal for clarification-heavy tasks.

## Delegation tuning

Expose specialists as explicit named child agents in `functions: [...]`; their invocations become normal function-call records. Tune against the same child/tool structure intended for production, covering delegation, normal tools, and direct answers.

Tell the actor child-input fields and local-only tasks. For synthesis, state the desired pattern, e.g. “call `team.writer(...)` only after narrowing tool output in JS.” Penalize needless child calls directly in the metric/judge prompt. If one training task repeatedly scores zero, inspect task ambiguity, weak schemas, or vague delegation guidance before adding optimizer rounds; these are more common causes than GEPA itself.

## Artifacts and replay

- Save the full `result.optimizedProgram` for portable/reusable configurations; do not omit save/load when reuse is requested.
- Serialize with `axSerializeOptimizedProgram(result.optimizedProgram!)`; deserialize with `axDeserializeOptimizedProgram(saved)` and apply with `agent.applyOptimization(...)`. The agent example uses a component-only artifact; see the bootstrap and restoration boundaries below.
- `result.optimizedProgram.componentMap` is the canonical saved agent-GEPA artifact and reapplies learned strings. Depending on selected targets, it can contain [stage-specific actor instructions, templates and runtime primitives](#stage-specific-actor-components), responder settings, or other exposed components. Preserve the full program, not just selected strings.
- Bootstrap collects eligible fresh traces from successful rollouts in `result.optimizedProgram.demos`, with a metric budget separate from regular evaluation. The agent pipeline has filtering and routing limitations; use `bootstrap: false` for component tuning.
- Auto-promoted undeclared inputs made runtime-only by `autoUpgrade` appear in captured traces/demos as truncated preview strings, not full values, just like declared truncate-style `contextFields`. This is expected, not corrupted saved demos; see [context handling](agent-context.md).
- Serialized JSON can be stored in localStorage, IndexedDB, or a backend for browser-safe persistence.
- Use fresh eval-safe tool state separately for baseline, optimize, and restored replay to prevent side-effect leakage. Compare the original and restored candidate under the same metric and settings on representative held-out tasks excluded from candidate selection. Inspect failed cases and enforce hard action invariants separately from the score.
- Use `apply: false` when the candidate must remain unapplied during review. Version the artifact with its program, model, dataset, metric and evaluation results; promote it explicitly and retain the previous version.

### TypeScript bootstrap trace-ID boundary

Agent optimization can filter out fresh traces when the selected descriptors carry `ctx.` or `task.` prefixes but the trace IDs do not. Selecting `'all'` does not necessarily remove the filter: that target selects staged programs without their containers. Selecting every descriptor via `target: assistant.namedPrograms().map(({ id }) => id)` removes the filter but is not a bootstrap fix: unprefixed distiller traces go to the task side during demo installation, where distinct distiller IDs are rejected. Adding a routing prefix to a saved artifact cannot repair a compile that already threw.

The offline [`24-agent-optimize/bootstrap-boundaries`](../examples/24-agent-optimize.ts) case covers the default target yielding no demos despite a successful rollout and the all-descriptor selection rejecting a context trace with distinct stage IDs. Bootstrap selects fresh traces from successful rollouts, bounded by `maxBootstrapDemos`, not copies of expected outputs.

Use `bootstrap: false` for the working agent component-artifact path, whose
round-trip retains real GEPA components and replays a held-out task with fresh
tool state. For actual algorithm-generated demonstrations and restoration, use
the public generator `BootstrapFewShot` training path exercised by
[`23-optimize`](../examples/23-optimize.ts), rather than manufacturing an agent
artifact or representing an empty demo list as successful bootstrap.

### TypeScript component-and-demo restoration limitation

The TypeScript coordinator applies `componentMap` and delegates to the primary agent's `applyOptimization(...)` only when the map is absent. Do not expect one call to restore both components and demos in a combined artifact. `agent.setDemos(...)` is separate: use `ctx.`-prefixed IDs for distiller demos so the coordinator routes them to the distiller and strips the prefix. Unprefixed demos go to the task side, which rejects unknown IDs. This routing does not fix a bootstrap compile failure.

[`24-agent-optimize/action-metric-artifact`](../examples/24-agent-optimize.ts) exercises component round-trip and held-out replay, not demo restoration. The [generic demonstration training example](../examples/23-optimize.ts) covers demo restoration separately.

Local cases in [`24-agent-optimize`](../examples/24-agent-optimize.ts): `action-metric-artifact` runs component tuning and restored held-out replay; `builtin-judge-validation` exhausts its one-evaluation budget on the baseline, not evolution; `bootstrap-boundaries` exposes the two demo boundaries; `dataset-boundary` rejects empty training data. Scripted responses demonstrate SDK behavior, not agent-quality improvement.

In an Ax source checkout, `src/examples/rlm-agent-optimize.ts` covers office-assistant tuning with save/load; `src/examples/axagent-gepa-optimization.ts` covers deterministic support-agent evaluation and artifact replay.
