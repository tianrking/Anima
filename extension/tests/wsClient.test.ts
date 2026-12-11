import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { test } from 'node:test';
import { AnimaWsClient } from '../src/mcp/wsClient.ts';

function encodeWsTextFrame(text: string): Buffer {
  const payload = Buffer.from(text, 'utf8');
  if (payload.length < 126) {
    return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
  }
  const header = Buffer.alloc(4);
  header[0] = 0x81;
  header[1] = 126;
  header.writeUInt16BE(payload.length, 2);
  return Buffer.concat([header, payload]);
}

function decodeWsFrames(buf: Buffer): Array<{ opcode: number; text: string }> {
  const frames: Array<{ opcode: number; text: string }> = [];
  let offset = 0;
  while (offset + 2 <= buf.length) {
    const opcode = buf[offset] & 0x0f;
    const masked = (buf[offset + 1] & 0x80) !== 0;
    let len = buf[offset + 1] & 0x7f;
    offset += 2;
    if (len === 126) {
      len = buf.readUInt16BE(offset);
      offset += 2;
    }
    const mask = masked ? buf.subarray(offset, offset + 4) : null;
    if (masked) offset += 4;
    const data = Buffer.from(buf.subarray(offset, offset + len));
    offset += len;
    if (mask) {
      for (let i = 0; i < data.length; i++) {
        data[i] ^= mask[i % 4];
      }
    }
    frames.push({ opcode, text: data.toString('utf8') });
  }
  return frames;
}

test('AnimaWsClient negotiates mcp-v1, executes RPC, and fires onToolsChanged', async () => {
  let socketRef: import('node:stream').Duplex | null = null;
  let tools = [{ name: 'read_file', description: 'Read file', inputSchema: { type: 'object' } }];

  const server = http.createServer();
  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    const accept = crypto
      .createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');

    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        'Sec-WebSocket-Protocol: mcp-v1',
        '',
        '',
      ].join('\r\n'),
    );
    socketRef = socket;

    socket.on('data', chunk => {
      for (const frame of decodeWsFrames(chunk)) {
        if (frame.opcode === 0x8) {
          socket.end();
          return;
        }
        if (frame.opcode !== 0x1) continue;
        const msg = JSON.parse(frame.text);
        if (msg.method === 'initialize') {
          socket.write(
            encodeWsTextFrame(
              JSON.stringify({
                jsonrpc: '2.0',
                id: msg.id,
                result: { protocolVersion: '2024-11-05', capabilities: { tools: { listChanged: true } } },
              }),
            ),
          );
        } else if (msg.method === 'tools/list') {
          socket.write(
            encodeWsTextFrame(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools } })),
          );
        }
      }
    });
  });

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');

  let listChangedFired = false;
  const grantEvents: Array<{ method: string; id: string }> = [];
  const client = new AnimaWsClient(`ws://127.0.0.1:${addr.port}/ws`, {
    onToolsChanged: () => {
      listChangedFired = true;
    },
    onGrantEvent: (method, grant) => {
      grantEvents.push({ method, id: grant.id });
    },
  });

  try {
    await client.connect();
    const initial = await client.listTools();
    assert.deepEqual(initial.map(t => t.name), ['read_file']);

    tools = [...tools, { name: 'forged_tool', description: 'Forged', inputSchema: { type: 'object' } }];
    socketRef!.write(
      encodeWsTextFrame(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })),
    );
    socketRef!.write(
      encodeWsTextFrame(
        JSON.stringify({
          jsonrpc: '2.0',
          method: 'notifications/anima/grant_requested',
          params: {
            id: 'grant-99',
            action: { kind: 'add_root', path: '/tmp/extra' },
            reason: 'Need extra directory',
            status: 'pending',
            created_at_epoch_ms: 1,
            expires_at_epoch_ms: 2,
          },
        }),
      ),
    );

    await new Promise(r => setTimeout(r, 80));
    assert.equal(listChangedFired, true);
    assert.deepEqual(grantEvents, [{ method: 'notifications/anima/grant_requested', id: 'grant-99' }]);
    const refreshed = await client.listTools();
    assert.deepEqual(refreshed.map(t => t.name), ['read_file', 'forged_tool']);
  } finally {
    client.close();
    (socketRef as import('node:stream').Duplex | null)?.destroy();
    server.close();
  }
});
