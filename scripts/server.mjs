// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { config, baseline, hermes, instances, endpoint } from './instances.mjs';
import { identityEnvironment } from './identity-config.mjs';

const root = fileURLToPath(new URL('../', import.meta.url)).replace(/\/$/, '');
const action = process.argv[2];
const mode = process.argv.includes('--hermes-transport') ? 'transport' : process.argv.includes('--hermes-gateway') ? 'gateway' : 'none';
if (process.argv.includes('--hermes-transport') && process.argv.includes('--hermes-gateway')) throw new Error('Choose one Hermes mode');
if (process.platform !== 'linux' || process.getuid() !== 0 || Number(process.versions.node.split('.')[0]) !== 22) throw new Error('Run with sudo and Node 22 on Ubuntu');
if (!root.startsWith('/data/oan/') || /[\s%"'\\$`;]/u.test(root)) throw new Error('Use a literal path under /data/oan without whitespace or shell/systemd expansion characters');
const run = (cmd, args, quiet = false) => execFileSync(cmd, args, { encoding: 'utf8', stdio: quiet ? ['ignore','pipe','pipe'] : 'inherit', timeout: 120000 });
// Each physical checkout gets its own budget slice. A fixed global slice made
// a fresh lab refuse to start after an older lab left a different slice behind.
// Keep the name stable for this checkout while preventing cross-lab collisions.
const sliceUnit = `oan-integration-lab-${createHash('sha256').update(root).digest('hex').slice(0, 12)}.slice`;
const sliceContents = `# Managed by ${root}\n[Unit]\nDescription=Isolated OAN integration lab budget (${root})\n[Slice]\nCPUQuota=${config.budget.cpuQuota}\nMemoryMax=${config.budget.memoryMax}\nMemorySwapMax=0\nTasksMax=${config.budget.tasksMax}\n`;
async function ensureSlice() {
  const sliceFile = `/run/systemd/system/${sliceUnit}`;
  let existing;
  try { existing = await readFile(sliceFile, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (existing && !existing.includes(`# Managed by ${root}\n`)) throw new Error('Foreign lab slice exists');
  if (!existing) { await writeFile(sliceFile, sliceContents, 'utf8'); run('systemctl', ['daemon-reload']); }
}
const selected = mode === 'none' ? baseline : instances;
const unit = row => `oan-lab-${row.id}.service`;
const marker = row => `OAN integration lab ${root} ${row.id}`;
function owned(row) {
  const description = run('systemctl', ['show', unit(row), '-p', 'Description', '--value'], true).trim();
  const loaded = run('systemctl', ['show', unit(row), '-p', 'LoadState', '--value'], true).trim();
  if (loaded === 'not-found') return false;
  if (description !== marker(row)) throw new Error(`Refusing foreign unit ${unit(row)}`);
  return true;
}
function occupied(port) { return run('ss', ['-lntH', `sport = :${port}`], true).trim() !== ''; }
async function preflight() {
  run('id', [config.serverUser], true);
  // Check as the actual service user: missing/unreadable keys must fail before launch.
  run('runuser', ['-u', config.serverUser, '--', process.execPath, resolve(root, 'scripts/check-identities.mjs')]);
  await access(resolve(root, 'dist/src/agents/a2a.js'));
  await access(resolve(root, 'dist/src/agents/mcp.js'));
  for (const row of selected) {
    if (owned(row) && run('systemctl', ['show', unit(row), '-p', 'ActiveState', '--value'], true).trim() !== 'inactive') throw new Error(`${unit(row)} already running or failed; stop the lab before updating`);
    if (occupied(row.port)) throw new Error(`Port ${row.port} occupied; no process was stopped`);
    await access(resolve(root, '.state', row.id));
    if (row.kind === 'hermes') {
      await access(resolve(root, 'vendor/hermes-agent/.venv/bin/python'));
      if (mode === 'gateway') {
        await access(resolve(root, '.state', row.id, 'config.yaml'));
        await access(resolve(root, '.state', row.id, '.env'));
        const secrets = await readFile(resolve(root, '.state', row.id, '.env'), 'utf8');
        if (/^\s*(?:export\s+)?(?:A2A_|HERMES_HOME|PYTHONPATH|PATH|LD_|NODE_)/m.test(secrets)) throw new Error('Hermes .env must contain provider credentials only; listener/runtime settings are managed by instances.json');
      }
    }
  }
}
async function waitReady(row) {
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      const res = await fetch(endpoint(row) + (row.kind === 'hermes' ? '/.well-known/agent-card.json' : '/healthz'), { signal: AbortSignal.timeout(1000) });
      const body = await res.json();
      if (res.ok && (row.kind === 'hermes' ? body.name === row.id : body.instance === row.id)) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`${row.id} did not become ready`);
}
if (action === 'preflight') {
  await preflight(); console.log('Ports, ownership and artifacts verified; no service changed');
} else if (action === 'start') {
  await preflight();
  // Aggregate cap applies even when all five instances run simultaneously.
  await ensureSlice();
  const started = [];
  try {
    for (const row of selected) {
      const state = resolve(root, '.state', row.id);
      const env = row.kind === 'hermes' ? [`HERMES_HOME=${state}`, `PYTHONPATH=${root}/vendor/hermes-agent`, 'PYTHONDONTWRITEBYTECODE=1', `A2A_HOST=${config.host}`, `A2A_PORT=${row.port}`, `A2A_AGENT_NAME=${row.id}`, `A2A_PUBLIC_URL=${endpoint(row)}/`] : [`BIND_HOST=${config.host}`, `PORT=${row.port}`, `INSTANCE_ID=${row.id}`, `PUBLIC_URL=${endpoint(row)}/`, `LEDGER_PATH=${state}/ledger.jsonl`];
      env.push(...Object.entries(identityEnvironment(row.id)).map(([key,value]) => `${key}=${value}`));
      const command = row.kind !== 'hermes' ? [process.execPath, `${root}/dist/src/agents/${row.kind}.js`] : mode === 'transport' ? [`${root}/vendor/hermes-agent/.venv/bin/python`, `${root}/scripts/hermes-transport-fixture.py`] : ['/bin/bash', `${root}/scripts/hermes-run.sh`, row.id];
      const props = [`Description=${marker(row)}`, `Slice=${sliceUnit}`, `WorkingDirectory=${root}`, `CPUQuota=${row.cpuQuota}`, `MemoryMax=${row.memoryMax}`, 'MemorySwapMax=0', 'TasksMax=64', 'Nice=15', 'UMask=0077', 'NoNewPrivileges=true', 'PrivateTmp=true', 'ProtectSystem=strict', `ReadWritePaths=${state}`, 'TimeoutStopSec=20'];
      if (row.kind === 'hermes' && mode === 'gateway') props.push(`EnvironmentFile=${state}/.env`);
      run('systemd-run', ['--collect', `--unit=${unit(row)}`, `--uid=${config.serverUser}`, `--gid=${config.serverUser}`, ...props.flatMap(p => ['-p', p]), '--setenv', `HOME=${state}`, ...env.flatMap(e => ['--setenv', e]), ...command]);
      started.push(row); await waitReady(row);
    }
  } catch (error) {
    for (const row of started.reverse()) if (owned(row)) run('systemctl', ['stop', unit(row)]);
    throw error;
  }
  console.log(`Ready: ${selected.map(row => row.id).join(', ')}; Hermes mode=${mode}. No boot autostart.`);
} else if (action === 'stop') {
  // Validate the whole inventory first; never stop an unrelated same-name unit.
  const managed = instances.filter(owned);
  for (const row of managed) run('systemctl', ['stop', unit(row)]);
} else if (action === 'status') {
  for (const row of instances) console.log(row.id, endpoint(row), owned(row) ? run('systemctl', ['show', unit(row), '-p', 'ActiveState', '--value'], true).trim() : 'not installed');
} else if (action === 'integration') {
  const topology = process.argv[3] ?? '--native';
  if (topology !== '--native' && !/^[a-z0-9-]+$/.test(topology)) throw new Error('Expected a configured topology ID or --native');
  const state = resolve(root, '.state');
  await access(resolve(root,'dist/src/integration/runner.js'));
  await ensureSlice();
  // On-demand fixtures bind ephemeral loopback ports; this job never manages production units.
  run('systemd-run', ['--wait','--pipe','--collect',`--unit=oan-lab-integration-${process.pid}`,`--uid=${config.serverUser}`,`--gid=${config.serverUser}`, '-p', `Slice=${sliceUnit}`,
    '-p',`WorkingDirectory=${root}`,'-p','CPUQuota=50%','-p','MemoryMax=1200M','-p','TasksMax=128','-p','Nice=15','-p','UMask=0077',
    '--setenv',`HOME=${state}/build-home`,'--setenv','PATH=/usr/bin:/bin',
    ...(process.env.OAN_LAB_TOPOLOGIES ? ['--setenv',`OAN_LAB_TOPOLOGIES=${process.env.OAN_LAB_TOPOLOGIES}`] : []),
    '/usr/bin/timeout','90',process.execPath,`${root}/scripts/run-integration.mjs`,topology,'--require-ready']);
} else if (action === 'test') {
  for (const row of selected) { if (!owned(row)) throw new Error(`${row.id} is not managed by this checkout`); await waitReady(row); }
  const args = ['-u', config.serverUser, '--', 'env', 'PATH=/usr/bin:/bin', 'timeout', '60', process.execPath];
  run('runuser', [...args, `${root}/node_modules/tsx/dist/cli.mjs`, `${root}/scripts/smoke-native.ts`]);
  if (mode === 'transport') run('runuser', [...args, `${root}/node_modules/tsx/dist/cli.mjs`, `${root}/scripts/smoke-hermes-transport.ts`]);
} else throw new Error('Usage: sudo node scripts/server.mjs preflight|start|test|status|stop [--hermes-transport|--hermes-gateway], or integration [topology-id|--native]');
