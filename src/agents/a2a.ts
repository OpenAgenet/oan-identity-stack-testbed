// Copyright (c) 2026 OpenAgenet contributors
//
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com

import express from 'express';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { A2A_PROTOCOL_VERSION, AGENT_CARD_PATH, TaskState, type AgentCard } from '@a2a-js/sdk';
import { AgentEvent, DefaultRequestHandler, InMemoryTaskStore, type AgentExecutor, type RequestContext, type ExecutionEventBus, type A2ARequestHandler } from '@a2a-js/sdk/server';
import { agentCardHandler, jsonRpcHandler, UserBuilder } from '@a2a-js/sdk/server/express';
import { recordExecution } from '../shared/ledger.js';

class Executor implements AgentExecutor {
  private cancelled = new Set<string>();
  constructor(private instance: string, private ledger: string, private onRecord?: (value: string) => Promise<string | void>) {}
  async cancelTask(id: string) { this.cancelled.add(id); }
  async execute(context: RequestContext, bus: ExecutionEventBus) {
    const { taskId, contextId } = context;
    const text = context.userMessage.parts.map(p => p.content?.$case === 'text' ? p.content.value : '').join('');
    try {
      bus.publish(AgentEvent.task(context.task ?? { id: taskId, contextId, status: { state: TaskState.TASK_STATE_SUBMITTED, timestamp: new Date().toISOString(), message: undefined }, artifacts: [], history: [context.userMessage], metadata: {} }));
      bus.publish(AgentEvent.statusUpdate({ taskId, contextId, metadata: undefined, status: { state: TaskState.TASK_STATE_WORKING, timestamp: new Date().toISOString(), message: undefined } }));
      for (let i = 0; i < (text === 'slow' ? 30 : 1); i++) {
        await new Promise(resolve => setTimeout(resolve, 25));
        if (this.cancelled.has(taskId)) {
          bus.publish(AgentEvent.statusUpdate({ taskId, contextId, metadata: undefined, status: { state: TaskState.TASK_STATE_CANCELED, timestamp: new Date().toISOString(), message: undefined } }));
          return;
        }
      }
      let downstream = '';
      if (text.startsWith('record:')) {
        const value = text.slice(7);
        if (this.onRecord) downstream = (await this.onRecord(value)) ?? '';
        else await recordExecution(this.ledger, this.instance, value);
      }
      bus.publish(AgentEvent.artifactUpdate({ taskId, contextId, artifact: { artifactId: randomUUID(), name: 'result', description: 'Deterministic protocol baseline', parts: [{ content: { $case: 'text', value: this.instance + ':' + text + downstream }, mediaType: 'text/plain', filename: '', metadata: undefined }], extensions: [], metadata: undefined }, metadata: undefined, append: false, lastChunk: true }));
      bus.publish(AgentEvent.statusUpdate({ taskId, contextId, metadata: undefined, status: { state: TaskState.TASK_STATE_COMPLETED, timestamp: new Date().toISOString(), message: undefined } }));
    } finally { this.cancelled.delete(taskId); }
  }
}
export function createA2aApp(options: { instance: string; publicUrl: string; ledger: string;
  backendAuthToken?: string;
  onRecord?: (value: string) => Promise<string | void>;
  /** Trusted lab injection only; the production security logic lives in Runtime. */
  protectHandler?: (handler:A2ARequestHandler)=>A2ARequestHandler;
}) {
  const card: AgentCard = {
    name: options.instance, description: 'OAN lab native A2A baseline; no OAN authentication yet', version: '0.1.0', provider: undefined,
    supportedInterfaces: [{ url: options.publicUrl, protocolBinding: 'JSONRPC', protocolVersion: A2A_PROTOCOL_VERSION, tenant: '' }],
    capabilities: { streaming: true, pushNotifications: false, extendedAgentCard: false, extensions: [] },
    defaultInputModes: ['text/plain'], defaultOutputModes: ['text/plain'], securitySchemes: {}, securityRequirements: [],
    skills: [{ id: 'baseline', name: 'Echo and ledger', description: 'Echo text; record:<value> appends to the isolated lab ledger; slow permits cancellation.', tags: ['lab'], examples: ['hello', 'record:test', 'slow'], inputModes: ['text/plain'], outputModes: ['text/plain'], securityRequirements: [] }],
    signatures: [], documentationUrl: '',
  };
  const native = new DefaultRequestHandler(card, new InMemoryTaskStore(), new Executor(options.instance, options.ledger, options.onRecord));
  const handler=options.protectHandler?options.protectHandler(native):native;
  const app = express();
  app.get('/healthz', (_req, res) => res.json({ ok: true, instance: options.instance, protocol: A2A_PROTOCOL_VERSION, oan: false }));
  app.use('/' + AGENT_CARD_PATH, agentCardHandler({ agentCardProvider: handler }));
  if (options.backendAuthToken) app.use((req, res, next) => req.header('x-oan-sidecar-token') === options.backendAuthToken ? next() : res.status(401).json({ error: 'backend_auth_required' }));
  app.use(jsonRpcHandler({ requestHandler: handler, userBuilder: UserBuilder.noAuthentication }));
  return app;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 4101);
  const app = createA2aApp({ instance: process.env.INSTANCE_ID ?? 'a2a-a', publicUrl: process.env.PUBLIC_URL ?? `http://127.0.0.1:${port}/`, ledger: process.env.LEDGER_PATH ?? '.state/a2a-a/ledger.jsonl', backendAuthToken: process.env.BACKEND_AUTH_TOKEN });
  const server = app.listen(port, process.env.BIND_HOST ?? '127.0.0.1');
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.close());
}
