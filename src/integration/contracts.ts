// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
/** Lab extension contract, not an OAN wire format or substitute for a component API. */
export type Protocol = 'a2a' | 'mcp-http' | 'mcp-stdio' | 'http' | 'hermes-a2a';
export type Level = 'native' | 'L0' | 'L1' | 'mutual' | 'L2';
export type Fault = 'none' | 'tampered-request' | 'tampered-response' | 'wrong-audience' | 'wrong-identity' | 'expired' | 'replay' | 'bypass' | 'forged-principal'
  | 'invalid-evidence' | 'unknown-status' | 'controller-substitution' | 'wrong-purpose'
  | 'missing-confirmation' | 'reflection' | 'unauthorized-operation'
  | 'restart-replay' | 'concurrent-replay' | 'vault-locked' | 'wrong-tenant' | 'ipc-impersonation'
  | 'stream-gap' | 'stream-reordered' | 'callback-substitution' | 'artifact-substitution';
export interface PublicActor { identityRef: string; did: string; role: 'resource' | 'controller'; }
export interface Topology {
  id: string; level: Level; protocol: Protocol;
  path: 'native' | 'embedded' | 'sidecar' | 'gateway' | 'skill' | 'tools';
  adapterModule?: string;
  /** Extra acceptance suites; passing synchronous calls alone does not certify these. */
  suites?: Array<'lifecycle' | 'isolation' | 'stream'>;
  actors?: { caller: PublicActor; resource: PublicActor };
}
export interface Context {
  protocol: Protocol; runId: string; directory: string; ledger: string;
  backendUrl?: string; stdio?: { command: string; args: string[]; env: Record<string, string> };
  topology: Topology;
  /** Trusted integration adapter supplies its own observe/close for external Hermes execution. */
  observation?: { count(value: string): Promise<number> };
}
export interface Observation {
  outcome: 'accepted' | 'rejected'; trustedResult: boolean;
  /** Code/ref only: never raw identity bundles, tokens or private material. */
  errorCode?: string; evidenceRefs?: string[];
  publication?: { resourceDid: string; resolvedDid: string; endpointMatched: boolean; state: 'registered' | 'discovered' };
  verification?: { localDid: string; peerDid: string; registrationTrust: 'verified' | 'unknown' | 'rejected'; mutual: boolean; requestBound: boolean; responseBound: boolean; authorized: boolean; replayChecked: boolean;
    /** Independently obtained local results, not the remote peer's self-declared state. */
    confirmations?: { caller: 'confirmed' | 'pending'; resource: 'confirmed' | 'pending' };
  };
}
export interface Adapter {
  contractVersion: 1;
  /** Reviewed driver installs component boundary directly into its native fixture.
   * Runner must not also start an unprotected business endpoint for this topology. */
  ownsFixture?: true;
  /** Read actual component capabilities; do not return planned capabilities. */
  capabilities(): Promise<{ levels: Level[]; faults: Fault[]; components: Array<{ name: string; version: string }> }>;
  /** Configure real components; backend is intentionally unprotected, adapter must isolate it for L2. */
  setup(context: Context): Promise<void>;
  /** L0 resolves/registers the configured resource; L1 verifies it; mutual completes both confirmations.
   * L2 sends the real protocol call and verifies result BEFORE reporting trustedResult.
   * Faults modify the signed material or bypass the protected ingress, not just reject locally.
   */
  exercise(input: { level: Level; fault: Fault; value: string; requestId: string }): Promise<Observation>;
  close(): Promise<void>;
}
