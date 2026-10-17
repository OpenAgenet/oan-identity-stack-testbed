// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { acceptedL0, packageVersion } from './g2-common.mjs';
import { publicationContext, assertPublished } from '../test-cases/gates/publication.mjs';
export async function createAdapter() {
  let publication;
  return {
    contractVersion: 1,
    async capabilities() { return { levels: ['L0'], faults: [], components: [{ name: 'oan-community-skill', version: await packageVersion('oan-community-skill') }] }; },
    async setup(context) { publication = await publicationContext(context); },
    async exercise() {
      const p=publication, skill=new p.community.OanSkill(p.services.profile);
      const result=await skill.register({submission:p.submission,identityDir:p.identityDir});
      assert(result.ok,JSON.stringify(result));
      const files=result.data.files; assert(files?.oanIdentity && files.registrationVc && files.didDocument);
      assert.equal(JSON.parse(await readFile(files.oanIdentity,'utf8')).did,p.submission.resourceDid);
      assert.equal(p.sdk.canonicalJson(JSON.parse(await readFile(files.didDocument,'utf8'))),p.sdk.canonicalJson(p.submission.didDocument));
      const resolved=await assertPublished(p,p.submission);
      assert.equal((await skill.discover({query:{}})).ok,true);
      assert.equal((await skill.queryResource({resourceDid:p.submission.resourceDid})).ok,true);
      return acceptedL0(p.submission,resolved,['oan-community-skill:register:passed','oan-community-skill:materials:passed','oan-community-skill:discover:passed']);
    },
    async close() { await publication?.close(); },
  };
}
