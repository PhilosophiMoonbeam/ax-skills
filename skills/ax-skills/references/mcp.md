# Native MCP integration with Ax

Use for `AxMCPClient`, transports, catalogs, tools/prompts/resources, tasks, subscriptions, host requests, authentication/OAuth, MCP Apps, replay, and native integration with Gen, Agent, Flow, chat, optimization, and event runtimes. Source API snapshot: 25.6.2. MCP is a live protocol client, not a function-conversion utility: preserve client/session ownership, catalogs, raw content, tasks, notifications, identity policy, and cancellation context. Generated-language notes describe the supplied source's bounded scope, not executed cross-language qualification by this collection.

## Integration and safety rules

- Pass clients through `mcp`, never `functions`. `toFunction()` is a lossy compatibility adapter for old applications, not native integration.
- Assign each client a stable unique `namespace`; let Ax classify/initialize it once and reuse its owning protocol state. Keep `era: 'auto'` unless policy pins a known endpoint. Explicitly close caller-owned clients.
- In TypeScript, `ping()` clears its deadline timer when the request settles; listening retry delays release their temporary abort listener when they finish or are aborted.
- Treat prompts, resources, tool results, and notifications as untrusted remote content. Preserve structured/multimodal results until provider capability mapping; do not flatten them to text.
- Apply `authorizeToolCall` before side-effecting tools. Never infer tenant/account identity from a session: event adapters require verified application-authentication identity.
- Notification callbacks enqueue or observe work; they must not call a model directly.

## Transports and protocol eras

| Binding | Transport |
|---|---|
| Current remote MCP | `AxMCPStreamableHTTPTransport` |
| Legacy HTTP/SSE only | `AxMCPHTTPSSETransport` |
| Custom WebSocket server binding | `AxMCPWebSocketTransport` |
| Local child process | `AxMCPStdioTransport` from `@ax-llm/ax-tools` |
| Application-owned binding | Caller-defined `AxMCPTransport` |

WebSocket also exists in Python, Java, C++, Go, and Rust. Pending requests are removed on send failure, abort, response, and close; concurrent active IDs must be unique. Batches require negotiated MCP `2025-03-26`. Text and binary frames are accepted. TypeScript sets `binaryType = 'arraybuffer'`; wrapping `webSocketFactory` implementations must pass it to the underlying socket. Built-in sockets require Python's `realtime` extra, C++'s `AXLLM_ENABLE_REALTIME`, or Rust's `realtime` feature; custom factories do not require those optional dependencies.

```ts
import {
  AxMCPClient,
  AxMCPStreamableHTTPTransport,
  axMCPBearerAuthentication,
} from '@ax-llm/ax';

const transport = new AxMCPStreamableHTTPTransport(
  'https://mcp.example.com/mcp',
  {
    authentication: axMCPBearerAuthentication(
      () => process.env.MCP_ACCESS_TOKEN!
    ),
  }
);
const docs = new AxMCPClient(transport, {
  namespace: 'docs',
  maxConcurrency: 4,
  authorizeToolCall: async ({ tool }) =>
    tool.annotations?.destructiveHint !== true,
});
```

TypeScript Streamable HTTP retries HTTP `429`, `502`, `503`, and `504` for `initialize`, `ping`, methods ending in `/list`, `/get`, or `/read`, `completion/complete`, and `tasks/result`. A batch on MCP `2025-03-26` is eligible only when every request is eligible. `tools/call`, notifications, and listening streams do not use this status retry policy.

The defaults are three total attempts, exponential backoff starting at 250 ms, and a 30 s delay cap. A valid `Retry-After` replaces the backoff, subject to the cap. Set `retry: false` to disable status retries. Override defaults with `retry.maxAttempts`, `retry.baseDelayMs`, `retry.maxDelayMs`, or `retry.statuses`.

