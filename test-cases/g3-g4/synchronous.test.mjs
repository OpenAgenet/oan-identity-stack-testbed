// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {writeFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {createHost,runtime,caller} from '../../adapters/g3-g4-host.mjs';
import {handshake,worker} from '../../adapters/g3-g4-common.mjs';
const config=async directory=>({directory,name:'a2a-a',peerName:'mcp',protocol:'mcp',protocolVersion:'2025-11-25',serviceRef:'did:oan:HmxwA:VpDHtorB7AnX1eec6tDu5Y6oDyhsDRbP#g4-special',operation:'tools/call:record',descriptorDigest:await runtime.digestJson({tools:['record']})});
const call=h=>(action,args={})=>h.tools.call('session.'+action,{...(['begin','accept'].includes(action)?{input:h.input}:{}),...args});

test('TOOL-01 Runtime CLI begins and inspects the same durable workflow without loading a Skill',async()=>{
  const d=await mkdtemp(join(tmpdir(),'oan-cli-session-'));try{
    const cfg=await config(d),configPath=join(d,'host.json'),inputPath=join(d,'input.json');
    await writeFile(configPath,JSON.stringify(cfg),'utf8');
    const input={identityRef:'resource',peerDid:'did:oan:HmxwA:VpDHtorB7AnX1eec6tDu5Y6oDyhsDRbP',purpose:'mutual-identity',scope:'integration',profile:'oan-session-v1',protocol:cfg.protocol,protocolVersion:cfg.protocolVersion,serviceRef:cfg.serviceRef};
    await writeFile(inputPath,JSON.stringify({input}),'utf8');
    const run=tool=>promisify(execFile)(process.execPath,[fileURLToPath(new URL('../../../oan-identity-runtime/dist/cli.js',import.meta.url)),'call','--host',fileURLToPath(new URL('../../adapters/skill-host.mjs',import.meta.url)),'--tool',tool,'--input',inputPath],{env:{...process.env,OAN_LAB_IDENTITY_CONFIG:configPath}});
    const started=JSON.parse((await run('session.begin')).stdout);assert.equal(started.outgoing.kind,'client-hello');
    await writeFile(inputPath,JSON.stringify({sessionRef:started.sessionRef}),'utf8');
    const inspected=JSON.parse((await run('session.inspect')).stdout);assert.equal(inspected.state,'pending');assert.deepEqual(inspected.outgoing,started.outgoing);
  }finally{await rm(d,{recursive:true,force:true});}
});

test('SES-02/03 actual encrypted disk reopen preserves transcript, final resend and changed evidence invalidates it',async()=>{
  const d=await mkdtemp(join(tmpdir(),'oan-g3-')),cfg=await config(d);let a,b;
  try{
    a=await createHost(cfg);b=await createHost({...cfg,name:'mcp',peerName:'a2a-a'});
    const hello=await call(a)('begin');a.close();a=await createHost(cfg);
    assert.deepEqual((await call(a)('inspect',{sessionRef:hello.sessionRef})).outgoing,hello.outgoing);
    const proof=await call(b)('accept',{message:hello.outgoing});b.close();b=await createHost({...cfg,name:'mcp',peerName:'a2a-a'});
    const cp=await call(a)('advance',{sessionRef:hello.sessionRef,message:proof.outgoing});
    const cf=await call(b)('advance',{sessionRef:hello.sessionRef,message:cp.outgoing});
    a.close();b.close();a=await createHost(cfg);b=await createHost({...cfg,name:'mcp',peerName:'a2a-a'});
    assert.equal((await call(a)('inspect',{sessionRef:hello.sessionRef})).state,'pending');
    const resend=await call(b)('advance',{sessionRef:hello.sessionRef,message:cp.outgoing});assert.deepEqual(resend.outgoing,cf.outgoing);
    await call(a)('advance',{sessionRef:hello.sessionRef,message:resend.outgoing});
    await call(a)('advance',{sessionRef:hello.sessionRef,message:resend.outgoing});
    assert.equal((await call(a)('inspect',{sessionRef:hello.sessionRef})).state,'completed');
    a.setFault('controller-substitution');await assert.rejects(call(a)('inspect',{sessionRef:hello.sessionRef}));
  }finally{a?.close();b?.close();await rm(d,{recursive:true,force:true});}
});

