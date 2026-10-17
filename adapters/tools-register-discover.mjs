// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import assert from 'node:assert/strict';
import { acceptedL0, packageVersion } from './g2-common.mjs';
import {publicationContext,assertPublished} from '../test-cases/gates/publication.mjs';
import {openToolClient} from '../test-cases/gates/mcp-client.mjs';
export async function createAdapter() {
  let publication, tools;
  return {
    contractVersion: 1,
    async capabilities() { return { levels: ['L0'], faults: [], components: [{ name: 'oan-sdk-ts', version: await packageVersion('oan-sdk-ts') }, { name: 'mcp-tool-entry', version: '1.32.1' }] }; },
    async setup(context) {
      const p=publication=await publicationContext(context);
      tools=await openToolClient(context.directory,{directory:{registrarEndpoint:p.services.endpoint,discoveryEndpoint:p.services.endpoint},
        profile:p.services.profile,identityDir:p.identityDir,resourceId:p.resource.id,controllerId:p.controller.id,
        endpoint:p.submission.didDocument.service[0].serviceEndpoint,
        policy:{anchor:p.services.anchor,observedAt:new Date().toISOString(),maxAgeMs:60000}});
    },
    async exercise() {
      const p=publication;
      const listed=await tools.client.listTools();assert(listed.tools.some(t=>t.name==='resource.register'));
      const draft=await tools.call('resource.register',{action:'prepare',identityRef:'resource',description:{packageVersion:'g2.2',description:'MCP publication'}});
      const receipt=await tools.call('resource.register',{action:'submit',draftId:draft.draftId});
      assert(receipt.materialDirectory);assert(!JSON.stringify(receipt).includes('credentialSubject'));
      assert(!JSON.stringify(receipt).includes('privateKey'));
      assert.equal((await tools.call('publication.inspect',{draftId:draft.draftId})).state,'registered');
      assert((await tools.call('resource.discover',{query:{}})).candidates.some(c=>c.resourceDid===draft.resourceDid));
      const resolved=await tools.call('resource.resolve',{resourceDid:draft.resourceDid});
      const report=await tools.call('evidence.inspect',{expectedResourceDid:draft.resourceDid,didDocument:resolved.package.didDocument,resourcePackage:resolved.package});
      assert.equal(report.valid,true);
      const submission=p.services.records.get(draft.resourceDid);
      await assertPublished(p,submission);
      return acceptedL0(submission,resolved,['runtime-mcp:initialize:passed','runtime-mcp:register:passed','runtime-mcp:discover:passed','runtime-mcp:resolve:passed','runtime-mcp:evidence:passed']);
    },
    async close() {try{await tools?.close();}finally{await publication?.close();}},
  };
}
