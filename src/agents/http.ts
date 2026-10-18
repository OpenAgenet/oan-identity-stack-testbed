// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import express from 'express';
import { pathToFileURL } from 'node:url';
import { recordExecution } from '../shared/ledger.js';
export function createHttpApp(options: { instance: string; ledger: string; backendAuthToken?: string }) {
  const app = express();
  app.get('/healthz', (_req, res) => res.json({ instance: options.instance, oan: false }));
  if (options.backendAuthToken) app.use((req, res, next) => req.header('x-oan-sidecar-token') === options.backendAuthToken ? next() : res.status(401).json({ error: 'backend_auth_required' }));
  app.use(express.raw({ type: () => true, limit: '128kb' }));
  app.post('/record', async (req, res) => {
    let body;
    try { body = JSON.parse(req.body.toString('utf8')); } catch { res.status(400).json({ error: 'invalid_json' }); return; }
    if (typeof body.value !== 'string' || body.value.length > 4096) { res.status(400).json({ error: 'invalid_value' }); return; }
    await recordExecution(options.ledger, options.instance, body.value);
    res.json({ instance: options.instance, recorded: body.value });
  });
  // Preserve raw target, byte body and duplicate header order for HTTP profile tests.
  app.use('/inspect', (req, res) => res.status(201).json({ method: req.method, target: req.originalUrl, rawHeaders: req.rawHeaders, bodyBase64: Buffer.from(req.body ?? '').toString('base64') }));
  return app;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 4211);
  const server = createHttpApp({ instance: process.env.INSTANCE_ID ?? 'http', ledger: process.env.LEDGER_PATH ?? '.state/http/ledger.jsonl', backendAuthToken: process.env.BACKEND_AUTH_TOKEN }).listen(port, process.env.BIND_HOST ?? '127.0.0.1');
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.close());
}
