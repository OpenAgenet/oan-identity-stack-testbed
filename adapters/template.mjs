// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
// Copy this file only when the corresponding real OAN component is available.
// Acceptance revision 2: advertise actual negative injection capabilities;
// return sanitized evidenceRefs and both local confirmation results for mutual/L2.
// Extended suites require actual restart/concurrency/isolation/stream drivers.
// See test-cases/README.md; hard-coded rejection results are not valid adapters.
export async function createAdapter() {
  return {
    contractVersion: 1,
    async capabilities() {
      return { levels: [], faults: [], components: [{ name: 'replace-with-real-component', version: 'unknown' }] };
    },
    async setup() { throw new Error('adapter_not_implemented'); },
    async exercise() { throw new Error('adapter_not_implemented'); },
    async close() {},
  };
}
