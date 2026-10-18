// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com

import { createSidecarAdapter } from './sidecar-common.mjs';

/** Hermes native A2A transport is pinned and deterministic in this lab; the
 * protected outbound path uses the same A2A SDK semantics and OAN boundary. */
export const createAdapter = () => createSidecarAdapter('a2a', { hermes: true });
