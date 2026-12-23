# `src/packages/nym/`: the Nym mixnet as a tunnel integration

**What lives here.** A `tunnel` integration that runs Nym's mixnet client, pinned in `resources/nym-tunnel/`, in the integration's hidden page, and the
package's own page. The build's list (`../preinstalled.ts`) carries it, and a new profile starts on its tunnel.

| File | Job |
|---|---|
| `declaration.ts`, `manifest.ts`, `paths.ts` | The tunnel's declaration (streams and datagrams, every `https` address) and the manifest of the site |
| `packet.ts`, `pins.ts`, `listing.ts` | The files of the site, the client checked against its pins, and how the build's list would name the package |
| `settings.ts` | The two privacy levels and what each passes the client |
| `gui-channel.ts`, `gui/` | The package's page (what the tunnels do, how many are open, the level) and what it says to the hidden page |
| `integration/page.ts` | The hidden page: registers the openers at once, one Worker for each isolation token, reports its tunnels |
| `integration/opener.ts`, `instances.ts` | What the browser asks for; one tunnel per identity, at most six, idle and stalled ones closed |
| `integration/tunnel-start.ts`, `tunnel-worker.ts` | A tunnel brought up in a Worker of its own, with the client's database in memory |
| `integration/dns.ts`, `streams.ts` | Names looked up inside the tunnel; the streams and datagram channels handed to the page |
| `integration/relay-worker.ts`, `relay-page.ts`, `relay-messages.ts`, `close-event.ts` | The Worker's `fetch`, `WebSocket` and `Blob`, carried to the page |
| `integration/page-network.ts` | The page's end of the network: HTTP and WebSocket over `net.connectSecure` |
| `integration/privacy.ts`, `facts.ts`, `scrub.ts`, `document.ts` | The level the page keeps, what it says of its tunnels, keys taken out of words |
| `main/` | The door: the level's preference file for private windows, and the carry of an earlier version's switch |
| `e2e/` | The package in the browser over a stand-in client; the client on the real mixnet, opt-in (`ORIVON_NYM_LIVE=1`) |

**Tied to Electron?** Only `main/index.ts`, through the host offer. The rest is plain TypeScript for a Chromium page and its Workers.

**What it depends on.** The contracts, `fake-indexeddb`, the routed network's HTTP and WebSocket codecs (`preload/routed/`), and the host offer's wire.
**What it must never import.** `electron`, or another package.

The reasons and measurements are in [`DESIGN.md`](DESIGN.md).

**The icon.** It names the Nym tunnel and nothing else.

| File | Source |
|---|---|
| `nym.png` | `nym-vpn-app/public/icon.svg` in `https://github.com/nymtech/nym-vpn-client` (the file's last change is commit `ce4c206369850f08449f277a25d8fc6a1e094fc3`; read at `09c436fd2cfc941649fc15db97290bc3e373e0ff`), the app icon of NymVPN and the same mark `https://nym.com` serves as its favicon (`/icons/App-Icon-32x32-retina.svg`): a dark N on a green rounded square. Drawn as a 64 px PNG. The code is GPL-3.0; the mark belongs to Nym Technologies SA and is shown only to name the Nym tunnel. The file is named for the service, so an installed integration whose name holds the word draws no icon of its own. It reads on the light and the dark theme alike |
