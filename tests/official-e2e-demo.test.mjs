// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import test from 'node:test';
import assert from 'node:assert/strict';
import { productionDiscoveryProfile, runOfficialE2e, STATUS } from '../scripts/official-e2e-demo.mjs';

const manifest = { resources: { one: { did: 'did:oan:test:one', resourceType: 'agent_service', controllerDid: 'did:oan:test:controller', packageVersion: '1.0.0', protocol: 'a2a', localEndpoint: 'http://127.0.0.1:4101/' } } };
const config = { baseUrl: 'https://official.invalid', writesEnabled: false, probeLocalEndpoints: false, taskQueries: [{ query: 'agent', limit: 5 }], resources: [{ key: 'one', protocol: 'a2a', taskQueryIndex: 0 }] };

test('production discovery profiles distinguish every testbed role', () => {
  const profiles = ['a2a-a', 'a2a-b', 'mcp', 'hermes-a', 'hermes-b'].map(key => productionDiscoveryProfile(key, key, `http://127.0.0.1/${key}`));
  assert.equal(new Set(profiles.map(profile => profile.query)).size, profiles.length);
  assert.equal(new Set(profiles.map(profile => profile.capabilityTag)).size, profiles.length);
  assert.ok(profiles.every(profile => profile.description.length > 40 && profile.description.includes(profile.query)));
});

function mockFetch(routes) {
  return async (url, options = {}) => {
    const path = new URL(url).pathname;
    const route = routes[path];
    if (!route) return new Response('missing', { status: 404 });
    return new Response(JSON.stringify(typeof route === 'function' ? route(options) : route), { status: 200, headers: { 'content-type': 'application/json' } });
  };
}

test('official demo is read-only by default and reports L0 without claiming L1/L2', async () => {
  const pkg = { resourceDid: manifest.resources.one.did, packageVersion: '1.0.0', metadata: { lifecycleState: 'active' }, didDocument: { id: manifest.resources.one.did, controller: manifest.resources.one.controllerDid, oanMetadata: { controllerDid: manifest.resources.one.controllerDid, protocolBindings: [{ protocol: 'a2a' }] }, service: [{ serviceEndpoint: manifest.resources.one.localEndpoint }] }, rootProof: {} };
  const old = globalThis.fetch;
  globalThis.fetch = mockFetch({ '/registrar/status': { registrarDid: 'did:oan:registrar' }, '/discovery/status': { discoveryDid: 'did:oan:discovery' }, '/root/status': { rootDid: 'did:oan:root' }, '/discovery/root-authorization': { status: 'active', rootReachable: true }, '/discovery/resources/query': { candidates: [{ resourceDid: manifest.resources.one.did }] }, [`/resources/${encodeURIComponent(manifest.resources.one.did)}`]: { record: { resourceDid: manifest.resources.one.did, packageVersion: '1.0.0', resourceType: 'agent_service', rootStatus: 'resource-verified-and-queued' } }, [`/discovery/index/resources/${encodeURIComponent(manifest.resources.one.did)}`]: { package: pkg } });
  try { const report = await runOfficialE2e({ config, manifest, baseUrl: config.baseUrl }); assert.equal(report.scope.writesEnabled, false); assert.equal(report.summary.l0, STATUS.PASS); assert.equal(report.summary.l1, STATUS.BLOCKED); assert.equal(report.summary.l2, STATUS.NOT_RUN); assert.equal(report.resources[0].mutualVerification.status, STATUS.UNSUPPORTED); } finally { globalThis.fetch = old; }
});

test('official demo reports missing indexed resource without inventing evidence', async () => {
  const old = globalThis.fetch;
  globalThis.fetch = mockFetch({ '/registrar/status': {}, '/discovery/status': {}, '/root/status': {}, '/discovery/root-authorization': { status: 'active' }, '/discovery/resources/query': { candidates: [] }, [`/resources/${encodeURIComponent(manifest.resources.one.did)}`]: { record: null }, [`/discovery/index/resources/${encodeURIComponent(manifest.resources.one.did)}`]: { package: null } });
  try { const report = await runOfficialE2e({ config, manifest, baseUrl: config.baseUrl }); assert.equal(report.resources[0].discoveryByDid.status, STATUS.BLOCKED); assert.equal(report.resources[0].evidence.status, STATUS.BLOCKED); assert.equal(report.summary.l0, STATUS.FAIL); } finally { globalThis.fetch = old; }
});

test('official demo never emits private identity material and gates writes explicitly', async () => {
  const old = process.env.OAN_OFFICIAL_E2E_ALLOW_WRITES;
  delete process.env.OAN_OFFICIAL_E2E_ALLOW_WRITES;
  await assert.rejects(() => runOfficialE2e({ config: { ...config, writesEnabled: true }, manifest, baseUrl: config.baseUrl }), /official_writes_require_OAN_OFFICIAL_E2E_ALLOW_WRITES/);
  if (old !== undefined) process.env.OAN_OFFICIAL_E2E_ALLOW_WRITES = old;
  const report = await runOfficialE2e({ config, manifest, baseUrl: config.baseUrl, allowWrites: false });
  const serialized = JSON.stringify(report);
  assert.equal(serialized.includes('privateKeyJwk'), false);
  assert.equal(serialized.includes('registrationVc'), false);
});

