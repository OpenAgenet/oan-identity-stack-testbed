// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import express from 'express';
import {createServer} from 'node:http';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {ClientFactory} from '@a2a-js/sdk/client';
import {SendMessageRequest,Task,Role} from '@a2a-js/sdk';
import {createHost,runtime,caller} from './g3-g4-host.mjs';
import {createA2aApp} from '../dist/src/agents/a2a.js';
import {faultsForLevel} from '../dist/src/integration/runner.js';
import {packageVersion} from './g2-common.mjs';
import {OanSkill} from '../../oan-community-skill/dist/index.js';

export async function worker(config){
  const path=join(config.directory,'worker.json');await writeFile(path,JSON.stringify(config),'utf8');
  const child=fork(new URL('./g3-g4-worker.mjs',import.meta.url),[path],{stdio:['pipe','pipe','pipe','ipc'],serialization:'json'});
  let seq=0;const pending=new Map();let readyResolve,readyReject;
  const ready=new Promise((ok,fail)=>{readyResolve=ok;readyReject=fail;});
  const timer=setTimeout(()=>readyReject(new Error('worker_start_timeout')),15000);
  child.stderr.on('data',()=>{}); // No key/path/error text is copied into reports.
  child.on('message',m=>{if(m.ready){clearTimeout(timer);readyResolve(m);}else{const p=pending.get(m.id);if(p){clearTimeout(p.timer);pending.delete(m.id);m.error?p.fail(new Error(m.error)):p.ok(m.result);}}});
  child.on('exit',()=>{clearTimeout(timer);readyReject(new Error('worker_exit'));for(const p of pending.values()){clearTimeout(p.timer);p.fail(new Error('worker_exit'));}pending.clear();});
  const call=(op,params={})=>new Promise((ok,fail)=>{const id=++seq,timer=setTimeout(()=>{pending.delete(id);fail(new Error('control_timeout'));},10000);pending.set(id,{ok,fail,timer});child.send({id,op,...params});});
  const state=await ready.catch(error=>{child.kill();throw error;});
  let client;
  if(config.mode==='tools' || config.mode==='stdio'){
    // Official SDK transport over fork pipes retains an authenticated private IPC control channel.
    const {ReadBuffer,serializeMessage}=await import('@modelcontextprotocol/sdk/shared/stdio.js');
    const buffer=new ReadBuffer();
    const transport={async start(){child.stdout.on('data',data=>{buffer.append(data);let message;while((message=buffer.readMessage())!==null)transport.onmessage?.(message);});},
      async send(message){child.stdin.write(serializeMessage(message));},async close(){child.stdin.end();},onmessage:undefined};
    client=new Client({name:'g3-g4-caller',version:'0.1.0'});await client.connect(transport);
  }else{
    client=new Client({name:'g4-http-caller',version:'0.1.0'});await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${state.port}/mcp`)));
  }
  const tool=async(name,input)=>{
    const result=await client.callTool({name,arguments:input});if(result.isError)throw new Error('tool_rejected');return result.structuredContent?.data??JSON.parse(result.content[0].text);
  };
  return {client,tool,call,async close(){await call('close').catch(()=>{});await client?.close().catch(()=>{});child.kill();}};
}

export async function handshake(a,b,fault='none',allowPending=false){
  const hello=await a('begin');const message=structuredClone(hello.outgoing);
  if(fault==='wrong-audience')message.body.responderDid=message.body.initiatorDid;
  if(fault==='wrong-identity')message.body.initiatorDid=message.body.responderDid;
  if(fault==='wrong-purpose')message.body.verificationPurpose='business-signing';
  if(fault==='expired')message.body.expiresAt=new Date(0).toISOString();
  if(fault==='reflection')return a('advance',{sessionRef:hello.sessionRef,message});
  const server=await b('accept',{message});
  if(fault==='replay')return b('accept',{message});
  const client=await a('advance',{sessionRef:hello.sessionRef,message:server.outgoing});
  const confirmation=await b('advance',{sessionRef:hello.sessionRef,message:client.outgoing});
  if(fault==='missing-confirmation'){
    const status=await a('inspect',{sessionRef:hello.sessionRef});assert.equal(status.state,'pending');
    if(allowPending)return {id:hello.sessionRef,states:[status,confirmation.status]};
    throw new Error('session_not_authenticated');
  }
  await a('advance',{sessionRef:hello.sessionRef,message:confirmation.outgoing});
  const states=await Promise.all([a('inspect',{sessionRef:hello.sessionRef}),b('inspect',{sessionRef:hello.sessionRef})]);
  assert(states.every(s=>s.state==='completed' && s.peerConfirmation==='verified'));
  return {id:hello.sessionRef,states};
}
const localCall=h=>(action,args={})=>h.tools.call('identity.verification.'+action,{...(['begin','accept'].includes(action)?{input:h.input}:{}),...args});

export async function synchronousAdapter(kind,skill=false){
  let context,a,b,remote,http,dispatch,boundary,config,client;
  const protocol=kind.startsWith('mcp')?'mcp':kind==='a2a'?'a2a':'http';
  const field=protocol==='mcp'?'_meta':'metadata';
  // Native SDK codecs deliberately normalize defaults before hashing on both sides.
  const codec=o=>o;
  return {contractVersion:1,ownsFixture:true,
    async capabilities(){return {levels:['L2'],faults:faultsForLevel('L2'),components:[{name:'oan-identity-runtime',version:await packageVersion('oan-identity-runtime')},{name:protocol,version:protocol==='a2a'?'1.3.0':protocol==='mcp'?'1.32.1':'oan-http-envelope-v1'}]};},
    async setup(c){
      context=c;const manifest=JSON.parse(await readFile('config/oan-identities.json','utf8'));
      const names=Object.entries(manifest.resources);const name=names.find(([,v])=>v.did===c.topology.actors.caller.did)?.[0],peerName=names.find(([,v])=>v.did===c.topology.actors.resource.did)?.[0];
      config={directory:c.directory,name,peerName,protocol,protocolVersion:protocol==='mcp'?'2025-11-25':protocol==='a2a'?'1.0':'oan-http-envelope-v1',
        serviceRef:c.topology.actors.resource.did+'#g4-'+protocol,operation:protocol==='mcp'?'tools/call:record':protocol==='a2a'?'SendMessage':'POST /record',
        descriptorDigest:await runtime.digestJson({profile:protocol,version:1,operation:'record',labOverride:'isolated-loopback'})};
      a=await createHost(config);boundary=protocol==='a2a'?runtime.createA2aBoundary(a.endpoint,caller):new runtime.NativeSynchronousBoundary(a.endpoint,caller,field,codec);
      const reverse={...config,name:peerName,peerName:name,ledger:c.ledger};
      if(protocol==='mcp'){
        remote=await worker({...reverse,mode:kind==='mcp-stdio'?'stdio':'http'});
        const descriptor=await remote.client.listTools();config.descriptorDigest=await runtime.digestJson(descriptor);
        await remote.call('descriptor',{digest:config.descriptorDigest});
        a.close();a=await createHost(config);boundary=new runtime.NativeSynchronousBoundary(a.endpoint,caller,field,codec);
        dispatch=async actual=>remote.client.callTool(actual);
      }else{
        b=await createHost(reverse);let receiver=protocol==='a2a'?runtime.createA2aBoundary(b.endpoint,caller):new runtime.NativeSynchronousBoundary(b.endpoint,caller,field,codec);
        if(protocol==='a2a'){
          http=createServer();http.listen(0,'127.0.0.1');await new Promise(ok=>http.once('listening',ok));
          const app=createA2aApp({instance:'g4-a2a',publicUrl:`http://127.0.0.1:${http.address().port}/`,ledger:c.ledger,
            protectHandler:handler=>runtime.protectA2aHandler(handler,{handle:(...args)=>receiver.handle(...args)})});
          http.on('request',app);
          client=await new ClientFactory().createFromUrl(`http://127.0.0.1:${http.address().port}`);
          const card=await (await fetch(`http://127.0.0.1:${http.address().port}/.well-known/agent-card.json`)).json();
          config.descriptorDigest=await runtime.digestJson(card);
          a.close();b.close();a=await createHost(config);b=await createHost({...reverse,descriptorDigest:config.descriptorDigest});
          boundary=runtime.createA2aBoundary(a.endpoint,caller);receiver=runtime.createA2aBoundary(b.endpoint,caller);
          dispatch=async actual=>Task.toJSON(await client.sendMessage(SendMessageRequest.fromJSON(actual)));
        }else{
          const app=express();app.use(express.json({limit:'128kb'}));
          app.post('/record',async(req,res)=>{try{
            const result=await receiver.handle(req.body,async actual=>{
              if(actual.method!=='POST' || actual.target!=='/record')throw new Error('http_binding_invalid');
              const payload=JSON.parse(Buffer.from(actual.bodyBase64,'base64').toString('utf8'));
              const {appendFile}=await import('node:fs/promises');await appendFile(c.ledger,JSON.stringify({value:payload.value})+'\n','utf8');
              return {status:200,headers:[['content-type','application/json']],bodyBase64:Buffer.from(JSON.stringify({recorded:payload.value})).toString('base64')};
            });res.json(result);
          }catch{res.status(403).json({error:'protected_request_rejected'});}});
          http=app.listen(0,'127.0.0.1');await new Promise(ok=>http.once('listening',ok));
          dispatch=async actual=>{const r=await fetch(`http://127.0.0.1:${http.address().port}/record`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(actual),signal:AbortSignal.timeout(5000)});if(!r.ok)throw new Error('protected_request_rejected');return r.json();};
        }
      }
    },
    async exercise(input){
      const ac=localCall(a),bc=remote?(action,args={})=>remote.call('call',{name:'identity.verification.'+action,input:{...(['begin','accept'].includes(action)?{input:{...a.input,peerDid:a.did}}:{}),...args}}):localCall(b);
      try{
        const session=await handshake(ac,bc,['wrong-purpose','missing-confirmation','reflection'].includes(input.fault)?input.fault:'none',true);
        if(['invalid-evidence','unknown-status','controller-substitution'].includes(input.fault)){if(remote)await remote.call('fault',{fault:input.fault});else b.setFault(input.fault);}
        const payload=protocol==='mcp'?{name:'record',arguments:{value:input.value}}:protocol==='a2a'?runtime.a2aRequestObject({message:{messageId:randomUUID(),role:'ROLE_USER',parts:[{text:'record:'+input.value}]},configuration:{returnImmediately:false}}):runtime.httpRequestObject({method:'POST',target:'/record',headers:[['content-type','application/json']],body:Buffer.from(JSON.stringify({value:input.value}))});
        if(input.fault==='none'){
          let result;
          if(skill){
            const host=new runtime.RuntimeToolHost({caller,directory:new runtime.ResourceDirectory(),verification:a.workflow,invocation:{async execute(c,args){assert.equal(args.routeRef,'lab-record');return boundary.call(args.sessionRef,input.requestId,args.payload,dispatch);}}});
            const s=new OanSkill({},{identityBackend:{capabilities:{contractVersion:1,profile:'oan-session-v1',workflow:true,requiresSidecar:false,businessProtection:true},call:(...args)=>host.call(...args)}});
            const response=await s.protectedCall({routeRef:'lab-record',sessionRef:session.id,payload});assert.equal(response.ok,true);result=response.data;
          }else result=await boundary.call(session.id,input.requestId,payload,dispatch);
          assert(result);
          return {outcome:'accepted',trustedResult:true,evidenceRefs:['pinned-root:verified','native-handler:protected','session:both-confirmed'],verification:{localDid:a.did,peerDid:a.peerDid,registrationTrust:'verified',mutual:true,confirmations:{caller:'confirmed',resource:'confirmed'},requestBound:true,responseBound:true,authorized:true,replayChecked:true}};
        }
        if(input.fault==='unauthorized-operation'){if(remote)await remote.call('deny',{value:true});else b.deny(true);}
        const request=await a.endpoint.prepare(caller,session.id,input.requestId,payload),actual=runtime.attachOanMetadata(payload,field,request);
        if(input.fault==='tampered-request'){if(protocol==='mcp')actual.arguments.value+='-tampered';else if(protocol==='a2a')actual.message.parts[0].text+='-tampered';else actual.bodyBase64=Buffer.from('{"value":"tampered"}').toString('base64');}
        if(input.fault==='wrong-audience')actual[field][runtime.OAN_SECURITY_METADATA].context.audienceDid=a.did;
        if(input.fault==='wrong-identity')actual[field][runtime.OAN_SECURITY_METADATA].context.senderDid=a.peerDid;
        if(input.fault==='expired')actual[field][runtime.OAN_SECURITY_METADATA].context.expiresAt=new Date(0).toISOString();
        if(input.fault==='bypass' || input.fault==='forged-principal'){
          delete actual[field];if(input.fault==='forged-principal')actual.metadata={'x-oan-verified-did':a.did};
        }
        let response=await dispatch(actual);
        if(input.fault==='replay')response=await dispatch(actual);
        if(input.fault==='tampered-response'){const d=runtime.detachOanMetadata(codec(response),field);d.object.tampered=true;await a.endpoint.acceptResponse(caller,request,{message:d.message,result:d.object});}
        else {const d=runtime.detachOanMetadata(codec(response),field);await a.endpoint.acceptResponse(caller,request,{message:d.message,result:d.object});}
        throw new Error('fault_was_accepted');
      }catch(error){if(input.fault==='none' || error.message==='fault_was_accepted')throw error;return {outcome:'rejected',trustedResult:false,errorCode:'component_rejected'};}
      finally{a.setFault('none');if(remote){await remote.call('fault',{fault:'none'});await remote.call('deny',{value:false});}else{b.setFault('none');b.deny(false);}}
    },
    async close(){await remote?.close();http?.closeAllConnections();if(http)await new Promise(ok=>http.close(ok));a?.close();b?.close();}
  };
}
