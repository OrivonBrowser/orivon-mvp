# `test/apps/integrations/onthefly-site/`: a site that brings its own bitcoin price feed

**What lives here.** `files/` is the bundle of a site whose page, `app.js`, asks the browser for the codes a spec posts to it and for
the bitcoin price once it holds the handle, and whose `price.html` is a feed that answers `BTC_PRICE_0_1` from a fixed figure. `site.mjs`
returns the files as a map, with a manifest declaring the feed as an integration the person may run for the site alone (`onTheFly`) and
a node that is not marked, so a spec can compare the two. The feed leaves a value in its own `localStorage` for a spec to look for after
Delete or Clear data.

**What it depends on.** Nothing at runtime beyond the page's own files.

**What it must never import.** Anything under `src/`.
