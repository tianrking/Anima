#!/usr/bin/env node
/**
 * Anima cross-stack E2E verification script:
 * Spawns the Rust `anima` daemon, verifies /health, connects BOTH an SSE client
 * and a native WebSocket client (subprotocol `mcp-v1`), exercises FS/exec/forge_tool,
 * asserts live `notifications/tools/list_changed` push on both transports, invokes the
 * newly forged Python tool, then unforges it and verifies cleanup.
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const animaRoot = path.resolve(scriptDir, '..');
const daemonBin = path.join(animaRoot, 'daemon/target/release/anima');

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
    } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error(`Daemon did not become healthy at ${baseUrl}/health within ${timeoutMs}ms`);
}

async function connectSseClient(sseUrl) {
  const abort = new AbortController();
  const res = await fetch(sseUrl, { signal: abort.signal });
  assert.equal(res.status, 200);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();

  let buffer = '';
  let postEndpoint = null;
  let nextId = 1;
  let listChangedCount = 0;
  const pending = new Map();

  let resolveEndpoint;
  const endpointReady = new Promise(r => (resolveEndpoint = r));

  (async () => {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buffer.indexOf('\n\n')) !== -1) {
          const frame = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          let event = 'message';
          const dataLines = [];
          for (const line of frame.split(/\r?\n/)) {
            if (line.startsWith('event:')) event = line.slice(6).trim();
            else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
          }
          const data = dataLines.join('\n');
          if (!data) continue;
          if (event === 'endpoint') {
            postEndpoint = new URL(data, sseUrl).toString();
            resolveEndpoint(postEndpoint);
          } else if (event === 'message') {
            const msg = JSON.parse(data);
            if (msg.method === 'notifications/tools/list_changed') {
              listChangedCount += 1;
            } else if (msg.id !== undefined && pending.has(msg.id)) {
              const resFn = pending.get(msg.id);
              pending.delete(msg.id);
              resFn(msg);
            }
          }
        }
      }
    } catch {}
  })();

  await endpointReady;

  const rpc = async (method, params = {}) => {
    const id = nextId++;
    const reply = new Promise(resolve => pending.set(id, resolve));
    const postRes = await fetch(postEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    });
    assert.equal(postRes.status, 202);
    return await reply;
  };

  await rpc('initialize', { protocolVersion: '2024-11-05' });
  return {
    rpc,
    getListChangedCount: () => listChangedCount,
    close: () => abort.abort(),
  };
}

async function main() {
  assert.ok(fs.existsSync(daemonBin), `Release binary not found at ${daemonBin}`);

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

  let sse = null;
  let ws = null;

  try {
    const health = await waitForHealth(baseUrl);
    assert.equal(health.status, 'ok');
    assert.equal(health.name, 'anima');
    assert.ok(health.builtin_tools_count >= 10, `Expected >=10 built-in tools, got ${health.builtin_tools_count}`);
    console.log(`[E2E] /health OK: ${health.tools_count} tools (${health.builtin_tools_count} built-in)`);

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

    sse = await connectSseClient(sseUrl);
    const listed = await sse.rpc('tools/list');
    assert.ok(listed.result.tools.some(t => t.name === 'write_file'));
    assert.ok(listed.result.tools.some(t => t.name === 'forge_tool'));
    console.log(`[E2E] SSE connected, listed ${listed.result.tools.length} tools`);

    await sse.rpc('tools/call', {
      name: 'write_file',
      arguments: { path: 'hello.py', content: 'print("hello old")\n' },
    });
    const dryEdit = await sse.rpc('tools/call', {
      name: 'edit_file',
      arguments: { path: 'hello.py', old_text: 'hello old', new_text: 'hello anima', dry_run: true },
    });
    assert.ok(dryEdit.result.content[0].text.includes('+print("hello anima")'));
    await sse.rpc('tools/call', {
      name: 'edit_file',
      arguments: { path: 'hello.py', old_text: 'hello old', new_text: 'hello anima' },
    });
    const runRes = await sse.rpc('tools/call', {
      name: 'exec_command',
      arguments: { command: 'python3 hello.py' },
    });
    assert.ok(runRes.result.content[0].text.includes('hello anima'));
    console.log('[E2E] write_file + edit_file(dry_run/real) + exec_command OK');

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

    const notifDeadline = Date.now() + 4000;
    while (Date.now() < notifDeadline && (wsNotifications.length < 1 || sse.getListChangedCount() < 1)) {
      await new Promise(r => setTimeout(r, 50));
    }
    assert.ok(wsNotifications.length >= 1, 'WS must receive notifications/tools/list_changed after forge_tool');
    assert.ok(sse.getListChangedCount() >= 1, 'SSE must receive notifications/tools/list_changed after forge_tool');
    console.log('[E2E] Live notifications/tools/list_changed received on BOTH WS and SSE');

    const listedAfterForge = await sse.rpc('tools/list');
    assert.ok(listedAfterForge.result.tools.some(t => t.name === 'e2e_word_count'));
    const forgedCall = await sse.rpc('tools/call', {
      name: 'e2e_word_count',
      arguments: { text: 'anima local rust forge works' },
    });
    assert.equal(JSON.parse(forgedCall.result.content[0].text.trim()).count, 5);
    console.log('[E2E] Forged tool execution OK (count=5)');

    const prevSseNotifs = sse.getListChangedCount();
    const unforgeReply = await wsRpc(3, 'tools/call', {
      name: 'unforge_tool',
      arguments: { name: 'e2e_word_count' },
    });
    assert.equal(unforgeReply.result.isError, false);
    const unforgeDeadline = Date.now() + 4000;
    while (Date.now() < unforgeDeadline && sse.getListChangedCount() <= prevSseNotifs) {
      await new Promise(r => setTimeout(r, 50));
    }
    assert.ok(sse.getListChangedCount() > prevSseNotifs, 'SSE must receive notifications/tools/list_changed after unforge_tool');
    console.log('[E2E] unforge_tool + cleanup notification OK');

    console.log('\n[E2E] ALL CHECKS PASSED');
  } catch (err) {
    console.error('[E2E] FAILED:', err);
    console.error('--- Daemon Logs ---\n' + daemonLogs);
    process.exitCode = 1;
  } finally {
    try {
      sse?.close();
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
