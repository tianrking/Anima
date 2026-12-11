#!/usr/bin/env node
/**
 * Anima cross-stack E2E verification script:
 * Spawns the Rust `anima` daemon, verifies /health, connects BOTH an SSE MCP SDK client
 * and a native WebSocket client (subprotocol `mcp-v1`), exercises FS/exec/forge_tool,
 * asserts live `notifications/tools/list_changed` push on both transports, invokes the
 * newly forged Python tool, then unforges it and verifies cleanup.
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const animaRoot = path.resolve(scriptDir, '..');
const daemonBin = path.join(animaRoot, 'daemon/target/release/anima');
const extRequire = createRequire(path.join(animaRoot, 'extension/chrome-extension/package.json'));

const { Client } = extRequire('@modelcontextprotocol/sdk/client/index.js');
const { SSEClientTransport } = extRequire('@modelcontextprotocol/sdk/client/sse.js');
const { ToolListChangedNotificationSchema } = extRequire('@modelcontextprotocol/sdk/types.js');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
  });
}

async function waitForHealth(baseUrl, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/health`);
      if (res.ok) return await res.json();
    } catch {
      // retry
    }
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error(`Daemon did not become healthy at ${baseUrl}/health within ${timeoutMs}ms`);
}

async function main() {
  assert.ok(fs.existsSync(daemonBin), `Release binary not found: ${daemonBin}`);

  const tempBase = fs.mkdtempSync(path.join(os.tmpdir(), 'anima-e2e-'));
  const tempHome = path.join(tempBase, 'home');
  const tempRoot = path.join(tempBase, 'workspace');
  fs.mkdirSync(tempHome, { recursive: true });
  fs.mkdirSync(tempRoot, { recursive: true });

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}/ws`;
  const sseUrl = `${baseUrl}/sse`;

  const daemon = spawn(daemonBin, ['start', '--home', tempHome, '--port', String(port), '--root', tempRoot], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let daemonLogs = '';
  daemon.stdout.on('data', d => (daemonLogs += d.toString()));
  daemon.stderr.on('data', d => (daemonLogs += d.toString()));

  let sseClient = null;
  let ws = null;

  try {
    const health = await waitForHealth(baseUrl);
    assert.equal(health.status, 'ok');
    assert.equal(health.name, 'anima');
    assert.ok(health.builtin_tools_count >= 10, `Expected >=10 built-in tools, got ${health.builtin_tools_count}`);
    console.log(`[E2E] /health OK: ${health.tools_count} tools (${health.builtin_tools_count} built-in)`);

    // 1. Connect WebSocket with `mcp-v1` subprotocol (matching Chrome extension WebSocketTransport)
    const wsNotifications = [];
    const wsPending = new Map();
    ws = new WebSocket(wsUrl, ['mcp-v1']);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('WS connect timeout')), 4000);
      ws.onopen = () => {
        clearTimeout(timer);
        resolve();
      };
      ws.onerror = err => {
        clearTimeout(timer);
        reject(new Error(`WS error: ${err?.message ?? 'unknown'}`));
      };
    });
    assert.equal(ws.protocol, 'mcp-v1', 'Daemon must negotiate mcp-v1 subprotocol');

    ws.onmessage = evt => {
      const msg = JSON.parse(String(evt.data));
      if (msg.method === 'notifications/tools/list_changed') {
        wsNotifications.push(msg);
        return;
      }
      if (msg.id !== undefined && wsPending.has(msg.id)) {
        const { resolve } = wsPending.get(msg.id);
        wsPending.delete(msg.id);
        resolve(msg);
      }
    };

    const wsRpc = (id, method, params) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`WS RPC timeout for ${method}`)), 5000);
        wsPending.set(id, {
          resolve: msg => {
            clearTimeout(timer);
            resolve(msg);
          },
        });
        ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
      });

    const wsInit = await wsRpc(1, 'initialize', { protocolVersion: '2024-11-05' });
    assert.equal(wsInit.result.capabilities.tools.listChanged, true);
    console.log('[E2E] WebSocket initialize OK (mcp-v1)');

    // 2. Connect SSE Client via @modelcontextprotocol/sdk
    sseClient = new Client({ name: 'anima-e2e-sse', version: '0.1.0' }, { capabilities: {} });
    let sseListChangedCount = 0;
    sseClient.setNotificationHandler(ToolListChangedNotificationSchema, () => {
      sseListChangedCount += 1;
    });
    const sseTransport = new SSEClientTransport(new URL(sseUrl));
    await sseClient.connect(sseTransport);

    const listed = await sseClient.listTools();
    assert.ok(listed.tools.some(t => t.name === 'write_file'));
    assert.ok(listed.tools.some(t => t.name === 'forge_tool'));
    console.log(`[E2E] SSE MCP SDK connected, listed ${listed.tools.length} tools`);

    // 3. Exercise atomic FS + dry_run edit + exec_command via SSE SDK
    await sseClient.callTool({
      name: 'write_file',
      arguments: { path: 'hello.py', content: 'print("hello old")\n' },
    });
    const dryEdit = await sseClient.callTool({
      name: 'edit_file',
      arguments: { path: 'hello.py', old_text: 'hello old', new_text: 'hello anima', dry_run: true },
    });
    assert.ok(dryEdit.content[0].text.includes('+print("hello anima")'));
    await sseClient.callTool({
      name: 'edit_file',
      arguments: { path: 'hello.py', old_text: 'hello old', new_text: 'hello anima' },
    });
    const runRes = await sseClient.callTool({
      name: 'exec_command',
      arguments: { command: 'python3 hello.py' },
    });
    assert.ok(runRes.content[0].text.includes('hello anima'));
    console.log('[E2E] write_file + edit_file(dry_run/real) + exec_command OK');

    // 4. Forge a Python tool over WebSocket and assert BOTH WS and SSE receive notifications/tools/list_changed
    const forgeReply = await wsRpc(2, 'tools/call', {
      name: 'forge_tool',
      arguments: {
        name: 'e2e_word_count',
        description: 'Count words in input text',
        runtime: 'python3',
        input_schema: {
          type: 'object',
          properties: { text: { type: 'string' } },
          required: ['text'],
        },
        code: 'import json, sys\nargs = json.load(sys.stdin)\nwords = args["text"].split()\nprint(json.dumps({"count": len(words)}))',
      },
    });
    assert.equal(forgeReply.result.isError, false);

    // Wait briefly for notifications to land on both transports
    const notifDeadline = Date.now() + 4000;
    while (Date.now() < notifDeadline && (wsNotifications.length < 1 || sseListChangedCount < 1)) {
      await new Promise(r => setTimeout(r, 50));
    }
    assert.ok(wsNotifications.length >= 1, 'WS must receive notifications/tools/list_changed after forge_tool');
    assert.ok(sseListChangedCount >= 1, 'SSE must receive notifications/tools/list_changed after forge_tool');
    console.log('[E2E] Live notifications/tools/list_changed received on BOTH WS and SSE');

    // 5. Refresh tools via SSE and call the forged tool
    const listedAfterForge = await sseClient.listTools();
    assert.ok(listedAfterForge.tools.some(t => t.name === 'e2e_word_count'));
    const forgedCall = await sseClient.callTool({
      name: 'e2e_word_count',
      arguments: { text: 'anima local rust forge works' },
    });
    assert.equal(JSON.parse(forgedCall.content[0].text.trim()).count, 5);
    console.log('[E2E] Forged tool execution OK (count=5)');

    // 6. Unforge and verify second list_changed notification
    const prevSseNotifs = sseListChangedCount;
    const unforgeReply = await wsRpc(3, 'tools/call', {
      name: 'unforge_tool',
      arguments: { name: 'e2e_word_count' },
    });
    assert.equal(unforgeReply.result.isError, false);
    const unforgeDeadline = Date.now() + 4000;
    while (Date.now() < unforgeDeadline && sseListChangedCount <= prevSseNotifs) {
      await new Promise(r => setTimeout(r, 50));
    }
    assert.ok(sseListChangedCount > prevSseNotifs, 'SSE must receive notifications/tools/list_changed after unforge_tool');
    console.log('[E2E] unforge_tool + cleanup notification OK');

    console.log('\n[E2E] ALL CHECKS PASSED');
  } catch (err) {
    console.error('[E2E] FAILED:', err);
    console.error('--- Daemon Logs ---\n' + daemonLogs);
    process.exitCode = 1;
  } finally {
    try {
      await sseClient?.close();
    } catch {}
    try {
      ws?.close();
    } catch {}
    daemon.kill('SIGTERM');
    await new Promise(resolve => daemon.once('exit', resolve));
    fs.rmSync(tempBase, { recursive: true, force: true });
  }
}

main();
