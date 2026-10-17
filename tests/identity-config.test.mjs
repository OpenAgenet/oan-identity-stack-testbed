// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { identityEnvironment } from '../scripts/identity-config.mjs';
import { instances } from '../scripts/instances.mjs';

test('all seven checked-in identities retain valid keys and each launcher resolves stable resource references', () => {
  execFileSync(process.execPath, ['scripts/check-identities.mjs'], { cwd: new URL('../', import.meta.url), stdio: 'pipe' });
  const dids = new Set(), paths = new Set();
  for (const row of instances) {
    const env = identityEnvironment(row.id);
    assert.deepEqual(identityEnvironment(row.id), env);
    const identity = JSON.parse(readFileSync(env.OAN_IDENTITY_FILE, 'utf8'));
    assert.equal(identity.did, env.OAN_RESOURCE_DID);
    assert.notEqual(env.OAN_RESOURCE_DID, env.OAN_CONTROLLER_DID);
    assert.equal(env.OAN_SERVICE_ENDPOINT, `http://127.0.0.1:${row.port}${row.kind === 'mcp' ? '/mcp' : '/'}`);
    assert.ok(!JSON.stringify(env).includes(identity.privateKeyJwk.d));
    dids.add(env.OAN_RESOURCE_DID); paths.add(env.OAN_IDENTITY_FILE);
  }
  assert.equal(dids.size, 5); assert.equal(paths.size, 5);
  assert.throws(() => identityEnvironment('controller-a'), /Unknown lab identity/);
  assert.throws(() => identityEnvironment('unknown-agent'), /Unknown lab identity/);
});
