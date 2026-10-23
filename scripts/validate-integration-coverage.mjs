// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export function validateCoverage(topologies, requirements, identities) {
  const errors = [];
  const ids = new Set();
  const manifestActors = [...Object.values(identities.resources)];
  const requirementIds = new Set();
  for (const topology of topologies) {
    if (ids.has(topology.id)) errors.push(`duplicate_topology:${topology.id}`);
    ids.add(topology.id);
    if (!['native','L0','L1','mutual','L2'].includes(topology.level)) errors.push(`${topology.id}:invalid_level`);
    if (!['a2a','http','mcp-http','mcp-stdio','hermes-a2a'].includes(topology.protocol)) errors.push(`${topology.id}:invalid_protocol`);
    if (topology.level !== 'native') {
      for (const role of ['caller','resource']) {
        const actor = topology.actors?.[role];
        if (!actor || actor.role !== 'resource' || !manifestActors.some(x => x.did === actor.did && x.identityRef === actor.identityRef)) errors.push(`${topology.id}:${role}_identity_binding_invalid`);
      }
      if (topology.actors?.caller?.did === topology.actors?.resource?.did) errors.push(`${topology.id}:same_actor_did`);
      if (!topology.adapterModule) errors.push(`${topology.id}:adapter_required`);
      const resource = manifestActors.find(x => x.did === topology.actors?.resource?.did);
      const protocol = topology.protocol.startsWith('mcp-') ? 'mcp' : topology.protocol === 'hermes-a2a' ? 'a2a' : topology.protocol;
      // Generic HTTP exercises an envelope fixture, not a published native endpoint.
      if (resource && protocol !== 'http' && protocol !== resource.protocol) errors.push(`${topology.id}:resource_protocol_mismatch`);
    }
    if (topology.suites && (topology.level !== 'L2' || topology.suites.some(x => !['lifecycle','isolation','stream'].includes(x)))) errors.push(`${topology.id}:invalid_suite`);
    if (topology.suites?.includes('stream') && !['a2a','hermes-a2a'].includes(topology.protocol)) errors.push(`${topology.id}:a2a_stream_suite_required`);
    if (topology.id === 'hermes-mcp-l2' && topology.actors?.caller?.did !== identities.resources['hermes-a'].did) errors.push(`${topology.id}:caller_must_be_hermes_a`);
  }
  for (const req of requirements) {
    if (requirementIds.has(req.id)) errors.push(`duplicate_requirement:${req.id}`);
    requirementIds.add(req.id);
    if (!req.id || !['L0','L1','mutual','L2'].includes(req.level) || !req.owner?.length || !req.scenarios?.length || !req.acceptance?.length) errors.push(`invalid_requirement:${req.id}`);
    for (const id of req.scenarios ?? []) if (!ids.has(id)) errors.push(`${req.id}:missing_topology:${id}`);
  }
  for (const t of topologies.filter(x => x.level !== 'native')) {
    // Complete gates inherit requirement coverage from the base topology.
    const base = t.id.replace(/-complete$/, '');
    if (!requirements.some(r => r.scenarios.includes(base) || r.scenarios.includes(t.id))) {
      errors.push(`${t.id}:unmapped_requirement`);
    }
  }
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const parse = async file => JSON.parse(await readFile(resolve(root, file), 'utf8'));
  const [{topologies},{requirements},identities] = await Promise.all([
    parse('config/topologies.json'),parse('test-cases/requirements.json'),parse('config/oan-identities.json'),
  ]);
  const errors = validateCoverage(topologies,requirements,identities);
  if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1; }
  else console.log(JSON.stringify({topologyCount:topologies.length,requirementCount:requirements.length,status:'valid'}));
}