test('L2 operation reservation survives two concurrent envelopes and receiver restart with a new nonce',async()=>{
  const d=await mkdtemp(join(tmpdir(),'oan-operation-')),cfg=await config(d);let a,b,effects=0;
  try{
    a=await createHost(cfg);b=await createHost({...cfg,name:'mcp',peerName:'a2a-a'});
    const session=await handshake(call(a),call(b)),payload={name:'record',arguments:{value:'one'}};
    const requests=await Promise.all([a.endpoint.prepare(caller,session.id,'stable',payload),a.endpoint.prepare(caller,session.id,'stable',payload)]);
    const outcomes=await Promise.allSettled(requests.map(request=>b.endpoint.receive(caller,request,payload,async()=>{effects++;return {content:[]};})));
    assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);assert.equal(effects,1);
    b.close();b=await createHost({...cfg,name:'mcp',peerName:'a2a-a'});
    const next=await a.endpoint.prepare(caller,session.id,'stable',payload);
    await assert.rejects(b.endpoint.receive(caller,next,payload,async()=>{effects++;return {};}),/operation_already_submitted/);
    const changed={name:'record',arguments:{value:'changed'}},conflict=await a.endpoint.prepare(caller,session.id,'stable',changed);
    await assert.rejects(b.endpoint.receive(caller,conflict,changed,async()=>{effects++;return {};}),/operation_id_conflict/);
    assert.equal((await b.endpoint.inspect(caller,'stable')).state,'completed');assert.equal(effects,1);
  }finally{a?.close();b?.close();await rm(d,{recursive:true,force:true});}
});

for(const mode of ['stdio','http'])test(`INT-01/L2-02/05 ${mode}: SDK native error, invalid nonce reuse, lost response and restart replay`,async()=>{
  const d=await mkdtemp(join(tmpdir(),'oan-g4-')),cfg=await config(d),ledger=join(d,'ledger.jsonl');let a,b;
  try{
    a=await createHost(cfg);b=await worker({...cfg,name:'mcp',peerName:'a2a-a',mode,ledger});
    const remote=(action,args={})=>b.call('call',{name:'session.'+action,input:{...(['begin','accept'].includes(action)?{input:{...a.input,peerDid:a.did}}:{}),...args}});
    const session=await handshake(call(a),remote);
    const boundary=new runtime.NativeSynchronousBoundary(a.endpoint,caller,'_meta');
    const result=await boundary.call(session.id,'native-error',{name:'record',arguments:{value:'protocol-error'}},actual=>b.client.callTool(actual));
    assert.equal(result.isError,true);assert.equal(result.content[0].text,'native tool error');
    const payload={name:'record',arguments:{value:'once'}},request=await a.endpoint.prepare(caller,session.id,'once',payload);
    const malformed=structuredClone(request);malformed.signature.value=malformed.signature.value.slice(0,-5)+'AAAAA';
    assert.equal((await b.client.callTool(runtime.attachOanMetadata(payload,'_meta',malformed))).isError,true);
    const reply=await b.client.callTool(runtime.attachOanMetadata(payload,'_meta',request));
    const decoded=runtime.detachOanMetadata(reply,'_meta');await a.endpoint.acceptResponse(caller,request,{message:decoded.message,result:decoded.object});
    const replay=await b.client.callTool(runtime.attachOanMetadata(payload,'_meta',request));assert.equal(replay.isError,true);
    await b.close();b=await worker({...cfg,name:'mcp',peerName:'a2a-a',mode,ledger});
    assert.equal((await b.client.callTool(runtime.attachOanMetadata(payload,'_meta',request))).isError,true);
    let dispatches=0;
    await assert.rejects(a.endpoint.execute(caller,{sessionRef:session.id,requestId:'lost',payload:{name:'record',arguments:{value:'lost'}}},async(message,actual)=>{
      dispatches++;await b.client.callTool(runtime.attachOanMetadata(actual,'_meta',message));throw new Error('response lost');
    }),/invocation_result_unknown/);
    assert.equal(dispatches,1);
    const rows=(await readFile(ledger,'utf8')).trim().split('\n').map(JSON.parse);
    assert.equal(rows.filter(r=>r.value==='once').length,1);assert.equal(rows.filter(r=>r.value==='lost').length,1);
  }finally{await b?.close();a?.close();await rm(d,{recursive:true,force:true});}
});
