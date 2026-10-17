// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createMcpFixture } from './mcp.js';
// stdout belongs exclusively to MCP framing. Diagnostics must use stderr.
const server = createMcpFixture({ instance: process.env.INSTANCE_ID ?? 'mcp-stdio', ledger: process.env.LEDGER_PATH ?? '.state/mcp-stdio/ledger.jsonl' });
await server.connect(new StdioServerTransport());
