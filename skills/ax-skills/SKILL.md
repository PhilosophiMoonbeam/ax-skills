---
name: ax-skills
description: Design, implement, debug, and improve @ax-llm/ax TypeScript systems. Use for architecture, signatures, providers, generators, agents and RLM, context and memory, Flow DAGs, events and MCP, audio, native decisions, observability, regression tests, evaluation, optimization, and model training.
---

# Ax Skills

Use one entrypoint and 21 selectively loaded references: 20 specialist guides plus architecture. Follow the bundled guides and examples; external citations are optional. No Ax source checkout or separately installed skill is required. The CLI lists 284 cases across 41 executable modules (281 Bun, 3 Node offline); listing is not executed acceptance.

## Working policy

1. **Design, mechanism selection, or cross-language porting:** read [Architecture](references/architecture.md) first, even for a single subsystem such as retrieval, image localization or audio routing. Then load only the selected specialist sections and relevant example. **Narrow coding or debugging:** go directly to the owning row below. Do not preload every guide or the example corpus.
2. Prefer `ai()`, `ax()`, `agent()`, `flow()`, `optimize()`, `s()`, `f()` and `fn()` where supported; use specialized classes when required.
3. This collection combines official guidance, design synthesis, and TypeScript examples for `@ax-llm/ax` **25.6.16**. Check shipped declarations; archive prose and offline fixtures do not establish live provider acceptance or generated-language parity.
4. Keep credentials in application environment/secret storage, never examples or logs. Before verification inspect scripts and obtain task-required authorization. Prefer local type checks and focused tests; never silently run billed model calls, external services, live audio or state-changing operations. Report only checks actually exercised.

## Architectural orientation

- Start with a signature-bound `AxGen`; use `AxFlow` for application-defined dependencies/branches and `AxAgent` for model-directed tool use. RLM is the agent's code/runtime strategy; child delegation is an explicit specialist boundary, not `llmQuery()`.
- Separate roles from model topology. Distiller, executor and responder are roles; they need not use separate models. Choose shared or distinct models per role deliberately. Prefer focused decision models such as Jev through `@ax-llm/ax` for bounded semantic judgments; use generation for prose or tools. Code owns exact facts, policy, authority and effects; capability filtering and balancing do not establish semantic equivalence or quality.
- Keep corpus orientation (`contextMap`), within-run replay (`contextPolicy`), recalled facts, loaded runtime skills and evolving playbooks distinct. Answer-stage memory visibility is separate from recall and replay. Agent authoring options do not add an execution topology. Runtime sessions and continuations are not a durable application database.
- The application owns authenticated identity, tool authority, durable storage, retry/idempotency policy, delivery, accounting and acceptance criteria. MCP content is untrusted; event sources require explicit wake/resume routes.

Use Architecture to turn these alternatives into a justified design and implementation reading plan.

## Route by task

