# Ax Skills Collection

One progressive-disclosure skill for designing and implementing TypeScript applications with `@ax-llm/ax` **25.6.19**, grounded in official guidance and authored synthesis. Use terse Standard Technical English: remove repetition, not distinct contracts, constraints, examples or warnings.

## Design first, then implement

Before choosing APIs, define the task, input/output contracts, quality criteria, authority boundaries and operational constraints. Choose structured generation, agent-directed tool use, explicit workflows or event-driven resumption. Assign ownership of state, side effects, persistence, retries, cancellation and evaluation. Distinguish context management, retrieval, playbooks, prompt optimization and model-weight training.

The collection has four disclosure layers:

| Layer | Purpose | Loading |
| --- | --- | --- |
| [Master](skills/ax-skills/SKILL.md) | Capability orientation, safety/authorization policy, design-first routing and implementation routes | Always retained when this skill is active |
| [Architecture guide](skills/ax-skills/references/architecture.md) | Cross-subsystem design decisions, trade-offs and handoff to implementation | On demand for architecture, planning or consequential design changes |
| 20 specialist references | Source-derived workflows, API contracts, constraints and examples | Only the guides needed for the task |
| [41 executable modules](skills/ax-skills/examples/INDEX.md) | Core contracts, architectural compositions, decision patterns and training fixtures | Only the selected module/case after its owning guide |

The architecture guide is authored, source-grounded synthesis, not an official API quotation or a runtime guarantee. Implementation references distinguish published guidance, shipped TypeScript behavior and generated-source scope. Load the owning guides, not the entire corpus.

