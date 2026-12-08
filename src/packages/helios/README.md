# `src/packages/helios/`: the Helios package

**What it is.** The Ethereum and Gnosis Chain light clients that come with the browser, as one package: the files of the site `helios.orivon.eth`, which the build makes from this folder, as a `network-node` integration of the package `orivon.helios` that answers the Ethereum read codes
(`ETH_NET_0_1` and the two test networks' `SEPOLIA_NET_0_1` and `HOODI_NET_0_1`) and Gnosis Chain's (`GNOSIS_NET_0_1`, which the Swarm node reads its chain through) from the Helios clients it runs in its hidden page, one provider of those codes among the nodes a person orders ([`../README.md`](../README.md) says what a package is). The client is the one the verifier host runs today
(`../../protocols/verifier-host/light-client/`); here it runs over the page's own `fetch`, so its requests leave through the broker as any request of the page does, bound by the patterns the declaration asks for (`https.connect` on port 443 and a server on this computer).
Gnosis Chain's client is Orivon's own build of Helios (its glue and WebAssembly, fetched into `resources/gnosis-light-client/` by `scripts/build/fetch-local-nodes.mjs` and carried by the packet as its files), run only while something reads the chain. The servers each client asks are Orivon's, or the ones the person sets on the package's own page for Ethereum and for Gnosis Chain; the page keeps them in its own storage. A profile that held the earlier browser settings for them (and the light clients' switches) is carried over once ([`main/README.md`](main/README.md)).

| Folder | What it is | Tied to Electron? |
|---|---|---|
| `integration/` | The declaration, the hidden page and the package's own page, the source that starts and gives back the client, the servers it asks, the checkpoint it starts from, the offchain-lookup fence, the functions of the codes and the page's half of the carry ([`README.md`](integration/README.md)) | No: plain TypeScript for a Chromium page |
| `packet.ts` | The files of the site as `PacketContent`: the two pages, the two scripts bundled from their sources, Gnosis Chain's two files of Helios as they are, and the manifest | No: the build reads it |
| `main/index.ts` | The door: `HELIOS_PACKET`, the listing the build reads, and `installHeliosPackage`, which carries the earlier settings ([`main/README.md`](main/README.md)) | No: the settings, the log and the report are given |

**What it may import.** Core's generic machinery and, among its own folders, only what points the same way: `packet.ts` and `main/` take `integration/`, and `integration/` takes neither `main/` nor `electron`. The build bundles `integration/` into the pages' two scripts, together with the files of
core's it imports (the light client, the answer forms of `ETH_NET_0_1`, the verifier's checkpoint rules and the rules of what a server's address may be), none of which may import `electron` or a Node module at load. **What it must never import.** Another package. **What core must never import** of it: anything but `main/index.ts`.

**Not here.** The first-start install every packet shares and the host a page runs in are core's ([`../../main/preinstalled/`](../../main/preinstalled/), [`../../main/integration-host/`](../../main/integration-host/)).
