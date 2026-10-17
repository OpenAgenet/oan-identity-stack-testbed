# F1–F5 feasibility slice

This directory is the executable feasibility gate for the identity adaptation design. It uses the two checked-in public lab snapshots (`a2a-a` and `mcp`) and the pinned Root configuration. It does not update Registrar, Discovery, or production services, and it never prints private key material.

| Gate | Executable evidence |
|---|---|
| F1 | SDK verifies Root package proof, package/document/metadata hashes, DID proof, resource key relationships, active status and bounded snapshot freshness. Mutation cases fail closed. |
| F2 | `MutualHandshake` exchanges client-hello, server-proof, client-proof and session-confirmed with separate resource keys. A lost final message leaves the initiator pending; the responder resends the exact confirmation. Controller keys are not accepted as resource signers. |
| F3 | MCP SDK Streamable HTTP carries a namespaced signed request in `_meta`; the protected handler verifies the actual tool arguments before the sole ledger write and signs the actual result. The response is verified against the request digest. |
| F4 | Invalid evidence, wrong bindings, reflection, locked vault, response tampering, replay, and verifier-process restart are rejected. The protected handler is the only write path in this slice. |
| F5 | A separate Rust binary verifies the same compact JWS bytes and calls Runtime over versioned, bearer-authenticated local IPC. IPC responses include an input digest; a forged token is rejected. |

Run from this repository:

```sh
npm run feasibility
```

The Rust verifier is an independent implementation; its acceptance does not imply that an entire Sidecar or Gateway is complete. This slice freezes only the tested MCP profile and wire/IPC contracts. Other protocol adapters remain separate acceptance work.
