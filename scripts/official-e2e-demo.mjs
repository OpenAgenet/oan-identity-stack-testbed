// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const json = async path => JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
const trimUrl = value => String(value || '').replace(/\/+$/, '');
const now = () => new Date().toISOString();

export const STATUS = Object.freeze({ PASS: 'passed', FAIL: 'failed', BLOCKED: 'blocked', UNSUPPORTED: 'unsupported', NOT_RUN: 'not-run' });

function result(status, details = {}) { return { status, ...details }; }

async function request(baseUrl, path, options = {}, timeoutMs = 10000) {
  const url = `${trimUrl(baseUrl)}${path}`;
  const signal = options.signal ?? AbortSignal.timeout(timeoutMs);
  const response = await fetch(url, { ...options, signal });
  const text = await response.text();
  let body;
  try { body = text ? JSON.parse(text) : null; } catch { body = text.slice(0, 2000); }
  if (!response.ok) {
    const error = new Error(`http_${response.status}`);
    error.status = response.status; error.url = url; error.body = body;
    throw error;
  }
  return { url, body };
}

function serviceEndpoints(pkg) {
  const doc = pkg?.didDocument;
  return Array.isArray(doc?.service) ? doc.service
    .filter(s => typeof s?.serviceEndpoint === 'string')
    .map(s => ({ id: s.id, type: s.type, protocol: s.protocol, version: s.version, endpoint: s.serviceEndpoint })) : [];
}

function protocolBindings(pkg) {
  return Array.isArray(pkg?.didDocument?.oanMetadata?.protocolBindings)
    ? pkg.didDocument.oanMetadata.protocolBindings.filter(b => typeof b?.protocol === 'string') : [];
}

function safeManifestEntry(entry) {
  return { did: entry.did, resourceType: entry.resourceType, controllerDid: entry.controllerDid, packageVersion: entry.packageVersion, protocol: entry.protocol, localEndpoint: entry.localEndpoint };
}

function validatePackage(entry, packageResponse, expectedProtocol) {
  const pkg = packageResponse?.package;
  const checks = [];
  if (!pkg) return { status: STATUS.BLOCKED, checks: [{ name: 'resourcePackage', status: STATUS.BLOCKED, code: 'resource_not_indexed' }] };
  checks.push({ name: 'resourceDid', status: pkg.resourceDid === entry.did ? STATUS.PASS : STATUS.FAIL, ...(pkg.resourceDid !== entry.did ? { code: 'resource_did_mismatch' } : {}) });
  checks.push({ name: 'didDocumentBinding', status: pkg.didDocument?.id === entry.did ? STATUS.PASS : STATUS.FAIL, ...(pkg.didDocument?.id !== entry.did ? { code: 'did_document_id_mismatch' } : {}) });
  checks.push({ name: 'lifecycle', status: pkg.metadata?.lifecycleState === 'active' ? STATUS.PASS : STATUS.FAIL, ...(pkg.metadata?.lifecycleState !== 'active' ? { code: 'resource_not_active' } : {}) });
  checks.push({ name: 'packageVersion', status: pkg.packageVersion === entry.packageVersion ? STATUS.PASS : STATUS.FAIL, ...(pkg.packageVersion !== entry.packageVersion ? { code: 'package_version_mismatch' } : {}) });
  checks.push({ name: 'controllerBinding', status: pkg.didDocument?.controller === entry.controllerDid && pkg.didDocument?.oanMetadata?.controllerDid === entry.controllerDid ? STATUS.PASS : STATUS.FAIL, ...(pkg.didDocument?.controller !== entry.controllerDid || pkg.didDocument?.oanMetadata?.controllerDid !== entry.controllerDid ? { code: 'controller_binding_mismatch' } : {}) });
  const endpoints = serviceEndpoints(pkg);
  const bindings = protocolBindings(pkg);
  checks.push({ name: 'endpointBinding', status: endpoints.some(s => s.endpoint === entry.localEndpoint) ? STATUS.PASS : STATUS.FAIL, ...(!endpoints.some(s => s.endpoint === entry.localEndpoint) ? { code: 'service_endpoint_mismatch' } : {}) });
  checks.push({ name: 'protocolBinding', status: bindings.some(b => b.protocol === expectedProtocol) ? STATUS.PASS : STATUS.FAIL, ...(!bindings.some(b => b.protocol === expectedProtocol) ? { code: 'protocol_binding_mismatch' } : {}) });
  return { status: checks.some(c => c.status === STATUS.FAIL) ? STATUS.FAIL : STATUS.PASS, checks, package: { resourceDid: pkg.resourceDid, packageVersion: pkg.packageVersion, didDocumentHash: pkg.didDocumentHash, metadataHash: pkg.metadataHash, packageHash: pkg.packageHash, lifecycleState: pkg.metadata?.lifecycleState }, endpoints, protocolBindings: bindings };
}

