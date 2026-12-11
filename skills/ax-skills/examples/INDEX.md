# Executable Ax Examples

Pinned to `@ax-llm/ax`, `@ax-llm/ax-tools` and `@ax-llm/ax-ai-sdk-provider` **25.6.4**. The declared inventory is **41 flat modules** and **271 cases**; see the [current release routes](#2564-release-and-runtime-boundaries) and the separate [acceptance boundary](#observed-acceptance-boundary). This is an executable layer beside the guides, not another skill or a replacement for API contracts. Links resolve relative to this file; run the commands below from the installed skill root.

## Select, then run

For design or mechanism selection, start with [Architecture](../references/architecture.md), choose the smallest topology, then read the owning guide and one selected module. For a narrow change, go directly to its guide/module below. Progress **core contracts → selected mechanisms → compositions**; do not preload the example corpus. CLI discovery imports metadata from all numbered modules without running cases; this is not an instruction to load all source into an agent’s context.

Run these commands from the installed `ax-skills` directory containing `SKILL.md`. From the repository root, use `--cwd skills/ax-skills/examples` instead. No original `upstream/` fixtures, Ax checkout, repository scripts or additional skill installation is required. Use **Bun 1.4.5** and the package's pinned **Biome 2.6.10**. The authoritative `bun.lock` pins Zod 4.6.7, native TypeScript 7.0.2 and Node types 24.19.4.

The package pins `ai` 7.1.1 and overrides `@ai-sdk/provider`/`@ai-sdk/provider-utils` to 4.0.40/5.0.88. It overrides the Ax Vercel adapter's Zod 3 dependency to the same Zod 4.6.7 used by the examples ([GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5)); this is a collection-local override, not an upstream compatibility claim. See [`34-vercel/agent-parameters`](34-vercel.ts). Flow uses OpenTelemetry API 1.10.0 and `@opentelemetry/sdk-trace` 3.1.2 directly.

```sh
bun install --no-env-file --cwd examples --frozen-lockfile
bun run --no-env-file --cwd examples check
bun run --no-env-file --cwd examples list
bun run --no-env-file --cwd examples list 01-signatures
bun run --no-env-file --cwd examples offline 01-signatures
bun run --no-env-file --cwd examples offline
```

The frozen install downloads packages and writes `examples/node_modules` with lifecycle scripts disabled; it does not install Ax skills or build the native SQLite add-on. Do not enable dependency lifecycle scripts globally. `--no-env-file` suppresses Bun's automatic `.env` loading; the runner does not load provider secrets by default. `check` runs strict Biome CI plus TypeScript `tsc --noEmit`. Use `typecheck`, `lint` or `format` separately for typechecking, linting or writing formatting changes.

`list` emits JSON with exact case IDs, titles, features, modes and per-mode `runtimes` (for example, `{"offline":"bun","live":"node"}`), without constructing services or loading an env file. It inventories both runtimes. Select an exact ID or a module basename without `.ts`; prefixes and globs are not supported. Execution selects cases in the requested mode and runtime; choosing an exact ID from the other runtime produces an error naming the correct script. Bun forwards script arguments directly; no package-manager `--` separator is needed.

### Complete offline acceptance

The default `offline` script selects **268** trusted/scripted cases on Bun. The three Node-only cases below complete the **271-case** inventory. Use **Node 24.15.0** (the previously verified exception version) on `PATH`; `offline:node` and `live:node` use Node's native TypeScript type stripping.

```sh
bun run --no-env-file --cwd examples setup:sqlite:prebuilt
bun run --no-env-file --cwd examples offline:node
```

| Node-only offline case | Reason |
| --- | --- |
| [`12-runtime/permission-and-test-boundaries`](12-runtime.ts) | The published Ax worker does not enforce the demonstrated permission boundary under Bun. This case needs Node, not SQLite. |
| [`30-event-storage/sqlite-restart-sink-redrive`](30-event-storage.ts) | Published Ax Tools hardcodes the native `better-sqlite3` add-on, which Bun rejects. |
| [`30-event-storage/local-multiworker`](30-event-storage.ts) | The same native add-on is required to exercise the shared local inbox. |

Only the two SQLite cases need setup. `setup:sqlite:prebuilt` installs the pinned `better-sqlite3` binary for your Node ABI and platform; it never builds from source. CI uses this path. If there is no compatible prebuild, run `setup:sqlite` with a native build toolchain (Python 3, a C/C++ compiler and platform build tools such as `make`). Allow writable local scratch for the test databases. Neither native SQLite nor the permission-case exception makes the Bun lane suitable for running untrusted code.

### Opt-in live execution

Live execution is **named and opt-in**, never the default. Set `AX_EXAMPLE_ENV_FILE` to an absolute private env-file path. This exported case declares live mode; confirm current metadata with `list` before selecting another case:

```sh
bun run --no-env-file --cwd examples live --env "$AX_EXAMPLE_ENV_FILE" 26-architecture/typed-invoice
```

Keep that file outside the installed collection and version control. The runner loads only the explicitly supplied file; it does not search for root.env or print its contents. Listing ignores `--env`. For the seven AxAgent cases whose live worker needs Node, `list` reports `runtimes.live: "node"`; select the exact ID with `live:node` and the same `--env` syntax. They fail if selected in Bun live mode, but their scripted offline variants run on Bun. Pure live generation/decision cases use `live` on Bun. Do not run live cases merely to follow a guide.

### Modes, prerequisites and effects

- **Offline fixtures:** model I/O is scripted; actual SDK parsing, generation orchestration, routing, runtime, optimization and local protocol algorithms execute. Fixture outputs are not provider-quality evidence. The runner guards fixture `fetch` and Node-compatible sockets, restricting network targets on those paths to literal loopback addresses. This is not full OS egress coverage or a sandbox. No model credentials are required.
- **Live providers:** only listed live-capable cases make billed remote model/decision requests. General generation uses `AI_PROVIDER`, `AI_MODEL`, `AI_API_KEY`; signature decisions use `AI_DECISIONS_PROVIDER`, `AI_DECISIONS_MODEL`, `AI_DECISIONS_API_KEY`, including `google-gemini-decisions` with `gemini-decision-1`. Optional endpoint/deployment names are `AI_API_URL`, `AI_RESOURCE_NAME`, `AI_DEPLOYMENT_NAME`, `AI_API_VERSION` and the corresponding `AI_DECISIONS_*` names. These are configuration names, not supplied credentials. Choose a compatible operation/model/profile; generic keys do not establish media, Box or native-decision capability. The runner's native accessor is Jev-only; Google/OpenAI native examples use explicit offline clients.
- **Bounds:** offline execution caps guarded fetch HTTP requests and loopback socket connections at 50 each **per case**; live execution caps fetch HTTP requests at 50 **per invocation**. The runner gives each case 120 seconds, disables redirects and requests at most 512 generated output tokens through its generation helpers. This is not a dollar budget or a guarantee covering arbitrary third-party socket traffic. Run selected live cases, not an assumed live sweep; cost and acceptance remain application-owned.
- **SQLite/events:** in-memory cases need no durable service. Only the two AxSQLite cases require the opt-in setup above. They use the native `better-sqlite3` dependency, not Node’s built-in SQLite API. Use writable local scratch, not a network filesystem. Any temporary database/store is example-owned, not a durable business record.
- **MCP/protocols:** offline protocol cases use local or injected fixtures, not an external business server. Permit loopback binding where the selected case requires it. Real server identity, OAuth credentials/consent, callback registration, authorization and delivery belong to the host application; generic model credentials do not configure them.
- **Audio/media:** modules 21, 22 and 31 are offline-only injected-fetch/WebSocket-frame examples. Generated silence and scripted responses exercise mapping/turn lifecycle, not recognition or speech quality; no microphone, real speech file, credential or external endpoint is required. Real audio needs valid spoken media, the selected provider’s dedicated STT/TTS/conversational/live capability and a suitable WebSocket runtime. Image fixtures likewise do not certify real-image decision accuracy; experimental Box has the guide’s separate constraints.
- **Effects and cleanup:** cases must own and close local servers, sockets, runtimes and temporary stores, and restore injected globals in `finally`; run the CLI sequentially rather than parallelizing shared-global fixtures. Summaries go to stdout; credentials and raw provider errors are withheld. No live microphone or external business write is part of this suite. Normal completion cleans case-owned resources; after interruption inspect only case-owned scratch. Remove `examples/node_modules` if you want to undo dependency installation; retain the lockfile and never delete unrelated data or private env files.

Supported APIs and exported modes describe intended scope. Only recorded commands/results establish what was **exercised** on a particular runtime/provider. Neither a listed case, fixture success nor typechecking proves current live acceptance, speech quality, calibrated decisions, production reliability or generated-language parity.

## Complete module map

### 1. Core contracts

| Module | Focus | Guide |
| --- | --- | --- |
| [01-signatures.ts](01-signatures.ts) | String, fluent and Zod 4 enum/array contracts; original runtime validators | [Signatures](../references/signature.md) |
| [02-generation.ts](02-generation.ts) | Structured generation, memory/few-shot examples and extraction → host rule → explanation | [Generators](../references/gen.md), [Overview](../references/llm.md#memory-and-examples) |
| [03-tools-streaming.ts](03-tools-streaming.ts) | Tool execution, multimodal tool returns, mixed streamed-tool text/history and per-field mixed Zod/native tool schemas | [Generators](../references/gen.md), [Zod fields](../references/signature.md#standard-schema-zod) |
| [28-advanced-generation.ts](28-advanced-generation.ts) | Advanced execution, recovery and evaluation contracts | [Generators](../references/gen.md) |

### 2. Select mechanisms, not the whole table

For bounded semantic judgments, start with [Native decisions](../references/typesafe.md), then select a decision case below; use general generation when the required output is prose or another unsupported decision output. Keep facts, policy and effects in code.

| Module | Focus | Guide |
| --- | --- | --- |
| [04-providers.ts](04-providers.ts) | Provider construction, OpenAI default migration, image output, Hydrogen limits and streaming; DeepSeek Flash defaults, catalog/runtime image discrepancy, native Chat function-only structured mode and forced-choice rejection | [OpenAI defaults](../references/ai.md#openai-defaults-and-presets), [Hydrogen](../references/ai.md#gemini-4-hydrogen), [DeepSeek boundaries](../references/ai.md#deepseek-notes) |
| [05-provider-routing.ts](05-provider-routing.ts) | Capability routing and operational balancing | [Providers](../references/ai.md) |
| [27-provider-replay.ts](27-provider-replay.ts) | Provider replay and cache boundaries | [Providers](../references/ai.md) |
| [33-browser-ai.ts](33-browser-ai.ts) | Chrome-only adapter fixtures and [browser entry](browser/chrome-ai.html); model inference remains unqualified | [Providers](../references/ai.md#chrome-built-in-ai-typescriptjavascript-only) |
| [34-vercel.ts](34-vercel.ts) | Real Vercel adapter, typed output, nested agent parameters and stream consumption | [Providers](../references/ai.md#vercel-ai-sdk-integration) |
| [37-document-citations.ts](37-document-citations.ts) | Five native document sources, URL-less locations, block snapshots, passage attribution, local rejection and router preservation | [Document citations](../references/ai.md#anthropic-document-citations), [Logs/usage](../references/gen.md#normalized-chat-logs-and-usage) |
| [06-decisions.ts](06-decisions.ts) | Jev, OpenAI and Gemini Decisions; provider-specific native contracts, threshold ownership and applicability/category uncertainty | [Native decisions](../references/typesafe.md), [OpenAI Decisions](../references/ai.md#openai-decisions) |
| [39-decision-patterns.ts](39-decision-patterns.ts) | Focused semantic judgments composed with host-owned policy | [General decision patterns](../references/typesafe.md#general-decision-patterns), [Ax composition](../references/typesafe.md#ax-composition-and-optimization) |
| [07-images.ts](07-images.ts) | Image decisions and experimental localization | [Typesafe](../references/typesafe.md), [Signatures](../references/signature.md) |
| [08-refinement.ts](08-refinement.ts) | Complete-candidate selection and refinement | [Refine](../references/refine.md) |
| [09-agents.ts](09-agents.ts) | Agent construction and scoped tools | [Core agents](../references/agent.md) |
| [10-agent-delegation.ts](10-agent-delegation.ts) | Explicit child-agent boundaries | [Core agents](../references/agent.md) |
| [11-clarification.ts](11-clarification.ts) | Clarification and continuation state | [Core agents](../references/agent.md) |
| [12-runtime.ts](12-runtime.ts) | RLM execution, regex completion/retained-variable analysis and division controls; live reads versus exported snapshots | [RLM actor code rules](../references/agent-rlm.md#rlm-actor-code-rules) |
| [36-custom-runtime.ts](36-custom-runtime.ts) | Real structured-plan runtime, host tools and retained state | [RLM](../references/agent-rlm.md#custom-code-runtimes) |
| [41-docker-session.ts](41-docker-session.ts) | Injected Docker exec and log stream framing, not a daemon test | [Docker session output](../references/llm.md#docker-session-output) |
| [13-context.ts](13-context.ts) | Context orientation versus within-run policy | [Context chooser](../references/agent-context.md), [RLM](../references/agent-rlm.md) |
| [14-memory-skills.ts](14-memory-skills.ts) | Recall, constructor catalog normalization and runtime skill discovery | [Memory and skills](../references/agent-memory-skills.md) |
| [15-observability.ts](15-observability.ts) | Usage, callbacks and attribution | [Observability](../references/agent-observability.md) |
| [32-executor-context.ts](32-executor-context.ts) | Actor and responder cutoff recovery/exhaustion, prompt fidelity wiring, feedback truncation, fresh and batch observation handoffs, observer failures and repeated references versus cycles | [RLM](../references/agent-rlm.md), [Observability](../references/agent-observability.md) |
| [17-events.ts](17-events.ts) | Explicit routes/lifecycle; malformed string envelopes reject before routing/enqueue, valid padded strings remain unchanged | [Event rules](../references/event-runtime.md#rules), [Consumer checks](../references/event-runtime.md#testing) |
| [18-event-resume.ts](18-event-resume.ts) | Correlated continuation and delivery | [Event runtime](../references/event-runtime.md) |
| [30-event-storage.ts](30-event-storage.ts) | Event persistence and local storage | [Event runtime](../references/event-runtime.md) |
| [35-ucp.ts](35-ucp.ts) | Verified commerce webhooks, single-member freshness binding and native UCP inheritance | [Event runtime](../references/event-runtime.md#ucp-adapter), [Flows](../references/flow.md#native-mcpucp) |
| [19-mcp.ts](19-mcp.ts) | Native operations, chat catalog rebuild, Flow inheritance/cancellation and live-evaluation denial; `function-overrides` covers legacy-wrapper compatibility only | [MCP](../references/mcp.md#selected-executable-contracts) |
| [20-mcp-host.ts](20-mcp-host.ts) | Host capabilities, events and authority | [MCP](../references/mcp.md) |
| [29-mcp-oauth.ts](29-mcp-oauth.ts) | OAuth ownership and protocol fixtures; unexpected legacy SSE listener errors propagate after successful operations rather than from `finally` | [MCP](../references/mcp.md) |
| [38-mcp-events.ts](38-mcp-events.ts) | Managed subscription selection/ownership/reconnect and identity-bound task continuation | [MCP events](../references/mcp.md#selected-executable-contracts), [Event runtime](../references/event-runtime.md) |
| [21-audio.ts](21-audio.ts) | Batch and structured audio fixtures | [Audio](../references/audio.md) |
| [22-audio-live.ts](22-audio-live.ts) | Realtime protocol fixtures, not a live microphone | [Audio](../references/audio.md) |
| [31-audio-streams.ts](31-audio-streams.ts) | Streaming audio and turn lifecycle fixtures | [Audio](../references/audio.md) |
| [23-optimize.ts](23-optimize.ts) | Global optimization, full Flow-tree artifacts and original-demo baseline/bootstrap freshness | [GEPA](../references/gepa.md) |
| [24-agent-optimize.ts](24-agent-optimize.ts) | Agent optimization, stage-specific actor components, isolated clarification rollouts and required/forbidden delegation policy | [Agent optimization](../references/agent-optimize.md) |
| [40-training.ts](40-training.ts) | Step episodes and early results; no trainer or backend calls | [Training](../references/train.md) |
| [25-playbooks.ts](25-playbooks.ts) | Program/agent evolution, automatic failure harvesting, persisted lessons and separately owned teacher permissions | [Playbooks](../references/playbook.md#selected-executable-contracts) |

### 3. Compose after choosing boundaries

| Module | Focus | Guide |
| --- | --- | --- |
| [16-flow.ts](16-flow.ts) | Typed dependencies, native evidence, hook precedence/failures, event continuation, pending-node cancellation and OpenTelemetry lifecycle | [Flows](../references/flow.md) |
| [26-architecture.ts](26-architecture.ts) | Five application patterns; `evidence-aware-ticket` combines atomic judgments, current/unavailable/stale authoritative facts, ordered host rules and optional outcome acknowledgement | [Architecture](../references/architecture.md#11-compose-small-patterns-and-stage-verification), [Judgment policy](../references/typesafe.md#atomic-judgments-and-host-policy) |

Use `bun run --no-env-file --cwd examples list MODULE_BASENAME` to find the exact case ID. Read that case's `run(ctx)`, imports and referenced helpers—not the corpus—then run `bun run --no-env-file --cwd examples offline CASE_ID` (or `offline:node` if its offline runtime is Node). Return to the guide for constraints; examples demonstrate selected contracts, not every supported combination.

### Focused decision case selection

For provider/API/threshold contracts retain `06-decisions`; for image/Box use `07-images`; for the existing authoritative-facts composition use `26-architecture/evidence-aware-ticket`. For general patterns, read [General decision patterns](../references/typesafe.md#general-decision-patterns) and select exactly one offline-only case:

| Exact case ID / module | Select when |
| --- | --- |
| [`39-decision-patterns/candidate-selection`](39-decision-patterns.ts) | Select among host-owned candidates; distinguish empty, singleton, ambiguous and failed outcomes without inventing values. |
| [`39-decision-patterns/speculative-truth-table`](39-decision-patterns.ts) | Combine independent judgments over shared state in host code; dependent questions require a later request, not sibling answers. |
| [`39-decision-patterns/rerank-and-reweight`](39-decision-patterns.ts) | Score authorized current candidates once per dimension, preserve native evidence and reweight in code; reject no-match, split or incomplete evidence. |
| [`39-decision-patterns/verify-escalate`](39-decision-patterns.ts) | Verify a candidate, escalate uncertainty and verify a fallback again before release; errors never authorize effects. |

These cases use injected I/O, not live services or model-quality evidence. Follow the same `list MODULE_BASENAME` → inspect `run(ctx)` → `offline CASE_ID` procedure above. For Flow and optimization boundaries, read [Ax composition and optimization](../references/typesafe.md#ax-composition-and-optimization), not the whole corpus.

For the browser surface, run `bun run --no-env-file --cwd examples build:browser` to bundle with Bun, serve `examples/browser/` with a local static HTTP server and open `chrome-ai.html`. `check` includes this entry. Only a compatible Chrome profile can run its local model; scripted adapter fixtures and an unavailable-state rendering do not establish Gemini Nano inference. No model session or download starts on import.

## 25.6.4 release and runtime boundaries

Select one of the two new Bun offline-only TypeScript cases and its owning guide. Both use injected I/O; neither requires a live provider, trainer or Docker daemon.

| Exact case ID / module | Contract to inspect |
| --- | --- |
| [`04-providers/openai-current-defaults`](04-providers.ts) | [OpenAI defaults and presets](../references/ai.md#openai-defaults-and-presets): inspect GPT-5.4 variants for native OpenAI Chat, separately from unchanged TypeScript Responses and Azure defaults. |
| [`41-docker-session/framed-output`](41-docker-session.ts) | [Docker session output](../references/llm.md#docker-session-output): decode framed exec output and logs without leaking header bytes; preserve plain text. |

[25.6.3](https://github.com/ax-llm/ax/releases/tag/25.6.3) ships the core TypeScript Docker fix ([#991](https://github.com/ax-llm/ax/pull/991)); the five generated ports have no Docker session. The Rust and C++ quick-start edits ([#992](https://github.com/ax-llm/ax/pull/992)) are website changes, not client runtime changes. Generated [training guides](../references/train.md) ([#993](https://github.com/ax-llm/ax/pull/993)) add package discovery routes, not new runtime contracts or another local skill.

[25.6.4](https://github.com/ax-llm/ax/releases/tag/25.6.4) migrates OpenAI defaults ([#995](https://github.com/ax-llm/ax/pull/995)). The five generated ports use `gpt-5.4-mini` for both native OpenAI Chat and Responses; TypeScript Responses still uses `gpt-4o`, and Azure is unchanged. The TypeScript fixture does not qualify generated runtimes or live model availability.

## 25.6.2 release and runtime boundaries

These routes record the historical 25.6.2 release scope, not current acceptance. Select one Bun offline-only case and its owning guide. See the [25.6.2 release notes](https://github.com/ax-llm/ax/releases/tag/25.6.2) for upstream scope.

| Exact case ID / module | Contract to inspect |
| --- | --- |
| [`02-generation/length-before-validation`](02-generation.ts) | [Generators](../references/gen.md): handle a length cutoff before validating incomplete output. |
| [`04-providers/abort-during-retry-backoff`](04-providers.ts) | [Providers](../references/ai.md): abort during retry backoff without another request. |
| [`12-runtime/append-prompt-layout`](12-runtime.ts) | [RLM](../references/agent-rlm.md): inspect the append prompt layout in actor requests. |
| [`15-observability/stage-turn-records`](15-observability.ts) | [Observability](../references/agent-observability.md): inspect records for individual agent stages. |
| [`16-flow/node-turn-contracts`](16-flow.ts) | [Flows](../references/flow.md): inspect node turn records and their Flow attribution. |
| [`19-mcp/streamable-http-retry-cancels-body`](19-mcp.ts) | [MCP](../references/mcp.md): cancel the discarded response body before retrying; the server fixture invokes `handle()` directly. |
| [`40-training/step-episode`](40-training.ts) | [Training](../references/train.md): inspect the step episode contract with scripted rollouts. |
| [`40-training/step-early-result`](40-training.ts) | [Training](../references/train.md): inspect an episode that returns an early result. |

For actor cutoff recovery and exhaustion, use the existing [`32-executor-context/actor-cutoff-recovery`](32-executor-context.ts) and [`32-executor-context/actor-cutoff-no-execution`](32-executor-context.ts) routes. These are scripted or injected fixtures. The training cases make no trainer or backend calls. None of these routes qualifies live execution.

## 25.4.20 release and runtime boundaries

The upstream skill snapshot changes only version lines. Custom guide and example bodies are unchanged; this refresh adds no cases or generated-port qualification. See the [official 25.4.20 release notes](https://github.com/ax-llm/ax/releases/tag/25.4.20) for SDK and generated-port changes.

## 25.4.19 release and runtime boundaries

Select the Bun offline-only case [`14-memory-skills/catalog-normalization`](14-memory-skills.ts) for [constructor `skillsCatalog` normalization](../references/agent-memory-skills.md#static-catalog-no-callback): skip blank names and fall back from blank IDs. [#946](https://github.com/ax-llm/ax/pull/946) ships these previously post-tag rules and adds bounded upstream option-shape CI.

See the [25.4.19 release](https://github.com/ax-llm/ax/releases/tag/25.4.19) and the [generated discovery recovery contract](../references/llm.md#generated-25419-contracts) ([#950](https://github.com/ax-llm/ax/pull/950)): discovery runtime failures become actor-step errors in the ports. This does not change TypeScript or add a local port fixture. [#949](https://github.com/ax-llm/ax/pull/949) renames GraphJin to DeepORG on the website and updates setup for that separate product; [#951](https://github.com/ax-llm/ax/pull/951) is release bookkeeping. Neither changes the SDK.

## 25.4.18 release and runtime boundaries

These seven Bun offline-only TypeScript cases originated in 25.4.18. Select one exact ID and its owning guide.

| Exact case ID / module | Contract to inspect |
| --- | --- |
| [`04-providers/workers-ai-tool-call-content`](04-providers.ts) | [Workers AI tool-call replay](../references/ai.md#workers-ai-tool-call-replay): replay assistant tool calls with string content, including empty text. |
| [`03-tools-streaming/stream-tool-argument-deltas`](03-tools-streaming.ts) | [Streamed tool-call arguments](../references/gen.md#streamed-tool-call-arguments): join later argument fragments when the first chunk omits arguments. |
| [`14-memory-skills/catalog-metadata-only`](14-memory-skills.ts) | [Memory and skills](../references/agent-memory-skills.md): list skill metadata without requiring inline content. |
| [`14-memory-skills/responder-memories`](14-memory-skills.ts) | [Responder memories](../references/agent-memory-skills.md#responder-memories): opt in to answer-stage access; recall and replay are separate. |
| [`14-memory-skills/unloadable-memory-catalog`](14-memory-skills.ts) | [Memory and skills](../references/agent-memory-skills.md): unloadable rows are dropped without breaking recall of valid rows. |
| [`09-agents/authoring-option-boundaries`](09-agents.ts) | [Agent authoring option boundaries](../references/agent.md#agent-authoring-option-boundaries): inspect the scoped TypeScript option contracts separately from port alignment. |
| [`17-events/array-path-mapping`](17-events.ts) | [Array path mapping](../references/event-runtime.md#array-path-mapping): route mappings can select elements by index. |

The [25.4.18 release](https://github.com/ax-llm/ax/releases/tag/25.4.18) and [generated contracts](../references/llm.md#generated-25418-contracts) describe release and port scope, not local generated or live acceptance. The catalog rules in the [post-tag publication](https://github.com/ax-llm/ax/commit/7f246d26619854097c66e05f59a89b58408fab04) first shipped in [25.4.19](#25419-release-and-runtime-boundaries).

## 25.4.15 to 25.4.17 release and runtime boundaries

These five Bun offline-only routes record their release origin. Select one exact ID and its owning guide.

| Release / case | Contract to inspect |
| --- | --- |
| [25.4.15](https://github.com/ax-llm/ax/releases/tag/25.4.15), **new:** [`03-tools-streaming/tool-content-results`](03-tools-streaming.ts) | [Tool content returns](../references/gen.md#returning-media-from-a-tool): plain tools preserve typed parts and call IDs through provider mapping and Responses continuation. |
| [25.4.17](https://github.com/ax-llm/ax/releases/tag/25.4.17), **updated:** [`04-providers/gemini-tool-media`](04-providers.ts) | [Gemini tool results](../references/ai.md#gemini-multimodal-tool-results): text appears once; media placement remains model-specific. |
| 25.4.17, **updated:** [`32-executor-context/dynamic-output-truncation`](32-executor-context.ts) | [Runtime truncation](../references/agent-rlm.md#dynamic-output-truncation): explicit cutoff notices, feedback budgets and retained live values. |
| 25.4.17, **new:** [`32-executor-context/responder-cutoff-retry`](32-executor-context.ts) | [Responder cutoff](../references/agent-rlm.md#actor-output-cutoff-versus-runtime-replay-truncation): retry synthesis without repeating upstream work; replace partial output on a new stream version. |
| 25.4.17, **new:** [`24-agent-optimize/stage-components`](24-agent-optimize.ts) | [Stage-specific actor components](../references/agent-optimize.md#stage-specific-actor-components): saved instructions reach their owning actor stage. |

[25.4.16](https://github.com/ax-llm/ax/releases/tag/25.4.16) restored the custom-runtime pause protocol opt-in; 25.4.17 also gates the observation limit. See [generated runtime scope](../references/agent-rlm.md#generated-runtime-scope) and [generated contracts](../references/llm.md#generated-25417-contracts) for source-backed port behavior, not another fixture or local port acceptance.

## 25.4.14 release and runtime boundaries

These seven Bun offline IDs originated in 25.4.14. They run on the current pin with injected I/O; no credentials, billed models or external services are needed.

| Exact case ID / module | Contract to inspect |
| --- | --- |
| [`15-observability/attributed-execution-guard`](15-observability.ts) | [Observability](../references/agent-observability.md): the awaited global gate receives merged attribution; denial is distinct from best-effort usage observation. |
| [`16-flow/execution-guard-before-cache`](16-flow.ts) | [Flow](../references/flow.md): the run gate executes before cache lookup and node work. |
| [`32-executor-context/stage-description-isolation`](32-executor-context.ts) | [RLM](../references/agent-rlm.md): the distiller receives `contextOptions.description`; each stage keeps its own prompt addendum. |
| [`04-providers/gemini-tool-media`](04-providers.ts) | Origin: provider-specific media wire parts. See the [25.4.17 update](#25415-to-25417-release-and-runtime-boundaries) for the current once-only text contract. |
| [`04-providers/openai-routed-chat-state`](04-providers.ts) | [Providers](../references/ai.md): OpenAI Chat's Responses route preserves response state for continuation. |
| [`03-tools-streaming/responses-optional-arguments`](03-tools-streaming.ts) | [Generators](../references/gen.md): Responses function tools send `strict: false` so optional arguments may be omitted; strict structured response schemas remain separate. |
| [`27-provider-replay/native-session-guard`](27-provider-replay.ts) | [Providers](../references/ai.md): the native OpenAI Responses session checks response requests before transport, including continuation. |

Use the separate [native AWS guide](../references/ai.md#aws-bedrock) for `@ax-llm/ax-ai-aws-bedrock` GPT-6.2 Sol/Astra; these cases neither install that optional package nor qualify AWS or Mantle. Generated-language parity and the internal LRU change are source scope, not additional runnable cases.

## 25.4.13 release and runtime boundaries

These routes record the historical 25.4.13 release origin. The four IDs marked **New** were new in that release; the other IDs retained or amended existing routes.

| Exact case ID / module | Contract to inspect |
| --- | --- |
| **New:** [`04-providers/deepseek-flash-capability-boundaries`](04-providers.ts) | [Flash](../references/ai.md#deepseek-notes) defaults in Chat and Responses; native Chat reports images unsupported despite catalog text/image input and wire serialization. Structured native Chat selects the function rung, not singleton `json_object`; forced raw choice rejects. No live image or alias qualification. |
| **New:** [`32-executor-context/actor-cutoff-recovery`](32-executor-context.ts) | [Same-turn recovery](../references/agent-rlm.md#actor-output-cutoff-versus-runtime-replay-truncation) for distiller and executor: unchanged first reask, then a shorter-step note, then ordinary continuation when a reply succeeds. Responder retry has a separate 25.4.17 case. |
| **New:** [`32-executor-context/fresh-evidence-handoff`](32-executor-context.ts) | [Default inspection and replay](../references/agent-rlm.md#rlm-actor-code-rules): automatic fresh evidence, guarded dispatch pause, and older observation excerpting under `checkpointed` versus `full`; saved values survive. |
| **New:** [`32-executor-context/batch-evidence-handoff`](32-executor-context.ts) | [Batch](../references/agent-rlm.md#executor-batches) preflight pauses for missing contracts, then authorized independent calls yield ordered evidence; retain successful siblings and retry only needed failed work. No transaction or rollback. |
| [`32-executor-context/actor-cutoff-no-execution`](32-executor-context.ts) | Distiller and executor exhaust after three extra requests and throw the last error. Rejected ordinary code does not execute; earlier effects remain. Do not generalize to native tool dispatch. |
| [`32-executor-context/dynamic-output-truncation`](32-executor-context.ts) | Origin: default 12,000-character feedback ceiling, explicit caps, `full` without decay, and smaller checkpointed feedback without loss of live values. Not a token, cost or memory bound. See the [25.4.17 update](#25415-to-25417-release-and-runtime-boundaries) for current cutoff notices. |
| [`32-executor-context/prompt-detail-comparison`](32-executor-context.ts) | Shipped actor prompts preserve original instructions and add only relevant facts. Scripted delivery is not semantic compliance; bundled templates do not read `promptLevel`. |
| [`04-providers/deployment-reasoning-dialects`](04-providers.ts) | Native, hosted and custom reasoning conventions differ; a model-like ID does not confer a deployment's privileges or capabilities. |
| [`12-runtime/regex-completion-boundaries`](12-runtime.ts), [`12-runtime/division-state-boundaries`](12-runtime.ts) | Limited scanner, not a parser or sandbox proof. Postfix probe reads live `units: 25` but exports `units: 24`; snapshot restoration is a separate contract. |
| [`17-events/invalid-envelope-before-routing`](17-events.ts) | [Typed event checks](../references/event-runtime.md#rules) reject non-string and blank `id`, `source` and `type` before routing/enqueue, preserve valid padded strings, and do not authenticate identity. |

Read [RLM stage limits](../references/agent-rlm.md#mental-model) before treating responder output as completion: the real pipeline can synthesize a fallback after exhausting `maxTurns` with no explicit final. Confirm tool outcomes and effects in the host; prefer existing sufficient evidence or an authorized inspection before [clarification](../references/agent.md#clarification-and-resume-state). Generated-source observation and cutoff contracts and [Docker fixes](../references/llm.md#docker-session-fixes-25413) are not exercised by these TypeScript fixtures.

## Exact Release and Source-Backed Cases

These case IDs route to source-backed SDK and interaction contracts, including the protocol and playbook cases below. A listed contract is not a recorded execution result; inspect current `list` metadata before running it. Each case is scoped to offline scripted/injected I/O, not live provider quality. Select its guide section and module only; no extra skill installation is required.

| Exact case ID / module | Contract to inspect |
| --- | --- |
| [`03-tools-streaming/mixed-tool-text-history`](03-tools-streaming.ts) | Tool-call text retained in next-request history, once-only fixture tool execution and merged deltas. |
| [`04-providers/hydrogen-thinking-and-limits`](04-providers.ts) | Logical/native thinking mapping, preset override, explicit cap, local unsupported-budget/cache/oversize rejection. |
| [`04-providers/hydrogen-schema-tools-stream`](04-providers.ts) | Native schema/tool request adaptation, streaming and omission of unsupported sampling controls. |
| [`37-document-citations/native-sources-nonstream`](37-document-citations.ts) | All five document source forms, cache metadata and native URL-less location ranges. |
| [`37-document-citations/stream-block-snapshots`](37-document-citations.ts) | Replace complete block snapshots; citation-only updates do not duplicate display text. |
| [`37-document-citations/generation-passage-associations`](37-document-citations.ts) | Forward/stream logs retain passage associations and result indices; flat usage retains sources, not passage maps. |
| [`37-document-citations/local-validation`](37-document-citations.ts) | Invalid source shapes, mixed citation enablement and enabled-citation/native-JSON conflicts reject before transport. |
| [`37-document-citations/router-preservation`](37-document-citations.ts) | Native documents/cited PDFs survive routing without lossy media degradation. |
| [`32-executor-context/shared-reference-serialization`](32-executor-context.ts) | Real return-mode worker repeats sibling references; [only ancestor cycles](../references/agent-rlm.md#shared-references-are-not-cycles) become `[Circular]` in executor replay. |
| [`32-executor-context/observer-failure-boundaries`](32-executor-context.ts) | Function-observer failures do not block tools; actor-turn callback failures propagate before responder execution. |
| [`03-tools-streaming/standard-schema-fields`](03-tools-streaming.ts) | Per-name Zod arguments mixed with native fields, optional argument/hint, returned array and original-validator rejection. |
| [`23-optimize/flow-tree-components`](23-optimize.ts) | Optimize two-node Flow, serialize/restore/apply full stable child component keys and observe child requests. |
| [`23-optimize/bootstrap-baseline-freshness`](23-optimize.ts) | Original caller-demo baseline before bootstrap, separate budgets, held-out-only stale-trace exclusion and explicit small-budget rejection. |
| [`24-agent-optimize/clarification-rollouts`](24-agent-optimize.ts) | Score clarification without responder/output, isolate evaluation continuation state and restore caller state. |
| [`24-agent-optimize/delegation-call-policy`](24-agent-optimize.ts) | Distinguish required child, ordinary tool and no-child answers; score forbidden delegation and narrowed arguments. |
| [`16-flow/runtime-hook-resolution`](16-flow.ts) | Forward/factory/child/global hook precedence without mutation; telemetry fail-open versus limiter rejection; cleanup isolation. |
| [`16-flow/event-continuation`](16-flow.ts) | Actual Flow event target receives signature-valid event input and correlated event context; owned continuation resumes once. |
| [`16-flow/session-cancel-pending`](16-flow.ts) | Cancel two controlled pending Flow nodes; reject the run, accept neither result and close node sessions. |
| [`19-mcp/native-chat`](19-mcp.ts) | Actual `axMCPChat` loop retains raw results and rebuilds next-step tool definitions after a catalog notification. |
| [`19-mcp/native-flow`](19-mcp.ts) | External native MCP context reaches nested Flow nodes with shared client ownership, raw results and abort propagation. |
| [`19-mcp/live-evaluation-guard`](19-mcp.ts) | `agent.optimize()` denies live MCP before protocol/model/tool effects; MCP requires replay, not a `sandbox` label. |
| [`38-mcp-events/managed-subscriptions`](38-mcp-events.ts) | Concrete-resource selection/diff, selector/transition failure recovery, manual/two-source ownership and reconnect; no implicit model wake. |
| [`38-mcp-events/owned-task-resume`](38-mcp-events.ts) | Real task notifications resume only a trusted identity's namespace/task-correlated continuation; reject foreign ownership and duplicate effects. |
| [`25-playbooks/automatic-failure-harvesting`](25-playbooks.ts) | Construction-time attachment harvests real recoverable failures, calls `onUpdate`, persists/restores lessons and leaves clean runs unchanged. |
| [`25-playbooks/teacher-permission`](25-playbooks.ts) | Program reflector/curator permission and distinct agent weakness-miner and proposal-application teacher options, with pre-HTTP denial. |

For citations, native provenance is attribution, not truth; document indices belong to the matching request. For all cases retain the [mode/effect/cleanup rules](#modes-prerequisites-and-effects): scripted HTTP/SSE does not imply external networking, return-mode workers must stop, and owned Flow/event/tool barriers and temporary state must close. No citation fixture requires a real PDF upload, hosted file, credential or billed call. The interaction rows specify bounded contracts, not promises of quality improvement, rollback or generated-language acceptance.

The protocol/playbook rows need only the pinned SDK, scripted AI and owned local/injected peers; no OAuth credential, external MCP endpoint or billed model is required. Their IDs are **offline-only** despite `live-evaluation-guard` naming the denied transport mode. They mutate fixture catalogs/subscriptions, continuation stores and in-memory playbook snapshots, not external business records. Close sources/runtimes/listeners before caller-owned clients, stop runtime workers, restore injected globals and remove only owned scratch. Playbook automatic adaptation is trusted feedback, not held-out proof; the existing verified-retain/reject cases cover verification.

## Observed acceptance boundary

Use the in-tree [examples audit](../assets/examples-audit.json) and [coverage audit](../assets/coverage-audit.json) to check recorded commands, revisions, runtime scope and results. The declared inventory above is not an execution receipt.

The [25.6.2 receipts](https://github.com/PhilosophiMoonbeam/ax-skills/tree/7836e61d253e70e474190581b62c09242142a7f8/skills/ax-skills/assets) are historical. They do not accept the 25.6.4 inventory or changed contracts.

The [25.4.19 receipt commit](https://github.com/PhilosophiMoonbeam/ax-skills/commit/566321249c8b26ff6a8de31756a19b65a9792b3c) and [25.4.18 receipt commit](https://github.com/PhilosophiMoonbeam/ax-skills/commit/9bce963b32764e3fd21328971aa28bb8b9039f17) remain historical, not 25.4.20 acceptance.

The historical [examples audit](https://github.com/PhilosophiMoonbeam/ax-skills/blob/746b05a20856db0e835ca1e0307c797e6e8f571d/skills/ax-skills/assets/examples-audit.json) and [coverage audit](https://github.com/PhilosophiMoonbeam/ax-skills/blob/746b05a20856db0e835ca1e0307c797e6e8f571d/skills/ax-skills/assets/coverage-audit.json) receipts for root task `ax-skills-b6v` cover the published 25.4.13 integration at `8488a0f9afea4af0ca482a0eb8503cb3e7ba7b34`, not the Bun 1.4.5/Biome migration or later edits. On **2026-11-19 UTC**, CLI discovery listed **242 cases in 39 modules**; the separate full offline run used the old `node --import tsx run.ts` script, executed all 242 and exited 0. It recorded **zero model HTTP requests**, 197 fixture HTTP requests and 53 loopback connections. Strict TypeScript and the then-esbuild browser build also exited 0; the build does not qualify browser inference. None of these results establishes live quality, independent review, generated-language parity or whole-root semantic acceptance.

Earlier receipts at `58063332e6433ad46c73bc5237478cb58eab68f2` separately record **238 offline cases in 39 modules** passing on **2026-11-17**, with zero model HTTP requests, 197 fixture HTTP requests and 53 loopback connections. Zero model HTTP is not zero network traffic. See the archived [examples audit](https://github.com/PhilosophiMoonbeam/ax-skills/blob/58063332e6433ad46c73bc5237478cb58eab68f2/skills/ax-skills/assets/examples-audit.json) and [coverage audit](https://github.com/PhilosophiMoonbeam/ax-skills/blob/58063332e6433ad46c73bc5237478cb58eab68f2/skills/ax-skills/assets/coverage-audit.json).
