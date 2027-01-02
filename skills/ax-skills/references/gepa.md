# GEPA and Pareto optimization

Use `@ax-llm/ax` 25.6.19 `optimize(program, train, metric, options)` for reflective prompt tuning across a generator or program tree. Use `AxGEPA` or `AxBootstrapFewShot` directly for low-level control. For agent task datasets, use [agent optimization](agent-optimize.md). For inference-time `bestOfN`/`refine`, see [refinement](refine.md); for evolving context knowledge, see [playbooks](playbook.md).

GEPA and bootstrap change exposed prompt components and inference demos, not model weights. For backend SFT or RL, use [Training](train.md). An Ax optimization artifact is not a model checkpoint.

## Execution and selection contract

- Choose a cheaper `studentAI` and strong `teacherAI` for tuning. Do not confuse `optimizedProgram` with a versioned execution `plan`. The two-argument TypeScript `optimize(flowOrAgent, options)` compares routes, model assignments and permitted strategies under `budget.maxEvaluations`, not GEPA's `maxMetricCalls`. See [execution search](flow.md#execution-search) and [generated entry points](flow.md#generated-execution-search).
- Both `optimize(...)` and `AxGEPA.compile()` support a single generator or a tree-aware root (flow/agent) with registered optimizable descendants. There is no flow-only GEPA optimizer.
- GEPA edits generic string components from `getOptimizableComponents()`; a tree exposing none fails. Register child programs under the root. Selection uses measured component accept/reject history, not LLM-generated numeric scores: the teacher proposes text, metrics decide acceptance.
- With at most eight training examples, global `optimize(...)` defaults to `AxBootstrapFewShot -> AxGEPA`, retaining demos in `result.optimizedProgram.demos`; override with `bootstrap: false` or explicit bootstrap options. Direct `AxGEPA` has its own `bootstrap` option instead.
- Keep `train` and selection `validationExamples` distinct. Reserve a separate final holdout for promotion; neither `bestScore` nor an improvement on selection validation is release evidence.
- Set `maxMetricCalls` to bound GEPA evaluations, not total provider calls. Global `optimize(...)` uses at least `100` implicitly, increasing it only to fit mandatory validation passes; it never raises an explicit limit. Direct `AxGEPA.compile()` requires a positive limit. Reserve validation plus evolution rounds; for expensive trees start with `auto: 'light'` or fewer `numTrials`, then scale up.
- `result.optimizedProgram` is the best easy-to-apply candidate; `result.paretoFront` is the complete multi-objective trade-off set. Apply with `program.applyOptimization(result.optimizedProgram!)`, not only `setInstruction(...)`.
- Function/tool trace reflection uses stable component IDs where available; function renames do not break saved candidate maps.

### Baseline and bootstrap budgets

`result.baselineScore` and `result.baselineScores` measure the original program, including caller-supplied demos, before this run changes demos or components. Both global `optimize(...)` and direct `AxGEPA.compile()` measure it before bootstrap.

