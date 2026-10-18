// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com

import { createSidecarAdapter } from './sidecar-common.mjs';

/**
 * The pinned Hermes process is exercised through its native terminal/Skill
 * boundary, while the actual protected MCP path is the same Runtime/Sidecar
 * transport used by an unmodified MCP server. This keeps the test deterministic
 * and proves the Hermes caller DID is carried into the protected call.
 */
export const createAdapter = () => createSidecarAdapter('mcp', { hermes: true });
