// Copyright (c) 2026 OpenAgenet contributors
//
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com

import { baseline, hermes, endpoint } from './instances.mjs';
import { identityEnvironment } from './identity-config.mjs';
import { spawn } from 'node:child_process';
import { mkdir, open, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const action = process.argv[2] ?? 'help';
const instances = baseline.map(({id, port, kind}) => [id, port, kind]);
if (action === 'start') {
  // Resolve every identity before starting any child; never generate replacement keys.
  const identities = Object.fromEntries(instances.map(([id]) => [id, identityEnvironment(id)]));
  const children = instances.map(([id, port, kind]) => spawn(process.execPath, [resolve(root, `dist/src/agents/${kind}.js`)], { cwd: root, stdio: 'inherit', env: { ...process.env, ...identities[id], BIND_HOST: '127.0.0.1', INSTANCE_ID: id, PORT: String(port), PUBLIC_URL: `http://127.0.0.1:${port}/`, LEDGER_PATH: resolve(root, `.state/${id}/ledger.jsonl`) } }));
  let stopping = false;
  const stop = () => { if (stopping) return; stopping = true; for (const child of children) child.kill(); };
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, stop);
  for (const child of children) {
    child.on('error', error => { console.error(error.message); process.exitCode = 1; stop(); });
    child.on('exit', code => { if (!stopping) { process.exitCode = code || 1; stop(); } });
  }
} else if (action === 'check') {
  for (const [id, port] of instances) {
    // systemd reports process creation before HTTP readiness; allow a bounded startup window.
    let health;
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(1000) });
        if (!response.ok) throw new Error(`${id}: unhealthy`);
        health = await response.json(); break;
      } catch (error) {
        if (attempt === 19) throw error;
        await new Promise(resolve => setTimeout(resolve, 250));
      }
    }
    if (health.instance !== id || health.oan !== false) throw new Error(`${id}: unexpected health`);
    console.log(`${id}: native baseline ready; OAN not integrated`);
  }
} else if (action === 'prepare-hermes') {
  for (const row of hermes) {
    const { id } = row;
    const dir = resolve(root, '.state', id); await mkdir(dir, { recursive: true, mode: 0o700 });
    try { await writeFile(resolve(dir, '.env'), `# Private provider credentials only; listener settings come from instances.json.\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' }); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    let file;
    try { file = await open(resolve(dir, 'config.yaml'), 'wx', 0o600); } catch (error) { if (error.code === 'EEXIST') { console.log(`${id}: existing configuration preserved`); continue; } throw error; }
    try { await file.writeFile(`mcp_servers:\n  oan_lab:\n    url: ${endpoint(baseline.find(row => row.kind === 'mcp'))}/mcp\n`, 'utf8'); } finally { await file.close(); }
  }
  console.log('Separate Hermes homes created. Configure model/provider and native A2A settings before starting.');
} else { console.log('Usage: npm run lab -- start|check|prepare-hermes'); }
