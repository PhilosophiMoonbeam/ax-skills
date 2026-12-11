# AxAgent Optimization and Evaluation

Use for `agent.optimize(...)`, task datasets, judge options, optimization targets, evaluation semantics, delegation tuning, and saved `optimizedProgram` artifacts in `@ax-llm/ax`. Source API snapshot: 25.6.4. Configure a runnable agent first; see [agent authoring](agent.md). Generic `ax(...)`/`flow(...)` tuning with top-level `optimize(program, train, metric, options)` belongs in [GEPA](gepa.md), not this agent workflow. Keep examples short and copyable; repeat general agent guidance only when needed.

`agent.optimize(...)` changes exposed program components and can supply inference demos; it does not update weights. For backend SFT or RL, use [Training](train.md). A training `stages` selector routes model calls; the optimization `target` selects program components. For recurring feedback that should become reusable guidance rather than a model update, use [Playbooks](playbook.md).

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

In TypeScript 25.4.17, the default `'actor'` target tunes components that the actor actually sees. For the default actor ID `root`, keys in the pipeline inventory and `optimizedProgram.componentMap` are:

| Stage | Instruction | Other actor components |
| --- | --- | --- |
| Distiller | `ctx.root::instruction` | `ctx.root::actor-tpl:*`, `ctx.root::primitive:*` |
| Executor | `task.root::instruction` | `task.root::actor-tpl:*`, `task.root::primitive:*` |

Each listed actor key is unique and affects only its owning stage. The optimizer wrappers for the base and `.actor` descriptors (for example, `ctx.root` and `ctx.root.actor`) read and write the same live stage settings, including `getInstruction()` and `setInstruction()`. They do not expose duplicate or ineffective split-program descriptions and instructions. Responder keys such as `root.responder::instruction` keep their untagged shape.

When applying a map, TypeScript still sends untagged `root::instruction` to both actor stages. A tagged value overrides the untagged value for its own stage. Old `root.actor::instruction` and `root.actor::description` entries still have no effect on the rendered prompt. Rerun optimization and measure again; do not relabel those keys or carry over the old GEPA scores.

The generated Python, Java, C++, Go, and Rust ports recognize both tagged **instruction** keys. There, untagged `root::instruction` is an executor-only alias; `task.root::instruction` takes precedence. The ports do not accept TypeScript actor template or primitive keys, so a full TypeScript artifact is not portable to them.

