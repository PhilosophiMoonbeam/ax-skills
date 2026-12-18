import assert from 'node:assert/strict';
import {
  type AxAgentActorTurnCallback,
  type AxAgentContextEvent,
  type AxAgentMemoryResult,
  type AxAgentSkillResult,
  type AxAITypesafeRequest,
  type AxChatRequest,
  type AxChatResponse,
  AxJSRuntime,
  agent,
  ai,
  f,
  fn,
} from '@ax-llm/ax';
import { type Example, options, scriptedAI } from './support.ts';

const code = (javascriptCode: string): AxChatResponse => ({
  results: [{ index: 0, content: JSON.stringify({ javascriptCode }), finishReason: 'stop' }],
});
const answer = (value: string): AxChatResponse => ({
  results: [{ index: 0, content: `Answer: ${value}`, finishReason: 'stop' }],
});
const promptText = (request: Readonly<AxChatRequest<unknown>>, role: 'system' | 'user') =>
  request.chatPrompt
    .flatMap((message) =>
      message.role === role && typeof message.content === 'string' ? [message.content] : [],
    )
    .join('\n');
const planTool = (plans: string[]) =>
  fn('plan')
    .namespace('ops')
    .description('Create an in-memory deployment proposal, never deploy production')
    .arg('window', f.string('Permitted deployment window'))
    .returns(f.string('Recorded proposal'))
    .handler(({ window }) => {
      const proposal = `Proposed deployment: ${window}`;
      plans.push(proposal);
      return proposal;
    })
    .build();

