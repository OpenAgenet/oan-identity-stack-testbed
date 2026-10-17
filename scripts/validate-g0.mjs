// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createPublicKey, verify as verifySignature } from 'node:crypto';
import { spawn } from 'node:child_process';
import { canonicalJson } from '../../oan-sdk-ts/dist/packages/sdk-ts/src/index.js';
import {verifyPinnedMessage,ReplayCache} from '../../oan-identity-runtime/dist/index.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const load = async file => JSON.parse(await readFile(resolve(root, file), 'utf8'));
const errors = [];
const [profiles, codes, trace, requirements, identities] = await Promise.all([
  load('config/identity-profiles.json'), load('test-cases/error-codes.json'), load('test-cases/traceability.json'),
  load('test-cases/requirements.json'), load('config/oan-identities.json'),
]);
const vector = await load('fixtures/signatures/g0-ed25519.json');
const vectorKey = createPublicKey({ key: vector.publicKeyJwk, format: 'jwk' });
const vectorBytes = Buffer.from(vector.preparedInput, 'utf8');
const vectorSignature = Buffer.from(vector.signatureBase64url, 'base64url');
const verifyTs=message=>verifyPinnedMessage(message,{senderDid:vector.senderDid,audienceDid:vector.audienceDid,
  verificationMethod:vector.verificationMethod,publicKeyJwk:vector.publicKeyJwk,serviceRef:vector.message.serviceRef,
  protocolVersion:vector.message.protocolVersion,operation:vector.message.operation,sessionId:vector.message.context.sessionId,
  requestId:vector.message.context.requestId,purpose:'request',protocol:'http',now:Date.parse(vector.message.context.createdAt)+1000,replay:new ReplayCache()});
try{await verifyTs(vector.message);}catch{errors.push('vector:runtime-profile-verification-failed');}
const [header,payload,signature] = vector.message.signature.value.split('.');
const {signature: omittedSignature,...unsigned}=vector.message;
if(vector.preparedInput!==header+'.'+payload || signature!==vector.signatureBase64url ||
  vector.canonicalPayload!==canonicalJson(unsigned) || Buffer.from(payload,'base64url').toString('utf8')!==vector.canonicalPayload ||
  JSON.parse(Buffer.from(header,'base64url').toString('utf8')).kid!==vector.verificationMethod ||
  vector.message.context.profile!=='oan-message-v1')errors.push('vector:prepared-bytes-mismatch');
if (vector.profile !== 'oan-message-v1' || vector.algorithm !== 'EdDSA' || vector.curve !== 'Ed25519' || vector.hash !== 'sha256' ||
    !verifySignature(null, vectorBytes, vectorKey, vectorSignature)) errors.push('vector:node-verification-failed');
const runRust = candidate => new Promise(resolveResult => {
  const child = spawn('cargo', ['run', '--quiet', '--manifest-path', 'test-cases/feasibility/rust-verifier/Cargo.toml'], { cwd: root });
  let stdout = '', stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  child.on('error', error => resolveResult({ error: String(error), stdout, stderr }));
  child.on('close', status => resolveResult({ status, stdout, stderr }));
  child.stdin.end(JSON.stringify({ vector: candidate }) + '\n');
});
const rust = await runRust(vector);
if (rust.error || rust.status !== 0) errors.push(`vector:rust-process-failed:${rust.error ?? rust.stderr.trim()}`);
else {
  try { if (JSON.parse(rust.stdout.trim()).vectorValid !== true) errors.push('vector:rust-verification-failed'); }
  catch { errors.push('vector:rust-output-invalid'); }
}
for(const mutate of [
  v=>{v.message.payload.text='tampered';},
  v=>{v.algorithm='unsupported';},
  v=>{v.preparedInput+='x';},
  v=>{v.message.context.purpose='unknown';},
]){
  const candidate=structuredClone(vector);mutate(candidate);
  const negative=await runRust(candidate);
  try{if(negative.status!==0 || JSON.parse(negative.stdout.trim()).vectorValid!==false)errors.push('vector:rust-negative-not-rejected');}
  catch{errors.push('vector:rust-negative-output-invalid');}
}
for(const mutate of [v=>{v.payload.text='tampered';},v=>{v.context.profile='unknown';},v=>{v.context.purpose='unknown';},v=>{v.context.audienceDid=vector.senderDid;}]){
  const candidate=structuredClone(vector.message);mutate(candidate);
  try{await verifyTs(candidate);errors.push('vector:runtime-negative-not-rejected');}catch{/* Required rejection. */}
}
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
