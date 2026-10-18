// Copyright (c) 2026 OpenAgenet contributors
//
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com

import express from 'express';
import { localhostHostValidation } from '@modelcontextprotocol/sdk/server/middleware/hostHeaderValidation.js';
import { pathToFileURL } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { recordExecution } from '../shared/ledger.js';

export function createMcpFixture(options: { instance: string; ledger: string }) {
  const server = new McpServer({ name: options.instance, version: '0.1.0' });
  server.registerTool('echo', { description: 'Deterministic read-only baseline', inputSchema: { text: z.string().max(4096) } }, async ({ text }) => ({ content: [{ type: 'text', text }] }));
  server.registerTool('record', { description: 'Append a value to the isolated test ledger', inputSchema: { value: z.string().max(4096) } }, async ({ value }) => {
    await recordExecution(options.ledger, options.instance, value);
    return { content: [{ type: 'text', text: 'recorded' }] };
  });
  server.registerTool('slow', { description: 'Deterministic cancellable operation', inputSchema: { milliseconds: z.number().int().min(1).max(5000) } }, async ({ milliseconds }, extra) => {
    await new Promise((resolve, reject) => { const timer = setTimeout(resolve, milliseconds); extra.signal.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('mcp_cancelled')); }, { once: true }); });
    return { content: [{ type: 'text', text: 'slow-complete' }] };
  });
  return server;
}
export function createMcpApp(options: { instance: string; ledger: string; backendAuthToken?: string }) {
  const app = express();
  app.use(localhostHostValidation());
  app.use(express.json({ limit: '128kb' }));
  app.get('/healthz', (_req, res) => res.json({ ok: true, instance: options.instance, oan: false }));
  if (options.backendAuthToken) app.use((req, res, next) => req.header('x-oan-sidecar-token') === options.backendAuthToken ? next() : res.status(401).json({ error: 'backend_auth_required' }));
  // Official SDK stateless Streamable HTTP: each POST owns a separate server/transport.
  app.post('/mcp', async (req, res) => {
    const server = createMcpFixture(options);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => { void transport.close(); void server.close(); });
    try { await server.connect(transport); await transport.handleRequest(req, res, req.body); }
    catch { if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal error' } }); }
  });
  for (const method of ['get', 'delete'] as const) app[method]('/mcp', (_req, res) => res.status(405).set('Allow', 'POST').end());
  return app;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 4201);
  const server = createMcpApp({ instance: process.env.INSTANCE_ID ?? 'mcp', ledger: process.env.LEDGER_PATH ?? '.state/mcp/ledger.jsonl', backendAuthToken: process.env.BACKEND_AUTH_TOKEN }).listen(port, process.env.BIND_HOST ?? '127.0.0.1');
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.close());
}
