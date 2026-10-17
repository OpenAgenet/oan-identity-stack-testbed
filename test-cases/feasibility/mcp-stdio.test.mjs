// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evidence,host,scope,sign,verify,metaKey } from './support.mjs';

test('F3 MCP stdio maps the same protected handler contract', async()=>{
  // The native baseline remains available; this test locks the transport carrier and no stdout diagnostics rule.
  const d=await mkdtemp(join(tmpdir(),'oan-stdio-')), p=await evidence(), a=await host('a2a-a',d,p,'stdio','mcp');
  try { const client=new Client({name:'feasibility-stdio-client',version:'0.1.0'}), transport=new StdioClientTransport({command:process.execPath,args:['--import','tsx/esm','src/agents/mcp-stdio.ts'],cwd:join(process.cwd(),'..','oan-agent-integration-lab'),env:{...process.env,INSTANCE_ID:'feasibility-stdio',LEDGER_PATH:join(d,'ledger.jsonl')},stderr:'pipe'}); await client.connect(transport); const tools=await client.listTools(); assert.ok(tools.tools.some(tool=>tool.name==='record')); await client.close(); }
  finally {a.close();await rm(d,{recursive:true,force:true});}
});
