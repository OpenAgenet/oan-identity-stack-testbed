// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const load = async file => JSON.parse(await readFile(resolve(root, file), 'utf8'));
const errors = [];
const [profiles, codes, trace, requirements, identities] = await Promise.all([
  load('config/identity-profiles.json'), load('test-cases/error-codes.json'), load('test-cases/traceability.json'),
  load('test-cases/requirements.json'), load('config/oan-identities.json'),
]);
if (profiles.schemaVersion !== 1 || profiles.status !== 'frozen-for-g0') errors.push('profiles:not-frozen');
if (profiles.algorithm.signature !== 'EdDSA' || profiles.algorithm.curve !== 'Ed25519' || profiles.algorithm.hash !== 'sha256') errors.push('profiles:algorithm-mismatch');
if (profiles.profiles['oan-session-v1'].finalConfirmationRequired !== true) errors.push('profiles:final-confirmation-not-required');
if (profiles.transports['mcp-streamable-http'].sdkVersion !== '1.32.1') errors.push('profiles:mcp-sdk-version-drift');
if (profiles.evidence.rootDid !== 'did:oan:RtAAn:2Xr85ZCniRMWQ1FzsB752VU5L38WcBic') errors.push('profiles:root-anchor-drift');
if (profiles.scope.productionWritesAllowed !== false || profiles.scope.fixturePrivateMaterialAllowed !== false) errors.push('profiles:unsafe-test-scope');
if (codes.schemaVersion !== 1 || codes.rules.invalidSignatureConsumesNonce !== false || codes.rules.authorizationRunsBeforeHandler !== true || codes.rules.unknownEvidenceIsSuccess !== false) errors.push('errors:security-rule-drift');
for (const code of ['evidence_unknown_or_expired','registration_evidence_invalid','handshake_binding_invalid','message_signature_invalid','replay_detected','policy_denied','ipc_unauthorized']) if (!codes.codes[code]) errors.push(`errors:missing:${code}`);
const requirementIds = new Set(requirements.requirements.map(r => r.id));
for (const entry of trace.entries) {
  if (!requirementIds.has(entry.requirement)) errors.push(`trace:unknown-requirement:${entry.requirement}`);
  if (!entry.owner?.length || !entry.artifacts?.length || !entry.tests?.length) errors.push(`trace:incomplete:${entry.requirement}`);
}
for (const file of ['fixtures/feasibility/a2a-a.json','fixtures/feasibility/mcp.json']) {
  const fixture = await load(file);
  if (!fixture.source.startsWith('https://www.openagenet.xyz/discovery/index/resources/')) errors.push(`fixture:source:${file}`);
  if (fixture.trustAnchorMode !== 'pinned-root' || !fixture.observedAt || !fixture.package?.resourceDid) errors.push(`fixture:shape:${file}`);
  const serialized = JSON.stringify(fixture);
  if (/privateKey|privateKeyJwk|"d"\s*:/.test(serialized)) errors.push(`fixture:secret:${file}`);
}
if (Object.keys(identities.resources).length < 2) errors.push('identities:insufficient-lab-resources');
const result = { schemaVersion: 1, contractRevision: profiles.contractRevision, status: errors.length ? 'failed' : 'ready', errors, frozen: { rootDid: profiles.evidence.rootDid, mcpSdk: profiles.transports['mcp-streamable-http'].sdkVersion, fixtureCount: 2, productionWritesAllowed: profiles.scope.productionWritesAllowed } };
console.log(JSON.stringify(result, null, 2));
if (errors.length) process.exitCode = 1;

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  // The module body above is intentionally the CLI; no implicit network or service calls occur.
}
