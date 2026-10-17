// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evidence,host,scope,sign,runtime,verify } from './support.mjs';
import { verifyPinnedRootPackage } from '../../../oan-sdk-ts/dist/packages/sdk-ts/src/index.js';
import { spawn, fork } from 'node:child_process';
import { connect } from 'node:net';
import { randomBytes } from 'node:crypto';

test('F1 verifies the two captured public registrations and rejects tampering', async()=>{
  const p=await evidence(); assert.equal(p.verified.size,2);
  const snap=structuredClone(p.snapshots['a2a-a']); snap.package.packageHash='sha256:'+('0'.repeat(64));
  await assert.rejects(()=>verifyPinnedRootPackage({resourcePackage:snap.package,expectedDid:snap.package.resourceDid,anchor:p.anchor,observedAt:snap.observedAt,maxAgeMs:86400000}));
  assert.equal([...p.verified.values()][0].checks.registrationEvidence,'valid');
  for (const mutate of [x=>x.didDocument.verificationMethod[0].publicKeyJwk.x='A'.repeat(43),x=>x.rootProof.proof.proofValue='z111',x=>x.metadata.lifecycleState='disabled']) {
    const copy=structuredClone(p.snapshots.mcp);mutate(copy.package);
    await assert.rejects(()=>verifyPinnedRootPackage({resourcePackage:copy.package,expectedDid:copy.package.resourceDid,anchor:p.anchor,observedAt:copy.observedAt,maxAgeMs:86400000}));
  }
  const original=p.snapshots.mcp;
  await assert.rejects(()=>verifyPinnedRootPackage({resourcePackage:original.package,expectedDid:original.package.resourceDid,anchor:p.anchor,observedAt:'2000-01-01T00:00:00Z',maxAgeMs:86400000}),/freshness/);
  await assert.rejects(()=>p.resolvePeer('did:oan:unknown:missing'));
});

test('F2 completes four messages with own resource keys and resends final confirmation', async()=>{
  const p=await evidence(), d=await mkdtemp(join(tmpdir(),'oan-f2-'));
  const a=await host('a2a-a',d,p,'f2','mcp'), b=await host('mcp',d,p,'f2','a2a-a');
  try {
    const s=scope(a.did,b.did), hello=await a.sessions.begin(s), server=await b.sessions.accept(s,hello);
    const cp=(await a.sessions.advance(hello.body.sessionId,server)).reply;
    const confirmed=await b.sessions.advance(hello.body.sessionId,cp); assert.equal(confirmed.state,'authenticated');
    // Drop the first final message: B is complete, A cannot sign business traffic yet.
    await b.sessions.requireAuthenticated(hello.body.sessionId,b.did,a.did);
    await assert.rejects(()=>a.sessions.requireAuthenticated(hello.body.sessionId,a.did,b.did));
    await assert.rejects(()=>b.sessions.accept(s,hello),/replay/);
    await assert.rejects(()=>a.sessions.advance(hello.body.sessionId,cp)); // reflection
    const final=await a.sessions.advance(hello.body.sessionId,confirmed.reply); assert.equal(final.state,'authenticated');
    const resend=await b.sessions.advance(hello.body.sessionId,cp); assert.equal(resend.state,'authenticated'); assert.deepEqual(resend.reply,confirmed.reply);
    await assert.rejects(()=>a.facade.signIntent(a.caller,{identityRef:'resource',audienceDid:b.did,purpose:'request',protocol:'mcp',protocolVersion:'2025-11-25',operation:'record',serviceRef:`${b.did}#integration-mcp`,sessionId:hello.body.sessionId,requestId:'f2',payload:{value:'x'}}));
    const retained=a.signer;a.provider.lock();await assert.rejects(()=>retained.signPreparedInput(new Uint8Array([1])),/locked/);
  } finally { a.close();b.close();await rm(d,{recursive:true,force:true}); }
});