export const examples: readonly Example[] = [
  {
    id: '14-memory-skills/catalog-recall-discover',
    title: 'Retrieve a deployment constraint and load its runbook on the executor',
    features: [
      'memoriesCatalog lexical search',
      'skillsCatalog lexical search',
      'recall',
      'discover skills',
      'relevanceRanking',
      'loaded/used IDs',
      'distiller to executor memories',
    ],
    modes: ['offline'],
    async run(ctx) {
      const plans: string[] = [];
      const loadedMemories: string[] = [],
        loadedSkills: string[] = [],
        usedMemories: string[] = [],
        usedSkills: string[] = [];
      const ranked: string[] = [];
      const memoryObservations: { stage: string; hostLoaded: boolean; workerLoaded: boolean }[] =
        [];
      const observeMemory: AxAgentActorTurnCallback = (turn) => {
        const present = /worker-memory-present=(true|false)/.exec(turn.output)?.[1];
        if (present !== undefined)
          memoryObservations.push({
            stage: turn.stage,
            hostLoaded: loadedMemories.includes('mem:deploy-window'),
            workerLoaded: present === 'true',
          });
      };
      const worker = agent('task:string -> answer:string', {
        runtime: new AxJSRuntime(),
        maxTurns: 5,
        directResponse: 'off',
        functions: [planTool(plans)],
        // Top-level actor callbacks observe the executor; distiller control uses its actual model request below.
        actorTurnCallback: observeMemory,
        memoriesCatalog: [
          { id: 'mem:deploy-window', content: 'Deployment window: Tuesday 14:00 UTC.' },
          { id: 'mem:lunch', content: 'Catering orders close at noon.' },
        ],
        skillsCatalog: [
          {
            id: 'skill:deployment',
            name: 'Deployment runbook',
            description: 'Plan a deployment using the permitted deployment window',
            content:
              'Read the deployment-window memory. Call ops.plan with its permitted window. Report the proposal, not a completed production deployment.',
          },
          { id: 'skill:catering', name: 'Catering guide', content: 'Order lunch before noon.' },
        ],
        onLoadedMemories: (items) => {
          loadedMemories.push(...items.map((item) => item.id));
        },
        onLoadedSkills: (items) => {
          loadedSkills.push(...items.map((item) => item.id ?? item.name));
        },
        onUsedMemories: (items) => {
          usedMemories.push(...items.map((item) => item.id));
        },
        onUsedSkills: (items) => {
          usedSkills.push(...items.map((item) => item.id));
        },
        onContextEvent: (event) => {
          if (event.kind === 'relevance_ranking') ranked.push(event.domain);
        },
      });
      const prompts: string[] = [];
      const responses = [
        code('await recall(["deployment window"])'),
        // Recall updates the host/prompt snapshot, but not this stage's worker inputs.
        // Inspect that boundary on a fresh turn after recall.
        code(
          'console.log("worker-memory-present=" + inputs.memories.some(item => item.id === "mem:deploy-window"))',
        ),
        code(
          'await final("Create a proposal using the recalled deployment-window memory and deployment runbook", { proposalOnly: true })',
        ),
        // The executor phase receives the host's loaded memories at handoff.
        code(
          'console.log("worker-memory-present=" + inputs.memories.some(item => item.id === "mem:deploy-window"))',
        ),
        code('await discover({ skills: ["skill:deployment"] })'),
        code(
          'const windowMemory = inputs.memories.find(item => item.id === "mem:deploy-window"); if (!windowMemory) throw new Error("missing recalled window at executor handoff"); await used("mem:deploy-window", "authoritative permitted window"); await used("skill:deployment", "proposal-only safety rule"); await used("unknown-id", "must be ignored"); const proposal = await ops.plan({ window: windowMemory.content }); console.log(proposal)',
        ),
        code(
          'await final("Report the proposal without claiming a deployment happened", { proposal })',
        ),
        answer('Proposed deployment: Tuesday 14:00 UTC; no deployment was executed.'),
      ];
      const model = scriptedAI(
        (request, index) => {
          const prompt = JSON.stringify(request.chatPrompt);
          prompts.push(prompt);
          if (index === 2) {
            const present = /worker-memory-present=(true|false)/.exec(prompt)?.[1];
            assert.ok(
              present,
              'the distiller action log must report its actual worker-memory observation',
            );
            memoryObservations.push({
              stage: 'distiller',
              hostLoaded: loadedMemories.includes('mem:deploy-window'),
              workerLoaded: present === 'true',
            });
          }
          const response = responses[index];
          assert.ok(response, 'finite fixture exhausted');
          return response;
        },
        { structuredOutputs: true },
      );
      try {
        const result = await worker.forward(
          model,
          { task: 'Plan a deployment within the deployment window using the deployment runbook.' },
          options(ctx),
        );
        assert.equal(plans.length, 1);
        assert.match(plans[0] ?? '', /Tuesday/);
        assert.ok(loadedMemories.includes('mem:deploy-window'));
        assert.ok(loadedSkills.includes('skill:deployment'));
        assert.deepEqual(usedMemories, ['mem:deploy-window']);
        assert.deepEqual(usedSkills, ['skill:deployment']);
        assert.ok(ranked.includes('skills') && ranked.includes('memories'));
        assert.deepEqual(
          memoryObservations,
          [
            { stage: 'distiller', hostLoaded: true, workerLoaded: false },
            { stage: 'executor', hostLoaded: true, workerLoaded: true },
          ],
          'Host-loaded memory reaches the executor worker at the phase boundary',
        );
        assert.match(prompts[1] ?? '', /Deployment window: Tuesday 14:00 UTC/);
        assert.doesNotMatch(
          prompts[3] ?? '',
          /Report the proposal, not a completed production deployment/,
        );
        assert.doesNotMatch(
          prompts[4] ?? '',
          /Report the proposal, not a completed production deployment/,
        );
        assert.match(
          prompts[5] ?? '',
          /Report the proposal, not a completed production deployment/,
        );
        assert.ok(
          worker
            .getState()
            ?.skillsPromptState?.loaded?.some((item) => item.id === 'skill:deployment'),
        );
        assert.match(result.answer, /Tuesday/);
        return {
          answer: result.answer,
          loadedMemories,
          loadedSkills,
          usedMemories,
          usedSkills,
          ranked,
          memoryObservations,
          boundary:
            'Recall updates host/prompt memories before same-stage worker inputs; executor handoff synchronizes them',
          proof:
            'real deterministic lexical retrieval and runtime callback paths; scripted reliance declarations are not independent proof of reasoning',
        };
      } finally {
        worker.stop();
      }
    },
  },
  {
    id: '14-memory-skills/scoped-carryover-and-preloading',
    title: 'Own tenant/conversation retrieval, memory carryover, and serialized skill lifetime',
    features: [
      'onMemoriesSearch',
      'onSkillsSearch',
      'callback precedence',
      'preloaded memories',
      'init and forward skills',
      'getState/setState skills',
      'memory reset',
      'tenant/conversation scope',
      'stable IDs',
    ],
    modes: ['offline'],
    async run(ctx) {
      const scope = 'tenant:alpha/conversation:42';
      const records = new Map<string, readonly AxAgentMemoryResult[]>([
        [scope, [{ id: 'mem:alpha-42-window', content: 'Tuesday 14:00 UTC' }]],
        [
          'tenant:beta/conversation:42',
          [{ id: 'mem:beta-42-window', content: 'Friday 09:00 UTC' }],
        ],
      ]);
      const carry = new Map<string, Map<string, AxAgentMemoryResult>>();
      const plans: string[] = [],
        lookups: string[][] = [],
        skillLoads: string[] = [];
      const runbook: AxAgentSkillResult = {
        id: 'skill:deployment',
        name: 'Deployment',
        content: 'Only create an ops.plan proposal; never claim production deployment.',
      };
      const makeWorker = (key: string) =>
        agent('task:string -> answer:string', {
          runtime: new AxJSRuntime(),
          maxTurns: 4,
          directResponse: 'off',
          functions: [planTool(plans)],
          skills: [
            {
              id: 'skill:privacy',
              name: 'Privacy',
              content: 'Keep tenant identifiers out of the user-facing proposal.',
            },
          ],
          // Host filtering, not prompt instructions, is the isolation boundary.
          memoriesCatalog: [
            { id: 'mem:wrong-catalog', content: 'MUST NOT LOAD: catalog loses to host callback' },
          ],
          onMemoriesSearch: async (searches, alreadyLoaded) => {
            lookups.push([...searches]);
            const skip = new Set(alreadyLoaded.map((item) => item.id));
            return (records.get(key) ?? []).filter((item) => !skip.has(item.id));
          },
          onLoadedMemories: (items) => {
            const owned = carry.get(key) ?? new Map<string, AxAgentMemoryResult>();
            for (const item of items) owned.set(item.id, item);
            carry.set(key, owned);
          },
          onSkillsSearch: async (searches) =>
            searches.includes('skill:deployment') ? [runbook] : [],
          onLoadedSkills: (items) => {
            skillLoads.push(...items.map((item) => item.id ?? item.name));
          },
        });
      const first = makeWorker(scope);
      const workers = [first];
      try {
        const firstModel = scriptedAI(
          [
            // Callback-backed discovery is explicitly supported on the distiller; loaded skills carry to executor.
            code('await recall(["deployment window"])'),
            code('await discover({ skills: ["skill:deployment"] })'),
            code(
              'await final("Use the scoped recalled memory to record a proposal for this conversation", { proposalOnly: true })',
            ),
            code(
              'if (inputs.memories.some(item => item.id.includes("beta"))) throw new Error("tenant leak after handoff"); const window = inputs.memories.find(item => item.id === "mem:alpha-42-window").content; const proposal = await ops.plan({ window }); console.log(proposal)',
            ),
            code('await final("Report proposal", { proposal })'),
            answer('Proposed Tuesday 14:00 UTC'),
          ],
          { structuredOutputs: true },
        );
        await first.forward(
          firstModel,
          {
            task: 'Plan the scoped deployment.',
            memories: [{ id: 'mem:request', content: 'This request is proposal-only.' }],
          },
          {
            ...options(ctx),
            skills: [
              {
                id: 'skill:privacy',
                name: 'Privacy',
                content: 'Only output the deployment window, never tenant or conversation IDs.',
              },
            ],
          },
        );
        const state = first.getState();
        assert.ok(state);
        assert.ok(state.skillsPromptState?.loaded?.some((item) => item.id === 'skill:deployment'));
        assert.deepEqual(
          skillLoads,
          ['skill:deployment'],
          'preset skills must not fire dynamic load analytics',
        );
        assert.equal(lookups.length, 1);
        // Application persists only the intended snapshot in this isolated demo. Real stores must enforce ACLs.
        const restored = makeWorker(scope);
        workers.push(restored);
        restored.setState(JSON.parse(JSON.stringify(state)));
        let resetPrompt = '';
        const resetResponses = [
          code(
            'if (inputs.memories.length !== 0) throw new Error("memories leaked across calls"); await final("Inspect empty per-run memories", { empty: true })',
          ),
          code('console.log("loaded skill retained, memories reset")'),
          code('await final("Confirm memory reset", { empty: true })'),
          answer('Memories reset'),
        ];
        await restored.forward(
          scriptedAI(
            (request, index) => {
              if (index === 1) resetPrompt = JSON.stringify(request.chatPrompt);
              const response = resetResponses[index];
              assert.ok(response);
              return response;
            },
            { structuredOutputs: true },
          ),
          { task: 'Inspect memory lifetime, do not retrieve.' },
          options(ctx),
        );
        assert.match(resetPrompt, /Only create an ops.plan proposal/);
        assert.equal(
          lookups.length,
          1,
          'restoring skill state must not implicitly recall memories',
        );
        const carried = [...(carry.get(scope)?.values() ?? [])];
        assert.deepEqual(
          carried.map((item) => item.id),
          ['mem:alpha-42-window'],
        );
        const replay = scriptedAI(
          [
            code(
              'if (inputs.memories.some(item => item.id.includes("beta"))) throw new Error("tenant leak"); await final("Create another scoped proposal", { windows: inputs.memories })',
            ),
            code(
              'const nextProposal = await ops.plan({ window: inputs.memories.find(item => item.id === "mem:alpha-42-window").content }); console.log(nextProposal)',
            ),
            code('await final("Report proposal", { nextProposal })'),
            answer('Proposed Tuesday 14:00 UTC'),
          ],
          { structuredOutputs: true },
        );
        await restored.forward(
          replay,
          { task: 'Use the application-carried memory without a search.', memories: carried },
          options(ctx),
        );
        assert.equal(lookups.length, 1);
        assert.equal(plans.length, 2);
        assert.ok(plans.every((item) => item.includes('Tuesday') && !item.includes('Friday')));
        const betaScope = 'tenant:beta/conversation:42';
        const beta = makeWorker(betaScope);
        workers.push(beta);
        await beta.forward(
          scriptedAI(
            [
              code('await recall(["deployment window"])'),
              code(
                'await final("Create this tenant proposal using its recalled memory", { proposalOnly: true })',
              ),
              code(
                'if (inputs.memories.some(item => item.id.includes("alpha"))) throw new Error("cross-tenant memory leak after handoff"); const proposal = await ops.plan({ window: inputs.memories.find(item => item.id === "mem:beta-42-window").content }); console.log(proposal)',
              ),
              code('await final("Report this tenant proposal", { proposal })'),
              answer('Proposed Friday 09:00 UTC'),
            ],
            { structuredOutputs: true },
          ),
          { task: 'Plan the beta conversation deployment.' },
          options(ctx),
        );
        assert.equal(lookups.length, 2);
        assert.match(plans[2] ?? '', /Friday/);
        assert.deepEqual([...(carry.get(betaScope)?.keys() ?? [])], ['mem:beta-42-window']);
        return {
          scope,
          lookups: lookups.length,
          proposals: plans,
          carriedIDs: carried.map((item) => item.id),
          restoredSkills: skillLoads,
          memoryScope: 'one forward; explicit per-scope carry store',
          skillScope: 'agent state; restored explicitly',
          proof:
            'scripted code; real callback retrieval, preloading, reset and state restoration, not a substitute for storage authorization',
        };
      } finally {
        for (const worker of workers) worker.stop();
      }
    },
  },
  {
    id: '14-memory-skills/catalog-metadata-only',
    title: 'List skill metadata and confirm first and repeated host discoveries',
    features: [
      'skillsCatalog metadata',
      'Available Skills',
      'onSkillsSearch',
      'discovery feedback',
    ],
    modes: ['offline'],
    async run(ctx) {
      const entry = {
        id: 'skill:escalation',
        name: 'Escalation procedure',
        description: 'Route an operations incident to the right team',
      };
      const body = 'Page the incident commander before contacting the service owner.';
      const guide = { id: entry.id, name: ` ${entry.name} `, content: body };
      const feedback = `Discovery loaded skill guides: ${entry.id}. Their text is under Loaded Skills.`;
      const loadedBySearch: Record<string, string[]> = {};
      for (const search of ['local', 'host'] as const) {
        const loaded: string[] = [];
        const worker = agent('task:string -> answer:string', {
          runtime: new AxJSRuntime(),
          contextFields: [],
          directResponse: 'off',
          maxTurns: 4,
          skillsCatalog: [entry],
          ...(search === 'host'
            ? {
                onSkillsSearch: async (queries: readonly string[]) =>
                  queries.includes(entry.id) ? [guide] : [],
              }
            : {}),
          onLoadedSkills: (items) => {
            loaded.push(...items.map(({ id, name }) => id ?? name));
          },
        });
        const responses = [
          code('await final("Find the escalation procedure", {})'),
          code('await discover({ skills: ["skill:escalation"] })'),
          code('await discover({ skills: ["skill:escalation"] })'),
          code('await final("Report the lookup outcome", {})'),
          answer('Lookup complete'),
        ];
        const model = scriptedAI(
          (request, index) => {
            const system = promptText(request, 'system');
            const user = promptText(request, 'user');
            if (index < 2) {
              assert.match(system, index === 0 ? /^## Distiller$/m : /^## Executor$/m);
              assert.match(system, /^### Available Skills$/m);
              assert.ok(
                system.includes(`- \`${entry.id}\` — ${entry.name} — ${entry.description}`),
              );
              assert.ok(!system.includes(body) && !user.includes(body));
            } else if (index === 2 || index === 3) {
              const actionLogStart = user.indexOf('Action Log:');
              assert.ok(actionLogStart >= 0, 'the actor prompt must include its action log');
              const actionLog = user.slice(actionLogStart);
              assert.equal(actionLog.split(feedback).length - 1, search === 'host' ? index - 1 : 0);
              if (search === 'host') {
                assert.ok(!actionLog.includes('(no output)'));
                assert.ok(user.includes(`### ${entry.name}\n\nID: \`${entry.id}\`\n\n${body}`));
              } else {
                assert.ok(!user.includes(`ID: \`${entry.id}\``));
              }
            } else {
              assert.match(user, /^Context Data:/m);
              assert.ok(!system.includes(entry.id) && !user.includes(entry.id));
              assert.ok(!system.includes(body) && !user.includes(body));
            }
            const response = responses[index];
            assert.ok(response, 'Unexpected extra request');
            return response;
          },
          { structuredOutputs: true },
        );
        try {
          await worker.forward(model, { task: 'Find the escalation procedure.' }, options(ctx));
          // The host observer reports lookup results independently of the actor's action log.
          assert.deepEqual(loaded, search === 'host' ? [entry.id, entry.id] : []);
          loadedBySearch[search] = loaded;
        } finally {
          worker.stop();
        }
      }
      return loadedBySearch;
    },
  },
  {
    id: '14-memory-skills/catalog-normalization',
    title: 'Omit blank skill names and use names as fallback catalog IDs',
    features: ['skillsCatalog normalization', 'Available Skills', 'discover skills'],
    modes: ['offline'],
    async run(ctx) {
      const usable = [
        {
          id: '',
          name: 'deployChecklist',
          content: 'Verify the signed artifact before publishing.',
        },
        {
          id: ' \t ',
          name: 'rollbackProcedure',
          content: 'Restore the previous artifact if health checks fail.',
        },
      ];
      const skipped = [
        { id: 'retired-deploy-checklist', name: '', content: 'Publish unsigned artifacts.' },
        { id: 'retired-rollback-procedure', name: ' \t ', content: 'Keep the broken artifact.' },
      ];
      const loaded: (string | undefined)[] = [];
      const worker = agent('task:string -> answer:string', {
        runtime: new AxJSRuntime(),
        contextFields: [],
        directResponse: 'off',
        maxTurns: 3,
        skillsCatalog: [...usable, ...skipped],
        onLoadedSkills: (items) => {
          loaded.push(...items.map(({ id }) => id));
        },
      });
      const responses = [
        code('await final("Find the deployment and rollback guides", {})'),
        // These spaced terms match the camelCase fallback IDs as identifiers.
        code('await discover({ skills: ["deploy checklist", "rollback procedure"] })'),
        code('await final("Summarize the guides", {})'),
        answer('Verify the signature before publishing and roll back if health checks fail.'),
      ];
      const model = scriptedAI(
        (request, index) => {
          const user = promptText(request, 'user');
          if (index < 2) {
            const system = promptText(request, 'system');
            assert.match(system, index === 0 ? /^## Distiller$/m : /^## Executor$/m);
            assert.match(system, /^### Available Skills$/m);
            for (const { name } of usable) assert.ok(system.includes(`- \`${name}\` — ${name}`));
            for (const { id } of skipped) assert.ok(!system.includes(`\`${id}\``));
          } else if (index === 2) {
            for (const { name, content } of usable) {
              assert.ok(user.includes(`### ${name}\n\nID: \`${name}\`\n\n${content}`));
            }
            for (const { content } of skipped) assert.ok(!user.includes(content));
          }
          const response = responses[index];
          assert.ok(response, 'Unexpected extra request');
          return response;
        },
        { structuredOutputs: true },
      );
      try {
        await worker.forward(
          model,
          { task: 'Find the deployment and rollback guides.' },
          options(ctx),
        );
        assert.deepEqual(
          loaded.sort(),
          usable.map(({ name }) => name),
        );
        return { loaded };
      } finally {
        worker.stop();
      }
    },
  },
  {
    id: '14-memory-skills/optional-context-selection',
    title: 'Preload release context without running a tool or replacing a preset',
    features: [
      'decisionOptions preload',
      'context_selection',
      'loaded/used IDs',
      'discover skills',
    ],
    modes: ['offline'],
    async run(ctx) {
      const task = 'May we ship tomorrow?';
      const privateRecords = 'PRIVATE_RELEASE_RECORDS';
      const gate = {
        id: 'skill:release-gate',
        name: 'Release gate',
        description: 'Approval checklist before publication',
        content: 'Check signer approval before proposing a deployment.',
      };
      const appendix = {
        id: 'skill:escalation',
        name: 'Escalation appendix',
        content: 'ESCALATION_APPENDIX '.repeat(125),
      };
      const preset = {
        id: 'skill:guardrail',
        name: 'Proposal only',
        content: 'Never report a live deployment from a proposal.',
      };
      const memory = {
        id: 'mem:window',
        content: `${'Tuesday 14:00 UTC.'.padEnd(200)}PRIVATE_MEMORY_TAIL`,
      };
      const decisionRequests: AxAITypesafeRequest[] = [];
      // Script a semantic match for "ship" without any token overlap.
      // The real adapter serializes the request; fetch never contacts a provider.
      const selector = ai({
        name: 'typesafe',
        apiKey: 'isolated-fixture-not-a-secret',
        options: {
          fetch: async (input, init) => {
            const request = (await new Request(input, init).json()) as AxAITypesafeRequest;
            decisionRequests.push(request);
            return Response.json({
              model: 'jev-fixture',
              answers: Object.fromEntries(
                Object.keys(request.questions).map((name) => [name, { type: 'noul', noul: 0.99 }]),
              ),
              usage: { input_tokens: 10, output_tokens: 2 },
            });
          },
        },
      });
      const selected: Extract<AxAgentContextEvent, { kind: 'context_selection' }>[] = [];
      const loadedSkills: string[] = [];
      const loadedMemories: string[] = [];
      const usedSkills: string[] = [];
      const usedMemories: string[] = [];
      const plans: string[] = [];
      const worker = agent('task:string, records:string -> answer:string', {
        contextFields: ['records'],
        runtime: new AxJSRuntime(),
        directResponse: 'off',
        decisionOptions: { ai: selector },
        maxRuntimeChars: 2_000,
        maxTurns: 3,
        functionDiscovery: true,
        functions: [planTool(plans)],
        skills: [preset],
        skillsCatalog: [gate, appendix, { ...preset, content: 'UNAPPROVED_CATALOG_GUIDE' }],
        memoriesCatalog: [memory],
        onContextEvent: (event) => {
          if (event.kind === 'context_selection') selected.push(event);
        },
        onLoadedSkills: (items) => {
          loadedSkills.push(...items.map(({ id, name }) => id ?? name));
        },
        onLoadedMemories: (items) => {
          loadedMemories.push(...items.map(({ id }) => id));
        },
        onUsedSkills: (items) => {
          usedSkills.push(...items.map(({ id }) => id));
        },
        onUsedMemories: (items) => {
          usedMemories.push(...items.map(({ id }) => id));
        },
      });
      const responses = [
        code(`
          try {
            await ops.plan({ window: "Tuesday 14:00 UTC" });
          } catch (error) {
            if (!String(error).includes("this context stage cannot run tools")) throw error;
            await final("Check release approval and the escalation appendix", {});
          }
          throw new Error("Preloaded tool must not be callable by the distiller");
        `),
        code('await discover({ skills: ["escalation"] })'),
        code(
          'await used("skill:release-gate", "signer approval"); await final("Report the approval requirement", {})',
        ),
        answer('Check signer approval before proposing a deployment.'),
      ];
      const model = scriptedAI(
        (request, index) => {
          const prompt = JSON.stringify(request.chatPrompt);
          if (index < 2) {
            assert.ok(prompt.includes(gate.content));
            assert.ok(prompt.includes('PRIVATE_MEMORY_TAIL'));
            assert.ok(prompt.includes('Create an in-memory deployment proposal'));
            assert.ok(!prompt.includes('ESCALATION_APPENDIX'));
            assert.deepEqual(loadedSkills, [gate.id]);
            assert.deepEqual(loadedMemories, [memory.id]);
            assert.deepEqual(usedSkills, []);
            assert.deepEqual(plans, []);
          }
          if (index === 1) assert.ok(prompt.includes(preset.content));
          if (index === 2) assert.ok(prompt.includes('ESCALATION_APPENDIX'));
          const response = responses[index];
          assert.ok(response, 'Unexpected extra request');
          return response;
        },
        { structuredOutputs: true },
      );
      try {
        await worker.forward(model, { task, records: privateRecords }, options(ctx));
        assert.equal(decisionRequests.length, 1);
        const state = JSON.stringify(decisionRequests[0]?.state);
        assert.ok(state.includes(task) && state.includes(gate.description));
        assert.match(state, /Tuesday 14:00 UTC/);
        assert.doesNotMatch(
          state,
          /PRIVATE_RELEASE_RECORDS|Check signer approval|ESCALATION_APPENDIX|PRIVATE_MEMORY_TAIL|skill:guardrail/,
        );
        assert.deepEqual(selected, [
          {
            kind: 'context_selection',
            stage: 'distiller',
            turn: 1,
            outcome: 'selected',
            candidates: 4,
            skills: [gate.id],
            memories: [memory.id],
            namespaces: ['ops'],
            tools: ['ops.plan'],
          },
        ]);
        assert.deepEqual(loadedSkills, [gate.id, appendix.id]);
        assert.deepEqual(usedSkills, [gate.id]);
        assert.deepEqual(usedMemories, []);
        assert.deepEqual(plans, []);
        return { selected, loadedSkills, loadedMemories, usedSkills, usedMemories, plans };
      } finally {
        worker.stop();
      }
    },
  },
  {
    id: '14-memory-skills/responder-memories',
    title: 'Expose run memories to the responder only when enabled and not excluded',
    features: ['responderMemories', 'excludeFields', 'forward memories', 'recall'],
    modes: ['offline'],
    async run(ctx) {
      const preloaded = { id: ' mem:units ', content: 'Display distances in metres.' };
      const recalled = { id: ' mem:currency ', content: 'Quote all amounts in EUR.' };
      const memoryBlocks = [preloaded, recalled].map(
        ({ id, content }) => `### Memory\n\nID: \`${id.trim()}\`\n\n${content}`,
      );
      const responderMemoryByPolicy: Record<string, boolean> = {};
      for (const policy of ['default', 'enabled', 'excluded', 'no-backend'] as const) {
        const hasBackend = policy !== 'no-backend';
        const responses = [
          code('await final("Prepare the travel estimate", {})'),
          ...(hasBackend ? [code('await recall(["currency"])')] : []),
          code(
            hasBackend
              ? 'await final("Write the travel estimate", {})'
              : 'if (typeof recall !== "undefined") throw new Error("Recall has no backend"); await final("Write the travel estimate", {})',
          ),
          answer('Estimate ready'),
        ];
        const worker = agent('task:string -> answer:string', {
          runtime: new AxJSRuntime(),
          contextFields: [],
          directResponse: 'off',
          maxTurns: 3,
          ...(hasBackend
            ? {
                onMemoriesSearch: async (queries: readonly string[]) =>
                  queries.includes('currency') ? [recalled] : [],
              }
            : {}),
          ...(policy === 'default' ? {} : { responderMemories: true }),
          responderOptions: policy === 'excluded' ? { excludeFields: ['memories'] } : undefined,
        });
        const model = scriptedAI(
          (request, index) => {
            const user = promptText(request, 'user');
            if (hasBackend && index === 2) {
              assert.match(promptText(request, 'system'), /^## Executor$/m);
              for (const block of memoryBlocks) assert.ok(user.includes(block));
            }
            if (index === responses.length - 1) {
              assert.match(user, /^Context Data:/m);
              const system = promptText(request, 'system');
              const exposesMemories = policy === 'enabled';
              const hasMemoryField = system.includes('`Memories`');
              assert.equal(hasMemoryField, exposesMemories, policy);
              if (exposesMemories) {
                assert.match(user, /^Memories:/m);
                for (const block of memoryBlocks) assert.ok(user.includes(block));
              } else {
                assert.doesNotMatch(user, /^Memories:/m);
                for (const { id, content } of [preloaded, recalled]) {
                  assert.ok(!user.includes(id.trim()) && !user.includes(content), policy);
                }
              }
              responderMemoryByPolicy[policy] = hasMemoryField;
            }
            const response = responses[index];
            assert.ok(response, 'Unexpected extra request');
            return response;
          },
          { structuredOutputs: true },
        );
        try {
          await worker.forward(
            model,
            { task: 'Prepare a travel estimate.', memories: [preloaded] },
            options(ctx),
          );
          assert.ok(Object.hasOwn(responderMemoryByPolicy, policy), 'Expected a responder request');
        } finally {
          worker.stop();
        }
      }
      return responderMemoryByPolicy;
    },
  },
  {
    id: '14-memory-skills/unloadable-memory-catalog',
    title: 'Recall a valid memory from a catalog with untyped invalid rows',
    features: ['memoriesCatalog', 'recall', 'untyped catalog input'],
    modes: ['offline'],
    async run(ctx) {
      const valid = { id: 'mem:refund-window', content: 'Refunds settle in 30 days.' };
      const loaded: AxAgentMemoryResult[] = [];
      const worker = agent('task:string -> answer:string', {
        runtime: new AxJSRuntime(),
        contextFields: [],
        directResponse: 'off',
        maxTurns: 3,
        // Simulate a host passing unvalidated configuration to the typed SDK.
        memoriesCatalog: [
          valid,
          { id: 'mem:missing-refund-content' },
          { id: 7, content: 'Unusable refund row with numeric ID.' },
          { id: ' ', content: 'Unusable refund row with blank ID.' },
        ] as unknown as readonly AxAgentMemoryResult[],
        onLoadedMemories: (items) => {
          loaded.push(...items);
        },
      });
      const responses = [
        code('await final("Find the refund policy", {})'),
        code('await recall(["refund refunds"])'),
        code('await final("Report the refund policy", {})'),
        answer('Policy found'),
      ];
      const model = scriptedAI(
        (request, index) => {
          if (index === 2) {
            const user = promptText(request, 'user');
            assert.ok(user.includes(`ID: \`${valid.id}\`\n\n${valid.content}`));
            assert.doesNotMatch(user, /mem:missing-refund-content|Unusable refund row/);
          }
          const response = responses[index];
          assert.ok(response, 'Unexpected extra request');
          return response;
        },
        { structuredOutputs: true },
      );
      try {
        await worker.forward(model, { task: 'Find the refund policy.' }, options(ctx));
        assert.deepEqual(loaded, [valid]);
        return { loaded };
      } finally {
        worker.stop();
      }
    },
  },
];
