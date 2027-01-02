import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import {
  AxAIAnthropicModel,
  AxAIDeepSeekModel,
  AxAIGoogleGeminiEmbedModel,
  AxAIGoogleGeminiModel,
  AxAIMetaModel,
  AxAIOpenAI,
  AxAIOpenAIEmbedModel,
  AxAIOpenAIModel,
  AxAIServiceAbortedError,
  AxAIServiceAuthenticationError,
  AxAIServiceResponseError,
  AxAIServiceStatusError,
  type AxChatRequest,
  type AxChatResponse,
  type AxContextCacheRegistryEntry,
  AxTokenLimitError,
  ai,
  ax,
  axAIOpenAIBestConfig,
  axAIOpenAICreativeConfig,
  axAIOpenAIFastConfig,
  axAIProfiles,
  axGetAIProfile,
  axGetSupportedAIModels,
  f,
} from '@ax-llm/ax';
import { type Example, options, scriptedAI } from './support.ts';

// Transport fixtures below contain deterministic provider responses, not model-quality evidence.
// No fetch escapes these fixtures; real credentials are owned by the CLI's environment setup.
type Wire = Record<string, unknown>;
function wireObject(value: unknown): Wire {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value));
  return value as Wire;
}
function body(init?: RequestInit): Wire {
  assert.equal(typeof init?.body, 'string');
  return wireObject(JSON.parse(String(init?.body)));
}
function completed(value: AxChatResponse | ReadableStream<AxChatResponse>): AxChatResponse {
  assert.ok(
    !(value instanceof ReadableStream),
    'This task requires a completed, non-streaming response',
  );
  return value;
}
function chatResponse(content = 'Answer: 4', extra: Wire = {}): Response {
  return Response.json({
    id: 'fixture-chat',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 },
    ...extra,
  });
}
const prompt: AxChatRequest['chatPrompt'] = [{ role: 'user', content: 'What is 2 + 2?' }];
const tool = {
  name: 'lookupPolicy',
  description: 'Read the refund policy',
  parameters: { type: 'object' as const, properties: {} },
};

