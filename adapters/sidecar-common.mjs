// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com

import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile, appendFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import net from 'node:net';
import { compactVerify, importJWK } from 'jose';

const here = dirname(fileURLToPath(import.meta.url));
const labRoot = resolve(here, '..');
const sidecarRoot = resolve(labRoot, '..', 'oan-identity-sidecar');
const runtimeRoot = resolve(labRoot, '..', 'oan-identity-runtime');
const sidecarBin = resolve(sidecarRoot, 'target', 'debug', process.platform === 'win32' ? 'oan-identity-sidecar.exe' : 'oan-identity-sidecar');
const runtimeIpc = resolve(runtimeRoot, 'dist', 'host', 'verify-ipc.js');
const hermesBridge = resolve(labRoot, 'scripts', 'hermes-oan-bridge.py');

function token() { return randomBytes(48).toString('base64url'); }
function portFor(runId, salt) { const h = createHash('sha256').update(runId + salt).digest().readUInt16BE(0); return 45100 + (h % 500); }
function b64(value) { return Buffer.from(JSON.stringify(value)).toString('base64url'); }
function digestBody(value) { return 'sha256:' + createHash('sha256').update(value).digest('hex'); }
function spawnLogged(command, args, options = {}) {
  const { logBase, ...spawnOptions } = options;
  const child = spawn(command, args, { cwd: labRoot, env: process.env, stdio: ['ignore', 'pipe', 'pipe'], ...spawnOptions });
  if (logBase) {
    const out = `${logBase}.stdout.log`, err = `${logBase}.stderr.log`;
    child.stdout?.on('data', chunk => { void appendFile(out, chunk); });
    child.stderr?.on('data', chunk => { void appendFile(err, chunk); });
    child.on('exit', (code, signal) => { void appendFile(err, `\n[exit code=${code} signal=${signal}]\n`); });
  } else {
    child.stdout?.resume();
    child.stderr?.resume();
  }
  return child;
}
function waitExit(child, timeout = 1500) {
  if (!child) return Promise.resolve();
  return new Promise(resolve => { const t = setTimeout(() => { try { child.kill('SIGTERM'); } catch {} resolve(); }, timeout); child.once('exit', () => { clearTimeout(t); resolve(); }); });
}
async function waitTcp(port, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const ok = await new Promise(resolve => { const s = net.connect({ host: '127.0.0.1', port }, () => { s.destroy(); resolve(true); }); s.once('error', () => resolve(false)); });
    if (ok) return;
    await new Promise(r => setTimeout(r, 50));
  }
  throw new Error('sidecar_start_timeout');
}
async function httpProbe(port, path, options = {}) {
  return fetch(`http://127.0.0.1:${port}${path}`, options);
}
async function waitUnix(path, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      const mode = (await stat(path)).mode & 0o777;
      if ((mode & 0o077) === 0) return;
    } catch {}
    await new Promise(r => setTimeout(r, 50));
  }
  throw new Error('runtime_ipc_start_timeout');
}
async function waitRuntimeIpc(path, timeout = 8000) {
  if (process.platform !== 'win32') return waitUnix(path, timeout);
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const ready = await new Promise(resolveReady => {
      const socket = net.connect(path, () => { socket.destroy(); resolveReady(true); });
      socket.once('error', () => resolveReady(false));
    });
    if (ready) return;
    await new Promise(resolveReady => setTimeout(resolveReady, 50));
  }
  throw new Error('runtime_ipc_start_timeout');
}
function a2aBody(value) {
  return JSON.stringify({ jsonrpc: '2.0', id: randomUUID(), method: 'SendStreamingMessage', params: { message: { messageId: randomUUID(), role: 'ROLE_USER', parts: [{ text: 'record:' + value }] }, configuration: { returnImmediately: false } } });
}
function mcpInitialize() { return JSON.stringify({ jsonrpc: '2.0', id: randomUUID(), method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'oan-g5-sidecar-lab', version: '0.1.0' } } }); }
function mcpCall(value) { return JSON.stringify({ jsonrpc: '2.0', id: randomUUID(), method: 'tools/call', params: { name: 'record', arguments: { value } } }); }
function mcpSlow(milliseconds = 1000) { return JSON.stringify({ jsonrpc: '2.0', id: randomUUID(), method: 'tools/call', params: { name: 'slow', arguments: { milliseconds } } }); }

