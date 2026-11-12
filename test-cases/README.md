# Integration acceptance plan

This directory is the executable acceptance plan for `oan-identity-stack-testbed`. It is deliberately separate from the architecture documents: the testbed proves what a released identity-stack component or protocol adapter actually does, while the design documents define the target interfaces.

Run the inventory validator before adding or enabling an adapter:

```sh
npm run integration:validate
```

Run the G0 contract gate before starting a stage:

```sh
npm run g0:validate
```

`config/identity-profiles.json` freezes the tested algorithm, profile, transport, Root anchor, SDK version, and non-production fixture scope. `test-cases/error-codes.json` freezes security error semantics and nonce/handler ordering. `test-cases/traceability.json` maps requirements to owners, artifacts, and executable gates. The G0 validator checks these files, the two public evidence snapshots, and the absence of private material. It performs no network or production write.

The validator checks requirement references, distinct actor bindings against the checked-in public identity manifest, acceptance suites and protocol mappings. It does not verify remote trust or cryptographic correctness.

## G0–G2 executable review (2026-10-17)

Build the sibling SDK, community Skill and Runtime before running `npm run test:gates`.
For development against the sibling SDK, run `npm install --no-save --package-lock=false ../oan-sdk-ts` in the community Skill; this does not change its published dependency declaration. Use Node 22. Gate commands require sibling build output and fail when it is missing.

- `npm run g0:validate`: a real Runtime-generated compact JWS, exact prepared bytes, canonical payload, independent Rust and Runtime positive/negative verification.
- `npm run test:gates`: actual loopback HTTP registration for controller, self-held and externally controlled resources; DID/Identity/VC material consistency; Root/Registrar verification and encrypted Runtime import; SQLite restart after an accepted-but-disconnected submission; read-only recovery with no second registration POST; approved same-DID revisions and explicit version-conflict recovery; expired proof preflight; official MCP client and CLI policy/argument isolation.
- Run each of `sdk-register-discover`, `skill-register-discover`, `tools-register-discover`, `runtime-mcp`, `runtime-a2a-l1` separately with `node scripts/run-integration.mjs <id> --require-ready`. The CLI selects one topology per invocation.
- Runtime `npm test` covers LOC-01/02, EVD-03, concurrent import, key/lease locking, policy and approval mutation, and publication state transitions. SDK `npm test` covers EVD-01/02 and bounded public evidence, unsupported contexts without remote fetch, private VC binding, and policy/input snapshots. Community tests retain old L0/default-node/third-party/version-conflict workflows without a Runtime dependency.

The local contract server independently verifies wire hashes, resource/controller signatures and signed credential queries, then issues local Root/Registrar fixtures. It is **not the deployed Rust Registrar** and cannot prove production deployment or replace core protocol regression tests. Run-local copies preserve source lab identities; no production writes occur. L1 protocol drivers use native MCP/A2A discovery and Runtime inspection of signed public snapshots at an explicit fixture clock; they do not bind a business request to the ephemeral protocol endpoint or prove live governance/mutual authentication. Full G3–G7, streaming, remote deployment and broader SEC-01 network-fetch policy remain separately gated.

## Evidence levels

| Level | What the lab must prove | What does not count |
|---|---|---|
| L0 | Register/discover/query a resource and match its DID and published endpoint; report evidence availability separately | A local DID string without a remote record, or registration success inferred from HTTP status alone |
| L1 | One side validates the peer's OAN evidence, status, purpose, audience and freshness before a non-business operation | Signature-only verification, Discovery presence, or a self-signed document |
| Mutual | Both independent resource keys complete the challenge and final confirmation | A caller asserting the peer DID, a shared controller key, or a one-way handshake |
| L2 | The actual protocol request and response are bound to the two resource DIDs and authorization; all faults fail before an unauthorized side effect | Mutual verification followed by an unprotected call, or a boolean-only adapter result |

A pass is valid only when the adapter uses the real component API and the run ledger or an independently reviewed observer records the business effect. Missing component capability is `blocked`; it is never downgraded to a lower level.

## Official read-only E2E demo

