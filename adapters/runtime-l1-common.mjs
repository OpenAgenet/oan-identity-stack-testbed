// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import assert from 'node:assert/strict';
import {ClientFactory} from '@a2a-js/sdk/client';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {acceptedL1,faultMutation,loadFixture,loadAnchor,loadRuntime,packageVersion,rejected} from './g2-common.mjs';

/** L1 is explicit evidence inspection, never business request authorization or mutual auth. */
export async function runtimeL1Adapter(protocol,fixtureName){
  const fixture=await loadFixture(fixtureName),anchor=await loadAnchor(),runtime=await loadRuntime();
  let context,host;
  return {contractVersion:1,
    async capabilities(){return {levels:['L1'],faults:['invalid-evidence','unknown-status','controller-substitution'],
      components:[{name:'oan-identity-runtime',version:await packageVersion('oan-identity-runtime')},{name:protocol,version:protocol==='a2a'?'1.3.0':'1.32.1'}]};},
    async setup(value){
      context=value;assert.equal(context.topology.actors.resource.did,fixture.package.resourceDid);
      // Native discovery is separate from evidence checks. Ephemeral test endpoints
      // do not replace the registered endpoints in the signed public snapshot.
      if(protocol==='a2a'){const peer=await new ClientFactory().createFromUrl(context.backendUrl);assert(peer);}
      else{const peer=new Client({name:'g2-l1-native',version:'1.0.0'});try{await peer.connect(new StreamableHTTPClientTransport(new URL(context.backendUrl+'/mcp')));assert((await peer.listTools()).tools.length);}finally{await peer.close();}}
      host=new runtime.RuntimeToolHost({caller:{callerId:'g2-l1-owner'},directory:new runtime.ResourceDirectory(),evidence:{rootDid:anchor.rootDid,
        verifier:new runtime.PinnedRootEvidenceVerifier(anchor,fixture.observedAt,86400000,{now:Date.parse(fixture.observedAt)+1000})}});
    },
    async exercise(input){
      const candidate=structuredClone(fixture);if(input.fault!=='none' && input.fault!=='unknown-status')faultMutation(input.fault)?.(candidate);
      // Simulate an unavailable trusted observation without altering the signed document/package.
      const current=input.fault==='unknown-status'?new runtime.RuntimeToolHost({caller:{callerId:'g2-l1-owner'},directory:new runtime.ResourceDirectory(),
        evidence:{rootDid:anchor.rootDid,verifier:new runtime.PinnedRootEvidenceVerifier(anchor,'unknown',86400000)}}):host;
      const report=await current.call('evidence.inspect',{expectedResourceDid:fixture.package.resourceDid,didDocument:candidate.package.didDocument,resourcePackage:candidate.package});
      const refs=report.checks.map(c=>`runtime:${c.name}:${c.status}`);
      if(input.fault==='none'){assert.equal(report.valid,true,JSON.stringify(report));return acceptedL1(context.topology.actors.caller.did,fixture.package.resourceDid,refs);}
      assert.equal(report.valid,false,'mutated evidence must be detected');
      return rejected('identity_'+input.fault.replaceAll('-','_'),refs);
    },async close(){}};
}
