// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import { acceptedL0, loadFixture, packageVersion, verifyPackage } from './g2-common.mjs';
export async function createAdapter() {
  const fixture = await loadFixture('a2a-a');
  return {
    contractVersion: 1,
    async capabilities() { return { levels: ['L0'], faults: [], components: [{ name: 'oan-sdk-ts', version: await packageVersion('oan-sdk-ts') }] }; },
    async setup() {},
    async exercise(input) {
      const checked = await verifyPackage(fixture, fixture.package.resourceDid);
      if (!checked.report.valid) throw new Error('sdk_public_evidence_fixture_invalid');
      return acceptedL0(fixture, checked.refs);
    },
    async close() {},
  };
}
