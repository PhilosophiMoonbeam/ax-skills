# AxAgent Context Tool Selection

Choose a context mechanism here, then read only its implementation reference. Source API snapshot: `@ax-llm/ax` 25.6.19.

## Select by Need and Scope

| Need | Context object | Scope | API | Implementation reference |
| --- | --- | --- | --- | --- |
| Many tasks over one large repository, document set, or dataset | Context map | Recurring corpus; persists across runs | `contextMap` | [Context map](agent-memory-skills.md#context-map) |
| Tune how much of a fresh runtime result the next actor sees | Current runtime feedback | One execution; actor-visible preview | `maxRuntimeChars` | [RLM Context Policy Presets](agent-rlm.md#context-policy-presets) |
| Older observations crowd out live work | Trajectory replay | Older prompt history in this run | `contextPolicy: { preset, budget }` | [RLM Context Policy Presets](agent-rlm.md#context-policy-presets) |
| Use a full value again or resume with saved state | Runtime bindings / continuation state | Live session, or compatible saved state across calls | Initialized bindings; `getState()` / `setState(...)` | [RLM runtime and state](agent-rlm.md) |
| Evolve task strategy from examples or live feedback | Context playbook | A stage; offline evolution and online update | `agent.playbook(...)` | [Agent optimization](agent-optimize.md) and [playbooks](playbook.md) |
| Tune prompts, instructions, or demonstrations offline | Instruction text | A program; offline | `agent.optimize(...)` (GEPA) | [Agent optimization](agent-optimize.md) |
| Retrieve task-relevant facts or guides | Retrieval | On demand; memories are per run, loaded skills can persist | `recall(...)` / `discover({ skills })` | [Memory and runtime skills](agent-memory-skills.md#retrieval-defaults-and-stage-ownership) |
| Apply loaded facts or preferences in the final answer | Responder memory | Loaded memories in this run; off by default | `responderMemories: true` | [Responder memories](agent-memory-skills.md#responder-memories) |
| Suggest relevant modules, skills and memories | Executor hints | Local by default; opt out with `relevanceRanking: false` | `relevanceRanking` | [Advisory hints](agent-memory-skills.md#advisory-relevance-hints-relevanceranking) |
| Rerank hints without loading entries | Explicit decision service | Bounded task text and indexed previews; optional second pass over tools | `decisionOptions: { ai: selector, mode: 'rank' }` | [Rank mode](agent-memory-skills.md#rank-mode) |
| Load selected guides, memories and callable docs before acting | Explicit decision service | One eligible attempt per run; can disclose IDs and excerpts | `decisionOptions: { ai: selector }` | [Preload mode](agent-memory-skills.md#preload-mode) |

## Defaults

- Recurring corpus with many different questions: `contextMap`, a persistent orientation cache.
- One long multi-turn run under prompt pressure: `contextPolicy: { preset: 'checkpointed', budget: 'balanced' }`. Move to `lean` for very long runs with strong models; use `full` for short tasks or weak models.
- Evolving strategy: `agent.playbook(...)`, offline from examples or online from live feedback.
- Offline instruction/demo tuning: `agent.optimize(...)` (GEPA).
- On-demand facts: `recall(...)` for memories. On-demand guides: `discover({ skills })` with a [skill catalog](agent-memory-skills.md#static-catalog-no-callback) to advertise known guides. Leave [responder memories](agent-memory-skills.md#responder-memories) off unless the final answer needs the loaded entries.
- One oversized input, such as a pasted document or large JSON value: normally do nothing. `autoUpgrade` is on by default and keeps the full value runtime-only with a prompt preview. Use `contextFields` for a specific inline policy or a large required non-string field; see [RLM input policies](agent-rlm.md).

## Boundaries and Anti-Patterns

- Hints and preloads do not dispatch tools or grant authority. Disabling hints leaves preload available. To compare context strategies or stage routes, use [execution search](agent-optimize.md).
- Do not use `contextMap` to compact a single run's history. Use `maxRuntimeChars` for fresh feedback and `contextPolicy` for older replay; neither setting is a runtime state retention policy.
- Do not use `contextPolicy` to carry knowledge across runs. Use `contextMap` for corpus orientation, or saved continuation state to resume runtime work.
- Do not use `contextMap` to supply standing instructions to the distiller. Use [`contextOptions.description`](agent-rlm.md#stage-prompt-controls) for distiller-only prompt guidance.
- Do not hand-build a strategy playbook in the prompt; evolve it with `agent.playbook(...)`.
- Do not put the full corpus into every run's prompt; combine a context map with on-demand `recall(...)`.
- Runtime skills loaded with `discover({ skills })` are guides for the running agent, not this installable code-generation reference collection.

## Companion References

- [RLM Context Policy Presets](agent-rlm.md#context-policy-presets): fresh observation budget and older replay compaction.
- [Memory and runtime skills](agent-memory-skills.md): recall, memories, and dynamic guide loading.
- [Agent optimization](agent-optimize.md): GEPA via `agent.optimize(...)` and optimization hand-off for `agent.playbook(...)`; [playbooks](playbook.md) supplies the dedicated evolution/update contract.
- [Core agents](agent.md): agent construction and final/clarification protocols.

Selected executable examples: [corpus maps and trajectory policies](../examples/13-context.ts), [recall and runtime skills](../examples/14-memory-skills.ts), [offline agent tuning](../examples/24-agent-optimize.ts), and [playbook evolution/update](../examples/25-playbooks.ts). Choose only the relevant module.
