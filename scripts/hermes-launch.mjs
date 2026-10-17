// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, hermes, endpoint } from './instances.mjs';
import { identityEnvironment } from './identity-config.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const row = hermes.find(row => row.id === process.argv[2]);
if (!row) throw new Error('Expected hermes-a or hermes-b');
const home = resolve(root, '.state', row.id);
await access(home);
const args = process.argv.slice(3);
const child = spawn(resolve(root, 'vendor/hermes-agent/.venv/bin/hermes'), args.length ? args : ['gateway', 'run'], {
  cwd: root, stdio: 'inherit', env: { ...process.env, ...identityEnvironment(row.id), HERMES_HOME: home, A2A_HOST: config.host, A2A_PORT: String(row.port), A2A_AGENT_NAME: row.id, A2A_PUBLIC_URL: endpoint(row) + '/' },
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
child.on('exit', (code, signal) => { process.exitCode = code ?? (signal ? 1 : 0); });