export const examples: readonly Example[] = [
  {
    id: '04-providers/custom-thinking-levels',
    title: 'Customize legacy token budgets separately from adaptive thinking effort',
    features: [
      'thinkingTokenBudgetLevels',
      'effortLevelMapping',
      'legacy budget tokens',
      'adaptive thinking',
    ],
    modes: ['offline'],
    async run(ctx) {
      const requests: Wire[] = [];
      const fixture: typeof fetch = async (_url, init) => {
        requests.push(body(init));
        return Response.json({
          id: 'owned-thinking',
          type: 'message',
          role: 'assistant',
          content: [{ type: 'text', text: '4' }],
          stop_reason: 'end_turn',
          usage: { input_tokens: 8, output_tokens: 1 },
        });
      };
      const levels = { minimal: 2048, low: 8000, medium: 16000, high: 25000, highest: 40000 };
      const effort = {
        minimal: 'low',
        low: 'medium',
        medium: 'high',
        high: 'high',
        highest: 'max',
      } as const;
      for (const model of [AxAIAnthropicModel.Claude45Opus, AxAIAnthropicModel.Claude48Opus]) {
        const service = ai({
          name: 'anthropic',
          apiKey: 'fixture-only',
          config: { model, thinkingTokenBudgetLevels: levels, effortLevelMapping: effort },
          options: { fetch: fixture },
        });
        const response = completed(
          await service.chat(
            { chatPrompt: prompt, modelConfig: { maxTokens: 20000 } },
            {
              stream: false,
              thinkingTokenBudget: 'medium',
              showThoughts: false,
              abortSignal: ctx.signal,
            },
          ),
        );
        assert.equal(response.results[0]?.content, '4');
      }
      assert.equal(requests.length, 2);
      assert.deepEqual(requests[0]?.thinking, { type: 'enabled', budget_tokens: 16000 });
      assert.deepEqual(requests[1]?.thinking, { type: 'adaptive', display: 'omitted' });
      for (const request of requests) assert.equal((request.output_config as Wire)?.effort, 'high');
      assert.equal(requests[0]?.max_tokens, 20000);
      return {
        legacyBudgetTokens: 16000,
        adaptiveUsesNumericBudget: false,
        mappedEffort: 'high',
        boundary:
          'Actual adapter mapping with scripted responses. Adaptive models use effort, not the custom numeric budget; hidden thoughts do not disable thinking or establish lower billing.',
      };
    },
  },
  {
    id: '04-providers/generated-image',
    title: 'Receive a generated image asset through native Meta Responses chat',
    features: [
      'Meta Muse Image',
      'image generation',
      'AxChatImageOutput',
      'stateless image replay',
    ],
    modes: ['offline'],
    async run(ctx) {
      const png =
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGOoBwAAgQCA05RTSgAAAABJRU5ErkJggg==';
      const requests: Wire[] = [];
      const service = ai({
        name: 'meta',
        apiKey: 'fixture-only',
        config: { model: AxAIMetaModel.MuseImage10, imageGeneration: { outputFormat: 'png' } },
        options: {
          fetch: async (_url, init) => {
            requests.push(body(init));
            return Response.json({
              id: `owned-image-${requests.length}`,
              status: 'completed',
              output: [
                {
                  type: 'image_generation_call',
                  id: 'image-asset-1',
                  status: 'completed',
                  result: png,
                },
              ],
              usage: { input_tokens: 8, output_tokens: 2, total_tokens: 10 },
            });
          },
        },
      });
      const first = completed(
        await service.chat(
          {
            chatPrompt: [
              { role: 'user', content: 'Create a small plain icon for an owned demonstration.' },
            ],
          },
          { stream: false, abortSignal: ctx.signal },
        ),
      );
      const images = first.results.flatMap((result) => result.images ?? []);
      assert.equal(images.length, 1);
      assert.equal(images[0]?.id, 'image-asset-1');
      assert.equal(images[0]?.mimeType, 'image/png');
      assert.equal(images[0]?.data, png);
      assert.deepEqual(
        Buffer.from(png, 'base64').subarray(0, 8),
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      );
      await service.chat(
        {
          chatPrompt: [
            { role: 'user', content: 'Create an icon.' },
            { role: 'assistant', images },
            { role: 'user', content: 'Keep the earlier asset as conversation context.' },
          ],
        },
        { stream: false, abortSignal: ctx.signal },
      );
      const replay = requests[1]?.input;
      assert(Array.isArray(replay));
      assert(
        replay.some(
          (item) =>
            item.type === 'image_generation_call' &&
            item.id === 'image-asset-1' &&
            item.result === null,
        ),
      );
      await assert.rejects(() =>
        service.chat({ chatPrompt: prompt, functions: [tool] }, { stream: false }),
      );
      assert.equal(
        requests.length,
        2,
        'Image models reject ordinary function tools before transport',
      );
      return {
        mimeType: images[0]?.mimeType,
        imageId: images[0]?.id,
        decodedBytes: Buffer.from(png, 'base64').length,
        replayUsesOpaqueId: true,
        ordinaryToolsRejected: true,
        boundary:
          'The real Responses adapter normalizes an explicitly scripted valid PNG and its replay ID. Hosts must decode and validate untrusted assets before use; SDK normalization is not image validation. This is not live image synthesis, artistic quality, or a bounding-box decision.',
      };
    },
  },
  {
    id: '04-providers/raw-chat-stream-choice',
    title: 'Decode cross-realm SSE chunks or request a completed chat response',
    features: ['chat', 'streaming default', 'stream false', 'cross-realm ArrayBuffer'],
    modes: ['offline'],
    async run(ctx) {
      const modes: boolean[] = [];
      // Use Chat Completions directly: the factory routes Luna to Responses.
      const service = new AxAIOpenAI({
        apiKey: 'fixture-only',
        config: { model: AxAIOpenAIModel.GPT6Luna },
        options: {
          fetch: async (_url, init) => {
            const streaming = body(init).stream === true;
            modes.push(streaming);
            if (!streaming) return chatResponse('Four.');
            const chunk = {
              id: 'owned-chat',
              choices: [{ index: 0, delta: { content: '2 + 2 → 4' }, finish_reason: 'stop' }],
            };
            const sse = `data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`;
            const bytes = new TextEncoder().encode(sse);
            // Split → (E2 86 92) across three chunks. Only the middle byte comes from the VM.
            const arrow = bytes.indexOf(0xe2);
            assert.notEqual(arrow, -1);
            const middle = runInNewContext('new Uint8Array([0x86]).buffer') as ArrayBuffer;
            assert.ok(!(middle instanceof ArrayBuffer));
            const stream = new ReadableStream<Uint8Array | ArrayBuffer>({
              start(controller) {
                controller.enqueue(bytes.subarray(0, arrow + 1));
                controller.enqueue(middle);
                controller.enqueue(bytes.subarray(arrow + 2));
                controller.close();
              },
            });
            return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
          },
        },
      });
      const stream = await service.chat({ chatPrompt: prompt }, { abortSignal: ctx.signal });
      assert(stream instanceof ReadableStream);
      const reader = stream.getReader();
      let text = '';
      try {
        for (;;) {
          const next = await reader.read();
          if (next.done) break;
          text += next.value.results.map((result) => result.content ?? '').join('');
        }
      } finally {
        reader.releaseLock();
      }
      const response = completed(
        await service.chat({ chatPrompt: prompt }, { stream: false, abortSignal: ctx.signal }),
      );
      assert.equal(text, '2 + 2 → 4');
      assert.equal(response.results[0]?.content, 'Four.');
      assert.deepEqual(modes, [true, false]);
      return {
        streamed: text,
        completed: response.results[0]?.content,
        modes,
        boundary:
          'Explicit stream:false gives a completed chat result. The finite transport fixture validates SDK response modes, not provider answer quality.',
      };
    },
  },
  {
    id: '04-providers/openai-stream-error-frames',
    title: 'Classify stream errors and retry only a transient first frame',
    features: ['Chat Completions SSE', 'AxAIServiceStatusError', 'retry boundary'],
    modes: ['offline'],
    async run(ctx) {
      const chunk = (content: string, finish_reason: 'stop' | null) => ({
        id: 'fixture-stream',
        choices: [{ index: 0, delta: { content }, finish_reason }],
      });
      const throttle = {
        error: { type: 'rate_limit_error', code: 'slow_down', message: 'Fixture rate limit' },
      };
      const firstFrameErrors = [
        {
          frame: { error: { type: 'server_error', code: 403, message: 'Fixture permission' } },
          kind: AxAIServiceAuthenticationError,
        },
        {
          frame: { error: { type: 'server_error', code: '404', message: 'Fixture missing' } },
          kind: AxAIServiceStatusError,
          status: 404,
        },
        {
          frame: { error: { type: 'invalid_request_error', code: 'model_not_found' } },
          kind: AxAIServiceStatusError,
          status: 404,
        },
        {
          frame: { error: { type: 'not_found_error', code: 499.5, message: 'Fixture missing' } },
          kind: AxAIServiceStatusError,
          status: 404,
        },
        {
          frame: { error: { code: 400, message: 'Maximum context length exceeded' } },
          kind: AxTokenLimitError,
          status: 400,
        },
        {
          frame: { error: { code: 'unlisted_error', message: 'Fixture unknown' } },
          kind: AxAIServiceResponseError,
        },
      ];
      const frames = [
        [
          {
            error: {
              type: 'invalid_request_error',
              code: 'server_is_overloaded',
              message: 'Fixture overload',
            },
          },
        ],
        [chunk('Recovered.', 'stop')],
        [chunk('Partial.', null), throttle],
        ...firstFrameErrors.map(({ frame }) => [frame]),
        [{ id: 'fixture-stream', choices: [] }, throttle],
      ];
      let attempts = 0;
      const service = ai({
        name: 'openai-compatible',
        apiKey: 'fixture-only',
        apiURL: 'https://fixture.invalid/v1',
        config: { model: 'fixture-chat' },
        options: {
          retry: { maxRetries: 1, initialDelayMs: 1 },
          fetch: async () => {
            const attempt = frames[attempts++];
            assert.ok(attempt, 'No replay after output');
            const sse = attempt.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join('');
            return new Response(`${sse}data: [DONE]\n\n`, {
              headers: { 'content-type': 'text/event-stream' },
            });
          },
        },
      });
      const open = () =>
        service.chat({ chatPrompt: prompt }, { stream: true, abortSignal: ctx.signal });
      const recovered = await open();
      assert.ok(recovered instanceof ReadableStream);
      let text = '';
      for await (const reply of recovered) text += reply.results[0]?.content ?? '';
      assert.equal(text, 'Recovered.');
      assert.equal(attempts, 2);

      const interrupted = await open();
      assert.ok(interrupted instanceof ReadableStream);
      const reader = interrupted.getReader();
      try {
        assert.equal((await reader.read()).value?.results[0]?.content, 'Partial.');
        await assert.rejects(
          () => reader.read(),
          (error: unknown) => {
            assert.ok(error instanceof AxAIServiceStatusError);
            assert.equal(error.status, 429);
            assert.deepEqual(wireObject(error.responseBody).responseBody, throttle);
            return true;
          },
        );
      } finally {
        reader.releaseLock();
      }
      assert.equal(attempts, 3);

      for (const [index, { frame, kind, status }] of firstFrameErrors.entries()) {
        const stream = await open();
        assert.ok(stream instanceof ReadableStream);
        const first = stream.getReader();
        try {
          await assert.rejects(
            () => first.read(),
            (error: unknown) => {
              assert.ok(error instanceof kind);
              if (status !== undefined) {
                assert.ok(error instanceof AxAIServiceStatusError);
                assert.equal(error.status, status);
                assert.deepEqual(wireObject(error.responseBody).responseBody, frame);
              }
              if (error instanceof AxAIServiceResponseError) {
                assert.match(error.message, /Fixture unknown/);
              }
              return true;
            },
          );
        } finally {
          first.releaseLock();
        }
        assert.equal(attempts, 4 + index);
      }

      const metadataFirst = await open();
      assert.ok(metadataFirst instanceof ReadableStream);
      await assert.rejects(
        async () => {
          for await (const reply of metadataFirst) {
            assert.equal(reply.results[0]?.content, undefined);
          }
        },
        { name: 'AxAIServiceStatusError', status: 429 },
      );
      assert.equal(attempts, frames.length);
      return { recovered: text, midStreamStatus: 429, attempts };
    },
  },
  {
    id: '04-providers/workers-ai-tool-call-content',
    title: 'Replay Workers AI tool calls with string content without changing other profiles',
    features: ['cloudflare-workers-ai', 'assistant history', 'tool-call replay'],
    modes: ['offline'],
    async run(ctx) {
      const text = 'Checking the refund policy.';
      const contents = [{}, { content: text }];
      const chatPrompt: AxChatRequest['chatPrompt'] = [
        { role: 'user', content: 'What is the refund policy?' },
        ...contents.flatMap((content, index) => {
          const id = `policy-${index}`;
          return [
            {
              role: 'assistant' as const,
              ...content,
              functionCalls: [
                { id, type: 'function' as const, function: { name: tool.name, params: {} } },
              ],
            },
            { role: 'function' as const, functionId: id, result: '30 days' },
          ];
        }),
      ];
      // Bypass the public type to check rejection at the runtime boundary.
      const nullPrompt = chatPrompt.map((message) =>
        message.role === 'assistant' && message.content === undefined
          ? { ...message, content: null as unknown as string }
          : message,
      );
      for (const name of ['cloudflare-workers-ai', 'openai-compatible'] as const) {
        let requests = 0;
        const service = ai({
          name,
          apiKey: 'fixture-only',
          apiURL: 'https://fixture.invalid/v1',
          config: { model: '@cf/openai/gpt-oss-20b' },
          options: {
            retry: { maxRetries: 0 },
            fetch: async (_url, init) => {
              requests++;
              const { messages } = body(init);
              assert.ok(Array.isArray(messages));
              const assistants = messages.map(wireObject).filter((msg) => msg.role === 'assistant');
              assert.deepEqual(
                assistants,
                contents.map((_, index) => ({
                  role: 'assistant',
                  ...(index === 1
                    ? { content: text }
                    : name === 'cloudflare-workers-ai'
                      ? { content: '' }
                      : {}),
                  tool_calls: [
                    {
                      id: `policy-${index}`,
                      type: 'function',
                      function: { name: tool.name, arguments: '{}' },
                    },
                  ],
                })),
              );
              return chatResponse('Refunds within 30 days.');
            },
          },
        });
        await assert.rejects(
          async () =>
            service.chat(
              { chatPrompt: nullPrompt, functions: [tool] },
              { stream: false, abortSignal: ctx.signal },
            ),
          /Assistant message content must be a string/,
        );
        assert.equal(requests, 0);
        const response = completed(
          await service.chat(
            { chatPrompt, functions: [tool] },
            { stream: false, abortSignal: ctx.signal },
          ),
        );
        assert.equal(requests, 1);
        assert.equal(response.results[0]?.content, 'Refunds within 30 days.');
      }
      return {
        workersAIOmittedContent: '',
        compatibleOmitsContent: true,
        callerNullRejectedBeforeFetch: true,
        preservedContent: text,
        boundary: 'Requests captured through the TypeScript adapters; no live provider calls.',
      };
    },
  },
  {
    id: '04-providers/configured-generation',
    title: 'Use the environment-configured generation service, not a model-name guess',
    features: ['factory', 'environment-credentials', 'generation', 'bounded-options'],
    modes: ['offline', 'live'],
    async run(ctx) {
      // Live: the runner creates ctx.ai from explicit provider/model/key environment variables.
      // Offline: only the model answer is scripted; Ax still builds and parses the signature.
      const service =
        ctx.mode === 'live'
          ? ctx.ai
          : scriptedAI([{ results: [{ index: 0, content: 'Answer: 4', finishReason: 'stop' }] }]);
      const program = ax('question:string -> answer:number');
      const result = await program.forward(
        service,
        { question: 'What is 2 + 2? Return the number.' },
        options(ctx),
      );
      assert.equal(result.answer, 4);
      return {
        answer: result.answer,
        scope:
          ctx.mode === 'live'
            ? 'configured-provider generation'
            : 'scripted model answer; real Ax parsing',
      };
    },
  },
  {
    id: '04-providers/catalog-preset-operation',
    title: 'Check hosted shutdown dates before mapping a model to a preset',
    features: [
      'factory',
      'profile-catalog',
      'model-catalog',
      'deprecatedOn',
      'model-presets',
      'configuration-precedence',
    ],
    modes: ['offline'],
    async run(ctx) {
      const profile = axGetAIProfile('openai');
      assert.ok(axAIProfiles().some((row) => row.id === profile.id));
      const catalog = axGetSupportedAIModels({ type: 'text' });
      const model = AxAIOpenAIModel.GPT6Luna;
      for (const name of ['openai', 'openai-responses']) {
        const provider = catalog.find((row) => row.name === name);
        assert.ok(provider);
        assert.ok(provider.models.some((row) => row.deprecatedOn === '2027-01-14'));
        const selected = provider.models.find((row) => row.name === model);
        assert.ok(selected, 'Missing metadata is not an undated catalog entry');
        assert.equal(selected.deprecatedOn, undefined);
      }
      const rekaCatalog = catalog.find((row) => row.name === 'reka');
      assert.equal(rekaCatalog?.defaultModel, 'reka-edge-2603');
      assert.ok(rekaCatalog?.models.some((row) => row.name === 'reka-flash-3'));
      const reka = ai({
        name: 'reka',
        apiKey: 'fixture-only',
        options: {
          fetch: async () => assert.fail('Capability discovery must not call transport'),
        },
      });
      const flash = reka.getFeatures('reka-flash-3');
      assert.equal(flash.functions, false);
      assert.equal(flash.thinking, true);
      assert.equal(flash.hasThinkingBudget, false);
      assert.deepEqual(flash.structuredOutputModes, ['native']);
      let sent: Wire | undefined;
      const service = new AxAIOpenAI({
        apiKey: 'fixture-only',
        config: { model, maxTokens: 96 },
        models: [
          {
            key: 'arithmetic',
            model,
            description: 'Evaluated for small arithmetic tasks',
            modelConfig: { maxTokens: 64 },
          },
        ],
        options: {
          fetch: async (_url, init) => {
            sent = body(init);
            return chatResponse('4');
          },
        },
      });
      const result = completed(
        await service.chat(
          { model: 'arithmetic', chatPrompt: prompt, modelConfig: { maxTokens: 32 } },
          { stream: false, abortSignal: ctx.signal },
        ),
      );
      assert.equal(result.results[0]?.content, '4');
      assert.equal(sent?.model, model);
      assert.equal(sent?.max_completion_tokens ?? sent?.max_tokens, 32);
      assert.throws(() => axGetAIProfile('not-a-provider'), /unknown|unsupported|not found/i);
      assert.throws(
        () => ai({ name: 'openai-compatible', apiKey: 'fixture-only' }),
        /requires apiURL/,
      );
      return {
        profile: profile.id,
        model,
        preset: 'arithmetic',
        maxTokens: 32,
        answer: result.results[0]?.content,
      };
    },
  },
  {
    id: '04-providers/renewable-credentials',
    title: 'Renew host-owned bearer credentials for chat and embeddings',
    features: ['credential-provider', 'embedding-wire', 'authentication-error-boundary'],
    modes: ['offline'],
    async run(ctx) {
      const operations: string[] = [];
      const headers: string[] = [];
      const service = ai({
        name: 'openai-compatible',
        apiURL: 'https://fixture.invalid/v1',
        apiKey: 'stale-fixture',
        config: { model: 'hosted-text', embedModel: 'hosted-vector' },
        credentialProvider: async ({ operation, method, url }) => {
          operations.push(operation);
          assert.equal(method, 'POST');
          assert.match(url, /fixture\.invalid/);
          return { Authorization: `Bearer fresh-${operations.length}` };
        },
        options: {
          retry: { maxRetries: 0 },
          fetch: async (url, init) => {
            headers.push(new Headers(init?.headers).get('authorization') ?? '');
            return String(url).includes('embeddings')
              ? Response.json({
                  data: [{ index: 0, embedding: [1, 0] }],
                  usage: { prompt_tokens: 2, total_tokens: 2 },
                })
              : chatResponse('4');
          },
        },
      });
      completed(
        await service.chat({ chatPrompt: prompt }, { stream: false, abortSignal: ctx.signal }),
      );
      const vectors = await service.embed(
        { texts: ['refund policy'] },
        { abortSignal: ctx.signal },
      );
      assert.deepEqual(vectors.embeddings, [[1, 0]]);
      assert.deepEqual(operations, ['chat', 'embed']);
      assert.deepEqual(headers, ['Bearer fresh-1', 'Bearer fresh-2']);
      let attempts = 0;
      await assert.rejects(
        () =>
          service.chat(
            { chatPrompt: prompt },
            {
              stream: false,
              fetch: async () => {
                attempts++;
                return Response.json(
                  { error: { message: 'expired fixture token' } },
                  { status: 401 },
                );
              },
            },
          ),
        AxAIServiceAuthenticationError,
      );
      assert.equal(attempts, 1, 'A completed 401 must not replay generation');
      return {
        operations,
        freshHeadersUsed: headers.length,
        vectors: vectors.embeddings,
        unauthorizedAttempts: attempts,
        prerequisite: 'Host supplies renewable tokens; Ax does not perform ADC discovery',
      };
    },
  },
  {
    id: '04-providers/deployment-reasoning-dialects',
    title: 'The deployment profile, not a DeepSeek-looking ID, owns reasoning syntax',
    features: [
      'deployment-profiles',
      'reasoning-defaults',
      'tool-choice-constraints',
      'custom-endpoint',
    ],
    modes: ['offline'],
    async run(ctx) {
      const policyTool: NonNullable<AxChatRequest['functions']>[number] = {
        name: 'lookupPolicy',
        description: 'Read the refund policy for a product category',
        parameters: {
          type: 'object',
          properties: {
            productCategory: { type: 'string', description: 'Product category to look up' },
          },
          required: ['productCategory'],
        },
      };
      const sent = new Map<string, Wire>();
      let fetchCalls = 0;
      for (const name of ['deepseek', 'together', 'openai-compatible'] as const) {
        // Omit the native model to exercise the Chat profile's default.
        const config = name === 'deepseek' ? {} : { model: 'deepseek-ai/DeepSeek-V4-Flash' };
        const service = ai({
          name,
          apiKey: 'fixture-only',
          apiURL: 'https://fixture.invalid/v1',
          config,
          options: {
            fetch: async (_url, init) => {
              fetchCalls++;
              sent.set(name, body(init));
              return chatResponse('4');
            },
          },
        });
        const response = completed(
          await service.chat(
            { chatPrompt: prompt, functions: [policyTool], functionCall: 'auto' },
            { stream: false, abortSignal: ctx.signal },
          ),
        );
        assert.equal(response.results[0]?.content, '4');
        if (name === 'deepseek') {
          assert.equal(sent.get(name)?.model, AxAIDeepSeekModel.DeepSeekFlash);
          assert.deepEqual(sent.get(name)?.tools, [{ type: 'function', function: policyTool }]);
          assert.equal(sent.get(name)?.tool_choice, undefined);
          const calls = fetchCalls;
          for (const functionCall of [
            'required',
            { type: 'function', function: { name: policyTool.name } },
            { type: 'function', function: { name: '__axOutput' } },
          ] as const) {
            await assert.rejects(
              () =>
                service.chat(
                  { chatPrompt: prompt, functions: [policyTool], functionCall },
                  { stream: false, abortSignal: ctx.signal },
                ),
              /tool.choice|forced|function.call/i,
            );
            assert.equal(fetchCalls, calls);
          }
        }
      }
      assert.equal(fetchCalls, 3);
      assert.deepEqual(sent.get('deepseek')?.thinking, { type: 'enabled' });
      assert.equal(sent.get('deepseek')?.reasoning_effort, 'max');
      assert.equal(sent.get('openai-compatible')?.thinking, undefined);
      assert.equal(sent.get('openai-compatible')?.reasoning_effort, undefined);
      assert.equal(sent.get('together')?.thinking, undefined);
      assert.equal(sent.get('together')?.reasoning_effort, 'max');
      return {
        native: {
          model: sent.get('deepseek')?.model,
          thinking: sent.get('deepseek')?.thinking,
          effort: sent.get('deepseek')?.reasoning_effort,
        },
        fetchCalls,
        together: sent.get('together'),
        customDoesNotInferReasoning: true,
        scope: 'released wire contracts only; no live quality or alias verification',
      };
    },
  },
  {
    id: '04-providers/deepseek-flash-capability-boundaries',
    title: 'Distinguish Flash catalog metadata, Chat serialization, and structured output',
    features: [
      'model-catalog',
      'media-capabilities',
      'image-data-url',
      'structuredOutputMode',
      'pre-transport-rejection',
    ],
    modes: ['offline'],
    async run(ctx) {
      const model = AxAIDeepSeekModel.DeepSeekFlash;
      assert.equal(model, 'deepseek-flash');
      const catalog = axGetSupportedAIModels();
      const chatCatalog = catalog.find((provider) => provider.name === 'deepseek');
      assert.equal(chatCatalog?.defaultModel, model);
      assert.equal(
        catalog.find((provider) => provider.name === 'deepseek-responses')?.defaultModel,
        model,
      );
      const flash = chatCatalog?.models.find((entry) => entry.name === model);
      assert.ok(flash);
      assert.equal(flash.capabilities.textInput, true);
      assert.equal(flash.capabilities.imageInput, true);
      assert.equal(flash.capabilities.textOutput, true);
      assert.equal(flash.contextWindow, 1_048_576);
      assert.equal(flash.maxTokens, 393_216);

      const requests: Wire[] = [];
      const service = ai({
        name: 'deepseek',
        apiURL: 'https://fixture.invalid/v1',
        apiKey: 'fixture-only',
        config: { model, maxTokens: 96 },
        options: {
          fetch: async (url, init) => {
            assert.ok(requests.length < 3, 'Fixture allows at most three requests');
            assert.equal(String(url), 'https://fixture.invalid/v1/chat/completions');
            const sent = body(init);
            assert.equal(sent.model, model);
            requests.push(sent);
            if (requests.length === 1) return chatResponse('Serialization fixture');
            if (requests.length === 2) return chatResponse('Answer: four');
            return chatResponse('', {
              choices: [
                {
                  index: 0,
                  finish_reason: 'tool_calls',
                  message: {
                    role: 'assistant',
                    content: null,
                    tool_calls: [
                      {
                        id: 'fixture-output',
                        type: 'function',
                        function: { name: '__axOutput', arguments: '{"answer":"four"}' },
                      },
                    ],
                  },
                },
              ],
            });
          },
        },
      });
      const features = service.getFeatures();
      assert.equal(features.media.images.supported, true);
      assert.deepEqual(features.structuredOutputModes, ['function']);

      // Synthetic bytes exercise serialization, not a valid image or provider acceptance.
      await service.chat(
        {
          chatPrompt: [
            { role: 'user', content: [{ type: 'image', mimeType: 'image/png', image: 'AA==' }] },
          ],
        },
        { stream: false, abortSignal: ctx.signal },
      );
      assert.equal(requests.length, 1);
      assert.deepEqual(requests[0]?.messages, [
        {
          role: 'user',
          content: [
            { type: 'image_url', image_url: { url: 'data:image/png;base64,AA==', detail: 'auto' } },
          ],
        },
      ]);
      assert.equal(requests[0]?.max_tokens, 96);
      assert.equal(requests[0]?.max_completion_tokens, undefined);

      const inputs = { question: 'What is two plus two?' };
      const forwardOptions = { ...options(ctx), stream: false };
      const plain = await ax('question:string -> answer:string').forward(service, inputs, {
        ...forwardOptions,
        structuredOutputMode: 'json_object',
      });
      assert.equal(plain.answer, 'four');
      assert.equal(requests.length, 2);
      assert.equal(requests[1]?.tools, undefined);
      assert.equal(requests[1]?.response_format, undefined);

      const structured = ax(
        f().input('question', f.string()).output('answer', f.string()).useStructured().build(),
      );
      for (const mode of ['native', 'json_object'] as const) {
        await assert.rejects(
          () =>
            structured.forward(service, inputs, {
              ...forwardOptions,
              structuredOutputMode: mode,
            }),
          /Structured output mode.*requires/,
        );
        assert.equal(requests.length, 2);
      }
      const result = await structured.forward(service, inputs, forwardOptions);
      assert.equal(result.answer, 'four');
      assert.equal(requests.length, 3);
      const tools = requests[2]?.tools as { type: string; function: { name: string } }[];
      assert.deepEqual(
        tools.map(({ type, function: { name } }) => ({ type, name })),
        [{ type: 'function', name: '__axOutput' }],
      );
      assert.equal(requests[2]?.tool_choice, undefined);
      assert.equal(requests[2]?.response_format, undefined);
      return {
        model,
        fetchCalls: requests.length,
        catalogImageInput: true,
        runtimeImageSupport: true,
        outputRung: 'function',
        scope: 'injected Chat wire and parsing only; no live image acceptance',
      };
    },
  },
  {
    id: '04-providers/baseten-model-api',
    title: 'Apply exact Baseten reasoning, cache-affinity and tool-image rules',
    features: ['Baseten', 'reasoning_effort', 'x-session-affinity', 'tool-result images'],
    modes: ['offline'],
    async run(ctx) {
      const flash = 'deepseek-ai/DeepSeek-V4.1-Flash-1017';
      const glm = 'zai-org/GLM-5.2';
      const image =
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGOoBwAAgQCA05RTSgAAAABJRU5ErkJggg==';
      const request = {
        chatPrompt: [
          ...prompt,
          {
            role: 'assistant',
            thought: 'Inspect the preview.',
            functionCalls: [{ id: 'preview-1', type: 'function', function: { name: 'preview' } }],
          },
          {
            role: 'function',
            functionId: 'preview-1',
            result: 'Preview ready.',
            content: [{ type: 'image', mimeType: 'image/png', image, altText: 'A preview.' }],
          },
        ],
      } satisfies AxChatRequest;
      const sent: { body: Wire; headers: Headers }[] = [];
      const service = ai({
        name: 'baseten',
        apiKey: 'fixture-only',
        config: { model: flash, store: true },
        models: [
          { key: 'glm', model: glm, description: 'GLM 5.2' },
          { key: 'unlisted', model: 'fixture/unlisted', description: 'No known effort rule' },
        ],
        options: {
          fetch: async (url, init) => {
            assert.equal(String(url), 'https://inference.baseten.co/v1/chat/completions');
            sent.push({ body: body(init), headers: new Headers(init?.headers) });
            return chatResponse('Looks good.', {
              choices: [
                {
                  index: 0,
                  message: {
                    role: 'assistant',
                    content: 'Looks good.',
                    reasoning_content: 'Fixture reasoning.',
                  },
                  finish_reason: 'stop',
                },
              ],
            });
          },
        },
      });
      const call = { stream: false, abortSignal: ctx.signal } as const;
      const response = completed(
        await service.chat(request, {
          ...call,
          promptCacheKey: 'opaque/thread-7',
          sessionId: 'local-only',
          thinkingTokenBudget: 'highest',
        }),
      );
      assert.equal(response.results[0]?.thought, 'Fixture reasoning.');
      const first = sent[0];
      assert.ok(first);
      assert.equal(first.headers.get('x-session-affinity'), 'opaque%2Fthread-7');
      assert.equal(first.body.prompt_cache_key, undefined);
      assert.equal(first.body.store, undefined);
      assert.equal(first.body.max_tokens, 40_000);
      assert.equal(first.body.max_completion_tokens, undefined);
      assert.equal(first.body.reasoning_effort, 'max');
      assert.ok(Array.isArray(first.body.messages));
      assert.equal(wireObject(first.body.messages[1]).reasoning_content, 'Inspect the preview.');
      assert.deepEqual(first.body.messages[2], {
        role: 'tool',
        tool_call_id: 'preview-1',
        content: [
          {
            type: 'image_url',
            image_url: { url: `data:image/png;base64,${image}`, detail: 'auto' },
          },
        ],
      });

      const glmRequest = { ...request, model: 'glm' as const, modelConfig: { maxTokens: 512 } };
      completed(
        await service.chat(glmRequest, {
          ...call,
          thinkingTokenBudget: 'minimal',
          sessionId: 'local-only',
        }),
      );
      const second = sent[1];
      assert.ok(second);
      assert.equal(second.headers.get('x-session-affinity'), null);
      assert.equal(second.body.max_tokens, 512);
      assert.equal(second.body.reasoning_effort, 'none');
      assert.equal(second.body.chat_template_args, undefined);
      assert.ok(Array.isArray(second.body.messages));
      assert.equal(wireObject(second.body.messages[1]).reasoning_content, undefined);
      assert.deepEqual(second.body.messages[2], {
        role: 'tool',
        tool_call_id: 'preview-1',
        content: 'A preview.',
      });
      completed(await service.chat(glmRequest, { ...call, thinkingTokenBudget: 'low' }));
      assert.equal(sent[2]?.body.reasoning_effort, 'high');
      assert.deepEqual(sent[2]?.body.chat_template_args, { enable_thinking: true });
      completed(await service.chat({ chatPrompt: prompt }, call));
      assert.equal(sent[3]?.body.reasoning_effort, undefined);

      await assert.rejects(
        () =>
          service.chat(
            { chatPrompt: prompt, model: 'unlisted' },
            { ...call, thinkingTokenBudget: 'high' },
          ),
        /thinking|reasoning/i,
      );
      await assert.rejects(
        () => service.chat({ chatPrompt: prompt }, { ...call, contextCache: {} }),
        /context caching is not supported/i,
      );
      assert.equal(sent.length, 4);
      return {
        flash: 'image_url and reasoning replay',
        glm: 'alt text and effort clamp',
        requests: sent.length,
      };
    },
  },
  {
    id: '04-providers/bedrock-transport-constraints',
    title: 'Bedrock Chat native schema differs from tools and from Responses/Converse',
    features: [
      'bedrock-chat',
      'native-json-schema',
      'reasoning-tool-constraints',
      'pre-transport-rejection',
      'service-tiers',
    ],
    modes: ['offline'],
    async run(ctx) {
      let calls = 0;
      let sent: Wire | undefined;
      const service = ai({
        name: 'amazon-bedrock',
        apiURL: 'https://fixture.invalid/openai/v1',
        apiKey: 'fixture-only',
        config: { model: 'global.openai.gpt-6-astra' },
        options: {
          fetch: async (url, init) => {
            calls++;
            assert.match(String(url), /chat\/completions/);
            sent = body(init);
            return chatResponse('{"answer":4}');
          },
        },
      });
      const response = completed(
        await service.chat(
          {
            chatPrompt: prompt,
            responseFormat: {
              type: 'json_schema',
              schema: {
                name: 'arithmetic',
                strict: true,
                schema: {
                  type: 'object',
                  properties: { answer: { type: 'number' } },
                  required: ['answer'],
                  additionalProperties: false,
                },
              },
            },
          },
          {
            stream: false,
            thinkingTokenBudget: 'high',
            serviceTier: 'standard',
            abortSignal: ctx.signal,
          },
        ),
      );
      assert.equal(response.results[0]?.content, '{"answer":4}');
      assert.equal(sent?.reasoning_effort, 'high');
      assert.equal(sent?.temperature, undefined);
      assert.equal(sent?.top_p, undefined);
      assert.equal(sent?.stop, undefined);
      assert.equal((sent?.response_format as Wire)?.type, 'json_schema');
      await assert.rejects(
        () => service.chat({ chatPrompt: prompt, functions: [tool] }, { stream: false }),
        /function tools|function.*support|tools/i,
      );
      await assert.rejects(
        () => service.chat({ chatPrompt: prompt }, { stream: false, thinkingTokenBudget: 'none' }),
        /reason|thinking|none/i,
      );
      await assert.rejects(
        () => service.chat({ chatPrompt: prompt }, { stream: false, serviceTier: 'flex' }),
        /tier/i,
      );
      assert.equal(calls, 1);
      const luna = ai({
        name: 'amazon-bedrock',
        apiURL: 'https://fixture.invalid/openai/v1',
        apiKey: 'fixture-only',
        config: { model: 'us.openai.gpt-6-luna' },
        options: {
          fetch: async (_url, init) => {
            calls++;
            sent = body(init);
            return chatResponse('4');
          },
        },
      });
      await assert.rejects(
        () => luna.chat({ chatPrompt: prompt, functions: [tool] }, { stream: false }),
        /reason|effort|none|tools/i,
      );
      completed(
        await luna.chat(
          { chatPrompt: prompt, functions: [tool] },
          { stream: false, thinkingTokenBudget: 'none' },
        ),
      );
      assert.equal(sent?.reasoning_effort, 'none');
      assert.ok(Array.isArray(sent?.tools));
      assert.equal(calls, 2);

      const regionalURL = 'https://bedrock-runtime.us-west-2.amazonaws.com/openai/v1';
      const hostedGrok = 'global.xai.grok-4.7';
      const ergo = 'global.amazon.ergo-1.0';
      const endpoints: string[] = [];
      const fetch: typeof globalThis.fetch = async (url, init) => {
        endpoints.push(String(url));
        sent = body(init);
        if (String(url) === `${regionalURL}/responses`) {
          return Response.json({
            id: 'fixture-bedrock',
            status: 'completed',
            model: hostedGrok,
            output: [
              {
                type: 'message',
                id: 'fixture-message',
                role: 'assistant',
                content: [{ type: 'output_text', text: '4', annotations: [] }],
              },
            ],
          });
        }
        return chatResponse('4');
      };
      const common = { apiURL: regionalURL, apiKey: 'fixture-only', options: { fetch } };
      const chat = ai({ ...common, name: 'amazon-bedrock', config: { model: ergo } });
      const responses = ai({
        ...common,
        name: 'amazon-bedrock-responses',
        config: { model: hostedGrok },
      });
      const callOptions = { stream: false, abortSignal: ctx.signal };
      completed(await chat.chat({ chatPrompt: prompt }, callOptions));
      assert.equal(sent?.model, ergo);
      assert.ok(Array.isArray(sent?.messages));
      assert.ok(chat.getFeatures(ergo).serviceTiers?.includes('flex'));
      assert.ok(!chat.getFeatures(ergo).serviceTiers?.includes('priority'));
      completed(
        await chat.chat(
          { model: hostedGrok, chatPrompt: prompt },
          { ...callOptions, thinkingTokenBudget: 'highest', serviceTier: 'flex' },
        ),
      );
      assert.equal(sent?.model, hostedGrok);
      assert.equal(sent?.reasoning_effort, 'xhigh');
      assert.equal(sent?.service_tier, 'flex');
      const hosted = completed(
        await responses.chat(
          { chatPrompt: prompt },
          { ...callOptions, thinkingTokenBudget: 'highest', serviceTier: 'flex' },
        ),
      );
      assert.equal(hosted.results[0]?.content, '4');
      assert.equal(sent?.model, hostedGrok);
      assert.ok(Array.isArray(sent?.input));
      assert.equal(sent?.reasoning_effort, undefined);
      assert.equal(wireObject(sent?.reasoning).effort, 'xhigh');
      assert.equal(sent?.service_tier, 'flex');
      assert.deepEqual(endpoints, [
        `${regionalURL}/chat/completions`,
        `${regionalURL}/chat/completions`,
        `${regionalURL}/responses`,
      ]);
      return {
        schemaAnswer: 4,
        hostedEndpoints: endpoints,
        astraRejected: ['function tools', 'reasoning none', 'flex tier'],
        lunaToolsRequire: 'explicit none',
        transport:
          'Bedrock OpenAI Chat; reasoning+tools requires Responses, native AWS Converse is a separate package',
      };
    },
  },
  {
    id: '04-providers/tiers-and-cache-opt-in',
    title: 'Apply tier precedence and cache markers only on the supporting deployment',
    features: [
      'service-tier-precedence',
      'served-tier-normalization',
      'openai-cache',
      'azure-distinction',
    ],
    modes: ['offline'],
    async run(ctx) {
      const bodies: Wire[] = [];
      const fixture: typeof fetch = async (_url, init) => {
        bodies.push(body(init));
        return chatResponse('4', { service_tier: 'default' });
      };
      const service = new AxAIOpenAI({
        apiKey: 'fixture-only',
        config: { model: AxAIOpenAIModel.GPT6Luna },
        models: [
          {
            key: 'review',
            model: AxAIOpenAIModel.GPT6Luna,
            description: 'Stable conversation route',
            serviceTier: 'flex',
          },
        ],
        options: { serviceTier: 'priority', fetch: fixture },
      });
      const response = completed(
        await service.chat(
          {
            model: 'review',
            chatPrompt: [{ role: 'system', content: 'Arithmetic only.', cache: true }, ...prompt],
          },
          {
            stream: false,
            serviceTier: 'standard',
            thinkingTokenBudget: 'none',
            contextCache: {},
            promptCacheKey: 'fixture:conversation-7',
            abortSignal: ctx.signal,
          },
        ),
      );
      assert.equal(bodies[0]?.service_tier, 'default');
      assert.equal(bodies[0]?.prompt_cache_key, 'fixture:conversation-7');
      assert.match(JSON.stringify(bodies[0]), /prompt_cache_breakpoint/);
      assert.equal(response.modelUsage?.tokens?.serviceTier, 'standard');
      const azure = ai({
        name: 'azure-openai',
        apiKey: 'fixture-only',
        resourceName: 'fixture',
        deploymentName: 'luna-review',
        config: { model: AxAIOpenAIModel.GPT6Luna },
        options: { fetch: fixture },
      });
      // The Azure OpenAI adapter rejects contextCache before sending a request.
      await assert.rejects(
        () =>
          azure.chat(
            {
              chatPrompt: [{ role: 'system', content: 'Arithmetic only.', cache: true }, ...prompt],
            },
            { stream: false, thinkingTokenBudget: 'none', contextCache: {} },
          ),
        /context caching is not supported/i,
      );
      assert.equal(bodies.length, 1, 'Unsupported Azure caching must reject before transport');
      return {
        requestedTier: 'standard',
        servedTier: response.modelUsage?.tokens?.serviceTier,
        cacheKey: bodies[0]?.prompt_cache_key,
        azureCacheRejectedBeforeTransport: true,
      };
    },
  },
  {
    id: '04-providers/embedding-dialects',
    title: 'Embed a concrete retrieval query across OpenAI, Gemini and Vertex wire shapes',
    features: ['embeddings', 'dimensions', 'gemini-batch-embeddings', 'vertex-global-single-text'],
    modes: ['offline'],
    async run(ctx) {
      const requests: { url: string; body: Wire }[] = [];
      const capture =
        (response: unknown): typeof fetch =>
        async (url, init) => {
          requests.push({ url: String(url), body: body(init) });
          return Response.json(response);
        };
      const openai = ai({
        name: 'openai',
        apiKey: 'fixture-only',
        config: { embedModel: AxAIOpenAIEmbedModel.TextEmbedding3Small, dimensions: 2 },
        options: {
          fetch: capture({
            data: [
              { index: 0, embedding: [1, 0] },
              { index: 1, embedding: [0, 1] },
            ],
            usage: { prompt_tokens: 5, total_tokens: 5 },
          }),
        },
      });
      const first = await openai.embed(
        { texts: ['refund policy', 'shipping times'] },
        { abortSignal: ctx.signal },
      );
      assert.deepEqual(first.embeddings, [
        [1, 0],
        [0, 1],
      ]);
      assert.deepEqual(requests[0]?.body, {
        model: 'text-embedding-3-small',
        input: ['refund policy', 'shipping times'],
        dimensions: 2,
      });
      const gemini = ai({
        name: 'google-gemini',
        apiKey: 'fixture-only',
        config: {
          model: AxAIGoogleGeminiModel.Gemini35Flash,
          embedModel: AxAIGoogleGeminiEmbedModel.GeminiEmbedding2,
          dimensions: 2,
        },
        options: { fetch: capture({ embeddings: [{ values: [1, 0] }, { values: [0, 1] }] }) },
      });
      assert.deepEqual(
        (await gemini.embed({ texts: ['refund policy', 'shipping times'] })).embeddings,
        first.embeddings,
      );
      assert.match(requests[1]?.url ?? '', /:batchEmbedContents/);
      assert.deepEqual(
        requests[1]?.body.requests,
        ['refund policy', 'shipping times'].map((text) => ({
          model: 'models/gemini-embedding-2',
          content: { parts: [{ text }] },
          outputDimensionality: 2,
        })),
      );
      // Gemini's Vertex mode requires a host-owned token callback, not a static API-key string.
      const vertex = ai({
        name: 'google-gemini',
        apiKey: async () => 'fixture-access-token',
        projectId: 'fixture-project',
        region: 'us-central1',
        config: { embedModel: AxAIGoogleGeminiEmbedModel.GeminiEmbedding2, dimensions: 2 },
        options: { fetch: capture({ embedding: { values: [1, 0] } }) },
      });
      assert.deepEqual(
        (await vertex.embed({ texts: ['task: search result | query: refund policy'] })).embeddings,
        [[1, 0]],
      );
      assert.match(
        requests[2]?.url ?? '',
        /aiplatform\.googleapis\.com.*locations\/global.*:embedContent/,
      );
      assert.equal(requests[2]?.body.taskType, undefined);
      await assert.rejects(
        () => vertex.embed({ texts: ['refund policy', 'shipping times'] }),
        /one text per request/,
      );
      assert.equal(requests.length, 3);
      return {
        openai: first.embeddings,
        geminiBatch: 2,
        vertexLocation: 'global',
        rejectedVertexBatch: true,
        scope:
          'deterministic vectors prove mapping, not retrieval quality; live embedding needs a configured embedding operation/model',
      };
    },
  },
  {
    id: '04-providers/cancellation-and-error-privacy',
    title: 'Cancel before transport and preserve typed errors without leaking prompt bodies',
    features: ['abort-signal', 'typed-provider-errors', 'error-body-privacy', 'per-call-fetch'],
    modes: ['offline'],
    async run() {
      let transports = 0;
      const service = new AxAIOpenAI({
        apiKey: 'fixture-only',
        config: { model: AxAIOpenAIModel.GPT6Luna },
        options: {
          includeRequestBodyInErrors: false,
          retry: { maxRetries: 0 },
          fetch: async () => {
            transports++;
            return chatResponse();
          },
        },
      });
      const controller = new AbortController();
      controller.abort('User cancelled this arithmetic request');
      await assert.rejects(
        () =>
          service.chat({ chatPrompt: prompt }, { stream: false, abortSignal: controller.signal }),
        AxAIServiceAbortedError,
      );
      assert.equal(transports, 0);
      let caught: unknown;
      try {
        await service.chat(
          { chatPrompt: [{ role: 'user', content: 'private-customer-fixture-42' }] },
          {
            stream: false,
            fetch: async () =>
              Response.json({ error: { message: 'fixture unauthorized' } }, { status: 401 }),
          },
        );
      } catch (error) {
        caught = error;
      }
      assert.ok(caught instanceof AxAIServiceAuthenticationError);
      assert.doesNotMatch(JSON.stringify(caught), /private-customer-fixture-42/);
      assert.doesNotMatch(caught.message, /private-customer-fixture-42/);
      assert.ok(caught.requestBody, 'Privacy controls serialization, not privileged direct access');
      return { cancelledBeforeTransport: true, error: caught.name, serializedPromptOmitted: true };
    },
  },
  {
    id: '04-providers/abort-during-retry-backoff',
    title: 'Cancel chat and embedding retries without another fetch',
    features: ['abort-signal', 'retry-backoff', 'retry-after', 'request-timeout'],
    modes: ['offline'],
    async run(ctx) {
      const timeout = 25;
      for (const failure of ['rate-limit', 'network-error'] as const) {
        const rateLimited = failure === 'rate-limit';
        const controller = new AbortController();
        const abortSignal = AbortSignal.any([ctx.signal, controller.signal]);
        const checkpoint = Promise.withResolvers<void>();
        let checkpointTimer: NodeJS.Timeout | undefined;
        let attemptSignal: AbortSignal | null | undefined;
        let fetches = 0;
        const service = new AxAIOpenAI({
          apiKey: 'fixture-only',
          config: {
            model: AxAIOpenAIModel.GPT6Luna,
            embedModel: AxAIOpenAIEmbedModel.TextEmbedding3Small,
          },
          options: {
            // A 429 without Retry-After would retry before the checkpoint.
            retry: { maxRetries: 1, initialDelayMs: rateLimited ? 0 : 1_000 },
            fetch: async (_url, init) => {
              if (++fetches !== 1) throw new Error('Unexpected retry fetch');
              attemptSignal = init?.signal;
              // This timer follows the request timer. The immediate fetch result
              // enters backoff before this checkpoint runs.
              checkpointTimer = setTimeout(checkpoint.resolve, timeout);
              if (!rateLimited) throw new TypeError('Scripted network failure');
              return new Response(null, { status: 429, headers: { 'Retry-After': '1' } });
            },
          },
        });
        const request = rateLimited
          ? service.chat({ chatPrompt: prompt }, { stream: false, timeout, abortSignal })
          : service.embed({ texts: ['refund policy'] }, { timeout, abortSignal });
        const outcome = request.then(
          () => null,
          (error: unknown) => ({ error }),
        );
        try {
          assert.equal(
            await Promise.race([outcome, checkpoint.promise]),
            undefined,
            `${failure}: the call must remain in backoff before caller abort`,
          );
          assert.equal(attemptSignal?.aborted, false, `${failure}: timeout must not end backoff`);
          assert.equal(fetches, 1);

          controller.abort('Cancelled during retry backoff');
          // Observe cancellation on the next turn without waiting out the retry timer.
          const stopped = await Promise.race([outcome, setImmediate(null)]);
          assert.ok(
            stopped?.error instanceof AxAIServiceAbortedError,
            `${failure}: caller abort must interrupt backoff`,
          );
          assert.equal(fetches, 1);
        } finally {
          clearTimeout(checkpointTimer);
          controller.abort();
        }
      }
      return { chat: '429 Retry-After', embed: 'network error', fetchesPerCall: 1 };
    },
  },
  {
    id: '04-providers/gemini-tool-media',
    title: 'Send Gemini tool text once and keep attachments associated with the function response',
    features: ['gemini-tool-media', 'protocol-structured-content', 'gemini-context-cache'],
    modes: ['offline'],
    async run(ctx) {
      const image = 'iVBORw0KGgo=';
      const audio = 'UklGRg==';
      const file = 'JVBERi0xLjcK';
      const id = 'asset-call-1';
      const name = 'readAssets';
      const legacy = {
        role: 'function',
        functionId: id,
        result: 'Legacy text without typed content.',
      } as const;
      const structuredContent = { assetCount: 3, collection: 'inspection' };
      const raw = {
        content: [
          { type: 'text', text: 'Unmapped MCP text.' },
          { type: 'image', data: image, mimeType: 'image/png' },
        ],
        structuredContent,
      };
      const opening = 'Image follows.';
      const middle = 'Audio and document follow.';
      const altText = 'Approved source image.';
      const source = 'https://example.com/inspection/assets';
      const result = [
        opening,
        altText,
        middle,
        '[Tool audio result: audio/wav]',
        '[Tool file result: file (application/pdf)]',
        'Asset index',
        source,
      ].join('\n');
      const question = 'Collect the inspection assets.';
      const followUp = 'Summarize the collection.';
      const history: AxChatRequest['chatPrompt'] = [
        { role: 'system', content: 'Use only the supplied assets.' },
        { role: 'user', content: question },
        {
          role: 'assistant',
          functionCalls: [{ id, type: 'function', function: { name, params: {} } }],
        },
        {
          ...legacy,
          result: JSON.stringify(raw),
          protocolResult: {
            protocol: { kind: 'mcp', namespace: 'inspection', name },
            value: raw,
          },
          content: [
            { type: 'text', text: opening },
            { type: 'image', image, mimeType: 'image/png', altText },
            { type: 'text', text: middle },
            { type: 'audio', data: audio, mimeType: 'audio/wav' },
            { type: 'file', data: file, mimeType: 'application/pdf' },
            { type: 'url', url: source, title: 'Asset index' },
          ],
        },
        { role: 'user', content: followUp },
      ];
      const inline = [
        { inlineData: { mimeType: 'image/png', data: image } },
        { inlineData: { mimeType: 'audio/wav', data: audio } },
        { inlineData: { mimeType: 'application/pdf', data: file } },
      ];
      const chatOptions = { stream: false, abortSignal: ctx.signal, retry: { maxRetries: 0 } };
      const namedCache = 'cachedContents/fixture-system-only';
      const createdCache = 'cachedContents/fixture-tool-prefix';
      const models = [AxAIGoogleGeminiModel.Gemini38Flash, AxAIGoogleGeminiModel.Gemini25Flash];
      for (const model of models) {
        const requests: { path: string; request: Wire }[] = [];
        const entries = new Map<string, AxContextCacheRegistryEntry>();
        const service = ai({
          name: 'google-gemini',
          apiKey: 'fixture-only',
          config: { model },
          options: {
            fetch: async (url, init) => {
              const path = new URL(String(url)).pathname;
              requests.push({ path, request: body(init) });
              if (path.endsWith('/cachedContents')) {
                return Response.json({
                  name: createdCache,
                  expireTime: new Date(Date.now() + 3_600_000).toISOString(),
                });
              }
              assert.ok(path.endsWith(`/models/${model}:generateContent`));
              return Response.json({
                candidates: [
                  {
                    content: { role: 'model', parts: [{ text: 'Assets received.' }] },
                    finishReason: 'STOP',
                  },
                ],
              });
            },
          },
        });
        const response = completed(await service.chat({ chatPrompt: history }, chatOptions));
        assert.equal(response.results[0]?.content, 'Assets received.');
        // A system-only cache leaves the tool result in the generation request.
        await service.chat(
          { chatPrompt: history },
          { ...chatOptions, contextCache: { name: namedCache } },
        );
        // Marking the result instead places it in the cache creation request.
        await service.chat(
          {
            chatPrompt: history.map((message) =>
              message.role === 'function' ? { ...message, cache: true } : message,
            ),
          },
          {
            ...chatOptions,
            contextCache: {
              minTokens: 1,
              registry: {
                get: (key) => entries.get(key),
                set: (key, entry) => {
                  entries.set(key, { ...entry });
                },
              },
            },
          },
        );

        const plainResponse = { id, name, response: { result, structuredContent } };
        const attachments = inline.map(({ inlineData }, index) => ({
          inlineData: { ...inlineData, displayName: `media-${index + 1}` },
        }));
        const parts =
          model === AxAIGoogleGeminiModel.Gemini38Flash
            ? [
                {
                  functionResponse: {
                    ...plainResponse,
                    parts: attachments,
                    response: {
                      ...plainResponse.response,
                      media: attachments.map(({ inlineData }) => ({
                        $ref: inlineData.displayName,
                      })),
                    },
                  },
                },
              ]
            : [{ functionResponse: plainResponse }, ...inline];
        const prefix = [
          { role: 'user', parts: [{ text: question }] },
          { role: 'model', parts: [{ functionCall: { id, name, args: {} } }] },
          { role: 'user', parts },
        ];
        const suffix = { role: 'user', parts: [{ text: followUp }] };
        assert.equal(requests.length, 4);
        const [regular, dynamic, create, cached] = requests;
        assert.ok(create.path.endsWith('/cachedContents'));
        assert.equal(create.request.model, `models/${model}`);
        assert.equal(regular.request.cachedContent, undefined);
        assert.equal(dynamic.request.cachedContent, namedCache);
        assert.equal(cached.request.cachedContent, createdCache);
        assert.deepEqual(regular.request.contents, [...prefix, suffix]);
        assert.deepEqual(dynamic.request.contents, [...prefix, suffix]);
        assert.deepEqual(create.request.contents, prefix);
        assert.deepEqual(cached.request.contents, [suffix]);

        for (const message of [legacy, { ...legacy, content: [] }]) {
          await service.chat(
            {
              chatPrompt: history.map((entry) => (entry.role === 'function' ? message : entry)),
            },
            chatOptions,
          );
          assert.deepEqual(requests.at(-1)?.request.contents, [
            prefix[0],
            prefix[1],
            {
              role: 'user',
              parts: [{ functionResponse: { id, name, response: { result: legacy.result } } }],
            },
            suffix,
          ]);
        }
      }
      return {
        gemini38Flash: 'functionResponse.parts referenced by response.media',
        gemini25Flash: 'inlineData siblings of functionResponse',
        checked: ['regular generation', 'cached generation', 'cache creation', 'legacy fallback'],
        boundary: 'Serialization only; no remote cache or media decoding.',
      };
    },
  },
  {
    id: '04-providers/gemini-thinking-schema',
    title: 'Resolve a Gemini preset before mapping thinking and native JSON Schema',
    features: [
      'gemini-thinking-levels',
      'native-json-schema',
      'generation-config',
      'gemini-service-tier',
    ],
    modes: ['offline'],
    async run(ctx) {
      let sent: Wire | undefined;
      const service = ai({
        name: 'google-gemini',
        apiKey: 'fixture-only',
        config: { model: AxAIGoogleGeminiModel.Gemini25Flash },
        models: [
          {
            key: 'reason',
            model: AxAIGoogleGeminiModel.Gemini38Flash,
            description: 'Explicitly chosen Gemini 3.8 reasoning task',
          },
        ],
        options: {
          fetch: async (_url, init) => {
            sent = body(init);
            return Response.json({
              candidates: [
                {
                  content: { role: 'model', parts: [{ text: '{"answer":4}' }] },
                  finishReason: 'STOP',
                },
              ],
            });
          },
        },
      });
      // This Gemini model rejects explicit maxTokens with thinkingLevel. Omit maxTokens to keep thinking and JSON Schema.
      await assert.rejects(
        () =>
          service.chat(
            { model: 'reason', chatPrompt: prompt, modelConfig: { maxTokens: 128 } },
            { stream: false, thinkingTokenBudget: 'minimal' },
          ),
        /cannot set maxTokens.*thinkingLevel/i,
      );
      assert.equal(
        Boolean(sent),
        false,
        'The unsupported combination must reject before transport',
      );
      const response = completed(
        await service.chat(
          {
            model: 'reason',
            chatPrompt: prompt,
            responseFormat: {
              type: 'json_schema',
              schema: {
                type: 'object',
                properties: { answer: { type: 'number' } },
                required: ['answer'],
              },
            },
          },
          {
            stream: false,
            thinkingTokenBudget: 'minimal',
            showThoughts: false,
            serviceTier: 'flex',
            abortSignal: ctx.signal,
          },
        ),
      );
      assert.equal(response.results[0]?.content, '{"answer":4}');
      const generation = sent?.generationConfig as Wire;
      assert.equal(
        generation.maxOutputTokens,
        undefined,
        'Only the incompatible explicit token control was removed',
      );
      assert.equal(generation.responseMimeType, 'application/json');
      assert.deepEqual(generation.responseJsonSchema, {
        type: 'object',
        properties: { answer: { type: 'number' } },
        required: ['answer'],
      });
      assert.deepEqual(generation.thinkingConfig, { thinkingLevel: 'low', includeThoughts: false });
      assert.equal(
        generation.responseSchema,
        undefined,
        'Use the current JSON Schema field, not the legacy OpenAPI subset',
      );
      assert.equal(sent?.service_tier, 'flex');
      return {
        answer: 4,
        presetResolvedBeforeThinking: true,
        thinking: generation.thinkingConfig,
        schemaField: 'responseJsonSchema',
        serviceTier: sent?.service_tier,
      };
    },
  },
  {
    id: '04-providers/hydrogen-thinking-and-limits',
    title: 'Map Hydrogen thinking after preset selection and reject unsupported controls locally',
    features: [
      'Gemini4Hydrogen',
      'thinking level mapping',
      'native xhigh',
      'Vertex',
      'pre-transport rejection',
    ],
    modes: ['offline'],
    async run(ctx) {
      const outcomes = [];
      for (const vertex of [false, true]) {
        const requests: Wire[] = [];
        const fixture: typeof fetch = async (url, init) => {
          assert(requests.length < 9, 'Bounded Hydrogen wire scenario');
          assert.match(String(url), /gemini-4-hydrogen:generateContent/);
          requests.push(body(init));
          return Response.json({
            candidates: [
              { content: { role: 'model', parts: [{ text: 'Four.' }] }, finishReason: 'STOP' },
            ],
          });
        };
        const service = ai({
          name: 'google-gemini',
          apiKey: vertex ? async () => 'fixture-access-token' : 'fixture-only',
          ...(vertex ? { projectId: 'fixture-project', region: 'global' } : {}),
          config: {
            model: AxAIGoogleGeminiModel.Gemini38Flash,
            temperature: 0.4,
            topP: 0.8,
            topK: 10,
            n: 3,
          },
          models: [
            {
              key: 'hydrogen',
              model: AxAIGoogleGeminiModel.Gemini4Hydrogen,
              description: 'Explicit Hydrogen route',
            },
          ],
          options: { fetch: fixture, retry: { maxRetries: 0 } },
        });
        const request = {
          model: 'hydrogen' as const,
          chatPrompt: prompt,
          modelConfig: { maxTokens: 65_536, presencePenalty: 0.3, frequencyPenalty: 0.5, n: 2 },
        };
        for (const [level, expected] of [
          ['none', 'low'],
          ['minimal', 'low'],
          ['low', 'low'],
          ['medium', 'medium'],
          ['high', 'high'],
          ['highest', 'xhigh'],
        ] as const) {
          const response = completed(
            await service.chat(request, {
              stream: false,
              thinkingTokenBudget: level,
              showThoughts: true,
              abortSignal: ctx.signal,
            }),
          );
          assert.equal(response.results[0]?.content, 'Four.');
          const generation = requests.at(-1)?.generationConfig as Wire;
          assert.equal(generation.maxOutputTokens, 65_536);
          assert.deepEqual(generation.thinkingConfig, {
            thinkingLevel: expected,
            includeThoughts: level !== 'none',
          });
          for (const key of [
            'temperature',
            'topP',
            'topK',
            'presencePenalty',
            'frequencyPenalty',
            'candidateCount',
          ])
            assert.equal(generation[key], undefined);
        }
        completed(await service.chat(request, { stream: false, abortSignal: ctx.signal }));
        assert.equal(
          wireObject(requests.at(-1)?.generationConfig).thinkingConfig,
          undefined,
          'An omitted level must not replace the provider default',
        );
        await assert.rejects(
          () =>
            service.chat(
              { ...request, modelConfig: { maxTokens: 65_537 } },
              { stream: false, abortSignal: ctx.signal },
            ),
          /continuation support/i,
        );
        await assert.rejects(
          () => service.chat(request, { stream: false, contextCache: {}, abortSignal: ctx.signal }),
          /context caching is not supported/i,
        );
        assert.equal(requests.length, 7, 'Unsupported requests must not reach injected transport');
        outcomes.push({ vertex, requests: requests.length, highest: 'xhigh', outputCap: 65_536 });
      }
      let nativeRequests = 0;
      const nativeBodies: Wire[] = [];
      const native = ai({
        name: 'google-gemini',
        apiKey: 'fixture-only',
        config: {
          model: AxAIGoogleGeminiModel.Gemini4Hydrogen,
          thinking: { thinkingLevel: 'xhigh' },
          thinkingLevelMapping: { highest: 'medium' },
        },
        options: {
          fetch: async (_url, init) => {
            assert(++nativeRequests <= 2);
            nativeBodies.push(body(init));
            return Response.json({
              candidates: [{ content: { parts: [{ text: 'Four.' }] }, finishReason: 'STOP' }],
            });
          },
        },
      });
      completed(
        await native.chat({ chatPrompt: prompt }, { stream: false, abortSignal: ctx.signal }),
      );
      completed(
        await native.chat(
          { chatPrompt: prompt },
          { stream: false, thinkingTokenBudget: 'highest', abortSignal: ctx.signal },
        ),
      );
      for (const [index, expected] of ['xhigh', 'medium'].entries()) {
        const generation = wireObject(nativeBodies[index]?.generationConfig);
        assert.equal(wireObject(generation.thinkingConfig).thinkingLevel, expected);
      }
      assert.throws(
        () =>
          ai({
            name: 'google-gemini',
            apiKey: 'fixture-only',
            config: {
              model: AxAIGoogleGeminiModel.Gemini4Hydrogen,
              thinking: { thinkingTokenBudget: 1024 },
            },
            options: {
              fetch: async () => {
                assert.fail('Invalid numeric thinking must reject before transport');
              },
            },
          }),
        /do not support numeric thinkingTokenBudget/i,
      );
      // Runtime callers can supply malformed values despite the public string union.
      await assert.rejects(
        () =>
          native.chat(
            { chatPrompt: prompt },
            { stream: false, thinkingTokenBudget: 1024 as never, abortSignal: ctx.signal },
          ),
        /do not support numeric thinkingTokenBudget/i,
      );
      assert.equal(nativeRequests, 2);
      return {
        outcomes,
        nativeXhigh: true,
        customMapping: 'medium',
        numericBudgetRejected: true,
        boundary:
          'Actual native/Vertex request adaptation with scripted responses; no inference or generated-package execution.',
      };
    },
  },
  {
    id: '04-providers/hydrogen-schema-tools-stream',
    title: 'Use Hydrogen native schema and tools while preserving streamed response text',
    features: ['Gemini4Hydrogen', 'native schema', 'tools', 'streaming', 'catalog limits'],
    modes: ['offline'],
    async run(ctx) {
      const requests: Wire[] = [];
      const service = ai({
        name: 'google-gemini',
        apiKey: 'fixture-only',
        config: { model: AxAIGoogleGeminiModel.Gemini4Hydrogen },
        options: {
          fetch: async (url, init) => {
            assert(requests.length < 2);
            requests.push(body(init));
            const payload = {
              candidates: [
                {
                  content: { role: 'model', parts: [{ text: '{"answer":4}' }] },
                  finishReason: 'STOP',
                },
              ],
            };
            return String(url).includes(':streamGenerateContent')
              ? new Response(`data: ${JSON.stringify(payload)}\n\n`, {
                  headers: { 'content-type': 'text/event-stream' },
                })
              : Response.json(payload);
          },
        },
      });
      const request: AxChatRequest = {
        chatPrompt: prompt,
        functions: [tool],
        modelConfig: { maxTokens: 1024 },
        responseFormat: {
          type: 'json_schema',
          schema: {
            type: 'object',
            properties: { answer: { type: 'number' } },
            required: ['answer'],
          },
        },
      };
      const response = completed(
        await service.chat(request, {
          stream: false,
          thinkingTokenBudget: 'highest',
          abortSignal: ctx.signal,
        }),
      );
      assert.equal(response.results[0]?.content, '{"answer":4}');
      const stream = await service.chat(request, {
        stream: true,
        thinkingTokenBudget: 'highest',
        abortSignal: ctx.signal,
      });
      assert(stream instanceof ReadableStream);
      const reader = stream.getReader();
      let text = '';
      let drained = false;
      try {
        for (;;) {
          const next = await reader.read();
          if (next.done) {
            drained = true;
            break;
          }
          text += next.value.results.map((result) => result.content ?? '').join('');
        }
      } finally {
        if (!drained) await reader.cancel();
        reader.releaseLock();
      }
      assert.equal(text, '{"answer":4}');
      for (const sent of requests) {
        const generation = sent.generationConfig as Wire;
        assert.equal(generation.responseMimeType, 'application/json');
        assert.deepEqual(generation.responseJsonSchema, request.responseFormat?.schema);
        assert.equal((generation.thinkingConfig as Wire).thinkingLevel, 'xhigh');
        assert.match(JSON.stringify(sent.tools), /lookupPolicy/);
      }
      const catalog = axGetSupportedAIModels()
        .find((provider) => provider.name === 'google-gemini')
        ?.models.find((model) => model.name === AxAIGoogleGeminiModel.Gemini4Hydrogen);
      assert(catalog);
      assert.equal(catalog?.contextWindow, 1_048_576);
      assert.equal(catalog?.maxTokens, 65_536);
      return {
        text,
        requests: requests.length,
        contextWindow: catalog.contextWindow,
        maxTokens: catalog.maxTokens,
        boundary:
          'SDK schema/tool wire support and finite SSE normalization, not proof the provider invoked a tool or answered correctly.',
      };
    },
  },
  {
    id: '04-providers/gemini4-vertex-boundaries',
    title: 'Apply Gemini 4 thinking clamps and output limits on the selected endpoint',
    features: ['Gemini4Neon', 'Gemini4Carbon', 'Gemini4Argon', 'vertexAuth', 'output cap'],
    modes: ['offline'],
    async run(ctx) {
      const project = { projectId: 'fixture-project', region: 'global' };
      assert.throws(
        () => ai({ name: 'google-gemini', ...project, apiKey: 'not-an-oauth-callback' }),
        /must be a function for token-based authentication/i,
      );

      const cases = [
        [AxAIGoogleGeminiModel.Gemini4Neon, 'vertex-key', 65_536, 'xhigh'],
        [AxAIGoogleGeminiModel.Gemini4Carbon, 'developer', 65_536, 'high'],
        [AxAIGoogleGeminiModel.Gemini4Carbon, 'vertex-key', 32_768, 'high'],
        [AxAIGoogleGeminiModel.Gemini4Argon, 'vertex-bearer', 32_768, 'high'],
      ] as const;
      for (const [model, route, syncCap, highest] of cases) {
        const vertex = route !== 'developer';
        const keyed = route !== 'vertex-bearer';
        const requests: Wire[] = [];
        let refreshed = 0;
        const transport: typeof fetch = async (url, init) => {
          const endpoint = new URL(String(url));
          const streaming = endpoint.pathname.endsWith(':streamGenerateContent');
          assert.equal(
            endpoint.host,
            vertex ? 'aiplatform.googleapis.com' : 'generativelanguage.googleapis.com',
          );
          if (vertex) {
            assert.match(
              endpoint.pathname,
              /\/projects\/fixture-project\/locations\/global\/publishers\/google\//,
            );
          }
          const operation = streaming ? 'streamGenerateContent' : 'generateContent';
          assert.ok(endpoint.pathname.endsWith(`/models/${model}:${operation}`));
          const headers = new Headers(init?.headers);
          assert.equal(headers.get('x-goog-api-key'), keyed ? 'fixture-key' : null);
          assert.equal(
            headers.get('authorization'),
            keyed ? null : `Bearer fixture-token-${requests.length + 1}`,
          );
          requests.push(body(init));
          const payload = {
            candidates: [
              { content: { role: 'model', parts: [{ text: 'Four.' }] }, finishReason: 'STOP' },
            ],
          };
          return streaming
            ? new Response(`data: ${JSON.stringify(payload)}\n\n`, {
                headers: { 'content-type': 'text/event-stream' },
              })
            : Response.json(payload);
        };
        const service = ai({
          name: 'google-gemini',
          ...(vertex ? project : {}),
          ...(route === 'vertex-key' ? { vertexAuth: 'api-key' as const } : {}),
          apiKey: keyed ? 'fixture-key' : async () => `fixture-token-${++refreshed}`,
          config: { model, temperature: 0.4, thinking: { thinkingLevel: 'xhigh' } },
          options: { fetch: transport, retry: { maxRetries: 0 } },
        });
        const request = (maxTokens: number) => ({
          chatPrompt: prompt,
          modelConfig: { maxTokens, topP: 0.8, frequencyPenalty: 0.1, n: 2 },
        });
        const call = { stream: false, abortSignal: ctx.signal } as const;
        const completedReply = completed(await service.chat(request(syncCap), call));
        assert.equal(completedReply.results[0]?.content, 'Four.');
        const generation = wireObject(requests[0]?.generationConfig);
        assert.equal(generation.maxOutputTokens, syncCap);
        assert.equal(wireObject(generation.thinkingConfig).thinkingLevel, highest);
        for (const key of ['temperature', 'topP', 'frequencyPenalty', 'candidateCount']) {
          assert.equal(generation[key], undefined);
        }
        await assert.rejects(
          () => service.chat(request(syncCap + 1), call),
          /continuation support/i,
        );
        await assert.rejects(
          () => service.chat(request(syncCap), { ...call, contextCache: {} }),
          /context caching is not supported/i,
        );
        assert.equal(requests.length, 1);

        const stream = await service.chat(request(65_536), {
          ...call,
          stream: true,
          thinkingTokenBudget: 'highest',
        });
        assert.ok(stream instanceof ReadableStream);
        let text = '';
        for await (const chunk of stream) text += chunk.results[0]?.content ?? '';
        assert.equal(text, 'Four.');
        const streamed = wireObject(requests[1]?.generationConfig);
        assert.equal(streamed.maxOutputTokens, 65_536);
        assert.equal(wireObject(streamed.thinkingConfig).thinkingLevel, highest);
        assert.equal(refreshed, keyed ? 0 : 2);
      }
      return cases;
    },
  },
  {
    id: '04-providers/anthropic-native-schema-and-budgets',
    title: 'Use native schema where forced tools are forbidden and bound task budgets',
    features: [
      'anthropic-adaptive-thinking',
      'native-schema',
      'forced-tool-rejection',
      'task-budget',
      'fast-mode',
    ],
    modes: ['offline'],
    async run(ctx) {
      let sent: Wire | undefined;
      let calls = 0;
      const service = ai({
        name: 'anthropic',
        apiKey: 'fixture-only',
        config: { model: AxAIAnthropicModel.Claude55Sonnet },
        options: {
          fetch: async (_url, init) => {
            calls++;
            sent = body(init);
            return Response.json({
              id: 'fixture-native',
              type: 'message',
              role: 'assistant',
              model: 'claude-sonnet-5-5',
              content: [{ type: 'text', text: '{"answer":4}' }],
              stop_reason: 'end_turn',
              usage: { input_tokens: 10, output_tokens: 3 },
            });
          },
        },
      });
      const response = completed(
        await service.chat(
          {
            chatPrompt: prompt,
            responseFormat: {
              type: 'json_schema',
              schema: {
                type: 'object',
                properties: { answer: { type: 'number' } },
                required: ['answer'],
                additionalProperties: false,
              },
            },
            modelConfig: {
              speed: 'fast',
              effort: 'high',
              taskBudget: { type: 'tokens', total: 20_000 },
            },
          },
          {
            stream: false,
            thinkingTokenBudget: 'medium',
            showThoughts: false,
            abortSignal: ctx.signal,
          },
        ),
      );
      assert.equal(response.results[0]?.content, '{"answer":4}');
      assert.deepEqual(sent?.thinking, { type: 'adaptive', display: 'omitted' });
      assert.equal(sent?.speed, 'fast');
      assert.equal(sent?.temperature, undefined);
      assert.equal(sent?.top_p, undefined);
      assert.equal(sent?.top_k, undefined);
      assert.equal((sent?.output_config as Wire)?.effort, 'high');
      assert.ok((sent?.output_config as Wire)?.format);
      await assert.rejects(
        () =>
          service.chat(
            { chatPrompt: prompt, functions: [tool], functionCall: 'required' },
            { stream: false },
          ),
        /forced|tool.choice|function.call/i,
      );
      await assert.rejects(
        () =>
          service.chat(
            { chatPrompt: prompt, modelConfig: { taskBudget: { type: 'tokens', total: 19_999 } } },
            { stream: false },
          ),
        /20.?000|task.?budget/i,
      );
      assert.equal(calls, 1);
      return {
        nativeSchemaAnswer: 4,
        display: 'omitted',
        effort: 'high',
        taskBudget: 20_000,
        forcedToolsRejected: true,
        scope: 'Anthropic-only opt-ins are not portable provider configuration',
      };
    },
  },
  {
    id: '04-providers/openai-automatic-responses',
    title: 'Inspect Responses caching and mandatory reasoning on GPT-6.1 Sol',
    features: [
      'openai-factory-auto-responses',
      'gpt6-thinking-ladder',
      'gpt6-cache-ttl',
      'served-tier-normalization',
    ],
    modes: ['offline'],
    async run(ctx) {
      let sent: Wire | undefined;
      let calls = 0;
      const service = ai({
        name: 'openai',
        apiKey: 'fixture-only',
        config: { model: AxAIOpenAIModel.GPT61Sol },
        options: {
          fetch: async (url, init) => {
            calls++;
            assert.match(String(url), /\/responses$/);
            sent = body(init);
            return Response.json({
              id: 'fixture-gpt6',
              object: 'response',
              status: 'completed',
              model: 'gpt-6.1-sol',
              service_tier: 'fast',
              output: [
                {
                  id: 'fixture-final',
                  type: 'message',
                  role: 'assistant',
                  phase: 'final_answer',
                  content: [{ type: 'output_text', text: '4', annotations: [] }],
                },
              ],
              usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 },
            });
          },
        },
      });
      const response = completed(
        await service.chat(
          { chatPrompt: [{ role: 'system', content: 'Arithmetic only.', cache: true }, ...prompt] },
          {
            stream: false,
            thinkingTokenBudget: 'highest',
            serviceTier: 'priority',
            contextCache: {},
            promptCacheKey: 'fixture:gpt6-conversation',
            abortSignal: ctx.signal,
          },
        ),
      );
      assert.equal(response.results[0]?.content, '4');
      assert.equal(
        (sent?.reasoning as Wire)?.effort,
        'max',
        'Responses has max; Chat Completions has xhigh instead',
      );
      assert.deepEqual(sent?.prompt_cache_options, { mode: 'explicit', ttl: '30m' });
      assert.match(JSON.stringify(sent), /prompt_cache_breakpoint/);
      assert.equal(response.modelUsage?.tokens?.serviceTier, 'priority');
      await assert.rejects(
        () => service.chat({ chatPrompt: prompt }, { stream: false, thinkingTokenBudget: 'none' }),
        /reason|none|thinking/i,
      );
      assert.equal(calls, 1);
      return {
        endpoint: 'responses',
        answer: '4',
        effort: 'max',
        servedTier: 'priority',
        cacheTTL: '30m',
        reasoningCannotBeDisabled: true,
      };
    },
  },
  {
    id: '04-providers/openai-routed-chat-state',
    title: 'Inspect the last chat on an OpenAI service that routes across two APIs',
    features: [
      'openai-factory-auto-responses',
      'bedrock-openai-id',
      'last-chat-model-config-metrics',
    ],
    modes: ['offline'],
    async run(ctx) {
      const bedrockModel = 'us.openai.gpt-6.1-terra';
      const apiURL = 'https://fixture.invalid/openai/v1';
      const chatURL = `${apiURL}/chat/completions`;
      const responsesURL = `${apiURL}/responses`;
      const requests: { url: string; request: Wire }[] = [];
      const fetch: typeof globalThis.fetch = async (target, init) => {
        const url = String(target);
        const request = body(init);
        requests.push({ url, request });
        if (url === chatURL) {
          assert.ok(Array.isArray(request.messages));
          assert.equal(request.input, undefined);
          return chatResponse('Chat fixture', { model: request.model });
        }
        assert.equal(url, responsesURL);
        assert.ok(Array.isArray(request.input));
        assert.equal(request.messages, undefined);
        return Response.json({
          id: 'fixture-response',
          status: 'completed',
          model: request.model,
          output: [
            {
              id: 'fixture-message',
              type: 'message',
              role: 'assistant',
              content: [{ type: 'output_text', text: 'Responses fixture', annotations: [] }],
            },
          ],
          usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 },
        });
      };
      const routed = ai({
        name: 'openai',
        apiURL,
        apiKey: 'fixture-only',
        config: { model: bedrockModel },
        options: { fetch },
      });
      const explicit = ai({
        name: 'openai-responses',
        apiURL,
        apiKey: 'fixture-only',
        config: { model: bedrockModel },
        options: { fetch },
      });
      // Both GPT-6 tiers use Responses. Exercise the other route with this
      // fixture endpoint's own Chat Completions model IDs.
      const turns = [
        { service: routed, model: 'fixture-chat-fast', maxTokens: 64, chatCalls: 1 },
        { service: routed, model: 'fixture-chat-fast', maxTokens: 96, chatCalls: 2 },
        { service: routed, model: undefined, maxTokens: 128, chatCalls: 1 },
        { service: routed, model: 'fixture-chat-review', maxTokens: 160, chatCalls: 3 },
        { service: explicit, model: undefined, maxTokens: 192, chatCalls: 1 },
      ];
      const chatOptions = { stream: false, abortSignal: ctx.signal, retry: { maxRetries: 0 } };
      for (const [index, { service, model, maxTokens, chatCalls }] of turns.entries()) {
        const response = completed(
          await service.chat(
            { chatPrompt: prompt, model, modelConfig: { maxTokens } },
            chatOptions,
          ),
        );
        const usesResponses = model === undefined;
        const sent = requests[index];
        assert.equal(requests.length, index + 1);
        assert.equal(sent.url, usesResponses ? responsesURL : chatURL);
        assert.equal(sent.request.model, model ?? bedrockModel);
        assert.equal(
          sent.request[usesResponses ? 'max_output_tokens' : 'max_completion_tokens'],
          maxTokens,
        );
        assert.equal(
          response.results[0]?.content,
          usesResponses ? 'Responses fixture' : 'Chat fixture',
        );
        assert.equal(service.getLastUsedChatModel(), model ?? bedrockModel);
        assert.equal(service.getLastUsedModelConfig()?.maxTokens, maxTokens);
        const metrics = service.getMetrics();
        // These are the last transport's counters, not an aggregate over both APIs.
        assert.equal(metrics.latency.chat.samples.length, chatCalls);
        assert.equal(metrics.errors.chat.total, chatCalls);
        assert.equal(metrics.errors.chat.count, 0);
      }
      return {
        bedrockModel,
        paths: requests.map(({ url }) => new URL(url).pathname),
        lastRoutedModel: routed.getLastUsedChatModel(),
        scope: 'OpenAI-compatible HTTP adapters only; no native AWS client or live endpoint.',
      };
    },
  },
  {
    id: '04-providers/grok-routing-and-replay',
    title: 'Replay encrypted Grok reasoning without switching protocol',
    features: ['grok-responses', 'grok-chat', 'encrypted-reasoning-replay'],
    modes: ['offline'],
    async run(ctx) {
      const opaque = 'fixture-encrypted-reasoning';
      const requests: { endpoint: string; request: Wire }[] = [];
      const fetch: typeof globalThis.fetch = async (url, init) => {
        const endpoint = String(url);
        requests.push({ endpoint, request: body(init) });
        if (endpoint === 'https://api.x.ai/v1/chat/completions') return chatResponse();
        assert.equal(endpoint, 'https://api.grok.com/v1/responses');
        return Response.json({
          id: 'fixture-grok',
          object: 'response',
          status: 'completed',
          model: 'grok-4.7',
          output: [
            { type: 'reasoning', id: 'fixture-reasoning', encrypted_content: opaque, summary: [] },
            {
              type: 'message',
              id: 'fixture-message',
              role: 'assistant',
              content: [{ type: 'output_text', text: 'Answer: 4', annotations: [] }],
            },
          ],
          usage: { input_tokens: 12, output_tokens: 3, total_tokens: 15 },
        });
      };
      const common = { apiKey: 'fixture-only', options: { fetch } };
      const callOptions = { stream: false, abortSignal: ctx.signal };
      const grok = ai({ ...common, name: 'grok' });
      const result = completed(await grok.chat({ chatPrompt: prompt }, callOptions));
      const thoughtBlocks = result.results.flatMap((item) => item.thoughtBlocks ?? []);
      assert.equal(thoughtBlocks[0]?.encryptedContent, opaque);
      const first = requests[0]?.request;
      assert.equal(first?.model, 'grok-4.7');
      assert.equal(first?.store, false);
      assert.deepEqual(first?.include, ['reasoning.encrypted_content']);
      assert.deepEqual(first?.reasoning, { effort: 'xhigh' });
      assert.equal(first?.reasoning_effort, undefined);

      completed(
        await grok.chat(
          {
            chatPrompt: [
              ...prompt,
              { role: 'assistant', content: 'Answer: 4', thoughtBlocks },
              { role: 'user', content: 'Continue' },
            ],
          },
          callOptions,
        ),
      );
      const replay = requests[1]?.request.input;
      assert.ok(Array.isArray(replay));
      assert.ok(
        replay.some((item) => item.type === 'reasoning' && item.encrypted_content === opaque),
      );

      const chat = ai({ ...common, name: 'grok-chat' });
      completed(await chat.chat({ chatPrompt: prompt }, callOptions));
      assert.equal(requests[2]?.request.model, 'grok-4.7');
      assert.ok(Array.isArray(requests[2]?.request.messages));
      assert.equal(requests[2]?.request.input, undefined);
      assert.deepEqual(
        requests.map(({ endpoint }) => endpoint),
        [
          'https://api.grok.com/v1/responses',
          'https://api.grok.com/v1/responses',
          'https://api.x.ai/v1/chat/completions',
        ],
      );
      return { model: first?.model, replayedReasoning: true, chatEndpoint: requests[2]?.endpoint };
    },
  },
  {
    id: '04-providers/openai-current-defaults',
    title: 'Check OpenAI preset routing and distinct Azure deployment defaults',
    features: ['openai-chat-default', 'openai-config-presets', 'provider-specific-defaults'],
    modes: ['offline'],
    async run(ctx) {
      const apiURL = 'https://fixture.invalid/v1';
      const chatURL = `${apiURL}/chat/completions`;
      const responsesURL = `${apiURL}/responses`;
      const azureURL =
        'https://fixture.openai.azure.com/openai/deployments/fixture-deployment/chat/completions';
      const requests: { endpoint: string; model: unknown }[] = [];
      let fastToolRequest: Wire | undefined;
      const fetch: typeof globalThis.fetch = async (target, init) => {
        const url = new URL(String(target));
        const endpoint = `${url.origin}${url.pathname}`;
        const request = body(init);
        requests.push({ endpoint, model: request.model });
        if (endpoint === responsesURL) {
          assert.ok(Array.isArray(request.input));
          return Response.json({
            id: 'fixture-response',
            status: 'completed',
            model: request.model,
            output: [
              {
                id: 'fixture-message',
                type: 'message',
                role: 'assistant',
                content: [{ type: 'output_text', text: 'Answer: 4', annotations: [] }],
              },
            ],
            usage: { input_tokens: 12, output_tokens: 3, total_tokens: 15 },
          });
        }
        assert.ok(
          endpoint === chatURL || endpoint === azureURL,
          `Unexpected endpoint: ${endpoint}`,
        );
        assert.ok(Array.isArray(request.messages));
        if (endpoint === chatURL && request.model === 'gpt-6-luna') {
          fastToolRequest = request;
        }
        return chatResponse();
      };
      const common = { apiKey: 'fixture-only', options: { fetch } };
      const openai = { ...common, name: 'openai', apiURL } as const;
      const fastConfig = axAIOpenAIFastConfig();
      const fastChat = new AxAIOpenAI({ ...common, apiURL, config: fastConfig });
      const azure = ai({
        ...common,
        name: 'azure-openai',
        resourceName: 'fixture',
        deploymentName: 'fixture-deployment',
      });
      const retired = axGetSupportedAIModels({ type: 'text' })
        .find((provider) => provider.name === 'openai')
        ?.models.find((row) => row.deprecatedOn && row.deprecatedOn < '2027-01-01');
      const retiredModel = Object.values(AxAIOpenAIModel).find((id) => id === retired?.name);
      assert.ok(retiredModel);
      const services = [
        ai(openai),
        ai({ ...openai, config: { model: AxAIOpenAIModel.GPT61Terra } }),
        ai({ ...openai, config: axAIOpenAICreativeConfig() }),
        ai({ ...openai, config: axAIOpenAIBestConfig() }),
        ai({ ...openai, config: fastConfig }),
        fastChat,
        // A past hosted shutdown date does not rewrite a pin on this fixture endpoint.
        ai({ ...openai, config: { model: retiredModel } }),
        ai({ ...common, name: 'openai-responses', apiURL }),
        azure,
      ];
      for (const service of services) {
        const response = completed(
          await service.chat(
            { chatPrompt: prompt, ...(service === fastChat ? { functions: [tool] } : {}) },
            { stream: false, abortSignal: ctx.signal, retry: { maxRetries: 0 } },
          ),
        );
        assert.equal(response.results[0]?.content, 'Answer: 4');
        if (service === azure) {
          assert.equal(response.modelUsage?.model, 'gpt-5.4-mini');
        }
      }
      assert.deepEqual(requests, [
        { endpoint: responsesURL, model: 'gpt-6-luna' },
        { endpoint: responsesURL, model: 'gpt-6.1-terra' },
        { endpoint: responsesURL, model: 'gpt-6-luna' },
        { endpoint: chatURL, model: 'gpt-5.4' },
        { endpoint: responsesURL, model: 'gpt-6-luna' },
        { endpoint: chatURL, model: 'gpt-6-luna' },
        { endpoint: chatURL, model: retiredModel },
        { endpoint: responsesURL, model: 'gpt-6-luna' },
        { endpoint: azureURL, model: 'gpt-5.4-mini' },
      ]);
      assert.equal(fastToolRequest?.reasoning_effort, 'none');
      assert.deepEqual(fastToolRequest?.tools, [
        { type: 'function', function: { name: tool.name, description: tool.description } },
      ]);
      assert.equal(fastToolRequest?.tool_choice, 'auto');
      return { requests, scope: 'Offline TypeScript requests and Ax usage label only.' };
    },
  },
  {
    id: '04-providers/configured-embeddings',
    title: 'Call configured embeddings only after checking the deployment operation contract',
    features: ['configured-live-embeddings', 'operation-capability-check', 'embedding-shape'],
    modes: ['offline', 'live'],
    async run(ctx) {
      const service =
        ctx.mode === 'live'
          ? ctx.ai
          : ai({
              name: 'openai-compatible',
              apiURL: 'https://fixture.invalid/v1',
              apiKey: 'fixture-only',
              config: { model: 'fixture-text', embedModel: 'fixture-vector' },
              options: {
                fetch: async () =>
                  Response.json({
                    data: [{ index: 0, embedding: [1, 0] }],
                    usage: { prompt_tokens: 3, total_tokens: 3 },
                  }),
              },
            });
      const profile = axAIProfiles().find(
        (row) => row.name === service.getName() || row.id === service.getName(),
      );
      assert.ok(
        profile?.operations.embed,
        `Configured provider ${service.getName()} must expose embeddings; select an embedding-capable deployment and embedding model`,
      );
      const response = await service.embed(
        { texts: ['task: search result | query: invoice refund policy'] },
        { abortSignal: ctx.signal, timeout: 30_000, retry: { maxRetries: 0 } },
      );
      assert.equal(response.embeddings.length, 1);
      assert.ok(response.embeddings[0] && response.embeddings[0].length > 0);
      assert.ok(response.embeddings[0].every(Number.isFinite));
      return {
        provider: profile.id,
        vectors: response.embeddings.length,
        dimensions: response.embeddings[0].length,
        scope:
          ctx.mode === 'live'
            ? 'configured embedding operation; no cross-provider equivalence claim'
            : 'fixture vector; real Ax embedding transport and parsing',
      };
    },
  },
];
