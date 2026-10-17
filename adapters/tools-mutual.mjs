// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import {createHost,runtime} from './g3-g4-host.mjs';
import {worker,handshake} from './g3-g4-common.mjs';
import {faultsForLevel} from '../dist/src/integration/runner.js';
import {packageVersion} from './g2-common.mjs';
export async function createAdapter(){
  let a,b,context;
  return {contractVersion:1,ownsFixture:true,
    async capabilities(){return {levels:['mutual'],faults:faultsForLevel('mutual'),components:[{name:'oan-identity-runtime',version:await packageVersion('oan-identity-runtime')},{name:'mcp',version:'1.32.1'}]};},
    async setup(c){
      context=c;const config={directory:c.directory,name:'a2a-a',peerName:'mcp',protocol:'mcp',protocolVersion:'2025-11-25',serviceRef:c.topology.actors.resource.did+'#mutual-tools',operation:'tools/call:record',descriptorDigest:await runtime.digestJson({tools:['session']})};
      a=await createHost(config);b=await worker({...config,name:'mcp',peerName:'a2a-a',mode:'tools'});
    },
    async exercise(input){
      const ac=(action,args={})=>a.tools.call('identity.verification.'+action,{...(['begin','accept'].includes(action)?{input:a.input}:{}),...args});
      const bc=(action,args={})=>b.tool('identity.verification.'+action,{...(['begin','accept'].includes(action)?{input:{...a.input,peerDid:a.did}}:{}),...args});
      try{
        if(['invalid-evidence','unknown-status','controller-substitution'].includes(input.fault))await b.call('fault',{fault:input.fault});
        await handshake(ac,bc,input.fault);
        if(input.fault!=='none')throw new Error('fault_was_accepted');
        return {outcome:'accepted',trustedResult:false,evidenceRefs:['runtime:durable-session','mcp:actual-stdio-tool'],verification:{localDid:a.did,peerDid:a.peerDid,registrationTrust:'verified',mutual:true,confirmations:{caller:'confirmed',resource:'confirmed'},requestBound:false,responseBound:false,authorized:false,replayChecked:true}};
      }catch(error){if(input.fault==='none' || error.message==='fault_was_accepted')throw error;return {outcome:'rejected',trustedResult:false,errorCode:'component_rejected'};}
      finally{await b.call('fault',{fault:'none'});}
    },async close(){a?.close();await b?.close();}
  };
}
