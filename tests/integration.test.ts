// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runTopology, validateTopology } from '../src/integration/runner.js';
import type { Protocol, Topology } from '../src/integration/contracts.js';
test('native protocol topology runs real clients and independently records execution', async () => {
  const output = await mkdtemp(join(tmpdir(),'oan-composition-'));
  try {
    for (const protocol of ['a2a','mcp-http','mcp-stdio','http'] as Protocol[]) {
      const report = await runTopology({id:'native-'+protocol,level:'native',protocol,path:'native'},output);
      assert.equal(report.status,'passed',protocol);
      assert.deepEqual(report.cases,[{fault:'none',status:'passed'}]);
    }
  } finally { await rm(output,{recursive:true,force:true}); }
});
test('missing real integrations are blocked and one identity cannot impersonate two peers', async () => {
  const output = await mkdtemp(join(tmpdir(),'oan-blocked-'));
  try {
    assert.equal((await runTopology({id:'missing',level:'L2',protocol:'a2a',path:'sidecar'},output)).status,'blocked');
    const actor = {identityRef:'same',did:'did:oan:lab:same',role:'resource' as const};
    assert.throws(() => validateTopology({id:'bad',level:'L2',protocol:'a2a',path:'sidecar',actors:{caller:actor,resource:actor}}));
  } finally { await rm(output,{recursive:true,force:true}); }
});
test('a claimed successful L2 result without real business execution fails; errors are redacted', async () => {
  const output = await mkdtemp(join(tmpdir(),'oan-liar-'));
  try {
    const adapterModule = join(output,'liar.mjs');
    // Explicit test double tests the harness; never represents an OAN component.
    await writeFile(adapterModule, `export async function createAdapter() { return {contractVersion:1,
      capabilities:async()=>({levels:['L2'],faults:['tampered-request','tampered-response','wrong-audience','wrong-identity','expired','replay','bypass','forged-principal'],components:[{name:'harness-test-double',version:'0'}]}),
      setup:async()=>{},close:async()=>{},exercise:async()=>({outcome:'accepted',trustedResult:true,verification:{localDid:'did:oan:lab:caller',peerDid:'did:oan:lab:resource',registrationTrust:'verified',mutual:true,requestBound:true,responseBound:true,authorized:true,replayChecked:true}})} }`, 'utf8');
    const topology: Topology = {id:'liar',level:'L2',protocol:'http',path:'embedded',adapterModule,actors:{caller:{identityRef:'a',did:'did:oan:lab:caller',role:'resource'},resource:{identityRef:'b',did:'did:oan:lab:resource',role:'resource'}}};
    assert.equal((await runTopology(topology,output)).status,'failed');
    const broken = join(output,'broken.mjs');
    await writeFile(broken,`throw new Error('PRIVATE_TEST_SECRET');`,'utf8');
    const failure = await runTopology({...topology,adapterModule:broken},output);
    assert.equal(failure.status,'failed');
    assert.ok(!JSON.stringify(failure).includes('PRIVATE_TEST_SECRET'));
    const result = await runTopology({...topology,adapterModule:adapterModule+'-missing'},output);
    assert.equal(result.status,'blocked');
  } finally { await rm(output,{recursive:true,force:true}); }
});