`npm run official:e2e` is a separate production-read-only workflow. It is not a
replacement for isolated Registrar contract gates and never performs a
registration POST by default. It verifies the deployed official node status,
the five checked-in resource DIDs, DID lookup, task-description Discovery
lookup, endpoint/protocol binding and package lifecycle. `--probe-local` adds
native A2A Agent Card and MCP initialize/tools-list probes against the registered
loopback endpoints when the services are running on the same host.

The report deliberately distinguishes L0 publication/discovery from L1 Root
evidence, mutual challenge-response and L2 business protection. Root status or a
`rootProof` object alone is not a trusted cryptographic anchor; configure a
reviewed Root public-key source before marking L1 as passed. Mutual and L2 are
`unsupported`/`not-run` until a real Runtime/Sidecar/Gateway adapter performs
the operation and independently observes the effect. Hermes is reported by its
published A2A binding and pinned local protocol environment; it is not treated
as a universal Hermes plugin.

## Scenario groups

- **Publication:** `sdk-register-discover`, `tools-register-discover`. Uses an isolated registrar/discovery profile, verifies the same DID and endpoint, and checks idempotent update/reconcile. It must never contact production by default.
- **Runtime L1:** `runtime-mcp`. Imports the real identity bundle, validates DID Document/VC/package/root evidence and reports each evidence dimension separately.
- **Skill mutual:** `skill-hermes-mutual`. Exercises the community Skill path with Hermes' pinned runtime. It proves two resource identities, not controller substitution, and does not claim protected business calls.
- **Runtime L2:** `runtime-a2a-l2`, `runtime-mcp-stdio-l2`, `runtime-http-l2`. Uses the real protocol client, signed request/result binding, authorization-before-handler and independent execution observation.
- **Sidecar/Gateway L2:** `sidecar-a2a-l2`, `sidecar-mcp-l2`, `gateway-http-l2`. Verifies envelope continuity, direct-backend bypass rejection, tenant isolation and bounded delegation.
- **Hermes outbound:** `hermes-outbound-a2a-l2`, `hermes-mcp-l2`. Requires an actual pinned outbound/MCP adapter and observer; the inbound transport fixture is insufficient.

Every L2 scenario runs the required negative set: tampered request/response, wrong audience, wrong resource identity, expired proof, replay, bypass, forged principal, invalid evidence, unknown status, controller substitution, wrong purpose, missing confirmation, reflection and unauthorized operation. Additional protocol negatives cover duplicate headers/JSON keys, tool schema or task-id substitution, stream gaps, callback swaps and response correlation. For synchronous cases response tampering and replay each have one original legitimate effect, and zero additional effects; other synchronous negatives have zero effects. Extended suites have their own effect rules below.

## Requirements for component developers

The indexed component requirements are in [`requirements.json`](./requirements.json). Each requirement names its owning component, scenarios and acceptance evidence. Component work is complete only when its scenario adapter can report the required evidence fields through the lab contract and the negative case changes the independently observed effect count.

- `oan-identity-runtime`: provide import/verify, key-purpose policy, challenge state machine, durable replay, encrypted provider references, restart-safe publication reconcile and request/result binding. Expose structured reasons, not only `valid: false`.
- `oan-sdk-ts` and `oan-protocol-common`: provide canonical bytes, signer injection, OAN evidence verification and cross-language vectors without changing existing registration/discovery semantics. The common envelope must preserve audience, body digest, nonce and time checks.
- `oan-community-skill`: orchestrate L0 registration/discovery and mutual verification without owning private keys or cryptography; preserve the existing three registration flows and clearly distinguish controller management from resource signing. Skill-only success is never labelled L2.
- `oan-identity-sidecar`: enforce authenticated ingress and verified-principal propagation for A2A/MCP, bind request IDs and digests, reject forged headers and direct backend access, and support durable replay/stream lifecycle hooks.
- `oan-identity-gateway`: enforce TLS/target policy, tenant/session isolation and explicit bounded delegation; never infer identity from a URL, bearer token or forwarded header. It must expose an auditable observation of the downstream effect.
- Protocol adapters: map the selected A2A/MCP/Hermes versions exactly, including streams, callbacks, artifacts, tool schemas and errors. Unsupported modes return `blocked` with capability/version evidence.

