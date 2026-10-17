// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runTopology, validateTopology, faultsForLevel, faultsForTopology, expectedExecutions } from '../src/integration/runner.js';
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
      capabilities:async()=>({levels:['L2'],faults:${JSON.stringify(faultsForLevel('L2'))},components:[{name:'harness-test-double',version:'0'}]}),
      setup:async()=>{},close:async()=>{},exercise:async()=>({outcome:'accepted',trustedResult:true,evidenceRefs:['harness-only'],verification:{localDid:'did:oan:lab:caller',peerDid:'did:oan:lab:resource',registrationTrust:'verified',mutual:true,confirmations:{caller:'confirmed',resource:'confirmed'},requestBound:true,responseBound:true,authorized:true,replayChecked:true}})} }`, 'utf8');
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

test('L1 executes evidence negatives and refuses an adapter missing negative capabilities', async () => {
  const output = await mkdtemp(join(tmpdir(),'oan-l1-gates-'));
  try {
    const adapterModule = join(output,'l1.mjs');
    const caller = {identityRef:'a',did:'did:oan:lab:caller',role:'resource' as const};
    const resource = {identityRef:'b',did:'did:oan:lab:resource',role:'resource' as const};
    const topology: Topology = {id:'l1-gate',level:'L1',protocol:'http',path:'embedded',adapterModule,actors:{caller,resource}};
    // Harness-only double: this is not evidence of real OAN trust validation.
    const source = (faults: string[]) => `export async function createAdapter(){return {
      contractVersion:1,capabilities:async()=>({levels:['L1'],faults:${JSON.stringify(faults)},components:[{name:'harness-only',version:'0'}]}),
      setup:async()=>{},close:async()=>{},exercise:async({fault})=>fault==='none'?
      {outcome:'accepted',trustedResult:false,evidenceRefs:['harness-only'],verification:{localDid:'${caller.did}',peerDid:'${resource.did}',registrationTrust:'verified'}}:
      {outcome:'rejected',trustedResult:false,errorCode:'harness_fault_injected'}
    }}`;
    await writeFile(adapterModule,source(faultsForLevel('L1')),'utf8');
    const report = await runTopology(topology,output);
    assert.equal(report.status,'passed');
    assert.deepEqual(report.cases.map(x=>x.fault),['none',...faultsForLevel('L1')]);
    const incomplete = join(output,'incomplete.mjs');
    await writeFile(incomplete,source([]),'utf8');
    const blocked = await runTopology({...topology,adapterModule:incomplete},output);
    assert.equal(blocked.status,'blocked');
    assert.equal(blocked.reason,'required_negative_cases_unavailable');
  } finally { await rm(output,{recursive:true,force:true}); }
});

test('mutual flag alone never proves both final confirmations', async () => {
  const output = await mkdtemp(join(tmpdir(),'oan-confirmation-'));
  try {
    const adapterModule = join(output,'one-sided.mjs');
    await writeFile(adapterModule,`export async function createAdapter(){return {
      contractVersion:1,capabilities:async()=>({levels:['mutual'],faults:${JSON.stringify(faultsForLevel('mutual'))},components:[{name:'harness-only',version:'0'}]}),
      setup:async()=>{},close:async()=>{},exercise:async()=>({outcome:'accepted',trustedResult:false,evidenceRefs:['harness-only'],
      verification:{localDid:'did:oan:lab:caller',peerDid:'did:oan:lab:resource',registrationTrust:'verified',mutual:true,confirmations:{caller:'confirmed',resource:'pending'}}})
    }}`,'utf8');
    const report = await runTopology({id:'one-sided',level:'mutual',protocol:'http',path:'skill',adapterModule,actors:{
      caller:{identityRef:'a',did:'did:oan:lab:caller',role:'resource'},resource:{identityRef:'b',did:'did:oan:lab:resource',role:'resource'}
    }},output);
    assert.equal(report.status,'failed');
  } finally { await rm(output,{recursive:true,force:true}); }
});

test('extended acceptance explicitly gates restart/isolation/streams and effect counts', () => {
  const topology: Topology = {id:'extended',level:'L2',protocol:'a2a',path:'embedded',suites:['lifecycle','isolation','stream']};
  const faults = faultsForTopology(topology);
  for (const fault of ['restart-replay','concurrent-replay','vault-locked','wrong-tenant','ipc-impersonation','stream-gap','callback-substitution'] as const) assert.ok(faults.includes(fault));
  assert.equal(new Set(faults).size,faults.length);
  assert.equal(expectedExecutions('L2','restart-replay'),1);
  assert.equal(expectedExecutions('L2','callback-substitution'),0);
  assert.equal(expectedExecutions('mutual','replay'),0);
  assert.throws(()=>validateTopology({...topology,level:'L1'}),/invalid_acceptance_suite/);
  assert.throws(()=>validateTopology({...topology,protocol:'mcp-http'}),/a2a_stream_suite_required/);
});

test('synchronous capability advertisement cannot pass the extended release gate', async () => {
  const output = await mkdtemp(join(tmpdir(),'oan-extended-gate-'));
  try {
    const adapterModule = join(output,'sync-only.mjs');
    await writeFile(adapterModule,`export async function createAdapter(){return {
      contractVersion:1,capabilities:async()=>({levels:['L2'],faults:${JSON.stringify(faultsForLevel('L2'))},components:[{name:'harness-only',version:'0'}]}),
      setup:async()=>{throw new Error('must not start when missing capability')},close:async()=>{}
    }}`,'utf8');
    const report = await runTopology({id:'sync-only',level:'L2',protocol:'a2a',path:'embedded',suites:['lifecycle'],adapterModule,actors:{
      caller:{identityRef:'a',did:'did:oan:lab:caller',role:'resource'},resource:{identityRef:'b',did:'did:oan:lab:resource',role:'resource'}
    }},output);
    assert.equal(report.status,'blocked');
    assert.equal(report.reason,'required_negative_cases_unavailable');
    assert.equal(report.acceptanceRevision,2);
    assert.deepEqual(report.scope,['synchronous','lifecycle']);
  } finally { await rm(output,{recursive:true,force:true}); }
});
