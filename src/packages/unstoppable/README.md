# `src/packages/unstoppable/`: the names of Unstoppable Domains

**What it is.** The names of Unstoppable Domains as one `name-resolution` integration of the package `orivon.unstoppable`, served at `https://unstoppable.orivon.eth` and added at the first start through the normal install. It answers `NAMES_0_1` for the 146 endings its registries hold and no DNS serves (`.crypto`, `.x`, `.wallet` and more). It reads the chain that holds a name from servers its declaration names, two of which must agree, and Ethereum through the nodes the person ordered. No answer is proven. Why: [`ADR-0299`](../../../docs/decisions/ADR-0299-a-name-on-a-chain-orivon-does-not-prove-needs-two-servers-that-agree.md).

| Folder | What it is | Tied to Electron? |
|---|---|---|
| `integration/` | The declaration, the hidden page's script, the reads of each chain and the rules for records ([`README.md`](integration/README.md)) | No |
| `packet.ts` | The package as the build reads it: the icon, the page, its script bundled from `integration/host.ts`, the manifest | No |
| `main/index.ts` | The door: `UNSTOPPABLE_PACKET`, the listing the build's list of packets carries | No |

**What it may import.** Core's generic machinery (`src/protocols/resolution/`, `src/standards/`, `src/contracts/`) and its own files. **What it must never import.** Another package. **What core must never import** of it: anything but `main/index.ts`, which only `src/packages/preinstalled.ts` imports.
