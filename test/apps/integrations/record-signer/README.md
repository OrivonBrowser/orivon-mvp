# `record-signer/`

A name-resolution integration whose page signs the change of a record when a spec asks (`window.signRecord({ to, data, otherRecords })`, `files/signer.js`), with the word `otherRecords` an integration may give of a name's other records. `site.mjs` builds it from the files of `../fixturens-resolver/` with the use of `ETH_0_1` declared; two copies with different `appId` and namespace are two principals, one that declares the contract and one that only calls it. Used by `test/integrations/e2e-name-call-other-records.test.ts`.
