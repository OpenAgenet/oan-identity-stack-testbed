// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import {appendFile} from 'node:fs/promises';
import express from 'express';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {z} from 'zod';
import {createHost,read,runtime,caller} from './g3-g4-host.mjs';
const config=await read(process.argv[2]);let host=await createHost(config);
let http,server;
if(config.mode==='tools'){
  const {serveMcp}=await import('../../oan-identity-runtime/dist/tools/mcp.js');server=await serveMcp(host.tools);
}else{
  const create=()=>{
    const mcp=new McpServer({name:'g4-protected-mcp',version:'0.1.0'});
    mcp.registerTool('record',{inputSchema:{value:z.string().max(4096)}},async(args,extra)=>new runtime.NativeSynchronousBoundary(host.endpoint,caller,'_meta').handle({name:'record',arguments:args,...(extra._meta?{_meta:extra._meta}:{})},async actual=>{
      await appendFile(config.ledger,JSON.stringify({value:actual.arguments.value})+'\n','utf8');
      return actual.arguments.value==='protocol-error'?{isError:true,content:[{type:'text',text:'native tool error'}]}:{content:[{type:'text',text:'recorded'}]};
    }));return mcp;
  };
  if(config.mode==='stdio'){server=create();await server.connect(new StdioServerTransport());}
  else{
    const app=express();app.use(express.json({limit:'128kb'}));
    app.post('/mcp',async(req,res)=>{
      const mcp=create(),transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined});
      res.on('close',()=>{void transport.close();void mcp.close();});
      try{await mcp.connect(transport);await transport.handleRequest(req,res,req.body);}catch{if(!res.headersSent)res.sendStatus(500);}
    });
    http=app.listen(0,'127.0.0.1');await new Promise(ok=>http.once('listening',ok));
  }
}
process.on('message',async request=>{
  try{
    let result;
    if(request.op==='call')result=await host.tools.call(request.name,request.input);
    else if(request.op==='descriptor'){host.close();config.descriptorDigest=request.digest;host=await createHost(config);result=true;}
    else if(request.op==='fault'){host.setFault(request.fault);result=true;}
    else if(request.op==='deny'){host.deny(request.value);result=true;}
    else if(request.op==='close'){http?.closeAllConnections();http?.close();await server?.close();host.close();process.exit(0);}
    else throw new Error('unsupported_control');
    process.send?.({id:request.id,result});
  }catch(error){process.send?.({id:request.id,error:error.code??'component_rejected'});}
});
process.send?.({ready:true,port:http?.address().port});