For semantic decisions, start with [architecture](skills/ax-skills/references/architecture.md) to separate deterministic facts, bounded atomic judgments and host-owned policy/effects. Use [typed decisions](skills/ax-skills/references/typesafe.md) for candidate selection, question/state design, scoring, verification and provider-specific contracts; then select [39-decision-patterns.ts](skills/ax-skills/examples/39-decision-patterns.ts). Use the [feedback lifecycle](skills/ax-skills/references/typesafe.md#feedback-data-flywheel) for provenance, held-out evaluation and promotion. Generation, Flow and optimization remain complementary mechanisms, not substitutes for authority or evaluation.

The host discovers metadata first, loads the master when the skill activates, then follows local routes. Keep the instructions, contracts and working examples for the pinned SDK in the installed collection. Do not route users to upstream skills or require the source snapshot, an Ax checkout or additional skills. Optional API citations may provide context; they do not replace local guidance. README and audit assets are maintainer material, not entrypoints.

## Installation and one active Ax master

```sh
bunx --no-env-file --bun skills@latest add PhilosophiMoonbeam/ax-skills --skill ax-skills
```

When prompted, select **`ax-skills`** and the target agent host. This collection is intended to be the workspace's one active Ax master. Do not activate a duplicate official `ax-llm` entrypoint or separately registered specialists alongside it; inspect existing installations and deliberately choose which entrypoint remains active.

[Official installation guidance](https://axllm.dev/typescript/skills/) documents upstream setup, not installation of this collection. The shipped 25.6.19 npm postinstall script requires `@ax-llm/ax` in the resolved project root's `dependencies`, `devDependencies` or `optionalDependencies`. It installs the official `ax-llm` master and local guides under that root's `.claude/skills`; it may refresh already installed official specialists but does not add new ones. Transitive-only installs, global installs and CI skip setup; runtime imports do not install skills. Root resolution prefers `INIT_CWD`, then the parent of the topmost `node_modules` in the installed package path. To prevent duplicate setup:

- Set `AX_SKIP_SKILL_INSTALL=1` during package installation to skip that run.
- Run `bunx --no-env-file --bun @ax-llm/ax skills-auto-install off` from the project root to save `ax.skills.autoInstall: false` in `package.json`; merge that setting before the first installation if needed. `skills-auto-install on` restores future automatic setup. CI and the environment opt-out take precedence.
- These preferences do not remove existing skills. Inspect the host’s active skills before removing or replacing a duplicate entrypoint.

## Run the installed examples

The [example index](skills/ax-skills/examples/INDEX.md) maps every module, links its guide and explains fixture/live modes, prerequisites, effects and cleanup. The master routes to that single index rather than eagerly linking every module. Choose architecture → narrow guide → selected example for design work; narrow implementation tasks need only their owning guide/example. CLI metadata discovery imports modules without running cases; do not preload their source into the agent context.

The examples package travels with the skill collection and needs no original fixtures, full Ax checkout or repository tooling. Use **Bun 1.5.0**. The frozen install supplies **TypeScript 7.1.2** and **Biome 2.6.10**. From this repository root:

```sh
bun install --no-env-file --cwd skills/ax-skills/examples --frozen-lockfile --ignore-scripts
bun run --no-env-file --cwd skills/ax-skills/examples check
bun run --no-env-file --cwd skills/ax-skills/examples list
bun run --no-env-file --cwd skills/ax-skills/examples offline 01-signatures
bun run --no-env-file --cwd skills/ax-skills/examples offline
```

For an installed skill, run from the directory containing `SKILL.md` with `--cwd examples`. The frozen install writes `node_modules` without lifecycle scripts, including Ax skill setup. The commands disable automatic `.env` loading. The [example index](skills/ax-skills/examples/INDEX.md#quality-commands) explains `check`, `typecheck`, `lint`, `format` and `fix`. `build:browser` uses Bun's bundler. The lockfile pins Ax, Ax Tools and the Ax Vercel provider at **25.6.19**.

The declared inventory is **285 cases across 41 modules**. `list` reports exact IDs, modes and per-mode runtimes (`bun` or `node`). Select an exact case ID or module basename, not a prefix or glob. Execution selects the requested mode and runtime; an exact ID in the other runtime reports the correct script.

The default `offline` lane selects **282 Bun cases**. Complete offline acceptance also requires the three `offline:node` cases, using **Node 24.15.0** on `PATH`:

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

Declared modes are not execution results. Report actual typecheck, fixture, runtime and live-provider results separately; proposed commands and successful fixture responses do not certify live model quality.

## Official bundle and local mapping

The **46 official originals** in `upstream/` comprise 21 archive members, 19 specialist wrappers and six nested copies. The separate historical `upstream/typesafe-ai/SKILL.md` supplement is not part of that count. These are maintainer inputs, not installed guidance.

The [progressive archive](https://axllm.dev/typescript/.well-known/agent-skills/ax-llm/skill.tar.gz) selected by the [official index](https://axllm.dev/typescript/.well-known/agent-skills/index.json) supplies **21 exact published members: 453,837 bytes and 8,744 lines**, under `upstream/ax-llm`. The archive SHA-256 is `41d79c352c9fae9191e2c012b31f8e32736de2eca532cbcc1a62cdfb9fa624d9`. The four TypeSafe and two improvement-guide nested copies are byte-identical to their corresponding archive members.

[Exact npm metadata](https://registry.npmjs.org/@ax-llm%2fax/25.6.19) identifies `gitHead` as `b84348d86765ca2e2b1caa25d5a4e11e3e4ded7d`, the [25.6.19 tag revision](https://github.com/ax-llm/ax/tree/b84348d86765ca2e2b1caa25d5a4e11e3e4ded7d). Core npm tarball SHA-256: `11931b43d568af06660092bc8fcb66fe4090c6d5f559f94d46a0022c1c7b1746`. The archive can change independently of npm and describe newer behavior. Its hash pins the guidance; use the tag and installed declarations for shipped contracts.

Source paths in the table are relative to `upstream/`; destinations are relative to `skills/ax-skills/`. One master directly routes all 21 local references: 20 specialist guides plus architecture. Only `skills/ax-skills/` is distributed; upstream files are evidence, not active entrypoints.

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
| `ax-llm/references/ax-improve.md` | `ax-improve/SKILL.md` | [references/improve.md](skills/ax-skills/references/improve.md) |
| `ax-llm/references/ax-agent-optimize.md` | `ax-agent-optimize/SKILL.md` | [references/agent-optimize.md](skills/ax-skills/references/agent-optimize.md) |
| `ax-llm/references/ax-flow.md` | `ax-flow/SKILL.md` | [references/flow.md](skills/ax-skills/references/flow.md) |
| `ax-llm/references/ax-event-runtime.md` | `ax-event-runtime/SKILL.md` | [references/event-runtime.md](skills/ax-skills/references/event-runtime.md) |
| `ax-llm/references/ax-gepa.md` | `ax-gepa/SKILL.md` | [references/gepa.md](skills/ax-skills/references/gepa.md) |
| `ax-llm/references/ax-playbook.md` | `ax-playbook/SKILL.md` | [references/playbook.md](skills/ax-skills/references/playbook.md) |
| `ax-llm/references/ax-refine.md` | `ax-refine/SKILL.md` | [references/refine.md](skills/ax-skills/references/refine.md) |
| `ax-llm/references/ax-mcp.md` | `ax-mcp/SKILL.md` | [references/mcp.md](skills/ax-skills/references/mcp.md) |
| `ax-llm/references/ax-train.md` | `ax-train/SKILL.md` | [references/train.md](skills/ax-skills/references/train.md) |
| `ax-llm/references/ax-typesafe.md` | `ax-typesafe/SKILL.md` | [references/typesafe.md](skills/ax-skills/references/typesafe.md) |
| `ax-ai/references/ax-typesafe.md`, `ax-flow/references/ax-typesafe.md`, `ax-gen/references/ax-typesafe.md`, `ax-signature/references/ax-typesafe.md` | Nested copies, not entrypoints | [references/typesafe.md](skills/ax-skills/references/typesafe.md) |
| `ax-improve/references/ax-agent-observability.md`, `ax-improve/references/ax-train.md` | Nested copies, not entrypoints | [Observability](skills/ax-skills/references/agent-observability.md), [Training](skills/ax-skills/references/train.md) |
| Authored cross-subsystem synthesis; no one-to-one source | — | [references/architecture.md](skills/ax-skills/references/architecture.md) |

[Source manifest](skills/ax-skills/assets/source-manifest.json) **schema 2** pins only the progressive bundle: source root, package/version, npm revision, canonical index/archive URLs, archive hash and each member's destinations, SHA-256, bytes and lines. `authored_references` separates architecture synthesis from source mappings. The examples `bun.lock` pins runtime and tooling dependencies.

## Routine synchronization and integration

Track work in Beads: run `bd prime` and `bd ready`, then create or claim the relevant issue. Read `SKILLS_SPEC.md` and affected source and reference sections before editing. Maintainer tools use Bun 1.5.0. From the repository root:

Maintainer source checks require the tracked `upstream/ax-llm` progressive fixtures. If missing, restore the exact archive pinned by the source manifest before synchronization or structural validation; the helper does not bootstrap a missing root. Preserve the other supplied specialist/nested inputs separately. Installed-skill users need none of these repository inputs.

```sh
bun install --no-env-file --cwd scripts --frozen-lockfile --ignore-scripts
bun run --no-env-file --cwd scripts sources:check
bun run --no-env-file --cwd scripts sources:check --diff
bun run --no-env-file --cwd scripts sources:update
```

Use `--diff` only in check mode to preview changes from local (`-`) to published (`+`) sources. Each preview includes two lines of context, escapes terminal and CI command markers, and stops at 4 KiB of output. Members over 128 KiB on either side or changes over 128 line edits get a summary instead. Exact bytes and publication pins still determine drift, even when a preview is truncated or omitted.

Check mode is read-only. Update mode validates the official publication and writes only `upstream/ax-llm` and the schema-2 manifest. It refuses unexpected local files, symlinks and unreviewed changes to pinned bytes. An added or removed archive member requires an explicit inventory and route review. The helper leaves the specialist wrappers, nested copies, historical supplement, curated guides, examples lockfile and audit receipts unchanged.

Both scripts accept `--repo PATH` and `--collection PATH` and resolve relative collection paths from the repository root. Run `bun --no-env-file scripts/sync-ax-sources.ts` without arguments for a read-only check. It accepts `--index-url URL` and `--npm-url URL` for trusted publications or fixtures; `{version}` expands to the published master version in the npm URL. Check returns 0 for exact agreement and 1 for drift or errors. `--update` returns 0 after a validated import or no-op and cannot be combined with `--check`.

A successful download or source update is not acceptance. After each update:

1. Document current behavior in the owning guide. Retain actionable API shapes, constraints, defaults, edge cases and warnings. Remove superseded usage and release narratives; do not add migration notes to the skill.
2. Review the master and architecture guide for changed capabilities, decision boundaries and cross-guide routes. A source or code update does not silently certify existing architectural insights.
3. Bind evidence to the revised inputs and report what was actually checked. Preserve superseded documentation and receipts in Git, not in the current guides.
4. Have the integration owner perform the acceptance procedure below after all edits land. Record observed commands/results and close the issue only after acceptance. Commit, push and remote synchronization require authorization.

Keep one `SKILL.md`, with frontmatter name `ax-skills`, description within 1024 characters, body below 500 lines and the recommended 5000 tokens. References have no frontmatter or additional skill entrypoints. Keep all reference routes local, direct and usable without the provenance snapshot.

### Contributor quality tooling

`scripts/` and `skills/ax-skills/examples/` are independent package roots, each with its own lockfile and tooling policy. Install both with the locked, script-disabled commands above. Each package provides the same quality commands:

| Command | Behavior |
| --- | --- |
| `check` | Read-only, project-wide gate: strict Biome CI, then native TypeScript 7.1.2 with `--noEmit`. |
| `typecheck` | Read-only project check with [Bun’s built-in TypeScript 7.1 checker](https://bun.com/docs/runtime/check). `--no-script` bypasses the package’s `check` script. |
| `lint` | Read-only linting; warnings fail the command. |
| `format` | Writes layout changes only. |
| `fix` | Writes safe lint fixes, enabled assists (including import organization), and layout changes; no unsafe fixes. |

Only `lint`, `format` and `fix` accept optional package-relative paths. For example, from the checkout root:

```sh
bun run --no-env-file --cwd scripts lint sync-ax-sources.ts
bun run --no-env-file --cwd skills/ax-skills/examples format 01-signatures.ts
bun run --no-env-file --cwd skills/ax-skills/examples fix 01-signatures.ts
```

For optional editor integration, start **OMP** (tested with 19.9.2) from the trusted checkout root after installing both packages. The project uses a POSIX launcher; have Bun and Node on `PATH` (Node runs the native TypeScript npm launcher). OMP discovers native TypeScript and package-local Biome on demand. Run `lsp reload --file '*'` after reinstalling. Project settings enable diagnostics on edits and writes without autoformatting.

Use OMP’s `js-debug-adapter` with [vscode-js-debug](https://github.com/microsoft/vscode-js-debug/releases) for Node, not Bun. To debug a Bun fixture, start the [WebKit inspector](https://bun.com/docs/runtime/debugger) from the checkout root and connect to the printed loopback endpoint:

```sh
bun --no-env-file --no-install --inspect-brk=127.0.0.1:6499 skills/ax-skills/examples/run.ts 01-signatures
```

Use both explicit Bun checks as the quality gate, not a root LSP `*` query:

```sh
bun run --no-env-file --cwd scripts check
bun run --no-env-file --cwd skills/ax-skills/examples check
```

## Acceptance and evidence

Structural validation and semantic review answer different questions. After the frozen maintenance install, run:

```sh
bun run --no-env-file --cwd scripts check
bun run --no-env-file --cwd scripts test:maintenance
bun run --no-env-file --cwd scripts sources:check
bun run --no-env-file --cwd scripts validate
```

These maintenance gates do not require Python. The structural validator checks the one master, its metadata and routes, and the preserved source manifest. To check installer discovery separately, run `bunx --no-env-file --bun skills@latest add ./skills/ax-skills --list` and confirm it lists only `ax-skills`. Python remains relevant to optional upstream model training or building native SQLite without a prebuilt binary, not to these maintenance gates.

With the examples directory as the working directory, run `check`, `list`, `offline`, `setup:sqlite:prebuilt`, `offline:node`, and `build:browser`. The declared offline inventory is 285 cases (282 Bun, three Node); offline mode does not use live providers. Inspect host discovery and the actual master and selected guide routes, not just labels.

Bind current receipts to the official source snapshot, the curated inputs and the checks actually run. Source identity, structural validation, semantic review and fixture execution establish different claims.

Separately exercise pre-development design and implementation scenarios: select generation versus agents versus flows versus event resumption; assign context/state and side-effect ownership; choose retrieval versus compaction versus optimization; then implement cross-cutting tasks such as agent + MCP, provider + structured outputs, audio + generation, and event-driven agent/flow resumption using only the master and selected guides. Review architecture synthesis for source grounding, explicit assumptions and unsupported guarantees. Verify narrow tasks do not require unrelated guides and overlapping tasks can load several.

The [coverage audit](skills/ax-skills/assets/coverage-audit.json) and [examples audit](skills/ax-skills/assets/examples-audit.json) remain historical receipts bound to their original inputs. Beads epic `ax-skills-kf7` records integration evidence for the current publication. Neither the historical receipts nor the declared inventory establish current full-suite, live-provider, generated-language or application acceptance.