// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import assert from 'node:assert/strict';
import {readFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadSdk,loadClient,loadCommunity} from '../../adapters/g2-common.mjs';
import {isolatedServices} from './services.mjs';
import {saveIdentityStoreSnapshot,loadIdentityStoreSnapshot} from '../../../oan-sdk-ts/dist/packages/sdk-ts/src/identity-store-node.js';
const lab=fileURLToPath(new URL('../../',import.meta.url));
const read=async path=>JSON.parse(await readFile(path,'utf8'));

/** Copy approved lab-only identity material into a run-local store; never touch its source. */
export async function publicationContext(context){
  const services=await isolatedServices();
  try{
    const sdk=await loadSdk(),community=await loadCommunity(),{OanClient}=await loadClient();
    const manifest=await read(resolve(lab,'config/oan-identities.json'));
    const actor=Object.values(manifest.resources).find(r=>r.did===context.topology.actors.resource.did);
    assert(actor,'configured actor must be an actual registered lab resource');
    const owner=Object.values(manifest.controllers).find(c=>c.did===actor.controllerDid);assert(owner);
    const identityDir=join(context.directory,'host-identities');await mkdir(identityDir,{recursive:true,mode:0o700});
    async function identity(entry,kind){
      const raw=await read(resolve(lab,entry.identityRef)),doc=await read(resolve(lab,entry.materials.didDocument));
      return {...raw,kind,didDocument:doc,profile:{label:entry.identityId,resourceType:entry.resourceType,
        ...(kind==='agent'?{ownerSubjectDid:owner.did}:{}),metadata:{registrarDid:services.registrarDid,registrationState:'registered'}}};
    }
    let controller=await identity(owner,'subject');const resource=await identity(actor,'agent');
    await saveIdentityStoreSnapshot({subjects:[controller],agents:[resource],nodes:[]},identityDir);
    const client=new OanClient({registrarEndpoint:services.endpoint,discoveryEndpoint:services.endpoint});
    async function prepare(record,description={},external){
      const submission=sdk.createRegistrationSubmissionFromIdentity(record,{packageVersion:description.packageVersion??'g2.1',description:description.description??'Isolated G2 publication',endpoint:actor.localEndpoint});
      return community.prepareRegistrationForHost(services.profile,{submission,resourceIdentity:record,
        controllerIdentity:external??record,identityDir});
    }
    // Establish the external controller at the isolated Registrar first.
    await client.registerResource(await prepare(controller));
    controller=(await loadIdentityStoreSnapshot(identityDir)).subjects[0];
    const submission=await prepare(resource,{},controller);
    const evidence={verify:input=>sdk.verifyIdentityEvidence(input,{anchor:services.anchor,observedAt:new Date().toISOString(),maxAgeMs:60000})};
    const backend=community.createCommunityPublicationBackend({profile:services.profile,evidence,bindings:{resource:{identityDir,controllerIdentityId:controller.id,
      async prepare(description){const current=await loadIdentityStoreSnapshot(identityDir);
        return {submission:sdk.createRegistrationSubmissionFromIdentity(current.agents[0],{packageVersion:description.packageVersion??'g2.1',description:description.description,endpoint:actor.localEndpoint}),
          resourceIdentity:current.agents[0],controllerIdentity:current.subjects[0]};}}}});
    return {services,client,community,sdk,identityDir,resource,controller,submission,evidence,backend,async close(){await services.close();}};
  }catch(error){await services.close();throw error;}
}

export async function assertPublished(p,submission){
  const found=await p.client.discoverResources({});
  assert(found.candidates.some(c=>c.resourceDid===submission.resourceDid));
  const resolved=await p.client.getDiscoveryResource(submission.resourceDid);
  assert.equal(resolved.package.packageHash,submission.packageHash);
  assert.equal(p.sdk.canonicalJson(resolved.package.didDocument),p.sdk.canonicalJson(submission.didDocument));
  assert.equal((await p.evidence.verify({expectedDid:submission.resourceDid,didDocument:resolved.package.didDocument,resourcePackage:resolved.package})).valid,true);
  return resolved;
}
