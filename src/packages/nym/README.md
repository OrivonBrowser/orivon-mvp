# `src/packages/nym/`: the Nym mixnet client as a tunnel integration

**What lives here.** The part of a `tunnel` integration that runs Nym's mixnet client, pinned in `resources/nym-tunnel/`, in the integration's hidden page. No packet
lists it yet: the browser's own Nym tunnel is still [`../../protocols/nym-tunnel/`](../../protocols/nym-tunnel/), and only the live spec runs what is here.

| File | Job |
|---|---|
| `integration/tunnel-worker.ts` | One tunnel, in a Worker of its own: the client's database in memory, its network the relay's, and the streams and datagrams the page asks for, handed over as transferred streams |
| `integration/relay-worker.ts` | The Worker's end of the relay: the `fetch`, the `WebSocket` and the `Blob` the client finds in the Worker |
| `integration/relay-page.ts` | The page's end: makes each connection with the page's own network, to `https:` and `wss:` addresses only, and ends them all when the page ends the Worker |
| `integration/relay-messages.ts` | What the two ends say to each other |
| `e2e/` | The live spec on the real mixnet, opt-in (`ORIVON_NYM_LIVE=1`), and the smallest page that offers the client as a tunnel |

**Tied to Electron?** No: plain TypeScript for a Chromium page and its Workers.

**What it depends on.** The contracts, and `fake-indexeddb`. **What it must never import.** `electron`, [`../../protocols/nym-tunnel/`](../../protocols/nym-tunnel/), or another package.

## Design notes

**A tunnel is a Worker.** The client keeps its state in the module instance and allows one tunnel per instance. The page compiles the module once and hands it to each Worker; ending the Worker gives the instance and its memory back.

**The Worker asks the page for its connections.** The browser gives an integration's sockets to the page alone, and what a Worker asks for itself is refused. The page's network goes out through the broker under the `https.connect` grant, which
refuses loopback, the local network and a name that leads there.

**The relay's `Blob`.** The client wraps each packet in a `Blob` before it sends it. The relay's own keeps the bytes in the Worker.
