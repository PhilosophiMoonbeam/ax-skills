# Train the model behind an Ax program

Training updates model weights or a LoRA adapter. [GEPA](gepa.md) changes prompt instructions and demonstrations; [ACE playbooks](playbook.md) add lessons to context. Neither prompting nor training grants authority. Keep tool permissions, runtime isolation, approvals, and limits in the host. Train against synthetic or authorized data with read-only or simulated effects.

For stateless tasks, reuse optimizer examples and a deterministic metric: `{ prediction, example } → number`. For stateful tasks, use a seeded environment. **SFT** teaches the model to reproduce accepted replies from verified teacher runs. **GRPO** samples several policy runs per example and learns from their relative rewards. Tinker's SDK adapter uses score minus group mean and skips equal-score groups. Evaluate both against a held-out baseline.

## Seeded environments

Use `environment({ name, seed, count, counts, setup, reset, generateTask, verify, objectives, teardown })` from `@ax-llm/ax`. `count` sets the default split size; override individual sizes with `counts: { validation: 20, test: 40 }`. Each descriptor contains `split`, `seed`, and `difficulty`. Train, validation, and test seeds are disjoint. Make the generated data vary by seed and check for duplicate content across splits; disjoint seeds alone do not prevent leakage.

1. Allocate a fresh sandbox in `setup`; restore initial state in optional `reset`. Generate `{ input, expected }` deterministically from the descriptor and world. Pass only public `input` to the model. Keep `expected` out of example descriptors, prompts, metadata, tool results, and logs. Release world resources in `teardown`.
2. In `verify`, return nonempty named boolean checks, e.g. `{ correctTotal, finalBalance, noUnauthorizedWrites }`. Check final state and recorded effects, not just the reply or a claimed tool action. For default grading, any failed check scores zero; passing runs score one without objectives, or are ranked by named `minimize(value, scale)` / `maximize(value, scale)` objectives.
3. For partial credit, return `{ checks, reward, info }` with a finite scalar `reward`; zero and negative values are valid. The reward replaces the default score but does not change `passed`, which requires every check. GEPA search and RL use the scalar even for failed checks. Failed checks block verified SFT (`env.collect`) and GEPA demos independently of score; GEPA demo score thresholds still apply. Omit `reward` for default grading. Throw for infrastructure failures or invalid grades; do not turn these into learning rewards. Only put public diagnostics in `info`.
4. Run `env.audit(probes)` before tuning. Give each probe a name, expected `passes` flag, and trusted `predict({ expected, world, input })` callback. Include correct predictions, single-fact mutations, and a correct answer with a forbidden side effect. Audit can see private references, unlike ordinary policies. Inspect its failures; probes do not replace end-to-end runs.
5. Use `env.evaluate(policy, { split: 'validation', concurrency: 1 })` for inspection. Bind tools to `world`; give the model only `input` and forward `runOptions` to capture turns for evaluation or `env.collect(policy)`. Cap observations/completion size, model calls (including helpers and retries), wall time, and tool calls/effects in the host. A spent budget ends the attempt; do not count timeout, lost transport or missing grades as wrong answers. Use concurrency only when worlds, programs, clients and cleanup can safely overlap.

For stateful GEPA, use `await agentProgram.optimize(env, options)` with a matching agent signature and **no second metric**. The environment supplies train and validation cases and the verifier. Set `maxMetricCalls` for search, not as a replacement for per-attempt limits. If the agent's existing tools need the current world, use `withWorld` to bind it through host-owned async context. Verifier errors stop the search.

## Compare policies on the same cases

For a [reported bug](improve.md), start with a focused regression. Reuse existing evals for broader changes. **Both `evaluate` and `compare` default to `test`.** Select on validation; compare only the frozen choice against the baseline on untouched test cases.

```ts
const report = await env.compare(
  { baseline, candidate },
  { split: 'validation', verifyPairs: true, trials: 2, diagnostics: true },
);
const summary = report.summary();
```

