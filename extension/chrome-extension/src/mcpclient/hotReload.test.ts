// Run: pnpm dlx tsx --test chrome-extension/src/mcpclient/hotReload.test.ts
import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { McpClient } from './core/McpClient.js';

interface HotReloadServer {
  sseUrl: string;
  pushListChanged: () => void;
  setTools: (tools: Array<{ name: string; description: string; inputSchema: Record<string, unknown> }>) => void;
  close: () => Promise<void>;
}

const startHotReloadSseServer = async (): Promise<HotReloadServer> => {
  let tools: Array<{ name: string; description: string; inputSchema: Record<string, unknown> }> = [
    {
      name: 'read_file',
      description: 'Read a file',
      inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    },
  ];
  let sseRes: http.ServerResponse | null = null;

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/sse') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write('event: endpoint\ndata: /message?sessionId=test-1\n\n');
      sseRes = res;
      req.on('close', () => {
        if (sseRes === res) sseRes = null;
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/message') {
      let body = '';
      req.on('data', chunk => (body += chunk));
      req.on('end', () => {
        const msg = JSON.parse(body);
        res.writeHead(202).end('Accepted');
        if (!sseRes || msg.id === undefined) return;

        let reply: unknown = null;
        if (msg.method === 'initialize') {
          reply = {
            jsonrpc: '2.0',
            id: msg.id,
            result: {
              protocolVersion: msg.params?.protocolVersion ?? '2024-11-05',
              capabilities: { tools: { listChanged: true } },
              serverInfo: { name: 'anima-test', version: '0.1.0' },
            },
          };
        } else if (msg.method === 'tools/list') {
          reply = {
            jsonrpc: '2.0',
            id: msg.id,
            result: { tools },
          };
        } else if (msg.method === 'ping') {
          reply = { jsonrpc: '2.0', id: msg.id, result: {} };
        }
        if (reply) {
          sseRes.write(`event: message\ndata: ${JSON.stringify(reply)}\n\n`);
        }
      });
      return;
    }

    res.writeHead(404).end();
  });

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind test SSE server');
  }

  return {
    sseUrl: `http://127.0.0.1:${address.port}/sse`,
    setTools: nextTools => {
      tools = nextTools;
    },
    pushListChanged: () => {
      if (sseRes) {
        sseRes.write(
          `event: message\ndata: ${JSON.stringify({
            jsonrpc: '2.0',
            method: 'notifications/tools/list_changed',
          })}\n\n`,
        );
      }
    },
    close: async () => {
      sseRes?.end();
      await new Promise<void>(resolve => server.close(() => resolve()));
    },
  };
};

test('McpClient refreshes tools automatically upon notifications/tools/list_changed', async () => {
  const server = await startHotReloadSseServer();
  const client = new McpClient();
  await client.initialize();

  try {
    await client.connect({ uri: server.sseUrl, type: 'sse' });
    const initial = await client.getPrimitives(true);
    assert.deepEqual(
      initial.tools.map(t => t.name),
      ['read_file'],
    );

    const updatedPromise = new Promise<string[]>(resolve => {
      const handler = (evt: { tools: Array<{ name: string }> }) => {
        const names = evt.tools.map(t => t.name);
        if (names.includes('forged_sum')) {
          client.off('tools:list-updated', handler);
          resolve(names);
        }
      };
      client.on('tools:list-updated', handler);
    });

    server.setTools([
      {
        name: 'read_file',
        description: 'Read a file',
        inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
      },
      {
        name: 'forged_sum',
        description: 'Forged tool added dynamically',
        inputSchema: { type: 'object', properties: { a: { type: 'number' } } },
      },
    ]);
    server.pushListChanged();

    const refreshedNames = await Promise.race([
      updatedPromise,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Timed out waiting for tools:list-updated')), 4000)),
    ]);

    assert.deepEqual(refreshedNames, ['read_file', 'forged_sum']);
  } finally {
    await client.disconnect();
    await server.close();
  }
});
