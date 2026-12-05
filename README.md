<!-- Copyright (c) 2026 OpenAgenet contributors -->
<!-- Initial author: JINLIANG XU; Email: jlxufly@gmail.com -->
# OAN Identity Stack Testbed

[English](README.md) | [简体中文](README.zh-CN.md)

OpenAgenet (OAN) identity components, native-protocol adapters, and repeatable integration and acceptance tests.

This repository is the testbed for validating the OAN identity stack, protocol adaptation, and security boundaries. It is distinct from `oan-agent-e2e-demos`, which presents business-oriented multi-agent scenarios such as e-commerce, cross-border data verification, and AI for Science.

The testbed converts component-level claims into executable compositions. It
starts deterministic A2A, MCP, HTTP, Hermes, Runtime, Sidecar, and Gateway
processes; assigns real or isolated OAN identities; drives native protocol
objects through the protected boundaries; and observes both the verification
result and the independently recorded business side effect.

It is designed for developers and security reviewers working across repository
boundaries. A failing case should identify whether the defect belongs to the
SDK, Runtime, Gateway, Sidecar, native adapter, identity material, service
contract, or test harness, rather than reporting only that a large demo failed.

The environment runs without an LLM by default so cryptographic, protocol, and
state-machine failures are deterministic. Optional Hermes model-backed modes
can be tested separately without changing the acceptance meaning of the native
identity and transport gates.

## Current Capabilities

- fixed A2A, MCP, HTTP, and Hermes instances with documented ports, budgets,
  state directories, upstream versions, and repeatable local/Ubuntu launchers;
- reusable registered lab controllers and resources plus isolated current VC/VP
  fixtures for tests that must not treat historical credentials as current;
- SDK and Community Skill registration, discovery, controller, publication,
  identity-handoff, and lifecycle integration cases;
- Identity Runtime storage, key-provider, policy, mutual verification, VP,
  replay, receipt, publication recovery, and native proof cases;
- Sidecar and Gateway tests using real authenticated IPC, protected ingress,
  outbound presentation, response proof, direct-backend rejection, and cleanup;
- native MCP stdio/Streamable HTTP, A2A task/message, ordinary HTTP, SSE,
  cancellation, retry, tampering, wrong audience, expiry, and replay cases;
- official-network read-only inspection and explicitly guarded write-mode
  registration with sanitized per-run evidence;
- local Windows and repeatable Ubuntu workflows that run as scoped users and
  avoid restarting or modifying production OAN services;
- machine-readable topology requirements, capability probing, pass/fail/blocked
  results, report redaction, and coverage validation.

The acceptance model observes two independent facts: what the OAN component
reported and whether the protected business operation actually executed. A
rejection case must produce the expected bounded reason and zero unauthorized
side effects; response-tampering cases may observe one backend execution but
must prove that the caller rejected the untrusted result.

Implemented scenarios span L0 registration/discovery, L1 evidence and mutual
verification, and L2 identity-bound business calls for selected Runtime,
Sidecar, Gateway, Skill, MCP, A2A, HTTP, and Hermes paths. Inventory entries
whose real adapter or environment is unavailable remain explicitly blocked
rather than being counted as passes.

## Instances and scope

The single source of listener parameters is `config/instances.json`. Launchers, server deployment and live smoke clients read this file. Node **22** is the development and deployment baseline; `.nvmrc`, package engines, Node types and CI agree. Ubuntu 22.04/24.04 runs native processes without containers.

| Instance | Implementation | Loopback port | CPU ceiling | Memory ceiling | Private state |
|---|---|---:|---:|---:|---|
| a2a-a | Official A2A JS SDK, deterministic executor | 4101 | 15% | 192 MB | `.state/a2a-a` |
| a2a-b | Official A2A JS SDK, deterministic executor | 4102 | 15% | 192 MB | `.state/a2a-b` |
| mcp | Official MCP SDK, stateless Streamable HTTP | 4201 | 15% | 192 MB | `.state/mcp` |
| hermes-a | Pinned native Hermes adapter or gateway | 4301 | 20% | 384 MB | `.state/hermes-a` |
| hermes-b | Pinned native Hermes adapter or gateway | 4302 | 20% | 384 MB | `.state/hermes-b` |

