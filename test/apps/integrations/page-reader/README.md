# `test/apps/integrations/page-reader/`: an integration that reads a web page

**What lives here.** `files/` is the bundle of a site, served as `page-reader.eth`, whose one integration, `reader`, declares `WEB_FETCH_0_1` in its
`uses` and answers `READ_0_1@page-reader.eth` (`read`, `holds`). `reader.js` reads the page at the address it is given with `fetchText` on its own
behalf and answers `{ value, error }` as JSON text: the answer of the code, or the code of the error that ended the call. `holds` answers the names
of the functions on the handle the browser gave. `site.mjs` returns the files, the declarations (their hashes are worked out from the bytes) and the
site as a bundle.

A spec starts it with `test/integrations/web-fetch-support.ts`, which serves named fixture websites over TLS on this computer.
