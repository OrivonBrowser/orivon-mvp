# `test/apps/integrations/fixturens-resolver/`: a name resolver that is a page

**What lives here.** `files/` is the bundle of a site whose page, `resolver.js`, answers `NAMES_0_1` for the names a static table
that `records.js` sets holds. A name the table does not hold answers no owner default and no records.
`site.mjs` returns the files as a map, with the manifest that offers the page as the name resolver of `.fixturens` (or of the
namespaces a spec names), the integration's name on the Integrations page (`title`, so two copies installed from two sites can be
told apart) and the table the spec chose, so its records can point at a content identifier only the spec knows. `delayMs` makes a name that
starts with `slow-` wait that long before it is answered, and the page keeps the name and the sorted keys of the context of every call
(`window.askedContexts()`), which a spec reads with the host seam's `call`.

**What it depends on.** Nothing at runtime beyond the page's own files.

**What it must never import.** Anything under `src/`.
