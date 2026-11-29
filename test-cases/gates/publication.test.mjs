// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {publicationContext,assertPublished} from './publication.mjs';
import {loadRuntime} from '../../adapters/g2-common.mjs';
import {SqliteBlobStore} from '../../../oan-identity-runtime/dist/store/sqlite.js';
import {loadIdentityStoreSnapshot} from '../../../oan-sdk-ts/dist/packages/sdk-ts/src/identity-store-node.js';

async function setup(){
  const directory=await mkdtemp(join(tmpdir(),'oan-g2-'));
  const topology=JSON.parse(await readFile(new URL('../../config/topologies.json',import.meta.url),'utf8')).topologies.find(t=>t.id==='sdk-register-discover');
  try{const p=await publicationContext({directory,topology});return {...p,directory,async close(){await p.close();await rm(directory,{recursive:true,force:true});}};}
  catch(error){await rm(directory,{recursive:true,force:true});throw error;}
}

test('PUB-01: all three registration scenarios verify over isolated HTTP and preserve local materials',async()=>{
  const p=await setup();try{
    // Controller was registered by setup; external-controller resource follows.
    await p.client.registerResource(p.submission);await assertPublished(p,p.submission);
    const identity=await p.sdk.createOanIdentityRecord({label:'self-held',kind:'agent',resourceType:'skill',registrarDid:p.services.registrarDid,authorizedDomains:['technology.software_engineering']});
    const submission=await p.community.prepareRegistrationForHost(p.services.profile,{
      submission:p.sdk.createRegistrationSubmissionFromIdentity(identity,{packageVersion:'1.0.0'}),resourceIdentity:identity,controllerIdentity:identity,identityDir:p.identityDir});
    const skill=new p.community.OanSkill(p.services.profile);
    const result=await skill.register({submission,identityDir:p.identityDir});assert.equal(result.ok,true,JSON.stringify(result));
    await assertPublished(p,submission);
    assert(result.data.files.registrationVc && result.data.files.oanIdentity && result.data.runtimeHandoff);
    const saved=JSON.parse(await readFile(result.data.files.oanIdentity,'utf8'));
    assert.equal(saved.did,identity.did);assert(saved.privateKeyJwk.d);
    assert.equal(p.sdk.canonicalJson(saved.didDocument),p.sdk.canonicalJson(submission.didDocument));
    const forged=structuredClone(p.submission);delete forged.controllerAuthorizationProof;
    await assert.rejects(p.client.registerResource(forged));
    assert.equal(p.services.records.size,3);
    assert(p.services.requests.every(r=>!r.path.startsWith('/root/')));
  }finally{await p.close();}
});

test('PUB-02/03: durable real backend recovers an accepted timeout without a second POST, then updates the same DID',async()=>{
  const p=await setup(),runtime=await loadRuntime(),file=join(p.directory,'publication.sqlite'),master=randomBytes(32);
  let store=new SqliteBlobStore(file),keys=new runtime.EncryptedKeyProvider(store);keys.unlock(master);
  const caller={callerId:'owner',tenantId:'lab'};
  let workflow=new runtime.DurableRegistrationWorkflow(keys,p.backend,async()=>true);
  try{
    const draft=await workflow.prepare(caller,{identityRef:'resource',description:{packageVersion:'1.0.0',description:'first'}});
    const before=p.services.requests.filter(r=>r.path==='/resources/register').length;
    p.services.dropResponse();await assert.rejects(workflow.submit(caller,draft.draftId),/publication_reconciliation_required/);
    keys.lock();store.close();store=new SqliteBlobStore(file);keys=new runtime.EncryptedKeyProvider(store);keys.unlock(master);
    workflow=new runtime.DurableRegistrationWorkflow(keys,p.backend,async()=>true);
    await assert.rejects(workflow.submit(caller,draft.draftId),/publication_reconciliation_required/);
    assert.equal((await workflow.inspect(caller,draft.draftId)).state,'registered');
    const recovered=await workflow.submit(caller,draft.draftId);
    assert.equal(recovered.resourceDid,draft.resourceDid);
    assert.equal(recovered.response.status,'recovered-from-discovery');
    const vc=JSON.parse(await readFile(join(recovered.materialDirectory,'registration-vc.json'),'utf8'));
    assert.equal(vc.credentialSubject.id,draft.resourceDid);
    assert.equal(p.services.requests.filter(r=>r.path==='/resources/register').length,before+1);
    await assert.rejects(workflow.inspect({callerId:'intruder'},draft.draftId),/publication_access_denied/);
    const updated=await workflow.prepare(caller,{identityRef:'resource',description:{packageVersion:'1.0.0.1',description:'metadata revision'}});
    assert.equal(updated.resourceDid,draft.resourceDid);await workflow.submit(caller,updated.draftId);
    assert.equal(p.services.records.get(draft.resourceDid).packageVersion,'1.0.0.1');
    const conflict=await workflow.prepare(caller,{identityRef:'resource',description:{packageVersion:'1.0.0.1',description:'changed again'}});
    await assert.rejects(workflow.submit(caller,conflict.draftId),/publication_rejected_before_acceptance/);
    assert.equal((await workflow.inspect(caller,conflict.draftId)).state,'rejected');
    const next=await workflow.prepare(caller,{identityRef:'resource',description:{packageVersion:'1.0.0.2',description:'approved revision'}});
    assert.equal(next.resourceDid,draft.resourceDid);await workflow.submit(caller,next.draftId);
    // Hash mismatch under the same DID/version must never reconcile as this candidate.
    const prepared=await p.backend.prepare('resource',{packageVersion:'1.0.0.3'});
    const attempt={resourceDid:draft.resourceDid,candidateDigest:await runtime.digestJson(prepared.candidate)};
    assert.equal((await p.backend.reconcile(attempt,prepared.candidate)).kind,'unknown');
  }finally{keys.lock();store.close();await p.close();}
});