test('production-write mode uses the explicit adapter and verifies its fresh resource', async () => {
  const fresh = { ...manifest.resources.one, did: 'did:oan:test:fresh' };
  const freshManifest = { resources: { one: fresh } };
  const pkg = { resourceDid: fresh.did, packageVersion: fresh.packageVersion, metadata: { lifecycleState: 'active' }, didDocument: { id: fresh.did, controller: fresh.controllerDid, oanMetadata: { controllerDid: fresh.controllerDid, protocolBindings: [{ protocol: 'a2a' }] }, service: [{ serviceEndpoint: fresh.localEndpoint }] }, rootProof: {} };
  const oldFetch = globalThis.fetch;
  const oldGate = process.env.OAN_OFFICIAL_E2E_ALLOW_WRITES;
  process.env.OAN_OFFICIAL_E2E_ALLOW_WRITES = '1';
  globalThis.fetch = mockFetch({ '/registrar/status': { registrarDid: 'did:oan:registrar' }, '/discovery/status': { discoveryDid: 'did:oan:discovery' }, '/root/status': { rootDid: 'did:oan:root' }, '/discovery/root-authorization': { status: 'active', rootReachable: true }, '/discovery/resources/query': { candidates: [{ resourceDid: fresh.did }] }, [`/resources/${encodeURIComponent(fresh.did)}`]: { record: { resourceDid: fresh.did, packageVersion: fresh.packageVersion, resourceType: fresh.resourceType, rootStatus: 'resource-verified-and-queued' } }, [`/discovery/index/resources/${encodeURIComponent(fresh.did)}`]: { package: pkg } });
  const registrationAdapter = async () => ({ manifest: freshManifest, resources: [{ key: 'one', protocol: 'a2a', taskQueryIndex: 0 }], taskQueries: [{ query: 'fresh', limit: 5 }], registration: { status: STATUS.PASS, code: 'production_write_run', accepted: 1 } });
  try {
    const report = await runOfficialE2e({ config, manifest, baseUrl: config.baseUrl, allowWrites: true, registrationAdapter, propagationTimeoutMs: 10, propagationPollIntervalMs: 1 });
    assert.equal(report.scope.writesEnabled, true);
    assert.equal(report.registration.status, STATUS.PASS);
    assert.equal(report.registration.discoveryWait.status, STATUS.PASS);
    assert.equal(report.resources[0].did, fresh.did);
    assert.equal(report.summary.l0, STATUS.PASS);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldGate === undefined) delete process.env.OAN_OFFICIAL_E2E_ALLOW_WRITES; else process.env.OAN_OFFICIAL_E2E_ALLOW_WRITES = oldGate;
  }
});

test('production-write L0 fails when the write adapter reports a partial registration', async () => {
  const fresh = { ...manifest.resources.one, did: 'did:oan:test:partial' };
  const pkg = { resourceDid: fresh.did, packageVersion: fresh.packageVersion, metadata: { lifecycleState: 'active' }, didDocument: { id: fresh.did, controller: fresh.controllerDid, oanMetadata: { controllerDid: fresh.controllerDid, protocolBindings: [{ protocol: 'a2a' }] }, service: [{ serviceEndpoint: fresh.localEndpoint }] }, rootProof: {} };
  const oldFetch = globalThis.fetch;
  const oldGate = process.env.OAN_OFFICIAL_E2E_ALLOW_WRITES;
  process.env.OAN_OFFICIAL_E2E_ALLOW_WRITES = '1';
  globalThis.fetch = mockFetch({ '/registrar/status': {}, '/discovery/status': {}, '/root/status': {}, '/discovery/root-authorization': { status: 'active' }, '/discovery/resources/query': { candidates: [{ resourceDid: fresh.did }] }, [`/resources/${encodeURIComponent(fresh.did)}`]: { record: { resourceDid: fresh.did, packageVersion: fresh.packageVersion, resourceType: fresh.resourceType, rootStatus: 'resource-verified-and-queued' } }, [`/discovery/index/resources/${encodeURIComponent(fresh.did)}`]: { package: pkg } });
  const registrationAdapter = async () => ({ manifest: { resources: { one: fresh } }, resources: [{ key: 'one', protocol: 'a2a', taskQueryIndex: 0 }], taskQueries: [{ query: 'partial', limit: 5 }], registration: { status: STATUS.FAIL, code: 'production_write_run', requested: 2, accepted: 1 } });
  try {
    const report = await runOfficialE2e({ config, manifest, baseUrl: config.baseUrl, allowWrites: true, registrationAdapter, propagationTimeoutMs: 10, propagationPollIntervalMs: 1 });
    assert.equal(report.resources[0].discoveryByDid.status, STATUS.PASS);
    assert.equal(report.summary.l0, STATUS.FAIL);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldGate === undefined) delete process.env.OAN_OFFICIAL_E2E_ALLOW_WRITES; else process.env.OAN_OFFICIAL_E2E_ALLOW_WRITES = oldGate;
  }
});
