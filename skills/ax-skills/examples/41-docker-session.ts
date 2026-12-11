import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { AxDockerSession } from '@ax-llm/ax';
import type { Example } from './support.ts';

function frame(channel: 1 | 2, payload: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header[0] = channel;
  header.writeUInt32BE(payload.length, 4);
  return Buffer.concat([header, payload]);
}

export const examples: readonly Example[] = [
  {
    id: '41-docker-session/framed-output',
    title: 'Decode Docker command output and logs in frame order',
    features: ['AxDockerSession.executeCommand', 'AxDockerSession.getContainerLogs'],
    modes: ['offline'],
    async run() {
      const accent = Buffer.from('é');
      const framed = Buffer.concat([
        frame(2, Buffer.from('warning\n')),
        frame(1, Buffer.from('caf')),
        frame(1, accent.subarray(0, 1)),
        frame(1, accent.subarray(1)),
        frame(2, Buffer.from('\ndone\n')),
      ]);
      const malformed = Buffer.concat([frame(1, Buffer.from('prefix')), Buffer.from('tail')]);
      const plain = 'terminal café\r\n';
      const server = createServer((request, response) => {
        // Answer scripted requests only; no shell or daemon handles the command.
        request.resume();
        switch (`${request.method} ${request.url}`) {
          case 'GET /containers/framed/json':
          case 'GET /containers/tty/json':
          case 'GET /containers/malformed/json':
            response.setHeader('Content-Type', 'application/json');
            response.end(JSON.stringify({ State: { Status: 'running' } }));
            break;
          case 'POST /containers/framed/exec':
            response.setHeader('Content-Type', 'application/json');
            response.end(JSON.stringify({ Id: 'fixture-exec' }));
            break;
          case 'POST /exec/fixture-exec/start':
          case 'GET /containers/framed/logs?stdout=true&stderr=true':
            response.setHeader('Content-Type', 'application/vnd.docker.raw-stream');
            response.end(framed);
            break;
          case 'GET /containers/tty/logs?stdout=true&stderr=true':
            response.setHeader('Content-Type', 'application/vnd.docker.raw-stream');
            response.end(plain);
            break;
          case 'GET /containers/malformed/logs?stdout=true&stderr=true':
            response.setHeader('Content-Type', 'application/vnd.docker.raw-stream');
            response.end(malformed);
            break;
          default:
            response.writeHead(404).end();
        }
      });
      try {
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        const address = server.address();
        assert(address && typeof address !== 'string');
        const session = new AxDockerSession(`http://127.0.0.1:${address.port}`);
        await session.connectToContainer('framed');
        const expected = 'warning\ncafé\ndone\n';
        assert.equal(await session.executeCommand('fixture-only'), expected);
        assert.equal(await session.getContainerLogs(), expected);

        await session.connectToContainer('tty');
        assert.equal(await session.getContainerLogs(), plain);

        await session.connectToContainer('malformed');
        assert.equal(await session.getContainerLogs(), malformed.toString('utf8'));
      } finally {
        if (server.listening) {
          const closed = Promise.withResolvers<void>();
          server.close((error) => (error ? closed.reject(error) : closed.resolve()));
          server.closeAllConnections();
          await closed.promise;
        }
      }
    },
  },
];
