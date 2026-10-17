# Integration adapter contract

The manifest names adapter modules that connect the lab to real OAN Runtime, Sidecar, Gateway or Skill implementations. These adapters are deliberately outside the native protocol fixtures. An adapter must use the component's public API, report its actual version and capability set, and return a structured result only after the real component has verified the request and result.

Do not implement an adapter by returning `accepted` or `verified` from a local mock. Until a real component is available, leave the module absent: the runner will report `real_adapter_and_actor_configuration_required` and will not claim L0, L1, mutual verification or L2.

Each adapter exports `createAdapter(): Promise<Adapter>` from `src/integration/contracts.ts`. The implementation must keep private keys and raw credentials local, use two distinct resource identities, and expose only redacted error codes/evidence references in reports. `exercise` must execute the real protocol operation for positive cases and inject each requested fault into the signed/verified path for negative cases. A successful handshake without request/result binding is not L2.