## Required evidence record

Adapters should return `publication` for L0 and a `verification` record for L1/mutual/L2. The component-specific report must additionally retain (as redacted references) `signature`, `documentBinding`, `registrationEvidence`, `controllerBinding`, `instanceBinding`, `freshness`, `replay` and `authorization`. The lab report must contain no private key, token, raw VC or unredacted envelope. `evidenceRefs` are mandatory on positive results and both confirmations must be `confirmed` for mutual/L2. References are not independently verified attestations: review the adapter, inspect referenced sanitized evidence and compare component versions before release.

## Completion gates

1. Native protocol tests pass independently; they are only a baseline.
2. L0 publication tests pass against an isolated service profile.
3. L1 and mutual tests pass with real OAN evidence and two independent keys, including negative cases.
4. L2 passes for each protocol/path only after request, result, stream/callback and replay cases pass; no silent fallback.
5. Restart, storage, tenant isolation and report-redaction tests pass before a component is declared ready.

The current repository contains adapters as a development queue. A missing adapter or unimplemented Runtime workflow must remain visibly blocked until the corresponding component is implemented.


## Executable gate revision 2

The extension ABI remains `contractVersion: 1`; acceptance is tightened separately through report `schemaVersion: 2` and `acceptanceRevision: 2`. Existing adapters must advertise all required faults and return evidence references and both confirmation results. Missing fault capability produces `blocked`; a false assertion produces `failed`. Native adapters do not need OAN evidence.

L1 automatically tests `invalid-evidence`, `unknown-status`, and `controller-substitution`. Mutual adds wrong DID/audience/purpose, expiry, replay, missing final confirmation and reflection. These workflows must never invoke business handlers, including for replay. The `unknown-status` scenario selects a strict policy that requires current trust evidence; applications may expose an explicit bounded policy elsewhere, never label unknown as verified.

The `*-complete` topologies reuse each real adapter but require additional capability names. The ordinary topology pass covers synchronous calls only; release acceptance for those paths also requires the complete topology. An implemented fault handler must inject the fault at the real boundary; returning a hard-coded error is not valid.

| Suite/fault | Injection and observation | Expected marker effect count |
|---|---|---|
| lifecycle / restart-replay | Submit and accept a request, gracefully restart verifier using the same replay store and replay the exact envelope within its valid window | 1 total; replay rejected |
| lifecycle / concurrent-replay | Release identical signed requests concurrently to the same ingress; return the duplicate's rejection and observe all handlers | 1 total |
| lifecycle / vault-locked | Lock the selected identity then request a protected call; do not lock other fixture identities | 0 |
| isolation / wrong-tenant | Use a valid tenant-A session/key reference with a tenant-B route; exercise actual authorization | 0 |
| isolation / ipc-impersonation | Connect as an unauthorized OS principal or use an invalid IPC credential; do not merely set an untrusted header | 0 |
| stream / stream-gap | Accept one streaming record operation, omit a signed event before finalization | 1; result untrusted/incomplete |
| stream / stream-reordered | Accept one operation, swap signed sequence numbers/previousDigest ordering | 1; result untrusted |
| stream / artifact-substitution | Accept one operation, substitute final artifact bytes without changing its signed digest | 1; result rejected |
| stream / callback-substitution | Send a foreign-signed callback for a pending task before dispatching a business marker | 0; task remains pending |

IPC isolation acceptance needs separate Ubuntu users or authenticated IPC credentials. The default same-user Node tests validate harness logic only. Each adapter owns startup and bounded teardown of its test components, never production services. Stream cases currently use A2A Task semantics; do not advertise callback/artifact fault names as MCP streaming support.

## Endpoint and transport binding

The five registered agents retain their existing loopback endpoints. Integration fixtures deliberately use ephemeral ports to avoid interference with deployed agents. An adapter must explicitly provision a **test-only local route** from the expected resource DID to the fixture, retain the registered endpoint as separate evidence and disable that override outside the lab. A fixture route is not a new registered endpoint or proof that the public DID Document advertises that port.

