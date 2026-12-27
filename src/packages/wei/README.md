# `src/packages/wei/`: the `.wei` names package

**What it is.** The names of the Wei Name Service as one `name-resolution` integration of the package `orivon.wei`, served at `https://wei.orivon.eth` and added at the first start through the normal install. It answers `NAMES_0_1` for `.wei`, sub-names included, and reads Ethereum only through the Ethereum read code (`ETH_NET_0_1_READONLY`) of the nodes the person ordered. It lists `wei.limo` as the gateway of `.wei`.

| Folder | What it is | Tied to Electron? |
|---|---|---|
| `integration/` | The declaration, the script run as a Worker and the read of the contract ([`README.md`](integration/README.md)) | No |
| `packet.ts` | The package as the build reads it: the icon, the script bundled from `integration/host.ts`, the manifest | No |
| `main/index.ts` | The door: `WEI_PACKET`, the listing the build's list of packets carries | No |

**What it may import.** Core's generic machinery (`src/protocols/resolution/`, `src/standards/`, `src/contracts/`) and its own files. **What it must never import.** Another package. **What core must never import** of it: anything but `main/index.ts`, which only `src/packages/preinstalled.ts` imports.
