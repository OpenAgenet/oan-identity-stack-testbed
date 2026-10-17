// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {openToolClient} from './mcp-client.mjs';
import {isolatedServices} from './services.mjs';
const exec=promisify(execFile);
const cli=resolve(import.meta.dirname,'../../../oan-identity-runtime/dist/cli.js');

test('TOOL-01/SEC-02: skill-free official MCP client and CLI share directory policy and reject host argument injection',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'oan-g2-tools-')),services=await isolatedServices();let tools;
  try{
    const config={directory:{registrarEndpoint:services.endpoint,discoveryEndpoint:services.endpoint}};
    tools=await openToolClient(directory,config);
    assert.deepEqual((await tools.client.listTools()).tools.map(t=>t.name),['resource.discover','resource.resolve']);
    assert.deepEqual((await tools.call('resource.discover',{query:{}})).candidates,[]);
    for(const args of [{query:{trustAnchor:{rootDid:'evil'}}},{query:{privateKeyJwk:{d:'secret-marker'}}},{callerId:'spoofed'}]){
      const result=await tools.client.callTool({name:'resource.discover',arguments:args});
      assert(result.isError);assert(!JSON.stringify(result).includes('secret-marker'));
    }
    const unavailable=await tools.client.callTool({name:'resource.register',arguments:{action:'prepare'}});assert(unavailable.isError);
    const input=join(directory,'input.json');await writeFile(input,JSON.stringify({query:{}}),'utf8');
    const {stdout}=await exec(process.execPath,[cli,'call','--host',resolve(import.meta.dirname,'tool-host.mjs'),'--tool','resource.discover','--input',input],
      {env:{...process.env,OAN_G2_HOST_CONFIG:join(directory,'tool-host-config.json')},timeout:15000,encoding:'utf8'});
    assert.deepEqual(JSON.parse(stdout).candidates,[]);
    assert.equal(services.requests.filter(r=>r.path==='/discovery/resources/query').length,2);
  }finally{await tools?.close();await services.close();await rm(directory,{recursive:true,force:true});}
});
