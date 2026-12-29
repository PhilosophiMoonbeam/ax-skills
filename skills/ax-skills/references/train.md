# Train the model behind an Ax program

Training updates model weights or a LoRA adapter. [GEPA](gepa.md) changes prompt instructions and demonstrations; [ACE playbooks](playbook.md) add lessons to context. Neither prompting nor training grants authority. Keep tool permissions, runtime isolation, approvals, and limits in the host. Train against synthetic or authorized data with read-only or simulated effects.

For stateless tasks, reuse optimizer examples and a deterministic metric: `{ prediction, example } → number`. For stateful tasks, use a seeded environment. **SFT** teaches the model to reproduce accepted replies from verified teacher runs. **GRPO** samples several policy runs per example and learns from their relative rewards. Tinker's SDK adapter uses score minus group mean and skips equal-score groups. Evaluate both against a held-out baseline.

## Seeded environments

Use `environment({ name, seed, count, counts, setup, reset, generateTask, verify, objectives, teardown })` from `@ax-llm/ax`. `count` sets the default split size; override individual sizes with `counts: { validation: 20, test: 40 }`. Each descriptor contains `split`, `seed`, and `difficulty`. Train, validation, and test seeds are disjoint. Make the generated data vary by seed and check for duplicate content across splits; disjoint seeds alone do not prevent leakage.

1. Allocate a fresh sandbox in `setup`; restore initial state in optional `reset`. Generate `{ input, expected }` deterministically from the descriptor and world. Pass only public `input` to the model. Keep `expected` out of example descriptors, prompts, metadata, tool results, and logs. Release world resources in `teardown`.
2. In `verify`, return nonempty named boolean checks, e.g. `{ correctTotal, finalBalance, noUnauthorizedWrites }`. Check final state and recorded effects, not just the reply or a claimed tool action. For default grading, any failed check scores zero; passing runs score one without objectives, or are ranked by named `minimize(value, scale)` / `maximize(value, scale)` objectives.
3. For partial credit, return `{ checks, reward, info }` with a finite scalar `reward`; zero and negative values are valid. The reward replaces the default score but does not change `passed`, which requires every check. GEPA search and RL use the scalar even for failed checks. Failed checks block verified SFT (`env.collect`) and GEPA demos independently of score; GEPA demo score thresholds still apply. Omit `reward` for default grading. Throw for infrastructure failures or invalid grades; do not turn these into learning rewards. Only put public diagnostics in `info`.
4. Run `env.audit(probes)` before tuning. Give each probe a name, expected `passes` flag, and trusted `predict({ expected, world, input })` callback. Include correct predictions, single-fact mutations, and a correct answer with a forbidden side effect. Audit can see private references, unlike ordinary policies. Inspect its failures; probes do not replace end-to-end runs.
5. Use `env.evaluate(policy, { split, concurrency })` for inspection. A trusted callback can bind tools to `world`; give the model only `input` and forward `onTurnRecord` to record usage and support `env.collect(policy)`. Cap observations/completion size, model calls (including helpers and retries), wall time, and tool calls/effects in the host. A spent budget ends the attempt; do not count timeout, lost transport or missing grades as wrong answers. Use concurrency only when worlds, programs, clients and cleanup can safely overlap.

For stateful GEPA, use `await agentProgram.optimize(env, options)` with a matching agent signature and **no second metric**. The environment supplies train and validation cases and the verifier. Set `maxMetricCalls` for search, not as a replacement for per-attempt limits. If the agent's existing tools need the current world, use `withWorld` to bind it through host-owned async context. Verifier errors stop the search.

## Compare policies on the same cases

For a [reported bug](improve.md), start with a focused regression. For a broader comparison, reuse existing evals. Freeze the task generator, verifier, permissions, and initial data. Create a separate world and program per attempt; do not let one policy's writes, memory, or cached results reach another. Reserve disjoint test cases for the frozen choice.

