// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import { acceptedL0, packageVersion } from './g2-common.mjs';
import { publicationContext, assertPublished } from '../test-cases/gates/publication.mjs';
export async function createAdapter() {
  let publication;
  return {
    contractVersion: 1,
    async capabilities() { return { levels: ['L0'], faults: [], components: [{ name: 'oan-sdk-ts', version: await packageVersion('oan-sdk-ts') }] }; },
    async setup(context) { publication = await publicationContext(context); },
    async exercise(input) {
      await publication.client.registerResource(publication.submission);
      const resolved = await assertPublished(publication, publication.submission);
      return acceptedL0(publication.submission, resolved, ['oan-sdk-ts:register:passed','oan-sdk-ts:discover:passed','oan-sdk-ts:resolve:passed']);
    },
    async close() { await publication?.close(); },
  };
}
