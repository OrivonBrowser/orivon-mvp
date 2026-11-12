# `test/apps/integrations/swarm-node-page/`: a Swarm node that is a page

**What lives here.** `files/` is the bundle of a site whose page, `node.js`, provides `SWARM_0_2` from a table of files (`table.js`: a
reference and a path to the text the node answers) and keeps nothing: a read of a file it holds answers its text, a text that is no reference is
`invalid`, as the standard's tests ask of a node, and one it does not hold is `unavailable`. The group that publishes is the browser's alone, so
the page does not answer it. `window.nodeState()` tells what it was asked, in order and whether or not it could answer, so a spec can say which provider answered a read and that
none was asked while the browser was still asking the person.

`site.mjs` returns the files as a map, and as the files of a site that offers the page as a network node, with the table a spec hands it.

**What it depends on.** Nothing at runtime beyond the page's own files.

**What it must never import.** Anything under `src/`.