A common systemd slice caps all five server processes together at 60% of one CPU, 1536 MB memory, zero swap and 256 tasks. Each service has its own lower limit, low scheduling priority, private temporary directory, restricted writes and mode-0077 file creation. These are lab budgets; model-backed gateways may require a separately reviewed budget. Provider credentials and runtime state are ignored by Git; the explicitly selected lab identity materials are versioned in this private repository.

A2A uses `@a2a-js/sdk` 1.3.0 / A2A 1.0 JSON-RPC, including tasks, SSE events, artifacts, query and cancellation. Its Card advertises streaming and disables push callbacks. MCP uses `@modelcontextprotocol/sdk` 1.32.1 with native initialize/version negotiation and tool schemas. GET/DELETE `/mcp` return 405 for this stateless profile. MCP also validates local Host headers with official middleware. Echo/ledger operations are deterministic fixtures with no LLM credentials. A2A task storage is in memory and resets on restart.

Hermes is the actual `NousResearch/hermes-agent` source pinned in `config/upstreams.json`. **Transport mode** runs its upstream A2A adapter unchanged and supplies a deterministic response handler instead of a model. **Gateway mode** runs the real CLI/gateway and requires separately configured model/provider credentials. The two modes use the same per-instance ports, so they cannot run together. Full gateway/model-backed turns remain unverified. Neither mode currently implements OAN identity integration.

`scenarios/manifest.json` tracks future L0, L1, independent mutual verification and L2 work. A completed handshake alone does not enforce identity on subsequent business requests. Detailed designs belong in `oan-design-docs`.

## Identity integration testing without a model

### Reusable registered lab identities

Two self-controlled controllers and five independently keyed resources were registered with the official OAN Registrar on 2026-10-17 using the community Skill. `config/oan-identities.json` maps every instance to its real DID, controller, identity reference and material paths. Controller A manages `a2a-a`, `a2a-b` and `mcp`; Controller B manages `hermes-a` and `hermes-b`. Non-native topologies reference resource identities, never controller keys for peer communication.

Run `node scripts/check-identities.mjs` to check local materials and key bindings without publishing or registering again. Identity files are under `.state/identities/controllers/<controller-id>/` and `.state/identities/resources/<instance-id>/`. Each folder contains `identity.json` (unencrypted local private key for signing), `did-document.json` (public DID/key/controller metadata), `registration-vc.json` (the October registration receipt retained for historical native-lab reproduction), `registration-response.json` (original receipt), and `verification.json` (registration/status/discovery observations). These retained credentials use the retired format and must not be treated as current positive VC/VP or admission fixtures. Current gates create isolated W3C VC Data Model 2.0 credentials; production-style runs must obtain a current credential before enabling VP-required policy. Resource folders also preserve the historical controller-authorized credential retrieval result. Original Skill identity-store files and registration receipts remain in the same `.state/identities` tree.

The manifest contains relative references. At the repository owner's explicit request, the seven lab identities, including their unencrypted private keys, VC/receipt bundles and original Skill store, are versioned under `.state/identities/` in this private repository for reproducible tests. Keep this repository private and restrict access to lab operators. Other runtime state and provider/SSH/operator credentials remain excluded. Local assembly tooling and machine-specific location configuration remain ignored. Cloning restores the test identity files; no server identity installation is implied. CLI receipts retain original absolute paths as historical evidence; use `config/oan-identities.json` for portable material references. The five resource DID documents now advertise same-host loopback service endpoints: A2A A/B at `http://127.0.0.1:4101/` and `http://127.0.0.1:4102/`, MCP at `http://127.0.0.1:4201/mcp`, and Hermes A/B at `http://127.0.0.1:4301/` and `http://127.0.0.1:4302/`. Their OAN package version is `0.1.0.2`, a metadata revision of the unchanged `0.1.0` implementation. Registration descriptions explicitly identify them as local-test resources. A loopback address refers to the caller's own machine: another user must run the matching lab services locally to use these addresses. The repository URL remains source material. Native and Hermes transport smoke clients read service endpoints from the saved DID documents and reject endpoints inconsistent with the isolated lab port configuration. Old reusable projections are retained under each resource's `history/<package-version>/` directories, alongside immutable Skill receipts.

