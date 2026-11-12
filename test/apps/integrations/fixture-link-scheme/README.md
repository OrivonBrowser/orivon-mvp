# `test/apps/integrations/fixture-link-scheme/`: a site that opens the links of one scheme

**What lives here.** `files/` is the bundle of a site whose one integration is a `link-scheme` for `fixlink`, hosted as the site's own page. The page
(`app.js`) keeps every link the browser sends it through `orivon.app.onOpenUrl`, in `window.__links`, and answers two buttons with the page's own
calls, `orivon.app.requestSchemeHandler` and `isSchemeHandler` for the scheme, in `window.__answers`. The manifest asks for no capability: the row the
install question names is what makes the site a candidate for its scheme.

The options of `fixtureLinkSchemeSiteFiles` name the app, the integration and the scheme, so a second site can declare the same scheme, or one a
protocol serves.

**What it depends on.** Nothing at runtime beyond the page's own files.

**What it must never import.** Anything under `src/`.
