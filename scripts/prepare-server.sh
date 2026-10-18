#!/usr/bin/env bash
# Copyright (c) 2026 OpenAgenet contributors
# Initial author: JINLIANG XU
# Email: jlxufly@gmail.com
set -euo pipefail
cd "$(dirname "$0")/.."
repo_dir="$(pwd -P)"
lab_parent="$(dirname "$repo_dir")"
runtime_home="$repo_dir/.state/build-home"
[[ "$PWD" == "$repo_dir" ]] || { echo 'Use the physical checkout path, without symlink components' >&2; exit 1; }
[[ "$(id -u)" == 0 && "$repo_dir" == /data/oan/* ]] || { echo 'Run with sudo from a dedicated checkout under /data/oan' >&2; exit 1; }
[[ -f package.json && -f scripts/instances.mjs ]] || exit 1
node -e 'if (Number(process.versions.node.split(".")[0]) !== 22) process.exit(1)'
# Fail before changing files if any lab port or unit is already active.
node --input-type=module - <<'JS'
import { execFileSync } from 'node:child_process';
import { instances } from './scripts/instances.mjs';
for (const row of instances) {
  if (execFileSync('ss', ['-lntH', `sport = :${row.port}`], {encoding:'utf8'}).trim()) throw new Error(`Port ${row.port} occupied; stop the lab before updating`);
  const state = execFileSync('systemctl', ['show', `oan-lab-${row.id}.service`, '-p', 'ActiveState', '--value'], {encoding:'utf8'}).trim();
  if (['active','activating','deactivating','reloading'].includes(state)) throw new Error(`Lab unit ${row.id} is busy`);
}
JS
if ! id oan-lab >/dev/null 2>&1; then useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin oan-lab; fi
# Ancestor directories must already permit traversal; never chmod shared OAN paths.
install -d -m 700 -o oan-lab -g oan-lab .state .state/build-home .state/cache .state/cache/uv
for instance in a2a-a a2a-b mcp hermes-a hermes-b; do install -d -m 700 -o oan-lab -g oan-lab ".state/$instance"; done
chown -R oan-lab:oan-lab "$repo_dir"
# Git preserves contents, not private file modes. Restrict the restored lab identities.
find .state/identities -type d -exec chmod 700 {} +
find .state/identities -type f -exec chmod 600 {} +
runuser -u oan-lab -- node scripts/check-identities.mjs
# Entire native install/test/build stays inside a bounded, low-priority cgroup.
systemd-run --quiet --wait --pipe --collect --unit="oan-lab-prepare-$$" --uid=oan-lab --gid=oan-lab \
  -p "WorkingDirectory=$repo_dir" -p CPUQuota=50% -p MemoryMax=1200M -p MemorySwapMax=128M -p TasksMax=128 -p Nice=15 \
  --setenv="HOME=$runtime_home" --setenv="npm_config_cache=$repo_dir/.state/cache/npm" --setenv="UV_CACHE_DIR=$repo_dir/.state/cache/uv" --setenv="UV_PYTHON_INSTALL_DIR=$runtime_home/.local/share/uv/python" --setenv="PATH=$lab_parent/.tools:/usr/bin:/bin" \
  /bin/bash -c 'bash scripts/install-ubuntu.sh && bash scripts/install-hermes.sh && node scripts/lab.mjs prepare-hermes'
printf '%s\n' 'Prepared. Start with: sudo node scripts/server.mjs start [--hermes-transport]'
