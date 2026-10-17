// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
// @ts-expect-error Shared deployment configuration is a JavaScript module.
import { hermes, registeredEndpoint } from './instances.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ClientFactory } from '@a2a-js/sdk/client';
import { Role, TaskState } from '@a2a-js/sdk';
for (const row of hermes) {
  const name = row.id;
  const client = await new ClientFactory().createFromUrl(registeredEndpoint(row));
  const request = () => ({ tenant: '', metadata: {}, configuration: undefined,
    message: { role: Role.ROLE_USER, messageId: randomUUID(), contextId: '', taskId: '', extensions: [], metadata: {}, referenceTaskIds: [],
      parts: [{ content: { $case: 'text' as const, value: 'hello' }, mediaType: 'text/plain', filename: '', metadata: undefined }] } });
  const response = await client.sendMessage(request());
  assert.ok('status' in response);
  if ('status' in response) {
    assert.equal(response.status?.state, TaskState.TASK_STATE_COMPLETED);
    const task = await client.getTask({ tenant: '', id: response.id, historyLength: 0 });
    assert.equal(task.status?.state, TaskState.TASK_STATE_COMPLETED);
    assert.ok(JSON.stringify(task).includes(`${name}:transport-fixture`));
  }
  const events = [];
  for await (const event of client.sendMessageStream(request())) events.push(event.payload);
  assert.ok(events.some(e => e?.$case === 'task'));
  assert.ok(events.some(e => e?.$case === 'statusUpdate' && e.value.status?.state === TaskState.TASK_STATE_COMPLETED));
  console.log(`${name}: official A2A client send/query/stream verified against upstream adapter; model mocked`);
}
