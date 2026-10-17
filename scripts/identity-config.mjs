// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { instances, registeredEndpoint } from './instances.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
/** Stable local resource references; never pass controller signing keys to agents. */
export function identityEnvironment(instanceId) {
  const manifest = JSON.parse(readFileSync(resolve(root, 'config/oan-identities.json'), 'utf8'));
  const row = instances.find(row => row.id === instanceId);
  const actor = manifest.resources[instanceId];
  if (!row || !actor || actor.role !== 'resource') throw new Error('Unknown lab identity');
  const expected = `.state/identities/resources/${instanceId}/`;
  for (const [kind, name] of Object.entries({ oanIdentity:'identity.json', didDocument:'did-document.json', registrationVc:'registration-vc.json' })) {
    if (actor.materials[kind] !== expected + name) throw new Error('Invalid instance identity path');
  }
  const identity = JSON.parse(readFileSync(resolve(root, actor.materials.oanIdentity), 'utf8'));
  if (identity.did !== actor.did || identity.didDocument.controller !== actor.controllerDid || !identity.privateKeyJwk?.d) throw new Error('Instance identity material mismatch');
  return {
    OAN_RESOURCE_DID: actor.did,
    OAN_CONTROLLER_DID: actor.controllerDid,
    OAN_IDENTITY_FILE: resolve(root, actor.materials.oanIdentity),
    OAN_DID_DOCUMENT_FILE: resolve(root, actor.materials.didDocument),
    OAN_REGISTRATION_VC_FILE: resolve(root, actor.materials.registrationVc),
    OAN_SERVICE_ENDPOINT: registeredEndpoint(row),
  };
}