- **Isolation.** Ax calls `setup` for each policy × scenario × trial. Supply a fresh world and program, bind tools to that world, and restore permissions, external data, memory and caches. Keep the generator and verifier fixed. `concurrency` (default `1`) applies to scenarios within a policy, not to policies.
- **Pairing.** `verifyPairs` defaults to `false`. Enable it to snapshot each scenario's generated input and private reference locally before the first policy runs. Ax rejects drift before running the mismatched attempt and checks required check names after grading, including across trials. Different scenarios can require different checks. Use plain JSON data: dense arrays in order, plain records with enumerable string keys in any order, finite numbers except negative zero, no `undefined` or accessors. Matching snapshots and names do not establish equal external state, effects or verifier logic.
- **Order.** `trials` defaults to `1`. Each repetition reuses the same seeds. Even trials reverse policy execution; the returned array still has one row per policy in declaration order per one-based `trial`. The first declared policy is always that trial's baseline. Repetition increases attempts, not independent cases. Each row's Wilson interval covers its own pass rate.
- **Results.** Inspect `runs` privately. `pairedCases` is the denominator; `improvements`/`regressions` count pass flips, `wins`/`ties`/`losses` compare scalar rewards. Sparse `checkChanges` lists improved and regressed seeds per changed check, even if both attempts failed. Without pair verification, only checks present on both sides contribute. An incomplete comparison is inconclusive.

### Measure attempts without sharing traces

