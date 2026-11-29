// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { loadSdk } from '../../adapters/g2-common.mjs';

// Test-only Registrar/Discovery contract server. Never forwards to official services.
// It verifies the public wire and issues an explicitly local Root/Registrar snapshot.
export async function isolatedServices() {
  const sdk = await loadSdk();
  const root = await sdk.createOanIdentityRecord({label:'isolated-root',kind:'agent',resourceType:'skill'});
  const registrar = await sdk.createOanIdentityRecord({label:'isolated-registrar',kind:'agent',resourceType:'skill',did:'did:oan:RtAAn:HmxwA'+'1'.repeat(27)});
  const registrarCredentialMethod = `${registrar.did}#key-multikey`;
  const records = new Map(), credentials = new Map(), requests = [];
  let dropNextResponse = false;
  const hash = value => 'sha256:' + createHash('sha256').update(sdk.canonicalJson(value),'utf8').digest('hex');
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  function encode(bytes) {
    let n=BigInt('0x'+Buffer.from(bytes).toString('hex')), out='';
    while(n){out=alphabet[Number(n%58n)]+out;n/=58n;}
    for(const byte of bytes){if(byte!==0)break;out='1'+out;} return out;
  }
  function decode(value) {
    let n=0n; for(const c of value){assert(alphabet.includes(c));n=n*58n+BigInt(alphabet.indexOf(c));}
    let hex=n.toString(16);if(hex.length%2)hex='0'+hex;
    return Buffer.concat([Buffer.alloc(value.match(/^1*/)[0].length),Buffer.from(hex,'hex')]);
  }
  const proof = (identity, value) => ({type:'Ed25519Signature2020',verificationMethod:identity.verificationMethodId,
    creator:identity.verificationMethodId,proofPurpose:'assertionMethod',cryptoSuite:'ed25519-sha256',hashAlgorithm:'sha256',
    proofValue:'z'+encode(sign(null,Buffer.from(sdk.canonicalJson(value),'utf8'),createPrivateKey({key:identity.privateKeyJwk,format:'jwk'})))});
  function verifyChallenge(bundle, document) {
    const key=document.verificationMethod.find(m=>m.id===bundle.proof.verificationMethod);
    assert(key); assert(bundle.proof.proofValue.startsWith('z'));
    assert(verify(null,Buffer.from(sdk.canonicalJson(bundle.challenge),'utf8'),createPublicKey({key:key.publicKeyJwk,format:'jwk'}),decode(bundle.proof.proofValue.slice(1))));
    assert(Date.parse(bundle.challenge.expiresAt)>Date.now());
    assert.equal(bundle.challenge.registrarDid,registrar.did);
  }
  async function accept(body) {
    assert(!/privateKey|"d"\s*:/.test(JSON.stringify(body)));
    assert.equal(body.didDocument.id,body.resourceDid);
    assert.equal((await sdk.verifyPinnedDidDocument(body.didDocument,{expectedDid:body.resourceDid,
      publicKeyJwk:body.didDocument.verificationMethod[0].publicKeyJwk,documentLoader:async url=>url===body.resourceDid?
        {contextUrl:null,documentUrl:url,document:body.didDocument}:(await import('../../../oan-sdk-ts/dist/packages/protocol-types/src/index.js')).didOanDefaultDocumentLoader(url)})).valid,true);
    assert.equal(body.didDocumentHash,'sha256:'+await sdk.hashDidDocumentWithProof(body.didDocument));
    assert.equal(body.packageHash,'sha256:'+await sdk.hashRegistrationPackageBinding(body));
    verifyChallenge(body.subjectControlProof,body.didDocument);
    assert.equal(body.subjectControlProof.challenge.didDocumentHash,body.didDocumentHash);
    const controller=body.didDocument.oanMetadata.controllerDid;
    if(controller && controller!==body.resourceDid){
      const auth=body.controllerAuthorizationProof; assert(auth);
      assert(records.has(controller),'external controller must be registered in this isolated service');
      assert.equal(auth.controllerDidDocument.id,controller);
      assert.equal(sdk.canonicalJson(auth.controllerDidDocument),sdk.canonicalJson(records.get(controller).didDocument));
      verifyChallenge(auth,auth.controllerDidDocument);
      assert([controller,auth.challenge.verificationMethod].includes(auth.proof.creator));
      assert.equal(auth.challenge.resourceDid,body.resourceDid);
      assert.equal(auth.challenge.metadataHash,body.metadataHash);
      assert.equal(auth.challenge.didDocumentHash,body.didDocumentHash);
    }
    const m=body.didDocument.oanMetadata;
    const metadata=JSON.parse(JSON.stringify({resourceDid:body.resourceDid,resourceType:body.resourceType,subjectType:m.subjectType,
      publisherDid:m.publisherDid,subjectDid:body.resourceDid,name:body.metadata.name,description:body.metadata.description??'',
      capabilityTags:body.metadata.capabilityTags??[],authorizedDomains:m.authorizedDomains,protocolBindings:m.protocolBindings??[],
      services:body.didDocument.service??[],lifecycleState:body.metadata.lifecycleState??'active',packageVersion:body.packageVersion,
      packageHash:'',metadataHash:'',hashAlgorithm:body.hashAlgorithm,updatedAt:body.subjectControlProof.verifiedAt}));
    assert.equal(hash(metadata),body.metadataHash);
    const previous=records.get(body.resourceDid);
    if(previous?.packageVersion===body.packageVersion) return {error:'resource_version_conflict'};
    metadata.packageHash=body.packageHash;metadata.metadataHash=body.metadataHash;
    const claims={resourceDid:body.resourceDid,resourceType:body.resourceType,version:body.packageVersion,
      didDocumentHash:body.didDocumentHash,metadataHash:body.metadataHash,packageHash:body.packageHash,hashAlgorithm:body.hashAlgorithm,
      lifecycleState:metadata.lifecycleState,authorizedDomains:metadata.authorizedDomains};
    const pkg={...body,metadata,createdAt:new Date().toISOString(),rootProof:{rootDid:root.did,packageClaims:claims,proof:proof(root,claims)}};
    delete pkg.subjectControlProof;delete pkg.controllerAuthorizationProof;
    const validFrom=new Date().toISOString();
    const vc=await sdk.signVerifiableCredential({
      '@context':['https://www.w3.org/ns/credentials/v2','https://www.openagenet.xyz/ns/credentials'],
      id:`urn:oan:local-registration:${encode(Buffer.from(body.resourceDid,'utf8')).slice(0,32)}`,
      issuer:registrar.did,type:['VerifiableCredential','OANResourceRegistrationCredential'],validFrom,
      credentialSubject:{id:body.resourceDid,resourceType:body.resourceType,subjectType:m.subjectType,
        registrarDid:registrar.did,packageVersion:body.packageVersion,didDocumentHash:body.didDocumentHash,
        metadataHash:body.metadataHash,packageHash:body.packageHash,hashAlgorithm:'sha256',
        authorizedDomains:m.authorizedDomains??[],externalIdentifiers:m.externalIdentifiers??[],
        lifecycleState:body.metadata.lifecycleState??'active'},
      credentialStatus:{id:`${endpoint}/credentials/${encode(Buffer.from(body.resourceDid,'utf8')).slice(0,32)}/status`,
        type:'OANCredentialStatus',status:'active'},
      credentialSchema:{id:'https://www.openagenet.xyz/schemas/credentials/OANResourceRegistrationCredential.json',type:'JsonSchema'},
    },await sdk.createJwkOanSigner(registrarCredentialMethod,registrar.privateKeyJwk),validFrom);
    records.set(body.resourceDid,pkg);credentials.set(body.resourceDid,vc);
    return {status:'submitted',resourceDid:body.resourceDid,registrationCredential:vc};
  }
  const server=createServer(async(req,res)=>{
    const json=(value,status=200)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(value));};
    try{
      const url=new URL(req.url,'http://127.0.0.1');let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>1_000_000)throw new Error('body_limit');}
      const body=raw?JSON.parse(raw):undefined;
      requests.push({method:req.method,path:url.pathname});
      if(url.pathname==='/registrar/status')return json({registrarDid:registrar.did,status:'ok'});
      if(url.pathname==='/resources/register'){
        const result=await accept(body);if(result.error)return json({message:result.error},409);
        if(dropNextResponse){dropNextResponse=false;req.socket.destroy();return;}return json(result);
      }
      if(url.pathname==='/discovery/resources/query')return json({candidates:[...records.values()].map(p=>({resourceDid:p.resourceDid,resourceType:p.resourceType,version:p.packageVersion}))});
      if(url.pathname.startsWith('/discovery/index/resources/')){const did=decodeURIComponent(url.pathname.split('/').at(-1));return json({resourceDid:did,package:records.get(did)??null});}
      if(url.pathname.endsWith('/registration-credential')){
        const did=body.challenge.resourceDid,pkg=records.get(did),owner=pkg.didDocument.oanMetadata.controllerDid??did;
        assert.equal(body.challenge.controllerDid,owner);assert.equal(body.challenge.aud,registrar.did);
        assert.equal(body.challenge.path,url.pathname);assert.equal(body.challenge.method,'POST');
        assert.equal(body.challenge.purpose,'registration-credential-query');
        assert(Math.abs(Date.parse(body.challenge.requestTimestamp)-Date.now())<60000);
        const document=records.get(owner).didDocument,key=document.verificationMethod.find(m=>m.id===body.proof.verificationMethod);
        assert(key);assert.equal(sdk.canonicalJson(body.controllerDidDocument),sdk.canonicalJson(document));
        assert(verify(null,Buffer.from(sdk.canonicalJson(body.challenge),'utf8'),createPublicKey({key:key.publicKeyJwk,format:'jwk'}),decode(body.proof.proofValue.slice(1))));
        return json({resourceDid:did,controllerDid:owner,registrationCredential:credentials.get(did)});
      }
      if(url.pathname.startsWith('/resources/')){const did=decodeURIComponent(url.pathname.split('/').at(-1));return json(records.get(did)??null);}
      if(url.pathname==='/discovery/status')return json({status:'ok'});
      if(url.pathname==='/discovery/visibility')return json({visible:[...records.keys()]});
      return json({message:'not_found'},404);
    }catch{return json({message:'isolated_contract_rejected'},400);}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const endpoint='http://127.0.0.1:'+server.address().port;
  return {endpoint,registrarDid:registrar.did,records,requests,anchor:{rootDid:root.did,verificationMethod:root.verificationMethodId,publicKeyJwk:root.publicKeyJwk},
    registrar:{did:registrar.did,verificationMethod:registrarCredentialMethod,didDocument:registrar.didDocument},
    dropResponse(){dropNextResponse=true;},
    profile:{nodeSelectionMode:'custom-only',registrarEndpoint:endpoint,discoveryEndpoint:endpoint,registrarDid:registrar.did,retryPolicy:{maxAttempts:1,delayMs:0}},
    async close(){await new Promise((resolve,reject)=>{server.close(e=>e?reject(e):resolve());server.closeAllConnections();});}};
}
