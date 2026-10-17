// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import { acceptedL1, faultMutation, loadFixture, packageVersion, rejected, verifyPackage } from './g2-common.mjs';
export async function createAdapter() {
  const fixture = await loadFixture('mcp');
  const localDid = 'did:oan:HmxwA:SXWsx7mmn6Wj29XudWTaZWhMaKRQ78Bu';
  return {
    contractVersion: 1,
    async capabilities() { return { levels: ['L1'], faults: ['invalid-evidence', 'unknown-status', 'controller-substitution'], components: [{ name: 'oan-identity-runtime', version: await packageVersion('oan-identity-runtime') }, { name: 'mcp-http', version: '1.32.1' }] }; },
    async setup() {},
    async exercise(input) {
      if (input.fault === 'none') {
        const checked = await verifyPackage(fixture, fixture.package.resourceDid);
        if (!checked.report.valid) throw new Error('runtime_mcp_public_evidence_fixture_invalid');
        return acceptedL1(localDid, fixture.package.resourceDid, checked.refs);
      }
      const checked = await verifyPackage(fixture, fixture.package.resourceDid, faultMutation(input.fault));
      return checked.report.valid ? rejected('fault_not_detected', checked.refs) : rejected(`identity_${input.fault.replaceAll('-', '_')}`, checked.refs);
    },
    async close() {},
  };
}
