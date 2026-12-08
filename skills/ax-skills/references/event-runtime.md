# Ax event ingestion, continuations, and safe output routing

Use `AxEventRuntime` to react to notifications, webhooks, timers, queues, task completion, and application events: explicitly wake or resume AxGen, AxAgent, or AxFlow, restore/persist state and results, and safely route output. Program construction belongs in [Generators](gen.md), [Agents](agent.md), and [Flows](flow.md); MCP transport/authentication belongs in [MCP](mcp.md). Sources and subscriptions alone must not invoke programs. Source API snapshot: Ax 25.4.20.

## Mental Model

```text
source -> inbox -> route -> target -> stored run -> sink
```

Sources never call an Ax program directly. A route must explicitly choose
`observe`, `invalidate`, `wake`, or `resume`. Only the last two invoke a model.

The application owns ingestion, route authorization, and delivery policy. A
selected program can encounter the [execution guard](llm.md#generated-25414-contracts)
at its supported operations; the guard does not authorize event ingestion,
routing, or sink delivery.

## Minimal Pattern

```ts
const source = new AxPushEventSource('application');
const target = eventTarget('triage')
  .program(triageAgent)
  .ai(llm)
  .input((input) => input.field('incident', eventPath.data()))
  .sink({ id: 'result', write: saveResult })
  .build();

const events = eventRuntime({
  sources: [source],
  routes: [
    eventRoute('incident-created')
      .types('incident.created')
      .wake(target)
      .build(),
  ],
});

await events.start();
await source.publish({ event, identity, trust: 'authenticated' });
```

## Rules

- Supply identity from authenticated adapter state, never from event data.
- Treat events without verified identity as anonymous and untrusted.
- Envelope `id`, `source`, and `type` must each be a primitive string containing
  a non-whitespace character. TypeScript rejects malformed fields before route
  matching or store enqueue, not as mapped-input dead letters. It validates
  without trimming or coercing accepted values. These envelope identifiers are
  distinct from authenticated `AxEventIdentity` fields such as `tenantId`;
  nonblank identifiers do not establish authority or URI validity.
- Map event data into signature inputs; do not synthesize a user message.
- Use `eventPath.data('field')` and other segment-safe selectors. Do not use
  dotted JSONPath strings or repurpose `s()` as a mapping language.
- Use `.project(path)` only for same-name signature projection. Explicit
  `.field()` mappings override projection; missing or invalid signature inputs
  dead-letter before model invocation.
- Use `eventInput().project(...).field(...)` when a declarative mapping should
  be callback-free and reusable, then pass that plan to `.input()`,
  `.wakeInput()`, or `.resumeInput()`.
- Callback `mapInput` is an escape hatch, not a validation bypass: its result is
  normalized to the program signature and mapper failures dead-letter before
  invocation.
- Use `.wakeInput()` and `.resumeInput()` when the two actions need different
  contracts. Neither action silently uses the other action's mapping.
- Use `observe` for progress/logs and `invalidate` for catalog changes.
- Use `resume` only with an owned continuation correlation key.
- Use `.createProgram(signature, factory)` for fresh, state-restorable instances of stateful multi-tenant Agents; do not share one mutable instance across tenants.
- Declare `retrySafety: 'idempotent'` only when stable delivery keys protect
  every possible side effect.
- Persist outputs before final sink delivery; redrive sink failures separately.
- Use `debounceMs` and `coalesce: 'latest'` only when replacing intermediate
  events is part of the route's declared policy.
- Observe source failures with `onSourceError`.
- The in-memory store is volatile and single-process.
- For cooperating processes on one local disk, use `AxSQLiteEventStore` from
  `@ax-llm/ax-tools/event/sqlite` with explicit retention and
  `coordination: 'multi-worker'`. The published [25.4.14 adapter](https://github.com/ax-llm/ax/blob/25.4.14/src/tools/event/sqlite.ts)
  opens `options.filename` with the native `better-sqlite3` driver. Its options
  do not accept a connection or alternate driver; neither `bun:sqlite` nor
  `node:sqlite` can be injected. Use Node 24.15.0 for the SQLite examples: from
  the directory containing `SKILL.md`, run
  `bun run --no-env-file --cwd examples setup:sqlite` once, then
  `bun run --no-env-file --cwd examples offline:node 30-event-storage`.
  See the [example index](../examples/INDEX.md). Never recommend SQLite on a
  network filesystem.
- Close the runtime and caller-owned protocol clients explicitly.
- Fan out to several Agents with several matching routes, not a multi-target
  route. This preserves independent authorization, ordering, retries, and runs.

## Array path mapping

Use zero-based numeric segments for portable array indexes. A path can cross
object fields and nested arrays: `eventPath.data('matrix', 1, 0)` selects the
first cell of the second row. To project same-name signature fields from an
object in an array, use `.project(eventPath.data('items', 0))`. Projection must
land on an object, not on the array itself.

An out-of-range index or an ordinary named key such as `'name'` on the array
does not resolve. An unresolved explicit field is omitted if optional; a
required input that remains missing dead-letters before invocation. TypeScript
also resolves own JavaScript array properties such as `'1'` and `'length'`;
do not use them in portable paths. [#947](https://github.com/ax-llm/ax/pull/947)
fixes numeric list lookup in Go, Rust, Java, and C++; Python already resolved
numeric indexes. It does not change TypeScript path behavior.

[`17-events/array-path-mapping`](../examples/17-events.ts) checks the mapped
inputs at the TypeScript invocation boundary offline, not in generated runtimes.

## Sink redrive reliability

In TypeScript, successful sink-only `runtime.redrive(deadLetterId)`
awaits the sink callback with the already-persisted output and removes that
dead letter, without invoking the program again. It does **not** rewrite
`run.sinks`: that array remains the original dispatch-attempt snapshot and can
still report `failed` after a successful redrive. Do not use it as a current
delivery ledger. Establish completion from the accepted business output in the
sink callback, current delivery/run state, and removal of the sink dead letter;
a succeeded run alone does not establish successful sink delivery.

See the [25.4.13 TypeScript source map](https://unpkg.com/@ax-llm/ax@25.4.13/index.js.map)
(embedded `../event/runtime.ts`, `redrive`, lines 301–344) and the
wake → pause → resume → sink-redrive composition in
[`26-architecture.ts`](../examples/26-architecture.ts). This does not add durability
to the in-memory store or guarantee cross-system exactly-once effects.

## Continuation Pattern

```ts
eventContext.registerContinuation({
  correlation: [{ kind: 'task', value: taskId }],
  expiresAt,
});
```

Route progress to `observe`. Route `input_required`, completed, failed, or
cancelled task events to `resume` when the owning program must run again.

## MCP Adapter

Use [MCP](mcp.md) for client construction, transports, authentication, catalogs, subscriptions, tasks, and protocol-specific security policy. This reference owns generic inbox, routing, continuation, store, and sink behavior.

Use `client.inspectCatalog()` to discover server-owned tools, prompts, concrete
resources, and URI templates from only the endpoint. Then use
`AxMCPEventSource({ client, resourceSubscriptions, identity, trust })` with an
explicit none/all/URI/selector policy. Omitted policy subscribes to no
resources. Templates are never expanded automatically. Managed sources diff
catalog changes, restore current logical ownership on reconnect, and release
only their own subscriptions on close. Identity must come from the
application's authenticated client or token mapping; a bare MCP session is
anonymous. Add `...axMCPEventRoutes({ client })` for catalog invalidation,
progress/log observation, and task resume. Resource notifications never get an
implicit wake route. Historical upstream reference: [MCP subscription lifecycle](https://github.com/ax-llm/ax/blob/007ab8366e5bfa98d871feb1af188cc029295c58/docs/MCP_SUBSCRIPTIONS.md).

## UCP Adapter

Use `AxUCPWebhookEventSource({ client, identity })` inside an application-owned
HTTP handler, then call `source.ingest(request)`. The client verifies signer
profile, RFC 9421 signature, digest, freshness and key rotation before enqueue.
Resolve tenant/account identity from trusted application registration after
verification; never copy authority from the business payload.

**Replay qualification:** `AxUCPClient.verifyOrderEvent` creates a new
signature verifier per request. Its client-local replay check uses
`Webhook-Id`, but neither that header nor `Webhook-Timestamp` must be signed.
Bind them to the signed `request-id` and `created` before ingestion, and require
the signed signer-profile header. Parse exactly one verified signature member
with unique parameters; bind metadata to that member, not a separately selected
or ambiguous `Signature-Input` entry. The
[`35-ucp/webhook-freshness-member-binding`](../examples/35-ucp.ts) case includes a
fresh `created`-last control and rejects old or ambiguous metadata before enqueue.
The [verified webhook example](../examples/35-ucp.ts) also covers real client
verification, key rotation, tamper/replay rejection and host-bound tenant routing.
Its volatile replay state is not restart durability; production hosts need
durable replay/idempotency policy. See the
[25.4.13 TypeScript source map](https://unpkg.com/@ax-llm/ax@25.4.13/index.js.map):
embedded `../ucp/client.ts` (`verifyOrderEvent`) and `../ucp/signing.ts`
(`verifyRequest`).

Native UCP attachment is independent of transport. The same example carries
UCP through Flow → Agent/Gen and preserves structured results; MCP-backed UCP
also reuses protocol sessions and propagates cancellation. Attaching a client
does not itself authorize purchases or establish tenant isolation.

The generated-language statements below describe tagged source scope, not runtime qualification performed by this collection.

The [tagged event-runtime guide](https://raw.githubusercontent.com/ax-llm/ax/25.4.14/src/ax/skills/ax-event-runtime.md) specifies field-specific
`id`/`source`/`type` validation before routing or enqueue in generated runtimes;
Python dictionary envelope fields are not string-coerced. This describes source
scope, not independently exercised generated-runtime parity. The TypeScript case
below exercises only the released TypeScript boundary.

Generated Python, Java, C++, Go, and Rust packages expose the same Core-owned
single-worker event state machine plus functioning inline lifecycle dispatch,
continuations, state restoration, cancellation, persisted outputs, isolated
sink redrive, signature-aware path/input/target/route builders, and host-owned
source, sink, clock, and store boundaries. Generated targets use the host
signature plus a typed invocation callback when no common object-safe program
interface exists. Do not claim persistent multi-worker support from
`axevent.single-worker` alone.

Generated runtimes do not create worker threads. `publish()` drains work due at
`clock.now()`. Hosts use `nextDueAt()` to schedule `runDue()` for debounce,
retry, and continuation expiry; `redrive()` is due immediately. Manual clocks
make these transitions deterministic. Generated in-memory stores enforce
10,000 pending deliveries, 64 MiB queued data, 1 MiB per envelope, and a
five-second publication wait.

System and manual clock sleeps accept the generated cancellation token (Go uses
`context.Context`). Cancellation wakes the sleep without advancing a manual
clock, preserves the token's first reason, and removes its wake subscription on
both cancellation and normal completion. Repeated completed sleeps must not
retain timers, callbacks, condition registrations, or manual-clock waiters.

## Testing

Use `AxManualEventClock`, `AxInMemoryEventStore`, deterministic event IDs, and
an output-capturing sink. Assert that unmatched or observe-only events never
invoke the program, tenant scopes do not collide, outputs exist before sinks,
and uncertain side effects become `outcome_unknown`.

[`17-events/invalid-envelope-before-routing`](../examples/17-events.ts) rejects
malformed envelope identifiers before route authorization, enqueue, model, or
sink effects, then accepts a padded-string control without normalization.
By contrast, `17-events/invalid-input-dead-letter` uses valid envelopes whose
mapped signature inputs fail later and become dead letters.

Persistent store implementations must pass
`runAxEventStoreConformance(createStore, { clock })`. A store must not advertise
multi-worker capability without the conformance marker checked by runtime
startup.

Selected examples: [wake/mapping/debounce](../examples/17-events.ts), [owned continuations and uncertain effects](../examples/18-event-resume.ts), [persistent store and sink redrive](../examples/30-event-storage.ts), and [verified UCP webhooks](../examples/35-ucp.ts). The TypeScript examples do not qualify generated runtimes.