Deployment identity assignment is fixed by `config/oan-identities.json` and `scripts/identity-config.mjs`. The local launcher, Ubuntu systemd launcher and Hermes launcher supply `OAN_RESOURCE_DID`, `OAN_CONTROLLER_DID`, `OAN_IDENTITY_FILE`, `OAN_DID_DOCUMENT_FILE`, `OAN_REGISTRATION_VC_FILE` and `OAN_SERVICE_ENDPOINT` for each instance. Paths are resolved relative to this checkout, so moving or cloning the repository retains the same DID and private key. These variables are local integration hooks; upstream protocol processes do not automatically gain OAN authentication by receiving them. Controller private keys remain in the versioned controller/store directories for registration management and are not supplied as agent signing paths.

Ubuntu preparation restricts identity directories/files to mode 700/600 and checks them as `oan-lab`. Server start also checks all seven identities as the service user before launching any process. Missing keys, incorrect DID/controller bindings or mismatched loopback ports fail startup; deployment never silently creates or registers replacement identities. Keep all five resource DIDs and two controller DIDs stable across redeployments. The shared `oan-lab` OS account is an isolation limit, not per-agent key access enforcement.

All seven identities were observed in Discovery; document hashes, controller bindings and local key pairs were checked. Both controllers successfully retrieved the VCs of their managed resources using local signatures. These checks do not implement protocol L1/L2, independent VC/governance verification, or authenticated sessions. Existing native fixture behavior is unchanged.

The default lab does **not** require an LLM or provider API key. Deterministic business responses make identity failures reproducible and keep protocol/cryptographic checks independent of model behavior. Native protocols and, as they are implemented, real OAN signing/verification must still execute; a mocked identity verifier is not evidence of OAN integration.

| Test layer | Intended assertions | Model required? | Current status |
|---|---|---|---|
| Native baseline | Real A2A/MCP wire formats, tasks, tools and errors | No | Executable |
| L0 | Resource registration, discovery and DID-to-endpoint mapping | No | Executable |
| L1 | DID/credential validation, trust/status checks and independent mutual verification | No | Executable for implemented adapters |
| L2 | Bind actual requests/results to identities; reject tampering, impersonation, expiry, replay and unauthorized calls before business side effects | No | Executable for implemented Runtime/Sidecar/Gateway paths |
| Agent behavior | Autonomous resource selection and Skill-driven identity workflows | Optional model-backed test | Not covered |

The Hermes transport fixture validates its native adapter with a deterministic handler. It does not exercise the full Gateway/model execution path. Gateway mode is optional for later end-to-end agent behavior tests and is not part of the default test gate. Each peer should use its own resource DID and key when OAN integration is added; controller keys must not silently replace peer identities.

## Repository layout

- `config/`: shared instance parameters, pinned upstream revisions and credential-free examples.
- `src/agents/`: native A2A and MCP fixtures; `src/shared/`: isolated execution ledger.
- `scripts/`: Ubuntu preparation, scoped systemd lifecycle, upstream installation and official-client smoke tests.
- `tests/`: HTTP protocol interoperability and deployment configuration rejection tests.
- `scenarios/`: explicit implemented/planned integration coverage.
- `.state/identities/`: versioned test identity materials, including seven private signing keys, for this private lab only.
- Other `.state/` contents, `vendor/`, `dist/`, `node_modules/`: ignored runtime state, upstream source and generated dependencies/artifacts.

