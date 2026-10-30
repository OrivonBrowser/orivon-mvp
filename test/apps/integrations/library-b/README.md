# `test/apps/integrations/library-b/`: a site that declares the shared `add` library

**What lives here.** `site.mjs`, the files of a Web3site made by [`../libraries/site.mjs`](../libraries/site.mjs) under the label
`library-b`. It and its twin declare the same library by the same hash, so the specs can show that the module is kept once and
served to both.

**What it depends on.** [`../libraries/`](../libraries/).

**What it must never import.** Anything under `src/`.