function matchesQuery(candidates, entry) {
  return candidates.some(c => c?.resourceDid === entry.did);
}

async function probeProtocol(resource, timeoutMs, exercise) {
  const endpoint = resource.endpoint;
  if (!endpoint) return result(STATUS.BLOCKED, { code: 'endpoint_missing' });
  const protocol = resource.protocol;
  try {
    if (protocol === 'mcp') {
      const target = endpoint.endsWith('/mcp') ? endpoint : `${endpoint}/mcp`;
      const body = { jsonrpc: '2.0', id: 'oan-official-e2e-init', method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'oan-official-e2e-demo', version: '0.1.0' } } };
      const init = await request(target, '', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify(body) }, timeoutMs);
      const value = typeof init.body === 'object' ? init.body : {};
      if (value.error) return result(STATUS.FAIL, { code: 'mcp_initialize_error' });
      if (!exercise) return result(STATUS.PASS, { operation: 'initialize', requestBound: false, responseBound: false });
      const listed = await request(target, '', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 'oan-official-e2e-list', method: 'tools/list', params: {} }) }, timeoutMs);
      return result(listed.body?.error ? STATUS.FAIL : STATUS.PASS, { operation: 'tools/list', requestBound: false, responseBound: false });
    }
    const card = await request(trimUrl(endpoint), '/.well-known/agent-card.json', {}, timeoutMs);
    const cardBody = card.body || {};
    if (typeof cardBody.name !== 'string' && typeof cardBody.description !== 'string') return result(STATUS.FAIL, { code: 'a2a_agent_card_invalid' });
    return result(STATUS.PASS, { operation: 'agent-card', requestBound: false, responseBound: false, agentCardName: cardBody.name });
  } catch (error) {
    return result(STATUS.BLOCKED, { code: error?.name === 'TimeoutError' ? 'endpoint_timeout' : error?.message || 'endpoint_unreachable' });
  }
}

async function mutualStatus() {
  return result(STATUS.UNSUPPORTED, { code: 'runtime_not_configured', detail: 'This read-only official flow does not invent a Runtime/Sidecar transport. Configure a real component adapter for mutual challenge-response.' });
}

