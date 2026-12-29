# `test/apps/integrations/removal-site/`: two integrations of one site that hold grants, a folder and storage

**What lives here.** `site.mjs` returns the files of a site that offers a network node (`node`) and a name resolver (`resolver`), each declaring `fs`
and `secrets`, the node also `tcp.connect`. The pages are the Bitcoin node site's (`../node-pages/btc/`); only the manifest is this folder's, so
each integration is installed with the capability rows of its own and holds them under its own principal. The spec installs both, removes the node,
and reads what the sibling and the site keep and what the node's reinstall finds.

**What it depends on.** The pages of `../node-pages/btc/`.

**What it must never import.** Anything under `src/`.
