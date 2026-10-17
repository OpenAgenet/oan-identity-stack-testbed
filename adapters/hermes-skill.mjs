// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdir,writeFile,readFile,copyFile,cp} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {runtime,lab} from './g3-g4-host.mjs';
import {handshake} from './g3-g4-common.mjs';
import {faultsForLevel} from '../dist/src/integration/runner.js';
import {packageVersion} from './g2-common.mjs';
export async function createAdapter(){
  let context,configs,home;
  const available=!!process.env.OAN_HERMES_ROOT && !!process.env.OAN_HERMES_PYTHON;
  const bridge=request=>new Promise((ok,fail)=>{
    const child=spawn(process.env.OAN_HERMES_PYTHON,[resolve(lab,'adapters/hermes-skill-bridge.py')],{env:{...process.env,HERMES_HOME:home,TERMINAL_ENV:'local',PYTHONIOENCODING:'utf-8'},stdio:['pipe','pipe','pipe']});
    let out='',err='';const timeout=setTimeout(()=>{child.kill();fail(new Error('hermes_timeout'));},45000);
    child.stdout.on('data',c=>out+=c);child.stderr.on('data',c=>err=(err+c).slice(-800));
    child.on('error',e=>{clearTimeout(timeout);fail(e);});child.on('exit',code=>{clearTimeout(timeout);if(code!==0)return fail(new Error('hermes_native_tool_failed'));try{ok(JSON.parse(out));}catch{fail(new Error('hermes_invalid_output'));}});child.stdin.end(JSON.stringify(request));
  });
  return {contractVersion:1,ownsFixture:true,
    async capabilities(){return {levels:available?['mutual']:[],faults:available?faultsForLevel('mutual'):[],components:[{name:'oan-community-skill',version:await packageVersion('oan-community-skill')},{name:'hermes',version:'8259f4ad805f23fc15e1138aded1530ea28da64c'}]};},
    async setup(c){
      context=c;home=join(c.directory,'hermes-home');await mkdir(join(home,'skills'),{recursive:true});
      // Ubuntu uses an archive snapshot without .git; verify source hashes from
      // the pinned checkout instead of trusting a directory name/version label.
      const pinned=JSON.parse(await readFile(resolve(lab,'config/hermes-native-source-hashes.json'),'utf8'));
      assert.equal(pinned.commit,'8259f4ad805f23fc15e1138aded1530ea28da64c');
      for(const [file,digest] of Object.entries(pinned.files))assert.equal(createHash('sha256').update(await readFile(resolve(process.env.OAN_HERMES_ROOT,file))).digest('hex'),digest,'hermes_source_drift:'+file);
      const skillDir=join(home,'skills/oan-community-skill');await mkdir(skillDir,{recursive:true});
      await copyFile(resolve(lab,'../oan-community-skill/SKILL.md'),join(skillDir,'SKILL.md'));
      await cp(resolve(lab,'../oan-community-skill/references'),join(skillDir,'references'),{recursive:true});
      const common={directory:c.directory,protocol:'a2a',protocolVersion:'1.0',serviceRef:c.topology.actors.resource.did+'#mutual-skill',operation:'SendMessage',descriptorDigest:await runtime.digestJson({profile:'skill-independent'})};
      configs=[{...common,name:'hermes-a',peerName:'hermes-b'},{...common,name:'hermes-b',peerName:'hermes-a'}];
      const result=await bridge({action:'load'});assert.equal(result.loaded,true);
      // Independent observer: the native verification tools have no business handler.
      c.observation={async count(value){try{return (await readFile(c.ledger,'utf8')).split('\n').filter(Boolean).map(JSON.parse).filter(r=>r.value===value).length;}catch(e){if(e.code==='ENOENT')return 0;throw e;}}};
    },
    async exercise(input){
      const invoke=index=>async(action,args={})=>{
        const config=configs[index],configPath=join(context.directory,`hermes-${index}.json`),inputPath=join(context.directory,`hermes-input-${index}.json`);
        await writeFile(configPath,JSON.stringify({...config,...(index===1 && ['invalid-evidence','unknown-status','controller-substitution'].includes(input.fault)?{fault:input.fault}:{})}),'utf8');
        const peerDid=index===0?context.topology.actors.resource.did:context.topology.actors.caller.did;
        await writeFile(inputPath,JSON.stringify({action,...(['begin','accept'].includes(action)?{input:{identityRef:'resource',peerDid,purpose:'mutual-identity',scope:'integration',profile:'oan-session-v1',protocol:config.protocol,protocolVersion:config.protocolVersion,serviceRef:config.serviceRef}}:{}),...args}),'utf8');
        const outputPath=join(context.directory,`public-result-${randomUUID()}.json`);
        const result=await bridge({action:'execute',config:configPath,cwd:lab,outputPath,argv:[process.execPath,resolve(lab,'../oan-community-skill/scripts/oan-community.mjs'),'verify-identity','--identity-host',resolve(lab,'adapters/skill-host.mjs'),'--input',inputPath,'--output',outputPath]});
        if(!result.ok)throw new Error(result.errorCode);return result.data;
      };
      try{
        await handshake(invoke(0),invoke(1),input.fault);if(input.fault!=='none')throw new Error('fault_was_accepted');
        return {outcome:'accepted',trustedResult:false,evidenceRefs:['hermes:native-skill-view','hermes:native-terminal-tool','runtime:encrypted-durable-workflow'],verification:{localDid:context.topology.actors.caller.did,peerDid:context.topology.actors.resource.did,registrationTrust:'verified',mutual:true,confirmations:{caller:'confirmed',resource:'confirmed'},requestBound:false,responseBound:false,authorized:false,replayChecked:true}};
      }catch(error){if(input.fault==='none' || error.message==='fault_was_accepted')throw error;return {outcome:'rejected',trustedResult:false,errorCode:'component_rejected'};}
    },async close(){}
  };
}
