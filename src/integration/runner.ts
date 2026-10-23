// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import assert from 'node:assert/strict';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import type { Adapter, Context, Fault, Level, Topology } from './contracts.js';
import { openFixture } from './fixture.js';
import { nativeRecord } from './clients.js';
export const requiredFaults: Fault[] = ['tampered-request', 'tampered-response', 'wrong-audience', 'wrong-identity', 'expired', 'replay', 'bypass', 'forged-principal'];
function safeFailure(error: unknown): string {
  const value = error instanceof Error ? error.message : '';
  // Adapter errors are untrusted input. Keep stable protocol/error codes for
  // diagnosis, but never copy arbitrary messages, paths or payloads to a
  // persisted report.
  if (/^[a-z0-9_.:-]{1,160}$/.test(value)) return value;
  const code = value.match(/^[a-z0-9_.:-]{1,160}/)?.[0];
  return code || 'adapter_error';
}
/** Acceptance gates are layer-specific; capabilities must advertise real fault injection. */
export function faultsForLevel(level: Level): Fault[] {
  const evidence: Fault[] = ['invalid-evidence','unknown-status','controller-substitution'];
  const handshake: Fault[] = ['wrong-audience','wrong-identity','wrong-purpose','expired','replay','missing-confirmation','reflection'];
  if (level === 'L1') return evidence;
  if (level === 'mutual') return [...evidence,...handshake];
  if (level === 'L2') return [...requiredFaults,...evidence,'wrong-purpose','missing-confirmation','reflection','unauthorized-operation'];
  return [];
}
export function faultsForTopology(topology: Topology): Fault[] {
  const suites: Record<string, Fault[]> = {
    lifecycle: ['restart-replay','concurrent-replay','vault-locked'],
    isolation: ['wrong-tenant','ipc-impersonation'],
    stream: ['stream-gap','stream-reordered','callback-substitution','artifact-substitution'],
  };
  const callback = topology.level === 'L2' && topology.path === 'sidecar' && ['a2a', 'mcp-http'].includes(topology.protocol) ? ['callback-substitution' as Fault] : [];
  return [...new Set([...faultsForLevel(topology.level), ...callback, ...(topology.suites ?? []).flatMap(suite => suites[suite])])];
}
export function expectedExecutions(level: Level, fault: Fault): number {
  return level === 'L2' && ['tampered-response','replay','restart-replay','concurrent-replay','stream-gap','stream-reordered','artifact-substitution'].includes(fault) ? 1 : 0;
}
export function validateTopology(topology: Topology) {
  if (!/^[a-z0-9-]+$/.test(topology.id) || !['a2a','mcp-http','mcp-stdio','http','hermes-a2a'].includes(topology.protocol) || !['native','L0','L1','mutual','L2'].includes(topology.level) || !['native','embedded','sidecar','gateway','skill','tools'].includes(topology.path)) throw new Error('invalid_topology');
  if (topology.suites && (!Array.isArray(topology.suites) || topology.level !== 'L2' || topology.suites.some(suite => !['lifecycle','isolation','stream'].includes(suite)))) throw new Error('invalid_acceptance_suite');
  if (topology.suites?.includes('stream') && !['a2a','hermes-a2a'].includes(topology.protocol)) throw new Error('a2a_stream_suite_required');
  if (topology.level !== 'native' && topology.actors) {
    const { caller, resource } = topology.actors;
    if ([caller,resource].some(actor => !/^did:oan:[A-Za-z0-9]+:[A-Za-z0-9]+$/.test(actor.did) || !actor.identityRef || actor.role !== 'resource') || caller.did === resource.did || caller.identityRef === resource.identityRef) throw new Error('distinct_resource_identities_required');
  }
}
async function count(ledger: string, value: string) {
  for (let attempt=0; attempt<20; attempt++) {
    try {
      const text=(await readFile(ledger,'utf8')).trim();
      const total=text ? text.split('\n').filter(Boolean).map(line => JSON.parse(line)).filter(row => row.value === value).length : 0;
      if (total > 0 || attempt === 19) return total;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' && attempt < 19) { await new Promise(resolve => setTimeout(resolve, 25)); continue; }
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 0;
      throw error;
    }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  return 0;
}
export async function runTopology(topology: Topology, output = '.state/integration') {
  validateTopology(topology);
  const report = { schemaVersion: 2, acceptanceRevision: 2, scope: ['synchronous',...(topology.suites ?? [])], topology: topology.id, level: topology.level, status: 'blocked', reason: '', cases: [] as Array<{fault: Fault; status: string}>, components: [] as Array<{name:string; version:string}> };
  const runId = randomUUID(); const directory = resolve(output, runId);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const context: Context = { protocol: topology.protocol, runId, directory, ledger: join(directory,'ledger.jsonl'), topology };
  let closeFixture: (() => Promise<void>) | undefined, adapter: Adapter | undefined;
  try {
    if (topology.level !== 'native') {
      if (!topology.adapterModule || !topology.actors) { report.reason = 'real_adapter_and_actor_configuration_required'; return report; }
      try { await access(resolve(topology.adapterModule)); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') { report.reason='real_adapter_module_unavailable'; return report; } throw error; }
      // Trusted local extension, not a remotely supplied module. No shell command execution.
      const module = await import(pathToFileURL(resolve(topology.adapterModule)).href);
      adapter = await module.createAdapter();
      assert.equal(adapter!.contractVersion,1);
      const capabilities = await adapter!.capabilities();
      assert.ok(capabilities.components.length > 0 && capabilities.components.every(c => c.name && c.version));
      report.components = capabilities.components.map(c => ({name:c.name,version:c.version}));
      if (!capabilities.levels.includes(topology.level)) { report.reason = 'component_capability_unavailable'; return report; }
      if (faultsForTopology(topology).some(fault => !capabilities.faults.includes(fault))) { report.reason = 'required_negative_cases_unavailable'; return report; }
    }
    if (topology.protocol === 'hermes-a2a' && !adapter) { report.reason = 'hermes_requires_execution_adapter'; return report; }
    if (topology.protocol !== 'hermes-a2a' && !adapter?.ownsFixture) closeFixture = await openFixture(context);
    if (adapter) await adapter.setup(context);
    const value = `${runId}:positive`;
    if (!adapter) await nativeRecord(context,value);
    else {
      const result = await adapter.exercise({level:topology.level,fault:'none',value,requestId:randomUUID()});
      assert.equal(result.outcome,'accepted');
      assert.ok(result.evidenceRefs?.length && result.evidenceRefs.every(ref => typeof ref === 'string' && ref.length > 0),'redacted_component_evidence_references_required');
      if (topology.level === 'L0') {
        assert.ok(result.publication);
        assert.equal(result.publication.resourceDid,topology.actors!.resource.did);
        assert.equal(result.publication.resolvedDid,topology.actors!.resource.did);
        assert.equal(result.publication.endpointMatched,true);
        assert.ok(['registered','discovered'].includes(result.publication.state));
      }
      if (topology.level !== 'L0') {
        const v = result.verification; assert.ok(v);
        assert.equal(v.localDid,topology.actors!.caller.did); assert.equal(v.peerDid,topology.actors!.resource.did);
        assert.equal(v.registrationTrust,'verified');
        if (topology.level === 'mutual' || topology.level === 'L2') {
          assert.equal(v.mutual,true);
          assert.equal(v.confirmations?.caller,'confirmed');
          assert.equal(v.confirmations?.resource,'confirmed');
        }
        if (topology.level === 'L2') for (const flag of ['requestBound','responseBound','authorized','replayChecked'] as const) assert.equal(v[flag],true);
      }
      if (topology.level === 'L2') assert.equal(result.trustedResult,true);
    }
    // In-process protocol fixtures always use the lab-owned ledger. Only externally hosted
    // Hermes can supply a separately reviewed observer; an adapter cannot replace native evidence.
    if (topology.protocol === 'hermes-a2a') assert.ok(context.observation,'external_hermes_execution_observer_required');
    const executions = (token: string) => topology.protocol === 'hermes-a2a' && context.observation ? context.observation.count(token) : count(context.ledger,token);
    if (topology.level === 'native' || topology.level === 'L2') assert.equal(await executions(value),1,'business execution must be independently observed exactly once');
    else assert.equal(await executions(value),0,'registration/verification must not execute business operations');
    report.cases.push({fault:'none',status:'passed'});
    for (const fault of faultsForTopology(topology)) {
      const token = `${runId}:${fault}`;
      const result = await adapter!.exercise({level:topology.level,fault,value:token,requestId:randomUUID()});
      assert.equal(result.outcome,'rejected'); assert.equal(result.trustedResult,false); assert.ok(result.errorCode);
      // Response tampering follows one legitimate execution; replay attempts must not duplicate it.
      assert.equal(await executions(token), expectedExecutions(topology.level,fault),`${fault}: unexpected backend execution count`);
      report.cases.push({fault,status:'passed'});
    }
    report.status='passed'; report.reason='';
  } catch (error) { report.status='failed'; report.reason=`execution_or_assertion_failed:${safeFailure(error)}`; }
  finally {
    try { await adapter?.close(); } catch { report.status='failed'; report.reason='adapter_cleanup_failed'; }
    try { await closeFixture?.(); } catch { report.status='failed'; report.reason='fixture_cleanup_failed'; }
    // Report no raw adapter responses/errors or private actor materials.
    await writeFile(join(directory,'report.json'),JSON.stringify(report,null,2)+'\n',{encoding:'utf8',mode:0o600});
  }
  return report;
}
