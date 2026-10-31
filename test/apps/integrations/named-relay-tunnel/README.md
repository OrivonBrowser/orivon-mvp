# `test/apps/integrations/named-relay-tunnel/`: a tunnel that is a page and dials a name's real address

**What lives here.** `site.mjs` returns the files of a site that offers one `tunnel` integration, built on
[`../relay-tunnel/`](../relay-tunnel/). Its page relays each stream the browser asks for through its own sockets, to the address a map
gives for the host it was asked for: a spec serves a website under a name no resolver knows, and the tunnel is the one place
that name means anything. Each stream is recorded with the name that was asked and the address that was dialled.

**What it depends on.** [`../relay-tunnel/`](../relay-tunnel/) for the manifest and `probe.js`; a spec serves the targets.

**What it must never import.** Anything under `src/`.
