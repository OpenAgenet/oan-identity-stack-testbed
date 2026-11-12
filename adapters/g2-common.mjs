// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com

import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const labRoot = fileURLToPath(new URL('..', import.meta.url));
const sdkUrl = pathToFileURL(resolve(labRoot, '..', 'oan-sdk-ts', 'dist', 'packages', 'sdk-ts', 'src', 'index.js')).href;
const communityUrl = pathToFileURL(resolve(labRoot, '..', 'oan-community-skill', 'dist', 'index.js')).href;

export async function loadSdk() {
  return import(sdkUrl);
}

export async function loadCommunity() {
  return import(communityUrl);
}

export async function loadRuntime() {
  return import(pathToFileURL(resolve(labRoot, '..', 'oan-identity-runtime', 'dist', 'index.js')).href);
}

export async function loadClient() {
  return import(pathToFileURL(resolve(labRoot, '..', 'oan-sdk-ts', 'dist', 'packages', 'client-ts', 'src', 'index.js')).href);
}

export async function loadFixture(name) {
  const value = JSON.parse(await readFile(resolve(labRoot, 'fixtures', 'feasibility', `${name}.json`), 'utf8'));
  if (!value.package || !value.package.resourceDid || !value.package.didDocument) throw new Error('invalid_feasibility_fixture');
  return value;
}

export async function loadAnchor() {
  return JSON.parse(await readFile(resolve(labRoot, 'fixtures', 'feasibility', 'trust-anchor.json'), 'utf8'));
}

export async function packageVersion(repository) {
  const packagePath = resolve(labRoot, '..', repository, 'package.json');
  return JSON.parse(await readFile(packagePath, 'utf8')).version;
}

function reportRefs(report, prefix) {
  const checks = Array.isArray(report?.checks) ? report.checks : [];
  return checks.map((check) => `${prefix}:${check.name}:${check.status}${check.code ? `:${check.code}` : ''}`);
}

export function acceptedL0(submission, resolved, refs) {
  const resourceDid = submission.resourceDid;
  const endpointMatched = JSON.stringify(submission.didDocument.service) === JSON.stringify(resolved.package?.didDocument.service);
  return {
    outcome: 'accepted', trustedResult: false, evidenceRefs: refs,
    publication: { resourceDid, resolvedDid: resolved.package?.resourceDid, endpointMatched, state: 'discovered' },
  };
}

export function acceptedL1(localDid, peerDid, refs) {
  return {
    outcome: 'accepted', trustedResult: false, evidenceRefs: refs,
    verification: {
      localDid, peerDid, registrationTrust: 'verified', mutual: false,
      requestBound: false, responseBound: false, authorized: false, replayChecked: false,
    },
  };
}

export function rejected(code, refs = []) {
  return { outcome: 'rejected', trustedResult: false, errorCode: code, evidenceRefs: refs };
}

export function copyFixture(fixture) {
  return structuredClone(fixture);
}

export function freshFixturePolicy() {
  const observedAt = new Date().toISOString();
  return { observedAt, maxAgeMs: 86_400_000, now: Date.parse(observedAt) + 1000 };
}

export async function verifyPackage(fixture, expectedDid, mutate) {
  const sdk = await loadSdk();
  const anchor = await loadAnchor();
  const candidate = copyFixture(fixture);
  mutate?.(candidate);
  const observedAt = candidate.observedAt ?? fixture.observedAt;
  const now = Date.parse(observedAt) + 1000;
  const report = await sdk.verifyIdentityEvidence({
    expectedDid,
    didDocument: candidate.package.didDocument,
    resourcePackage: candidate.package,
  }, {
    anchor,
    observedAt,
    maxAgeMs: 86_400_000,
    now,
  });
  return { report, refs: reportRefs(report, 'oan-sdk-ts') };
}

export async function verifyPackageWithCommunity(fixture, expectedDid, mutate) {
  const sdk = await loadSdk(), anchor = await loadAnchor();
  const candidate = copyFixture(fixture); mutate?.(candidate);
  const community = await loadCommunity();
  const backend = { verify: input => sdk.verifyIdentityEvidence(input, {anchor, observedAt:fixture.observedAt, maxAgeMs:86400000, now:Date.parse(fixture.observedAt)+1000}) };
  const skill = new community.OanSkill({}, { evidenceBackend: backend });
  const result = await skill.verifyEvidence({
    expectedDid,
    didDocument: candidate.package.didDocument,
    resourcePackage: candidate.package,
  });
  const refs = [...reportRefs(result.data, 'oan-community-skill'), `oan-community-skill:verifyEvidence:${result.ok ? 'passed' : result.errorCode}`];
  return { report: result.data, result, refs };
}

export function faultMutation(fault) {
  switch (fault) {
    case 'invalid-evidence':
      return (fixture) => { fixture.package.didDocumentHash = `sha256:${'0'.repeat(64)}`; };
    case 'unknown-status':
      return (fixture) => { fixture.package.metadata.lifecycleState = 'unknown'; };
    case 'controller-substitution':
      return (fixture) => {
        fixture.package.didDocument.controller = 'did:oan:HmxwA:SubstitutedController';
        fixture.package.didDocument.oanMetadata.controllerDid = 'did:oan:HmxwA:SubstitutedController';
      };
    default:
      return undefined;
  }
}
