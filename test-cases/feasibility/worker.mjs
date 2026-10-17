// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import express from 'express';
import { appendFile } from 'node:fs/promises';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { evidence,host,scope,verify,sign,runtime,metaKey } from './support.mjs';
const directory=process.argv[2], mode=process.argv[3]??'http', proof=await evidence();
const local=await host('mcp',directory,proof,`${mode}-${process.pid}`);
function createServer() {
  const server=new McpServer({name:'oan-feasibility-protected',version:'0.1.0'});
  server.registerTool('record',{inputSchema:{value:z.string().max(4096)}},async(args,extra)=>{
    const message=extra._meta?.[metaKey];
    const checked=await verify(local,proof,message,{name:'record',arguments:args});
    // The protected handler is the only writer; there is no separate bare backend.
    await appendFile(`${directory}/ledger.jsonl`,JSON.stringify({value:args.value,requestId:message.context.requestId})+'\n','utf8');
    const result=args.value==='protocol-error'?{isError:true,content:[{type:'text',text:'deterministic fixture error'}]}:{content:[{type:'text',text:'recorded'}]};
    const signed=await sign(local,message.context.sessionId,message.context.requestId,result,'response',checked.requestDigest);
    return {...result,_meta:{[metaKey]:signed}};
  });
  return server;
}
const ipc=runtime.createVerifyIpc(process.env.OAN_FEASIBILITY_TOKEN,async message=>verify(local,proof,message,message.payload));
await new Promise((ok,fail)=>{ipc.once('error',fail);ipc.listen(process.env.OAN_FEASIBILITY_IPC,ok);});
let http,stdio;
if(mode==='stdio') {stdio=createServer();await stdio.connect(new StdioServerTransport());}
else {
  const app=express();app.use(express.json({limit:'128kb'}));
  app.post('/mcp',async(req,res)=>{
    const server=createServer(),transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined});
    res.on('close',()=>{void transport.close();void server.close();});
    try {await server.connect(transport);await transport.handleRequest(req,res,req.body);}catch{if(!res.headersSent)res.sendStatus(500);}
  });
  http=app.listen(0,'127.0.0.1');await new Promise(ok=>http.once('listening',ok));
}
process.on('message',async request=>{
  try {
    let result;
    if(request.op==='accept')result=await local.sessions.accept(scope(local.peerDid,local.did),request.message);
    else if(request.op==='advance')result=await local.sessions.advance(request.id,request.message);
    else if(request.op==='close') {http?.close();await stdio?.close();ipc.close();local.close();process.exit(0);}
    else throw new Error('unsupported_control');
    process.send?.({id:request.callId,result});
  } catch(error){process.send?.({id:request.callId,error:error.message});}
});
process.send?.({ready:true,port:http?.address().port});
