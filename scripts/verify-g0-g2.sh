#!/usr/bin/env bash
# Copyright (c) 2026 OpenAgenet contributors
# Initial author: JINLIANG XU
# Email: jlxufly@gmail.com
set -euo pipefail
umask 077

# Run in a dedicated sibling-repository workspace as an unprivileged user.
# The caller applies a CPU/memory/process budget (for example systemd-run).
workspace="$(cd "$(dirname "$0")/../.." && pwd)"
[[ "$workspace" == /data/oan/* ]] || { echo 'Expected workspace under /data/oan'; exit 1; }
[[ "$(node -p 'process.versions.node.split(".")[0]')" == 22 ]] || { echo 'Node 22 required'; exit 1; }
[[ "$(id -u)" != 0 ]] || { echo 'Run tests as an unprivileged test user'; exit 1; }
report="$workspace/../evidence"
mkdir -p "$report"
export TMPDIR="$workspace/../tmp"
mkdir -p "$TMPDIR"
export CARGO_BUILD_JOBS=1
export OAN_LAB_ROOT="$workspace/oan-identity-stack-testbed"
unset OAN_LAB_LIVE OAN_LAB_TOPOLOGIES
: > "$report/results.tsv"

step() {
  local name="$1" repo="$2"; shift 2
  echo "START $name"
  local started ended code
  started="$(date -u +%FT%TZ)"
  if (cd "$workspace/$repo" && timeout 600 "$@") > "$report/$name.log" 2>&1; then code=0; else code=$?; fi
  ended="$(date -u +%FT%TZ)"
  printf '%s\t%s\t%s\t%s\n' "$name" "$code" "$started" "$ended" >> "$report/results.tsv"
  if [[ "$code" != 0 ]]; then tail -80 "$report/$name.log"; return "$code"; fi
  echo "PASS $name"
}

for repo in oan-sdk-ts oan-community-skill oan-identity-runtime oan-identity-stack-testbed; do
  step "install-$repo" "$repo" npm ci --no-audit --no-fund --ignore-scripts
  if [[ "$repo" == oan-community-skill ]]; then
    # Test the exact sibling SDK changes; do not change the published dependency/lockfile.
    step install-local-sdk "$repo" npm install --no-save --package-lock=false --no-audit --no-fund --ignore-scripts ../oan-sdk-ts
  fi
  step "build-$repo" "$repo" npm run build
  if [[ "$repo" == oan-sdk-ts ]]; then
    # The legacy store-import unit needs a node-shaped directory, not production genesis keys.
    export OAN_GENESIS_REGISTRAR_DIR="$workspace/../tmp/generated-node"
    step generated-node-fixture "$repo" node --input-type=module -e '
      import {mkdir,writeFile} from "node:fs/promises";
      import {createOanIdentityRecord} from "./dist/packages/sdk-ts/src/index.js";
      const identity=await createOanIdentityRecord({label:"isolated-node-import",kind:"agent",resourceType:"skill"});
      const dir=process.env.OAN_GENESIS_REGISTRAR_DIR;
      await mkdir(dir,{recursive:true});
      await writeFile(dir+"/node.json",JSON.stringify({id:"isolated-test-node"}),{encoding:"utf8",mode:0o600});
      await writeFile(dir+"/identity.json",JSON.stringify(identity),{encoding:"utf8",mode:0o600});
    '
  fi
  step "typecheck-$repo" "$repo" npm run typecheck
  step "unit-$repo" "$repo" npm test
done

step g0-contract oan-identity-stack-testbed npm run g0:validate
step coverage oan-identity-stack-testbed npm run integration:validate
step g1-g2-gates oan-identity-stack-testbed npm run test:gates
step runtime-lab oan-identity-runtime npm run test:lab
step feasibility oan-identity-stack-testbed npm run feasibility
step native-topologies oan-identity-stack-testbed node scripts/run-integration.mjs --native --require-ready
for topology in sdk-register-discover skill-register-discover tools-register-discover runtime-mcp runtime-a2a-l1; do
  step "$topology" oan-identity-stack-testbed node scripts/run-integration.mjs "$topology" --require-ready
done
echo 'G0-G2 isolated verification completed; no production writes or service management requested.'
