# `resources/`: files the browser ships beside its code

**What lives here.** Files the application reads at run time that are not source:
- [`default-profile/`](default-profile/): what a new profile starts with.
- [`flavours.json`](flavours.json): the apps a package can be tagged to open on first run (read by [`src/main/flavour/`](../src/main/flavour/README.md); the release workflow checks each against its port).
- [`integrations/`](integrations/): the revocation list the build carries (`revocations.json`, format `orivon-revocations/1`),
  read by [`src/main/integrations/`](../src/main/integrations/README.md); a profile uses it until a newer list arrives.
- [`wit/`](wit/): the WIT world a component-hosted integration implements (`orivon-integration.wit`). Nothing reads it at run time; it is the interface component authors build against. The one import
  the Swarm node's page gives the node is described beside the code that answers it, in [`../src/packages/swarm/node/orivon-node.wit`](../src/packages/swarm/node/orivon-node.wit).
- [`preinstalled-sites/`](preinstalled-sites/README.md): the files of the sites the build adds to a profile at its first start, written beside the
  main build at build time (`out/main/packets/`) and read by [`src/main/preinstalled/`](../src/main/preinstalled/README.md). This build lists `qrwallet.orivonstack.eth`, whose
  folder [`SOURCE.md`](preinstalled-sites/SOURCE.md) says where it comes from.
- `<name>-node/`: a local node's files (`swarm-node`, `ipfs-node`). The IPFS node is the build of the public
  `orivon-ipfs-node` repository's branch `parity-node-6` at `e82ad6f`: reading, add, pin and CAR import (whole or in parts), publishing with sealed keys for a lifetime a caller names, hole punching, and,
  on every start, the key routes and the routes that put and keep a record somebody else signed and say who provides a content id
  (not yet in that repository's `main`; provisional: the pin is a local build until it is); a new pin names the CID of that build's folder.
- `gnosis-light-client/`: Gnosis Chain's light client, a WebAssembly build of Helios from Orivon's own fork (the glue and the
  module, `index.js` and `index_bg.wasm`, and the licence), carried by the Helios package's packet as the files of its page, which runs it when
  something reads Gnosis Chain. Its pin file is the package's ([`src/packages/helios/gnosis-light-client.json`](../src/packages/helios/gnosis-light-client.json)); only the fetched files are here.
- [`bare-runtime/`](bare-runtime/README.md): the program that starts a Pear desktop app's worker, pinned for each operating
  system and architecture, from one npm tarball.
- [`nym-tunnel/`](nym-tunnel/): Nym's mixnet client as WebAssembly, the tunnel of the Nym package (`src/packages/nym/`). Built
  from Nym's source with one patch (`vendor/nym-smolmix/`).

A node's or the tunnel's folder holds only its manifest (`<name>.json`: the IPFS directory's CID and each file's size
and sha256) in git; a build a package carries (the light client) has that manifest in the package's folder and none here. `scripts/build/fetch-local-nodes.mjs` fetches the files a manifest pins into this folder, which git ignores,
and the browser runs only files that match. `ORIVON_<NAME>_DIR` (`ORIVON_NYM_TUNNEL_DIR`, `ORIVON_GNOSIS_LIGHT_CLIENT_DIR`) names a local directory to
copy them from instead. A fetch that no gateway answers leaves `.fetch-failed.json` in the folder, which holds the next
fetches back for six hours (`docs/development/setup.md` section The local nodes' files).

`electron-builder.yml` copies each folder here into the package's resources folder (`extraResources`; of `bare-runtime/`
only the folder of the system being packaged); a run from source reads them from this checkout.

**What it depends on.** Nothing: it holds data.

**What it must never contain.** Code, or a file fetched at install time that is not gitignored.
Fetched files go in a folder git ignores, and the script that fetches them names its pin
(`default-profile/bundled-extensions.json`).
