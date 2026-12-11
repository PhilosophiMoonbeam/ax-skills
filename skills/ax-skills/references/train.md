# Train the model behind an Ax program

Training updates model weights or a LoRA adapter. [GEPA](gepa.md) changes prompt instructions and demonstrations; [ACE playbooks](playbook.md) add lessons to context. Neither prompting nor training grants authority. Keep tool permissions, runtime isolation, approvals, and limits in the host. Train against synthetic or authorized data with read-only or simulated effects.

Reuse optimizer examples and a deterministic metric: `{ prediction, example } → number`, preferably in `0..1`. **SFT** teaches the model to reproduce accepted replies from high-scoring teacher runs. **GRPO** samples several policy runs per example and learns from their relative scores. Tinker's SDK adapter uses score minus group mean and skips equal-score groups. SFT can teach the reply format before RL. Evaluate both against a held-out baseline.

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
  steps.close();
}
```

- `program` is a fresh agent factory, not a singleton. `metric` receives the whole example; ordinary forwarding sees only signature inputs. Supply `metric` or an async `run(client, example, options)` that performs the episode and returns `{ prediction, score, info? }`. With `run`, `program` only supplies contracts. Create fresh agents in `run` and pass the provided options to every forward. `forwardOptions` sets common options; the server owns `onTurnRecord` and `abortSignal`. A nonempty reset `run_id` overrides `usageContext.runId`.
- `stages` defaults to `['executor']`. With `support`, other stages and unstaged helpers go to it; without `support`, the trainer answers them untrained. Override by name or `helper` with `routes`, e.g. `{ responder: 'policy', helper: 'support' }` with a support client. A trained stage cannot route to support, and an explicit support route requires a support client. The summarizer is a stage and is untrained by default.
- `features` defaults to `{ functions: false, streaming: false }` for prompt rendering. Keep those defaults for a text-only policy; advertising different features changes the prompt and may require another completion representation. `examples` accepts an array or a sync/async supplier. `capacity` defaults to `0` (unlimited); set a positive limit. `timeoutMs` defaults to five minutes for waiting on progress or reclaiming idle episodes. `errorScore` defaults to `0` for failed runs.

### `ax-step/1` lifecycle

Use JSON bodies. A client must accept any revision of `ax-step/1`; a missing `revision` means 1. Revision 2 adds optional finish reasons, result info, and the examples endpoint.

| Request | Response |
| --- | --- |
| `GET /step/info` | `{ protocol: "ax-step/1", revision: 2, stages, capacity, reply_contracts }`. Contracts describe executor and distiller replies. |
| `GET /step/examples` | `{ examples: [...] }`, or `404` if unavailable. Each row can be sent to reset. |
| `POST /step/reset` with `{ "example": {"question":"What is 2 + 3?","answer":"5"}, "run_id":"demo" }` | First observation or terminal result. A custom `run` may score the example without calling a model. Inspect `done` first; a result with `turns: []` needs no policy reply, keeps its score in the group, and has no gradient. |
| `POST /step` with `{ "episode_id":"step-1", "completion":"", "finish_reason":"length" }` | Next observation or terminal result. Use the returned episode ID. Optional `prompt_tokens` and `completion_tokens` are usage counts. |
| `DELETE /step/{episode_id}` | `{ episode_id, done: true, status: "abandoned" }`; releases the open slot. A waiting `POST /step` for that episode returns `410 episode_gone`. An episode already gone returns `410` on DELETE too. |

A parked response is `{ episode_id, done: false, observation: { identity, messages, functions, response_format } }`. A terminal response is `{ episode_id, done: true, status, score, error, prediction, turns }` with any nonreserved grading fields from `info` at the top level. Python keeps these in `Run.info`. Each staged turn contains `{ trained, from_trainer, finish_reason, record }`. Pair sampled tokens only with stage calls marked `from_trainer`, in order. A trainer-answered helper has no `identity.stage` and no result turn; exclude it from pairing. `finish_reason` is null for support turns.

Send `finish_reason: 'length'` for a token-limit cutoff, not for malformed output. In 25.6.2, empty completion text is allowed but not required: nonempty text that fails extraction also takes the cutoff path. A cutoff reasks without running the partial actor code; its record has no correction or execution. Missing or null finish reason means `stop`; a malformed `stop` reply takes the validation and correction path. Other finish reasons are invalid.

Protocol errors are `{ error, message }`. Fix `400 invalid_body` and wrong paths (`404 not_found`). Do not resend a step after `409 nothing_awaiting` or blindly replay a POST when its response was lost; a duplicate could answer a later observation. Start a fresh run after `410 episode_gone` or `504 episode_timeout`; on `503 no_capacity`, wait for a free slot. Python rollout retries for these three statuses restart the whole run with backoff, not the same step. Report `500 episode_failed` (e.g. a metric threw); a program exception instead yields HTTP 200 with `status: 'failed'` and `errorScore`. Do not retry irreversible effects.

### Bind HTTP at the host boundary

Bind a dedicated listener to `127.0.0.1:8090` for a trusted local trainer, or put it behind a private authenticated TLS gateway. `AxStepServer` does not authenticate requests; episode IDs are not credentials. The stock `RemoteAgent(url, timeout=...)` does not expose an auth-header parameter. For a remote trainer use an authenticated tunnel or a client/transport that supplies gateway credentials. Keep an episode on the same server instance across requests and isolate clients that must not access each other's examples or episodes.

At the HTTP boundary, authenticate and constrain methods and routes before dispatch. For POSTs, require JSON, enforce a byte limit while reading (not only `Content-Length`), bound body-read time, return `413` on overflow and JSON `400 invalid_body` on bad JSON. Pass the HTTP method, URL pathname, and parsed body to `handle`; write its status and JSON body. Catch unexpected adapter errors without leaking internals. Bound concurrent requests, response sizes, and tool execution separately from `capacity`; let an authorized request wait long enough for the configured `timeoutMs`. Avoid logging prompts, replies, tool outputs, examples, or credentials. Expose `examples` only when the trainer may read all the offered labels and data.

Run `reap()` periodically (e.g. each second) to reclaim idle slots. On shutdown, stop accepting requests, clear the timer, and call `close()`. Finish, delete, timeout, and reap release slots; abort is cooperative. An abandoned tool or runtime call can outlive its slot and completed side effects are not rolled back. Use independently bounded runtime/tool work and keep production writes out of training.

## Run Python training

Install [`axllm==25.6.4`](https://pypi.org/project/axllm/25.6.4/) on Python 3.10+. The package and `axllm.train` core have no third-party dependencies. Install only the engine needed, e.g. `pip install 'axllm[trl]==25.6.4'` (or `[verl]`, `[tinker]`).

- `rollout` returns one scored `Run`; `rollout_groups(..., n=8)` repeats each example and reports scores and advantages. `Episode` exposes `reset()`, `step(completion)`, and `abandon()`; `lockstep_rollouts` batches policy calls. `Observation` exposes messages, stage and turn, and episode/run IDs for batch correlation. A policy returns text or `Completion`; token trainers need the actual sampled token IDs, prompt IDs, and log probabilities, not retokenized reply text. In-process policy or metric exceptions are setup errors, not low-scoring attempts.
- Feed `sft_records(runs, min_score=1.0)` passing runs. It retains accepted trained turns, excludes runtime errors unless `allow_runtime_errors=True`, and supports `prompt_completion=True` for completion-only loss. Keep corrected retries when accepted, with their actual prompt context. In 25.6.2 this helper exports assistant text, not native function-call envelopes; collect matching text/JSON runs or build provider-specific rows from the original tool calls for native-function SFT. An accepted format or valid code does not establish correctness.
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

SDK waits default to 600 seconds; `timeout=None` disables the limit. Timeouts and billing, authentication, or permission errors end the loop; a `TinkerPolicy` that hits one raises it immediately on later calls. For direct SDK GRPO on a local non-agent program, omitting `stages` trains all recorded stages except agent summarizer calls; supplying `support` in that case requires explicit `stages`. Remote training follows the server's stage selection.

Prepare verl data on a CPU-only machine with `from axllm.train.verl_data import example_rows, example_of`; neither imports verl. Write `example_rows(examples)` to parquet with a compatible writer. A row uses the example's `ability`, else the string or callable `ability=` (default `'agent'`). `example_of(sample)` reads `extra_info.example`, falling back to the last `raw_prompt` message's JSON object. The verl adapter re-exports both helpers when installed.

### Tinker access and checkpoint serving

The documented free model is `thinkingmachines/Inkling-2-Mini:peft:65536:free` (64K context, rate-limited training and sampling). Check current [pricing and access](https://axllm.dev/typescript/training/tinker/); prepaid accounts may require a positive balance, and other models or serving can cost money. Keep `TINKER_API_KEY` on the host; use `check_access()` to surface billing refusal before the SDK's long retry path. The tagged guide reports stand-in verification for Tinker and verl, not a published real Tinker training run.

Tinker Serving is a paid beta. End the session that saved the sampler checkpoint first (e.g. close the service successfully) and use a serving ID for the same base model as the LoRA. In TypeScript create `ai({ name: 'openai-compatible', apiKey, apiURL, config: { model } })` with `TINKER_API_KEY`, the literal base URL `https://serving.thinkingmachines.dev/prod/oai/api/v1` (no `/chat/completions` suffix), and a composite `model` such as `thinkingmachines/Inkling-2-Mini:peft:262144:serving;tinker://<run>/sampler_weights/<name>`. Use the actual sampler path, not a training-state checkpoint. Serving is separate from SDK sampling via `ai_from_checkpoint`.