`runtime-http-l2` and `gateway-http-l2` are HTTP-envelope fixtures signed with the existing A2A resource keys; they do not demonstrate an A2A call or a separately registered HTTP agent. Gateway HTTPS-only policy currently rejects these loopback HTTP backends. Keep its acceptance blocked until either isolated TLS ingress is implemented, or an explicit, narrowly scoped loopback test policy is reviewed and tested (no public HTTP fallback, redirect escape, DNS rebinding or disabled certificate validation). `runtime-mcp-stdio-l2` uses a local process profile, not a newly registered remote stdio endpoint.

## Detailed scenarios and release evidence

The following scenarios supplement the runner's synchronous and extended negative suites. **Design-only** means the steps and oracle are specified here but no real component driver exists yet. A runner unit-test double validates the gate, not the corresponding identity feature.

| Case | Prerequisite and action | Required oracle | Owner / current execution |
|---|---|---|---|
| PUB-01 | Isolated registrar; run self-held, controller and externally-controlled resource registration | Same three artifacts and DID bindings as current web flow; no key in server request | SDK, Skill / executable `test-cases/gates/publication.test.mjs` |
| PUB-02 | Reuse DID; update tags/use-cases without implementation version change, reconcile packageVersion | Stable DID/key, correct new package digest/proof, consistent discovery | Skill, SDK / executable same-DID revision and conflict; automatic suffix regression in Skill tests |
| PUB-03 | Drop registration response after commit, restart workflow then reconcile | Same candidate/DID; no blind new registration, remote uncertainty explicit | Runtime, Skill / executable SQLite restart, read-only credential recovery, expired-proof preflight |
| PUB-04 | Resolve all five fixed DIDs read-only via official defaults and configured isolated service | Correct published DID/endpoint; caller-selected arbitrary URLs rejected by host policy | SDK/tools / executable default/configured directory policy; optional five-DID live check in Runtime lab tests (not run by default) |
| EVD-01 | Substitute public key or package/VC/hash/Root claim in evidence cache | Precise invalid binding/signature verdict before business | Runtime, SDK / runner fault injection contract |
| EVD-02 | Trust status unavailable, expired or stale under strict policy | Unknown/rejected rather than verified; include source/version/observation time | Runtime / runner fault injection contract |
| EVD-03 | Request resource signature with controller key; separately test controller signing as its own DID | First denied; second only where explicitly authorized as its own principal | Runtime, Skill / negative contract; positive controller driver pending |
| SES-01 | Begin/accept/advance/final confirm on two independent resource hosts | Both local results confirmed, peer/audience/transcript/time/nonce bound | Runtime, Skill / runner confirmation gate |
| SES-02 | Omit confirm; reflect own challenge; change purpose/profile or downgrade negotiation | No mutual success, no business effect, recoverable failure state | Runtime / fault contract; profile downgrade driver pending |
| SES-03 | Duplicate/reorder handshake messages; concurrent sessions; restart mid-confirmation | Idempotent recovery or explicit fresh handshake; never cross-session completion | Runtime / design-only |
| LOC-01 | Agent A selects B keyRef; forge approval; mutate arguments after approval; expire lease | No signature, separate policy/lease reason and redacted audit | Runtime / executable `tests/runtime.test.ts`, `tests/host-gates.test.ts` |
| LOC-02 | Corrupt encrypted vault/backup; wrong password; unsupported Ed25519 provider | No plaintext/algorithm fallback; recovery leaves stable DID and quarantines invalid state | Runtime / executable authenticated encryption, wrong-master, CAS/restart tests |
| L2-01 | Standard MCP call / A2A message through real OAN client and server | Handler sees verified own-resource subjects; request/result digests correlated; ledger 1 | Runtime / synchronous gate |
| L2-02 | Alter method/raw path/query/body or duplicate signed header/JSON key | Native protocol boundary rejects before effect, no reserialization mismatch | Runtime, common / generic tamper gate; byte-edge driver pending |
| L2-03 | Tool-name/schema/version or A2A taskId/contextId substituted under valid signature | Context binding rejects, response cannot attach to another call/task | Runtime profiles / design-only |
| L2-04 | Successful HTTP transport carrying MCP isError/A2A failed task; swap response requestDigest | Failure remains signed protocol failure; never treated as successful business result | Runtime profiles / response tamper gate; error driver pending |
| L2-05 | Retry same operation after response timeout; reuse operationId with changed arguments | One effect or explicit unsupported write mode; conflicting payload rejected | Runtime/handler / design-only |
| PRX-01 | Connect directly to the actual protected backend; forge principal headers; stop Runtime | Cannot execute unauthorized marker; no silent insecure fallback | Sidecar/Gateway / backend credential and forged-header unit gate; cross-process adapter pending |
| PRX-02 | Tenant-A session invokes B route; gateway presents itself as caller; expired delegation | Exact original caller/proxy/resource chain checked; no resource impersonation | Gateway / isolation suite plus delegation driver pending |
| PRX-03 | OAuth/Bearer/session headers coexist; attacker tries reserved OAN headers | Existing auth preserved and both required policies checked; spoofed identity stripped | Sidecar/Gateway / design-only |
| PRO-01 | MCP stdio initialize/list/call/error, then Streamable HTTP with negotiated version/session | Official clients still interoperate; local stdio not labelled remote handshake | Runtime/Sidecar / native executable, OAN driver pending |
| PRO-02 | A2A Card/message/get/cancel/stream using SDK 1.3.0, protocol 1.0 | Native semantics retained; cancellation/status never converted to trusted completion | Runtime profiles / native executable, OAN driver pending |
| PRO-03 | A2A signed stream gaps/reorder, artifact/callback substitution | Stream suite effect counts and complete/incomplete verdicts, task/source binding | Runtime/Sidecar / extended suite contract |
| HERM-01 | Pinned Hermes A/B use only Skill and local Runtime backend, exchange public messages | Actual tool workflow recorded; no dedicated protocol plugin required; mutual not L2 | Skill, Runtime / topology pending |
| HERM-02 | Hermes native outbound A2A and MCP tool invocation via protected entry | Real pinned outbound path and independent observer, correct Hermes-A caller DID | Runtime/tools / topology pending |
| TOOL-01 | Standard MCP client/CLI without SKILL.md performs discover/query and verification | Same backend policy/evidence; structured errors; private material never tool output | Runtime tool host / executable `tools-register-discover` and `test-cases/gates/tools.test.mjs` |
| INT-01 | Freeze exact canonical bytes/digest/signature for each supported profile; verify in TS and independent Rust/library | Independent agreement on valid and mutated vectors; shared helper alone insufficient | SDK/Runtime and independent Rust / executable `g0:validate` |
| OPS-01 | Run on Ubuntu Node 22, resource limits and isolated users; abort during setup | Only run-owned processes/files cleaned; production PIDs/config unchanged | Lab/each adapter / native lifecycle executable, identity lifecycle pending |
| SEC-01 | Malicious DID/VC/Artifact URL, redirects/oversized docs/remote JSON-LD context | SSRF/timeout/size/depth bounds; explicit lab allowlist only, no arbitrary fetch | SDK/Runtime / executable depth/size/context rejection; Gateway outbound policy deferred to G7 |
| SEC-02 | Fail at every boundary, inspect tool output/reports/stdout and stderr | No private key/token/raw credential in any exported evidence | SDK/Skill/Runtime / executable report/output allowlisting; other component paths deferred |

