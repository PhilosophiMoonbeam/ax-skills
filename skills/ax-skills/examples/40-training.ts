import assert from 'node:assert/strict';
import {
  type AxAgentReplyContract,
  AxJSRuntime,
  AxMockAIService,
  type AxStageIdentity,
  type AxStepResponse,
  AxStepServer,
  type AxStepServerAgent,
  type AxTurnRecord,
  agent,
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
};

type EpisodeTurn = {
  trained: boolean;
  from_trainer: boolean;
  finish_reason: 'stop' | 'length' | null;
  record: AxTurnRecord;
};

export const examples: readonly Example[] = [
  {
    id: '40-training/step-episode',
    title: 'Drive a trained executor while support answers the other stages',
    features: ['AxStepServer.handle', 'ax-step/1', 'finish_reason', 'capacity', 'abandon'],
    modes: ['offline'],
    async run(ctx) {
      const reads: string[] = [];
      const stock = fn('stock')
        .description('Read the fixture stock for tea')
        .namespace('inventory')
        .arg('sku', f.string())
        .returns(f.number())
        // This deterministic fixture read can feed final in the same turn.
        .resultPolicy('data')
        .handler(async ({ sku }) => {
          assert.equal(sku, 'tea');
          reads.push(sku);
          return 17;
        })
        .build();
      const forwardRuns: Promise<unknown>[] = [];
      const agents: { stop(): void }[] = [];
      const program = (): AxStepServerAgent => {
        const worker = agent('question:string -> answer:string', {
          runtime: new AxJSRuntime(),
          functionDiscovery: false,
          directResponse: 'off',
          functions: [stock],
        });
        agents.push(worker);
        return {
          getReplyContract: (stage) => worker.getReplyContract(stage),
          getSignature: () => worker.getSignature(),
          forward(model, values, forwardOptions) {
            const { question } = values;
            assert.ok(typeof question === 'string');
            // Keep the real forward promise so cleanup can wait for its runtime session.
            const pending = worker.forward(model, { question }, forwardOptions);
            forwardRuns.push(pending);
            return pending;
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
      const steps = new AxStepServer({
        program,
        support,
        stages: ['executor'],
        capacity: 1,
        examples: [fixture],
        forwardOptions: options(ctx),
        metric: ({ prediction, example }) => {
          if (prediction === null || typeof prediction !== 'object' || !('answer' in prediction)) {
            return 0;
          }
          return prediction.answer === example.answer ? 1 : 0;
        },
      });
      const close = () => steps.close();
      ctx.signal.addEventListener('abort', close, { once: true });
      try {
        ctx.signal.throwIfAborted();
        const info = await steps.handle({ method: 'GET', path: '/step/info' });
        assert.equal(info.status, 200);
        assert.equal(info.body.protocol, 'ax-step/1');
        assert.equal(info.body.revision, 2);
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
        assert.deepEqual(listed, { status: 200, body: { examples: [fixture] } });
        const [example] = listed.body.examples as (typeof fixture)[];
        const reset = (runId: string) => {
          ctx.signal.throwIfAborted();
          return steps.handle({
            method: 'POST',
            path: '/step/reset',
            body: { example, run_id: runId },
          });
        };

        const runId = 'tea-stock-rollout';
        const start = await reset(runId);
        assert.equal(start.status, 200);
        assert.equal(start.body.done, false);
        const id = episodeId(start.body);
        const first = start.body.observation as Observation;
        assert.equal(first.identity.stage, 'executor');
        assert.equal(first.identity.turn, 0);
        assert.equal(first.identity.runId, runId);
        assert.equal(first.messages[0]?.role, 'system');
        assert.ok(first.messages.some((message) => message.role === 'user'));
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
        assert.equal(done.body.score, 1);
        assert.deepEqual(done.body.prediction, { answer: '17' });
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
        await Promise.allSettled(forwardRuns);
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
