// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import { randomUUID } from 'node:crypto';
import { ClientFactory } from '@a2a-js/sdk/client';
import { Role, TaskState } from '@a2a-js/sdk';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { Context } from './contracts.js';
export async function nativeRecord(context: Context, value: string) {
  if (context.protocol === 'http') {
    const response = await fetch(context.backendUrl + '/record', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value }), signal: AbortSignal.timeout(5000) });
    if (!response.ok || (await response.json()).recorded !== value) throw new Error('http_record_failed');
  } else if (context.protocol === 'mcp-http' || context.protocol === 'mcp-stdio') {
    const client = new Client({ name: 'lab-caller', version: '0.1.0' });
    const transport = context.stdio ? new StdioClientTransport({ ...context.stdio, stderr: 'pipe' }) : new StreamableHTTPClientTransport(new URL(context.backendUrl + '/mcp'));
    try { await client.connect(transport); const result = await client.callTool({ name: 'record', arguments: { value } }); if (result.isError) throw new Error('mcp_record_failed'); }
    finally { await client.close(); }
  } else if (context.protocol === 'a2a') {
    const client = await new ClientFactory().createFromUrl(context.backendUrl!);
    const result = await client.sendMessage({ tenant: '', metadata: {}, configuration: undefined, message: {
      role: Role.ROLE_USER, messageId: randomUUID(), contextId: '', taskId: '', extensions: [], metadata: {}, referenceTaskIds: [],
      parts: [{ content: { $case: 'text', value: 'record:' + value }, mediaType: 'text/plain', filename: '', metadata: undefined }],
    } });
    if (!('status' in result) || result.status?.state !== TaskState.TASK_STATE_COMPLETED) throw new Error('a2a_record_failed');
  } else throw new Error('hermes_requires_pinned_external_runtime');
}
