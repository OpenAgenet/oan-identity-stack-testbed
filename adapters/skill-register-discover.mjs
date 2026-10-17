// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import { acceptedL0, loadFixture, packageVersion, verifyPackageWithCommunity } from './g2-common.mjs';
export async function createAdapter() {
  const fixture = await loadFixture('a2a-a');
  return {
    contractVersion: 1,
    async capabilities() { return { levels: ['L0'], faults: [], components: [{ name: 'oan-community-skill', version: await packageVersion('oan-community-skill') }] }; },
    async setup() {},
    async exercise() {
      const checked = await verifyPackageWithCommunity(fixture, fixture.package.resourceDid);
      if (!checked.result.ok) throw new Error('community_skill_public_evidence_fixture_invalid');
      return acceptedL0(fixture, checked.refs);
    },
    async close() {},
  };
}
