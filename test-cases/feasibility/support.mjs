// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import * as runtime from '../../../oan-identity-runtime/dist/index.js';
import { SqliteBlobStore } from '../../../oan-identity-runtime/dist/store/sqlite.js';
import { verifyPinnedRootPackage } from '../../../oan-sdk-ts/dist/packages/sdk-ts/src/index.js';
import { freshFixturePolicy } from '../../adapters/g2-common.mjs';
export { runtime };
export const read = async p => JSON.parse(await readFile(p,'utf8'));
export const lab = resolve(import.meta.dirname,'../..');
export const metaKey = 'openagenet.xyz/oan-message-v1';
export const version = '2025-11-25';
export async function evidence() {
  const anchor=await read(resolve(lab,'fixtures/feasibility/trust-anchor.json'));
  const verified=new Map(), snapshots={};
  for(const name of ['a2a-a','mcp']) {
    const snapshot=await read(resolve(lab,`fixtures/feasibility/${name}.json`)); snapshots[name]=snapshot;
    const result=await verifyPinnedRootPackage({resourcePackage:snapshot.package,expectedDid:snapshot.package.resourceDid,anchor,...freshFixturePolicy()});
    verified.set(snapshot.package.resourceDid,{...result,did:snapshot.package.resourceDid});
  }
  return {anchor,snapshots,verified,policy:freshFixturePolicy,async resolvePeer(did){const v=verified.get(did);if(!v || v.validUntil <= Date.now())throw new Error('evidence_unknown_or_expired');return structuredClone(v);}};
}
export async function host(name,directory,proof,transport='http',peerName) {
  const manifest=await read(resolve(lab,'config/oan-identities.json')), actor=manifest.resources[name];
  const identity=await read(resolve(lab,actor.materials.oanIdentity));
  const checked=await proof.resolvePeer(actor.did), peer=manifest.resources[peerName ?? (name==='mcp'?'a2a-a':'mcp')];
  const store=new SqliteBlobStore(resolve(directory,`${name}-vault-${transport}.sqlite`));
  const provider=new runtime.EncryptedKeyProvider(store);provider.unlock(randomBytes(32));
  // Each run has a fresh vault; durable replay uses a distinct stable database.
  await provider.importJwk('resource-key',identity.verificationMethodId,identity.privateKeyJwk);
  const signer=await provider.getSigner('resource-key');
  const sessions=new runtime.MutualHandshake(actor.did,signer,proof.resolvePeer);
  const catalog=new runtime.IdentityCatalog();
  await catalog.add({id:'resource',did:actor.did,kind:'resource',status:'registered',verificationMethodId:checked.verificationMethod,keyRef:'resource-key',didDocument:checked.document,evidenceRefs:[checked.packageHash]});
  const keys=new runtime.KeyProviderRegistry([provider],[{id:'resource-key',providerId:'encrypted',providerKeyId:'resource-key',purposes:['request','response']}]);
  const policy=new runtime.PolicyEngine(['request','response'].map(purpose=>({callerId:'fixture-host',tenantId:'lab',identityRef:'resource',audienceDid:peer.did,purpose,protocol:'mcp',operation:'tools/call:record'})));
  const facade=new runtime.IdentityRuntime({catalog,keys,policy,sessions,audit:new runtime.MemoryAuditSink()});
  const replay=new runtime.SqliteReplayStore(resolve(directory,`${name}-replay.sqlite`));
  return {did:actor.did,peerDid:peer.did,facade,sessions,provider,signer,replay,caller:{callerId:'fixture-host',tenantId:'lab'},close(){provider.lock();store.close();replay.close();}};
}
export function scope(a,b) {return {initiatorDid:a,responderDid:b,serviceRef:`${b}#integration-mcp`,protocol:'mcp',protocolVersion:version};}
export async function sign(h,sessionId,requestId,payload,purpose='request',requestDigest) {
  return h.facade.signIntent(h.caller,{identityRef:'resource',audienceDid:h.peerDid,purpose,protocol:'mcp',protocolVersion:version,operation:'tools/call:record',serviceRef:`${purpose==='request'?h.peerDid:h.did}#integration-mcp`,sessionId,requestId,payload,...(requestDigest?{requestDigest}:{})});
}
export function verify(h,proof,message,payload,purpose='request',requestDigest) {
  if(!message)throw new Error('protection_required');
  return runtime.verifyProtectedInvocation(message,{localDid:h.did,peerDid:h.peerDid,sessionId:message.context.sessionId,requestId:message.context.requestId,purpose,protocol:'mcp',protocolVersion:version,operation:'tools/call:record',serviceRef:`${purpose==='request'?h.did:h.peerDid}#integration-mcp`,payload,requestDigest,sessions:h.sessions,replay:h.replay,resolvePeer:proof.resolvePeer,authorize:async()=>{if(message.operation!=='tools/call:record')throw new Error('operation_denied');}});
}