## Official end-to-end demo

`official-e2e-demo` is an explicit demonstration against the deployed official
Registrar, Discovery and Root status surfaces. Its default read-only mode reuses
the seven fixed identities in `config/oan-identities.json`: two controllers, two
A2A resources, one MCP server and two Hermes resources exposed through the Hermes
A2A binding. It checks
official node health, resolves every resource by DID, searches Discovery by task
description, and compares the published DID Document, package version,
controller binding, protocol binding and same-host loopback endpoint.

```sh
npm run official:e2e
# Optional same-host protocol probes (the five services must already be running):
node scripts/official-e2e-demo.mjs --probe-local
```

The generated report is sanitized and written with mode `600`. Results are
reported separately as `passed`, `failed`, `blocked`, `unsupported` or
`not-run`. The demo does not claim Root cryptographic verification when the
official deployment has not exposed a trusted Root public-key anchor, and it
does not claim mutual or L2 protection without a configured real Runtime,
Sidecar or Gateway adapter. Loopback endpoints work only when the matching lab
services run on the same Ubuntu host.

The default flow never writes to the official Registrar. Production writing has
a double opt-in: the command-line switch and environment variable must both be
present. It reuses the two fixed controllers only for authorization, creates five
new resource identities for the current run, waits for Discovery propagation and
then applies the same Registrar, Root, DID Document, protocol and task-query
checks. It never revises the five fixed resource DIDs.

```powershell
$env:OAN_OFFICIAL_E2E_ALLOW_WRITES = '1'
npm run official:e2e:write
Remove-Item Env:OAN_OFFICIAL_E2E_ALLOW_WRITES
```

Each run is stored under `.state/official-runs/<run-id>` with mode-restricted
identity, DID Document, registration VC and receipt files. These generated files
are ignored by Git. Private keys, registration credentials and their local paths
are never printed or copied into the sanitized report.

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

Use a dedicated checkout under `/data/oan`, for example `/data/oan/labs/agent-integration/work`. Stop only lab services before updating source. Deploy all tracked files, including `.state/identities/` and `config/oan-identities.json`. Do not blanket-exclude `.state/` from source uploads: that would omit the fixed identity keys. Preserve other existing `.state/` runtime/provider configuration and `vendor/`; exclude `.git`, `node_modules`, `dist`, provider/SSH/operator credentials and generated runtime state. A Git checkout or `git archive HEAD` includes the approved identity fixtures. Restore the tracked identity snapshot from the chosen commit instead of preserving stale copies from an older deployment. Do not sync onto an existing OAN source directory. Parent directories must already permit traversal by `oan-lab`; the scripts never chmod shared OAN directories.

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

G0–G2 drivers exercise SDK/Skill/tool registration against a test-only loopback HTTP contract service, public evidence inspection, local vault persistence and publication recovery. This contract service is not the production Rust Registrar. No default test registers against production. G3/G4 add durable mutual verification and synchronous native L2 gates described below. Stateful MCP, cancellation/streaming tools, A2A push callbacks, full Hermes native outbound and persistent A2A task recovery remain later gates.

## G3/G4 synchronous acceptance

Run `tools-mutual`, `runtime-mcp-stdio-l2`, `runtime-mcp-http-l2`, `runtime-a2a-l2`, `runtime-http-l2`, and `skill-protected-call` individually with `node scripts/run-integration.mjs <id> --require-ready`. Run `node --test test-cases/g3-g4/*.test.mjs` for real disk/CLI recovery, concurrent operation receipts, native errors and response-loss tests. Mutual has 11 cases; each L2 topology has 16. G5 complete topologies intentionally remain blocked.

These reviewed drivers own their protected native fixture. The runner does not also expose an unprotected business endpoint. Runtime performs all cryptography, evidence/session/policy checks, native object binding and durable replay; lab code supplies routing, faults and an independent execution ledger. Real MCP tools/list and A2A Card digests are pinned. Ephemeral loopback endpoints are explicit lab overrides, not changes to registered production endpoints. SDKs stay pinned to MCP 1.32.1/protocol 2025-11-25 and A2A 1.3.0/protocol 1.0.

