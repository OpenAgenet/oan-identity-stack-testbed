// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import { readFileSync } from 'node:fs';
export const config = JSON.parse(readFileSync(new URL('../config/instances.json', import.meta.url), 'utf8'));
export function validateConfig(value) {
  if (value.schemaVersion !== 1 || value.host !== '127.0.0.1' || value.nodeMajor !== 22 || value.serverUser !== 'oan-lab') throw new Error('Invalid isolated lab configuration');
  const expected = { 'a2a-a': 'a2a', 'a2a-b': 'a2a', mcp: 'mcp', 'hermes-a': 'hermes', 'hermes-b': 'hermes' };
  const ids = new Set(), ports = new Set();
  // A fixed lab-only range also protects OAN ports absent from a future inventory.
  for (const row of value.instances) {
    if (expected[row.id] !== row.kind || ids.has(row.id)) throw new Error('Invalid or duplicate instance');
    if (!Number.isInteger(row.port) || row.port < 4100 || row.port > 4399 || ports.has(row.port) || value.protectedPorts.includes(row.port)) throw new Error('Unsafe or duplicate port');
    if (!/^\d+%$/.test(row.cpuQuota) || Number.parseInt(row.cpuQuota) > 50 || Number.parseInt(row.cpuQuota) < 1 || !/^[1-9]\d*M$/.test(row.memoryMax) || Number.parseInt(row.memoryMax) > 768) throw new Error('Invalid resource limit');
    ids.add(row.id); ports.add(row.port);
  }
  if (ids.size !== Object.keys(expected).length) throw new Error('Incomplete instance configuration');
  if (!/^\d+%$/.test(value.budget.cpuQuota) || Number.parseInt(value.budget.cpuQuota) < 1 || Number.parseInt(value.budget.cpuQuota) > 100 || !/^[1-9]\d*M$/.test(value.budget.memoryMax) || Number.parseInt(value.budget.memoryMax) > 2048 || !Number.isInteger(value.budget.tasksMax) || value.budget.tasksMax < 32 || value.budget.tasksMax > 512) throw new Error('Invalid aggregate resource budget');
  return value;
}
validateConfig(config);
export const instances = config.instances;
export const baseline = instances.filter(row => row.kind !== 'hermes');
export const hermes = instances.filter(row => row.kind === 'hermes');
export const endpoint = row => `http://${config.host}:${row.port}`;
/** Resolve the registered service, keeping test traffic inside the configured lab. */
export function registeredEndpoint(row) {
  const manifest = JSON.parse(readFileSync(new URL('../config/oan-identities.json', import.meta.url), 'utf8'));
  const actor = manifest.resources[row.id];
  if (!actor || actor.role !== 'resource') throw new Error('Missing registered lab resource');
  if (actor.materials.didDocument !== `.state/identities/resources/${row.id}/did-document.json`) throw new Error('Invalid lab DID document path');
  const document = JSON.parse(readFileSync(new URL('../' + actor.materials.didDocument, import.meta.url), 'utf8'));
  if (document.id !== actor.did || document.controller !== actor.controllerDid) throw new Error('Lab DID binding mismatch');
  const expected = `${endpoint(row)}${row.kind === 'mcp' ? '/mcp' : '/'}`;
  const services = document.service.filter(service => service.serviceEndpoint === expected);
  if (services.length !== 1 || actor.registeredAccess.url !== expected) throw new Error('Registered endpoint differs from isolated lab configuration');
  return services[0].serviceEndpoint;
}
