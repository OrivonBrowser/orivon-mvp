# `test/apps/integrations/web2-resolver/`: a name resolver that answers the address of a server

**What lives here.** `files/` is the bundle of a site whose page, `resolver.js`, answers `NAMES_0_3` for the names of a static table that
`records.js` sets: each name has the address of the server that should answer for it. A name the table does not hold answers no records, so
the next row of its group is asked.
`site.mjs` returns the files as a map, with the manifest that offers the page as the name resolver of `*` (or of the namespaces a spec
names, such as `.com`), that lists `NAMES_0_3` in `codes`, the integration's name on the Integrations page (`title`) and the table the
spec chose, so its addresses can point at a server only the spec started.

**What it depends on.** Nothing at runtime beyond the page's own files.

**What it must never import.** Anything under `src/`.

**Test only.** A test build lets such an address be this computer's (`src/main/route/name-front-test-seam.ts`); nothing here ships.
