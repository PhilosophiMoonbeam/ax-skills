# Fix a reported Ax behavior

Start at the application's existing agent, generator, or flow entry point. Fix the reported behavior before tuning the model or introducing an eval harness.

1. **Reproduce the failure.** Use one reported input and the starting state that matters. Derive the expected result and required or forbidden effects from an application rule, a trusted fixture, or the user's correction—not from the program's current output. Replay with a synthetic or sanitized fixture and a fake backend; never replay production writes or messages.
2. **Find the first wrong decision.** A model's tool **request** is intent, not execution. Host **admission** (routing, argument checks, permissions, approvals) determines whether the request reaches a handler. A **receipt** from the backend or verified final state establishes the effect, not a handler entry, a successful model turn, or an assistant claim. Use [turn records](agent-observability.md#turn-records) or [runtime function call events](agent-observability.md#runtime-function-calls) to correlate those boundaries, and verify effects independently. Record only what you need; keep credentials, customer data, raw traces, and private reference answers out of committed fixtures and logs.
3. **Patch the cause and rerun.** Fix the handler, guard, route, schema, or instruction that first went wrong. For a deterministic defect, exercise the real route or handler against fake backends; add a finite scripted reply only when model output is needed to reach the failing path. Do not weaken host policy, silently swallow a failure, or hardcode the reported input.
4. **Keep a fast CI regression.** Use the project's existing runner and fixture conventions; use `node:test` if a Node project has no runner. Cover the reported failure and one nearby control; for example, a denied write must leave no receipt, while the same write with the required approval must commit once. Assert both the returned result and the relevant calls or effects. Establish that the focused test catches the original bug and passes with the patch, then run nearby cases. Report what changed, what the check proves, and the exact CI-safe command.

Start with the failure boundary:

- **Tool schema:** [`03-tools-streaming/responses-optional-arguments`](../examples/03-tools-streaming.ts) accepts a required nullable cursor for the first page; omitted or wrong-type values never reach the handler.
- **Admission:** [`15-observability/attributed-execution-guard`](../examples/15-observability.ts) distinguishes denied entry without dispatch from allowed execution with attributed calls.
- **Answer and effect:** [`24-agent-optimize/execution-receipt-gate`](../examples/24-agent-optimize.ts) checks the exact answer and one lookup ledger entry, rejecting an answer that overstates stock.

From the skill root, run `bun run --no-env-file --cwd examples offline 24-agent-optimize/execution-receipt-gate`, substituting the exact case ID as needed. These fixtures test controlled behavior, not provider reliability or model quality.

## When to compare policies

For prompt, model, or workflow changes that depend on model judgment, reuse existing evals. If you need a [paired evaluation](train.md#compare-policies-on-the-same-cases), use `await env.compare({ baseline, candidate }, { split: 'validation', verifyPairs: true, diagnostics: true })`. Forward each policy's `runOptions`. Restore the same initial state and permissions in a fresh world per attempt; matching inputs, references and check names do not prove equivalent effects.

Inspect `checkChanges` and failed seeds, not just pass counts or reward. Measure cost or latency alongside correctness; missing usage is not zero cost. For stochastic runs, repeat with `trials` and inspect `report.summary()` by trial. Reserve untouched test cases for the frozen choice: `compare` defaults to `test`. See [`40-training/paired-comparison`](../examples/40-training.ts).

Use [GEPA](gepa.md) only when measurable model errors recur, the host policy is fixed, and existing examples and a verifier can tell better instructions or demonstrations from worse ones. A one-case regression, deterministic host bug, missing permission, or unverified outcome is not evidence that prompt optimization is needed.

Further reading: [fixing an agent and choosing when to optimize](https://github.com/ax-llm/ax/blob/25.6.19/website/content-src/templates/agents-improve.md).
