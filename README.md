# Ax Skills Collection

One progressive-disclosure skill for designing and implementing TypeScript applications with `@ax-llm/ax` **25.6.4**, grounded in official guidance and authored synthesis. Use terse Standard Technical English: remove repetition, not distinct contracts, constraints, examples or warnings.

## Design first, then implement

Before choosing APIs, define the task, input/output contracts, quality criteria, authority boundaries and operational constraints. Choose structured generation, agent-directed tool use, explicit workflows or event-driven resumption. Assign ownership of state, side effects, persistence, retries, cancellation and evaluation. Distinguish context management, retrieval, playbooks, prompt optimization and model-weight training.

The collection has four disclosure layers:

| Layer | Purpose | Loading |
| --- | --- | --- |
| [Master](skills/ax-skills/SKILL.md) | Capability orientation, safety/authorization policy, design-first routing and implementation routes | Always retained when this skill is active |
| [Architecture guide](skills/ax-skills/references/architecture.md) | Cross-subsystem design decisions, trade-offs and handoff to implementation | On demand for architecture, planning or consequential design changes |
| 19 implementation references | Source-derived API contracts, constraints, examples and specialist behavior | Only the guides needed for the task |
| [41 executable modules](skills/ax-skills/examples/INDEX.md) | Core contracts, architectural compositions, decision patterns and training fixtures | Only the selected module/case after its owning guide |