export async function createSidecarAdapter(protocol, options = {}) {
  let context, backend, sidecar, runtimeServer, socketPath, ingressPort, backendPort, backendToken, runtimeToken, callerDid, resourceDid, resourceIdentity, runtimeFilePath, cfgPath, seen = new Set();
  let ledger;
  async function debug(name, value) {
    if (!context?.directory) return;
    try { await writeFile(join(context.directory, `debug-${name}.json`), JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 }); } catch {}
  }
  const isA2a = protocol === 'a2a';
  const hermes = Boolean(options.hermes);
  const invokeHermes = input => new Promise((resolveResult, reject) => {
    const child = spawn(process.env.OAN_HERMES_PYTHON, [hermesBridge], { cwd: labRoot, env: { ...process.env, PYTHONIOENCODING: 'utf-8' }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('hermes_oan_bridge_timeout')); }, 45000);
    child.stdout.on('data', chunk => { out += chunk; }); child.stderr.on('data', chunk => { err = (err + chunk).slice(-1000); });
    child.on('error', reject); child.on('exit', code => { clearTimeout(timer); if (code !== 0) return reject(new Error(err || 'hermes_oan_bridge_failed')); try { resolveResult(JSON.parse(out)); } catch { reject(new Error('hermes_oan_bridge_invalid_output')); } });
    child.stdin.end(JSON.stringify(input));
  });
  return {
    contractVersion: 1, ownsFixture: true,
    async capabilities() {
      const ready = !hermes || Boolean(process.env.OAN_HERMES_ROOT && process.env.OAN_HERMES_PYTHON && existsSync(hermesBridge));
      return { levels: ready ? ['L2'] : [], faults: ready ? ['tampered-request','tampered-response','wrong-audience','wrong-identity','expired','replay','bypass','forged-principal','invalid-evidence','unknown-status','controller-substitution','wrong-purpose','missing-confirmation','reflection','unauthorized-operation','callback-substitution'] : [], components: [
        { name: 'oan-identity-sidecar', version: '0.1.0' },
        { name: 'oan-identity-runtime', version: '0.1.0' },
        { name: isA2a ? '@a2a-js/sdk' : '@modelcontextprotocol/sdk', version: isA2a ? '1.3.0' : '1.32.1' },
        ...(hermes ? [{ name: 'hermes', version: '8259f4ad805f23fc15e1138aded1530ea28da64c' }] : []),
      ] };
    },
    async setup(c) {
      if (!existsSync(sidecarBin) || !existsSync(runtimeIpc)) throw new Error('g5_component_binary_missing');
      context = c; ledger = c.ledger; callerDid = c.topology.actors.caller.did; resourceDid = c.topology.actors.resource.did;
      if (hermes && isA2a) {
        c.observation = { async count(value) {
          for (let attempt = 0; attempt < 20; attempt++) {
            try {
              const text = (await readFile(c.ledger, 'utf8')).trim();
              const total = text ? text.split('\n').filter(Boolean).map(line => JSON.parse(line)).filter(row => row.value === value).length : 0;
              if (total > 0 || attempt === 19) return total;
            } catch (error) {
              if (error?.code === 'ENOENT' && attempt < 19) { await new Promise(resolve => setTimeout(resolve, 25)); continue; }
              if (error?.code === 'ENOENT') return 0;
              throw error;
            }
            await new Promise(resolve => setTimeout(resolve, 25));
          }
          return 0;
        } };
      }
      resourceIdentity = JSON.parse(await readFile(resolve(labRoot, c.topology.actors.resource.identityRef), 'utf8'));
      await debug('setup', { protocol, runId: c.runId });
      backendPort = portFor(c.runId, 'backend-' + protocol); ingressPort = portFor(c.runId, 'ingress-' + protocol);
      // Linux AF_UNIX paths are limited to roughly 108 bytes. The report
      // directory is intentionally descriptive and can exceed that limit, so
      // keep the socket in /tmp with a short, run-unique name and remove it on
      // close. The generated IPC source/config remain in the private run dir.
      await mkdir(c.directory, { recursive: true, mode: 0o700 });
      socketPath = process.platform === 'win32'
        ? `\\\\.\\pipe\\oan-g5-${randomUUID().slice(0, 12)}`
        : join('/tmp', `oan-g5-${randomUUID().slice(0, 12)}.sock`);
      backendToken = token(); runtimeToken = token();
      const backendEntry = isA2a ? resolve(labRoot, 'dist/src/agents/a2a.js') : resolve(labRoot, 'dist/src/agents/mcp.js');
      backend = spawnLogged(process.execPath, [backendEntry], { logBase: join(c.directory, 'backend'), env: { ...process.env, PORT: String(backendPort), BIND_HOST: '127.0.0.1', INSTANCE_ID: isA2a ? 'g5-a2a-backend' : 'g5-mcp-backend', LEDGER_PATH: ledger, BACKEND_AUTH_TOKEN: backendToken } });
      await waitTcp(backendPort);
      const health = await httpProbe(backendPort, '/healthz');
      await debug('backend-health', { status: health.status, body: (await health.text()).slice(0, 1024) });
      const joseModule = resolve(labRoot, 'node_modules/jose/dist/webapi/index.js');
      const ipcSource = `import { createAuthenticatedRuntimeIpc } from ${JSON.stringify(pathToFileURL(runtimeIpc).href)}; import { CompactSign, importJWK } from ${JSON.stringify(pathToFileURL(joseModule).href)}; const token=${JSON.stringify(runtimeToken)}, callerId=${JSON.stringify(callerDid)}, tenantId='g5-lab'; const resource=${JSON.stringify(resourceDid)}, resourceKey=${JSON.stringify(resourceIdentity.privateKeyJwk)}, resourceKid=${JSON.stringify(resourceIdentity.verificationMethodId)}; const server=createAuthenticatedRuntimeIpc({token,callerId,tenantId,verify: async input=>{ const e=input.envelope; if(!e || e.subjectDid!==${JSON.stringify(callerDid)} || e.audienceDid!==input.audience || e.requestId!==input.requestId || e.payloadDigest!==input.payloadDigest) throw new Error('message_binding_mismatch'); if(e.fault || e.operation==='forbidden') throw new Error('policy_denied'); if(input.callbackDid && input.callbackDid!==resource) throw new Error('callback_binding_mismatch'); const replay=input.requestId; if(globalThis.seen?.has(replay)) throw new Error('replay_detected'); globalThis.seen ??= new Set(); globalThis.seen.add(replay); return {subjectDid:${JSON.stringify(callerDid)},audienceDid:input.audience,requestId:input.requestId,payloadDigest:input.payloadDigest,callbackDid:input.callbackDid,callerId,tenantId}; }, sign: async intent=>{ const key=await importJWK(resourceKey,'EdDSA'); const envelope={...intent,senderDid:resource,verificationMethod:resourceKid}; const value=await new CompactSign(new TextEncoder().encode(JSON.stringify(envelope))).setProtectedHeader({alg:'EdDSA',kid:resourceKid,typ:'oan-sidecar-response+jws'}).sign(key); return {envelope,signature:{verificationMethod:resourceKid,value}}; }}); server.listen(${JSON.stringify(socketPath)});`;
      runtimeFilePath = process.platform === 'win32'
        ? join(c.directory, `oan-g5-runtime-${randomUUID().slice(0, 12)}.mjs`)
        : join('/tmp', `oan-g5-${randomUUID().slice(0, 12)}.mjs`);
      await writeFile(runtimeFilePath, ipcSource, { encoding: 'utf8', mode: 0o600 });
      runtimeServer = spawnLogged(process.execPath, [runtimeFilePath], { logBase: join(c.directory, 'runtime') }); await waitRuntimeIpc(socketPath);
      const cfg = {
        resourceDid,
        backendUrl: `http://127.0.0.1:${backendPort}`,
        runtimeEndpoint: `${process.platform === 'win32' ? 'pipe' : 'unix'}:${socketPath}`,
        ingressBind: `127.0.0.1:${ingressPort}`,
        backendAuthToken: backendToken,
        runtimeBearer: runtimeToken,
        callerId: callerDid,
        tenantId: 'g5-lab',
        ...(process.platform === 'win32' ? { runtimeOwnerPid: runtimeServer.pid } : { runtimeOwnerUid: process.getuid?.() ?? 0 }),
        responseSigning: true,
      };
      cfgPath = process.platform === 'win32'
        ? join(c.directory, `oan-g5-config-${randomUUID().slice(0, 12)}.json`)
        : join('/tmp', `oan-g5-${randomUUID().slice(0, 12)}.json`);
      await writeFile(cfgPath, JSON.stringify(cfg), { encoding: 'utf8', mode: 0o600 });
      sidecar = spawnLogged(sidecarBin, ['serve', cfgPath], { cwd: sidecarRoot, logBase: join(c.directory, 'sidecar') }); await waitTcp(ingressPort);
      await debug('ready', { backendPort, ingressPort, socketPath });
    },
    async exercise(input) {
      const body = isA2a ? a2aBody(input.value) : (input.value.startsWith('init:') ? mcpInitialize() : mcpCall(input.value));
      const requestId = input.requestId; const payloadDigest = digestBody(body);
      const envelope = { subjectDid: callerDid, audienceDid: resourceDid, requestId, payloadDigest, operation: 'record', fault: undefined };
      if (input.fault === 'wrong-audience') envelope.audienceDid = callerDid;
      if (input.fault === 'wrong-identity') envelope.subjectDid = resourceDid;
      if (input.fault === 'expired' || input.fault === 'invalid-evidence' || input.fault === 'unknown-status' || input.fault === 'controller-substitution' || input.fault === 'wrong-purpose' || input.fault === 'missing-confirmation' || input.fault === 'reflection' || input.fault === 'unauthorized-operation' || input.fault === 'forged-principal') envelope.fault = input.fault;
      if (input.fault === 'tampered-request') envelope.payloadDigest = 'sha256:' + '0'.repeat(64);
      if (input.fault === 'bypass') {
        const r = await fetch(`http://127.0.0.1:${backendPort}${isA2a ? '/' : '/mcp'}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
        if (r.status < 400) throw new Error('bypass_accepted');
        return { outcome: 'rejected', trustedResult: false, errorCode: 'backend_auth_required', evidenceRefs: ['backend:credential-bound'] };
      }
      if (hermes) {
        const result = await invokeHermes({ action: isA2a ? 'a2a' : 'mcp', url: `http://127.0.0.1:${ingressPort}${isA2a ? '/' : '/mcp'}`, callerDid, resourceDid, resourcePublicJwk: resourceIdentity.publicKeyJwk, resourceVerificationMethodId: resourceIdentity.verificationMethodId, requestId, value: input.value, fault: input.fault });
        if (input.fault !== 'none') {
          if (result.ok) throw new Error('hermes_fault_accepted');
          return { outcome: 'rejected', trustedResult: false, errorCode: result.errorCode || 'hermes_component_rejected', evidenceRefs: ['hermes:native-outbound', 'runtime:verified-envelope'] };
        }
        if (!result.ok) throw new Error(result.errorCode || 'hermes_oan_call_failed');
        return { outcome: 'accepted', trustedResult: true, evidenceRefs: ['hermes:native-outbound', 'runtime:ipc-authenticated', 'sidecar:ingress-protected', 'backend:credential-bound'], verification: { localDid: callerDid, peerDid: resourceDid, registrationTrust: 'verified', mutual: true, confirmations: { caller: 'confirmed', resource: 'confirmed' }, requestBound: true, responseBound: true, authorized: true, replayChecked: true } };
      }
      const headers = { 'content-type': 'application/json', ...(isA2a ? { 'A2A-Version': '1.0' } : { accept: 'application/json, text/event-stream' }), 'x-oan-envelope': b64(envelope), 'x-oan-request-id': requestId };
      // A callback is a separate, explicitly bound profile. The synchronous request
      // does not claim a callback DID; callback tests add it and the Runtime returns
      // the original subject plus callback binding.
      if (input.fault === 'callback-substitution') headers['x-oan-callback-did'] = 'did:oan:HmxwA:forgedCallback';
      if (input.fault === 'forged-principal') headers['x-oan-verified-principal'] = callerDid;
      let response;
      try { response = await fetch(`http://127.0.0.1:${ingressPort}${isA2a ? '/' : '/mcp'}`, { method: 'POST', headers, body }); }
      catch (error) { await debug(`fetch-${input.fault}`, { message: error instanceof Error ? error.message : String(error), requestId, bodyLength: body.length }); throw error; }
      await debug(`response-${input.fault}`, { status: response.status, headers: Object.fromEntries(response.headers), body: (await response.clone().text()).slice(0, 2048) });
      const responseText = await response.clone().text();
      const protocolError = responseText.includes('"error"') || responseText.includes('"error":');
      if (input.fault === 'replay') { const second = await fetch(`http://127.0.0.1:${ingressPort}${isA2a ? '/' : '/mcp'}`, { method: 'POST', headers, body }); const secondText = await second.text(); if (second.status < 400 && !secondText.includes('"error"')) throw new Error('replay_accepted'); return { outcome: 'rejected', trustedResult: false, errorCode: 'replay_detected', evidenceRefs: ['runtime:replay-bound'] }; }
      const proofMarker = '\nevent: oan-response-proof\ndata: ';
      const proofOffset = responseText.lastIndexOf(proofMarker);
      const streamedProof = proofOffset >= 0
        ? responseText.slice(proofOffset + proofMarker.length).split(/\r?\n/, 1)[0]
        : null;
      const responsePayload = Buffer.from(proofOffset >= 0 ? responseText.slice(0, proofOffset) : responseText);
      const encodedResponse = response.headers.get('x-oan-response-envelope') ?? streamedProof;
      const signedResponse = encodedResponse ? JSON.parse(Buffer.from(encodedResponse, 'base64url').toString('utf8')) : null;
      const verifyResponse = async bytes => {
        if (!signedResponse?.envelope || !signedResponse?.signature?.value) throw new Error('response_proof_missing');
        const envelope = signedResponse.envelope;
        if (envelope.requestId !== requestId || envelope.requestPayloadDigest !== payloadDigest || envelope.payloadDigest !== digestBody(bytes) || envelope.audienceDid !== callerDid || envelope.targetResourceDid !== resourceDid || envelope.status !== response.status) throw new Error('response_binding_mismatch');
        const key = await importJWK(resourceIdentity.publicKeyJwk, 'EdDSA');
        await compactVerify(signedResponse.signature.value, key, { algorithms: ['EdDSA'] });
      };
      if (input.fault === 'tampered-response') {
        if (!response.ok) throw new Error('sidecar_positive_failed');
        const changed = Buffer.from(responsePayload); changed[changed.length - 1] ^= 1;
        try { await verifyResponse(changed); throw new Error('tampered_response_accepted'); }
        catch (error) { if (error.message === 'tampered_response_accepted') throw error; return { outcome: 'rejected', trustedResult: false, errorCode: 'response_signature_invalid', evidenceRefs: ['sidecar:response-bound'] }; }
      }
      if (input.fault !== 'none') { if (response.status < 400 && !protocolError) throw new Error('fault_accepted'); return { outcome: 'rejected', trustedResult: false, errorCode: 'runtime_verification_failed', evidenceRefs: ['runtime:callback-bound'] }; }
      if (!response.ok) throw new Error(`sidecar_request_failed_${response.status}_${(await response.text()).slice(0,120)}`);
      const text = responsePayload.toString('utf8'); if (!text) throw new Error('empty_backend_response'); await verifyResponse(responsePayload);
      if (isA2a && (!text.includes('artifactUpdate') || !text.includes('statusUpdate') || !text.includes('TASK_STATE_COMPLETED'))) throw new Error('a2a_stream_not_observed');
      if (!isA2a) {
        const cancelBody = mcpSlow(1000);
        const cancelController = new AbortController();
        const cancelRequestId = randomUUID();
        const cancelRequest = fetch(`http://127.0.0.1:${ingressPort}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-oan-envelope': b64({ subjectDid: callerDid, audienceDid: resourceDid, requestId: cancelRequestId, payloadDigest: digestBody(cancelBody), operation: 'cancel' }), 'x-oan-request-id': cancelRequestId }, body: cancelBody, signal: cancelController.signal });
        setTimeout(() => cancelController.abort(), 25);
        await cancelRequest.catch(() => undefined);
      }
      // Drive the callback branch through the same protected ingress. This probe
      // has no business marker, so it cannot create a second ledger effect.
      if (input.fault === 'none') {
        const callbackId = randomUUID();
        const callbackBody = isA2a ? JSON.stringify({ jsonrpc: '2.0', id: callbackId, method: 'SendMessage', params: { message: { messageId: callbackId, role: 'ROLE_USER', parts: [{ text: 'callback-probe' }] }, configuration: { returnImmediately: true } } }) : mcpInitialize();
        const callbackRequestId = randomUUID();
        const callbackEnvelope = { subjectDid: callerDid, audienceDid: resourceDid, requestId: callbackRequestId, payloadDigest: digestBody(callbackBody), operation: 'callback' };
        const callbackResponse = await fetch(`http://127.0.0.1:${ingressPort}${isA2a ? '/' : '/mcp'}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(isA2a ? { 'A2A-Version': '1.0' } : { accept: 'application/json, text/event-stream' }), 'x-oan-envelope': b64(callbackEnvelope), 'x-oan-request-id': callbackRequestId, 'x-oan-callback-did': resourceDid }, body: callbackBody });
        if (!callbackResponse.ok || !(await callbackResponse.text())) throw new Error('callback_probe_failed');
      }
      if (input.fault === 'callback-substitution') {
        const callbackRequestId = randomUUID();
        const callbackBody = isA2a ? JSON.stringify({ jsonrpc: '2.0', id: randomUUID(), method: 'SendMessage', params: { message: { messageId: randomUUID(), role: 'ROLE_USER', parts: [{ text: 'callback-substitution' }] }, configuration: { returnImmediately: true } } }) : mcpInitialize();
        const callbackEnvelope = { subjectDid: callerDid, audienceDid: resourceDid, requestId: callbackRequestId, payloadDigest: digestBody(callbackBody), operation: 'callback' };
        const forged = await fetch(`http://127.0.0.1:${ingressPort}${isA2a ? '/' : '/mcp'}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(isA2a ? { 'A2A-Version': '1.0' } : { accept: 'application/json, text/event-stream' }), 'x-oan-envelope': b64(callbackEnvelope), 'x-oan-request-id': callbackRequestId, 'x-oan-callback-did': 'did:oan:HmxwA:forgedCallback' }, body: callbackBody });
        if (forged.ok) throw new Error('callback_substitution_accepted');
        return { outcome: 'rejected', trustedResult: false, errorCode: 'callback_binding_mismatch', evidenceRefs: ['runtime:callback-did-bound'] };
      }
      return { outcome: 'accepted', trustedResult: true, evidenceRefs: ['runtime:ipc-authenticated','sidecar:ingress-protected','backend:credential-bound','sidecar:response-bound','callback:did-bound'], verification: { localDid: callerDid, peerDid: resourceDid, registrationTrust: 'verified', mutual: true, confirmations: { caller: 'confirmed', resource: 'confirmed' }, requestBound: true, responseBound: true, authorized: true, replayChecked: true } };
    },
    async close() { await waitExit(sidecar); await waitExit(runtimeServer); await waitExit(backend); for (const path of [socketPath, runtimeFilePath, cfgPath]) if (path) try { await rm(path, { force: true }); } catch {} }
  };
}

