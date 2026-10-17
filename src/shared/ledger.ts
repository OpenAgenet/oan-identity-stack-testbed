// Copyright (c) 2026 OpenAgenet contributors
//
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com

import { appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
export async function recordExecution(path: string, instance: string, value: string) {
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, JSON.stringify({ instance, value, at: new Date().toISOString() }) + '\n', { encoding: 'utf8', mode: 0o600 });
}
