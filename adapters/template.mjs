// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
// Copy this file only when the corresponding real OAN component is available.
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