Baseline and final selection use the same validation subset (including GEPA's size cap), student model, `sampleCount`, metric or adapter, and scalarization. `baselineScores` holds averaged objective values; scalar metrics use `{ score: value }`. `baselineScore` scalarizes that average vector, just like `bestScore`. A dominated seed may disappear from `paretoFront` without removing the baseline metadata.

When bootstrap adds demos, budget two validation passes: original baseline and demo-seeded program. Both count against GEPA's `maxMetricCalls`. Without new demos, GEPA reuses the baseline evaluation without extra model calls. Bootstrap demo generation has its own budget/options; `stats.totalCalls` includes both bootstrap and GEPA evaluations, so it can exceed `maxMetricCalls`.

One GEPA metric call evaluates one example; a tree rollout, multiple samples, teacher reflection, and an LLM metric can each require additional provider calls. Bound bootstrap separately and account for those costs before choosing a monetary budget.

Built-in TypeScript GEPA and BootstrapFewShot forwards bypass application result-cache reads and writes (`cachingFunction`). In the [generated SDKs](flow.md#generated-flow-sdks), built-in GEPA and bootstrap evaluators also bypass result caches throughout nested flows and agent stages. A warm result cannot substitute for a candidate run. Provider prompt caching can still reuse input prefixes. Isolate custom program, tool and metric caches yourself.

Bootstrap collects only fresh traces from the current training run. A conditional child last called during baseline validation must not contribute its stale held-out trace as a demo.

## Metrics and judge boundaries

A metric returns `number` for one objective or `Record<string, number>` for Pareto optimization. Return plain numbers/object literals, keep objective names stable, and prefer normalized `0..1` scores. Every example must produce numeric scores.

Prefer cheap deterministic scoring when correctness follows from `prediction`/`example`, or when measuring cost, latency, recursion depth, or tool count. Avoid extra metric LLM calls unless explicitly requested. For qualitative non-agent tasks, use a plain typed `AxGen` evaluator rather than a custom judge abstraction; see [generators](gen.md).

For ordinary `agent.optimize(...)`, use a custom `metric` for crisp scoring; otherwise prefer its built-in judge. Normal agent users generally need neither `target` nor `metric`. Add `judgeAI` and `judgeOptions` only for a stronger/separate judge. If targeting is too broad, select `'actor'`, `'responder'`, `'all'`, or explicit program IDs; the wrapper filters GEPA components accordingly. See [agent optimization](agent-optimize.md). For stateful tasks, use the [seeded environment method](train.md#seeded-environments) rather than another metric.

```typescript
// Scalar objective
const scalarMetric = ({ prediction, example }) =>
  prediction.answer === example.answer ? 1 : 0;

// Multi-objective
const multiMetric = ({ prediction, example }) => ({
  accuracy: prediction.answer === example.answer ? 1 : 0,
  brevity:
    typeof prediction?.reasoning === 'string' &&
    prediction.reasoning.length < 120
      ? 1
      : 0.2,
});
```

## Scalar classifier example

This is a generative classifier: `rationale:string` is not a Jev output.

```typescript
import { ai, ax, optimize, AxAIOpenAIModel } from '@ax-llm/ax';

const student = ai({
  name: 'openai',
  apiKey: process.env.OPENAI_APIKEY!,
  config: { model: AxAIOpenAIModel.GPT56Luna },
});
const teacher = ai({
  name: 'openai',
  apiKey: process.env.OPENAI_APIKEY!,
  config: { model: AxAIOpenAIModel.GPT56 },
});
const classifier = ax(
  'emailText:string -> priority:class "high, normal, low", rationale:string'
);
const train = [
  { emailText: 'URGENT: Server down!', priority: 'high' },
  { emailText: 'Weekly newsletter', priority: 'low' },
];
const validation = [
  { emailText: 'Invoice overdue', priority: 'high' },
  { emailText: 'Lunch plans?', priority: 'low' },
];
const metric = ({ prediction, example }: { prediction: any; example: any }) =>
  prediction?.priority === example?.priority ? 1 : 0;
const result = await optimize(classifier, train, metric, {
  studentAI: student,
  teacherAI: teacher,
  numTrials: 12,
  minibatch: true,
  minibatchSize: 4,
  earlyStoppingTrials: 4,
  sampleCount: 1,
  validationExamples: validation,
  maxMetricCalls: 120,
});
classifier.applyOptimization(result.optimizedProgram!);
console.log({
  baseline: result.baselineScore,
  optimized: result.bestScore,
  delta: result.baselineScore === undefined
    ? undefined
    : result.bestScore - result.baselineScore,
});
```

## Pareto flow example

This independent generative example optimizes accuracy and rationale brevity across both flow nodes; the freeform rationale node is not Jev-compatible. See [flows](flow.md).

```typescript
import { ai, flow, optimize, AxAIOpenAIModel } from '@ax-llm/ax';

const student = ai({
  name: 'openai',
  apiKey: process.env.OPENAI_APIKEY!,
  config: { model: AxAIOpenAIModel.GPT54Mini },
});
const teacher = ai({
  name: 'openai',
  apiKey: process.env.OPENAI_APIKEY!,
  config: { model: AxAIOpenAIModel.GPT54 },
});
const wf = flow<{ emailText: string }>()
  .n('classifier', 'emailText:string -> priority:class "high, normal, low"')
  .n(
    'rationale',
    'emailText:string, priority:string -> rationale:string "One concise sentence"'
  )
  .e('classifier', (state) => ({ emailText: state.emailText }))
  .e('rationale', (state) => ({
    emailText: state.emailText,
    priority: state.classifierResult.priority,
  }))
  .r((state) => ({
    priority: state.classifierResult.priority,
    rationale: state.rationaleResult.rationale,
  }));
const train = [
  { emailText: 'URGENT: Server down!', priority: 'high' },
  { emailText: 'Weekly newsletter', priority: 'low' },
];
const validation = [
  { emailText: 'Invoice overdue', priority: 'high' },
  { emailText: 'Lunch plans?', priority: 'low' },
];
const metric = ({ prediction, example }: { prediction: any; example: any }) => {
  const accuracy = prediction?.priority === example?.priority ? 1 : 0;
  const rationale = typeof prediction?.rationale === 'string'
    ? prediction.rationale
    : '';
  const brevity = rationale.length <= 40 ? 1 : rationale.length <= 80 ? 0.5 : 0.1;
  return { accuracy, brevity };
};
const result = await optimize(wf, train, metric, {
  studentAI: student,
  teacherAI: teacher,
  numTrials: 16,
  minibatch: true,
  minibatchSize: 6,
  earlyStoppingTrials: 5,
  sampleCount: 1,
  validationExamples: validation,
  maxMetricCalls: 240,
});
for (const point of result.paretoFront) {
  console.log(point.scores, point.configuration);
}
wf.applyOptimization(result.optimizedProgram!);
console.log(result.optimizedProgram?.componentMap);
```

A Jev student is possible only for a compatible decision signature; reflection and instruction proposals need an explicitly generative teacher. These examples use `sampleCount: 1`, not native Jev multi-completion sampling. Optimization changes exposed program components, not model weights, authoritative facts, host policy or approval; it does not automatically calibrate probabilities or guarantee improvement.

Keep training, tuning and final held-out examples separate. Evaluate task-specific semantic labels **and host outcomes**, including negatives, ambiguity, overlap/precedence, missing/stale facts, paraphrase/negation, option order and source mismatch. Deterministic metrics suffice where labels/facts settle correctness; fixture probabilities are not evaluation targets. See [Ax composition and optimization](typesafe.md#ax-composition-and-optimization).

For Jev user-feedback loops, use the [decision feedback lifecycle](typesafe.md#feedback-data-flywheel): distinguish evidence repair, exposed instruction/demo optimization, playbook lessons and application-owned threshold/policy tuning from model-weight training. Verify labels and feedback provenance, prevent train/tuning/test leakage, evaluate against the current baseline and promote versioned artifacts explicitly; GEPA does not collect user feedback or operate a production learning loop for the application.

## Options and teacher permissions

```typescript
const optimizer = new AxGEPA({
  studentAI,
  teacherAI,
  numTrials: 20,
  minibatch: true,
  minibatchSize: 5,
  minibatchFullEvalSteps: 5,
  earlyStoppingTrials: 5,
  minImprovementThreshold: 0,
  sampleCount: 1,
  seed: 42,
  verbose: true,
});
```

`numTrials` counts reflection/evolution rounds. `minibatch` reduces per-round evaluation cost; `minibatchSize` sets examples per minibatch. `earlyStoppingTrials` stops repeated non-improvement; `minImprovementThreshold` rejects tiny gains. `seed` stabilizes sampling for demos/tests. The example also preserves `minibatchFullEvalSteps`, `sampleCount`, and `verbose`.

`teacherOptions` supplies AI service options for GEPA feedback/proposals and global `optimize(...)` bootstrap demo runs. An `isExpensive` teacher (e.g. OpenAI `o3-pro` or `gpt-5.5-pro`) is rejected unless `teacherOptions: { useExpensiveModel: 'yes' }` is set.

## Artifacts and persistence

Single-generator components live in `optimizedProgram.componentMap`; instruction keys are `${programId}::instruction`, while descriptions and other components have separate keys. Tree runs use full component keys. Pareto candidate maps live in `point.configuration.componentMap`.

Prefer `axSerializeOptimizedProgram(...)` / `axDeserializeOptimizedProgram(...)` for persistence shared by browsers and Node. The source also provides this plain JSON save/reapply pattern:

```typescript
const { optimizedProgram, paretoFront } = result;
program.applyOptimization(optimizedProgram!);
const saved = JSON.stringify(optimizedProgram);
const loaded = JSON.parse(saved);
program.applyOptimization(loaded);
```

Baseline fields are result metadata, not part of the optimized artifact. Save `baselineScore` and `baselineScores` separately alongside serialized artifacts for experiment comparisons. These fields are optional on the shared result type; other optimizers may omit them.

## Failure diagnosis

- Budget-too-small error: increase `maxMetricCalls` until required validation passes fit (two when bootstrap adds demos); explicit limits are never raised.
- Components never change: each failed teacher call emits `gepa_teacher` through the optimizer `logger` (default: student AI logger); `verbose: false` silences it. Check expensive-teacher permission.
- Empty/poor Pareto front: ensure metrics return numbers for every example.
- No tree effect: register children and expose optimizable components.
- Partial artifact application: use `applyOptimization(...)` so the full tree receives `componentMap`.

## Examples

Local contracts: [`23-optimize`](../examples/23-optimize.ts), cases `bootstrap-gepa-artifact`, `bootstrap-traces`, `direct-gepa`, `pareto`, `budget-boundary`, and `qualitative-metric`. These exercise real optimizer selection and artifact application with scripted model I/O, not demonstrated model-quality gains.

Original upstream example filenames (inside `src/examples/`, not local dependencies): `optimize.ts`, `gepa.ts`, `gepa-flow.ts`, `gepa-train-inference.ts`, `gepa-quality-vs-speed-optimization.ts`, and `axagent-gepa-optimization.ts`. Agent artifact replay belongs in [agent optimization](agent-optimize.md#artifacts-and-replay).
