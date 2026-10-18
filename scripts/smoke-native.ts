// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
// @ts-expect-error Shared deployment configuration is a JavaScript module.
import { baseline, registeredEndpoint } from './instances.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ClientFactory } from '@a2a-js/sdk/client';
import { Role, TaskState } from '@a2a-js/sdk';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

// Explicit isolated lab endpoints only; never sends registration or production requests.
for (const row of baseline.filter((row: {kind: string}) => row.kind === 'a2a')) {
  const name = row.id;
  const client = await new ClientFactory().createFromUrl(registeredEndpoint(row));
  const response = await client.sendMessage({ tenant: '', metadata: {}, configuration: undefined,
    message: { role: Role.ROLE_USER, messageId: randomUUID(), contextId: '', taskId: '', extensions: [], metadata: {}, referenceTaskIds: [],
      parts: [{ content: { $case: 'text', value: 'hello' }, mediaType: 'text/plain', filename: '', metadata: undefined }] } });
  assert.ok('status' in response);
  if ('status' in response) {
    assert.equal(response.status?.state, TaskState.TASK_STATE_COMPLETED);
    assert.ok(response.artifacts.some(a => a.parts.some(p => p.content?.$case === 'text' && p.content.value === `${name}:hello`)));
  }
  console.log(`${name}: official A2A client task and artifact verified`);
}
const client = new Client({ name: 'lab-smoke', version: '0.1.0' });
try {
  await client.connect(new StreamableHTTPClientTransport(new URL(registeredEndpoint(baseline.find((row: {kind: string}) => row.kind === 'mcp')))));
  assert.equal(client.getServerVersion()?.name, 'mcp');
  // The native MCP fixture exposes echo, record and the cancellable slow tool.
  assert.equal((await client.listTools()).tools.length, 3);
  assert.deepEqual((await client.callTool({ name: 'echo', arguments: { text: 'hello' } })).content, [{ type: 'text', text: 'hello' }]);
  console.log('mcp: official MCP client initialize/list/call verified');
} finally { await client.close(); }