test('F4 durable replay rejects the same signed message after verifier restart', async()=>{
  const p=await evidence(), d=await mkdtemp(join(tmpdir(),'oan-f4-'));
  const a=await host('a2a-a',d,p,'f4','mcp'), b=await host('mcp',d,p,'f4','a2a-a');
  try {
    const s=scope(a.did,b.did), hello=await a.sessions.begin(s), server=await b.sessions.accept(s,hello);
    const cp=(await a.sessions.advance(hello.body.sessionId,server)).reply; const done=await b.sessions.advance(hello.body.sessionId,cp); await a.sessions.advance(hello.body.sessionId,done.reply);
    const msg=await sign(a,hello.body.sessionId,'f4-req',{value:'one'});
    const first=await verify(b,p,msg,{value:'one'}); assert.equal(first.registrationTrust,'verified_pinned_root');
    await assert.rejects(()=>verify(b,p,msg,{value:'one'}),/replay/);
    const tampered=structuredClone(msg); tampered.payload.value='two'; await assert.rejects(()=>verify(b,p,tampered,{value:'two'}));
    const peer=await p.resolvePeer(a.did);
    const options={senderDid:a.did,audienceDid:b.did,verificationMethod:peer.verificationMethod,publicKeyJwk:peer.publicKeyJwk,serviceRef:`${b.did}#integration-mcp`,protocolVersion:'2025-11-25',operation:'tools/call:record',sessionId:hello.body.sessionId,requestId:'f4-req',purpose:'request',protocol:'mcp'};
    const output=await new Promise((ok,fail)=>{
      const child=fork(new URL('./replay-worker.mjs',import.meta.url),[],{stdio:['ignore','ignore','pipe','ipc']});
      child.once('error',fail);child.once('message',ok);child.send({message:msg,options,database:join(d,'mcp-replay.sqlite')});
    });assert.deepEqual(output,{accepted:false,code:'replay_detected'});
  } finally { a.close();b.close();await rm(d,{recursive:true,force:true}); }
});

test('F5 independent Rust verifier builds and accepts the generated wire vector', async()=>{
  const p=await evidence(), d=await mkdtemp(join(tmpdir(),'oan-f5-')), a=await host('a2a-a',d,p,'f5','mcp'), b=await host('mcp',d,p,'f5','a2a-a');
  const endpoint=process.platform==='win32' ? `\\\\.\\pipe\\oan-feasibility-${process.pid}` : join(d,'verify.sock'), token=randomBytes(32).toString('hex'); let ipc;
  try {
    const s=scope(a.did,b.did), h=await a.sessions.begin(s), sh=await b.sessions.accept(s,h), cp=(await a.sessions.advance(h.body.sessionId,sh)).reply, cf=(await b.sessions.advance(h.body.sessionId,cp)).reply; await a.sessions.advance(h.body.sessionId,cf);
    const message=await sign(a,h.body.sessionId,'f5-req',{value:'rust'}), peer=await p.resolvePeer(a.did);
    ipc=runtime.createVerifyIpc(token,async input=>runtime.verifyProtectedInvocation(input,{localDid:b.did,peerDid:a.did,serviceRef:`${b.did}#integration-mcp`,protocolVersion:'2025-11-25',operation:'tools/call:record',sessionId:h.body.sessionId,requestId:'f5-req',purpose:'request',protocol:'mcp',payload:{value:'rust'},sessions:b.sessions,resolvePeer:p.resolvePeer,replay:b.replay,authorize:async()=>{}}));
    await new Promise((ok,fail)=>{ipc.once('error',fail);ipc.listen(endpoint,ok);});
    const vector={endpoint,token,message,verificationMethod:peer.verificationMethod,publicKeyJwk:peer.publicKeyJwk,senderDid:a.did,audienceDid:b.did};
    const rust=await new Promise((ok,fail)=>{
      const child=spawn('cargo',['run','--quiet','--manifest-path','test-cases/feasibility/rust-verifier/Cargo.toml'],{cwd:process.cwd(),stdio:['pipe','pipe','pipe']});
      let stdout='',stderr='';child.stdout.on('data',x=>stdout+=x);child.stderr.on('data',x=>stderr+=x);child.on('error',fail);child.on('exit',status=>ok({status,stdout,stderr}));child.stdin.end(JSON.stringify(vector)+'\n');
    });
    assert.equal(rust.status,0,rust.stderr); const output=JSON.parse(rust.stdout.trim()); assert.equal(output.independentValid,true); assert.equal(output.ipc.ok,true); assert.equal(output.ipc.version,1);
    assert.equal(output.ipc.result.registrationTrust,'verified_pinned_root');
    const forged=await new Promise((ok,fail)=>{const socket=connect(endpoint),chunks=[];socket.on('error',fail);socket.on('data',x=>chunks.push(x));socket.on('end',()=>ok(JSON.parse(Buffer.concat(chunks).toString('utf8'))));socket.on('connect',()=>socket.write(JSON.stringify({version:1,id:'forged',operation:'verify',token:'wrong',message})+'\n'));});
    assert.equal(forged.ok,false);assert.equal(forged.code,'ipc_unauthorized');
  } finally {ipc?.close();a.close();b.close();await rm(d,{recursive:true,force:true});}
});
