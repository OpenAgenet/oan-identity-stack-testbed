// Copyright (c) 2026 OpenAgenet contributors
//
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com

import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
// Runtime fixtures are JS modules emitted by the lab build; the test invokes their public factory contract.
// @ts-expect-error emitted fixture module has no standalone declaration file
import { createHttpApp } from '../dist/src/agents/http.js';
// @ts-expect-error emitted fixture module has no standalone declaration file
import { createA2aApp } from '../dist/src/agents/a2a.js';
// @ts-expect-error emitted fixture module has no standalone declaration file
import { createMcpApp } from '../dist/src/agents/mcp.js';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

async function listen(app: any) {
  const server = createServer(app); server.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', () => resolve()));
  return { server, url: `http://127.0.0.1:${(server.address() as any).port}` };
}

test('G5 backend fixtures reject direct access and accept only Sidecar credential', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'oan-g5-backend-')), token = 't'.repeat(48);
  try {
    const http = await listen(createHttpApp({ instance: 'http', ledger: join(directory, 'http.jsonl'), backendAuthToken: token }));
    const direct = await fetch(http.url + '/record', { method: 'POST', body: JSON.stringify({ value: 'direct' }), headers: { 'content-type': 'application/json' } });
    assert.equal(direct.status, 401);
    const protectedResponse = await fetch(http.url + '/record', { method: 'POST', body: JSON.stringify({ value: 'sidecar' }), headers: { 'content-type': 'application/json', 'x-oan-sidecar-token': token } });
    assert.equal(protectedResponse.status, 200);
    assert.equal((await readFile(join(directory, 'http.jsonl'), 'utf8')).includes('sidecar'), true);
    http.server.close();

    const a2a = await listen(createA2aApp({ instance: 'a2a', publicUrl: 'http://127.0.0.1/', ledger: join(directory, 'a2a.jsonl'), backendAuthToken: token }));
    assert.equal((await fetch(a2a.url + '/.well-known/agent-card.json')).status, 200);
    const a2aBusiness = await fetch(a2a.url + '/', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });
    assert.equal(a2aBusiness.status, 401);
    a2a.server.close();

    const mcp = await listen(createMcpApp({ instance: 'mcp', ledger: join(directory, 'mcp.jsonl'), backendAuthToken: token }));
    const mcpDirect = await fetch(mcp.url + '/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } } }), headers: { 'content-type': 'application/json' } });
    assert.equal(mcpDirect.status, 401);
    mcp.server.close();
  } finally { await rm(directory, { recursive: true, force: true }); }
});
