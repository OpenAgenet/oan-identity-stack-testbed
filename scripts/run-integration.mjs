// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTopology } from '../dist/src/integration/runner.js';
const root = fileURLToPath(new URL('../', import.meta.url));
process.chdir(root);
// Bound test driver hangs and terminate the local process tree with the server cgroup.
const timeoutMs=Number(process.env.OAN_LAB_TIMEOUT_MS??60000);
if(!Number.isFinite(timeoutMs) || timeoutMs<1000 || timeoutMs>600000)throw new Error('invalid_test_deadline');
const deadline = setTimeout(() => { console.error('integration_deadline_exceeded'); process.exit(124); }, timeoutMs);
deadline.unref();
const manifest = JSON.parse(await readFile(resolve(root, process.env.OAN_LAB_TOPOLOGIES ?? 'config/topologies.json'), 'utf8'));
if (manifest.schemaVersion !== 1 || !Array.isArray(manifest.topologies)) throw new Error('Invalid topology manifest');
const id = process.argv.slice(2).find(arg => !arg.startsWith('--'));
const selected = manifest.topologies.filter(topology => (!id || topology.id === id) && (!process.argv.includes('--native') || topology.level === 'native'));
if (!selected.length) throw new Error('Unknown topology; see config/topologies.json');
for (const topology of selected) {
  const report = await runTopology(topology, resolve(root, '.state/integration-reports'));
  console.log(JSON.stringify({ topology: topology.id, level: topology.level, acceptanceRevision: report.acceptanceRevision, scope: report.scope, status: report.status, reason: report.reason, cases: report.cases, components: report.components }, null, 2));
  if (report.status === 'failed') process.exitCode = 1;
  if (report.status === 'blocked' && process.argv.includes('--require-ready')) process.exitCode = 2;
}
