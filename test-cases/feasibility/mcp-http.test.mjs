// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { z } from 'zod';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evidence,host,scope,sign,verify,metaKey,runtime } from './support.mjs';

test('F3 MCP Streamable HTTP binds signed request and actual result at handler', async()=>{
  const p=await evidence(), d=await mkdtemp(join(tmpdir(),'oan-f3-')), a=await host('a2a-a',d,p,'f3','mcp'), b=await host('mcp',d,p,'f3','a2a-a');
  let writes=0, http;
  try {
    const s=scope(a.did,b.did), hello=await a.sessions.begin(s), serverHello=await b.sessions.accept(s,hello);
    const clientProof=(await a.sessions.advance(hello.body.sessionId,serverHello)).reply;
    const confirmed=(await b.sessions.advance(hello.body.sessionId,clientProof)).reply;
    await a.sessions.advance(hello.body.sessionId,confirmed);
    const app=express();app.use(express.json({limit:'128kb'}));
    app.post('/mcp',async(req,res)=>{
      const server=new McpServer({name:'protected',version:'0.1.0'});
      server.registerTool('record',{inputSchema:{value:z.string()}},async(args,extra)=>{
        const request=extra._meta?.[metaKey]; const payload={name:'record',arguments:args};
        const checked=await verify(b,p,request,payload,'request'); writes++;
        const result={content:[{type:'text',text:'recorded'}]};
        const response=await sign(b,request.context.sessionId,request.context.requestId,result,'response',checked.requestDigest);
        return {...result,_meta:{[metaKey]:response}};
      });
      const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined});res.on('close',()=>{void transport.close();void server.close();});
      await server.connect(transport);await transport.handleRequest(req,res,req.body);
    });
    http=app.listen(0,'127.0.0.1');await new Promise(ok=>http.once('listening',ok));
    const client=new Client({name:'feasibility-client',version:'0.1.0'}), transport=new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${http.address().port}/mcp`));
    await client.connect(transport);
    const request=await sign(a,hello.body.sessionId,'mcp-f3',{name:'record',arguments:{value:'one'}});
    const result=await client.callTool({name:'record',arguments:{value:'one'},_meta:{[metaKey]:request}});
    const response=result._meta?.[metaKey]; assert.ok(response); assert.equal(writes,1);
    const actualResult={content:result.content};
    const requestDigest=await runtime.digestJson(request);
    const checked=await verify(a,p,response,actualResult,'response',requestDigest); assert.equal(checked.registrationTrust,'verified_pinned_root');
    const altered=structuredClone(response);altered.payload.content[0].text='tampered';await assert.rejects(()=>verify(a,p,altered,actualResult,'response',requestDigest));
    await client.close();
  } finally {http?.close();a.close();b.close();await rm(d,{recursive:true,force:true});}
});
