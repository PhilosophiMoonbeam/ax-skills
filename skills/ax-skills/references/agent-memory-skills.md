# AxAgent Context Maps, Memory Retrieval, and Dynamic Skills

Source API snapshot: `@ax-llm/ax` 25.6.19. Use for `contextMap` / `AxAgentContextMap`, memory catalogs/search/recall, `inputs.memories`, memory carryover and preloading, [responder memories](#responder-memories), skill catalogs/search/discovery, loaded/used IDs, and [optional context selection](#optional-context-selection). For ordinary setup see [agent setup](agent.md); for observation budgets and replay policy see [RLM Context Policy Presets](agent-rlm.md#context-policy-presets); for callbacks/telemetry see [observability](agent-observability.md).

`contextMap` persists prompt-resident corpus orientation across successful runs; `contextPolicy` compresses within-run actor replay without deleting runtime state; memories are retrieved task context whose loaded collection resets each run. Loaded skills are actor prompt guides retained on the agent across runs. None is a substitute for the others.

## Retrieval Defaults and Stage Ownership

- Use `skillsCatalog` / `memoriesCatalog` for small arrays with bodies. Use `onSkillsSearch` / `onMemoriesSearch` for external retrieval, including semantic search over large stores. The host callback takes precedence over local search. Pair a metadata-only `skillsCatalog` with `onSkillsSearch` to list skills whose bodies the host serves.
- The distiller and executor can `recall(...)` with a memory backend and `discover({ skills })` with a skill callback or a catalog with entries left after normalization. The responder runs neither lookup and has no skill catalog or loaded skill field. It sees loaded memories only by [opt-in](#responder-memories). Discovery loads guidance; it does not grant the distiller tool-execution authority.
- With `AxJSRuntime` or a generated runtime that [opts into observation boundaries](agent-rlm.md#generated-runtime-scope), each successful lookup pauses execution, even if the search finds no match. Await one batched lookup per turn; use separate turns for `recall(...)` and `discover({ skills })`, not a loop or `Promise.all(...)`. Neither returns a value to assign. Read the next actor prompt before issuing dependent actions. For same-stage JavaScript memory reads, see the worker visibility note below.
- Child agents inherit neither search callback; configure each agent explicitly. Use `recall(...)`, not shared fields, to deliver search results.
- See [loaded and used tracking](#loaded-and-used-tracking) to distinguish retrieval from declared reliance.

## Context Map

Use `contextMap` when repeated runs ask different questions over the same long context, document set, or repository. The map is prompt-resident orientation knowledge: structure, concepts, constants, parsing schema, reusable aggregate results, and concrete error patterns. It is not a task-specific answer cache.

Runnable example: [`rlm-context-map-live.ts`](https://github.com/ax-llm/ax/blob/25.6.6/src/examples/rlm-context-map-live.ts) demonstrates a provider-backed context-map update, `onUpdate` snapshot persistence, finite evolve, and frozen map reuse.

When `contextMap` is configured:

- Ax injects the current map into the distiller prompt.
- Ax attempts one map update after each successful completed `forward(...)`, unless the map is frozen.
- By default the map evolves forever. For a finite warmup, create the map with `{ infiniteEvolve: false, evolveSteps: N }`; after `N` successful updates it is still injected but no longer updated.
- Failed runs, aborts, and clarification requests do not update the map.
- Map upkeep passes the run's `usageContext` and `executionPath` to its two model programs. Denied or failed upkeep does not invalidate the completed answer. See the [global execution guard](agent-observability.md#global-execution-guard).
- Use `onUpdate` to persist `result.map.snapshot()` outside the agent.

```typescript
import { agent, AxAgentContextMap } from '@ax-llm/ax';

const map = new AxAgentContextMap(savedSnapshot, {
  maxChars: 4000,
  infiniteEvolve: false,
  evolveSteps: 10,
});

const myAgent = agent('context:string, query:string -> answer:string', {
  contextFields: ['context'],
  contextMap: {
    map,
    onUpdate: ({ map }) => saveSnapshot(map.snapshot()),
  },
});
```

Types:

```typescript
type AxAgentContextMapConfig = {
  map?: AxAgentContextMap | AxAgentContextMapSnapshot | string;
  onUpdate?: (result: AxAgentContextMapUpdateResult) => void | Promise<void>;
};

type AxAgentContextMapOptions = {
  maxChars?: number;
  infiniteEvolve?: boolean;
  evolveSteps?: number;
};
```

## Memory Search

Use `onMemoriesSearch` when the agent needs to pull task-relevant context such as user preferences, prior decisions, project facts, or past conversations from an external store (vector DB, BM25, KV). The actor decides what to load, when, and how much.

With an `onMemoriesSearch` function or a `memoriesCatalog` containing at least one loadable row, the distiller and executor stages gain:

1. An `inputs.memories` field. In JS this is an array of `{ id, content }` entries initialized when the stage starts. The host's loaded-memory snapshot renders in subsequent prompts as markdown blocks with `ID: \`...\`` lines, matching the Loaded Skills ID style. Each `content` is opaque markdown; frontmatter is not parsed.
2. A `recall(searches: string[]): void` global the actor `await`s to load more entries. Recalled entries update the host snapshot and the next actor prompt, not necessarily an existing JavaScript worker's `inputs.memories`.

### JavaScript worker visibility

`noteLoadedMemories` updates host-owned inputs, while `runActorTurn` calls `syncRuntimeInputsToSession` only when an `inputUpdateCallback` is configured. Without that synchronization, a same-stage worker can still hold its pre-recall memory array even though `onLoadedMemories` fired and the next model prompt includes the loaded content. Loaded-memory analytics and prompt visibility are therefore not proof that actor JavaScript can read the new entries.

Distiller-to-executor handoff merges the host snapshot into the executor's worker inputs. Recall in the distiller, hand off without reading its stale worker array, then consume `inputs.memories` in the executor. Alternatively, preload application-owned memories at forward time. Do not use a dummy update callback as a recall contract.

The finite [`catalog-recall-discover` control](../examples/14-memory-skills.ts) separately asserts host-loaded/prompt visibility, the distiller worker's pre-handoff snapshot, and the executor worker's post-handoff memory read before creating a real proposal. It does not simulate memory retrieval or substitute hardcoded memory content for that read.

### Enabling

```typescript
import { agent } from '@ax-llm/ax';
import type { AxAgentMemoriesSearchFn } from '@ax-llm/ax';

const onMemoriesSearch: AxAgentMemoriesSearchFn = async (
  searches,
  alreadyLoaded
) => {
  // `searches` is the full array passed to recall(...). Batch your
  // store lookup in one round-trip.
  // `alreadyLoaded` is the host's current loaded-memory snapshot, which may
  // be newer than a same-stage JS worker's inputs.memories. Filter it
  const skip = new Set(alreadyLoaded.map((m) => m.id));
  const fresh = await myVectorDB.searchBatch(searches, { topK: 3 });
  return fresh.filter((m) => !skip.has(m.id));
};

const myAgent = agent('task:string -> answer:string', {
  contextFields: [],
  onMemoriesSearch,
});
```

Each memory result must be:

```typescript
type AxAgentMemoryResult = {
  id: string;
  content: string;
};
```

### Static memory catalog (no callback)

If the memory set fits in a plain array, skip the callback entirely: pass `memoriesCatalog` and Ax backs `recall(...)` with deterministic local search (idf-weighted token overlap over `id` + the first 600 content characters; at most three matches per query; not regex or embeddings). Entries already in the host's loaded-memory snapshot are excluded before ranking.

```typescript
const myAgent = agent('task:string -> answer:string', {
  contextFields: [],
  memoriesCatalog: [
    { id: 'deploy-window', content: 'Prod deploys only on Tuesday afternoons.' },
    { id: 'user-prefs', content: 'User prefers concise answers.' },
  ],
});
```

Rules:

- If both `memoriesCatalog` and `onMemoriesSearch` are set, the host callback handles all `recall(...)` searches; the catalog still powers the advisory `relevanceRanking` hint.
- By default, catalog bodies load on recall. For automatic preloading, see [optional context selection](#optional-context-selection).
- Unlike skill catalogs, memory catalogs cannot list metadata-only rows. Rows from untyped input without a nonblank string `id` or a string `content` are dropped before local search and relevance ranking. An all-invalid catalog does not provide a `recall(...)` backend.

### Preloading memories at forward time

With a memory backend configured, pass `memories` in the `forward(...)` input values to seed that run without a lookup. The entries are present in `inputs.memories` from the first turn and merge with later recall results. Passing `memories` alone does not enable memory retrieval or responder exposure.

```typescript
await myAgent.forward(ai, {
  task: 'Plan the deploy',
  memories: [{ id: 'deploy-window', content: 'Prod deploys only on Tuesday afternoons.' }],
});
```

### Actor usage

```javascript
// Distiller turn: kick off one batched lookup.
await recall(['user preferences', 'project constraints']);
```

```javascript
// Next distiller turn: read the prompt and hand off; the worker array may be stale.
await final('Apply the recalled preferences and constraints in the executor', {});
```

```javascript
// Executor, after phase handoff: the loaded snapshot is now worker-resident.
const prefs = inputs.memories.find((m) => m.id === 'user-prefs-v2');
```

Rules:

- Read recalled entries in the next actor prompt. For a JavaScript read of the new entries, use the executor after handoff rather than assuming the same-stage worker refreshed.
- `recall()` invokes `onMemoriesSearch` with `(searches, alreadyLoaded)` and returns `void`.
- Results update the host's loaded-memory snapshot and render in the next actor prompt as:

```markdown
### Memory

ID: `mem:user-prefs-v2`

...
```

- Ax trims IDs, ignores blank IDs and non-string content, and preserves the content of valid entries as supplied. It dedupes by the trimmed ID (last write wins) and sorts by ID for prefix-cache stability.
- Memories loaded by the distiller thread automatically to the executor. No second `recall()` is needed for those entries.
- `recall()` may be called multiple times across turns; results accumulate for that run.
- `inputs.memories` lifetime is one `.forward()` call. It resets between calls.

## Responder Memories

`responderMemories?: boolean` defaults to off. Set it to `true` when the final answer needs loaded facts or preferences, such as currency or units. With memory configured, the responder gets an optional `memories` input with the run's forward-time and recalled entries in the same Markdown format as the actor prompts. `responderOptions.excludeFields: ['memories']` removes that input. With neither a memory callback nor a catalog, the flag has no effect, even if the caller passes forward-time memories.

This controls the dedicated field, not details the actor explicitly hands to the responder as evidence.

```typescript
const assistant = agent('question:string -> answer:string', {
  onMemoriesSearch: searchMemories,
  responderMemories: true,
});
```

## Carrying Memories Across `.forward()` Calls

To preserve continuity across calls, persist memories in your store and recall them again on the next call. If you want to replay anything loaded on a prior run, observe loads with `onLoadedMemories`.

```typescript
const carried = new Map<string, string>();

const myAgent = agent('task:string -> answer:string', {
  contextFields: [],
  onMemoriesSearch: async (searches) => {
    const fresh = await myVectorDB.searchBatch(searches, { topK: 3 });
    const carriedAsResults = [...carried.entries()].map(([id, content]) => ({
      id,
      content,
    }));
    return [...carriedAsResults, ...fresh];
  },
  onLoadedMemories: (results) => {
    for (const r of results) carried.set(r.id, r.content);
  },
});
```

## Skills Search

Use `onSkillsSearch` to load skill guides such as operational procedures or domain conventions on demand instead of rendering every guide up front.

Stage boundary: Ax shares `onSkillsSearch` and `skillsCatalog` with both actors. A catalog with entries left after normalization supplies built-in search when no host callback is set. Either backend enables skill discovery for the distiller without granting tool-execution authority. See [discovery implementation](agent.md#discovery-mode).

With a skill search backend, the distiller and executor stages gain:

1. A "Loaded Skills" prompt field for matched skill bodies, sorted by stable `ID:` values.
2. A `discover({ skills })` path the actor `await`s to load more skills. Loaded entries appear in the next turn's prompt. `discover(...)` returns nothing.

Skills the distiller loads carry over to the executor automatically. The responder does not see skills.

### Enabling

```typescript
import { agent } from '@ax-llm/ax';
import type { AxAgentSkillsSearchFn } from '@ax-llm/ax';

// Return full skill bodies, not catalog metadata.
// If id is omitted, Ax uses the trimmed name.
const onSkillsSearch: AxAgentSkillsSearchFn = async (searches) => {
  return mySkillStore.resolveBatch(searches, {
    // Recommended backend order: exact id, exact name, then broader search.
    // This lets the actor pass one simple string and keeps lookup policy host-side.
    strategy: ['id', 'name', 'search'],
    topK: 2,
  });
};

const myAgent = agent('task:string -> answer:string', {
  contextFields: [],
  onSkillsSearch,
});
```

Each skill result is:

```typescript
type AxAgentSkillResult = {
  id?: string;
  name: string;
  content: string;
};
```

### Static catalog (no callback)

If the skill set fits in an array with bodies, pass `skillsCatalog` without a callback. Ax backs `discover({ skills })` with deterministic lexical search: idf-weighted token overlap over `id` + `name`×2 + `description`×2 + the first 600 content characters, not regex or embeddings.

```typescript
import type { AxAgentCatalogSkill } from '@ax-llm/ax';

const catalog: AxAgentCatalogSkill[] = [
  {
    id: 'release-checklist',
    name: 'Release checklist',
    description: 'Steps for shipping a package release safely', // high-signal for matching
    content: '1. Bump version\n2. Run tests\n3. Tag and publish',
  },
];

const myAgent = agent('task:string -> answer:string', {
  contextFields: [],
  skillsCatalog: catalog,
});
```

```typescript
type AxAgentCatalogSkill = {
  id: string;
  name: string;
  description?: string;
  content?: string;
};
```

Rules:

- Both actor prompts contain a static, cache-stable `### Available Skills` index sorted by ID. It lists `id`, `name`, and optional `description` whether or not `content` is present; it does not load guides. The dynamic, advisory `relevanceRanking` hint is separate and can also surface metadata-only entries.
- Built-in search never returns an entry without `content`. Omit `content` when the catalog advertises guides whose bodies `onSkillsSearch` supplies. When a callback is present, it handles all skill searches, including entries with a local body. Use `skills` rather than `skillsCatalog` to preload guides.
- Ax drops constructor catalog rows with an empty or whitespace-only `name`. An empty or whitespace-only `id` falls back to the supplied `name`. Ax trims only to detect blanks; it preserves nonblank strings as supplied. Both fields must be strings. The normalized catalog feeds both actors' index, advisory ranking, and built-in search. Callback and loaded-result normalization are separate.

The offline [`catalog-normalization` case](../examples/14-memory-skills.ts) checks the actor listings and discovery of inline bodies.

### Actor usage

```javascript
// Pass all skill queries in one call.
await discover({ skills: ['release-checklist', 'incident-response'] });
// Read the "Loaded Skills" section of the next actor prompt before acting.
```

Rules:

- `discover({ skills })` invokes `onSkillsSearch` with the raw search strings and returns `void`.
- Resolve each raw string backend-side: prefer an exact `id` match, then an exact `name` match, then fuzzy/full-text search. The actor should not have to choose `id:` vs `name:` syntax.
- Matched skills land under "Loaded Skills" for the next turn.
- Ax normalizes loaded results separately from the catalog index: it trims `id` and `name`, requires a nonblank name and string `content`, and preserves the body as supplied. An omitted or blank result `id` falls back to the trimmed name.
- Loaded entries are deduped by ID (last write wins) and sorted by ID for prefix-cache stability.
- Skills persist on the agent's `currentSkillsPromptState` across `.forward()` calls, unlike memories.
- Use `agent.getState()` / `setState(...)` to serialize/restore loaded skills.
- `discover({ skills })` may be called multiple times across turns.

### Actor action-log feedback

When a `discover({ skills })` lookup finds guides, the next actor prompt's action log confirms which ones: `Discovery loaded skill guides: release-checklist. Their text is under Loaded Skills.` It lists the guide IDs from that lookup even if the same guides are already loaded. Read the guide bodies under **Loaded Skills**; `discover(...)` returns `void`. This is feedback for the actor, not an application API or a guarantee that the model will stop repeating a lookup. Use `onLoadedSkills` for host-side load observation.

The TypeScript runtime records the IDs even on repeat loads. In generated bindings, the [AxIR discovery implementation](https://github.com/ax-llm/ax/blob/25.6.6/ir/axcore/agent.axir) sets the line as action-log feedback and output. The [generated conformance fixture](https://github.com/ax-llm/ax/blob/25.6.6/ir/conformance/axagent/discover-skills-mutates-next-prompt-state.json) expects both fields, the loaded guide body, and a null discovery result. The local [`catalog-metadata-only` case](../examples/14-memory-skills.ts) checks the first and repeated lookups in TypeScript only.

## Preloading Skills

If the caller already knows which skills are relevant, pass them up front instead of round-tripping through `discover({ skills })`.

- Init-time: `skills` on `AxAgentOptions` seeds the executor prompt at agent creation. They survive `setState(...)` resets.
- Forward-time: `skills` on `forward(ai, values, { skills })` merge at call start for the executor. An enabled static direct-respond distiller also receives them: for example, default `directResponse: 'auto'` with no executor authority. Ordinary executor-bearing distillers and responders do not ingest these presets. This changes prompt availability, not tool authority or model reliance.

Both accept the same shape `onSkillsSearch` returns: `readonly AxAgentSkillResult[]`. Forward-time skills override init-time skills by `id`. Presets do not fire `onLoadedSkills`; actor discovery and [automatic preloading](#optional-context-selection) do.

```typescript
const releaseAgent = agent('task:string -> answer:string', {
  contextFields: [],
  skills: [
    {
      id: 'release-checklist',
      name: 'release-checklist',
      content: '...',
    },
  ],
});

await releaseAgent.forward(
  ai,
  { task: 'Prepare release notes' },
  {
    skills: [
      {
        id: 'incident-response',
        name: 'incident-response',
        content: '...',
      },
    ],
  }
);
```

You can use `skills` without setting `onSkillsSearch` at all. That is useful for static guides where the actor never needs to fetch more. Without `onSkillsSearch` or a `skillsCatalog` the executor prompt shows the loaded guides but doesn't advertise `discover({ skills })`, because the runtime has no skills search to back it.

## Advisory Relevance Hints (`relevanceRanking`)

`relevanceRanking` is on by default; set `relevanceRanking: false` to opt out.

When enabled, a deterministic local ranker scores the agent's discoverable capabilities against the task once per `forward(...)` and injects a short advisory `### Likely Relevant` shortlist into the executor turn — modules (needs `functionDiscovery`), catalog skills (needs `skillsCatalog`), and catalog memories (needs `memoriesCatalog`). The hint is non-authoritative: the full lists still apply and the actor may `discover`/`recall` anything else.

```typescript
const myAgent = agent('task:string -> answer:string', {
  contextFields: [],
  functionDiscovery: true,
  skillsCatalog: catalog,
  relevanceRanking: true, // or { topK: 3, minScore: 0.08 }
});
```

Rules:

- TypeScript defaults ON; domains still self-gate on their prerequisites (`functionDiscovery` for modules, catalogs for skills/memories), so agents without those see no change. Catalog search and the Available Skills index are independent of this flag.
- The shortlist rides a dynamic, non-cached prompt field; the cached system prompt stays byte-stable across tasks.
- On low confidence the ranker emits nothing rather than guessing.
- Memory hint entries include an ~80-char content snippet; very short memories may be usable from the hint alone without a `recall(...)` (such use is not visible to `onUsedMemories`).
- Observe the surfaced shortlist via [`relevance_ranking`](agent-observability.md#context-event-observability).

## Optional context selection

Choose one explicit decision service, such as Typesafe/Jev or OpenAI Decisions. In TypeScript:

| Agent option | Behavior |
| --- | --- |
| Omit `decisionOptions` | [Local hints](#advisory-relevance-hints-relevanceranking) and manual lookup. `axGlobals.decisionModel` does not opt the agent in. |
| `decisionOptions: { ai: selector }` | Preload context before the first actor request (`mode: 'preload'` by default). |
| `decisionOptions: { ai: selector, mode: 'rank' }` | Rerank executor hints only. No catalog loads, callable discovery or tool dispatch. |

`relevanceRanking: false` disables local hints and both decision ranking passes, not preload mode or manual lookup. Neither selector changes permissions, actor models or responder routing.

### Preload mode

- One decision attempt across the actor stages per forward, if task text and eligible candidates exist. It takes one shared `maxSubAgentCalls` slot, also used by `llmQuery`.
- The service sees up to 1,600 characters from non-context string inputs and up to six candidates each for skills, memories, namespaces, and tools. Ax shortlists larger groups locally. It sends candidate IDs (up to 120 characters), skill names and descriptions (240 combined), namespace or tool descriptions and related metadata (300 combined), and static memory excerpts (200). A host memory callback limits its catalog memory candidates to IDs.
- With a catalog and host callback, Ax asks the callback for selected IDs and keeps matching results. With only a callback, Ax can select a search using the same bounded task text; the host supplies the results. Memory search also receives already-loaded memories. Callback results are not sent back to the selector.
- Ax excludes IDs already loaded or supplied as presets. Up to three skill guides and three memories can load. The new guide and memory bodies share a character budget with rendered callable contracts and namespace indexes: the smaller of the resolved `maxRuntimeChars` and 12,000. Presets are not charged to this cap. Ax skips whole items that do not fit; selection need not load every approved item.
- Preloading publishes documentation for registered tools; it neither dispatches handlers nor grants execution authority. Skipped items remain available through ordinary `discover(...)` or `recall(...)`. A missing slot, no usable selection, or ordinary selector failure leaves manual lookup available. Caller cancellation and execution denial propagate, not fall back.

### Rank mode

- Before the executor runs, TypeScript shortlists up to four candidates per enabled domain, lexical matches first. The [reranker](https://github.com/ax-llm/ax/blob/25.6.19/src/ax/flow/decisions.ts) sends up to 2,048 task characters and indexed previews, **not private catalog IDs**. [Preview text](https://github.com/ax-llm/ax/blob/25.6.19/src/ax/agent/agentInternal/decisionRanking.ts) can include namespaces, function names and module metadata (512 characters per candidate), skill names and descriptions (384), and normalized memory excerpts (160). Static memory excerpts can be sent even with a host recall callback. Callback-only sources are not queried.
- If several tools remain in selected modules, a second pass can compare up to 12 namespace/name/description previews (512 characters each). Each pass costs one shared `maxSubAgentCalls` slot. Both share the advisory deadline (default 2,000 ms; tune with `relevanceRanking: { decisionTimeoutMs: 1000 }`). No first slot, timeout or ordinary provider failure leaves local hints; no second slot skips tool refinement. Caller cancellation and execution denial propagate.
- [Generated Python, Go, Java, C++ and Rust](https://github.com/ax-llm/ax/blob/25.6.19/ir/axcore/agent.md) also require one explicit decision service for `mode: 'rank'`. In Rust set `decisionOptions.mode` to `"rank"` and bind the `Rc<RefCell<_>>` client with `agent.with_decision_service(client)?`. Without a service, ranking stays local. Generated ranking keeps private IDs local, can refine tools within selected modules, and reports decision usage under `decisions`; see [usage scope](agent-observability.md#usage-and-trace-access) for TypeScript.

### Data boundary and observation

Preload can disclose IDs; rank sends previews instead. Neither mode sends declared context fields, loaded skill bodies or actor replay as such. Task text (including the executor request in rank mode), names and excerpts can themselves contain private data. Omit `decisionOptions` if those values must stay off the selector. Length limits are not redaction, and ordinary model prompt boundaries still apply.

Compare [`context_selection` or `relevance_ranking` events](agent-observability.md#context-event-observability) with load, use, and dispatch observations. The offline [`optional-context-selection` case](../examples/14-memory-skills.ts) uses a scripted decision response, not a provider quality test.

## Loaded And Used Tracking

`onLoadedMemories` / `onLoadedSkills` report retrieval by `recall(...)`, `discover({ skills })`, or automatic preloading, not host-supplied presets. `onUsedMemories` / `onUsedSkills` report the actor's separate `used(...)` declarations, not independent proof of reliance.

```typescript
const used: AxAgentUsedMemory[] = [];

await myAgent.forward(
  ai,
  { task: 'Make a personal plan' },
  {
    onUsedMemories: (items) => used.push(...items),
  }
);

used; // [{ id, reason, stage }]
```

Rules:

- The actor can only report memory IDs already in the host's loaded-memory snapshot. This can be newer than a same-stage JavaScript worker's `inputs.memories`; `used(...)` is a declaration, not proof of a worker read.
- The actor can only report skill IDs already present in Loaded Skills.
- Unknown values are dropped.
- When tracking is enabled, the actor sees `await used(id, reason?)`; this is the actor-side declaration mechanism.
- `used(...)` resolves against loaded memory IDs and loaded skill IDs.
- If memory IDs and skill IDs can collide, namespace them in your application, for example `mem:abc` and `skill:planning`.
- Upstream reports that generated ports ignore observer failures and support registration at construction or forward time: direct observers in Python/Go/Java, `register_agent_observer(...)` in C++, and `agent_observer(...)` in Rust. The TypeScript fixtures do not verify these signatures or failure behavior.

Types:

```typescript
onMemoriesSearch?: AxAgentMemoriesSearchFn;
onLoadedMemories?: (
  results: readonly AxAgentMemoryResult[]
) => void | Promise<void>;
onUsedMemories?: (
  usedMemories: readonly AxAgentUsedMemory[]
) => void | Promise<void>;

onSkillsSearch?: AxAgentSkillsSearchFn;
onLoadedSkills?: (
  results: readonly AxAgentSkillResult[]
) => void | Promise<void>;
onUsedSkills?: (
  usedSkills: readonly AxAgentUsedSkill[]
) => void | Promise<void>;

contextMap?: AxAgentContextMapConfig;
skills?: readonly AxAgentSkillResult[];
skillsCatalog?: readonly AxAgentCatalogSkill[];
memoriesCatalog?: readonly AxAgentMemoryResult[];
responderMemories?: boolean;
relevanceRanking?: boolean | { topK?: number; minScore?: number; decisionTimeoutMs?: number };
decisionOptions?: Readonly<{ ai: Readonly<AxAIService>; mode?: 'preload' | 'rank' }>;
```

## Persisting Agent State Across Languages

TypeScript uses `getState()` / `setState()` for continuation state, including loaded skills. Upstream reports that generated packages distinguish legacy bare-runtime `GetState` / `SetState` equivalents from complete `ExportRuntimeState` / `RestoreRuntimeState` snapshots (loaded skills and constructor presets included). Those generated snapshot shapes are not verified here; consult the target package before porting and do not assume they interchange with `AxAgentState`.

## Examples

Full working examples:

- [`14-memory-skills`](../examples/14-memory-skills.ts) - offline TypeScript cases for catalog metadata and loading, optional context selection, responder exposure, and untyped memory rows.
- [RLM Memories and Skills](https://github.com/ax-llm/ax/blob/25.6.6/src/examples/rlm-memories-and-skills.ts) - `onMemoriesSearch` + `recall()` and `onSkillsSearch` + `discover({ skills })` with load observation and actor-declared reliance via `onUsedMemories` / `onUsedSkills`.
- [Skills + Memory Ops Assistant](https://github.com/ax-llm/ax/blob/25.6.6/src/examples/typescript/long-agents/skills-and-memory-assistant.ts) - an on-call assistant that recalls prior decisions and loads runbook skills. For other languages, see [generated language bindings](llm.md#generated-language-bindings).
