// Copyright (c) 2026 OpenAgenet contributors
//
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com

import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = new URL('../', import.meta.url);
const lock = JSON.parse(readFileSync(new URL('config/upstreams.json', root), 'utf8')).hermes;
const target = fileURLToPath(new URL('vendor/hermes-agent', root));
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
if (existsSync(target)) {
  if (git('-C', target, 'remote', 'get-url', 'origin') !== lock.repository || git('-C', target, 'status', '--porcelain')) throw new Error('Existing Hermes checkout has a different remote or local changes; left untouched');
  if (git('-C', target, 'rev-parse', 'HEAD') !== lock.commit) throw new Error('Existing Hermes checkout differs; left untouched');
} else {
  mkdirSync(fileURLToPath(new URL('vendor/', root)), { recursive: true });
  git('clone', '--no-checkout', '--filter=blob:none', lock.repository, target);
  git('-C', target, 'checkout', '--detach', lock.commit);
}
console.log(`Hermes source pinned at ${lock.commit}. Run bash scripts/install-hermes.sh for the native Python environment.`);
