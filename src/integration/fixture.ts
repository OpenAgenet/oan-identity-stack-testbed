// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { createA2aApp } from '../agents/a2a.js';
import { createMcpApp } from '../agents/mcp.js';
import { createHttpApp } from '../agents/http.js';
import type { Context } from './contracts.js';
export async function openFixture(context: Context) {
  if (context.protocol === 'hermes-a2a') throw new Error('hermes_fixture_not_connected');
  if (context.protocol === 'mcp-stdio') {
    context.stdio = { command: process.execPath, args: [fileURLToPath(new URL(import.meta.url.includes('/dist/') ? '../agents/mcp-stdio.js' : '../../dist/src/agents/mcp-stdio.js', import.meta.url))], env: { INSTANCE_ID: 'mcp-stdio', LEDGER_PATH: context.ledger, PATH: process.env.PATH ?? '' } };
    return async () => {};
  }
  const server = createServer();
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('fixture_bind_failed');
  context.backendUrl = `http://127.0.0.1:${address.port}`;
  const options = { instance: 'integration-resource', ledger: context.ledger, publicUrl: context.backendUrl + '/' };
  server.on('request', context.protocol === 'a2a' ? createA2aApp(options) : context.protocol === 'mcp-http' ? createMcpApp(options) : createHttpApp(options));
  return () => new Promise<void>((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeAllConnections(); });
}