test('PUB-03: expired approved proofs fail locally without a network submit',async()=>{
  const p=await setup();try{
    const prepared=await p.backend.prepare('resource',{packageVersion:'2.0.0'});
    prepared.candidate.submission.subjectControlProof.challenge.expiresAt='2000-01-01T00:00:00Z';
    const before=p.services.requests.length;
    await assert.rejects(p.backend.preflight(prepared.candidate),/registration_proof_expired/);
    await assert.rejects(p.backend.submit(prepared.candidate,'ignored'),/registration_proof_expired/);
    assert.equal(p.services.requests.length,before);
  }finally{await p.close();}
});

test('PUB-03: self-held credential recovery infers its own persisted controller without a controller ID override',async()=>{
  const p=await setup(),runtime=await loadRuntime();try{
    const identity=await p.sdk.createOanIdentityRecord({label:'recover-self',kind:'agent',resourceType:'skill',registrarDid:p.services.registrarDid,authorizedDomains:['technology.software_engineering']});
    const backend=p.community.createCommunityPublicationBackend({profile:p.services.profile,evidence:p.evidence,bindings:{self:{identityDir:p.identityDir,
      async prepare(){return {resourceIdentity:identity,controllerIdentity:identity,submission:p.sdk.createRegistrationSubmissionFromIdentity(identity,{packageVersion:'1.0.0'})};}}}});
    const prepared=await backend.prepare('self',{}),candidate=prepared.candidate;
    const attempt={resourceDid:identity.did,candidateDigest:await runtime.digestJson(candidate)};
    await backend.submit(candidate,'test');
    const before=p.services.requests.filter(r=>r.path==='/resources/register').length;
    const recovered=await backend.recoverResult(attempt,candidate);
    assert.equal(recovered.response.registrationCredential.credentialSubject.id,identity.did);
    assert.deepEqual(recovered.response.registrationCredential['@context'],[
      'https://www.w3.org/ns/credentials/v2','https://www.openagenet.xyz/ns/credentials',
    ]);
    assert.equal(typeof recovered.response.registrationCredential.validFrom,'string');
    assert.equal(recovered.response.registrationCredential.issuanceDate,undefined);
    assert.deepEqual({
      type:recovered.response.registrationCredential.proof.type,
      cryptosuite:recovered.response.registrationCredential.proof.cryptosuite,
      proofPurpose:recovered.response.registrationCredential.proof.proofPurpose,
    },{type:'DataIntegrityProof',cryptosuite:'eddsa-jcs-2022',proofPurpose:'assertionMethod'});
    assert.equal(p.services.requests.filter(r=>r.path==='/resources/register').length,before);
  }finally{await p.close();}
});

test('G1 material handoff imports actual DID/Identity/Registrar VC and Root package into the encrypted Runtime',async()=>{
  const p=await setup(),runtime=await loadRuntime(),store=new SqliteBlobStore(':memory:'),keys=new runtime.EncryptedKeyProvider(store);keys.unlock(randomBytes(32));
  try{
    const response=await p.client.registerResource(p.submission),resolved=await assertPublished(p,p.submission);
    const identity=(await loadIdentityStoreSnapshot(p.identityDir)).agents.find(r=>r.did===p.submission.resourceDid);
    const verifier=new runtime.PinnedRootEvidenceVerifier(p.services.anchor,new Date().toISOString(),60000,{registrar:p.services.registrar,requirePrivateVc:true});
    const vault=new runtime.LocalIdentityVault(keys,new runtime.MemoryAuditSink(),{verifier,rootDid:p.services.anchor.rootDid});
    const bundle={identity,didDocument:resolved.package.didDocument,registrationVc:response.registrationCredential,resourcePackage:resolved.package,
      sources:[{kind:'discovery',uri:p.services.endpoint+'/discovery/index/resources/'+encodeURIComponent(identity.did)}]};
    const caller={callerId:'host'};
    const lease=vault.issueImportLease(caller,'resource',await runtime.digestJson(bundle),new Date(Date.now()+60000).toISOString());
    const imported=await vault.importIdentity(caller,bundle,lease);
    assert.equal(imported.status,'registered');assert.equal(imported.did,identity.did);
    assert(!JSON.stringify(imported).includes('keyRef'));assert(!JSON.stringify(imported).includes('credentialSubject'));
    const bad=structuredClone(bundle);bad.registrationVc.issuer='wrong';
    const badLease=vault.issueImportLease(caller,'bad',await runtime.digestJson(bad),new Date(Date.now()+60000).toISOString());
    await assert.rejects(vault.importIdentity(caller,bad,badLease),/registration_evidence_invalid/);
    assert.equal((await vault.list()).length,1);
  }finally{keys.lock();store.close();await p.close();}
});
