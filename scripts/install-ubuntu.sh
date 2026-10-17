#!/usr/bin/env bash
# Copyright (c) 2026 OpenAgenet contributors
# Initial author: JINLIANG XU
# Email: jlxufly@gmail.com
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "$(uname -s)" == Linux ]] || { echo "Ubuntu/Linux required" >&2; exit 1; }
command -v node >/dev/null
command -v npm >/dev/null
node -e 'if(Number(process.versions.node.split(".")[0])!==22)process.exit(1)'
npm ci --ignore-scripts
npm run typecheck
npm test
npm run build
printf '%s\n' 'Native baseline ready. Start with: npm run lab -- start'
