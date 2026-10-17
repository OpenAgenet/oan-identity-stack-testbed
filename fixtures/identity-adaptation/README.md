<!-- Copyright (c) 2026 OpenAgenet contributors -->
<!-- Initial author: JINLIANG XU; Email: jlxufly@gmail.com -->
# Identity adaptation fixtures

This directory is reserved for cross-module fixtures consumed by `oan-sdk-ts`, `oan-protocol-common`, `oan-identity-runtime`, Sidecar, Gateway and the community Skill. Seven real lab identities have been registered through the official Registrar. Their public mapping is `config/oan-identities.json`; reusable identity material, including the seven lab private keys, is versioned in `.state/identities/` at the owner's request for this private repository. Signed message and independent cross-implementation fixtures remain future work.

The fixture set should contain `identity-record.json`, `did-document.json`, `resource-package.json`, `registration-credential.json`, `message-request.json`, `message-response.json`, `tampered-cases.json` and `expected-verification.json`. Each signed object must include its canonical bytes, digest, verification method and expected structured result. Only the seven explicitly approved lab identities and their registration credentials are included. Production identities, SSH/operator/provider credentials and invented DIDs must not be added. Generate further test material through the selected OAN registration workflow and review its scope before including it.

Every fixture must be checked by at least two independent implementations. A valid signature alone is not a trusted registration result: report DID document binding, VC and governance/status evidence separately. Message fixtures must cover wrong audience, wrong purpose, altered payload, expired proof, nonce replay, wrong resource identity, response substitution and controller-versus-resource key misuse.