Before a retry, the transport starts cancelling the unread response body to release its connection without relying on garbage collection. The next attempt does not wait for cancellation to settle. The retry loop leaves final responses and responses that are not retried to normal handling. The generated Python, Java, C++, Go, and Rust transports in these tags do not retry these statuses, so [PR #971](https://github.com/ax-llm/ax/pull/971) required no port change.

TypeScript supports two wire models through one API:

- Legacy (`2025-11-25`): stateful initialization, initialized notification, resource subscribe/unsubscribe, and optional GET/SSE resumption with `Last-Event-ID`.
- Modern (`2026-07-28`): stateless `server/discover` probing, protocol metadata/routing headers on every request, long-running `subscriptions/listen` POST, and Tasks v2.

Automatic classification can persist in `eraStore`. Pin `era: 'legacy'` or `'modern'` only for known contracts. `getEra()` reports the classified era after initialization. `discover()` initializes/classifies but returns only for modern endpoints; use era-neutral `inspectCatalog()` otherwise.

```ts
const modern = new AxMCPClient(transport, {
  namespace: 'inventory',
  era: 'auto',
  readCache: true,
  logLevel: 'info',
});
const discovery = await modern.discover();
console.log(modern.getEra(), discovery.supportedVersions);
```

```ts
import { AxMCPClient } from '@ax-llm/ax';
import { AxMCPStdioTransport } from '@ax-llm/ax-tools';
const stdio = new AxMCPStdioTransport({
  command: 'bun',
  args: ['--no-env-file', '--no-install', './server.mjs'],
});
const local = new AxMCPClient(stdio, { namespace: 'local' });
```

Stdio owns its child process. After `local.close()`, also call `stdio.terminate()` until the transport directly exposes the common `close()` lifecycle.

On Windows, the stdio transport resolves commands using the effective child environment (`PATH`, `PATHEXT`, `ComSpec`). For an installed CLI, configure `command: 'bun.exe'` with `args: ['x', '--no-env-file', '--no-install', '--bun', 'owned-mcp-server']`. Batch files such as `.cmd` launch through `cmd.exe` with argument escaping; native `.exe` / `.com` programs spawn directly. This behavior belongs to the separate [Ax tools stdio transport](https://unpkg.com/@ax-llm/ax-tools@25.4.13/index.js.map) (embedded `../mcp/windowsSpawn.ts`), not portable AxIR clients. The transport uses Node-compatible APIs, but that does not require the Node runtime for these examples. See [PR #870](https://github.com/ax-llm/ax/pull/870) for the fix history. Windows execution was not verified.

## Gen, Agent, Flow, and chat

Gen accepts clients in constructor or forward options; per-call options override defaults. `mcpContext` resolves selected prompts/resources before the first model call and adds attributed untrusted context. Native calls retain client identity and raw results in memory. `streamingForward()` separates Ax output streaming from MCP progress/task events.

Keep the raw MCP result in Ax's protocol state; do not pre-flatten structured content or attachments. In Gemini GenerateContent, non-empty typed MCP content determines the wire result instead of raw JSON or a custom `functionResultFormatter`. The adapter sends `structuredContent` and attachments separately without duplicating attachment base64 in the result string. See [Gemini multimodal tool results](ai.md#gemini-multimodal-tool-results) and [PR #932](https://github.com/ax-llm/ax/pull/932).

```ts
const gen = ax('question:string -> answer:string', { mcp: docs });
const result = await gen.forward(llm, { question }, {
  mcpContext: [{ client: 'docs', resource: { uri: 'docs://guide' } }],
});
```

```ts
const assistant = agent('query:string -> answer:string', {
  mcp: [docs, search],
  mcpInheritance: 'all',
  functionDiscovery: true,
  contextFields: [],
});
```

Agent native modules and RLM actor/discovery paths are:

```text
mcp.docs.tools.<tool>
mcp.docs.prompts.list()
mcp.docs.prompts.get(name, args)
mcp.docs.resources.list()
mcp.docs.resources.templates()
mcp.docs.resources.read(uri)
mcp.docs.resources.subscribe(uri)
mcp.docs.resources.unsubscribe(uri)
mcp.docs.tasks.get(taskId)
mcp.docs.tasks.cancel(taskId)
mcp.docs.complete(...)
```

MCP tools use `mcp.<namespace>.tools.<tool>`; UCP operations use `ucp.<namespace>.<operation>`. Neither is exposed as bare provider-native functions. Modern modules expose task input/update behavior through the client; `tasks.list()` and `tasks.result()` are legacy task-draft APIs and reject modern servers.

`mcpInheritance` accepts `'all'`, `'none'`, or a namespace allowlist. Empty lists inherit nothing; unknown/repeated namespaces error. Restricting a child leaves parent clients available; `'none'` removes inherited context from child options. Live context propagates through Agent stages, `llmQuery`, RLM, and child programs. Large catalogs participate in discovery; do not copy tools into inline `functions`.

Flow defaults or forward options accept `mcp`. Nested nodes inherit context unless restricted; parallel nodes share clients while honoring concurrency limits and abort signals. `axMCPChat(ai, request, { mcp })` provides a high-level non-streaming native tool loop; do not add an ad-hoc dispatcher around `ai.chat()`. Program details: [Gen](gen.md), [Agent](agent.md), [RLM](agent-rlm.md), [Flow](flow.md).

## Catalogs and raw operations

The endpoint identifies only the server address. The server owns tool/prompt/resource names, resource URIs, and URI templates. Discover a cloned snapshot before asking users to configure identifiers:

```ts
const catalog = await docs.inspectCatalog();
console.log(catalog.tools);
console.log(catalog.prompts);
console.log(catalog.resources);
console.log(catalog.resourceTemplates);
const prompt = await docs.getPrompt('review', { topic: 'MCP' });
const resource = await docs.readResource('docs://guide');
const completion = await docs.complete(reference, argument);
```

`inspectCatalog({ refresh: true })` forces fresh bounded pagination. Mutating snapshots cannot change the live client. List-change notifications refresh the revision; native model steps rebuild definitions when it changes. Concrete resources are immediately selectable. Templates never expand automatically: construct an authorized concrete URI; completion may suggest argument values.

## Multi round-trip requests and host capabilities

Modern tool calls and prompt/resource reads may return `resultType: 'input_required'`. Ax fulfills embedded roots/sampling/elicitation requests through the legacy host handlers, then repeats the operation with latest input responses and byte-exact `requestState`. The concurrency slot remains held throughout. The default limit is five input rounds; `maxInputRounds` can impose a stricter policy. Missing handlers or exhausted limits are protocol errors.

Generated Python, Java, C++, Go, and Rust support roots and host-callback elicitation in modern MRTR. They advertise elicitation only with a real handler, never advertise sampling, and reject truthy sampling options during initialization. Legacy inbound elicitation and MRTR sampling remain TypeScript-only.

On `AxMCPClient`, configure `sampling` for `sampling/createMessage`, `elicitation` for form/URL elicitation, and `roots` for `roots/list`. Observe via `onProgress`, `onLoggingMessage`, and `onTaskStatus`. Advertise capabilities only with working enforceable host handlers and policy.

## Tasks, progress, and cancellation

Modern Tasks v2 are server-directed. `callTool()` auto-awaits unsolicited tasks by default so bindings return final results. For handles use `callToolOutcome()` or `taskHandling: 'expose'`; answer task `input_required` via `provideTaskInput()`:

```ts
const outcome = await docs.callToolOutcome('reindex', { scope: 'all' });
if (outcome.kind === 'task') {
  const task = await docs.getTask(outcome.task.taskId);
  if (task.status === 'input_required') {
    await docs.provideTaskInput(task.taskId, {
      approval: { action: 'accept', content: { approved: true } },
    });
  }
  if (task.status === 'working') await docs.cancelTask(task.taskId);
}
```

Generated equivalents include `call_tool_outcome` (`CallToolOutcome` in Go, `callToolOutcome` in Java). Expose handling with Python `task_handling="expose"`, Go `CallToolWithOptions`, Java/C++ `taskHandling` call options, or Rust `call_tool_with_task_handling`. A legacy server's task-shaped result is a complete result there too.

Observe with `subscribeTaskStatus` or `subscribeEvents`; retain polling because notifications are optional. Propagate Ax abort signals; never blindly replay after uncertain post-side-effect failures. Deprecated `callToolTask()`, `listTasks()`, and `getTaskResult()` work only on legacy task-draft servers. Modern final results/errors are embedded in `tasks/get`.

## Subscriptions, events, and ownership

`AxMCPEventSource` publishes subscription notifications to the `AxEventRuntime` inbox; explicit routes choose observe/invalidate/wake/resume. Supply authenticated application identity, not session-derived identity.

```ts
const source = new AxMCPEventSource({
  client: docs,
  resourceSubscriptions: {
    select: (resource) =>
      resource.mimeType === 'text/markdown' &&
      resource.name === 'Engineering guide',
  },
  identity: { tenantId: 'tenant-1' },
  trust: 'authenticated',
});
const runtime = eventRuntime({
  allowVolatile: true,
  sources: [source],
  routes: [
    ...axMCPEventRoutes({ client: docs }),
    eventRoute('guide-updated')
      .types('mcp.resource.updated')
      .authenticated()
      .wake(
        eventTarget('reviewer')
          .program(reviewer)
          .ai(llm)
          .input((input) => input.field('uri', eventPath.data('uri')))
          .build()
      )
      .build(),
  ],
});
```

Resource policies: omitted subscribes to none; `'all'` explicitly selects all discovered concrete resources; URI arrays select application-constructed concrete URIs; selectors can inspect name, URI, description, MIME type, annotations, and surrounding catalog. Catalog changes default to `invalidate`; progress/logging to `observe`; resource updates never implicitly wake; `input_required` and terminal task states resume the owning continuation.

Signature-aware input plans are the data boundary. Raw data stays in `eventContext`; only segment-safe `eventPath` selections become inputs. Multiple matching routes fan out to Agents with independent authorization/run records.

Task continuations use correlation kind `mcp.task` and value `client.getNamespace() + ':' + taskId`. Read the client's canonical namespace through that public accessor; do not construct keys from an unsanitized user label (`other-jobs` becomes `other_jobs`). Keep application identity/trust checks separate from namespace/task matching.

After `notifications/resources/list_changed`, managed sources refresh/diff selection. Selector exceptions retain prior selection; partial failures retain successful wire transitions and retry incomplete work on the next change/reconnect. Manual subscriptions, every source, and restored intent have distinct logical owners: first owner sends `resources/subscribe`, last release sends `resources/unsubscribe`. Closing one source cannot break another owner; closing the client ends all ownership/transport state.

Legacy listening maintains `resources/subscribe` and optionally resumes GET/SSE with `Last-Event-ID`. Modern `subscriptions/listen` contains catalog interests, concrete resource URIs, and known task IDs; changes restart POST with a fresh request ID and no resume header. `startListening()` is nonblocking in both eras and returns `ready`, `done`, and `close()`.

Own the listener's `done` promise immediately. During cleanup, collect unexpected listener failures and rethrow them only after a successful operation; never replace the primary operation failure from `finally`. Track failure separately from its `unknown` value because a rejection may be `undefined`. Exclude cancellation only when its rejection is the exact reason from the host-owned close signal; cleanup timing and an `AbortError` name do not establish cause. Always close the owned client and fixture.

Generated transports supervise legacy long-lived GET/SSE and resume where supported. Generated runtimes are host-driven: use `nextDueAt()` and `runDue()` for delayed work. Rust hosts also call `AxMCPEventSource.poll()` to drain callbacks on the host thread. Close source/runtime before caller-owned client so unsubscribe/cancellation can still be sent. For inbox, continuations, stores, and sinks see [event runtime](event-runtime.md). For lifecycle and troubleshooting background, see the [historical upstream MCP subscriptions guide](https://github.com/ax-llm/ax/blob/007ab8366e5bfa98d871feb1af188cc029295c58/docs/MCP_SUBSCRIPTIONS.md) and the Ax repository's six-language MCP examples.

[PR #862](https://github.com/ax-llm/ax/pull/862) documents the generated Rust and C++ fix: closing the client interrupts reconnect-delay waits rather than waiting for the retry delay to expire. Generated synchronous ping calls do not create JavaScript deadline timers or abort listeners; do not apply the TypeScript cleanup mechanism literally to those runtimes. This source scope does not qualify generated package execution or establish unrelated session or transport parity.

## Authentication and OAuth

HTTP simple authentication composes `axMCPBearerAuthentication`, `axMCPBasicAuthentication`, `axMCPAPIKeyAuthentication`, `axMCPHMACAuthentication`, or a caller strategy.

Transport `oauth` supports protected-resource discovery, PKCE, client metadata/dynamic registration, refresh, challenge-driven scope step-up, DPoP, PAR/JAR/RAR, mTLS, client credentials, and enterprise-managed authorization. Distributed deployments need persistent token/registration stores. Never serialize tokens into Ax program/event state. The released TypeScript OAuth helper implements revocation/introspection internally, but `AxMCPOAuthOptions` and the public HTTP transport expose no corresponding methods; do not invent a public transport call for them.

Generated Python/Java/C++/Go/Rust transports implement the portable middle tier: RFC 9728 well-known/challenge discovery, RFC 8414/OIDC server metadata, PKCE S256 authorization-code exchange, RFC 8707 resource binding, refresh with 60-second skew, client credentials, and RFC 9207 `iss`. Configure language `AxMCPOAuthOptions` with `clientId`, endpoint-keyed `tokenStore`, `onAuthCode`, and `requireIss`. The callback receives an authorization URL and returns `code`, `state`, and `iss`; host owns browser/headless interaction. Only `none` and `client_secret_post` client-authentication modes exist in generated ports.

Do not recommend TypeScript-only DPoP, CIMD/DCR, JAR/PAR/RAR, mTLS, revocation/introspection, JWT validation, or enterprise-managed authorization in generated clients. In an Ax checkout, use the Bun equivalent `bun run test:mcp-oauth` for its credential-free cross-language gate; that command was not executed here. For per-language configuration background, see the [historical upstream native MCP/UCP guide](https://github.com/ax-llm/ax/blob/007ab8366e5bfa98d871feb1af188cc029295c58/docs/MCP_UCP.md).

Keep SSRF protections enabled for remote discovery/redirects. Relax HTTP/loopback only for controlled local development. Checked-in Streamable HTTP examples use `AX_MCP_ENDPOINT`; localhost TypeScript demos explicitly use `ssrfProtection: { allowHTTP: true, allowLoopback: true }`, never for remote endpoints. Generated equivalents `requireHttps`, `allowLocalhost`, and `allowPrivateNetworks` are used only for `127.0.0.1`.

For checks in the Ax repository, run `src/examples/mcp-event-demo-server.ts`, set `AX_MCP_ENDPOINT=http://127.0.0.1:3001/mcp`, and trigger `/control/resource` or `/control/task/complete`. Use `bun run test:mcp-events:generated` for its mandatory credential-free matrix, not a gate executed by this collection. Provider-backed examples are advisory and need documented API keys.

## Apps, replay, evaluation, and testing

Negotiate official extensions through capabilities. `AxMCPAppBridge` handles App resources/host messages; enforce CSP, permissions, visibility, allowed tools, and untrusted model-context policy. Never render arbitrary normal-tool HTML as an MCP App.

Wrap real transports with `AxMCPRecordingTransport` to record deterministic protocol interactions; use `AxMCPReplayTransport` for testing, optimization, and evaluation. `agent.optimize()` rejects live MCP clients by default because repeated model runs can repeat external side effects; set `mcpEvaluation: { mode: 'live' }` only deliberately. Its default MCP guard requires replay clients, not merely a transport labeled `sandbox`.

Testing checklist:
- Use deterministic local servers or replay; namespace/tool collisions must fail before model execution.
- Cover raw text, image, audio, resource-link, embedded-resource, metadata, task, and error results; catalog changes during multi-step runs; authorization denial before transport execution.
- Cover reconnect/logical resubscription; anonymous-event rejection by authenticated routes; terminal task resumption restricted to owning identity/correlation; cancellation and uncertain outcomes without duplicate side effects.
- Close clients, listening handles, runtimes, and local servers in `finally`, respecting source/runtime-before-client ordering.

## Selected executable contracts

Read the [example index](../examples/INDEX.md#modes-prerequisites-and-effects) for selection, modes and bounds; then load only the chosen module/case:

| Exact case ID / module | Boundary |
|---|---|
| [`19-mcp/native-chat`](../examples/19-mcp.ts) | Native non-streaming `axMCPChat`, raw result retention and next-step catalog rebuild after a real list-change notification. |
| [`19-mcp/native-flow`](../examples/19-mcp.ts) | External MCP inherited by nested Flow nodes, shared client initialization, raw results and cancellation context; no function conversion. |
| [`19-mcp/live-evaluation-guard`](../examples/19-mcp.ts) | Deny `agent.optimize()` with live MCP before model/tool/protocol effects. A sandbox label does not satisfy the replay-only MCP guard. |
| [`19-mcp/streamable-http-retry-cancels-body`](../examples/19-mcp.ts) | A client catalog request cancels its abandoned `503` body before retrying and uses the successful result while cancellation remains pending. |
| [`38-mcp-events/managed-subscriptions`](../examples/38-mcp-events.ts) | Concrete-resource selectors, catalog diff/failure recovery, manual plus two-source ownership and reconnect; templates do not expand and notifications do not implicitly invoke a model. |
| [`38-mcp-events/owned-task-resume`](../examples/38-mcp-events.ts) | Task notifications resume only the trusted owner and matching namespace/task continuation; working/progress observes, foreign ownership and consumed continuation cannot repeat effects. |

All six are **offline-only**: scripted AI and owned local/injected peers run under Bun with the pinned Ax packages and need no external server, OAuth consent/credentials or live model. Effects stay inside fixture catalogs, synthetic HTTP responses, logical subscriptions, and volatile continuation state. Close sources/runtimes and listening handles before caller-owned clients, terminate workers and restore injected globals in `finally`; never remove unrelated data. Names and supported modes are contracts, not observed acceptance.

Other selected examples: [native catalogs/tasks, stdio and WebSocket](../examples/19-mcp.ts), [host requests, Apps policy and record/replay](../examples/20-mcp-host.ts), and [HTTP authentication, OAuth and listener ownership](../examples/29-mcp-oauth.ts). OAuth fixtures do not create public revocation/introspection APIs: those remain helper-internal in this release. These bounded TypeScript fixtures do not establish cross-language parity, browser rendering, credential security, remote-server interoperability or live model quality.