`skill-hermes-mutual` additionally requires `OAN_HERMES_ROOT` and `OAN_HERMES_PYTHON` pointing to the pinned Hermes source/runtime. `config/hermes-native-source-hashes.json` checks Python sources from commit 8259f4ad805f23fc15e1138aded1530ea28da64c, including archive installs without Git metadata. Native skill_view loads the installed community instructions and terminal_tool executes the real Skill CLI against durable Runtime. Public signed transcripts use CLI JSON files because Hermes terminal redaction rewrites JWT-shaped JWS strings. No LLM/provider credentials are required. Set `OAN_LAB_TIMEOUT_MS=300000` for this slower host test; absent Hermes stays blocked.

`scripts/verify-g3-g4.sh` runs sequential Ubuntu acceptance under a caller-provided unprivileged/resource-limited environment. Production services are not managed. Pinned Root snapshots establish bounded registration evidence, not live governance/revocation. Session expiry is currently 60 seconds. Identity keys remain in the approved private lab fixture and never enter component repositories or test reports. Components run independently of this lab after development.

## Integration acceptance requirements

The detailed L0/L1/mutual/L2 scenarios and component-by-component implementation requirements are maintained in [test-cases/README.md](test-cases/README.md) and [test-cases/requirements.json](test-cases/requirements.json). Validate coverage with `npm run integration:validate`; an unavailable real adapter remains `blocked` and cannot be counted as a pass.

## Composable integration scenarios

`config/topologies.json` selects the protocol, integration path and acceptance depth independently. `src/integration/contracts.ts` defines the lab adapter contract; it is not a new OAN protocol. The seven owner-approved lab identities and official service URL are included; production operator and provider credentials are excluded. An adapter receives a local fixture address (or stdio process description), selected public actor references and a private run directory. It configures the **real** OAN component and performs actual operations through its public API. Keys remain in the configured Runtime/Key Provider.

```sh
# Run four deterministic native fixtures/clients; each has an isolated execution ledger.
npm run integration:native
# Run the inventory: unfinished real-component scenarios report blocked.
npm run integration
# A targeted scenario, failing the gate when blocked:
node scripts/run-integration.mjs sidecar-a2a-l2 --require-ready
# Resource-limited on Ubuntu, without starting/stopping the persistent five services:
sudo node scripts/server.mjs integration --native
```

Native runs start on-demand A2A, MCP Streamable HTTP and generic HTTP backends on ephemeral loopback ports; MCP stdio uses the official SDK transport in a child process. Fixtures clean up after each run. The HTTP fixture exposes `/inspect` to preserve method, raw target/query, duplicate header order and exact body bytes, and `/record` for independently observed business execution. Shared MCP handlers serve both transports. These extra objects do not require more permanently deployed services or a model.

Reports are written with mode 600 under `.state/integration-reports/<run-id>/report.json`. Status is `passed`, `failed` or `blocked`; a native pass never raises identity depth. `--require-ready` exits nonzero for blocked scenarios. Normal inventory runs permit blocked entries for development. Raw adapter errors and identity bundles are excluded from reports; adapter code itself must also avoid writing secrets to stdout/stderr. Components/versions are reported by the real adapter and must be independently reviewed before release acceptance.

### Connect real components

Copy `config/topologies.json` into ignored `.state/topologies.local.json`. Set `OAN_LAB_TOPOLOGIES=.state/topologies.local.json` for local runs. For each enabled non-native entry, add two distinct **existing resource** identities as public references:

```json
{
  "actors": {
    "caller": { "identityRef": "local-caller-reference", "did": "<actual caller resource DID>", "role": "resource" },
    "resource": { "identityRef": "local-resource-reference", "did": "<actual target resource DID>", "role": "resource" }
  }
}
```

