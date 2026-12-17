# `test/apps/integrations/panel-fixture/`: an Account whose panel the confirmation sheet draws

**What lives here.** `files/` is the bundle of a site that offers one Account, `Fixture Ledger`, whose declaration names a panel page. The
hidden host (`host.js`) answers `hello` on the `panel-fixture` BroadcastChannel and keeps a value in storage, so a panel that hears it and
reads it is in the host's session. The panel (`panel.html`, `panel.js`) looks like a hardware wallet's steps and carries what a spec needs
to tell what reaches a panel: a fake Confirm, a Reject that calls `orivonPanel.reject`, a Continue that calls `orivonPanel.setHeight`, a
text field, counters of clicks and keys, and `window.__panelProbe()`, which tries what a hostile page would (a fetch to another origin,
a beacon, a WebSocket, WebRTC, a prefetch) and reports each outcome. `site.mjs` returns the files as a map and as the files of a site
that offers the Account, with the options a spec varies (where the keys are held, the panel's path, other declarations beside it).

**What it depends on.** Nothing at runtime beyond the pages' own files.

**What it must never import.** Anything under `src/`.

`files/short.html` is a second panel page that draws one heading and one sentence, loads no script and never asks for a height, so a spec can tell
what the browser measures of a page that says nothing (`site.mjs`'s `panel: 'short.html'`).
