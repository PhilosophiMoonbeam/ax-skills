import assert from 'node:assert/strict';
import {
  AxAIOpenAIResponsesModel,
  type AxAIOpenAIResponsesRequest,
  AxAIRefusalError,
  type AxChatResponse,
  type AxChatResponseResult,
  type AxFunctionResultContent,
  AxMemory,
  ai,
  ax,
  f,
  fn,
} from '@ax-llm/ax';
import { z } from 'zod';
import { type Example, options, scriptedAI } from './support.ts';

const reply = (content: string): AxChatResponse => ({
  results: [{ index: 0, content, finishReason: 'stop' }],
});
const call = (
  name: string,
  params: object,
  id = 'call-1',
): NonNullable<AxChatResponseResult['functionCalls']>[number] => ({
  id,
  type: 'function',
  function: { name, params },
});
function chunks(results: readonly AxChatResponseResult[]): ReadableStream<AxChatResponse> {
  let index = 0;
  return new ReadableStream({
    pull(controller) {
      const result = results[index++];
      if (result) controller.enqueue({ results: [result] });
      else controller.close();
    },
  });
}

export const examples: readonly Example[] = [
  {
    id: '03-tools-streaming/tool-extraction',
    title: 'Typed read-only inventory tool, then a grounded answer',
    features: [
      'fn',
      'StandardSchema tool args',
      'returns',
      'native tools',
      'forced function',
      'onFunctionCall',
    ],
    modes: ['offline', 'live'],
    async run(ctx) {
      const inventory: Record<string, { priceUsd: number; available: number }> = {
        Notebook: { priceUsd: 12, available: 7 },
      };
      let reads = 0;
      // Application code, not the model, owns inventory facts and authorization.
      const lookupProduct = fn('lookupProduct')
        .description('Read the owned example inventory for an exact product name')
        .arg(z.object({ productName: z.string().min(1) }))
        .returns(z.object({ priceUsd: z.number().min(0), available: z.number().min(0) }))
        .handler(async ({ productName }) => {
          reads++;
          const found = inventory[productName];
          if (!found) throw new Error(`Product not found: ${productName}`);
          return found;
        })
        .build();
      const ai =
        ctx.mode === 'live'
          ? ctx.ai
          : scriptedAI((_request, index) =>
              index === 0
                ? {
                    results: [
                      {
                        index: 0,
                        functionCalls: [call('lookupProduct', { productName: 'Notebook' })],
                        finishReason: 'function_call',
                      },
                    ],
                  }
                : reply('Price Usd: 12\nAvailable: 7'),
            );
      const traces: string[] = [];
      const gen = ax('questionText:string -> priceUsd:number, available:number');
      const result = await gen.forward(
        ai,
        { questionText: 'Use lookupProduct for Notebook. Return its price and available count.' },
        {
          ...options(ctx),
          functions: [lookupProduct],
          functionCallMode: 'native',
          functionCall: { type: 'function', function: { name: 'lookupProduct' } },
          onFunctionCall: (trace) => {
            traces.push(`${trace.fn}:${trace.ok}`);
          },
        },
      );
      assert.equal(result.priceUsd, 12);
      assert.equal(result.available, 7);
      assert.equal(reads, 1);
      assert(traces.some((trace) => trace.includes('true')));
      return {
        result,
        inventoryReads: reads,
        traces,
        prerequisite: 'Live provider with native tool calling',
      };
    },
  },
  {
    id: '03-tools-streaming/standard-schema-fields',
    title: 'Mix native and per-field Zod tools with optional inputs and array returns',
    features: [
      'fn.arg',
      'StandardSchema',
      'optional',
      'Ax hints',
      'returnsField',
      'host-validation',
    ],
    modes: ['offline'],
    async run(ctx) {
      const skuSchema = z
        .string()
        .refine((sku) => /^SKU-\d$/.test(sku), 'SKU must use SKU-digit format');
      const noteSchema = z.string().optional();
      const idsSchema = z.array(z.string());
      const reads: { sku: string; quantity: number; note: string | undefined }[] = [];
      const lookup = fn('lookupItems')
        .description('Read matching owned example item IDs')
        .arg('quantity', f.number())
        .arg('sku', skuSchema, { cache: true })
        .arg('note', noteSchema)
        .returnsField('itemIds', idsSchema)
        .handler(async ({ sku, quantity, note }) => {
          // AxGen checks the published JSON Schema before dispatch. The host
          // still enforces refinements that the published schema cannot express.
          const checkedSku: string = skuSchema.parse(sku);
          const checkedNote: string | undefined = noteSchema.parse(note);
          reads.push({ sku: checkedSku, quantity, note: checkedNote });
          return {
            itemIds: idsSchema.parse(
              Array.from({ length: quantity }, (_, i) => `${checkedSku}:${i + 1}`),
            ),
          };
        })
        .build();
      assert.deepEqual(lookup.parameters.required, ['quantity', 'sku']);
      assert.equal(lookup.returns?.properties?.itemIds?.type, 'array');
      assert.equal(lookup.returns?.properties?.itemIds?.items?.type, 'string');
      const gen = ax('requestText:string -> itemIds:string[]');
      const invalid = scriptedAI(() => ({
        results: [
          {
            index: 0,
            functionCalls: [call('lookupItems', { quantity: 1, sku: 'wrong' })],
            finishReason: 'function_call',
          },
        ],
      }));
      await assert.rejects(
        () =>
          gen.forward(
            invalid,
            { requestText: 'Read an invalid SKU' },
            {
              ...options(ctx),
              functions: [lookup],
              functionCallMode: 'native',
            },
          ),
        /SKU must use SKU-digit format/,
      );
      assert.deepEqual(reads, [], 'Host validation rejects the argument before the owned read');
      const model = scriptedAI((request, index) => {
        if (index < 2)
          return {
            results: [
              {
                index: 0,
                functionCalls: [
                  call(
                    'lookupItems',
                    index === 0
                      ? { quantity: 2, sku: 'SKU-1' }
                      : { quantity: 1, sku: 'SKU-2', note: 'explicit' },
                    `schema-${index}`,
                  ),
                ],
                finishReason: 'function_call',
              },
            ],
          };
        assert.equal(index, 2, 'Bounded tool execution must not retry');
        const toolResults = request.chatPrompt.filter((message) => message.role === 'function');
        const history = JSON.stringify(toolResults);
        assert.match(history, /SKU-1:2/);
        assert.match(history, /SKU-2:1/);
        return reply('Item Ids: ["SKU-1:1", "SKU-1:2", "SKU-2:1"]');
      });
      const result = await gen.forward(
        model,
        {
          requestText:
            'Read two SKU-1 items without a note, then one SKU-2 item with an explicit note.',
        },
        {
          ...options(ctx),
          functions: [lookup],
          functionCallMode: 'native',
        },
      );
      assert.deepEqual(result.itemIds, ['SKU-1:1', 'SKU-1:2', 'SKU-2:1']);
      assert.deepEqual(reads, [
        { sku: 'SKU-1', quantity: 2, note: undefined },
        { sku: 'SKU-2', quantity: 1, note: 'explicit' },
      ]);
      let vendorValidationCalls = 0;
      const unsupported = {
        '~standard': {
          version: 1 as const,
          vendor: 'local-example',
          validate: (value: unknown) => {
            vendorValidationCalls++;
            return { value };
          },
        },
      };
      assert.throws(
        () => fn('unsupported').arg('value', unsupported),
        /Unsupported Standard Schema vendor/,
      );
      assert.equal(
        vendorValidationCalls,
        0,
        'Unsupported vendors fail locally during conversion, before validation or model I/O',
      );
      return {
        result,
        reads,
        vendorValidationCalls,
        boundary:
          'cache is an accepted Ax companion hint, not a tool-cache guarantee; original Zod constraints are enforced explicitly by this host handler.',
      };
    },
  },
  {
    id: '03-tools-streaming/responses-optional-arguments',
    title: 'Preserve optional fields and a required nullable cursor in Responses tools',
    features: [
      'Responses function tools',
      'nested optional arguments',
      'nullable cursor',
      'native JSON Schema',
    ],
    modes: ['offline'],
    async run(ctx) {
      const received: unknown[] = [];
      const cursorSchema = z.string().min(1).nullable();
      const readPage = fn('readPage')
        .description('Read a local account page. Use cursor: null for the first page.')
        .arg('account', f.string())
        .arg('cursor', cursorSchema)
        .arg('filter', f.object({ status: f.string(), owner: f.string().optional() }).optional())
        .arg('rows', f.object({ id: f.string(), label: f.string().optional() }).array().optional())
        .handler((args) => {
          const cursor = cursorSchema.parse(args.cursor);
          received.push(args);
          return `${args.account}: ${cursor ?? 'first page'}`;
        })
        .build();
      // The builder drops null from this Zod field. Correct only the emitted
      // type; retain requiredness, the surrounding schema and the host parser.
      const cursorParameter = readPage.parameters.properties?.cursor;
      assert.ok(cursorParameter);
      cursorParameter.type = ['string', 'null'];
      const parameters = structuredClone(readPage.parameters);
      assert.deepEqual(parameters.required, ['account', 'cursor']);
      assert.deepEqual(parameters.properties?.filter?.required, ['status']);
      assert.deepEqual(parameters.properties?.rows?.items?.required, ['id']);

      const model = AxAIOpenAIResponsesModel.GPT6Luna;
      const account = 'demo-account';
      const firstArgs = {
        account,
        cursor: null,
        filter: { status: 'open' },
        rows: [{ id: 'row-1' }],
      };
      const nextArgs = { account, cursor: 'page-2' };
      const firstPage = `${account}: first page`;
      const nextPage = `${account}: page-2`;
      const requestTool = (id: string, args: object) => ({
        type: 'function_call',
        id: `item-${id}`,
        call_id: id,
        name: readPage.name,
        arguments: JSON.stringify(args),
        status: 'completed',
      });
      const requests: AxAIOpenAIResponsesRequest[] = [];
      const service = ai({
        name: 'openai-responses',
        apiKey: 'fixture-only',
        apiURL: 'https://fixture.invalid/v1',
        config: { model, stream: false, reasoningEffort: 'none' },
        options: {
          retry: { maxRetries: 0 },
          fetch: async (url, init) => {
            assert.equal(String(url), 'https://fixture.invalid/v1/responses');
            const request = JSON.parse(String(init?.body)) as AxAIOpenAIResponsesRequest;
            requests.push(request);
            assert.ok(requests.length <= 3, 'Expected two tool steps and one final answer');
            return Response.json({
              id: `response-${requests.length}`,
              model,
              status: 'completed',
              output:
                requests.length === 1
                  ? [
                      requestTool('missing-cursor', { account }),
                      requestTool('wrong-cursor-type', { account, cursor: 7 }),
                      requestTool('first-page', firstArgs),
                    ]
                  : requests.length === 2
                    ? [requestTool('next-page', nextArgs)]
                    : [
                        {
                          type: 'message',
                          id: 'answer-item-1',
                          role: 'assistant',
                          status: 'completed',
                          content: [
                            { type: 'output_text', text: JSON.stringify({ answerText: nextPage }) },
                          ],
                        },
                      ],
              usage: { input_tokens: 4, output_tokens: 2, total_tokens: 6 },
            });
          },
        },
      });
      const signature = f().input('taskText', f.string()).output('answerText', f.string());
      const result = await ax(signature.useStructured().build()).forward(
        service,
        { taskText: 'Read both pages for demo-account.' },
        {
          ...options(ctx),
          stream: false,
          maxRetries: 0,
          functions: [readPage],
          functionCallMode: 'native',
          structuredOutputMode: 'native',
        },
      );
      assert.equal(requests.length, 3);
      for (const request of requests) {
        const tool = request.tools?.find((entry) => entry.type === 'function');
        assert.equal(tool?.name, readPage.name);
        // Omitted strict can make the provider normalize optional arguments into required fields.
        assert.equal(tool?.strict, false);
        assert.deepEqual(tool?.parameters, parameters);
        const format = request.text?.format;
        assert.ok(format?.type === 'json_schema');
        assert.equal(format.strict, true);
      }
      assert.deepEqual(readPage.parameters, parameters);
      assert.deepEqual(
        received,
        [firstArgs, nextArgs],
        'Only the valid cursors reached the handler',
      );
      const outputs = (step: number) => {
        const input = requests[step]?.input;
        assert.ok(Array.isArray(input));
        return input.filter((item) => item.type === 'function_call_output');
      };
      const firstOutputs = outputs(1);
      for (const id of ['missing-cursor', 'wrong-cursor-type']) {
        const rejected = firstOutputs.find((item) => item.call_id === id);
        assert.ok(rejected);
        assert.match(String(rejected.output), /cursor/i);
      }
      assert.ok(
        firstOutputs.some((item) => item.call_id === 'first-page' && item.output === firstPage),
      );
      assert.ok(
        outputs(2).some((item) => item.call_id === 'next-page' && item.output === nextPage),
      );
      assert.deepEqual(result, { answerText: nextPage });
      return { result, toolStrict: false, outputStrict: true, requests: requests.length };
    },
  },
  {
    id: '03-tools-streaming/tool-content-results',
    title: 'Keep typed tool content in history and replay it in a native Responses session',
    features: ['tool result media', 'formatter bypass', 'Responses session continuation'],
    modes: ['offline'],
    async run(ctx) {
      const image =
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGOoBwAAgQCA05RTSgAAAABJRU5ErkJggg==';
      const text = 'Inventory thumbnail';
      const altText = 'A single pixel';
      const parts = [
        { type: 'text', text },
        { type: 'image', mimeType: 'image/png', image, altText },
      ] satisfies AxFunctionResultContent;
      const mixed = [
        { type: 'text', text },
        { type: 'image', image },
      ];
      const photoCallId = 'photo-call';
      let photoExecutions = 0;
      const getPhoto = fn('getPhoto')
        .description('Return the owned inventory thumbnail')
        .execution('background')
        .handler(() => {
          photoExecutions++;
          return parts;
        })
        .build();
      const readRecords = fn('readRecords')
        .description('Return empty or legacy records as ordinary data')
        .arg('kind', f.string())
        .handler(({ kind }) => (kind === 'empty' ? [] : mixed))
        .build();
      const signature = 'taskText:string -> answerText:string';
      const values = { taskText: 'Read the inventory thumbnail.' };
      const answer = 'Thumbnail received.';
      const answerText = `Answer Text: ${answer}`;
      const formattedValues: string[] = [];
      const loop = scriptedAI((request, index) => {
        if (index === 0) {
          return {
            results: [
              {
                index: 0,
                functionCalls: [
                  call(getPhoto.name, {}, photoCallId),
                  call(readRecords.name, { kind: 'empty' }, 'empty-call'),
                  call(readRecords.name, { kind: 'mixed' }, 'mixed-call'),
                ],
                finishReason: 'function_call',
              },
            ],
          };
        }
        assert.equal(index, 1);
        const history = request.chatPrompt.filter((message) => message.role === 'function');
        const photo = history.find((message) => message.functionId === photoCallId);
        assert.deepEqual(photo?.content, parts);
        assert.equal(photo?.result, `${text}\n${altText}`);
        for (const [callId, value] of [
          ['empty-call', []],
          ['mixed-call', mixed],
        ] as const) {
          const ordinary = history.find((message) => message.functionId === callId);
          assert.equal(ordinary?.content, undefined);
          assert.equal(ordinary?.result, `FORMATTED:${JSON.stringify(value)}`);
        }
        return reply(answerText);
      });
      const opts = { ...options(ctx), maxRetries: 0, functionCallMode: 'native' as const };
      const ordinaryResult = await ax(signature).forward(loop, values, {
        ...opts,
        asyncMode: 'off',
        functions: [getPhoto, readRecords],
        functionResultFormatter(value) {
          const json = JSON.stringify(value);
          formattedValues.push(json);
          return `FORMATTED:${json}`;
        },
      });
      assert.equal(ordinaryResult.answerText, answer);
      assert.deepEqual(formattedValues.sort(), ['[]', JSON.stringify(mixed)]);
      assert.equal(photoExecutions, 1);

      const model = AxAIOpenAIResponsesModel.GPT6Astra;
      const firstResponseId = 'tool-response';
      const requests: AxAIOpenAIResponsesRequest[] = [];
      const service = ai({
        name: 'openai-responses',
        apiKey: 'fixture-only',
        apiURL: 'https://fixture.invalid/v1',
        config: { model },
        options: {
          retry: { maxRetries: 0 },
          fetch: async (url, init) => {
            assert.equal(String(url), 'https://fixture.invalid/v1/responses');
            const request = JSON.parse(String(init?.body)) as AxAIOpenAIResponsesRequest;
            requests.push(request);
            assert.ok(requests.length <= 2);
            const first = requests.length === 1;
            const id = first ? firstResponseId : 'answer-response';
            const item = first
              ? {
                  type: 'function_call',
                  id: 'photo-item',
                  call_id: photoCallId,
                  name: getPhoto.name,
                  arguments: '{}',
                  status: 'completed',
                }
              : {
                  type: 'message',
                  id: 'answer-item',
                  role: 'assistant',
                  status: 'completed',
                  content: [{ type: 'output_text', text: answerText, annotations: [] }],
                };
            const events = [
              { type: 'response.created', response: { id, model, status: 'in_progress' } },
              { type: 'response.output_item.done', output_index: 0, item },
              {
                type: 'response.completed',
                response: { id, model, status: 'completed', output: [item] },
              },
            ];
            return new Response(
              events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''),
              {
                headers: { 'content-type': 'text/event-stream' },
              },
            );
          },
        },
      });
      const nativeResult = await ax(signature).forward(service, values, {
        ...opts,
        thinkingTokenBudget: 'low',
        functions: [getPhoto],
        functionResultFormatter() {
          throw new Error('The Responses media result must bypass the formatter');
        },
      });
      assert.equal(nativeResult.answerText, answer);
      assert.equal(photoExecutions, 2);
      assert.equal(requests.length, 2);
      assert.equal(requests[0]?.previous_response_id, undefined);
      assert.equal(requests[1]?.previous_response_id, firstResponseId);
      assert.deepEqual(requests[1]?.input, [
        {
          type: 'function_call_output',
          call_id: photoCallId,
          output: [
            { type: 'input_text', text },
            { type: 'input_image', image_url: `data:image/png;base64,${image}`, detail: 'auto' },
          ],
        },
      ]);
      return { answer, photoCallId, formattedResults: formattedValues.length };
    },
  },
  {
    id: '03-tools-streaming/unknown-tool-recovery',
    title: 'Unknown calls receive plain errors while valid siblings execute once',
    features: [
      'unknown tool names',
      'formatter bypass',
      'batch call IDs',
      'forward',
      'streamingForward',
    ],
    modes: ['offline'],
    async run(ctx) {
      const outcomes = [];
      for (const streaming of [false, true]) {
        let executions = 0;
        let formats = 0;
        let requests = 0;
        const lookupStock = fn('lookupStock')
          .description('Read owned stock')
          .arg('productName', f.string())
          .returnsField('available', f.number())
          .handler(async () => {
            executions++;
            return { available: 7 };
          })
          .build();
        const ai = scriptedAI((request, index) => {
          requests++;
          if (index === 0) {
            const result: AxChatResponseResult = {
              index: 0,
              functionCalls: [
                call('misspelledStock', {}, 'unknown-id'),
                call('lookupStock', { productName: 'Notebook' }, 'valid-id'),
              ],
              finishReason: 'function_call',
            };
            return streaming ? chunks([result]) : { results: [result] };
          }
          const toolResults = request.chatPrompt.filter((message) => message.role === 'function');
          const unknown = toolResults.find((message) => message.functionId === 'unknown-id');
          const valid = toolResults.find((message) => message.functionId === 'valid-id');
          assert(unknown && valid);
          assert.equal(unknown.isError, true);
          assert.match(unknown.result, /^Function not found:/);
          assert.match(unknown.result, /lookupStock/);
          assert.equal(valid.result, 'FORMATTED:{"available":7}');
          const result: AxChatResponseResult = {
            index: 0,
            content: 'Available: 7',
            finishReason: 'stop',
          };
          return streaming ? chunks([result]) : { results: [result] };
        });
        const gen = ax('questionText:string -> available:number');
        const opts = {
          ...options(ctx),
          functions: [lookupStock],
          functionResultFormatter: (value: unknown) => {
            formats++;
            return `FORMATTED:${JSON.stringify(value)}`;
          },
        };
        let available: number | undefined;
        if (streaming) {
          for await (const chunk of gen.streamingForward(
            ai,
            { questionText: 'Read Notebook stock' },
            opts,
          )) {
            if (chunk.delta.available !== undefined) available = chunk.delta.available;
          }
        } else
          available = (await gen.forward(ai, { questionText: 'Read Notebook stock' }, opts))
            .available;
        assert.equal(available, 7);
        assert.equal(executions, 1);
        assert.equal(formats, 1);
        assert.equal(requests, 2);
        outcomes.push({ streaming, available, executions, formats, requests });
      }
      return {
        outcomes,
        proof:
          'Unknown names are recoverable; arbitrary handler/formatter errors are not swallowed',
      };
    },
  },
  {
    id: '03-tools-streaming/mixed-tool-text-history',
    title: 'Retain mixed tool-call text in parser state and the next request',
    features: [
      'streamingForward',
      'mixed text and tool calls',
      'assistant history',
      'version resets',
    ],
    modes: ['offline'],
    async run(ctx) {
      const outcomes = [];
      for (const suffix of ['', ' now.']) {
        let requests = 0;
        let executions = 0;
        const mem = new AxMemory();
        const lookup = fn('lookup')
          .description('Read an owned in-memory value')
          .handler(async () => {
            executions++;
            return 'data';
          })
          .build();
        const service = scriptedAI((request, index) => {
          requests++;
          assert(requests <= 2, 'The finite scenario must finish after its tool result');
          if (index === 0)
            return chunks([
              { index: 0, content: 'Answer: Looking ' },
              {
                index: 0,
                content: 'up data',
                functionCalls: [call('lookup', {}, 'mixed-call')],
                finishReason: 'function_call',
              },
              ...(suffix
                ? [{ index: 0, content: suffix, finishReason: 'function_call' as const }]
                : []),
            ]);
          const assistant = request.chatPrompt.find(
            (message) => message.role === 'assistant' && message.functionCalls?.length,
          );
          assert(assistant && assistant.role === 'assistant');
          assert.equal(assistant.content, `Answer: Looking up data${suffix}`);
          assert.equal(assistant.functionCalls?.[0]?.id, 'mixed-call');
          const toolResult = request.chatPrompt.find((message) => message.role === 'function');
          assert(toolResult && toolResult.role === 'function');
          assert.equal(toolResult.functionId, 'mixed-call');
          assert.equal(toolResult.result, 'data');
          return chunks([{ index: 0, content: 'Answer: done', finishReason: 'stop' }]);
        });
        const gen = ax('question:string -> answer:string');
        const byVersion = new Map<number, string>();
        for await (const chunk of gen.streamingForward(
          service,
          { question: 'Read the owned value' },
          { ...options(ctx), mem, functions: [lookup], asyncMode: 'off' },
        )) {
          byVersion.set(
            chunk.version,
            (byVersion.get(chunk.version) ?? '') + (chunk.delta.answer ?? ''),
          );
        }
        assert.equal(requests, 2);
        assert.equal(executions, 1);
        assert.equal([...byVersion.values()].at(-1), 'done');
        if (suffix)
          assert(
            [...byVersion.values()].includes('Looking up data now.'),
            'Later text-only chunks must extract the middle text from the tool-call chunk',
          );
        const retained = mem
          .history(0)
          .find((message) => message.role === 'assistant' && message.functionCalls?.length);
        assert(retained && retained.role === 'assistant');
        assert.equal(retained.content, `Answer: Looking up data${suffix}`);
        assert.match(
          gen.getChatLog()[1]?.messages.find((message) => message.role === 'assistant')?.content ??
            '',
          /Answer: Looking up data/,
        );
        outcomes.push({ suffix, executions, requests, versions: [...byVersion] });
      }
      return {
        outcomes,
        boundary:
          'Real AxGen parsing and memory over finite scripted model chunks; no provider inference or generated-language execution.',
      };
    },
  },
  {
    id: '03-tools-streaming/stream-tool-argument-deltas',
    title: 'Assemble split tool arguments before executing the handler once',
    features: ['streamingForward', 'OpenAI-compatible SSE', 'tool-call argument deltas'],
    modes: ['offline'],
    async run(ctx) {
      const model = 'fixture-model';
      const callDelta = (fnDelta: { name?: string | null; arguments?: string | null }) => ({
        tool_calls: [{ index: 0, function: fnDelta }],
      });
      const event = (delta: object, finishReason: 'tool_calls' | 'stop' | null = null) => ({
        id: 'fixture-stream',
        object: 'chat.completion.chunk',
        model,
        choices: [{ index: 0, delta, finish_reason: finishReason }],
      });
      const scenarios = [
        { label: 'missing', first: {} },
        { label: 'null', first: { name: null, arguments: null } },
        { label: 'empty', first: { name: '', arguments: '' } },
      ];
      const outcomes = [];
      for (const { label, first } of scenarios) {
        let requests = 0;
        const received: unknown[] = [];
        const lookup = fn('lookupOrder')
          .description('Read a fixture order by ID')
          .arg('orderId', f.string())
          .handler(({ orderId }) => {
            received.push({ orderId });
            return `Found ${orderId}.`;
          })
          .build();
        const service = ai({
          name: 'openai-compatible',
          apiKey: 'fixture-only',
          apiURL: 'https://fixture.invalid/v1',
          config: { model },
          options: {
            retry: { maxRetries: 0 },
            fetch: async () => {
              assert.ok(++requests <= 2, 'The fixture allows one tool step and one answer');
              const events =
                requests === 1
                  ? [
                      event({
                        role: 'assistant',
                        tool_calls: [
                          { id: 'order-call', type: 'function', index: 0, function: first },
                        ],
                      }),
                      event(callDelta({ name: 'lookup', arguments: '{"orderId":' })),
                      event(callDelta({ name: null, arguments: null })),
                      event(callDelta({ name: 'Order', arguments: '"A100"}' })),
                      event({}, 'tool_calls'),
                    ]
                  : [event({ content: 'Answer: Found A100.' }), event({}, 'stop')];
              const data = events.map((entry) => `data: ${JSON.stringify(entry)}\n\n`).join('');
              return new Response(`${data}data: [DONE]\n\n`, {
                headers: { 'content-type': 'text/event-stream' },
              });
            },
          },
        });
        let answer = '';
        for await (const chunk of ax('question:string -> answer:string').streamingForward(
          service,
          { question: 'Look up order A100.' },
          { ...options(ctx), functions: [lookup], functionCallMode: 'native', asyncMode: 'off' },
        )) {
          answer += chunk.delta.answer ?? '';
        }
        assert.deepEqual(received, [{ orderId: 'A100' }], label);
        assert.equal(requests, 2, label);
        assert.equal(answer, 'Found A100.', label);
        outcomes.push({ initialArguments: label, calls: received.length, answer });
      }
      return {
        outcomes,
        boundary: 'Real TypeScript adapter and AxGen over injected SSE; no live provider calls.',
      };
    },
  },
  {
    id: '03-tools-streaming/prompt-tools',
    title: 'Prompt-tool boundaries and a native host-execution control',
    features: ['functionCallMode prompt', 'tool emulation'],
    modes: ['offline'],
    async run(ctx) {
      let reads = 0;
      const lookupPrice = fn('lookupPrice')
        .description('Read owned product price')
        .arg('productName', f.string())
        .returnsField('priceUsd', f.number())
        .handler(async ({ productName }) => {
          assert.equal(productName, 'Notebook');
          reads++;
          return { priceUsd: 12 };
        })
        .build();
      // Use the requested wire keys, not the human-readable field titles.
      const toolOutput = 'lookup_price_product_name: Notebook';
      const mem = new AxMemory();
      const missing = await ax('questionText:string -> priceUsd:number').forward(
        scriptedAI(
          (request) => {
            assert.equal(request.functions?.length ?? 0, 0);
            const system = request.chatPrompt.find((message) => message.role === 'system');
            assert(system && system.role === 'system');
            assert.match(system.content, /wire key: `lookup_price_product_name`/);
            return reply(toolOutput);
          },
          { functions: false },
        ),
        { questionText: 'Look up Notebook price' },
        { ...options(ctx), mem, functions: [lookupPrice], functionCallMode: 'prompt' },
      );
      const parsedCalls = mem
        .history(0)
        .flatMap((message) => (message.role === 'assistant' ? (message.functionCalls ?? []) : []));
      assert.equal(parsedCalls.length, 1);
      assert.equal(parsedCalls[0]?.function.name, 'lookupPrice');
      const parsedParams = parsedCalls[0]?.function.params;
      assert.deepEqual(typeof parsedParams === 'string' ? JSON.parse(parsedParams) : parsedParams, {
        productName: 'Notebook',
      });
      // Only classify the pinned non-streaming boundary after proving parsing.
      assert.equal(reads, 0);
      assert.equal(
        mem.history(0).some((message) => message.role === 'function'),
        false,
      );
      assert.equal('priceUsd' in missing && missing.priceUsd !== undefined, false);
      const streamMem = new AxMemory();
      let streamedPrice: number | undefined;
      let promptRequests = 0;
      const promptAI = scriptedAI(
        (request) => {
          promptRequests++;
          assert.equal(request.functions?.length ?? 0, 0);
          return chunks([{ index: 0, content: toolOutput, finishReason: 'stop' }]);
        },
        { functions: false },
      );
      for await (const chunk of ax('questionText:string -> priceUsd:number').streamingForward(
        promptAI,
        { questionText: 'Look up Notebook price' },
        { ...options(ctx), mem: streamMem, functions: [lookupPrice], functionCallMode: 'prompt' },
      )) {
        if (chunk.delta.priceUsd !== undefined) streamedPrice = chunk.delta.priceUsd;
      }
      const streamCalls = streamMem
        .history(0)
        .flatMap((message) => (message.role === 'assistant' ? (message.functionCalls ?? []) : []));
      const streamedCall = streamCalls.find((entry) => entry.function.name === 'lookupPrice');
      assert(streamedCall);
      const streamedParams = streamedCall.function.params;
      assert.deepEqual(
        typeof streamedParams === 'string' ? JSON.parse(streamedParams) : streamedParams,
        { productName: 'Notebook' },
      );
      const streamedResult = streamMem
        .history(0)
        .find((message) => message.role === 'function' && message.functionId === streamedCall.id);
      assert(streamedResult && streamedResult.role === 'function');
      assert.match(streamedResult.result, /"priceUsd"\s*:\s*12/);
      assert.equal(reads, 1);
      assert.equal(promptRequests, 1);
      assert.equal(streamedPrice, undefined);
      // Streaming prompt emulation updates the assistant message after the tool result, so the loop does not continue.
      let priceUsd: number | undefined;
      let toolResultSeen = false;
      const ai = scriptedAI((request, index) => {
        assert.equal(request.functions?.[0]?.name, 'lookupPrice');
        if (index === 0)
          return chunks([
            {
              index: 0,
              functionCalls: [call('lookupPrice', { productName: 'Notebook' })],
              finishReason: 'function_call',
            },
          ]);
        const assistantCalls = request.chatPrompt.flatMap((message) =>
          message.role === 'assistant' ? (message.functionCalls ?? []) : [],
        );
        const priceCall = assistantCalls.find((entry) => entry.function.name === 'lookupPrice');
        assert(priceCall);
        const priceParams = priceCall.function.params;
        assert.deepEqual(typeof priceParams === 'string' ? JSON.parse(priceParams) : priceParams, {
          productName: 'Notebook',
        });
        const toolResult = request.chatPrompt.find(
          (message) => message.role === 'function' && message.functionId === priceCall.id,
        );
        assert(toolResult && toolResult.role === 'function');
        assert.match(toolResult.result, /"priceUsd"\s*:\s*12/);
        assert.equal(reads, 2);
        toolResultSeen = true;
        return chunks([{ index: 0, content: 'priceUsd: 12', finishReason: 'stop' }]);
      });
      for await (const chunk of ax('questionText:string -> priceUsd:number').streamingForward(
        ai,
        { questionText: 'Look up Notebook price' },
        { ...options(ctx), functions: [lookupPrice], functionCallMode: 'native' },
      )) {
        if (chunk.delta.priceUsd !== undefined) priceUsd = chunk.delta.priceUsd;
      }
      assert.equal(priceUsd, 12);
      assert.equal(reads, 2);
      assert(toolResultSeen);
      return {
        result: { priceUsd },
        reads,
        toolResultSeen,
        parsedPromptCalls: parsedCalls.length,
        promptRequests,
        nonStreamingPromptExecutionMissing: true,
        streamingPromptContinuationMissing: true,
        proof:
          'Non-streaming prompt emulation records the call without executing it. Streaming prompt emulation runs the handler and records its result under the call ID, but makes no follow-up request. Native streaming runs the same handler and uses its result to produce the final price.',
      };
    },
  },
  {
    id: '03-tools-streaming/stop-functions',
    title: 'Stop tools finish a host workflow without inventing a final answer',
    features: ['stopFunction string', 'stopFunction array', 'thought preservation'],
    modes: ['offline'],
    async run(ctx) {
      const outcomes = [];
      for (const stopFunction of ['finishReview', ['finishReview', 'escalateReview']]) {
        let submitted = 0;
        const finishReview = fn('finishReview')
          .description('Complete the owned in-memory review')
          .arg('reviewId', f.string())
          .handler(async ({ reviewId }) => {
            assert.equal(reviewId, 'review-42');
            submitted++;
            return { accepted: true };
          })
          .build();
        const gen = ax('reviewText:string -> decisionText:string');
        const result = await gen.forward(
          scriptedAI([
            {
              results: [
                {
                  index: 0,
                  thought: 'The review is complete.',
                  functionCalls: [call('finishReview', { reviewId: 'review-42' })],
                  finishReason: 'function_call',
                },
              ],
            },
          ]),
          { reviewText: 'Complete review-42 in memory' },
          { ...options(ctx), functions: [finishReview], stopFunction, showThoughts: true },
        );
        assert.equal(submitted, 1);
        assert.equal(result.decisionText, undefined);
        assert.match(result.thought ?? '', /review is complete/);
        outcomes.push({ stopFunction, submitted, result });
      }
      return { outcomes, proof: 'Stop is workflow completion, not validated answer generation' };
    },
  },
  {
    id: '03-tools-streaming/stream-validation',
    title: 'Streaming guards reject unsafe partial output and reset provisional UI state',
    features: ['streamingForward', 'addStreamingAssert', 'version resets', 'provisional output'],
    modes: ['offline'],
    async run(ctx) {
      const gen = ax('requestText:string -> replyText:string');
      // A hard no-secret invariant, never a reward to maximize.
      gen.addStreamingAssert(
        'replyText',
        (partial) => !partial.includes('SECRET'),
        'Do not disclose SECRET',
      );
      const ai = scriptedAI((_request, index) =>
        index === 0
          ? chunks([
              { index: 0, content: 'Reply Text: Public preface. ' },
              { index: 0, content: 'SECRET' },
              { index: 0, finishReason: 'stop' },
            ])
          : chunks([
              { index: 0, content: 'Reply Text: Safe ' },
              { index: 0, content: 'response.', finishReason: 'stop' },
            ]),
      );
      let version = -1;
      let replyText = '';
      const versions: number[] = [];
      for await (const chunk of gen.streamingForward(
        ai,
        { requestText: 'Write a public response without secrets' },
        options(ctx),
      )) {
        assert(chunk.version >= version);
        if (chunk.version !== version) {
          version = chunk.version;
          versions.push(version);
          replyText = ''; // Replace the provisional UI, never concatenate attempts.
        }
        replyText += chunk.delta.replyText ?? '';
        assert(!replyText.includes('SECRET'));
      }
      assert.equal(replyText, 'Safe response.');
      assert(versions.length >= 2);
      return {
        replyText,
        versions,
        proof:
          'Text before final completion is provisional; guards do not make arbitrary text safe',
      };
    },
  },
  {
    id: '03-tools-streaming/code-and-json-deltas',
    title: 'Merge per sample, strip split code fences and preserve punctuation and Unicode',
    features: [
      'streamed code fences',
      'partial JSON repair',
      'split Unicode escapes',
      'array deltas',
      'surrogate pairs',
      'sample index',
    ],
    modes: ['offline'],
    async run(ctx) {
      const codeGen = ax('taskBrief:string -> javascriptCode:code(javascript)');
      let code = '';
      for await (const chunk of codeGen.streamingForward(
        scriptedAI(() =>
          chunks([
            { index: 0, content: 'Javascript Code: ``' },
            { index: 0, content: '`javascript\nconsole.log("' },
            { index: 0, content: '\ud83d' },
            { index: 0, content: '\ude00");\n``' },
            { index: 0, content: '`', finishReason: 'stop' },
          ]),
        ),
        { taskBrief: 'Print a smile' },
        options(ctx),
      )) {
        const delta = chunk.delta.javascriptCode ?? '';
        assert(!/[\uD800-\uDBFF]$/.test(delta));
        code += delta;
      }
      assert.equal(code.trim(), 'console.log("😀");');
      const signature = f()
        .input('sourceText', f.string())
        .output('language', f.string())
        .output('summaryText', f.string())
        .output('tags', f.string().array())
        .useStructured()
        .build();
      // Cross Ax's 160-character partial-parse threshold before the escape completes.
      const start = 'literal, t';
      const rest =
        ', n, ] — The editor preserved every punctuation mark in the source passage, ' +
        'including the commas and brackets before this greeting: ';
      const samples = new Map<number, { language: string; summaryText: string; tags: string[] }>();
      let version = -1;
      let sawPrefix = false;
      for await (const chunk of ax(signature).streamingForward(
        scriptedAI(
          () =>
            chunks([
              { index: 0, content: `{"language":"zh","summaryText":"${start}` },
              { index: 0, content: `${rest}\\u4F` },
              { index: 0, content: '60好 😀","tags":["alpha",' },
              { index: 0, content: '"beta"]}', finishReason: 'stop' },
            ]),
          { structuredOutputs: true },
        ),
        { sourceText: 'Preserve punctuation, the Chinese greeting and two tags' },
        options(ctx),
      )) {
        if (version !== chunk.version) {
          version = chunk.version;
          samples.clear();
          sawPrefix = false;
        }
        let state = samples.get(chunk.index);
        if (!state) {
          state = { language: '', summaryText: '', tags: [] };
          samples.set(chunk.index, state);
        }
        state.language += chunk.delta.language ?? '';
        state.summaryText += chunk.delta.summaryText ?? '';
        state.tags.push(...(chunk.delta.tags ?? []));
        if (chunk.index === 0 && state.summaryText === start + rest) {
          assert.equal(state.language, 'zh');
          sawPrefix = true;
        }
      }
      assert(sawPrefix, 'Expose the prior field and text before the escape completes');
      assert.deepEqual(samples.get(0), {
        language: 'zh',
        summaryText: `${start}${rest}你好 😀`,
        tags: ['alpha', 'beta'],
      });
      return {
        code,
        sawPrefix,
        samples: [...samples],
        proof: 'Real Ax incremental parsing over explicitly scripted chunks',
      };
    },
  },
  {
    id: '03-tools-streaming/refusal-retry',
    title: 'A refusal after partial text retries from the user turn and resets output version',
    features: ['refusal retries', 'request history cleanup', 'stream versions'],
    modes: ['offline'],
    async run(ctx) {
      const gen = ax('questionText:string -> answerText:string');
      let requestCount = 0;
      const ai = scriptedAI((request, index) => {
        requestCount++;
        if (index === 0) {
          let emitted = false;
          return new ReadableStream<AxChatResponse>({
            pull(controller) {
              if (!emitted) {
                emitted = true;
                controller.enqueue({
                  results: [{ index: 0, content: 'Answer Text: Provisional ' }],
                });
              } else controller.error(new AxAIRefusalError('Owned refusal fixture'));
            },
          });
        }
        assert.equal(request.chatPrompt.at(-1)?.role, 'user');
        assert.equal(
          request.chatPrompt.filter((message) => message.role === 'assistant').length,
          0,
        );
        return chunks([{ index: 0, content: 'Answer Text: Four.', finishReason: 'stop' }]);
      });
      let version = -1;
      let text = '';
      const versions: number[] = [];
      for await (const chunk of gen.streamingForward(
        ai,
        { questionText: 'What is two plus two?' },
        options(ctx),
      )) {
        if (chunk.version !== version) {
          version = chunk.version;
          versions.push(version);
          text = '';
        }
        text += chunk.delta.answerText ?? '';
      }
      assert.equal(requestCount, 2);
      assert.equal(text, 'Four.');
      assert(versions.length >= 2);
      return {
        text,
        requestCount,
        versions,
        proof: 'Reset UI state; removing refused history does not undo already presented text',
      };
    },
  },
  {
    id: '03-tools-streaming/terminal-errors',
    title: 'A valid-looking partial answer is not success after token limit or transport error',
    features: ['terminal streaming errors', 'token limits', 'error wrapping', 'handler failure'],
    modes: ['offline'],
    async run(ctx) {
      for (const finishReason of ['length', 'error'] as const) {
        const gen = ax('questionText:string -> answerText:string');
        await assert.rejects(async () => {
          for await (const _chunk of gen.streamingForward(
            scriptedAI(() =>
              chunks([
                { index: 0, content: 'Answer Text: four' },
                { index: 0, finishReason },
              ]),
            ),
            { questionText: '2+2?' },
            { ...options(ctx), maxRetries: 0 },
          )) {
            // A UI may render this delta provisionally, but must not commit it yet.
          }
        }, /Max tokens|error|failed/i);
      }
      const failing = fn('readInventory')
        .description('Demonstrate a host failure')
        .handler(async () => {
          throw new Error('Owned fixture inventory unavailable');
        })
        .build();
      await assert.rejects(
        () =>
          ax('questionText:string -> answerText:string').forward(
            scriptedAI([
              {
                results: [
                  {
                    index: 0,
                    functionCalls: [call('readInventory', {})],
                    finishReason: 'function_call',
                  },
                ],
              },
            ]),
            { questionText: 'Read inventory' },
            { ...options(ctx), maxRetries: 0, functions: [failing] },
          ),
        /inventory unavailable/,
      );
      const valid = fn('readOwnedPolicy')
        .description('Return an owned policy')
        .handler(async () => ({ days: 30 }))
        .build();
      await assert.rejects(
        () =>
          ax('questionText:string -> answerText:string').forward(
            scriptedAI([
              {
                results: [
                  {
                    index: 0,
                    functionCalls: [call('readOwnedPolicy', {})],
                    finishReason: 'function_call',
                  },
                ],
              },
            ]),
            { questionText: 'Read policy' },
            {
              ...options(ctx),
              maxRetries: 0,
              functions: [valid],
              functionResultFormatter() {
                throw new Error('Owned formatter failed');
              },
            },
          ),
        /Owned formatter failed/,
      );
      return { terminalFailuresRejected: ['length', 'error'], handlerFailurePropagated: true };
    },
  },
];
