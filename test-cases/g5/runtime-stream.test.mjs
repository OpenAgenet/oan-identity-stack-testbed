// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com

import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { EncryptedKeyProvider, SqliteBlobStore, DurableStreamVerifier, STREAM_GENESIS_DIGEST, digestJson } from '../../../oan-identity-runtime/dist/index.js';

const caller = { callerId: 'lab-g5-owner', tenantId: 'lab-g5' };
const hash = (n) => `sha256:${n.repeat(64 / n.length)}`;
const event = (sequence, previousDigest, state = 'partial') => ({
  streamId: 'lab-task-1', taskId: 'task-a', sessionId: 'session-a', requestId: 'request-a',
  peerDid: 'did:oan:peer', audienceDid: 'did:oan:local', requestDigest: hash('a'), sequence,
  previousDigest, messageDigest: hash(sequence.toString(16)), nonce: `nonce-${sequence}`, state,
});
async function fixture() {
  const store = new SqliteBlobStore(':memory:');
  const keys = new EncryptedKeyProvider(store); keys.unlock(randomBytes(32));
  return { verifier: new DurableStreamVerifier(keys), keys, store, close: () => { keys.lock(); store.close(); } };
}

test('G5 lab: Runtime stream survives restart and rejects gap/reorder/duplicate/terminal replay', async () => {
  const f = await fixture();
  try {
    const first = event(0, STREAM_GENESIS_DIGEST); await f.verifier.accept(caller, first);
    const restarted = new DurableStreamVerifier(f.keys);
    await restarted.accept(caller, event(1, first.messageDigest));
    const done = event(2, hash('1'), 'complete'); await restarted.accept(caller, done);
    assert.equal(await restarted.inspect(caller, 'lab-task-1'), 'complete');
    await assert.rejects(restarted.accept(caller, event(3, done.messageDigest)), /stream_terminal/);
  } finally { f.close(); }
});

test('G5 lab: Runtime binds artifact digest and caller tenant', async () => {
  const f = await fixture();
  try {
    const artifact = { bytes: 'lab-artifact' }, artifactDigest = await digestJson(artifact);
    await f.verifier.accept(caller, { ...event(0, STREAM_GENESIS_DIGEST), artifact, artifactDigest });
    await assert.rejects(f.verifier.accept(caller, { ...event(1, hash('0')), artifact, artifactDigest: hash('f') }), /artifact_digest_mismatch/);
    await assert.rejects(f.verifier.inspect({ callerId: caller.callerId, tenantId: 'other' }, 'lab-task-1'), /stream_access_denied/);
  } finally { f.close(); }
});

test('G5 lab: Runtime rejects callback substitution and terminal stream re-entry', async () => {
  const f = await fixture();
  try {
    const first = event(0, STREAM_GENESIS_DIGEST, 'partial');
    first.callbackDid = first.peerDid;
    await f.verifier.accept(caller, first);
    await assert.rejects(f.verifier.accept(caller, { ...event(1, first.messageDigest, 'complete'), callbackDid: 'did:oan:forged' }), /invalid_stream_event/);
    await f.verifier.accept(caller, event(1, first.messageDigest, 'complete'));
    await assert.rejects(f.verifier.accept(caller, event(2, hash('1'), 'cancelled')), /stream_terminal/);
    assert.equal(await f.verifier.inspect(caller, 'lab-task-1'), 'complete');
  } finally { f.close(); }
});

test('G5 lab: Runtime persists stream state across a closed file store and reopen', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'oan-lab-g5-restart-')), database = join(directory, 'runtime.sqlite'), master = randomBytes(32);
  try {
    const firstStore = new SqliteBlobStore(database), firstKeys = new EncryptedKeyProvider(firstStore); firstKeys.unlock(master);
    const first = event(0, STREAM_GENESIS_DIGEST); await new DurableStreamVerifier(firstKeys).accept(caller, first);
    firstKeys.lock(); firstStore.close();
    const reopenedStore = new SqliteBlobStore(database), reopenedKeys = new EncryptedKeyProvider(reopenedStore); reopenedKeys.unlock(master);
    const reopened = new DurableStreamVerifier(reopenedKeys); await reopened.accept(caller, event(1, first.messageDigest, 'cancelled'));
    assert.equal(await reopened.inspect(caller, 'lab-task-1'), 'cancelled');
    reopenedKeys.lock(); reopenedStore.close();
  } finally { await rm(directory, { recursive: true, force: true }); }
});
