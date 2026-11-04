# `test/apps/integrations/seal-probe/`: a page that tries to reach a loopback probe in every way a page can

**What lives here.** `files/` is the bundle of a site whose page, `probe.js`, makes one attempt for each way a page can send
something out (a request, an image, a WebSocket, WebRTC over UDP and over TCP, a navigation, a popup, a beacon, a request from
inside a service worker, a link hint to prefetch, preconnect or look up a name, WebTransport) and a field to type into. Each
attempt names a loopback port of the spec's own, so the probe on that port is the only evidence of an attempt that left.
`tryPrint` calls `window.print()`, which only the sealed host is asked to run. `fillStores` and `readStores` write a token into every store the page reaches and read it back. `site.mjs` returns the files as
a map, for the spec to pin, and as the files of a site that offers the page as an integration, for the spec that installs it.

**What it depends on.** Nothing at runtime beyond the page's own files.

**What it must never import.** Anything under `src/`.
