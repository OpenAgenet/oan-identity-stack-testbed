<!-- Copyright (c) 2026 OpenAgenet contributors -->
<!-- Initial author: JINLIANG XU; Email: jlxufly@gmail.com -->
# OAN Agent Integration Lab

OpenAgenet (OAN) native-protocol agent services and repeatable identity integration tests.

## Instances and scope

The single source of listener parameters is `config/instances.json`. Launchers, server deployment and live smoke clients read this file. Node **22** is the development and deployment baseline; `.nvmrc`, package engines, Node types and CI agree. Ubuntu 22.04/24.04 runs native processes without containers.

| Instance | Implementation | Loopback port | CPU ceiling | Memory ceiling | Private state |
|---|---|---:|---:|---:|---|
| a2a-a | Official A2A JS SDK, deterministic executor | 4101 | 15% | 192 MB | `.state/a2a-a` |
| a2a-b | Official A2A JS SDK, deterministic executor | 4102 | 15% | 192 MB | `.state/a2a-b` |
| mcp | Official MCP SDK, stateless Streamable HTTP | 4201 | 15% | 192 MB | `.state/mcp` |
| hermes-a | Pinned native Hermes adapter or gateway | 4301 | 20% | 384 MB | `.state/hermes-a` |
| hermes-b | Pinned native Hermes adapter or gateway | 4302 | 20% | 384 MB | `.state/hermes-b` |

A common systemd slice caps all five server processes together at 60% of one CPU, 1536 MB memory, zero swap and 256 tasks. Each service has its own lower limit, low scheduling priority, private temporary directory, restricted writes and mode-0077 file creation. These are lab budgets; model-backed gateways may require a separately reviewed budget. Provider credentials and state are ignored by Git.

A2A uses `@a2a-js/sdk` 1.3.0 / A2A 1.0 JSON-RPC, including tasks, SSE events, artifacts, query and cancellation. Its Card advertises streaming and disables push callbacks. MCP uses `@modelcontextprotocol/sdk` 1.32.1 with native initialize/version negotiation and tool schemas. GET/DELETE `/mcp` return 405 for this stateless profile. MCP also validates local Host headers with official middleware. Echo/ledger operations are deterministic fixtures with no LLM credentials. A2A task storage is in memory and resets on restart.

Hermes is the actual `NousResearch/hermes-agent` source pinned in `config/upstreams.json`. **Transport mode** runs its upstream A2A adapter unchanged and supplies a deterministic response handler instead of a model. **Gateway mode** runs the real CLI/gateway and requires separately configured model/provider credentials. The two modes use the same per-instance ports, so they cannot run together. Full gateway/model-backed turns remain unverified. Neither mode currently implements OAN identity integration.

`scenarios/manifest.json` tracks future L0, L1, independent mutual verification and L2 work. A completed handshake alone does not enforce identity on subsequent business requests. Detailed designs belong in `oan-design-docs`.

## Identity integration testing without a model

The default lab does **not** require an LLM or provider API key. Deterministic business responses make identity failures reproducible and keep protocol/cryptographic checks independent of model behavior. Native protocols and, as they are implemented, real OAN signing/verification must still execute; a mocked identity verifier is not evidence of OAN integration.

| Test layer | Intended assertions | Model required? | Current status |
|---|---|---|---|
| Native baseline | Real A2A/MCP wire formats, tasks, tools and errors | No | Executable |
| L0 | Resource registration, discovery and DID-to-endpoint mapping | No | Planned |
| L1 | DID/credential validation, trust/status checks and independent mutual verification | No | Planned |
| L2 | Bind actual requests/results to identities; reject tampering, impersonation, expiry, replay and unauthorized calls before business side effects | No | Planned |
| Agent behavior | Autonomous resource selection and Skill-driven identity workflows | Optional model-backed test | Not covered |

The Hermes transport fixture validates its native adapter with a deterministic handler. It does not exercise the full Gateway/model execution path. Gateway mode is optional for later end-to-end agent behavior tests and is not part of the default test gate. Each peer should use its own resource DID and key when OAN integration is added; controller keys must not silently replace peer identities.

## Repository layout

- `config/`: shared instance parameters, pinned upstream revisions and credential-free examples.
- `src/agents/`: native A2A and MCP fixtures; `src/shared/`: isolated execution ledger.
- `scripts/`: Ubuntu preparation, scoped systemd lifecycle, upstream installation and official-client smoke tests.
- `tests/`: HTTP protocol interoperability and deployment configuration rejection tests.
- `scenarios/`: explicit implemented/planned integration coverage.
- `.state/`, `vendor/`, `dist/`, `node_modules/`: ignored local runtime, upstream source and generated dependencies/artifacts.

## Local development

```sh
nvm use
npm ci --ignore-scripts
npm run typecheck
npm test
npm run build
npm run lab -- start
# Another terminal:
npm run lab -- check
npm run smoke:native
```

Stop the foreground launcher with Ctrl+C. Tests use temporary state and official SDK clients over HTTP. The local launcher starts only A2A A/B and MCP. Tests cover streams, artifacts, cancellation, schema failures without ledger writes, and deployment parameter rejection. This is interoperability smoke coverage, not full protocol certification.

## Repeatable Ubuntu server workflow