A [TypeScript policy](https://github.com/ax-llm/ax/blob/25.6.19/src/ax/train/environment.ts) gets `world`, `input`, `split`, `seed`, `difficulty`, `trial`, `onTurnRecord` and `runOptions`. Call `makeProgram(world).forward(llm, input, runOptions)`. These options carry the recorder and, with `diagnostics: true` (default `false`), an attempt-specific `usageContext.runId`. Preserve both when merging options. Keep the application's `axGlobals.onUsage` observer.

`diagnostics` on each measured run and in `verify` and `objectives` covers the policy invocation, not setup, grading or teardown. Inspect `durationMs` (summary: `meanLatencyMs`), completed chat/embedding calls, models, tokens, HTTP retries, recorded corrections and execution errors. Tool dispatches, handler failures, pre-dispatch rejections and interrupted calls are not receipts. Verify effects separately.

Check `meteredAttempts` against `attempts`. No observed operation means null `modelCalls` and `tokens`; missing token usage makes the token total null. An unknown count propagates to its summary total. Bypassed usage events can leave gaps even in non-null counts. The separate turn-based `usage.totalTokens` treats missing counts as zero; do not infer zero cost.

Share `report.summary()` after reviewing policy, check and model names and seeds. It includes `distinctCases`, per-policy totals and `byTrial` failures by seed and check, not predictions, turns, verifier info or private references. Serializing the array itself exposes raw runs. See [`40-training/paired-comparison`](../examples/40-training.ts) and [Python checkpoint comparisons](#evaluate-before-replacing-the-baseline).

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

Use [`axllm==25.6.19`](https://pypi.org/project/axllm/25.6.19/) on Python 3.10+. Core `axllm.train` needs no extra; install only the engine extra you need (`[trl]`, `[verl]`, or `[tinker]`).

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
| [Python `axllm==25.6.19`](https://github.com/ax-llm/ax/blob/25.6.19/packages/python/axllm/train/remote.py) | `axllm.train.remote.StepServer(make_agent, metric=metric, capacity=8)`. `start()` returns a loopback URL; call `stop()` and wait for `shutdown(timeout=...)` to return true before releasing resources. |
| [Go at the `25.6.19` revision](https://pkg.go.dev/github.com/ax-llm/ax/packages/go/train@v0.0.0-20270101221234-b84348d86765) | `steps, err := train.NewStepServer(options)`. Check `err`, run `go steps.ReapUntil(ctx)` and serve `steps` as an `http.Handler`. Check `steps.Shutdown(ctx)` before releasing resources. |
| [Java `dev.axllm:ax:25.6.19`](https://repo.maven.apache.org/maven2/dev/axllm/ax/25.6.19/) | [`dev.axllm.ax.AxStepServer`](https://github.com/ax-llm/ax/blob/25.6.19/packages/java/dev/axllm/ax/AxStepServer.java) is a revision 3 JDK `HttpHandler`. `start(host, port)` starts HTTP and reaping; call `stop()` and check `shutdown(Duration)` before releasing resources. |
| [C++ at tag `25.6.19`](https://github.com/ax-llm/ax/blob/25.6.19/packages/cpp/axllm/train.hpp) | `axllm::train::StepServer` from `axllm/train.hpp`. Built-in `start(host, port)` is POSIX-only; on Windows, host `handle` yourself and arrange reaping. |
| [Rust `axllm` 25.6.19](https://docs.rs/axllm/25.6.19/axllm/train/struct.StepServer.html) | `axllm::train::StepServer::new(options)`; `start(address)` serves HTTP and reaps idle episodes. `shutdown(timeout)` waits for callbacks; check its return before releasing resources. |

Use the server's advertised capabilities; do not assume TypeScript comparison, candidate, or shutdown options exist in another package. See [tagged cross-language host examples](https://github.com/ax-llm/ax/tree/25.6.19/scripts/step-server-check) for native setup.

If Python owns the verifier, use `program=lambda world: RemoteAgent(url)` in its `environment`. The server receives generated inputs, not the private reference. Match the server's stages and configure support there. Python grades the returned prediction, not the server's score; bind each attempt to an isolated sandbox whose effects the verifier can observe.

## Evaluate before replacing the baseline

Compare the base and trained checkpoints on the same held-out cases, metric, prompt contract, stage routes, and sampling settings. Report pass counts, sample size, and `pass_rate_interval(passed, total)` beside each pass rate. The default is a 95% Wilson interval on a binomial proportion, not an interval on mean reward or a paired difference. The helper returns `(0, 0)` for an empty sample; that is not evidence. Overlapping intervals alone do not establish improvement or equivalence, and repeated rollouts of the same cases are not independent examples. Use a paired or clustered analysis where appropriate. Also compare reply acceptance, runtime failures, and sequence coverage.

**Local Python environment.** Use [paired trials](https://github.com/ax-llm/ax/blob/25.6.19/packages/python/axllm/train/environment.py) with ordinary observation policies, baseline first:

```python
policies = {"baseline": baseline, "candidate": candidate}
report = env.compare_report(
    policies, split="validation", verify_pairs=True, trials=2, diagnostics=True
)
summary = report["summary"]
```

Defaults: `split="test"`, `concurrency=1`, `verify_pairs=False`, `trials=1`, `diagnostics=False`. Python's rollout supplies the forward options. Local verification checks regenerated inputs, private references and required check names across policies and trials. The [same trial order and pairing rules](#compare-policies-on-the-same-cases) apply. Keep `report["rows"]` private; report rows and summary use camelCase (`checkChanges`, `byTrial`). A local meter cannot see a foreign step server's model and tool operations.

For a single comparison keyed by policy, use `env.compare(policies, split="validation", verify_pairs=True)` or `compare_checkpoints(env, policies, env.examples("validation"), split="validation", verify_pairs=True)` from `axllm.train`. Match every descriptor to the requested split and use distinct seeds. **Only a local seeded environment accepts a non-test split.** These results include `check_changes`, `paired_cases` and raw `runs`. `mean_latency_ms` covers end-to-end rollouts. `policy_prompt_tokens` and `policy_completion_tokens` include policy helpers and retries, not support calls; missing counts make the corresponding total unavailable. `prompt_tokens` and `completion_tokens` cover recorded stage completions.

**Direct remote checkpoints.** Serve `env.stepServer({ program, bind, support, split: 'test', artifacts: { gepa: { componentMap } } })` on a separate restricted host. Use `compare_checkpoints(remote, policies, remote.examples(), artifacts={"candidate": "gepa"}, verify_pairs=True)` for the final comparison. Map policy names only to candidates advertised by `GET /step/info`; omit `artifacts` for weights alone. Never accept inline artifacts.

Use distinct test seeds. For cases without `seed` or `split`, explicitly designate a held-out set with `held_out=True` and a `case_key` callback returning distinct nonempty strings. With `verify_pairs=True`, remote pairing checks a stable, nonempty opaque `metadata.task_id` from `prepare` after each run, not private data or required check names. Bind that ID to the exact task version; freeze fixtures and verifier yourself. Missing grades and errored pairs abort comparison. Do not drop hard cases.

Offline, no-key cases in [40-training.ts](../examples/40-training.ts): `40-training/step-episode` covers private seeded grading, required effects, stage routing and abandonment; `40-training/step-bounded-shutdown` covers cancellation and capacity held through cleanup; `40-training/step-early-result` covers a graded result with no policy turns. None executes a trainer.

Primary sources: [TypeScript declarations](https://unpkg.com/@ax-llm/ax@25.6.19/index.d.ts), [seeded environments](https://github.com/ax-llm/ax/blob/25.6.19/docs/ENVIRONMENTS.md), [training guide](https://github.com/ax-llm/ax/blob/25.6.19/docs/AGENT_TRAINING.md), [step protocol](https://github.com/ax-llm/ax/blob/25.6.19/docs/AGENT_TRAINING_STEP_PROTOCOL.md), and [Python SFT filter](https://github.com/ax-llm/ax/blob/25.6.19/packages/python/axllm/train/__init__.py).

