// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import test from 'node:test';
import assert from 'node:assert/strict';
import { config, validateConfig } from '../scripts/instances.mjs';
test('reject production ports, duplicate listeners and unsafe deployment parameters', () => {
  assert.equal(validateConfig(structuredClone(config)).instances.length, 5);
  for (const mutate of [
    c => { c.instances[0].port = 8101; },
    c => { c.instances[0].port = c.instances[1].port; },
    c => { c.instances[0].id = '../config'; },
    c => { c.host = '0.0.0.0'; },
    c => { c.instances[0].memoryMax = '8192M'; },
    c => { c.budget.cpuQuota = '200%'; },
    c => { c.instances.pop(); },
  ]) {
    const copy = structuredClone(config); mutate(copy);
    assert.throws(() => validateConfig(copy));
  }
});