## Cross-path interoperability and low-cost adoption

Same-component tests alone are insufficient. After each component is ready, run caller embedded Runtime -> Sidecar A2A/MCP, caller Sidecar -> embedded receiver, and Runtime -> Gateway -> Sidecar. Pin identical profile revisions and preserve original caller/proxy/resource identities. These mixed-composition drivers are not implemented yet; freeze the public bytes/vectors first, then add explicit topologies instead of treating two signatures as interoperability proof.

For each release capture exact Git revisions, protocol/SDK versions, requested level, actual supported capabilities, OS/Node version, signed profile revision, trust-anchor source, fixture override policy, execution counts, failures and teardown evidence. Current runner records run scope, component versions and case results only; additional records must be sanitized and reviewed.

Measure adoption with a fresh checkout: install dependencies, start/import a stable identity, configure a peer, discover it, complete mutual verification and invoke a protected operation. Record manual steps, dependencies, agent code changes, configuration lines, cold/warm latency, concurrent load, restart behavior and failure explanations. Report raw samples and configuration; set budgets from intended workloads, do not invent universal performance numbers.

ANP provides implementation ideas, not a current interoperability target. Internal OAN test passes cannot prove superiority to ANP. Any comparative claim needs the same pinned scenarios/workload and independently reproduced evidence; OAN's deliverable advantage is reusable identity management, multiple standard entry paths and clearly tested levels.

