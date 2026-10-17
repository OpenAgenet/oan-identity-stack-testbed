// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateCoverage } from '../scripts/validate-integration-coverage.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
test('coverage manifest maps every requirement to an existing topology', async () => {
  const requirements = JSON.parse(await readFile(resolve(root, 'test-cases/requirements.json'), 'utf8')).requirements;
  const topologies = JSON.parse(await readFile(resolve(root, 'config/topologies.json'), 'utf8')).topologies;
  const ids = new Set(topologies.map((x) => x.id));
  const identities = JSON.parse(await readFile(resolve(root, 'config/oan-identities.json'), 'utf8'));
  assert.deepEqual(validateCoverage(topologies,requirements,identities),[]);
  for (const requirement of requirements) {
    assert.ok(requirement.id && requirement.owner.length > 0 && requirement.acceptance.length > 0);
    for (const scenario of requirement.scenarios) assert.ok(ids.has(scenario), `${requirement.id}:${scenario}`);
  }
});

test('inventory rejects missing cases, controller substitution and protocol mismatch', async () => {
  const requirements = JSON.parse(await readFile(resolve(root, 'test-cases/requirements.json'), 'utf8')).requirements;
  const topologies = JSON.parse(await readFile(resolve(root, 'config/topologies.json'), 'utf8')).topologies;
  const identities = JSON.parse(await readFile(resolve(root, 'config/oan-identities.json'), 'utf8'));
  const malformed = structuredClone(topologies);
  const target = malformed.find(x=>x.id==='runtime-mcp');
  target.actors.resource = {...identities.controllers['controller-a'],role:'controller'};
  assert.ok(validateCoverage(malformed,requirements,identities).some(x=>x.includes('resource_identity_binding_invalid')));
  target.actors.resource = {...identities.resources['a2a-b'],role:'resource'};
  assert.ok(validateCoverage(malformed,requirements,identities).some(x=>x.includes('resource_protocol_mismatch')));
  assert.ok(validateCoverage(topologies.filter(x=>x.id!=='runtime-mcp'),requirements,identities).some(x=>x.includes('missing_topology')));
});

test('public requirements do not include private identity material', async () => {
  const text = await readFile(resolve(root, 'test-cases/requirements.json'), 'utf8');
  assert.doesNotMatch(text, /privateKeyJwk|secret|token/i);
});
