# Fix a reported Ax behavior

Start at the application's existing agent, generator, or flow entry point. Use one reported case to fix the behavior first; expand to an evaluation only if the change depends on model judgment.

1. **Reproduce the failure.** Use one reported input and the starting state that matters. Derive the expected result and required or forbidden effects from an application rule, a trusted fixture, or the user's correction—not from the program's current output. Replay with a synthetic or sanitized fixture and a fake backend; never replay production writes or messages.
2. **Find the first wrong decision.** A model's tool **request** is intent, not execution. Host **admission** (routing, argument checks, permissions, approvals) determines whether the request reaches a handler. A **receipt** from the backend or verified final state establishes the effect, not a handler entry, a successful model turn, or an assistant claim. Use [turn records](agent-observability.md#turn-records) or [runtime function call events](agent-observability.md#runtime-function-calls) to correlate those boundaries, and verify effects independently. Record only what you need; keep credentials, customer data, raw traces, and private reference answers out of committed fixtures and logs.
3. **Lock in the failure and a control.** Follow the project's runner and fixture conventions. Exercise the real route or handler against fake backends. Script a finite model reply only if needed to reach the failing path. Assert both the returned result and the relevant effects: for example, a denied write leaves no receipt, while the same write with the required approval commits exactly once. Show that the regression catches the original bug.
4. **Patch the first wrong decision and rerun.** Fix the handler, guard, route, schema, or instruction that caused the failure. Do not weaken host policy, swallow errors, or hardcode the reported input. Run the focused regression and nearby cases; report what changed, what the assertions establish, and the CI-safe command.

Choose a bundled offline pattern that matches the failure:

| Failure boundary | Pattern |
| --- | --- |
| Admission or dispatch | [15-observability/attributed-execution-guard](../examples/15-observability.ts) distinguishes denial without dispatch from allowed execution with attributed calls. |
| Answer versus actual effect | [24-agent-optimize/execution-receipt-gate](../examples/24-agent-optimize.ts) requires the exact answer and a single lookup ledger entry, rejecting a cheaper scripted responder that overstates stock. |

From the skill root, run the receipt-gate example with `bun run --no-env-file --cwd examples offline 24-agent-optimize/execution-receipt-gate`. These fixtures test controlled behavior, not provider reliability or model quality.

## When to compare policies

For prompt, model, or workflow changes that depend on model judgment, reuse existing evals. Compare the baseline and candidate on identical inputs and equivalent clean starting state, with the same verifier and permissions. Inspect failure cases as well as pass counts and reward; for a cost or latency fix, measure usage or time alongside correctness. Treat missing or incomplete measurements as inconclusive, not as zero cost or a quality win. Use validation to select a change and untouched test cases for the final comparison; see [paired evaluation](train.md#compare-policies-on-the-same-cases).

Use [GEPA](gepa.md) only when measurable model errors recur, the host policy is fixed, and existing examples and a verifier can tell better instructions or demonstrations from worse ones. A one-case regression, deterministic host bug, missing permission, or unverified outcome is not evidence that prompt optimization is needed.