**TypeScript `@ax-llm/ax@25.6.16`.** The policy receives `world`, `input`, the scenario fields, and `onTurnRecord`. Bind tools to that world and pass `{ onTurnRecord }` to `program.forward(llm, input, { onTurnRecord })`. The recorder supplies turns, not proof of effects. See the [published declarations](https://unpkg.com/@ax-llm/ax@25.6.16/index.d.ts) and [tagged implementation](https://github.com/ax-llm/ax/blob/ffc7f93/src/ax/train/environment.ts#L252-L308).

- **While iterating**, call `await env.evaluate(baseline, { split: 'validation' })` and `await env.evaluate(candidate, { split: 'validation' })` separately. `evaluate` defaults to `test`, so specify validation both times. Match results by `scenario.split`, `seed`, and `difficulty`. Privately check that regenerated inputs, references, and required check names agree per case. Reject missing, duplicate, or changed pairs. Inspect `checks` and final effects even when both runs fail.
- **After selection**, use `await env.compare({ baseline, candidate }, { concurrency: 1 })`. The only comparison option is `concurrency` (default `1`, across scenarios). It runs **test** cases and returns an array, pairing by position against the first policy. Seeds do not verify identical tasks; keep the same host-side checks. Inspect each row's `runs`; count whole-case pass flips (`improvements`, `regressions`) separately from score `wins`, `ties`, and `losses`. A higher reward can still fail a mandatory check.

### Newer publication and main only

The [upstream comparison implementation](https://github.com/ax-llm/ax/blob/c35b56a4/src/ax/train/environment.ts#L513-L564) and [environment guide](https://github.com/ax-llm/ax/blob/c35b56a4/docs/ENVIRONMENTS.md#compare-policies-on-the-same-cases) describe a newer TypeScript API. **Do not pass these additions to the pinned `compare`**: an ignored validation split could consume test cases.

- `split` defaults to `test`; select `validation` for iteration. `verifyPairs` defaults to `false`. When enabled, Ax compares each regenerated input and private reference with the first snapshot for that scenario before running the policy, and rejects changed required check names for the same scenario across policies or trials. Use plain JSON data (dense arrays, finite numbers excluding negative zero, no `undefined`); object key order does not matter, array order does. The host still restores external state.
- `trials` defaults to `1`. Each trial uses fresh worlds for the same seeds. Even trials reverse policy execution order; rows stay in declaration order against that trial's first declared policy. Repetitions increase attempts, not distinct cases. Sparse `checkChanges` entries list improved and regressed seeds for each changed check, even on cases that still fail.
- `diagnostics` defaults to `false`. Forward the policy's `runOptions` intact: it carries `onTurnRecord` and, when enabled, an attempt-specific `usageContext.runId`. Preserve that ID when adding metadata. Counters cover the policy invocation, not setup, verification, or teardown. Inspect calls, tokens, latency, retries, corrections, execution errors, and tool dispatches, failures, rejections, or interrupted calls. Missing observations can leave calls or tokens null; no counter proves a write.
- `report.summary()` gives `distinctCases`, policy totals and `byTrial` failures with seeds and check names. It omits predictions, turns, private references, and verifier info. Keep names non-sensitive; serializing the full report exposes raw runs.

## Record calls and preserve the reply format

Pass `onTurnRecord` to `forward` on `agent()`, `ax()`, or `flow()`. Ax awaits the callback; a throw or rejection stops the foreground run without undoing earlier work. Do not assume records are deep-cloned. Model-backed tombstones run in the background: their records can arrive out of order relative to other stages, and callback failures there are non-fatal. Each `AxTurnRecord` describes a model call with a reply, not a transport failure without one. See [turn records](agent-observability.md#turn-records) and the [offline training examples](../examples/40-training.ts).

| Field | Meaning |
| --- | --- |
| `identity` | `agentId`, `stage`, `componentId`, zero-based `turn`, and optional `runId` from `usageContext.runId`. Validation retries share turn identity. |
| `messages`, `functions?`, `responseFormat?` | Prompt as sent at the Ax request boundary, without internal assistant `finishReason`, and the request's optional function definitions and response format. |
| `outputContract` | `json_schema`, `json_object`, `function`, or `text`. `function` includes requests that offer `__axOutput` beside other tools, not just requests that force it. `AxChatLogEntry.outputContract` uses the same classification. Do not infer it from prompt wording. |
| `reply`, `functionCalls?`, `usage?` | First result's reply text, optional calls (`id?`, `name`, `arguments`), and optional token usage. A function reply may have no text. |
| `accepted`, `correction?`, `execution?` | Whether Ax used the reply, any correction sent on refusal, and, for agent code that ran, `{ code, output, isError }`. `output` is the logged output shown to the next turn; an accepted reply can still fail at runtime. |

Agents label stage calls `agent.stage.<stage>` (distiller, executor, responder, or summarizer). Summarizer turns are counted separately from zero per run. Unstaged `llmQuery` calls are not turn records. AxGen uses `gen.<stage>`, turn `0`, and the constructor or forward `stage` (`gen` when unset). AxFlow uses stage `<node>` and `flow.node.<node>`, counting runs of that node in the forward; a flow-level `stage` does not replace it. Calls inside an agent node keep their agent stages.

Use `agent.getReplyContract('executor')` or `'distiller'`, or call `AxAgent.replyContractFor(signature, config, stage)` without supplying an agent instance or running the program. The contract supplies `language`, `codeFieldName`, `codeFieldTitle`, and `outputFields` (`name`, `title`, `isOptional`). Use `gen.getReplyContract()` for generator fields and `flow.getNodeNames()` with `flow.getReplyContract(node)` for node contracts. For scripted replies and SFT targets, use the matching representation: `<title>: <value>` for text, an object keyed by field name for JSON, and an `__axOutput` call with those arguments for native function output. Preserve accepted replies, including function arguments where applicable, rather than replacing them with bare code, final answers, or runtime output. Keep client features consistent between collection and training.

When exporting SFT rows directly from a recorder, filter for verified passing runs, then accepted turns from the stages you intend to train, excluding code-execution errors. Pair each retained reply with that turn's actual prompt, including any correction context.

Python `check_reply(contract, text)` checks code-stage reply text without executing it. It returns extracted code or raises `ValueError`; pass `strict_json=True` for a stage that requires JSON. This is a shape check, not a runtime or safety check. `code_reply(contract, code)` builds JSON with the code under the contract's field name. It does not produce a text label or native function-call envelope. Use it to rebuild JSON targets, not to overwrite a different accepted representation.

## Serve a TypeScript agent to Python

`AxStepServer` owns the runtime and scoring; the trainer supplies completions. The in-process call below needs no network, provider, or credentials. A reset parks the first policy call; the `finally` block frees the episode if left open.

```ts
import { AxJSRuntime, AxStepServer, agent } from '@ax-llm/ax';

const steps = new AxStepServer({
  program: () =>
    agent('question:string -> answer:string', { runtime: new AxJSRuntime() }),
  metric: ({ prediction, example }) =>
    (prediction as { answer?: unknown }).answer ===
    (example as { answer: string }).answer ? 1 : 0,
  capacity: 4,
  timeoutMs: 30_000,
});

try {
  const { status, body } = await steps.handle({
    method: 'POST',
    path: '/step/reset',
    body: { example: { question: 'What is 2 + 3?', answer: '5' }, run_id: 'demo' },
  });
  if (status !== 200) throw new Error(`Reset failed: ${status}`);
  if (body.done === false) {
    // Inspect body.observation or hand it to a policy before POST /step.
    await steps.handle({ method: 'DELETE', path: `/step/${body.episode_id}` });
  }
} finally {
  await steps.shutdown();
}
```

- For an environment, use `env.stepServer({ program, bind, support, capacity })`, not a second metric. `program` is a fresh, world-independent contract factory; optional `bind(world)` builds a fresh agent with tools for that sandbox. Otherwise the factory also makes the worker. `/step/examples` lists descriptors for the configured split (default `train`). Reset rejects unserved seeds and difficulty above `maxDifficulty`; non-training splits require the configured difficulty. The host generates references privately and returns `score`, `passed`, `checks`, and `objectives`.
- For a plain server, supply `metric` or an async `run(client, example, options)` returning `{ prediction, score, info?, error? }`. `metric` receives the whole example; ordinary forwarding sees only signature inputs. With `run`, `program` only supplies contracts. Create fresh agents in `run` and pass the furnished options to every forward. The server owns `onTurnRecord` and `abortSignal`; a nonempty reset `run_id` overrides `usageContext.runId`.
- `stages` defaults to `['executor']`. With `support`, other stages and unstaged helpers go to it; without `support`, the trainer answers them untrained. Override by name or `helper` with `routes`, e.g. `{ responder: 'policy', helper: 'support' }` with a support client. A trained stage cannot route to support, and an explicit support route requires a support client. The summarizer is a stage and is untrained by default.
- `features` defaults to `{ functions: false, streaming: false }` for prompt rendering. Keep those defaults for a text-only policy; advertising different features changes the prompt and may require another completion representation. A plain server's `examples` accepts an array or a sync/async supplier. `timeoutMs` defaults to five minutes for waiting on progress or reclaiming idle episodes. `errorScore` defaults to `0` for failed policy runs.

### `ax-step/1` lifecycle

Use JSON bodies. A client must accept any revision of `ax-step/1`; a missing `revision` means 1. Revision 2 adds optional finish reasons, result info, and the examples endpoint. The TypeScript server here reports revision 3; read advertised candidate names and metadata rather than assuming they are available on every host.

| Request | Response |
| --- | --- |
| `GET /step/info` | Protocol/revision, trained `stages`, advertised `capacity` (zero means no advertised limit), `reply_contracts`, `candidates`, public `metadata`, `support`, and render `features`. Contracts describe executor and distiller replies. |
| `GET /step/examples` | `{ examples: [...] }`, or `404` if unavailable. Each row can be sent to reset. |
| `POST /step/reset` with `{ "example": {"question":"What is 2 + 3?","answer":"5"}, "run_id":"demo" }` | First observation or terminal result. A custom `run` may score the example without calling a model. Inspect `done` first; a result with `turns: []` needs no policy reply, keeps its score in the group, and has no gradient. |
| `POST /step` with `{ "episode_id":"step-1", "completion":"", "finish_reason":"length" }` | Next observation or terminal result. Use the returned episode ID. Optional `prompt_tokens` and `completion_tokens` are usage counts. |
| `DELETE /step/{episode_id}` | `{ episode_id, done: true, status: "abandoned" }`; invalidates the ID and requests cancellation. An in-flight step for that episode returns `410 episode_gone`; deleting it again returns `410` too. The slot remains occupied through cleanup. |

A parked response is `{ episode_id, done: false, observation: { identity, messages, functions, response_format } }`. A terminal response is `{ episode_id, done: true, status, score, error, prediction, turns }` with nonreserved grading fields from `info` at the top level. Public metadata returned by `prepare` appears on the observation and terminal result; Python keeps terminal extras in `Run.info`. Each staged turn contains `{ trained, from_trainer, finish_reason, record }`. Pair sampled tokens only with stage calls marked `from_trainer`, in order. A trainer-answered helper has no `identity.stage` and no result turn; exclude it from pairing. `finish_reason` is null for support turns.

Send `finish_reason: 'length'` for a token-limit cutoff, not for malformed output. Completion text can be empty or nonempty; nonempty text that fails extraction also takes the cutoff path. A cutoff reasks without running the partial actor code; its record has no correction or execution. Missing or null finish reason means `stop`; a malformed `stop` reply takes the validation and correction path. Other finish reasons are invalid.

Protocol errors are `{ error, message }`. Fix `400 invalid_body`, `400 invalid_example`, `400 invalid_candidate`, or `404 not_found` before continuing. Do not resend a step after `409 nothing_awaiting` or replay a POST with uncertain delivery; a duplicate could answer a later observation. Abandon if possible and start a fresh run. Wait for admission on `503 no_capacity` (full, expired or canceled admission); on `503 server_closed`, stop submitting to that host. Python groups both as HTTP 503 and can retry them, `410 episode_gone`, or `504 episode_timeout` by restarting the whole run with backoff. If retries are exhausted, surface the error rather than supplying a reward. Do not retry irreversible effects.

Return an ordinary grade for an incorrect outcome. An explicit `run` result with `error`, or an ordinary agent failure on the default forwarding path, produces HTTP 200 with `status: 'failed'` and `errorScore`. `500 episode_failed` reports infrastructure errors: e.g. a support outage, thrown custom `run` or grader error, or non-finite grade. A callback that throws a timeout is not the server's `504` wait expiry. Never train on these protocol errors.

### Bind HTTP at the host boundary

Bind a dedicated listener to `127.0.0.1:8090` for a trusted local trainer, or put it behind a private authenticated TLS gateway. `AxStepServer` does not authenticate requests; episode IDs are not credentials. The stock `RemoteAgent(url, timeout=...)` does not expose an auth-header parameter. For a remote trainer use an authenticated tunnel or a client/transport that supplies gateway credentials. Keep an episode on the same server instance across requests and isolate clients that must not access each other's examples or episodes.

At the HTTP boundary, authenticate and constrain methods and routes before dispatch. For POSTs, require JSON, enforce a byte limit while reading (not only `Content-Length`), bound body-read time, return `413` on overflow and JSON `400 invalid_body` on bad JSON. Pass the HTTP method, URL pathname, and parsed body to `handle`; write its status and JSON body. Catch unexpected adapter errors without leaking internals. Bound concurrent requests, response sizes, and tool execution separately from `capacity`; let an authorized request wait long enough for the configured `timeoutMs`. Avoid logging prompts, replies, tool outputs, examples, or credentials. Expose `examples` only when the trainer may read all the offered labels and data.

Use one admission controller. Set positive `capacity` alone for immediate rejection at the limit. Add positive `queueSize` and finite `queueTimeoutMs` for bounded FIFO waiting, including through cleanup. With an external pool that already enforces bounded, cancelable admission, set only `physicalCapacity`; it advertises the pool size but does not enforce it. Size trainer concurrency across workers to the advertised limit; a lockstep batch that opens too many episodes can wait on slots it already holds.

Pass a request `signal` to `handle`: abort it on premature HTTP disconnect, not on successful delivery of a parked observation. Use `DELETE` when the episode ID is known, and run `reap()` periodically to reclaim idle episodes. Cancellation invalidates the ID before grading or teardown necessarily finishes. Abort is cooperative; bound runtime/tool work independently, and do not rely on cancellation to undo effects.

On shutdown stop HTTP admission, clear the reaper, and `await steps.shutdown()` before releasing shared simulators, runtimes, or grader resources. `close()` requests cancellation but does not join callbacks. If an optional shutdown wait signal aborts, leave resources open and wait again.

## Run Python training

Use [`axllm==25.6.16`](https://pypi.org/project/axllm/25.6.16/) on Python 3.10+. Core `axllm.train` needs no extra; install only the engine extra you need (`[trl]`, `[verl]`, or `[tinker]`).

For a Python-owned simulator, use `from axllm.train.environment import environment` and supply `setup`, `program(world)`, `generate_task(world, case)` returning `(inputs, expected)`, and `verify` returning named checks. Audit on validation cases with `env.audit({name: (should_pass, probe)})`. Use `env.collect(teacher_policy)` for verified SFT rows or `env.train(client, renderer=renderer, curriculum=Curriculum())` for Tinker SDK GRPO.

- `rollout` returns one scored `Run`; `rollout_groups(..., n=8)` repeats each example and reports scores and advantages. `Episode` exposes `reset()`, `step(completion)`, and `abandon()`; `lockstep_rollouts` batches policy calls. `Observation` exposes messages, stage and turn, and episode/run IDs for batch correlation. A policy returns text or `Completion`; token trainers need the actual sampled token IDs, prompt IDs, and log probabilities, not retokenized reply text. In-process policy or metric exceptions are setup errors, not low-scoring attempts.
- `sft_records(runs)` rejects errored runs and any `passed=False` or failed named check. Its default bypasses the scalar cutoff only when `checks` is present and all checks pass; `passed=True` alone still needs `score >= 1`. Explicit numeric `min_score` also filters structured passes; explicit `min_score=None` disables only the scalar cutoff. The helper keeps accepted trained turns, excludes runtime errors unless `allow_runtime_errors=True`, and supports `prompt_completion=True`. Keep accepted retries with their actual prompt context. It exports assistant text, not native function-call envelopes.
- For a remote agent, `from axllm.train.remote import RemoteAgent`; use `RemoteAgent('http://127.0.0.1:8090')` as `program` for rollouts or engine adapters. Omit client `metric` and `support`. `stages=None` follows the server; an explicit list must match. `remote.examples()` reads offered examples or raises on 404. Size aggregate concurrency to capacity, especially when workers share the server; lockstep waves open their episodes before stepping.
- Step servers serve agents only. Train AxGen or AxFlow directly as Python programs: pass `ax(...)` or a fresh `flow()` factory to `rollout` or `rollout_groups` with `policy` and `metric`. `default_stages(program)` uses executor for agents, generator stage for AxGen, node stages for AxFlow, and server stages for `RemoteAgent`. To train only one flow node, pass its name in `stages` and optionally supply `support` for the rest. Direct rollouts without turn records are rejected; this does not apply to a custom server `run` that returns a terminal result at reset.

### Sequence coverage and engine choice

TRL GRPO and verl train one token sequence per run. With default executor rendering, `training_sequence` retains the first trained turn and compatible correction retries; later turns still affect the reward. Monitor `axllm/turn_coverage` (TRL) or `axllm_coverage` (verl). With [`promptLayout: 'append'`](agent-rlm.md), each executor prompt extends the previous one with the used reply and new action results and changed inputs. The log grows without compaction, checkpoint summaries are disabled for the executor, and the first system prompt stays fixed. A function-call reply or an unusable reply can break the prefix. Distiller and responder keep default rendering. Tinker can split a run into multiple datums when the prefix breaks and train across those segments.

| Engine | Workflow |
| --- | --- |
| Hugging Face TRL | `axllm.train.trl.sft_dataset` for `SFTTrainer`; use a prompt/completion dataset and completion-only loss. For `GRPOTrainer`, use `example_dataset`, `grpo_rollout_func`, and `metric_reward`. Raise SFT `max_length` to fit the prompt and target. Match GRPO generation group size to the rollout; use capacity-aware `lockstep` waves for remote runs. |
| verl | Register `axllm.train.verl.AxAgentLoop` in `actor_rollout_ref.rollout.agent.agent_loop_config_path`. The loop returns the metric score as reward; no separate reward function. Set rollout `prompt_length` and `data.max_prompt_length` so the first prompt fits. Use bounded per-process `concurrency`; retries can restart lost remote episodes and report `axllm_attempts`. |
| Tinker SDK | `axllm.train.tinker_sdk` drives the SDK clients directly, without the cookbook RL driver. Provide the model's renderer; use `sft_train` or `grpo_train`, `save_checkpoint` or `save_as`, then `ai_from_checkpoint` for Python sampling. The loops block on SDK calls; run outside an active event loop. Call `check_access()` before a job and keep finite call timeouts. |
| Tinker cookbook | `axllm.train.tinker.AxDatasetBuilder` plugs into the cookbook's RL loop. Supply support for untrained stages that need a model; unlike the direct SDK loop, the cookbook does not sample them. `sft_dataset_builder` reads JSONL rows and needs at least one full batch. An episode ended at reset contributes reward and no samples. |

In the direct SDK adapter, `TinkerPolicy` samples for rollouts and returns a `Completion` with exact prompt and sampled token IDs and sampled log probabilities. `TinkerAI` is an Ax AI client that reports usage and honors request `max_tokens` and `temperature` overrides; `ai_from_checkpoint` returns one. The default `reply_of(message)` strips thinking and uses `__axOutput` arguments as reply text when present. Pass `reply_of=` to either class, `ai_from_checkpoint`, or `grpo_train` to customize extraction. On a token-limit cutoff, `TinkerPolicy` returns empty text and `finish_reason="length"`, with decoded partial reply text in `Completion.extra["partial_text"]` and sampled tokens retained.

SDK waits default to 600 seconds; keep finite limits. Timeouts and billing, authentication, or permission errors end the loop; a `TinkerPolicy` that hits one raises it immediately on later calls. For direct SDK GRPO on a local non-agent program, omitting `stages` trains all recorded stages except agent summarizer calls; supplying `support` in that case requires explicit `stages`. Remote training follows the server's stage selection. `grpo_train` requires `group_size >= 2` and rejects held-out Ax scenarios; serve and use separate training and test splits.

Inspect `result.report()` before comparing checkpoints. Check `effective_groups`, weighted `loss_tokens`, `optimizer_updates`, and `signal_updates`. Sampled tokens, completed groups, or a saved checkpoint do not prove a meaningful update. `"zero meaningful updates"` is not evidence of learning; `"updated"` is not evidence of held-out improvement. Keep policy usage separate from support usage; missing usage does not mean zero cost.

Prepare verl data on a CPU-only machine with `from axllm.train.verl_data import example_rows, example_of`; neither imports verl. Write `example_rows(examples)` to parquet with a compatible writer. A row uses the example's `ability`, else the string or callable `ability=` (default `'agent'`). `example_of(sample)` reads `extra_info.example`, falling back to the last `raw_prompt` message's JSON object. The verl adapter re-exports both helpers when installed.

### Tinker access and checkpoint serving

For a first Tinker run without local accelerators, the documented free-tier model is `thinkingmachines/Inkling-2-Mini:peft:65536:free`. Check current [pricing and access](https://axllm.dev/typescript/training/tinker/) before choosing it. Keep `TINKER_API_KEY` on the host; use `check_access()` to surface billing refusal before a job. Offline checks and tagged example commands do not establish hosted access, real optimizer updates, cost, or model-quality gains.

Tinker Serving is a paid beta. End the session that saved the sampler checkpoint first (e.g. close the service successfully) and use a serving ID for the same base model as the LoRA. In TypeScript create `ai({ name: 'openai-compatible', apiKey, apiURL, config: { model } })` with `TINKER_API_KEY`, the literal base URL `https://serving.thinkingmachines.dev/prod/oai/api/v1` (no `/chat/completions` suffix), and a composite `model` such as `thinkingmachines/Inkling-2-Mini:peft:262144:serving;tinker://<run>/sampler_weights/<name>`. Use the actual sampler path, not a training-state checkpoint. Serving is separate from SDK sampling via `ai_from_checkpoint`.

## Generated-language training skills

Python runs the training engines. Serve an agent from another process over `ax-step/1` to Python `RemoteAgent`. Keep the fresh agent factory, runtime and support model on the host; read its reply contracts rather than copying TypeScript prompt or option shapes.

| Agent host | Native step server |
| --- | --- |
| Python `axllm==25.6.16` | `axllm.train.remote.StepServer(make_agent, metric=metric, capacity=8)`. `start()` returns a loopback URL; call `stop()` and wait for `shutdown(timeout=...)` to return true before releasing resources. |
| [Go at the `25.6.16` revision](https://pkg.go.dev/github.com/ax-llm/ax/packages/go/train@v0.0.0-20261226201813-ffc7f93d7df7) | `steps, err := train.NewStepServer(options)`. Check `err`, run `go steps.ReapUntil(ctx)` and serve `steps` as an `http.Handler`. Check `steps.Shutdown(ctx)` before releasing resources. |
| Java `dev.axllm:ax` | `dev.axllm.ax.AxStepServer` is a JDK `HttpHandler`; `start(host, port)` starts HTTP and reaping, and `stop()` stops serving. [Maven Central `25.5.0`](https://repo.maven.apache.org/maven2/dev/axllm/ax/25.5.0/) serves revision 2; the [tagged `25.6.16` source](https://github.com/ax-llm/ax/blob/25.6.16/packages/java/dev/axllm/ax/AxStepServer.java) serves revision 3. |
| [C++ at tag `25.6.16`](https://github.com/ax-llm/ax/blob/25.6.16/packages/cpp/axllm/train.hpp) | `axllm::train::StepServer` from `axllm/train.hpp`. Built-in `start(host, port)` is POSIX-only; on Windows, host `handle` yourself and arrange reaping. |
| [Rust `axllm` 25.6.16](https://docs.rs/axllm/25.6.16/axllm/train/struct.StepServer.html) | `axllm::train::StepServer::new(options)`; `start(address)` serves HTTP and reaps idle episodes. `shutdown(timeout)` waits for callbacks; check its return before releasing resources. |

Use the server's advertised capabilities; do not assume TypeScript comparison, candidate, or shutdown options exist in another package. See [tagged cross-language host examples](https://github.com/ax-llm/ax/tree/25.6.16/scripts/step-server-check) for native setup.

If Python owns the verifier, use `program=lambda world: RemoteAgent(url)` in its `environment`. The server receives generated inputs, not the private reference. Match the server's stages and configure support there. Python grades the returned prediction, not the server's score; bind each attempt to an isolated sandbox whose effects the verifier can observe.

## Evaluate before replacing the baseline

Compare the base and trained checkpoints on the same held-out cases, metric, prompt contract, stage routes, and sampling settings. Report pass counts, sample size, and `pass_rate_interval(passed, total)` beside each pass rate. The default is a 95% Wilson interval on a binomial proportion, not an interval on mean reward or a paired difference. The helper returns `(0, 0)` for an empty sample; that is not evidence. Overlapping intervals alone do not establish improvement or equivalence, and repeated rollouts of the same cases are not independent examples. Use a paired or clustered analysis where appropriate. Also compare reply acceptance, runtime failures, and sequence coverage.

For a remote paired comparison, serve `env.stepServer({ program, bind, support, split: 'test', artifacts: { gepa: { componentMap } } })` on a separate restricted host. `GET /step/info` advertises candidate names; send only an advertised `candidate` at reset, or omit it for the baseline. Never accept inline artifacts.

Unlike pinned TypeScript `compare`, [Python `axllm==25.6.16`](https://github.com/ax-llm/ax/blob/ffc7f93/packages/python/axllm/train/environment.py#L193-L294) already supports `verify_pairs`. Import `compare_checkpoints` from `axllm.train` and call `compare_checkpoints(remote, policies, test_cases, artifacts={"candidate": "gepa"}, verify_pairs=True)` with the baseline first in `policies` and `"candidate"` as the candidate policy key. A weights-only comparison can omit `artifacts`. Freeze descriptors and fixture data; use `prepare` to attach a stable opaque public `metadata.task_id` per case for remote verification. Pair verification requires the same ID across checkpoint attempts, not just the same case order; an ID alone does not freeze mutable data. Local Python environments compare regenerated inputs and references privately. Use distinct test seeds; for non-seeded cases pass `held_out=True` and a `case_key` callback returning a distinct nonempty string per case. An errored or incomplete pair fails the comparison. Report paired pass improvements/regressions separately from reward wins/ties/losses.

Local checkpoint split selection and `env.compare_report` with repeated trials and diagnostics are [newer Python main features](https://github.com/ax-llm/ax/blob/c35b56a4/packages/python/axllm/train/environment.py#L445-L454), not part of `axllm==25.6.16`.

Offline, no-key cases in [40-training.ts](../examples/40-training.ts): `40-training/step-episode` covers private seeded grading, required effects, stage routing and abandonment; `40-training/step-bounded-shutdown` covers cancellation and capacity held through cleanup; `40-training/step-early-result` covers a graded result with no policy turns. None executes a trainer.

Primary sources: [seeded environments](https://github.com/ax-llm/ax/blob/25.6.14/docs/ENVIRONMENTS.md), [training guide](https://github.com/ax-llm/ax/blob/25.6.14/docs/AGENT_TRAINING.md), [step protocol](https://github.com/ax-llm/ax/blob/25.6.14/docs/AGENT_TRAINING_STEP_PROTOCOL.md), and [Python SFT filter](https://github.com/ax-llm/ax/blob/25.6.14/packages/python/axllm/train/__init__.py).