The architecture guide is authored, source-grounded synthesis, not an official API quotation or a runtime guarantee. Implementation references distinguish published guidance, shipped TypeScript behavior and generated-source scope. Load the owning guides, not the entire corpus. See the [Ax 25.6.4 update](#ax-2564-update) for current release and fixture scope.

For semantic decisions, start with [architecture](skills/ax-skills/references/architecture.md) to separate deterministic facts, bounded atomic judgments and host-owned policy/effects. Use [typed decisions](skills/ax-skills/references/typesafe.md) for candidate selection, question/state design, scoring, verification and provider-specific contracts; then select [39-decision-patterns.ts](skills/ax-skills/examples/39-decision-patterns.ts). Use the [feedback lifecycle](skills/ax-skills/references/typesafe.md#feedback-data-flywheel) for provenance, held-out evaluation and promotion. Generation, Flow and optimization remain complementary mechanisms, not substitutes for authority or evaluation.

The host discovers metadata first, loads the master when the skill activates, then follows its local routes. README and audit assets are supporting documentation, not additional entrypoints. Using the installed collection requires neither the original source snapshot nor a full Ax checkout or separately installed specialist skills. External documentation supplements local guidance; check installed package declarations and authoritative documentation when versions differ.

## Installation and one active Ax master

```sh
bunx --no-env-file --bun skills@latest add https://github.com/PhilosophiMoonbeam/ax-skills/tree/main/skills/ax-skills
```

When prompted, select **`ax-skills`** and the target agent host. This collection is intended to be the workspace's one active Ax master. Do not activate a duplicate official `ax-llm` entrypoint or separately registered specialists alongside it; inspect existing installations and deliberately choose which entrypoint remains active.

[Official installation guidance](https://axllm.dev/typescript/skills/) documents a separate upstream installation path. The 25.6.4 npm postinstall script requires the resolved consumer root's `package.json` to list `@ax-llm/ax` in `dependencies`, `devDependencies` or `optionalDependencies`. It installs official `ax-llm` and its local guides in that root's `.claude/skills`, not this collection. Transitive and global installs skip setup, as does CI; runtime imports do not install skills. Root resolution prefers `INIT_CWD`, then the parent of the topmost `node_modules` in the installed package path. To prevent duplicate setup:

- Set `AX_SKIP_SKILL_INSTALL=1` during package installation to skip that run.
- Run `bunx --no-env-file --bun @ax-llm/ax skills-auto-install off` from the project root to save `ax.skills.autoInstall: false` in `package.json`; merge that setting before the first installation if needed. `skills-auto-install on` restores future automatic setup. CI and the environment opt-out take precedence.
- These preferences do not remove existing skills. Manual `bunx --no-env-file --bun @ax-llm/ax setup-claude` still works when automatic setup is disabled; `--all` registers specialists separately. Upstream documents `remove-claude` followed by `setup-claude` for migrating an older official full installation to its official single entrypoint. Do not run that migration merely to install this collection; review existing files before intentional removal or replacement.

## Run the installed examples

The [example index](skills/ax-skills/examples/INDEX.md) maps every module, links its guide and explains fixture/live modes, prerequisites, effects and cleanup. The master routes to that single index rather than eagerly linking every module. Choose architecture → narrow guide → selected example for design work; narrow implementation tasks need only their owning guide/example. CLI metadata discovery imports modules without running cases; do not preload their source into the agent context.

The examples package travels with the skill collection and needs no original fixtures, full Ax checkout or repository tooling. Use **Bun 1.4.5** and the package's pinned **Biome 2.6.10**. From this repository root:

```sh
bun install --no-env-file --cwd skills/ax-skills/examples --frozen-lockfile
bun run --no-env-file --cwd skills/ax-skills/examples check
bun run --no-env-file --cwd skills/ax-skills/examples list
bun run --no-env-file --cwd skills/ax-skills/examples offline 01-signatures
bun run --no-env-file --cwd skills/ax-skills/examples offline
```

For an installed skill, run from the directory containing `SKILL.md` with `--cwd examples`. Frozen install writes `node_modules` without lifecycle scripts, including Ax skill setup. The commands disable automatic `.env` loading. `check` runs strict Biome CI and TypeScript; `typecheck`, `lint` and `format` are also available. `build:browser` uses Bun's bundler. The lockfile pins Ax, Ax Tools and the Ax Vercel provider at **25.6.4**.

The declared inventory is **271 cases across 41 modules**. `list` reports exact IDs, modes and per-mode runtimes (`bun` or `node`). Select an exact case ID or module basename, not a prefix or glob. Execution selects the requested mode and runtime; an exact ID in the other runtime reports the correct script.

The default `offline` lane selects **268 Bun cases**. Complete offline acceptance also requires the three `offline:node` cases, using **Node 24.15.0** on `PATH`:

```sh
bun run --no-env-file --cwd skills/ax-skills/examples setup:sqlite:prebuilt
bun run --no-env-file --cwd skills/ax-skills/examples offline:node
```

Only the two native AxSQLite cases need `better-sqlite3`. CI and `setup:sqlite:prebuilt` install the compatible Node binary without compiling from source. If your platform has no prebuild, use `setup:sqlite` with the native build toolchain. The third case checks the published Ax worker's permission boundary under Node and does not need SQLite. Bun cannot load this native add-on or enforce that boundary; its fixtures use trusted or scripted inputs.

Offline fixtures exercise actual SDK algorithms and local/injected protocols, not billed providers or real-provider quality. The runner guards fixture `fetch` and Node-compatible socket calls, not all OS egress; these checks are not a security boundary. Browser adapter fixtures and the browser entry do not qualify actual browser-model inference. Audio modules are offline protocol/media fixtures, not real speech or microphone acceptance. SQLite uses native `better-sqlite3`, not Node’s built-in SQLite API. Generic model credentials do not establish audio, image/Box, MCP or OAuth prerequisites.

For separately authorized live work, set `AX_EXAMPLE_ENV_FILE` to an absolute private file path. This exact exported case declares live mode; inspect `list` before selecting another case:

```sh
bun run --no-env-file --cwd skills/ax-skills/examples live --env "$AX_EXAMPLE_ENV_FILE" 26-architecture/typed-invoice
```

Live mode requires named selection; it does not run an implicit sweep. Use `live:node` instead of `live` for the seven AxAgent cases whose live workers require Node; selecting one of those exact IDs with Bun fails. Their scripted offline variants stay in the Bun lane. Keep the explicit `--env` file private and outside the collection. Generation configuration names are `AI_PROVIDER`, `AI_MODEL`, `AI_API_KEY`; decisions use `AI_DECISIONS_PROVIDER`, `AI_DECISIONS_MODEL`, `AI_DECISIONS_API_KEY`. Optional endpoint/deployment names and operation-specific prerequisites are in the index. Never commit or print private values. Offline limits are 50 fetch requests and 50 loopback socket connections per case along the guarded paths; the live fetch limit is 50 per invocation. Cases have 120 seconds and helper-generated output is capped at 512 tokens; these are not spending or production reliability guarantees. No live microphone or external business write belongs to this suite.

Supported/exported modes are not exercised acceptance. Report actual typecheck, fixture, runtime and live-provider results separately; proposed commands and successful fixture responses do not certify live model quality. The integration owner runs all gates after module edits land.

## Official bundle and local mapping

The [official snapshot import `aa9498c`](https://github.com/PhilosophiMoonbeam/ax-skills/commit/aa9498ceab20f13f68c2093cb03f9dbc0c62a51e) changes only frontmatter version lines in 18 files. All **41 official originals** match the 25.6.4 tag: **887,763 bytes and 17,601 lines** (`bytes.splitlines()`). The unchanged historical TypeSafe supplement adds **18,085 bytes and 288 lines**, for **42 tracked files: 905,848 bytes and 17,889 lines**. Earlier decision-pattern research is historical design evidence, not Ax API authority or a quality guarantee.

The [progressive archive](https://axllm.dev/typescript/.well-known/agent-skills/ax-llm/skill.tar.gz) selected by the [official index](https://axllm.dev/typescript/.well-known/agent-skills/index.json) supplies **20 exact members: 416,790 bytes and 8,350 lines**, under `upstream/ax-llm`. Its compressed SHA-256 is `0c02590f1049e1a0b6d3a1ef06bfb3285924a306a8d59d0cc8dec06fed791671`. The other 21 originals are 18 specialist wrappers and three nested TypeSafe copies.

[Exact npm metadata](https://registry.npmjs.org/@ax-llm%2fax/25.6.4) identifies `gitHead` as `865258f21fd1fda1eb51e2e1f26b4b7b943d9d15`, the [25.6.4 tag revision](https://github.com/ax-llm/ax/tree/865258f21fd1fda1eb51e2e1f26b4b7b943d9d15). Core tarball SHA-256: `678ad8dd9ed328fa7610f2ec308b7e636d90437ecb52cb193b6b9ff6a0a2f08b`. Use the archive for published wording, the tag for release source and the npm package for shipped TypeScript behavior.

Source paths in the table are relative to `upstream/`; destinations are relative to `skills/ax-skills/`. One master directly routes all 20 local references: 19 implementation guides plus architecture. Only `skills/ax-skills/` is distributed; upstream files are evidence, not active entrypoints.

## Ax 25.6.4 update

The previous local pin was 25.6.2. See [current release and runtime boundaries](skills/ax-skills/examples/INDEX.md#2564-release-and-runtime-boundaries) for the two new Bun offline routes.

- [25.6.3](https://github.com/ax-llm/ax/releases/tag/25.6.3): [#991](https://github.com/ax-llm/ax/pull/991) decodes framed exec output and logs in [core TypeScript `AxDockerSession`](skills/ax-skills/references/llm.md#docker-session-output); generated ports have no Docker session. [#992](https://github.com/ax-llm/ax/pull/992) corrects the Rust website quick start and simplifies C++ by letting the clients read `OPENAI_API_KEY` (Rust also accepts `OPENAI_APIKEY`); no client runtime change. [#993](https://github.com/ax-llm/ax/pull/993) adds training guides and router entries to the five generated packages, not new trainer APIs or local entrypoints. See [Training](skills/ax-skills/references/train.md) for Python trainers and the step-server boundary.
- [25.6.4](https://github.com/ax-llm/ax/releases/tag/25.6.4): [#995](https://github.com/ax-llm/ax/pull/995) migrates [TypeScript OpenAI Chat defaults and presets](skills/ax-skills/references/ai.md#openai-defaults-and-presets) to GPT-5.4 variants. The five generated ports take their OpenAI Chat and Responses defaults from the updated profile (`gpt-5.4-mini`); TypeScript Responses retains `gpt-4o`, and Azure is unchanged. Explicit old model metadata does not establish availability.

[TypeScript npm 25.6.4](https://www.npmjs.com/package/@ax-llm/ax/v/25.6.4) and [Python `axllm` 25.6.4](https://pypi.org/project/axllm/25.6.4/) are published separately. The new routes cover injected TypeScript behavior, not live providers, trainers, a Docker daemon or generated runtime qualification.

## Ax 25.6.2 update

This historical update moved the local pin from 25.4.20 to 25.6.2; upstream did not release 25.5.20. See the [historical release and runtime boundaries](skills/ax-skills/examples/INDEX.md#2562-release-and-runtime-boundaries). The migration spanned these releases:

- [25.4.21](https://github.com/ax-llm/ax/releases/tag/25.4.21): [#971](https://github.com/ax-llm/ax/pull/971) starts cancelling discarded TypeScript Streamable HTTP MCP retry bodies without awaiting cancellation. Returned bodies and non-retried requests are unchanged. Generated transports do not have this retry path.
- [25.5.0](https://github.com/ax-llm/ax/releases/tag/25.5.0): [#974](https://github.com/ax-llm/ax/pull/974), [#975](https://github.com/ax-llm/ax/pull/975) and [#976](https://github.com/ax-llm/ax/pull/976) add agent training, AxGen/AxFlow records and stage training, and direct Tinker SDK training and serving. [#978](https://github.com/ax-llm/ax/pull/978) classifies unparseable non-streaming `length` replies as cutoff rather than triggering a validation correction. [#979](https://github.com/ax-llm/ax/pull/979) adds Java, C++ and Rust agent step servers. [#980](https://github.com/ax-llm/ax/pull/980) adds opt-in executor append layout for sequence training; it does not change the default or the other stages.
- [25.6.0](https://github.com/ax-llm/ax/releases/tag/25.6.0): [#982](https://github.com/ax-llm/ax/pull/982) updates the committed summarizer-turn exports; published builds already regenerated them. [#983](https://github.com/ax-llm/ax/pull/983) records the requested output contract in TypeScript and generated chat logs, aligns turn records (including offered `__axOutput`) and adds Python `code_reply` and `pass_rate_interval`.
- [25.6.1](https://github.com/ax-llm/ax/releases/tag/25.6.1): [#985](https://github.com/ax-llm/ax/pull/985) moves verl dataset row helpers to `axllm.train.verl_data` for use without installing verl. The engine module still re-exports them.
- [25.6.2](https://github.com/ax-llm/ax/releases/tag/25.6.2): [#987](https://github.com/ax-llm/ax/pull/987) makes TypeScript API retry waits interruptible by caller abort on status and network-error paths; generated ports already supported cancellation. [#988](https://github.com/ax-llm/ax/pull/988) publishes the [Training section](https://axllm.dev/typescript/training/), adds the upstream `ax-train` guide and updates the Python real-run demo's default model.

Use [Training](skills/ax-skills/references/train.md) for RL/GRPO/SFT, turn records, stage contracts and `ax-step/1`. Roles do not require separate models: a training run may target one stage and route the others to a support model. The [TypeScript npm package](https://www.npmjs.com/package/@ax-llm/ax/v/25.6.2) supplies records and agent step servers; trainers run in [Python `axllm`](https://pypi.org/project/axllm/25.6.2/). Local fixtures do not train a model, qualify generated runtimes, or establish live serving or model gains.

The historical 25.6.2 originals matched [npm `gitHead` and tag revision](https://github.com/ax-llm/ax/tree/7f190f5a52fbed6657e7a0f16df4f75950a023f1) ([exact npm metadata](https://registry.npmjs.org/@ax-llm%2fax/25.6.2)). The Markdown partition had 710 heading units (363 unique, 347 duplicates), excluding the historical supplement. Its progressive archive SHA-256 was `9eff219643853f52871b89a7fed8cd9e044942c96bc5850ec8baefdc3fd6d0c6`; the core tarball SHA-256 was `fa4863fd45bab98d32dcbca1682322528473ec693516f20173c3622af7a3a29b`.

## Ax 25.4.20 update

The historical upstream skill refresh [`1b239af`](https://github.com/PhilosophiMoonbeam/ax-skills/commit/1b239af8065ac5b8552a4312f65ddef952504c30) changed only 17 version lines; custom guide and example bodies were unchanged. See the [25.4.20 release](https://github.com/ax-llm/ax/releases/tag/25.4.20) and [historical runtime boundaries](skills/ax-skills/examples/INDEX.md#25420-release-and-runtime-boundaries).

The 39 historical originals matched the [25.4.20 tag tree](https://github.com/ax-llm/ax/tree/6deafbbc777ba85250fda88ef318a0c77c5af6ae). They totaled 859,781 bytes and 17,184 lines with 691 heading occurrences (353 exact unique units and 338 duplicates). The 19-member archive contained 403,028 bytes and 8,144 lines; its SHA-256 was `c543d9aefb31bdbfbdbdb3ca0cbe710161baf73b3bdf8224adbe7db4762f9b91`. The [25.4.20 npm metadata](https://registry.npmjs.org/@ax-llm%2fax/25.4.20) named the tag revision; the core tarball SHA-256 was `aea13f05acf55ccc4b378b2a463bd416fd2a8efd2788ce06fc4d00f8f3e362d8`. With the historical supplement the snapshot had 40 files, 877,866 bytes and 17,472 lines.

## Ax 25.4.19 update

These routes record release origin. See the [25.4.19 release](https://github.com/ax-llm/ax/releases/tag/25.4.19) and [25.4.19 runtime boundaries](skills/ax-skills/examples/INDEX.md#25419-release-and-runtime-boundaries).

- **TypeScript:** [#946](https://github.com/ax-llm/ax/pull/946) ships the previously post-tag [constructor `skillsCatalog` normalization](skills/ax-skills/references/agent-memory-skills.md#static-catalog-no-callback) and adds bounded upstream CI checks of TypeScript and generated agent option shapes. Select [`14-memory-skills/catalog-normalization`](skills/ax-skills/examples/14-memory-skills.ts) for the Bun offline case.
- **Generated ports:** [#950](https://github.com/ax-llm/ax/pull/950) makes discovery runtime failures recoverable actor-step errors in the [generated runtime contract](skills/ax-skills/references/llm.md#generated-25419-contracts). It does not change TypeScript or add a local port fixture.
- **No SDK change:** [#949](https://github.com/ax-llm/ax/pull/949) renames the separate GraphJin product to DeepORG on the website and updates its setup. [#951](https://github.com/ax-llm/ax/pull/951) is release bookkeeping.

## Ax 25.4.18 update

These routes record release origin, not current acceptance.

- **Tool wire format:** [Workers AI tool-call replay](skills/ax-skills/references/ai.md#workers-ai-tool-call-replay) sends string content even when the assistant has no text ([#942](https://github.com/ax-llm/ax/pull/942)). [Streamed tool-call arguments](skills/ax-skills/references/gen.md#streamed-tool-call-arguments) join later fragments even if the first chunk has no arguments ([#944](https://github.com/ax-llm/ax/pull/944)).
- **Agent options:** Catalog metadata can list skills without inline content. [Responder memories](skills/ax-skills/references/agent-memory-skills.md#responder-memories) opt synthesis into recalled/preloaded facts, separately from actor recall or replay ([#943](https://github.com/ax-llm/ax/pull/943)). See [agent authoring option boundaries](skills/ax-skills/references/agent.md#agent-authoring-option-boundaries) for the scoped port alignment ([#945](https://github.com/ax-llm/ax/pull/945)). The [post-tag publication](https://github.com/ax-llm/ax/commit/7f246d26619854097c66e05f59a89b58408fab04) already included the #946 blank-name and blank-ID rules in the supplied memory guides; they did not ship until [25.4.19](#ax-25419-update).
- **Event paths:** [Array path mapping](skills/ax-skills/references/event-runtime.md#array-path-mapping) covers list indices. [Generated 25.4.18 contracts](skills/ax-skills/references/llm.md#generated-25418-contracts) distinguish port path handling and rejection of unknown `type_is` names ([#947](https://github.com/ax-llm/ax/pull/947)). [#948](https://github.com/ax-llm/ax/pull/948) only changes release versions.

See the [25.4.18 release](https://github.com/ax-llm/ax/releases/tag/25.4.18) and [seven exact Bun offline routes](skills/ax-skills/examples/INDEX.md#25418-release-and-runtime-boundaries). These TypeScript cases are not live provider tests or generated-port qualification.

## Ax 25.4.17 update

Historical source provenance: all 39 originals in [import `b793f53`](https://github.com/PhilosophiMoonbeam/ax-skills/commit/b793f53e55515eca6b20b5cfb80117d0958237b3) match [tagged Ax 25.4.17](https://github.com/ax-llm/ax/tree/eb0d2e3a57b5548af621e52da347d6bac62491bc). The [npm metadata](https://registry.npmjs.org/@ax-llm%2fax/25.4.17) identifies the same `gitHead`. Its core tarball SHA-256 was `ed9b35f9a5a37b41936e388a2f8951e253a5a746c4b4a8933e21c17562e6af4f`; the progressive archive SHA-256 was `9a03422b4259c55877ade7ba5523709bc4f31f727b790d3be1a5063435a60466`.

- [25.4.15](https://github.com/ax-llm/ax/releases/tag/25.4.15): [plain tools can return typed content](skills/ax-skills/references/gen.md#returning-media-from-a-tool) under their original call ID; OpenAI Responses continuations keep the parts ([#925](https://github.com/ax-llm/ax/pull/925)).
- [25.4.16](https://github.com/ax-llm/ax/releases/tag/25.4.16): [custom generated runtimes](skills/ax-skills/references/agent-rlm.md#generated-runtime-scope) that do not declare observation boundaries keep direct host calls and do not receive pause instructions, callable metadata or `batch` ([#927](https://github.com/ax-llm/ax/pull/927)).
- [25.4.17](https://github.com/ax-llm/ax/releases/tag/25.4.17): [Gemini sends tool text once](skills/ax-skills/references/ai.md#gemini-multimodal-tool-results), preserving attachments and MCP structured data ([#932](https://github.com/ax-llm/ax/pull/932)). [Stage-tagged optimization](skills/ax-skills/references/agent-optimize.md#stage-specific-actor-components) tunes rendered prompt text; rerun artifacts with dead actor keys ([#933](https://github.com/ax-llm/ax/pull/933)). [Responder cutoff](skills/ax-skills/references/agent-rlm.md#actor-output-cutoff-versus-runtime-replay-truncation) retries only the responder; stream consumers replace older versions ([#934](https://github.com/ax-llm/ax/pull/934)). [Feedback caps](skills/ax-skills/references/agent-rlm.md#dynamic-output-truncation) report truncation and leave non-opt-in generated runtimes at their own limits ([#931](https://github.com/ax-llm/ax/pull/931)).

See [generated scope and compatibility](skills/ax-skills/references/llm.md#generated-25417-contracts) for the different untagged instruction behavior in the five ports ([#935](https://github.com/ax-llm/ax/pull/935)). Release tooling, version bookkeeping, and C++/Rust and CI performance changes ([#936](https://github.com/ax-llm/ax/pull/936), [#937](https://github.com/ax-llm/ax/pull/937)) require no application changes. The [example index](skills/ax-skills/examples/INDEX.md) routes to the affected TypeScript cases; these are not live or generated-port tests.

### 25.4.14 release contracts and limits

These entries document release origin, not the current pin.

- **Execution policy and transport** ([PR 922](https://github.com/ax-llm/ax/pull/922)): the process-wide `axGlobals.beforeExecution` awaits a decision using merged usage attribution, denies before covered work with `AxExecutionDeniedError`, and is separate from post-call usage observation. Use [observability](skills/ax-skills/references/agent-observability.md) for policy and [Flow](skills/ax-skills/references/flow.md) for cache ordering. See [providers](skills/ax-skills/references/ai.md) for Gemini tool media, routed OpenAI chat state, Responses function arguments and native-session checks. The same change addresses [generated runtime and provider contracts](skills/ax-skills/references/agent-rlm.md#generated-runtime-scope); source-described behavior is not local generated-runtime qualification.
- **Distiller descriptions** ([PR 919](https://github.com/ax-llm/ax/pull/919)): `contextOptions.description` reaches the distiller only. Use the [RLM guide](skills/ax-skills/references/agent-rlm.md) for stage-specific addenda and their limits.
- **Native AWS package** ([PR 921](https://github.com/ax-llm/ax/pull/921)): optional `@ax-llm/ax-ai-aws-bedrock` adds GPT-6.2 Sol and Astra for native `Converse`/`ConverseStream`; AWS SDK dependencies stay out of core. This does not verify GPT-6.2 on Mantle or the core `amazon-bedrock` profile. See [AWS Bedrock](skills/ax-skills/references/ai.md#aws-bedrock).
- **Internal cache and release metadata**: [PR 916](https://github.com/ax-llm/ax/pull/916) treats falsy keys and values as real TypeScript LRU entries, not a new public API; the generated scanner recomputes prefixes rather than maintaining that LRU. [PR 923](https://github.com/ax-llm/ax/pull/923) is release bookkeeping.

See the [25.4.14 release](https://github.com/ax-llm/ax/releases/tag/25.4.14) and [seven exact offline case routes](skills/ax-skills/examples/INDEX.md#25414-release-and-runtime-boundaries). Fixture scope and upstream conformance are not observations of this collection's integration run.

### 25.4.13 release contracts and limits

These entries document the historical release origin, not the current pin or fresh acceptance.

- **Actor fidelity and cutoff** ([PR 906](https://github.com/ax-llm/ax/pull/906)): preserve original instructions and conditions; add contextual facts, not requirements. Shipped actors reask the same unexecuted cutoff turn up to three times, first unchanged, then with shorter-step notes; exhaustion throws the last error. This is distinct from generic retries and replay truncation; rejected ordinary actor code does not run, but prior or native tool effects are not rolled back. See [RLM stages and cutoff](skills/ax-skills/references/agent-rlm.md#mental-model).
- **Feedback ceiling** ([PR 910](https://github.com/ax-llm/ax/pull/910)): `maxRuntimeChars` defaults to **12,000**, not 3,000. `full` keeps the configured ceiling for interpreter and observation feedback. Other presets can shrink feedback without truncating saved values. The ceiling does not cap the whole replay or prompt. See [dynamic output truncation](skills/ax-skills/references/agent-rlm.md#dynamic-output-truncation).
- **Fresh evidence** ([PR 913](https://github.com/ax-llm/ax/pull/913)): default `inspect` returns evidence automatically and pauses before guarded actions; deterministic `data` may chain. Review fresh results before dependent decisions, reuse saved bindings, and batch only independent authorized calls. Exclude active native background tools from a batch. Older displayed evidence can be excerpted. A max-turn fallback can still run the responder without explicit completion. Verify actual effects in the host; clarify only when authorized capabilities cannot supply the missing information. See [RLM actor rules and batches](skills/ax-skills/references/agent-rlm.md#rlm-actor-code-rules).
- **DeepSeek** ([PR 908](https://github.com/ax-llm/ax/pull/908)): `DeepSeekFlash` / `deepseek-flash` defaults in Chat and Responses; V4-Pro remains distinct and old V4-Flash is deprecated. The catalog lists text/image input for current Flash; native Chat still reports images unsupported. Injected serialization is not live image acceptance. Exact native Chat V4 rules offer function-only structured output when selected, not a singleton `json_object` guarantee; caller-forced raw tool choices reject. See [DeepSeek boundaries](skills/ax-skills/references/ai.md#deepseek-notes).
- **Generated packages** ([PR 911](https://github.com/ax-llm/ax/pull/911), [PR 912](https://github.com/ax-llm/ax/pull/912), [PR 914](https://github.com/ax-llm/ax/pull/914)): [ordinary F1](skills/ax-skills/references/gen.md#novel-f1-evaluation) is not novelty scoring or a new TypeScript alias. Generated cutoff scope is runtime-mode actors; generated observation scope is the five embedded JavaScript adapters, with batch differences. These are [source contracts](skills/ax-skills/references/agent-rlm.md#generated-runtime-scope), not generated-runtime qualification.
- **Docker** ([PR 907](https://github.com/ax-llm/ax/pull/907), [PR 909](https://github.com/ax-llm/ax/pull/909)): [core `AxDockerSession`](skills/ax-skills/references/llm.md#docker-session-fixes-25413) uses list `State === 'running'` (inspect uses `State.Status`), and rejects in-band pull errors before a dependent create. Scope actions to owned tags on an approved daemon; omitting the tag targets every listed container. This is not a deployment or daemon test.
- **Release bookkeeping** ([PR 915](https://github.com/ax-llm/ax/pull/915)) adds no consumer API. See the [25.4.13 release](https://github.com/ax-llm/ax/releases/tag/25.4.13) and [exact example routes](skills/ax-skills/examples/INDEX.md#25413-release-and-runtime-boundaries).

Retained TypeScript checks: the lightweight regex scanner is neither a full parser nor a sandbox proof; the postfix probe reads live `units: 25` while exporting `units: 24`. [Event envelopes](skills/ax-skills/references/event-runtime.md#rules) require actual nonblank `id`, `source` and `type` strings before routing/enqueue, without normalizing valid values or authenticating identity.

Use the owning guide and fixture for each of these additional runtime contracts. The linked PRs document their historical origin:

- **Streamed tool text:** preserve text accompanying tool calls, merge deltas and retain it in subsequent request history; see [generation](skills/ax-skills/references/gen.md#streaming-output-and-replacement-versions) and [03-tools-streaming.ts](skills/ax-skills/examples/03-tools-streaming.ts). [PR 887](https://github.com/ax-llm/ax/pull/887) and [PR 891](https://github.com/ax-llm/ax/pull/891).
- **Gemini 4 Hydrogen:** apply its provider-specific thinking, request-size, schema/tool and streaming constraints, not generic Gemini assumptions; see [providers](skills/ax-skills/references/ai.md#gemini-4-hydrogen) and [04-providers.ts](skills/ax-skills/examples/04-providers.ts). [PR 892](https://github.com/ax-llm/ax/pull/892).
- **Native document citations:** preserve source forms, URL-less document locations and passage associations. Replace streamed block snapshots rather than appending them; provenance is attribution, not truth. See [citations](skills/ax-skills/references/ai.md#anthropic-document-citations), [normalized logs](skills/ax-skills/references/gen.md#normalized-chat-logs-and-usage) and [37-document-citations.ts](skills/ax-skills/examples/37-document-citations.ts). [PR 894](https://github.com/ax-llm/ax/pull/894), [PR 895](https://github.com/ax-llm/ax/pull/895) and [PR 896](https://github.com/ax-llm/ax/pull/896).
- **Shared references:** repeated sibling references are not ancestor cycles; preserve the former and mark only real cycles in executor replay. See [RLM](skills/ax-skills/references/agent-rlm.md#shared-references-are-not-cycles) and [32-executor-context.ts](skills/ax-skills/examples/32-executor-context.ts). [PR 893](https://github.com/ax-llm/ax/pull/893) and [PR 896](https://github.com/ax-llm/ax/pull/896).

Historical release/credit entries, including [PR 897](https://github.com/ax-llm/ax/pull/897), are organizational evidence, not extra APIs. Generated-language release notes establish source-described scope, not runtime qualification here. Dedicated Jev, OpenAI and Gemini Decisions remain distinct contracts; shared evidence shapes do not imply equivalent APIs or calibration. See [typed decisions](skills/ax-skills/references/typesafe.md).

Two bounded tsEpistle backports reconcile the MCP example and its index note: `29-mcp-oauth.ts` preserves an earlier operation error when its SSE listener also fails, while still surfacing an unexpected listener failure after successful operations; `examples/INDEX.md` describes that precedence instead of a throw from `finally`. A separate failure flag handles even `throw undefined`; host-owned close cancellation remains expected. This is error-precedence preservation, not broader transport reliability.

Historical fix provenance: [PR 876](https://github.com/ax-llm/ax/pull/876) corrected empty-text Anthropic replay; [PR 883](https://github.com/ax-llm/ax/pull/883) aligned generated cache placement and plain unknown-tool errors; [PR 881](https://github.com/ax-llm/ax/pull/881) narrowed automatic setup. The earlier acceptance of those bounded contracts does not certify this revision.

| Progressive source | Specialist wrapper | Local destination |
| --- | --- | --- |
| `ax-llm/SKILL.md` | — | [SKILL.md](skills/ax-skills/SKILL.md) and [references/llm.md](skills/ax-skills/references/llm.md) |
| `ax-llm/references/quickstart.md` | — | [references/llm.md](skills/ax-skills/references/llm.md) |
| `ax-llm/references/ax-ai.md` | `ax-ai/SKILL.md` | [references/ai.md](skills/ax-skills/references/ai.md) |
| `ax-llm/references/ax-audio.md` | `ax-audio/SKILL.md` | [references/audio.md](skills/ax-skills/references/audio.md) |
| `ax-llm/references/ax-signature.md` | `ax-signature/SKILL.md` | [references/signature.md](skills/ax-skills/references/signature.md) |
| `ax-llm/references/ax-gen.md` | `ax-gen/SKILL.md` | [references/gen.md](skills/ax-skills/references/gen.md) |
| `ax-llm/references/ax-agent.md` | `ax-agent/SKILL.md` | [references/agent.md](skills/ax-skills/references/agent.md) |
| `ax-llm/references/ax-agent-context.md` | `ax-agent-context/SKILL.md` | [references/agent-context.md](skills/ax-skills/references/agent-context.md) |
| `ax-llm/references/ax-agent-memory-skills.md` | `ax-agent-memory-skills/SKILL.md` | [references/agent-memory-skills.md](skills/ax-skills/references/agent-memory-skills.md) |
| `ax-llm/references/ax-agent-rlm.md` | `ax-agent-rlm/SKILL.md` | [references/agent-rlm.md](skills/ax-skills/references/agent-rlm.md) |
| `ax-llm/references/ax-agent-observability.md` | `ax-agent-observability/SKILL.md` | [references/agent-observability.md](skills/ax-skills/references/agent-observability.md) |
| `ax-llm/references/ax-agent-optimize.md` | `ax-agent-optimize/SKILL.md` | [references/agent-optimize.md](skills/ax-skills/references/agent-optimize.md) |
| `ax-llm/references/ax-flow.md` | `ax-flow/SKILL.md` | [references/flow.md](skills/ax-skills/references/flow.md) |
| `ax-llm/references/ax-event-runtime.md` | `ax-event-runtime/SKILL.md` | [references/event-runtime.md](skills/ax-skills/references/event-runtime.md) |
| `ax-llm/references/ax-gepa.md` | `ax-gepa/SKILL.md` | [references/gepa.md](skills/ax-skills/references/gepa.md) |
| `ax-llm/references/ax-playbook.md` | `ax-playbook/SKILL.md` | [references/playbook.md](skills/ax-skills/references/playbook.md) |
| `ax-llm/references/ax-refine.md` | `ax-refine/SKILL.md` | [references/refine.md](skills/ax-skills/references/refine.md) |
| `ax-llm/references/ax-mcp.md` | `ax-mcp/SKILL.md` | [references/mcp.md](skills/ax-skills/references/mcp.md) |
| `ax-llm/references/ax-train.md` | `ax-train/SKILL.md` | [references/train.md](skills/ax-skills/references/train.md) |
| `ax-llm/references/ax-typesafe.md` | `ax-typesafe/SKILL.md` | [references/typesafe.md](skills/ax-skills/references/typesafe.md) |
| `ax-ai/references/ax-typesafe.md`, `ax-gen/references/ax-typesafe.md`, `ax-signature/references/ax-typesafe.md` | Nested copies, not entrypoints | [references/typesafe.md](skills/ax-skills/references/typesafe.md) |
| Authored cross-subsystem synthesis; no one-to-one source | — | [references/architecture.md](skills/ax-skills/references/architecture.md) |

[Source manifest](skills/ax-skills/assets/source-manifest.json) **schema 2** pins only the progressive bundle: source root, package/version, npm revision, canonical index/archive URLs, archive hash and each member's destinations, SHA-256, bytes and lines. `authored_references` separates architecture synthesis from source mappings. The coverage audit binds the wider inventory and review scope separately. Do not restore `skills-lock.json` installer bookkeeping or confuse it with the examples `bun.lock`.

Two source conflicts remain explicit:

- The provider overview excludes Jev media, while the Typesafe contract supports PNG/JPEG images. The collection follows the detailed image contract without treating the overview as evidence of broader media support.
- Signature guidance places generated-language Box support in the AxIR backlog, while Typesafe guidance claims six-language availability. TypeScript Box guidance is available; inspect the target generated package before relying on another language's support.

## Routine synchronization and integration

Track work in Beads: run `bd prime` and `bd ready`, then create or claim the relevant issue. Read `SKILLS_SPEC.md` and affected source and reference sections before editing. Maintainer tools use Bun 1.4.5. From the repository root:

Maintainer source checks require the tracked `upstream/ax-llm` progressive fixtures. If missing, restore the exact archive pinned by the source manifest before synchronization or structural validation; the helper does not bootstrap a missing root. Preserve the other supplied specialist/nested inputs separately. Installed-skill users need none of these repository inputs.

```sh
bun install --no-env-file --cwd scripts --frozen-lockfile
bun run --no-env-file --cwd scripts sources:check
bun run --no-env-file --cwd scripts sources:update
```

Check mode is read-only. Update mode validates the official publication and writes only `upstream/ax-llm` and the schema-2 manifest. It refuses unexpected local files, symlinks and unreviewed changes to pinned bytes. It leaves the 18 specialist wrappers, three nested copies, historical supplement, curated guides, examples lockfile and audit receipts unchanged.

Both scripts accept `--repo PATH` and `--collection PATH` and resolve relative collection paths from the repository root. Run `bun --no-env-file scripts/sync-ax-sources.ts` without arguments for a read-only check. It accepts `--index-url URL` and `--npm-url URL` for trusted publications or fixtures; `{version}` expands to the published master version in the npm URL. Check returns 0 for exact agreement and 1 for drift or errors. `--update` returns 0 after a validated import or no-op and cannot be combined with `--check`.

A successful download or source update is not acceptance. After each update:

1. Integrate every relevant source change into the mapped implementation references, preserving actionable API shapes, constraints, defaults, edge cases, warnings, example intent and resource URLs. Remove obsolete claims rather than adding compatibility prose for superseded snapshots.
2. Review the master and architecture guide for changed capabilities, decision boundaries and cross-guide routes. A source or code update does not silently certify existing architectural insights.
3. Refresh current audit evidence against the final source and collection bytes. Changed source, references or master invalidate their earlier byte-specific judgments. Keep those judgments historical; record any deterministic, target-preserving link migration separately rather than rewriting old input hashes or calling it a fresh semantic review.
4. Have the integration owner perform the acceptance procedure below after all edits land. Record observed commands/results and close the issue only after acceptance. Commit, push and remote synchronization require authorization.

Keep one `SKILL.md`, with frontmatter name `ax-skills`, description within 1024 characters, body below 500 lines and the recommended 5000 tokens. References have no frontmatter or additional skill entrypoints. Keep all reference routes local, direct and usable without the provenance snapshot.

## Acceptance and evidence

Structural validation and semantic review answer different questions. After the frozen maintenance install, run:

```sh
bun run --no-env-file --cwd scripts check
bun run --no-env-file --cwd scripts test:maintenance
bun run --no-env-file --cwd scripts sources:check
bun run --no-env-file --cwd scripts validate
```

These maintenance gates do not require Python. The structural validator checks the one master, its metadata and routes, and the preserved source manifest. To check installer discovery separately, run `bunx --no-env-file --bun skills@latest add ./skills/ax-skills --list` and confirm it lists only `ax-skills`. Python remains relevant to optional upstream model training or building native SQLite without a prebuilt binary, not to these maintenance gates.

With the examples directory as the working directory, run `check`, `list`, `offline`, `setup:sqlite:prebuilt`, `offline:node`, and `build:browser`. The declared offline inventory is 271 cases (268 Bun, three Node); offline mode does not use live providers. Inspect host discovery and the actual master and selected guide routes, not just labels.

Bind current receipts to all 41 official originals, the unchanged supplement and the applicable release material. Record exact-byte scope, wrapper-only guidance, source discrepancies and changed-target dispositions separately from semantic judgments. A full semantic review would require a current partition from actual bytes and resolution of missing, incorrect, uncertain or conflicting findings; exact-byte receipts and delta triage do not establish full-current coverage. Keep the **447-unit full review** and **26-hunk pre-integration source-delta triage** historical. A destination-only Markdown migration retains historical applicability only if a certificate proves identical resolved targets and unchanged API prose, headings and code fences.

Separately exercise pre-development design and implementation scenarios: select generation versus agents versus flows versus event resumption; assign context/state and side-effect ownership; choose retrieval versus compaction versus optimization; then implement cross-cutting tasks such as agent + MCP, provider + structured outputs, audio + generation, and event-driven agent/flow resumption using only the master and selected guides. Review architecture synthesis for source grounding, explicit assumptions and unsupported guarantees. Verify narrow tasks do not require unrelated guides and overlapping tasks can load several.

Use the in-tree [coverage audit](skills/ax-skills/assets/coverage-audit.json) and [examples audit](skills/ax-skills/assets/examples-audit.json) for bounded evidence; check which exact inputs, revision and results each receipt records. The [25.6.2 receipts](https://github.com/PhilosophiMoonbeam/ax-skills/tree/7836e61d253e70e474190581b62c09242142a7f8/skills/ax-skills/assets) record historical delta review and offline acceptance for 269 declared cases across 40 modules (266 Bun, three Node), not 25.6.4 acceptance. Prior votes and runs remain historical, including the [25.4.20 receipts](https://github.com/PhilosophiMoonbeam/ax-skills/tree/8fb3bf3/skills/ax-skills/assets). Classifier labels and producer checks are not independent review. Offline checks do not qualify live providers, generated runtimes or model quality.

The 25.4.19 [coverage receipt](https://github.com/PhilosophiMoonbeam/ax-skills/blob/566321249c8b26ff6a8de31756a19b65a9792b3c/skills/ax-skills/assets/coverage-audit.json) and [examples receipt](https://github.com/PhilosophiMoonbeam/ax-skills/blob/566321249c8b26ff6a8de31756a19b65a9792b3c/skills/ax-skills/assets/examples-audit.json) are historical, not 25.4.20 acceptance. The [25.4.18 receipts](https://github.com/PhilosophiMoonbeam/ax-skills/commit/9bce963b32764e3fd21328971aa28bb8b9039f17) are also historical.

Aggregate corpus compression is not task-level quality. A smaller complete collection can still omit a critical constraint, make a poor architectural choice or load irrelevant guides. Evaluate semantic completeness, design correctness and actual selected-guide disclosure separately. Report size/token measurements only with the measured snapshot, tokenizer and load composition; no density percentage or historical token count establishes current acceptance. Documentation checks do not certify live provider behavior, generated-language parity or application correctness.

## 25.4.13 integration evidence and limits

The exact JSON receipts for root task `ax-skills-b6v` cover the published 25.4.13 integration at `8488a0f9afea4af0ca482a0eb8503cb3e7ba7b34`, not the Bun 1.4.5/Biome migration or later edits. On **2026-11-19 UTC**, actual CLI `list` discovery observed **242 declared cases in 39 modules**; the separate full offline invocation used the old `node --import tsx run.ts` script, executed all 242 and exited 0. It recorded **zero model HTTP requests**, 197 fixture HTTP requests and 53 loopback connections. Strict TypeScript, exact release identity, the then-esbuild browser build and provider code-fence compilation also exited 0. See the historical [coverage audit](https://github.com/PhilosophiMoonbeam/ax-skills/blob/746b05a20856db0e835ca1e0307c797e6e8f571d/skills/ax-skills/assets/coverage-audit.json) and [examples audit](https://github.com/PhilosophiMoonbeam/ax-skills/blob/746b05a20856db0e835ca1e0307c797e6e8f571d/skills/ax-skills/assets/examples-audit.json) for the recorded inputs and applicability.

Keep exact source/package checks, Jev triage through `@ax-llm/ax`, advisory review, offline execution and live provider evaluation separate. Model votes do not establish acceptance; reviewer or model identity alone does not establish independence. No new live inference, Docker effects, generated-language runtime parity, browser execution or production decision-quality claim follows from these checks.

## Historical integration evidence at `5806333`

Root task `ax-skills-otb` tracks this earlier integration. See its archived [coverage audit](https://github.com/PhilosophiMoonbeam/ax-skills/blob/58063332e6433ad46c73bc5237478cb58eab68f2/skills/ax-skills/assets/coverage-audit.json) and [examples audit](https://github.com/PhilosophiMoonbeam/ax-skills/blob/58063332e6433ad46c73bc5237478cb58eab68f2/skills/ax-skills/assets/examples-audit.json). Its progressive archive SHA-256 was `093e4a293e8bac94edf718c21249f963cbf7eacba502de3fa0768d25748b8b79`; the corresponding npm `gitHead` was `fa693cd4b94c3bcaeff81ad5d5e327ada4405723`. The two approved RLM documentation edits in that snapshot's mirrors superseded the supplied bytes at `7db1c3b5a2a144b93b46cb649258bb52b26bd5a8`.

Those receipts record **238 offline cases / 39 modules** passing on **2026-11-17**, with **zero model HTTP requests**: four then-new IDs (`12-runtime/regex-completion-boundaries`, `12-runtime/division-state-boundaries`, `17-events/invalid-envelope-before-routing`, `32-executor-context/actor-cutoff-no-execution`) and two then-amended IDs (`04-providers/deployment-reasoning-dialects`, `32-executor-context/prompt-detail-comparison`); 232 prior case bodies remained unchanged. The 36 Python tests, exact-source check, local structure, skill validation/discovery, strict TypeScript, browser build and changed provider-fence compile also passed. Fixture transport recorded 197 HTTP requests and 53 loopback connections; zero model HTTP is not zero network traffic. These receipts do not establish live quality, generated-language parity, browser execution or whole-root semantic acceptance. Historical 234-case results remain separate.

In that snapshot, installed-SDK scripted cutoff probes failed at both distiller and executor stages without consuming queued valid replacements: calls were distiller/executor/responder **1/0/0** and **1/2/0**, respectively. Rejected actor code produced no forbidden ledger effect; the executor probe retained its earlier `prior` effect. This bounds rejected-code handling, not positive recovery, rollback, all length-tagged responses or generalized effect safety. The public-runtime postfix probe separately read live `{ units: 25, quotient: 8 }` while exporting `{ units: 24, quotient: 8 }`; see the [RLM limitation](skills/ax-skills/references/agent-rlm.md#rlm-actor-code-rules).

<a id="decision-guidance-evidence-at-1092560"></a>

## Historical decision-guidance evidence at `1092560`

At the historical `1092560` snapshot, the integration owner's **2026-11-16 Bun 1.4.4 / Node v24.15.0 self-check** passed all nine final commands: 36 Python regressions, exact 19-member source verification, structural validation, skill validation/discovery, strict TypeScript, CLI discovery, the complete **234-case offline suite in 39 modules**, and changed code-fence compilation. The suite recorded **zero remote model HTTP requests**. Structural validation observed 19 directly linked references, 21 collection Markdown files, 656 links and the 52-line master. A separate corrected targeted run passed all four then-new cases and the native Box compatibility probe. None is acceptance of the later `5806333` integration.

The corrected **447-unit source/output review** covers 349 unique original units (retaining all 683 occurrences and 334 duplicates), nine release entries, 46 supplemental sections, 39 changed sections and four new cases. Its 245 escalations have no unresolved actionable finding: 135 were resolved through exact current applicability certificates of prior accepted support, **not fresh manual review**; 110 received direct parent source/hunk/consumer review. All eight capped inputs were escalated. The other 202 units remain model triage, not manual acceptance. Raw labels, fingerprints, certificate basis, dispositions and invalidated-run history are retained in the coverage audit; old votes are not new evidence.

The first full invocation passed the 230 preceding cases before failing in the new module; its failure and corrected targeted results remain separate from the final complete-suite pass. A non-author, source-governed advisory reviewer found no material findings across five decision-contract/discovery/example targets, with access, influence and limitations recorded in the coverage audit. Separate actor/model identity alone does not establish independence; synthetic I/O does not establish live-provider quality. Root acceptance, publication/sync and published-revision smoke remain integration-owner obligations. The user withdrew the mistaken container/tailnet requirement: delivery concerns runnable Bun examples, not deployment.

The subsequent feedback-guidance amendment adds the [decision feedback lifecycle](skills/ax-skills/references/typesafe.md#feedback-data-flywheel), GEPA/playbook crosslinks and master discovery routes. It distinguishes evidence, instruction/demo and policy improvements from model-weight training; covers feedback provenance, selection bias, privacy, held-out evaluation and explicit artifact promotion. The audit assets and results above remain bound to the published `1092560` snapshot, not fresh semantic/model or runtime acceptance of this prose amendment. Its scoped checks and target fingerprints are tracked in Beads `ax-skills-8s7`; no new code examples, provider experiments or model-quality gains are claimed.

## Historical 2026-11-15 executable-example acceptance

The integration owner's **2026-11-15 Bun 1.4.4 self-check** observed **230 declared and executed offline cases in 38 modules**, complete offline CLI and strict TypeScript exit 0, with **zero remote model HTTP requests**. The authoritative Bun lock preserves all 91 unique dependency name/version/integrity tuples from the preceding snapshot. Frozen installation, selected module commands, `bunx` execution and the browser build passed; only `better-sqlite3` lifecycle scripts are trusted. Python's 36 regressions, exact 19-member source check, structural validation and skill discovery also passed. Structural output retained 19 directly linked references, 21 collection Markdown files, 620 links and the 52-line master.

For that historical amendment, the [index](skills/ax-skills/examples/INDEX.md#exact-release-and-source-backed-cases) identified source-backed cases, while the audits recorded its Bun command, lock, browser and link observations. The full source/disclosure model review belonged to `ece5a6c`, not the Bun-edited bytes; the amendment claimed no fresh semantic model votes, live-provider quality or independent review. The exact prior Bun audits remain at `e59a937:skills/ax-skills/assets/coverage-audit.json` and `e59a937:skills/ax-skills/assets/examples-audit.json`; the historical 2026-11-16 evidence above is separate.

Offline cases exercise actual SDK algorithms, native SQLite and owned protocol peers, not model quality. Historical Google-profile checks used synthetic fetch; earlier live acceptance covered five scenarios and 16 HTTP requests, not this release. Earlier browser checks observed **unavailable on this device/profile**, not inference. Live speech, microphone, image synthesis, remote MCP/OAuth interoperability, generated-language runtime parity and external business writes remain unqualified.

The earlier review recorded at `058f2ae` covered 327 source sections and 102 design/disclosure scenarios; three input-limit errors were manually resolved and retained. Its Gemini Decisions, Zod 4, ticket-composition and SSE fault results remain evidence for those recorded bytes only. Neither those votes nor deterministic link-repair certificates certify the subsequent integration.

## Historical documentation refresh at `38a8491`

These results describe the hash-pinned documentation refresh at `38a8491:README.md` and `38a8491:skills/ax-skills/assets/coverage-audit.json`, before the executable-example/disclosure changes. They remain evidence for that recorded state only, not current acceptance of these edits or any live provider.

The fresh full-source comparison covers all 7,865 official lines in 326 sections. Raw Jev labels were 303 covered, 14 organizational, eight gaps and one curated. Inspection resolved all 57 escalations: eight false-gap labels were supported by current canonical sections; five explicit curations remain bounded; official frontmatter is organizational. Accepted totals are 306 covered, 15 organizational and five curated, with no unresolved coverage defect. No prior verdict was relabeled as current.

All 29 architecture scenarios have documented support. One 60,612-character design state exceeded the frozen 60,000-character cap; its marked truncation and complete manual review are recorded. All 65 first-disclosure routes matched automatically; five low-confidence cases were confirmed against literal master policy. Five new prose checks were dense; all five accuracy escalations were resolved against primary sources and actual SDK evidence. Two independent bounded reviews found no defects. All 425 review-state fingerprints were independently reconstructed. These are documentary/design/disclosure results, not production model-quality or whole-corpus density scores.

Passed: exact published-source verification, 13 sync regressions, structural validation, `skills-ref validate`/`to-prompt`, list-only distribution-leaf discovery, and isolated sync no-op preserving 42 fixture-file hashes. Actual TypeScript SDK replay checks passed all 28 cases on the refresh's package and reproduced 22 expected empty-text failures plus six passing controls on the comparison package recorded in the audit. All 20 tool-recovery/formatter/error-boundary scenarios passed on both packages. Published installer decision modules passed 37 isolated checks per package, confirming direct-root setup versus transitive/global skips without writing skills.

SDK smokes made no live provider calls; signatures were opaque fixtures, not cryptographic validation. Actual package-manager installation, manual setup, Windows, audio and generated-language execution were not qualified. Local-leaf discovery does not prove bare-repository discovery isolation. Owned scratch was removed after evidence capture.

## Historical measurements at `38a8491`

These pre-example/disclosure counts used `cl100k_base` with `tiktoken` 0.14.0. Instruction totals included Markdown metadata; README, JSON assets, executable code and tooling were excluded. They are not measurements of the current edited master or example disclosure.

| Instruction load | Tokens |
| --- | ---: |
| Master | 1,908 |
| Architecture guide | 7,061 |
| Master plus architecture guide | 8,969 |
| All implementation references | 83,483 |
| Complete official collection | 88,575 |
| Complete unified collection | 92,452 |

The unified total includes the authored architecture synthesis; this is not an equal-coverage compression benchmark. Narrow tasks still load the master and selected implementation sections, not the architecture guide by default. Neither token counts nor documentary review establish application quality.

Earlier review evidence remains historical: `d2a94fa:skills/ax-skills/assets/coverage-audit.json` and `d2a94fa:README.md`; `57b5cba:skills/ax-skills/assets/coverage-audit.json` and `57b5cba:README.md`; `93020c9:skills/ax-skills/assets/coverage-audit.json` and `93020c9:README.md`; `e3d86c0:skills/ax-skills/assets/coverage-audit.json` and `e3d86c0:README.md`; and the foundation at `b0b655b:skills/ax-skills/assets/coverage-audit.json` and `b0b655b:README.md`. None certifies the current snapshot.
