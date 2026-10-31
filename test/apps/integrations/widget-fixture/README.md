# `test/apps/integrations/widget-fixture/`: a site that offers widgets

**What lives here.** `site.mjs` builds the files of a site whose manifest offers two widgets (`weather`, which needs 120 by 80, and
`clock`), each a small page that marks whether it holds `window.orivon`, and of `long.html`, a tall page that asks the browser for
`WIDGETS_0_1`, places the first widget where an element sits and moves it when the page scrolls. The specs in
[`test/integrations/`](../../../integrations/) serve the files from loopback servers, or publish them at a name, and read where the
browser put each widget.

**What it depends on.** Nothing at runtime beyond the page's own files.

**What it must never import.** Anything under `src/`.
