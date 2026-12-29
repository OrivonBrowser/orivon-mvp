# `test/apps/integrations/list-fixture/`: an Address list that holds no address

**What lives here.** `files/` is the bundle of a site that offers one Address list, `Test addresses`. Its hidden host (`list.js`) answers
`ADDRESS_LIST_0_1` for `ETH_0_1` with one path template, `m/44'/60'/0'/1/{i}` (the change addresses of the first Ethereum account), and
nothing else: the browser fills in the index, derives the key through the person's Account and spells the address itself. The template is
one no list the browser ships derives, so the list is offered beside them. `window.listBehaviour({ template })` makes it describe itself
another way and `window.listState()` counts what it was asked.

`site.mjs` returns the files as a map and as the files of a site that offers the list, with the starting behaviour written to
`behaviour.js` as `window.listDefaults`.

**What it depends on.** Nothing at runtime beyond the pages' own files.

**What it must never import.** Anything under `src/`.
