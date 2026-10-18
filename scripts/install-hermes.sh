#!/usr/bin/env bash
# Copyright (c) 2026 OpenAgenet contributors
# Initial author: JINLIANG XU
# Email: jlxufly@gmail.com
set -euo pipefail
cd "$(dirname "$0")/.."
command -v uv >/dev/null || { echo 'Install uv using its official instructions first.' >&2; exit 1; }
node scripts/hermes-source.mjs
# This pinned revision targets Python 3.14; older Python may install only updater compatibility dependencies.
uv sync --project vendor/hermes-agent --extra mcp --python 3.14 --frozen
vendor/hermes-agent/.venv/bin/hermes --help
printf '%s\n' 'Configure each independent HERMES_HOME before starting gateway run. No provider credentials have been created.'
