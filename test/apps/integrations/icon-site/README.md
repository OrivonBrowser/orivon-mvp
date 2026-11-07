# `test/apps/integrations/icon-site/`: a site whose integrations name icons

**What lives here.** `site.mjs` builds the files of a site that offers nine search engines. One names a picture the browser may
draw, one a picture with a script in it, one a copy of a mark the browser bundles, one has the name of a built-in and names the
good picture, one names no icon, one names a changed copy of a bundled mark beside a name that only looks like a built-in's (a
Cyrillic letter in it), one names a picture whose shapes nest into billions, and two name the good picture beside a built-in's name
with a trade mark sign after it and with a second word joined to it. The spec in [`test/integrations/`](../../../integrations/) publishes the site at a `.eth`
name, adds each engine and reads what the question and the Integrations page draw beside it.

**What it depends on.** `node:zlib`, to build the picture. The browser's own mark is handed in by the spec.

**What it must never import.** Anything under `src/`.
