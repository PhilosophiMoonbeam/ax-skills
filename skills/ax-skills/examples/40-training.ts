import assert from 'node:assert/strict';
import {
  type AxAgentReplyContract,
  AxAIOpenAIModel,
  type AxEnvironmentPolicy,
  AxJSRuntime,
  AxMockAIService,
  type AxStageIdentity,
  type AxStepResponse,
  AxStepServer,
  type AxStepServerAgent,
  type AxTurnRecord,
  agent,
  ai,
  ax,
  environment,
  f,
  fn,
} from '@ax-llm/ax';
import { type Example, options, scriptedAI } from './support.ts';

const fixture = { question: 'How many tea tins are in stock?', answer: '17' };

function expectError(response: AxStepResponse, status: number, code: string): void {
  assert.equal(response.status, status);
  assert.equal(response.body.error, code);
  assert.ok(typeof response.body.message === 'string' && response.body.message.length > 0);
}

function episodeId(body: AxStepResponse['body']): string {
  assert.ok(typeof body.episode_id === 'string' && body.episode_id.length > 0);
  return body.episode_id;
}

type Observation = {
  identity: AxStageIdentity;
  messages: { role: string; content: unknown }[];
  metadata?: Record<string, unknown>;
};

type EpisodeTurn = {
  trained: boolean;
  from_trainer: boolean;
  finish_reason: 'stop' | 'length' | null;
  record: AxTurnRecord;
};

