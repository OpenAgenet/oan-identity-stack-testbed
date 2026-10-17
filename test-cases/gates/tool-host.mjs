// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
import {readFile} from 'node:fs/promises';
import {createRegistrationSubmissionFromIdentity,verifyIdentityEvidence} from '../../../oan-sdk-ts/dist/packages/sdk-ts/src/index.js';
import {loadIdentityStoreSnapshot} from '../../../oan-sdk-ts/dist/packages/sdk-ts/src/identity-store-node.js';
import {createCommunityPublicationBackend} from '../../../oan-community-skill/dist/index.js';
import {RuntimeToolHost,ResourceDirectory,PinnedRootEvidenceVerifier,DurableRegistrationWorkflow,EncryptedKeyProvider} from '../../../oan-identity-runtime/dist/index.js';
import {SqliteBlobStore} from '../../../oan-identity-runtime/dist/store/sqlite.js';
import {randomBytes} from 'node:crypto';

/** Trusted stdio startup config only. Nothing here is selected from MCP arguments. */
export async function createToolHost(){
  const config=JSON.parse(await readFile(process.env.OAN_G2_HOST_CONFIG,'utf8'));
  const options={caller:{callerId:'g2-stdio-owner'},directory:new ResourceDirectory(config.directory)};
  if(config.policy)options.evidence={rootDid:config.policy.anchor.rootDid,
    verifier:new PinnedRootEvidenceVerifier(config.policy.anchor,config.policy.observedAt,config.policy.maxAgeMs,{now:config.policy.now})};
  if(config.identityDir){
    const store=new SqliteBlobStore(':memory:'),keys=new EncryptedKeyProvider(store);keys.unlock(randomBytes(32));
    const evidence={verify:input=>verifyIdentityEvidence(input,config.policy)};
    const backend=createCommunityPublicationBackend({profile:config.profile,evidence,bindings:{resource:{identityDir:config.identityDir,
      controllerIdentityId:config.controllerId,async prepare(description){
        const current=await loadIdentityStoreSnapshot(config.identityDir),resource=current.agents.find(r=>r.id===config.resourceId),controller=current.subjects.find(r=>r.id===config.controllerId);
        return {resourceIdentity:resource,controllerIdentity:controller,submission:createRegistrationSubmissionFromIdentity(resource,
          {packageVersion:description.packageVersion,description:description.description,endpoint:config.endpoint})};
      }}}});
    options.registration=new DurableRegistrationWorkflow(keys,backend,async()=>true);
    // This explicitly approved test host is scoped to the two configured fixture identities.
    // Production hosts must obtain their own user approval; it is never a tool field.
  }
  return new RuntimeToolHost(options);
}