See [25.4.17 coordinator](https://github.com/ax-llm/ax/blob/25.4.17/src/ax/agent/agentInternal/coordinator.ts#L1001-L1045) for inventory and apply, [optimizer descriptors](https://github.com/ax-llm/ax/blob/25.4.17/src/ax/agent/agentInternal/coordinator.ts#L1320-L1344) and [Ax PR #933](https://github.com/ax-llm/ax/pull/933) for live TypeScript settings, [Ax PR #935](https://github.com/ax-llm/ax/pull/935) for the generated ports, and [`24-agent-optimize/stage-components`](../examples/24-agent-optimize.ts) for the offline prompt probe.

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
    model: 'judge-model',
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

The original example also imports `axDefaultOptimizerLogger` but does not use it; it is not required for this pattern. The original `model: 'judge-model'` is retained as an example option, not a provider model recommendation.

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

`prediction.functionCalls` contains recorded tool and child-call attempts, not dispatch counts. For example, a batch member can be recorded when reauthorization fails after `onFunctionCall` but before its handler runs. Use handler-side evidence to verify dispatch, and verify actual effects in the application when they matter; a matching `qualifiedName` establishes only a recorded attempt ([25.4.13 source map](https://unpkg.com/@ax-llm/ax@25.4.13/index.js.map), `../agent/agentInternal/runtimeGlobals.ts:203–259,632–668`, `pipelineForwardForEvaluation.ts:201–214`).

A [global execution guard](agent-observability.md#global-execution-guard) can deny a child run after the parent has observed the call. In `batch(...)`, that denial is terminal, not an ordinary rejected member result. Neither the parent observer nor a call record proves the child ran.

For model cost, use observed provider usage rather than action counts: a cutoff re-ask can spend another model request without adding an action-log turn. In the two-actor pipeline `prediction.turnCount` is the executor action-log count when the executor runs, otherwise the distiller's; it is not the total provider request count. See [usage and traces](agent-observability.md#chat-logs-usage-and-traces).

```typescript
const result = await assistant.optimize(tasks, {
  target: 'actor',
  metric: ({ prediction, example }) => {
    if (prediction.completionType !== 'final' || !prediction.output) {
      return 0;
    }

    let score = 0;
    if (prediction.output.answer.includes('Jim')) score += 0.4;
    // Score the recorded attempt here, not whether the email was sent.
    if (
      prediction.functionCalls.some(
        (call) => call.qualifiedName === 'email.sendEmail'
      )
    ) {
      score += 0.4;
    }
    if (prediction.turnCount <= 3) score += 0.2;
    return score;
  },
});
```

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
- Final outcomes have `prediction.completionType === 'final'` and populated `prediction.output`. This can include [fallback synthesis after the actor exhausts its turn budget](agent-rlm.md#mental-model), not just explicit actor completion; verify required evidence or effects separately.
- Responder targets still work but are usually low-signal for clarification-heavy tasks.

Exact source: [25.4.13 package source map](https://unpkg.com/@ax-llm/ax@25.4.13/index.js.map), embedded `../agent/agentInternal/runtimeGlobals.ts:156–161,226–266` (dispatch and recording), `../agent/agentInternal/pipelineForwardForEvaluation.ts:114–163` (evaluation calls and turn count), and `../agent/agentInternal/cutOffReply.ts:39–59` (re-asks within one actor turn).

## Delegation tuning

Expose specialists as explicit named child agents in `functions: [...]`; their invocations become normal function-call records. Tune against the same child/tool structure intended for production, covering delegation, normal tools, and direct answers.

Tell the actor child-input fields and local-only tasks. For synthesis, state the desired pattern, e.g. “call `team.writer(...)` only after narrowing tool output in JS.” Penalize needless child calls directly in the metric/judge prompt. If one training task repeatedly scores zero, inspect task ambiguity, weak schemas, or vague delegation guidance before adding optimizer rounds; these are more common causes than GEPA itself.

## Artifacts and replay

- Save the full `result.optimizedProgram` for portable/reusable configurations; do not omit save/load when reuse is requested.
- Serialize with `axSerializeOptimizedProgram(result.optimizedProgram!)`; deserialize with `axDeserializeOptimizedProgram(saved)` and apply with `agent.applyOptimization(...)`. The working agent example explicitly uses a component-only artifact, not a claimed bootstrapped-demo artifact; see the version-specific boundaries below.
- `result.optimizedProgram.componentMap` is the canonical saved agent-GEPA artifact and reapplies learned strings. Depending on selected targets, it can contain [stage-specific actor instructions, templates and runtime primitives](#stage-specific-actor-components), responder settings, or other exposed components. Preserve the full program, not just selected strings.
- Bootstrap's implementation saves eligible successful fresh traces in `result.optimizedProgram.demos`, with a metric budget separate from regular evaluation. In this pipeline version, the trace filtering and context-demo routing defects below prevent a working end-to-end training recipe for this shape. Raw failed traces are not saved.
- Auto-promoted undeclared inputs made runtime-only by `autoUpgrade` appear in captured traces/demos as truncated preview strings, not full values, just like declared truncate-style `contextFields`. This is expected, not corrupted saved demos; see [context handling](agent-context.md).
- Serialized JSON can be stored in localStorage, IndexedDB, or a backend for browser-safe persistence.
- Use fresh eval-safe tool state separately for baseline, optimize, and restored replay to prevent side-effect leakage. Compare the original and restored candidate under the same metric and settings on representative held-out tasks excluded from candidate selection. Inspect failed cases and enforce hard action invariants separately from the score.
- Use `apply: false` when the candidate must remain unapplied during review. Version the artifact with its program, model, dataset, metric and evaluation results; promote it explicitly and retain the previous version.

### TypeScript bootstrap trace-ID boundary

Source evidence in the [25.4.13 source map](https://unpkg.com/@ax-llm/ax@25.4.13/index.js.map):

- `../agent/optimize.ts:416–423`: `resolveAgentOptimizeTargetIds` makes `'all'` select staged actor/responder IDs, excluding their container descriptors.
- `../agent/agentInternal/optimizer.ts:187–193,225–235`: `createOptimizationProgram` removes its trace-ID filter only when **every** descriptor is selected. Otherwise it filters `getTraces()` by those selected, stage-prefixed IDs.
- `../agent/agentInternal/coordinator.ts:584–594,606–616`: the coordinator prefixes descriptors with `ctx.`/`task.`, but its evaluation fallback aggregates raw stage trace IDs. Thus switching from `'actor'` to `'all'` does not itself fix this mismatch.
- `../dsp/optimizers/bootstrapTraces.ts:3–27` and `../dsp/optimizers/gepaBootstrap.ts:34–52,89–137`: bootstrap snapshots trace-object identities before each training rollout, scores it, then retains only fresh traces from successful runs, capped by `maxBootstrapDemos`. Demos are grouped from those real traces, not copied from expected outputs or merely inferred from successful scores.

Selecting every public descriptor, including containers, removes the filter:
`target: assistant.namedPrograms().map(({ id }) => id)`. **This is not a working
bootstrap correction.** Bootstrap installs collected demos via `program.setDemos(...)` (`../dsp/optimizers/gepa.ts:400–413`).
The coordinator routes raw unprefixed context traces to the task side, whose
program validates IDs before accepting demos. With distinct public actor IDs,
the reported execution rejects `stock-context.actor`, listing only
`stock-task` and `stock-task.actor` as valid task-side IDs. Adding a routing
prefix after optimization cannot repair a compile that already threw.

The offline [`24-agent-optimize/bootstrap-boundaries`](../examples/24-agent-optimize.ts)
case asserts both boundaries: a successfully scored training rollout produces
no demos with the default target; explicitly selecting all descriptors with
distinct actor IDs rejects the real context trace during demo installation.
It bounds each path to one baseline evaluation and one training rollout with
only in-memory inventory reads. Neither is an automatic fallback.

Use `bootstrap: false` for the working agent component-artifact path, whose
round-trip retains real GEPA components and replays a held-out task with fresh
tool state. For actual algorithm-generated demonstrations and restoration, use
the public generator `BootstrapFewShot` training path exercised by
[`23-optimize`](../examples/23-optimize.ts), rather than manufacturing an agent
artifact or representing an empty demo list as successful bootstrap.

### TypeScript component-and-demo restoration limitation

In the [25.4.13 source map](https://unpkg.com/@ax-llm/ax@25.4.13/index.js.map),
`../agent/agentInternal/coordinator.ts:919–924`, `AxAgent.applyOptimization` first calls
`applyOptimizedComponents(optimizedProgram?.componentMap ?? {})` and delegates to
`primaryAgent.applyOptimization(...)` only when `componentMap` is absent.
Consequently, a GEPA artifact containing both `componentMap` and valid `demos`
would not automatically restore both through that coordinator method.
`agent.setDemos(...)` is a separate public operation (`coordinator.ts:618–651`), but it is not a blanket fix
for the earlier bootstrap compile failure. Its context router requires a `ctx.`
prefix, strips it, and matches underlying context IDs; unprefixed demos go to
the task side, which rejects unknown IDs.

This restoration omission is a source finding, not a completed rendered-prompt
probe: the real pipeline bootstrap fails before a valid saved demonstration
artifact is available in the distinct-stage shape. The working
[`24-agent-optimize/action-metric-artifact`](../examples/24-agent-optimize.ts)
round-trips and replays actual components with `bootstrap: false`; it does not
claim demo exposure, demo restoration, or demonstrated quality improvement.
The generic training example is the separate real-demonstration path.

Local cases in [`24-agent-optimize`](../examples/24-agent-optimize.ts): `action-metric-artifact` runs component tuning and restored held-out replay; `builtin-judge-validation` exhausts its one-evaluation budget on the baseline, not evolution; `bootstrap-boundaries` exposes the two demo boundaries; `dataset-boundary` rejects empty training data. Scripted responses demonstrate SDK behavior, not agent-quality improvement.

## Remote examples

- [RLM Agent Optimize](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/rlm-agent-optimize.ts): Gemini office-assistant tuning with save/load.
- [AxAgent GEPA Component Optimization](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/axagent-gepa-optimization.ts): compact support-agent GEPA run with deterministic metric and artifact replay.
