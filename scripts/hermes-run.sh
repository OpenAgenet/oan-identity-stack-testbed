#!/usr/bin/env bash
# Copyright (c) 2026 OpenAgenet contributors
# Initial author: JINLIANG XU
# Email: jlxufly@gmail.com
set -euo pipefail
cd "$(dirname "$0")/.."
exec node scripts/hermes-launch.mjs "$@"