| Task or symbols | Read | Boundary / companion |
| --- | --- | --- |
| Holistic pre-development understanding, system design, topology, alternatives, trust/state/reliability boundaries, staged verification | [Architecture](references/architecture.md) | Design procedure and deliverable; then selected implementation guides. |
| Library orientation, imports, factories, basic examples, global defaults, `AxDockerSession`, generated-language bindings | [Library overview](references/llm.md) | [Docker session output](references/llm.md#docker-session-output) is TypeScript-only. For a port, read [generated-language bindings](references/llm.md#generated-language-bindings). |
| `ai()`, models, deployments, media, embeddings, caching, native sessions, routing and balancing | [AI providers](references/ai.md) | Deployment specifics: [Gemini 4](references/ai.md#gemini-4), [Baseten model APIs](references/ai.md#baseten-model-apis), [Vertex AI locations](references/ai.md#vertex-ai-locations). |
| `transcribe()`, `speak()`, `:audio`, `speech`, `.chat()` audio, `openRealtimeSession()`, Gemini Live 1/Duplex, OpenAI Realtime, Grok Voice, Meta Muse | [Audio I/O](references/audio.md) | Batch artifacts, one-turn audio, and persistent audio/video sessions are separate contracts. |
| String signatures, `s()`, `f()`, `f.box()`/`AxBox`, schemas, modifiers, constraints, value descriptions, typed input/output contracts | [Signatures](references/signature.md) | Schema construction; execution in Generators, native decisions/media in Typesafe. |
| `ax()`, `AxGen`, forward/streaming, tools, assertions/processors, logs and metrics | [Generators](references/gen.md) | [Tool argument validation and dispatch](references/gen.md#tool-argument-validation-and-dispatch); [tool result media](references/gen.md#returning-media-from-a-tool). |
| `agent()` / `AxAgent`, tool discovery, `resultPolicy`, children, stage handoff, completion, clarification and resume | [Core agents](references/agent.md) | [Staged answer verification](references/agent.md#answer-verification) and [stage prompt controls](references/agent-rlm.md#stage-prompt-controls). |
| Choose `contextMap`, `contextPolicy`, recall, runtime skills, or optional decision selection | [Agent context chooser](references/agent-context.md) | [Decision selector](references/agent-memory-skills.md#optional-context-selection): opt-in discovery context, not authority. |
| `contextMap`/`AxAgentContextMap`, [static `skillsCatalog`](references/agent-memory-skills.md#static-catalog-no-callback), catalog search, `recall()`, `inputs.memories`, `responderMemories`, preloading/carryover, relevance ranking, `discover({ skills })`, loaded/used IDs | [Memory and skills](references/agent-memory-skills.md) | [Responder memories](references/agent-memory-skills.md#responder-memories) control answer-stage visibility, not retrieval or trajectory compaction. Runtime skills are not installable coding skills. |
| RLM / `AxJSRuntime`, evidence, executor `batch`, replay, cutoff, `executorModelPolicy`, `llmQuery()` | [Agent RLM runtime](references/agent-rlm.md) | [Actor code](references/agent-rlm.md#rlm-actor-code-rules) and [cutoff versus replay truncation](references/agent-rlm.md#actor-output-cutoff-versus-runtime-replay-truncation). |
| `axGlobals.beforeExecution`, `AxExecutionDeniedError`, `usageContext`, `axGlobals.onUsage`, tenant accounting, runtime callbacks, logs and traces | [Agent observability](references/agent-observability.md) | [Global execution guard](references/agent-observability.md#global-execution-guard) for admission; usage is separate telemetry. The application owns authorization, durable aggregation, privacy and pricing. |
| Reproduce wrong answers or actions, fix an existing program, and prevent regressions | [Improve a program](references/improve.md) | Local reproduction first; use paired evaluation when model behavior drives the change. |
| `agent.optimize()`, datasets/targets, metrics, judges and artifacts | [Agent optimization](references/agent-optimize.md) | [Execution search](references/agent-optimize.md#execution-search) for stage-specific plans. |
| `flow()`, `AxFlow`, DAGs, signatures, branches and parallel work | [Flows](references/flow.md) | [Public contract](references/flow.md#public-contract), [guarded Mermaid](references/flow.md#mermaid-source-author-or-serialize-flows), [decision routing](references/flow.md#dynamic-ai-context-multi-model), [execution plans](references/flow.md#execution-search). |
| `AxEventRuntime`, non-whitespace string envelope identifiers, generated-runtime validation, inbox/routes, explicit wake/resume, owned continuations, stores, persisted results, sinks | [Event runtime](references/event-runtime.md) | Event lifecycle and reliability; TypeScript validation is not generated-language runtime acceptance or authenticated identity. Add MCP for protocol event sources. |
| `optimize()`, `AxGEPA`, BootstrapFewShot, Pareto/multi-objective tuning, reflective evolution, `baselineScore` / `baselineScores`, `validationExamples`, `maxMetricCalls`, bootstrap budgets | [GEPA optimization](references/gepa.md) | Offline instruction/demo optimization for generators, flows or agent trees; decision feedback/data flywheels in [Native decisions](references/typesafe.md#feedback-data-flywheel), not model-weight training. |
| `playbook()`, `AxPlaybook`, ACE, `agent.playbook()`, offline `evolve()` and online `update()` | [Playbooks](references/playbook.md) | Reusable task knowledge; [decision feedback lifecycle](references/typesafe.md#feedback-data-flywheel) covers verified labels, candidate evaluation and explicit promotion, not automatic improvement. |
| `bestOfN()`, `refine()`, rewards, thresholds, native samples, serial attempts, advice/diagnostics | [Refine and best-of-N](references/refine.md) | Complete-output selection within a call, not streaming or persistent learning. |
| Model-weight training, RL/GRPO/SFT, turn records, stages and `ax-step/1` | [Training](references/train.md) | [Seeded environments](references/train.md#seeded-environments) for isolated tasks, verified outcomes and trainer admission. |
| `AxMCPClient`, native `mcp`, transports, catalogs, tools/prompts/resources, tasks/subscriptions, sampling/elicitation/roots, OAuth, Apps, recording/replay | [Native MCP](references/mcp.md) | Protocol ownership and trust; add Event runtime for persisted wake/resume. |
| Focused judgments with Jev, OpenAI or Gemini: signatures, probabilities, evidence, media and Box | [Native decisions](references/typesafe.md) | [Native batch decision helpers](references/typesafe.md#batch-decision-helpers); the host owns facts, policy and effects. |

## Working examples

[Examples index](examples/INDEX.md) maps focused cases to their guides, setup, modes and cleanup. For design, choose an architecture pattern before its composition; for implementation, choose one guide and one case. Read that case's `run(ctx)`, imports and referenced helpers, not the corpus. Offline fixtures exercise SDK behavior, not model quality; live execution requires explicit selection.