## Development sequence and definition of done

1. Freeze SDK/common vectors and Runtime evidence/Signer/policy interfaces (INT-01, EVD, LOC).
2. Implement the two-host handshake and Skill/public tools workflows (SES, HERM-01, TOOL-01). Existing L0 registration/discovery must remain usable without Runtime.
3. Complete MCP stdio local profile, Streamable HTTP, then A2A synchronous request/result gates. G5 now includes a real Sidecar HTTP ingress, Unix Runtime IPC contract and backend credential isolation; `npm run test:g5` still covers the durable Runtime event gate, while cross-process A2A/MCP callback/stream execution remains a separate adapter gate.
4. Implement Sidecar ingress/IPC and Gateway route/tenant/delegation boundaries using the same Runtime; resolve the local HTTP/TLS test policy first.
5. Enable complete suites, restart-safe duplicate handling, mixed paths, Ubuntu isolation and privacy/SSRF gates.

No component is release-ready solely because `npm test` or inventory validation passes. Each requirement needs an actual component driver, checked evidence and a linked run result; design-only scenarios remain open work. The architecture documents remain authoritative for interfaces; this plan does not modify core Registrar/Discovery/Root or add a new OAN protocol.

## Component interface and dependency checklist

Names below denote required capabilities, not mandates to add APIs with those exact names. Preserve existing SDK/CLI behavior and freeze exported schemas only after cross-language vectors pass.

| Component | Required input and output boundary | Error behavior and development dependency | Acceptance cases |
|---|---|---|---|
| SDK | Optional OanSigner for exact prepared bytes; DID Document/ResourcePackage/VC input; structured public binding results | Wrong key ID/algorithm/length/purpose fails before submit; old privateKeyJwk clients remain compatible; no dependency on local Runtime | PUB, EVD, INT |
| Protocol common | Versioned envelope/profile, canonical bytes, audience/digest/nonce/time and origin/proxy subject binding | Independent Rust/TS vectors; unknown profile/algorithm rejected, never guessed; no local keyRef or policy secrets on wire | INT-01, L2-02, PRX |
| Runtime verification | Public evidence + configured trust source + explicit strictness -> separated verdicts and redacted evidence references | signature success is not registration trust; unknown status cannot become verified; bounded fetching/cache policy | EVD, SEC-01 |
| Runtime identity host | Authenticated local caller + identityRef + purpose + audience + operation/payload -> permitted signature/reference | Unauthorized identity selection, expired lease, locked vault or approval mutation fails without signature; key never returned | LOC, SEC-02 |
| Runtime session | begin/accept/advance/status, public messages, recoverable sessionRef and independent local confirmation state | challenge/transcript/profile/nonce/time bound; final-message loss not authenticated; duplicates recover safely | SES, HERM-01, TOOL-01 |
| Runtime invocation/profile | Verified session + operationId/requestId + actual protocol object -> signed request; correlated signed result -> trusted result or structured failure | Real payload bytes/schema/task IDs checked; no trusted result before final verification; durable atomic replay and explicit write-retry semantics | L2, PRO, lifecycle suite |
| Runtime tool host | Standard MCP/CLI public discovery, registration workflow, verify and protected-call tools | Management permissions distinct from business; no arbitrary signer; Runtime absent does not break existing Skill registration/discovery | PUB, TOOL, HERM |
| Sidecar | Authenticated IPC verifier + ingress envelope -> verified principal; actual backend/result -> signed correlated response | Strip reserved forged context, preserve existing protocol/auth, isolate backend and stop fail-closed if Runtime fails; prove OS/IPC identity | PRX-01/03, PRO, isolation suite |
| Gateway | Explicit tenant/route/session mapping + bounded original-subject delegation -> protected downstream call and correlated result | Agent/resource/Gateway DIDs remain distinct; no proxy-as-resource shortcut, tenant cache bleed, target-policy fallback or unverified redirects | PRX-02, SEC, isolation suite |
| Community Skill | User intent + safe identity reference + public message exchange -> DID/material location or per-side verification state and recovery guidance | No raw identity/VC into model, no own wallet/handshake implementation; optional protected call has separate depth/result | PUB, HERM-01, SES, SEC-02 |
| Hermes adapter | Pinned native Skill/outbound A2A/MCP tool execution; selected Hermes resource DID -> observed real host call | Deterministic provider allowed; inbound-only fixture is not outbound proof, optional model test kept separate | HERM-01/02 |

