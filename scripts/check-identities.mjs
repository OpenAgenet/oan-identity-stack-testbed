// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = async path => JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
const manifest = await read(resolve(root, 'config/oan-identities.json'));
const instances = await read(resolve(root, 'config/instances.json'));
assert.equal(manifest.schemaVersion, 1);
assert.deepEqual(Object.keys(manifest.resources).sort(), instances.instances.map(x => x.id).sort());
assert.equal(Object.keys(manifest.controllers).length, 2);
const all = [...Object.values(manifest.controllers), ...Object.values(manifest.resources)];
assert.equal(new Set(all.map(x => x.did)).size, 7);
const publicKeys = new Set();
for (const [name, entry] of [...Object.entries(manifest.controllers), ...Object.entries(manifest.resources)]) {
  const materials = {};
  for (const [kind, path] of Object.entries(entry.materials)) {
    const absolute = resolve(root, path);
    assert.ok(absolute.startsWith(resolve(root, '.state/identities') + sep), 'material_path_outside_identity_directory');
    materials[kind] = await read(absolute);
  }
  const identity = materials.oanIdentity, doc = materials.didDocument, vc = materials.registrationVc;
  assert.equal(identity.did, entry.did); assert.deepEqual(identity.didDocument, doc);
  assert.equal(doc.id, entry.did); assert.equal(doc.controller, entry.controllerDid);
  assert.equal(doc.oanMetadata.controllerDid, entry.controllerDid);
  assert.equal(vc.credentialSubject.id, entry.did);
  assert.equal(vc.credentialSubject.packageVersion, entry.packageVersion);
  assert.equal(materials.receipt.resourceDid, entry.did);
  assert.equal(entry.identityRef, entry.materials.oanIdentity);
  const publicJwk = createPublicKey(createPrivateKey({ key: identity.privateKeyJwk, format: 'jwk' })).export({ format: 'jwk' });
  assert.deepEqual(publicJwk, identity.publicKeyJwk);
  assert.deepEqual(doc.verificationMethod.find(vm => vm.id === identity.verificationMethodId).publicKeyJwk, publicJwk);
  publicKeys.add(publicJwk.x);
  const bytes = Buffer.from(`oan-lab-key-check:${entry.did}`, 'utf8');
  assert.ok(verify(null, bytes, createPublicKey({ key: publicJwk, format: 'jwk' }), sign(null, bytes, createPrivateKey({ key: identity.privateKeyJwk, format: 'jwk' }))));
  if (entry.role === 'resource') {
    assert.ok(Object.values(manifest.controllers).some(c => c.did === entry.controllerDid));
    assert.notEqual(entry.did, entry.controllerDid);
    const instance = instances.instances.find(row => row.id === name);
    const expectedEndpoint = `http://${instances.host}:${instance.port}${instance.kind === 'mcp' ? '/mcp' : '/'}`;
    assert.equal(entry.localEndpoint, expectedEndpoint);
    assert.equal(entry.registeredAccess.url, expectedEndpoint);
    assert.ok(doc.service.some(service => service.serviceEndpoint === expectedEndpoint));
  } else assert.equal(entry.did, entry.controllerDid);
  console.log(`${name}: local identity, key and material bindings OK`);
}
assert.equal(publicKeys.size, 7, 'distinct_signing_keys_required');
console.log('Offline binding check only; live credential status and trust-chain verification remain separate checks.');
