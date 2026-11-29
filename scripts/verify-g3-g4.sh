#!/usr/bin/env bash
# Copyright (c) 2026 OpenAgenet contributors
# Initial author: JINLIANG XU
# Email: jlxufly@gmail.com
set -euo pipefail
umask 077
workspace="$(cd "$(dirname "$0")/../.." && pwd)"
[[ "$workspace" == /data/oan/* && "$(id -u)" != 0 ]] || exit 1
[[ "$(node -p 'process.versions.node.split(".")[0]')" == 22 ]] || exit 1
report="$workspace/../evidence"
mkdir -p "$report" "$workspace/../tmp"
export TMPDIR="$workspace/../tmp"
export OAN_LAB_ROOT="$workspace/oan-identity-stack-testbed"
unset OAN_LAB_LIVE OAN_LAB_TOPOLOGIES
: > "$report/results.tsv"
step(){
  local name="$1" repo="$2"; shift 2
  echo "START $name"
  local code=0
  (cd "$workspace/$repo" && timeout 600 "$@") > "$report/$name.log" 2>&1 || code=$?
  printf '%s\t%s\n' "$name" "$code" >> "$report/results.tsv"
  if [[ "$code" != 0 ]]; then tail -60 "$report/$name.log"; return "$code"; fi
  echo "PASS $name"
}
for repo in oan-sdk-ts oan-community-skill oan-identity-runtime oan-identity-stack-testbed; do
  step "install-$repo" "$repo" npm ci --ignore-scripts --no-audit --no-fund
  if [[ "$repo" == oan-community-skill ]]; then step local-sdk "$repo" npm install --no-save --package-lock=false --ignore-scripts --no-audit --no-fund ../oan-sdk-ts; fi
  step "build-$repo" "$repo" npm run build
  step "typecheck-$repo" "$repo" npm run typecheck
  if [[ "$repo" != oan-sdk-ts ]]; then step "unit-$repo" "$repo" npm test; fi
done
step gates oan-identity-stack-testbed npm run test:gates
step coverage oan-identity-stack-testbed npm run integration:validate
step native oan-identity-stack-testbed node scripts/run-integration.mjs --native --require-ready
for topology in sdk-register-discover skill-register-discover tools-register-discover runtime-mcp runtime-a2a-l1 tools-mutual runtime-mcp-stdio-l2 runtime-mcp-http-l2 runtime-a2a-l2 runtime-http-l2 skill-protected-call; do
  step "$topology" oan-identity-stack-testbed node scripts/run-integration.mjs "$topology" --require-ready
done
step g3-g4-special oan-identity-stack-testbed node --test test-cases/g3-g4/*.test.mjs
step hermes oan-identity-stack-testbed env OAN_LAB_TIMEOUT_MS=300000 node scripts/run-integration.mjs skill-hermes-mutual --require-ready
echo 'G3-G4 verification passed. Sidecar/Gateway/stream gates are separate.'
