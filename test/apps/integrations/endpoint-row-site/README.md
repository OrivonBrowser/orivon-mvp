# `test/apps/integrations/endpoint-row-site/`: a site whose integration brings a server

**What lives here.** `files/` is the bundle of a site whose one integration, `gw`, is a `data-gathering` integration with no page: it declares the records of one type (`arw`, which no built-in integration holds the scheme of) and an `endpoint`,
which makes a row of "Load sites from" that the protocol holding that scheme and listing the type in `readsEndpoints` reads (`fixture-protocol`, with `endpointProbe`). `site.mjs` writes the manifest with the
`endpoint` a spec gives it, the origin of a fixture server.

**What it depends on.** Nothing at runtime.

**What it must never import.** Anything under `src/`.
