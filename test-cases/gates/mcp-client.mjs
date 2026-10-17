// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
const lab=fileURLToPath(new URL('../../',import.meta.url));
export async function openToolClient(directory,config){
  const path=join(directory,'tool-host-config.json');
  await writeFile(path,JSON.stringify(config),{encoding:'utf8',mode:0o600});
  const client=new Client({name:'g2-no-skill-client',version:'1.0.0'});
  try{
    await client.connect(new StdioClientTransport({command:process.execPath,
      args:[resolve(lab,'../oan-identity-runtime/dist/cli.js'),'mcp','--host',resolve(lab,'test-cases/gates/tool-host.mjs')],
      env:{PATH:process.env.PATH??'',SYSTEMROOT:process.env.SYSTEMROOT??'',OAN_G2_HOST_CONFIG:path},stderr:'pipe'}));
    return {client,async call(name,args){const result=await client.callTool({name,arguments:args});
      assert(!result.isError,JSON.stringify(result));return result.structuredContent?.data??JSON.parse(result.content[0].text);},
      close:()=>client.close()};
  }catch(error){await client.close();throw error;}
}
