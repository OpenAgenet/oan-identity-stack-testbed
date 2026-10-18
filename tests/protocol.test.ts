// Copyright (c) 2026 OpenAgenet contributors
//
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, request as httpRequest } from 'node:http';
import { randomUUID } from 'node:crypto';
import { ClientFactory } from '@a2a-js/sdk/client';
import { Role, TaskState, type SendMessageRequest } from '@a2a-js/sdk';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createA2aApp } from '../src/agents/a2a.js';
import { createMcpApp } from '../src/agents/mcp.js';
async function listen(factory: (url: string) => ReturnType<typeof createMcpApp>) {
  const server = createServer();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address(); assert.ok(addr && typeof addr !== 'string');
  const url = `http://127.0.0.1:${addr.port}`;
  server.on('request', factory(url));
  return { url, close: () => new Promise<void>((resolve, reject) => { server.close(err => err ? reject(err) : resolve()); server.closeAllConnections(); }) };
}
function request(text: string): SendMessageRequest {
  return { tenant: '', configuration: undefined, metadata: {}, message: { role: Role.ROLE_USER, messageId: randomUUID(), parts: [{ content: { $case: 'text', value: text }, mediaType: 'text/plain', filename: '', metadata: undefined }], contextId: '', taskId: '', extensions: [], metadata: {}, referenceTaskIds: [] } };
}
test('official MCP client negotiates initialize, lists tools, calls tools and handles errors', { timeout: 15000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oan-mcp-')); const ledger = join(dir, 'ledger.jsonl');
  const http = await listen(() => createMcpApp({ instance: 'mcp-test', ledger }));
  const client = new Client({ name: 'lab-test', version: '0.1.0' });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(http.url + '/mcp')));
    assert.equal(client.getServerVersion()?.name, 'mcp-test');
    assert.deepEqual((await client.listTools()).tools.map(t => t.name).sort(), ['echo', 'record', 'slow']);
    assert.deepEqual((await client.callTool({ name: 'echo', arguments: { text: 'hello' } })).content, [{ type: 'text', text: 'hello' }]);
    await client.callTool({ name: 'record', arguments: { value: 'one' } });
    assert.equal(JSON.parse((await readFile(ledger, 'utf8')).trim()).value, 'one');
    const invalid = await client.callTool({ name: 'record', arguments: { value: 123 } });
    assert.equal(invalid.isError, true);
    assert.equal((await readFile(ledger, 'utf8')).trim().split('\n').length, 1);
    const abort = new AbortController(); const slow = client.callTool({ name: 'slow', arguments: { milliseconds: 1000 } }, undefined, { signal: abort.signal }); abort.abort(); await assert.rejects(slow);
    assert.equal((await fetch(http.url + '/mcp')).status, 405);
    const rejectedHost = await new Promise<number | undefined>((resolve, reject) => {
      const req = httpRequest(http.url + '/mcp', { headers: { Host: 'untrusted.example' } }, res => { res.resume(); resolve(res.statusCode); });
      req.on('error', reject); req.end();
    });
    assert.equal(rejectedHost, 403);
  } finally { await client.close(); await http.close(); await rm(dir, { recursive: true, force: true }); }
});
test('official A2A client discovers Card and verifies task/artifact stream, query and cancellation', { timeout: 15000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oan-a2a-')); const ledger = join(dir, 'ledger.jsonl');
  const http = await listen(url => createA2aApp({ instance: 'a2a-test', publicUrl: url + '/', ledger }));
  try {
    const card = await (await fetch(http.url + '/.well-known/agent-card.json')).json();
    assert.equal(card.capabilities.pushNotifications, false);
    assert.equal(card.supportedInterfaces[0].protocolVersion, '1.0');
    assert.equal(card.supportedInterfaces[0].url, http.url + '/');
    const client = await new ClientFactory().createFromUrl(http.url);
    const events = [];
    for await (const event of client.sendMessageStream(request('record:one'))) events.push(event.payload);
    assert.ok(events.some(e => e?.$case === 'artifactUpdate'));
    const last = events.at(-1); assert.equal(last?.$case, 'statusUpdate');
    assert.equal(last?.$case === 'statusUpdate' && last.value.status?.state, TaskState.TASK_STATE_COMPLETED);
    const taskEvent = events.find(e => e?.$case === 'task');
    const taskId = taskEvent?.$case === 'task' ? taskEvent.value.id : undefined; assert.ok(taskId);
    const task = await client.getTask({ tenant: '', id: taskId, historyLength: 0 });
    assert.equal(task.status?.state, TaskState.TASK_STATE_COMPLETED);
    assert.equal(JSON.parse((await readFile(ledger, 'utf8')).trim()).value, 'one');
    const stream = client.sendMessageStream(request('slow')); let canceled = false; let terminal = false; let cancelResult: Promise<unknown> | undefined;
    for await (const event of stream) {
      const p = event.payload;
      if (p?.$case === 'task' && !canceled) { canceled = true; cancelResult = client.cancelTask({ tenant: '', id: p.value.id, metadata: undefined }); }
      if (p?.$case === 'statusUpdate' && p.value.status?.state === TaskState.TASK_STATE_CANCELED) { terminal = true; break; }
    }
    await cancelResult; assert.ok(canceled && terminal);
  } finally { await http.close(); await rm(dir, { recursive: true, force: true }); }
});