Replace angle-bracket placeholders with real DIDs; no invented DID should be registered. Implement the selected trusted local `adapterModule` using the exported `Adapter` interface. The adapter factory must probe actual capabilities before setup; unknown versions or missing implementations must remain blocked. Never import an adapter supplied by an untrusted peer. The runner validates actor separation but does not replace DID parsing, trust-chain verification or IPC authorization inside OAN components.

- `setup`: configure the two runtimes/identities, protected client and ingress, expected target, allowed operation and isolated policy. L2 proxies must prevent direct unauthenticated backend execution; binding a bare backend to loopback alone is insufficient. Keep fixture ledger observation separate from the component's verification report.
- `exercise`: L0 performs isolated registration/discovery and checks DID/endpoint mapping; L1 checks actual identity/VC/trust/status; `mutual` finishes both confirmations without invoking business work; L2 invokes `record` (or `record:<value>` for A2A), verifies the returned result and only then marks it trusted.
- Faults: tamper a signed request/response, use a wrong audience/identity, expire proof, repeat an accepted request, bypass protected ingress, or forge principal context. Report exact rejection codes. For replay, accept the original once and reject the repeated request. For response tampering, one valid backend execution is expected but the client must reject the result. Other rejection cases require zero executions for that marker.
- `close`: stop only this run's components and close IPC/child processes, including partial setup failures. Hermes adapters must use the pinned runtime's actual outbound/MCP/Skill entry and supply an execution observer for L2; the existing inbound transport fixture alone cannot validate these paths.

The inventory includes SDK and no-Skill L0, embedded MCP L1, embedded MCP stdio/HTTP/A2A L2, Sidecar MCP/A2A L2, Gateway HTTP L2, Hermes outbound and MCP, Skill mutual verification and an optional protected Skill call. The G2 SDK/Skill/tools L0 and MCP/A2A L1 adapters are executable. Other topology drivers remain a development queue; their inventory presence does not mean that they pass.

### Repeat G0–G2 checks on Ubuntu

Place the current SDK, community Skill, Runtime and testbed sources in sibling directories inside a dedicated workspace under `/data/oan`. Include the public `oan-protocol-common/test-fixtures` used by SDK tests. Run `bash oan-identity-stack-testbed/scripts/verify-g0-g2.sh` as an unprivileged test user with Node 22 and Rust on PATH, within a resource-limited job. Keep HOME, npm/Cargo cache and temporary paths inside that isolated run directory. The script emits individual logs and exit codes to the sibling `evidence` directory and stops at the first failure.

It builds and typechecks all four repositories, runs their default tests, cross-language G0 vectors, G1/G2 gate cases, Runtime lab cases, F1–F5 regressions, four native topologies and five G2 topologies. Existing SDK node-import tests use a generated temporary identity through `OAN_GENESIS_REGISTRAR_DIR`; production genesis keys are unnecessary. The community Skill is linked to the exact sibling SDK for this run without changing its published dependency or lockfile. F1–F5 retain the real observation freshness limit; refresh public snapshots explicitly if they have expired. This script never installs system services or restarts production processes. Run the optional live Discovery check separately and record it as read-only evidence.

Acceptance revision 2 provides layer-specific positive/negative gates plus opt-in lifecycle, isolation and A2A stream suites through `*-complete` topologies. Real drivers for those suites remain pending; declaring a fault capability alone does not certify it. Cross-language vectors, provider portability, publication recovery, full Skill host execution and OAuth/Bearer coexistence additionally require the case-specific drivers described in `test-cases/README.md`. Add and run those cases before claiming full design acceptance. Mutual verification does not imply protection of subsequent ordinary calls; stdio does not imply remote mutual authentication. All current fixtures share an OS user and cannot prove hostile-process identity isolation; use authenticated IPC or separate OS accounts for that acceptance test. Keep all registration tests on an explicitly selected isolated test topology; default scenarios do not contact production OAN nodes.
