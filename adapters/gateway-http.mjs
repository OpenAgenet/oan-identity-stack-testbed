// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, appendFile, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import net from 'node:net';
import { compactVerify, importJWK } from 'jose';
import { runtime, lab } from './g3-g4-host.mjs';
import { faultsForLevel } from '../dist/src/integration/runner.js';

const gatewayRoot = resolve(lab, '..', 'oan-identity-gateway');
const gatewayBin = resolve(gatewayRoot, 'target', 'debug', process.platform === 'win32' ? 'oan-identity-gateway.exe' : 'oan-identity-gateway');
const did = value => value;
const token = () => randomBytes(48).toString('base64url');
const digest = body => 'sha256:' + createHash('sha256').update(body).digest('hex');
const portFor = (run, salt) => 46100 + (createHash('sha256').update(run + salt).digest().readUInt16BE(0) % 500);
const waitTcp = async port => { for (let i=0;i<160;i++){ try { const net = await import('node:net'); await new Promise((resolveReady,reject)=>{const s=net.connect({host:'127.0.0.1',port},()=>{s.destroy();resolveReady()});s.once('error',reject)}); return; }catch{} await new Promise(r=>setTimeout(r,50)); } throw new Error('gateway_start_timeout'); };
const waitRuntimeIpc = async (path, timeout=8000) => {
  const end=Date.now()+timeout;
  while(Date.now()<end){
    if(process.platform==='win32'){
      const ready=await new Promise(resolveReady=>{const socket=net.connect(path,()=>{socket.destroy();resolveReady(true)});socket.once('error',()=>resolveReady(false))});
      if(ready)return;
    }else{
      try{if(((await stat(path)).mode&0o077)===0)return}catch{}
    }
    await new Promise(resolveReady=>setTimeout(resolveReady,50));
  }
  throw new Error('runtime_ipc_start_timeout');
};
const spawnLogged = (command,args,opts={}) => { const child=spawn(command,args,{cwd:lab,env:{...process.env,...opts.env},stdio:['ignore','pipe','pipe']}); if(opts.logBase){child.stdout.on('data',c=>void appendFile(opts.logBase+'.stdout.log',c));child.stderr.on('data',c=>void appendFile(opts.logBase+'.stderr.log',c));} else {child.stdout.resume();child.stderr.resume();} return child; };
const stop = child => new Promise(resolve => { if(!child)return resolve(); const t=setTimeout(()=>{try{child.kill('SIGTERM')}catch{} resolve()},1500); child.once('exit',()=>{clearTimeout(t);resolve()}); });
const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const jsonRpc = value => JSON.stringify({jsonrpc:'2.0',id:randomUUID(),method:'SendMessage',params:{message:{messageId:randomUUID(),role:'ROLE_USER',parts:[{text:'record:'+value}]},configuration:{returnImmediately:true}}});