export async function runOfficialE2e(options = {}) {
  const config = options.config ?? await json(resolve(root, 'config/official-e2e-demo.json'));
  const manifest = options.manifest ?? await json(resolve(root, 'config/oan-identities.json'));
  const baseUrl = trimUrl(options.baseUrl ?? config.baseUrl);
  const timeoutMs = options.timeoutMs ?? config.timeoutMs ?? 10000;
  const probeLocal = options.probeLocal ?? config.probeLocalEndpoints === true;
  const exercise = options.exercise ?? config.exerciseBusinessCalls === true;
  const writesEnabled = options.allowWrites === true || config.writesEnabled === true;
  if (writesEnabled && process.env.OAN_OFFICIAL_E2E_ALLOW_WRITES !== '1') throw new Error('official_writes_require_OAN_OFFICIAL_E2E_ALLOW_WRITES');
  const report = { schemaVersion: 1, generatedAt: now(), scope: { baseUrl, writesEnabled, probeLocalEndpoints: probeLocal, exerciseBusinessCalls: exercise, sameHostLoopback: true }, officialNodes: {}, registration: writesEnabled
    ? result(STATUS.BLOCKED, { code: 'official_registration_adapter_not_configured', detail: 'This flow is read-only. Use a separately reviewed Community Skill workflow with dedicated identities before adding an official write adapter.' })
    : result(STATUS.PASS, { code: 'pre_registered_manifest', detail: 'The demo verifies the five identities already registered in the official Registrar; no production registration write is performed.' }), resources: [], summary: {} };
  const statusErrors = [];
  for (const [name, path, key] of [['registrar', '/registrar/status', 'registrarStatus'], ['discovery', '/discovery/status', 'discoveryStatus'], ['root', '/root/status', 'rootStatus']]) {
    try { const { body } = await request(baseUrl, path, {}, timeoutMs); report.officialNodes[key] = result(STATUS.PASS, { ...(name === 'registrar' ? { registrarDid: body.registrarDid } : {}), ...(name === 'discovery' ? { discoveryDid: body.discoveryDid } : {}), ...(name === 'root' ? { rootDid: body.rootDid } : {}) }); }
    catch (error) { report.officialNodes[key] = result(STATUS.BLOCKED, { code: error?.message || 'official_service_unreachable' }); statusErrors.push(key); }
  }
  try { const { body } = await request(baseUrl, '/discovery/root-authorization', {}, timeoutMs); report.officialNodes.rootAuthorization = result(body?.status === 'active' ? STATUS.PASS : STATUS.BLOCKED, { authorizationStatus: body?.status, rootReachable: body?.rootReachable }); } catch (error) { report.officialNodes.rootAuthorization = result(STATUS.BLOCKED, { code: error?.message || 'root_authorization_unavailable' }); }
  const queryResults = [];
  for (const query of config.taskQueries ?? []) {
    try { const { body } = await request(baseUrl, '/discovery/resources/query', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(query) }, timeoutMs); queryResults.push({ query, status: STATUS.PASS, candidates: Array.isArray(body?.candidates) ? body.candidates : [] }); }
    catch (error) { queryResults.push({ query, status: STATUS.BLOCKED, candidates: [], code: error?.message || 'discovery_query_failed' }); }
  }
  for (const selected of config.resources ?? []) {
    const entry = manifest.resources?.[selected.key];
    const item = { key: selected.key, protocol: selected.protocol, ...(entry ? safeManifestEntry(entry) : {}), registration: undefined, discoveryByDid: undefined, discoveryByTask: undefined, evidence: undefined, endpoint: undefined, protocolProbe: undefined, mutualVerification: undefined, protectedCall: undefined };
    if (!entry) { item.discoveryByDid = result(STATUS.FAIL, { code: 'manifest_resource_missing' }); report.resources.push(item); continue; }
    try {
      const { body } = await request(baseUrl, `/resources/${encodeURIComponent(entry.did)}`, {}, timeoutMs);
      const record = body?.record;
      const registered = record?.resourceDid === entry.did && record?.packageVersion === entry.packageVersion && record?.resourceType === entry.resourceType;
      item.registration = result(registered ? STATUS.PASS : STATUS.FAIL, { ...(registered ? {} : { code: 'registrar_record_mismatch' }), resourceDid: record?.resourceDid, packageVersion: record?.packageVersion, resourceType: record?.resourceType, rootStatus: record?.rootStatus });
    } catch (error) { item.registration = result(STATUS.BLOCKED, { code: error?.message || 'registrar_record_unavailable' }); }
    try {
      const { body } = await request(baseUrl, `/discovery/index/resources/${encodeURIComponent(entry.did)}`, {}, timeoutMs);
      const checked = validatePackage(entry, body, selected.protocol); item.discoveryByDid = result(checked.status, { checks: checked.checks }); item.endpoint = checked.endpoints?.find(s => s.endpoint === entry.localEndpoint) ?? checked.endpoints?.[0];
      item.endpointMatchesDidDocument = checked.endpoints?.some(s => s.endpoint === entry.localEndpoint) ?? false;
      item.protocolBinding = checked.protocolBindings?.find(b => b.protocol === selected.protocol || b.protocol === entry.protocol) ?? null;
      item.evidence = report.officialNodes.rootStatus?.status === STATUS.PASS && body?.package?.rootProof ? result(STATUS.BLOCKED, { code: 'root_public_anchor_not_exposed', detail: 'Resource package includes rootProof, but this flow has no trusted Root public-key document to verify it.' }) : result(STATUS.BLOCKED, { code: 'root_status_unavailable' });
    } catch (error) { item.discoveryByDid = result(STATUS.BLOCKED, { code: error?.message || 'discovery_by_did_failed' }); item.evidence = result(STATUS.BLOCKED, { code: 'discovery_evidence_unavailable' }); }
    const taskIndex = Number.isInteger(selected.taskQueryIndex) ? selected.taskQueryIndex : 0;
    const query = queryResults[taskIndex]; item.discoveryByTask = query ? result(query.status === STATUS.PASS && matchesQuery(query.candidates, entry) ? STATUS.PASS : query.status === STATUS.PASS ? STATUS.FAIL : query.status, { query: query?.query, matchedDid: query ? matchesQuery(query.candidates, entry) : false }) : result(STATUS.BLOCKED, { code: 'task_query_missing' });
    if (probeLocal && item.endpointMatchesDidDocument) item.protocolProbe = await probeProtocol({ protocol: selected.protocol, endpoint: entry.localEndpoint }, timeoutMs, exercise);
    else item.protocolProbe = result(probeLocal ? STATUS.BLOCKED : STATUS.NOT_RUN, { code: probeLocal ? 'endpoint_binding_failed' : 'local_probe_not_requested' });
    item.mutualVerification = await mutualStatus();
    item.protectedCall = exercise ? result(STATUS.UNSUPPORTED, { code: 'runtime_adapter_required' }) : result(STATUS.NOT_RUN, { code: 'business_call_not_requested' });
    report.resources.push(item);
  }
  const all = report.resources;
  report.summary = {
    l0: all.length && all.every(r => r.registration?.status === STATUS.PASS && r.discoveryByDid?.status === STATUS.PASS && r.discoveryByTask?.status === STATUS.PASS) && !statusErrors.length ? STATUS.PASS : STATUS.FAIL,
    l1: all.length && all.every(r => r.evidence?.status === STATUS.PASS) ? STATUS.PASS : STATUS.BLOCKED,
    mutual: all.length && all.every(r => r.mutualVerification?.status === STATUS.PASS) ? STATUS.PASS : STATUS.UNSUPPORTED,
    l2: all.length && all.every(r => r.protectedCall?.status === STATUS.PASS) ? STATUS.PASS : exercise ? STATUS.BLOCKED : STATUS.NOT_RUN
  };
  return report;
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const config = await json(resolve(root, 'config/official-e2e-demo.json'));
  const report = await runOfficialE2e({ config, probeLocal: args.has('--probe-local'), exercise: args.has('--exercise'), allowWrites: args.has('--allow-writes') });
  const output = args.has('--output') ? process.argv[process.argv.indexOf('--output') + 1] : resolve(root, config.reportDirectory ?? 'reports', 'official-e2e-demo.json');
  await mkdir(dirname(output), { recursive: true }); await writeFile(output, JSON.stringify(report, null, 2), { encoding: 'utf8', mode: 0o600 });
  console.log(JSON.stringify(report, null, 2));
  if (args.has('--require-l0') && report.summary.l0 !== STATUS.PASS) process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch(error => { console.error(error.message); process.exitCode = 1; });