Use a dedicated checkout under `/data/oan`, for example `/data/oan/labs/agent-integration/work`. Stop only lab services before updating source. Preserve `.state/` and `vendor/` when replacing tracked source files; exclude `.git`, `node_modules`, `dist`, credentials and generated state from uploads. Do not sync onto an existing OAN source directory. Parent directories must already permit traversal by `oan-lab`; the scripts never chmod shared OAN directories.

```sh
# Once source is uploaded/updated, as administrator:
sudo bash scripts/prepare-server.sh
sudo node scripts/server.mjs preflight
sudo node scripts/server.mjs start
sudo node scripts/server.mjs test
sudo node scripts/server.mjs status
sudo node scripts/server.mjs stop
```

`prepare-server.sh` creates/reuses the unprivileged `oan-lab` account, assigns only this dedicated checkout to it, prepares independent homes, and runs npm install/checks/build in a resource-limited transient service. Node 22 must already be installed. It refuses occupied instance ports or running lab units before changing files. The build cache/home stay under `.state`. The initializer preserves existing Hermes config and private `.env` files. The verified server checkout is `/data/oan/labs/agent-integration-20261017/work`; use the same commands there for future test cycles.

`server.mjs` requires root, Ubuntu/Linux, Node 22 and a literal path under `/data/oan`. It validates all selected artifacts and ports before starting anything. Ports outside 4100–4399, duplicates, OAN-reserved ports and non-loopback hosts are rejected. A same-name unit is controlled only when its Description identifies this exact checkout. Concurrent runs from a different checkout are refused. If a process fails readiness, services started by that command are stopped. The workflow never kills port occupants or stops/restarts OAN services.

Services use transient systemd units `oan-lab-a2a-a`, `oan-lab-a2a-b`, `oan-lab-mcp`, `oan-lab-hermes-a`, `oan-lab-hermes-b`. They do not automatically start at boot. The only shared manager operation is `daemon-reload` to load the lab-only budget slice; it does not restart services. No Caddy routes, firewall rules, databases, production configuration or identity material are changed. `systemd-user.mjs` is retired; use this single server workflow.

```sh
journalctl -u oan-lab-a2a-a -f
journalctl -u oan-lab-hermes-a -f
# Update cycle:
sudo node scripts/server.mjs stop
# Update this dedicated checkout, preserving .state and vendor.
sudo bash scripts/prepare-server.sh
sudo node scripts/server.mjs start --hermes-transport
sudo node scripts/server.mjs test --hermes-transport
sudo node scripts/server.mjs stop
```

All listeners stay at `127.0.0.1`; use SSH forwarding for development. These fixtures have no OAN authentication and must not be published through production ingress. Foreground and systemd launchers cannot share the same ports. Changing a port in the configuration requires stopping the lab first; generated Hermes MCP configuration is preserved, so update its URL explicitly if the MCP port changes.

## Prepare Hermes and choose a mode

Use a current uv release, Git and Python 3.14 (managed uv installation is supported). Install dependencies as `oan-lab`, with writable HOME/cache under this checkout's `.state`, so no system Python environment changes. Run the upstream source fetch/install once:

```sh
# As oan-lab from this checkout, with HOME and uv cache under .state:
bash scripts/install-hermes.sh
npm run lab -- prepare-hermes
```

The source fetch checks upstream URL, commit and clean working tree. Frozen uv dependencies follow the pinned revision; Python older than 3.14 only satisfies its updater compatibility metadata. Large optional provider/tool extras are not implicitly installed by the lab.

Transport mode needs no provider credentials:

```sh
sudo node scripts/server.mjs start --hermes-transport
sudo node scripts/server.mjs test --hermes-transport
sudo node scripts/server.mjs stop
```

For gateway mode, stop transport mode first. As the lab user configure each independent home through native Hermes setup:

```sh
bash scripts/hermes-run.sh hermes-a setup
bash scripts/hermes-run.sh hermes-b setup
sudo node scripts/server.mjs start --hermes-gateway
sudo node scripts/server.mjs status
sudo node scripts/server.mjs stop
```

Listener/name/URL settings come from `instances.json`. Private `.state/hermes-*/.env` files must contain provider/model credentials only; the server rejects listener/runtime overrides such as `A2A_*`, `HERMES_HOME` and `PATH`. Do not overwrite setup-created `.env` files with examples. Keep mode 600 and never commit keys. Generated native MCP configuration points to the loopback MCP instance. `server test --hermes-gateway` checks Hermes readiness and the A2A/MCP baseline; it does **not** assert a model response. Transport smoke clients specifically expect the deterministic fixture and must not be used to claim full gateway/model validation. The server's read-only filesystem policy may require provider extras to be installed before starting a gateway.

## Verification record and limits

On 2026-10-17 Ubuntu 22.04 / system Node 22.23.1 passed install, typecheck, official-client tests, build and live A2A A/B + MCP calls. Pinned Hermes Python 3.14 installation/CLI startup and two native adapters passed official A2A client send/query/stream with a deterministic model handler. Tests ran as an independent user on loopback, then stopped. Seventeen existing production services retained their PIDs/start times/restart counts, configuration hashes were unchanged, and public website/Root/Registrar/Discovery/Forum checks returned 200.

OAN registration/discovery and mutual-auth/L2 tests remain future work; no test registers against production. Stateful MCP, cancellation/streaming tools, A2A push callbacks, cross-agent model calls and persistent A2A task recovery are not advertised features.