## Generated-language training skills

Ax 25.6.3 added training guides to the generated package routers ([#993](https://github.com/ax-llm/ax/pull/993)). The upstream references are available for [C++](https://axllm.dev/cpp/skills/ax-cpp-train/), [Go](https://axllm.dev/go/skills/ax-go-train/), [Java](https://axllm.dev/java/skills/ax-java-train/), [Python](https://axllm.dev/python/skills/ax-python-train/), and [Rust](https://axllm.dev/rust/skills/ax-rust-train/). This collection does not require installing them.

Python runs rollouts and training engines. Use `RemoteAgent` on the Python trainer side when the agent runs in another process or language. The C++, Go, Java, and Rust guides cover recording agent stages and serving them over `ax-step/1`, not running training engines in those languages. The new skills document existing APIs; their publication does not establish that a local training run succeeded.

## Evaluate before replacing the baseline

Compare the base and trained checkpoints on the same held-out cases, metric, prompt contract, stage routes, and sampling settings. Report pass counts, sample size, and `pass_rate_interval(passed, total)` beside each pass rate. The default is a 95% Wilson interval on a binomial proportion, not an interval on mean reward or a paired difference. The helper returns `(0, 0)` for an empty sample; that is not evidence. Overlapping intervals alone do not establish improvement or equivalence, and repeated rollouts of the same cases are not independent examples. Use a paired or clustered analysis where appropriate. Also compare reply acceptance, runtime failures, and sequence coverage.

Primary sources: [TypeScript training overview](https://axllm.dev/typescript/training/), [25.6.4 training guide](https://github.com/ax-llm/ax/blob/25.6.4/docs/AGENT_TRAINING.md), [25.6.4 step protocol](https://github.com/ax-llm/ax/blob/25.6.4/docs/AGENT_TRAINING_STEP_PROTOCOL.md), and [official TypeScript training skill](https://axllm.dev/typescript/skills/ax-train/).

25.6.2 release changes: [records and rollout core](https://github.com/ax-llm/ax/pull/974), [AxGen and AxFlow](https://github.com/ax-llm/ax/pull/975), [Tinker SDK](https://github.com/ax-llm/ax/pull/976), [cutoff extraction](https://github.com/ax-llm/ax/pull/978), [cross-language step protocol](https://github.com/ax-llm/ax/pull/979), [append layout](https://github.com/ax-llm/ax/pull/980), [summarizer exports](https://github.com/ax-llm/ax/pull/982), [output contracts and scoring helpers](https://github.com/ax-llm/ax/pull/983), [standalone verl data](https://github.com/ax-llm/ax/pull/985), and [training website and serving](https://github.com/ax-llm/ax/pull/988).