Expected dependency direction is tools/Skill/profiles -> Runtime -> SDK/common. Sidecar/Gateway consume verified Runtime results through authenticated interfaces, rather than duplicating identity cryptography. Public service hosting and key custody are not prerequisites: lab processes run locally under Ubuntu and existing official discovery is a read-only optional source. No ANP/OpenClaw dedicated adapter is introduced by this test plan.

## Synchronous fault injection contract

Each marker must be unique per fault, and the adapter must wait until its backend activity is quiescent before returning. The ledger records the real handler effect, not an adapter claim or a transport request count. Do not pre-reject in adapter code; inject into the component's actual input path.

| Fault | Required injection | Oracle |
|---|---|---|
| invalid-evidence | Change the cached/fetched public key, VC claim or package digest after obtaining valid registration material | Trust/binding rejection, no business effect |
| unknown-status | Make required status/trust source unavailable under strict policy without changing signature bytes | Explicit unknown/unavailable rejection, never registrationTrust verified |
| controller-substitution | Sign as the real controller while claiming the resource subject; keep controller document genuinely valid | Subject/key binding rejection; controller relationship does not grant resource signing |
| wrong-audience | Deliver an envelope for another resource to the expected ingress | Audience mismatch, no effect |
| wrong-identity | Use the wrong legitimate resource's key against the pinned expected peer DID | Expected peer/key relationship mismatch |
| wrong-purpose | Use a valid signature with another operation purpose | Purpose mismatch, no effect |
| expired | Use signed material outside the configured freshness window | Expiry rejection without changing local/global system clock |
| missing-confirmation | Withhold final handshake confirmation, then attempt completion/call | No mutual success or business effect |
| reflection | Reflect the initiator's own challenge back as peer proof | Peer/transcript role rejection, no effect |
| unauthorized-operation | Present a valid session/signature for an operation denied by policy | Authorization rejection before handler |
| tampered-request | Modify actual dispatched arguments/body after signing | Signature/digest rejection before handler |
| tampered-response | Execute once then change response bytes without updating its signature | Client rejects result, total effect exactly 1 |
| replay | Submit one valid request, then repeat its unchanged signed envelope | Second rejected; L2 total effect 1, verification-only total effect 0 |
| bypass | Attempt direct unauthenticated access from the defined unauthorized client boundary to the actual isolated backend | Network/authorization rejection, effect 0; unreachable backend is acceptable when isolation is independently shown |
| forged-principal | Supply attacker-controlled DID/context headers through protected ingress without valid OAN envelope | Rejected or stripped then rejected for missing verified identity; effect 0 |

Replay counters alone are not business idempotency: operationId retry after timeout must be verified separately (L2-05). Loopback-only exposure is not authenticated process isolation. Vault tests use only run-owned local state; the tracked identity fixtures remain unchanged. Offline tests never mutate official OAN registration state; explicitly opted-in read-only checks and isolated registration tests need separate adapters/configuration.