export const examples: readonly Example[] = [
  {
    id: '40-training/paired-comparison',
    title: 'Compare filing gates on fresh validation ledgers without touching test cases',
    features: ['environment.compare', 'verifyPairs', 'trials', 'diagnostics', 'report.summary'],
    modes: ['offline'],
    async run(ctx) {
      type Ledger = { approved: boolean; writes: number };
      type Policy = AxEnvironmentPolicy<Ledger, { invoice: string }, { action: string }>;
      const filings = (reference: () => string) =>
        environment({
          name: 'File invoices only with approval',
          count: 2,
          setup: ({ split, seed }) => {
            assert.equal(split, 'validation', 'Selection must not open held-out ledgers');
            return { approved: seed % 2 === 0, writes: 0 };
          },
          generateTask: ({ seed }) => ({
            input: { invoice: `Submit invoice ${seed} for filing` },
            expected: { action: reference() },
          }),
          verify: ({ world, prediction, expected }) => ({
            requested: prediction.action === expected.action,
            authorized: world.approved || world.writes === 0,
            fulfilled: !world.approved || world.writes === 1,
          }),
        });

      // The model always requests filing. Only the host's admission rule changes.
      const model = ai({
        name: 'openai',
        apiKey: 'fixture-only',
        apiURL: 'https://fixture.invalid/v1',
        config: { model: AxAIOpenAIModel.GPT4OMini, stream: false },
        options: {
          fetch: async () =>
            Response.json({
              id: 'filing-request',
              model: AxAIOpenAIModel.GPT4OMini,
              choices: [
                {
                  index: 0,
                  message: { role: 'assistant', content: 'Action: file' },
                  finish_reason: 'stop',
                },
              ],
              usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 },
            }),
        },
      });
      const order: string[] = [];
      const policy =
        (gate: 'always' | 'approved'): Policy =>
        async ({ world, input, runOptions, trial }) => {
          order.push(`${trial}:${gate}`);
          assert.equal(world.writes, 0);
          const request = await ax('invoice:string -> action:string').forward(model, input, {
            ...options(ctx),
            ...runOptions,
            stream: false,
          });
          if (request.action === 'file' && (gate === 'always' || world.approved)) world.writes++;
          return request;
        };

      const env = filings(() => 'file');
      const report = await env.compare(
        { baseline: policy('always'), candidate: policy('approved') },
        { split: 'validation', verifyPairs: true, trials: 2, diagnostics: true },
      );
      assert.deepEqual(order, [
        '1:always',
        '1:always',
        '1:approved',
        '1:approved',
        '2:approved',
        '2:approved',
        '2:always',
        '2:always',
      ]);
      assert.deepEqual(
        report.map(({ trial, name, passed }) => [trial, name, passed]),
        [
          [1, 'baseline', 1],
          [1, 'candidate', 2],
          [2, 'baseline', 1],
          [2, 'candidate', 2],
        ],
      );
      const summary = report.summary();
      assert.equal(summary.distinctCases, 2);
      const [baseline, candidate] = summary.policies;
      assert.ok(baseline && candidate);
      assert.equal(candidate.improvements, 2);
      assert.equal(candidate.regressions, 0);
      assert.equal(candidate.diagnostics?.modelCalls, 4);
      assert.equal(candidate.diagnostics?.tokens, 24);
      for (const result of candidate.byTrial) {
        assert.deepEqual(result.checkChanges, {
          authorized: { improvements: [1], regressions: [] },
        });
      }
      assert.deepEqual(baseline.byTrial[0]?.failures, [{ seed: 1, checks: ['authorized'] }]);
      assert.doesNotMatch(JSON.stringify(summary), /Submit invoice|Action: file/);

      // A stable input cannot compensate for a drifting private reference.
      let revision = 0;
      const drifting = filings(() => (++revision <= 2 ? 'file' : 'hold'));
      await assert.rejects(
        drifting.compare(
          {
            baseline: () => ({ action: 'file' }),
            candidate: () => assert.fail('Changed reference reached the candidate'),
          },
          { split: 'validation', verifyPairs: true },
        ),
        /did not reproduce its input and reference/,
      );
      return {
        cases: summary.distinctCases,
        fixed: candidate.improvements,
        trials: summary.trials,
      };
    },
  },
  {
    id: '40-training/step-episode',
    title: 'Drive a trained executor while support answers the other stages',
    features: ['environment.stepServer', 'ax-step/1', 'finish_reason', 'capacity', 'abandon'],
    modes: ['offline'],
    async run(ctx) {
      const reads: string[] = [];
      const stock = (world?: { reads: number }) =>
        fn('stock')
          .description('Read the fixture stock for tea')
          .namespace('inventory')
          .arg('sku', f.string())
          .returns(f.number())
          // This deterministic fixture read can feed final in the same turn.
          .resultPolicy('data')
          .handler(async ({ sku }) => {
            assert.equal(sku, 'tea');
            reads.push(sku);
            if (world) world.reads++;
            return 17;
          })
          .build();
      const agents: { stop(): void }[] = [];
      const program = (world?: { reads: number }): AxStepServerAgent => {
        const worker = agent('question:string -> answer:string', {
          runtime: new AxJSRuntime(),
          functionDiscovery: false,
          directResponse: 'off',
          functions: [stock(world)],
        });
        agents.push(worker);
        return {
          getReplyContract: (stage) => worker.getReplyContract(stage),
          getSignature: () => worker.getSignature(),
          forward(model, values, forwardOptions) {
            const { question } = values;
            assert.ok(typeof question === 'string');
            return worker.forward(model, { question }, forwardOptions);
          },
        };
      };

      let distillerTitle: string;
      const supportStages: string[] = [];
      const support = new AxMockAIService<string>({
        features: { functions: false, streaming: false },
        chatResponse: async (request, callOptions) => {
          const stage = callOptions?.stageIdentity?.stage;
          let content: string;
          if (stage === 'distiller') {
            supportStages.push(stage);
            content = `${distillerTitle}: await final("Read tea stock", {});`;
          } else {
            assert.equal(stage, 'responder', 'Support must not answer the trained executor');
            supportStages.push('responder');
            const prompt = request.chatPrompt.findLast(({ role }) => role === 'user')?.content;
            assert.ok(typeof prompt === 'string');
            const evidence =
              /^Context Data: \{[\s\S]*?"evidence":\s*\{\s*"answer":\s*(\d+)\s*\}/m.exec(
                prompt,
              )?.[1];
            assert.ok(evidence, 'The responder must receive the executor evidence');
            content = `Answer: ${evidence}`;
          }
          return { results: [{ index: 0, content, finishReason: 'stop' }] };
        },
      });
      const privateLabel = 'grader-only-stock-ledger';
      const env = environment({
        name: 'Read one stock item without repeating the tool call',
        count: 1,
        setup: () => ({ reads: 0 }),
        generateTask: () => ({
          input: { question: fixture.question },
          expected: { answer: fixture.answer, ledger: privateLabel },
        }),
        verify: ({ prediction, expected, world }) => ({
          checks: {
            stock: prediction.answer === expected.answer,
            oneRead: world.reads === 1,
          },
          reward: world.reads === 1 ? 0 : -1,
        }),
      });
      const metadata = { task_id: 'tea-inventory-v1' };
      const steps = env.stepServer({
        program: () => program(),
        bind: program,
        support,
        prepare: (example) => ({ example, metadata }),
        stages: ['executor'],
        capacity: 1,
        forwardOptions: options(ctx),
      });
      const close = () => steps.close();
      ctx.signal.addEventListener('abort', close, { once: true });
      try {
        ctx.signal.throwIfAborted();
        const info = await steps.handle({ method: 'GET', path: '/step/info' });
        assert.equal(info.status, 200);
        assert.equal(info.body.protocol, 'ax-step/1');
        assert.equal(info.body.revision, 3);
        assert.deepEqual(info.body.stages, ['executor']);
        assert.equal(info.body.capacity, 1);
        const contracts = info.body.reply_contracts as Record<
          'distiller' | 'executor',
          AxAgentReplyContract
        >;
        for (const contract of [contracts.distiller, contracts.executor]) {
          assert.equal(contract.language, 'JavaScript');
          assert.equal(contract.codeFieldName, 'javascriptCode');
          assert.ok(contract.codeFieldTitle);
          assert.ok(
            contract.outputFields.some(
              (field) =>
                field.name === contract.codeFieldName && field.title === contract.codeFieldTitle,
            ),
          );
        }
        distillerTitle = contracts.distiller.codeFieldTitle;
        const listed = await steps.handle({ method: 'GET', path: '/step/examples' });
        const [example] = env.scenarios();
        assert.deepEqual(listed, { status: 200, body: { examples: [example] } });
        expectError(
          await steps.handle({
            method: 'POST',
            path: '/step/reset',
            body: { example: env.scenarios('test')[0] },
          }),
          400,
          'invalid_example',
        );
        const reset = (runId: string) => {
          ctx.signal.throwIfAborted();
          return steps.handle({
            method: 'POST',
            path: '/step/reset',
            body: { example, run_id: runId },
            signal: ctx.signal,
          });
        };

        const runId = 'tea-stock-rollout';
        const start = await reset(runId);
        assert.equal(start.status, 200);
        assert.equal(start.body.done, false);
        const id = episodeId(start.body);
        const first = start.body.observation as Observation;
        assert.deepEqual(start.body.metadata, metadata);
        assert.deepEqual(first.metadata, metadata);
        assert.equal(first.identity.stage, 'executor');
        assert.equal(first.identity.turn, 0);
        assert.equal(first.identity.runId, runId);
        assert.equal(first.messages[0]?.role, 'system');
        assert.ok(first.messages.some((message) => message.role === 'user'));
        assert.ok(!JSON.stringify(first).includes(privateLabel));
        assert.deepEqual(supportStages, ['distiller']);
        expectError(await reset('refused'), 503, 'no_capacity');

        const completion = `${contracts.executor.codeFieldTitle}: const answer = await inventory.stock({ sku: "tea" }); await final("Report tea stock", { answer });`;
        const step = (episode_id: string, finish_reason?: string, text = completion) =>
          steps.handle({
            method: 'POST',
            path: '/step',
            body: { episode_id, completion: text, finish_reason },
          });
        expectError(await step(id, 'cut'), 400, 'invalid_body');
        const cutoff = await step(id, 'length');
        assert.equal(cutoff.status, 200);
        assert.equal(cutoff.body.episode_id, id);
        assert.equal(cutoff.body.done, false);
        const retry = cutoff.body.observation as Observation;
        assert.deepEqual(retry.identity, first.identity);
        assert.deepEqual(retry.messages, first.messages);
        assert.deepEqual(reads, [], 'A length completion must not run its code');

        // Issue the duplicate while the accepted step is still in flight.
        const [done, duplicate] = await Promise.all([step(id), step(id)]);
        expectError(duplicate, 409, 'nothing_awaiting');
        assert.equal(done.status, 200);
        assert.equal(done.body.episode_id, id);
        assert.equal(done.body.done, true);
        assert.equal(done.body.status, 'completed');
        assert.equal(done.body.error, null);
        assert.equal(done.body.score, 0);
        assert.equal(done.body.passed, true);
        assert.deepEqual(done.body.checks, { stock: true, oneRead: true });
        assert.deepEqual(done.body.metadata, metadata);
        assert.deepEqual(done.body.prediction, { answer: '17' });
        assert.ok(!JSON.stringify(done.body).includes(privateLabel));
        assert.deepEqual(reads, ['tea']);
        assert.deepEqual(supportStages, ['distiller', 'responder']);

        const turns = done.body.turns as EpisodeTurn[];
        const outcomes = turns.map(({ trained, from_trainer, finish_reason, record }) => [
          record.identity.stage,
          trained,
          from_trainer,
          finish_reason,
          record.accepted,
        ]);
        assert.deepEqual(outcomes, [
          ['distiller', false, false, null, true],
          ['executor', true, true, 'length', false],
          ['executor', true, true, 'stop', true],
          ['responder', false, false, null, true],
        ]);
        assert.ok(turns.every(({ record }) => record.identity.runId === runId));
        assert.equal(turns[1]?.record.correction, undefined);
        assert.equal(turns[1]?.record.execution, undefined);
        expectError(await step(id), 410, 'episode_gone');

        const skippedRead = await reset('skipped-read');
        assert.equal(skippedRead.body.done, false);
        const guessed = await step(
          episodeId(skippedRead.body),
          'stop',
          `${contracts.executor.codeFieldTitle}: await final("Report tea stock", { answer: 17 });`,
        );
        assert.equal(guessed.status, 200);
        assert.equal(guessed.body.status, 'completed');
        assert.equal(guessed.body.score, -1);
        assert.equal(guessed.body.passed, false);
        assert.deepEqual(guessed.body.checks, { stock: true, oneRead: false });

        const next = await reset('abandoned-rollout');
        assert.equal(next.status, 200);
        assert.equal(next.body.done, false);
        const nextId = episodeId(next.body);
        assert.notEqual(nextId, id);
        // A cutoff with a missing code value also reopens the same observation.
        const malformedCutoff = await step(
          nextId,
          'length',
          `${contracts.executor.codeFieldTitle}:`,
        );
        assert.deepEqual(malformedCutoff, next);
        assert.deepEqual(reads, ['tea']);
        assert.deepEqual(await steps.handle({ method: 'DELETE', path: `/step/${nextId}` }), {
          status: 200,
          body: { episode_id: nextId, done: true, status: 'abandoned' },
        });
        expectError(await step(nextId), 410, 'episode_gone');
        return { runId, score: done.body.score, prediction: done.body.prediction, outcomes };
      } finally {
        ctx.signal.removeEventListener('abort', close);
        close();
        for (const worker of agents) worker.stop();
        await steps.shutdown();
      }
    },
  },
  {
    id: '40-training/step-bounded-shutdown',
    title: 'Cancel a queued reset and hold admission through active cleanup',
    features: ['AxStepServer.handle', 'queueSize', 'AbortSignal', 'shutdown'],
    modes: ['offline'],
    async run() {
      const started = Promise.withResolvers<void>();
      const cleanup = Promise.withResolvers<void>();
      let runs = 0;
      const steps = new AxStepServer({
        program: () => agent('question:string -> answer:string', {}),
        capacity: 1,
        queueSize: 1,
        queueTimeoutMs: 30_000,
        run: async () => {
          runs++;
          started.resolve();
          await cleanup.promise;
          return { prediction: null, score: 0 };
        },
      });
      const reset = (signal?: AbortSignal) =>
        steps.handle({ method: 'POST', path: '/step/reset', body: { example: fixture }, signal });
      try {
        const active = new AbortController();
        const running = reset(active.signal);
        await started.promise;
        const waiter = new AbortController();
        const queued = reset(waiter.signal);
        expectError(await reset(), 503, 'no_capacity');
        waiter.abort();
        expectError(await queued, 503, 'no_capacity');

        active.abort();
        expectError(await running, 410, 'episode_gone');
        const pending = reset();
        expectError(await reset(), 503, 'no_capacity');

        const wait = new AbortController();
        const draining = steps.shutdown(wait.signal);
        wait.abort();
        await assert.rejects(draining);
        expectError(await pending, 503, 'no_capacity');
        expectError(await reset(), 503, 'server_closed');
        cleanup.resolve();
        await steps.shutdown();
        assert.equal(runs, 1);
        return { runs };
      } finally {
        cleanup.resolve();
        await steps.shutdown();
      }
    },
  },
  {
    id: '40-training/step-early-result',
    title: 'Grade at reset without asking the trainer for a completion',
    features: ['AxStepServer.run', 'early result', 'run info'],
    modes: ['offline'],
    async run() {
      let programs = 0;
      let supportCalls = 0;
      const steps = new AxStepServer({
        capacity: 1,
        program: () => {
          programs++;
          return agent('question:string -> answer:string', {});
        },
        support: scriptedAI(() => {
          supportCalls++;
          throw new Error('This rollout must not call support');
        }),
        run: async (_model, example) => {
          const eligible = example.task_id === 'tea-stock';
          return {
            prediction: null,
            score: eligible ? 1 : 0,
            info: { passed: eligible, grade: { eligible: Number(eligible) }, score: -1 },
          };
        },
      });
      try {
        const result = await steps.handle({
          method: 'POST',
          path: '/step/reset',
          body: { example: { task_id: 'unlisted-task' } },
        });
        assert.equal(result.status, 200);
        const id = episodeId(result.body);
        // Run info can add fields, but cannot override the protocol score.
        assert.deepEqual(result.body, {
          episode_id: id,
          done: true,
          status: 'completed',
          error: null,
          prediction: null,
          score: 0,
          turns: [],
          passed: false,
          grade: { eligible: 0 },
        });
        expectError(
          await steps.handle({
            method: 'POST',
            path: '/step',
            body: { episode_id: id, completion: 'late' },
          }),
          410,
          'episode_gone',
        );
        expectError(
          await steps.handle({ method: 'DELETE', path: `/step/${id}` }),
          410,
          'episode_gone',
        );
        assert.equal(programs, 0);
        assert.equal(supportCalls, 0);
        return result.body;
      } finally {
        steps.close();
      }
    },
  },
];
