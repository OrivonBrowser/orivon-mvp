# `test/apps/integrations/relay-tunnel/`: tunnels that are pages and relay each stream through their own sockets

**What lives here.** Three sites that each offer one `tunnel` integration, and the page of each calls `orivonIntegration.provideTunnel`
with an opener that dials through `orivonIntegration.net`. A spec imports the `*site.mjs` of the tunnel it needs, which returns the
bundle's files as a map.

- `files/` and `site.mjs`: the plain relay. Its page (`relay.js`) dials the target with `orivonIntegration.net.connect`, returns that
  socket's streams, and records each target it was asked for, with the isolation token the browser gave it. `probe.js` tells what the
  page was handed and what it was asked to open. A host whose first label is `nxdomain` is answered `notFound`, `closed-door` `reset`.
  Given `datagrams`, it also carries `udp`: each datagram channel is one socket of the page's own, sent only where the list says.
- `named-site.mjs`: the plain relay with a page of its own, built on `site.mjs`. It relays each stream to the address a map gives for
  the host it was asked for, and to the target itself when the map has none, so a spec can serve a website under a name no resolver
  knows: the tunnel is the one place that name means anything. Each stream is recorded with the name that was asked and the address that
  was dialled. It takes the map as `names`.
- `refusing/` and `refusing-site.mjs`: a tunnel that fails the way a developer's tunnel does. Its page (`relay.js`) opens each stream
  through `orivonIntegration.net`, except that the first label of the host it is asked for chooses a failure: an address no integration
  may reach (`lan`, `self`), a refusal with a code and words (`refuse`, `hostile`), an error with no code (`throw`). Any other label
  connects to loopback on the port asked for. Its `probe.js` lists what was asked.

**What it declares.** Each site takes the addresses its tunnel may dial as `connect` (`named-site.mjs` takes them from its `names` map) and
declares one `tcp.connect` pattern for each, which the install question asks and grants. A tunnel reaches a loopback target only by a pattern
that names its port, and an address no pattern names (`lan`, `self`) is refused.

**What it depends on.** Nothing at runtime beyond the pages' own files; a spec serves the targets.

**What it must never import.** Anything under `src/`.
