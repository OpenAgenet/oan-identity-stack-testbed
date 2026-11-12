// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
// Lab-owned wiring only. All trust, crypto, sessions and business gates are component APIs.
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
import * as runtime from '../../oan-identity-runtime/dist/index.js';
import {SqliteBlobStore} from '../../oan-identity-runtime/dist/store/sqlite.js';
import {verifyPinnedRootPackage} from '../../oan-sdk-ts/dist/packages/sdk-ts/src/index.js';
import {faultMutation,freshFixturePolicy} from './g2-common.mjs';
export {runtime};
export const lab=resolve(import.meta.dirname,'..');
export const read=async file=>JSON.parse(await readFile(file,'utf8'));
export const caller={callerId:'g3-g4-host',tenantId:'lab'};
export async function createHost(config){
  const {directory,name,peerName,protocol,protocolVersion,serviceRef,operation,descriptorDigest}=config;
  const manifest=await read(resolve(lab,'config/oan-identities.json')),actor=manifest.resources[name],peer=manifest.resources[peerName];
  const identity=await read(resolve(lab,actor.materials.oanIdentity));
  const anchor=await read(resolve(lab,'fixtures/feasibility/trust-anchor.json'));
  let fault='none',denied=false;
  const resolvePeer=async did=>{
    const entry=Object.entries(manifest.resources).find(([,v])=>v.did===did);if(!entry)throw new Error('unknown_resource');
    const snapshot=await read(resolve(lab,`fixtures/feasibility/${entry[0]}.json`));
    if(did===peer.did && fault!=='none')faultMutation(fault)?.(snapshot);
    // These frozen, Root-signed packages are cryptographic integration fixtures.
    // Give each run a bounded local observation lease; live status is checked by
    // the separate official read-only gate and is never inferred from this file.
    const policy=fault==='unknown-status'
      ? {observedAt:'unknown',maxAgeMs:86400000,now:Date.now()}
      : freshFixturePolicy();
    const checked=await verifyPinnedRootPackage({resourcePackage:snapshot.package,expectedDid:did,anchor,...policy});
    return {...checked,did,evidenceBinding:checked.packageHash,evidenceChecks:[
      ...['signature','documentBinding','registrationEvidence','registrationStatus','freshness'].map(name=>({name,status:'valid',source:snapshot.source})),
      ...['liveGovernance','liveRevocation','controllerBinding'].map(name=>({name,status:'unknown'})),
      {name:'instanceBinding',status:'not_applicable'}]};
  };
  const own=await resolvePeer(actor.did),store=new SqliteBlobStore(resolve(directory,`${name}-vault.sqlite`));
  const provider=new runtime.EncryptedKeyProvider(store),masterPath=resolve(directory,`${name}-master`);
  let master;try{master=await readFile(masterPath);}catch(e){if(e.code!=='ENOENT')throw e;master=randomBytes(32);await writeFile(masterPath,master,{mode:0o600,flag:'wx'});}
  provider.unlock(master);
  if(!await provider.readRecord('resource-key'))await provider.importJwk('resource-key',identity.verificationMethodId,identity.privateKeyJwk);
  const catalog=new runtime.IdentityCatalog();await catalog.add({id:'resource',did:actor.did,kind:'resource',status:'registered',verificationMethodId:identity.verificationMethodId,keyRef:'resource-key',didDocument:own.document,evidenceRefs:[own.packageHash]});
  const keys=new runtime.KeyProviderRegistry([provider],[{id:'resource-key',providerId:'encrypted',providerKeyId:'resource-key',purposes:['challenge','request','response']}]);
  const audit=new runtime.MemoryAuditSink();
  const input={identityRef:'resource',peerDid:peer.did,purpose:'mutual-identity',scope:'integration',profile:'oan-session-v1',protocol,protocolVersion,serviceRef};
  const authorize=async c=>{if(c.callerId!==caller.callerId || c.tenantId!==caller.tenantId || denied)throw new runtime.RuntimeError('policy_denied');};
  const workflow=new runtime.DurableIdentityVerification({store:provider,catalog,keys,audit,resolvePeer,async authorize(c,s){await authorize(c);if(JSON.stringify(s)!==JSON.stringify(input))throw new runtime.RuntimeError('scope_denied');}});
  const policy=new runtime.PolicyEngine(['request','response'].map(purpose=>({callerId:caller.callerId,tenantId:caller.tenantId,identityRef:'resource',audienceDid:peer.did,purpose,protocol,operation})));
  const facade=new runtime.IdentityRuntime({catalog,keys,audit,policy,sessions:workflow}),replay=new runtime.SqliteReplayStore(resolve(directory,`${name}-replay.sqlite`));
  const endpoint=new runtime.SynchronousInvocation({identityRef:'resource',localDid:actor.did,peerDid:peer.did,runtime:facade,sessions:workflow,replay,resolvePeer,journal:provider,
    profile:{protocol,protocolVersion,serviceRef,operation,descriptorDigest},authorize});
  const tools=new runtime.RuntimeToolHost({caller,directory:new runtime.ResourceDirectory(),runtime:facade,verification:workflow});
  return {did:actor.did,peerDid:peer.did,input,provider,workflow,endpoint,tools,
    setFault(value){fault=value;},deny(value){denied=value;},close(){provider.lock();store.close();replay.close();}};
}