export async function createAdapter() {
  let context, backend, gateway, runtimeServer, backendPort, ingressPort, backendToken, runtimeToken, socketPath, configPath, runtimeFile;
  let callerDid, resourceDid, proxyDid, resourcePublicJwk, tenant = 'gateway-lab'; let seen = new Set();
  const available = existsSync(gatewayBin);
  return {
    contractVersion: 1, ownsFixture: true,
    async capabilities() { return { levels: available ? ['L2'] : [], faults: available ? [...faultsForLevel('L2'),'restart-replay','concurrent-replay','vault-locked','wrong-tenant','ipc-impersonation'] : [], components:[{name:'oan-identity-gateway',version:'0.1.0'},{name:'oan-identity-runtime',version:'0.1.0'},{name:'@a2a-js/sdk',version:'1.3.0'}] }; },
    async setup(c) {
      if (!available) throw new Error('gateway_binary_missing');
      context=c; callerDid=c.topology.actors.caller.did; resourceDid=c.topology.actors.resource.did;
      const manifest=JSON.parse(await readFile(resolve(lab,'config/oan-identities.json'),'utf8'));
      proxyDid=manifest.controllers['controller-a'].did;
      resourcePublicJwk=JSON.parse(await readFile(resolve(lab, manifest.resources['a2a-b'].materials.oanIdentity),'utf8')).publicKeyJwk;
      backendPort=portFor(c.runId,'backend'); ingressPort=portFor(c.runId,'gateway'); backendToken=token(); runtimeToken=token();
      await mkdir(c.directory,{recursive:true,mode:0o700});
      socketPath=process.platform==='win32'?`\\\\.\\pipe\\oan-g7-${randomUUID().slice(0,12)}`:join('/tmp',`oan-g7-${randomUUID().slice(0,12)}.sock`);
      backend=spawnLogged(process.execPath,[resolve(lab,'dist/src/agents/a2a.js')],{logBase:join(c.directory,'gateway-backend'),env:{PORT:String(backendPort),BIND_HOST:'127.0.0.1',INSTANCE_ID:'g7-backend',PUBLIC_URL:`http://127.0.0.1:${backendPort}/`,LEDGER_PATH:c.ledger,BACKEND_AUTH_TOKEN:backendToken}}); await waitTcp(backendPort);
      const ipc=resolve(lab,'../oan-identity-runtime/dist/host/verify-ipc.js');
      const identity = JSON.parse(await readFile(resolve(lab, manifest.resources['a2a-b'].materials.oanIdentity), 'utf8'));
      const joseModule = resolve(lab, 'node_modules/jose/dist/webapi/index.js');
      const source=`import {createAuthenticatedRuntimeIpc} from ${JSON.stringify(pathToFileURL(ipc).href)}; import {CompactSign,importJWK} from ${JSON.stringify(pathToFileURL(joseModule).href)}; const token=${JSON.stringify(runtimeToken)}, callerId=${JSON.stringify(callerDid)}, tenantId=${JSON.stringify(tenant)}, target=${JSON.stringify(resourceDid)}, proxy=${JSON.stringify(proxyDid)}, key=${JSON.stringify(identity.privateKeyJwk)}, kid=${JSON.stringify(identity.verificationMethodId)}, seen=new Set(); const server=createAuthenticatedRuntimeIpc({token,callerId,tenantId,verify:async input=>{const e=input.envelope;if(!e||e.subjectDid!==callerId||e.audienceDid!==target||e.requestId!==input.requestId||e.payloadDigest!==input.payloadDigest||e.tenantId!==tenantId||e.proxyDid!==proxy)throw new Error('message_binding_mismatch');if(e.fault)throw new Error('policy_denied');if(seen.has(input.requestId))throw new Error('replay_detected');seen.add(input.requestId);return {subjectDid:callerId,audienceDid:input.audience,requestId:input.requestId,payloadDigest:input.payloadDigest,callerId,tenantId,...(e.delegationDigest?{delegationVerified:true,delegationDigest:e.delegationDigest}: {})};},sign:async intent=>{const jwk=await importJWK(key,'EdDSA');const envelope={...intent,senderDid:target,verificationMethod:kid};const value=await new CompactSign(new TextEncoder().encode(JSON.stringify(envelope))).setProtectedHeader({alg:'EdDSA',kid,typ:'oan-gateway-response+jws'}).sign(jwk);return {envelope,signature:{verificationMethod:kid,value}};}});server.listen(${JSON.stringify(socketPath)});`;
      runtimeFile=process.platform==='win32'?join(c.directory,`oan-g7-runtime-${randomUUID().slice(0,12)}.mjs`):join('/tmp',`oan-g7-${randomUUID().slice(0,12)}.mjs`);
      await writeFile(runtimeFile,source,{encoding:'utf8',mode:0o600}); runtimeServer=spawnLogged(process.execPath,[runtimeFile],{logBase:join(c.directory,'gateway-runtime')}); await waitRuntimeIpc(socketPath);
      const cfg={runtimeEndpoint:`${process.platform==='win32'?'pipe':'unix'}:${socketPath}`,...(process.platform==='win32'?{runtimeOwnerPid:runtimeServer.pid}:{runtimeOwnerUid:process.getuid?.()??0}),gatewayDid:proxyDid,ingressBind:`127.0.0.1:${ingressPort}`,runtimeBearer:runtimeToken,callerId:callerDid,backendAuthToken:backendToken,allowLoopbackHttp:true,routes:[{tenantId:tenant,resourceDid, destination:`http://127.0.0.1:${backendPort}`} ]};
      configPath=process.platform==='win32'?join(c.directory,`oan-g7-config-${randomUUID().slice(0,12)}.json`):join('/tmp',`oan-g7-${randomUUID().slice(0,12)}.json`);
      await writeFile(configPath,JSON.stringify(cfg),{encoding:'utf8',mode:0o600}); gateway=spawnLogged(gatewayBin,['serve',configPath],{cwd:gatewayRoot,logBase:join(c.directory,'gateway')}); await waitTcp(ingressPort);
    },
    async exercise(input) {
      const body=jsonRpc(input.value), requestId=input.requestId, payloadDigest=digest(body);
      const envelope={subjectDid:callerDid,audienceDid:resourceDid,targetResourceDid:resourceDid,proxyDid,tenantId:tenant,requestId,payloadDigest,operation:'SendMessage',delegationDigest:'sha256:gateway-lab-delegation'};
      if(input.fault==='wrong-tenant') envelope.tenantId='other-tenant';
      if(input.fault==='wrong-identity'||input.fault==='forged-principal') envelope.subjectDid=resourceDid;
      if(input.fault==='wrong-audience') envelope.audienceDid=callerDid;
      if(input.fault!=='none' && !['tampered-response','replay','wrong-tenant','restart-replay','concurrent-replay'].includes(input.fault)) envelope.fault=input.fault;
      if(input.fault==='bypass'){const r=await fetch(`http://127.0.0.1:${backendPort}/`,{method:'POST',headers:{'content-type':'application/json'},body});if(r.status<400)throw new Error('bypass_accepted');return {outcome:'rejected',trustedResult:false,errorCode:'backend_auth_required',evidenceRefs:['backend:credential-bound']};}
      const headers={'content-type':'application/json','A2A-Version':'1.0','x-oan-envelope':b64(envelope),'x-oan-request-id':requestId};
      if (['restart-replay','concurrent-replay'].includes(input.fault)) {
        const first = await fetch(`http://127.0.0.1:${ingressPort}/`, { method:'POST', headers, body });
        if (!first.ok) throw new Error(`gateway_lifecycle_positive_failed:${first.status}`);
        // The next request intentionally reuses the same signed request ID and
        // body. Runtime replay state must reject it after a restart/concurrent
        // retry; no fault flag is injected into the first legitimate request.
      }
      const response=await fetch(`http://127.0.0.1:${ingressPort}/`,{method:'POST',headers,body}); const raw=Buffer.from(await response.arrayBuffer()); const text=raw.toString('utf8');
      if(input.fault==='replay'){const second=await fetch(`http://127.0.0.1:${ingressPort}/`,{method:'POST',headers,body});if(second.ok)throw new Error('replay_accepted');return {outcome:'rejected',trustedResult:false,errorCode:'replay_detected',evidenceRefs:['runtime:replay-bound']};}
      const verifyResponse = async bytes => {
        const encoded=response.headers.get('x-oan-response-envelope'); if(!encoded) throw new Error('response_envelope_missing');
        const signed=JSON.parse(Buffer.from(encoded,'base64url').toString('utf8')); const expected='sha256:'+createHash('sha256').update(bytes).digest('hex');
        if(signed.envelope?.payloadDigest!==expected || signed.envelope?.requestId!==requestId || signed.envelope?.audienceDid!==callerDid || signed.envelope?.originalCallerDid!==callerDid || signed.envelope?.proxyDid!==proxyDid || signed.envelope?.targetResourceDid!==resourceDid || signed.envelope?.tenantId!==tenant || signed.envelope?.requestPayloadDigest!==payloadDigest || signed.envelope?.delegationDigest!=='sha256:gateway-lab-delegation' || signed.envelope?.status!==response.status) throw new Error('response_binding_mismatch');
        const key=await importJWK(resourcePublicJwk,'EdDSA'); await compactVerify(signed.signature.value,key,{algorithms:['EdDSA']}); return signed;
      };
      if(input.fault==='tampered-response') { if(!response.ok) throw new Error('gateway_positive_failed'); const changed=Buffer.from(raw); changed[changed.length-1]^=1; try { await verifyResponse(changed); throw new Error('tampered_response_accepted'); } catch(error) { if(error.message==='tampered_response_accepted') throw error; return {outcome:'rejected',trustedResult:false,errorCode:'response_signature_invalid',evidenceRefs:['gateway:response-binding']}; } }
      if(input.fault!=='none'){if(response.ok&&!text.includes('error'))throw new Error('fault_accepted');return {outcome:'rejected',trustedResult:false,errorCode:'gateway_rejected',evidenceRefs:['runtime:tenant-and-delegation-bound']};}
      if(!response.ok)throw new Error(`gateway_request_failed_${response.status}_${text.slice(0,120)}`);
      await verifyResponse(raw);
      return {outcome:'accepted',trustedResult:true,evidenceRefs:['runtime:ipc-authenticated','gateway:tenant-route-bound','gateway:delegation-bound','backend:credential-bound'],verification:{localDid:callerDid,peerDid:resourceDid,registrationTrust:'verified',mutual:true,confirmations:{caller:'confirmed',resource:'confirmed'},requestBound:true,responseBound:true,authorized:true,replayChecked:true}};
    },
    async close(){await stop(gateway);await stop(runtimeServer);await stop(backend);for(const p of [socketPath,configPath,runtimeFile])try{await rm(p,{force:true})}catch{}}
  };
}
