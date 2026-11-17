# `src/packages/ipfs/`: the IPFS package

**What it is.** A built-in package, `orivon.ipfs`, and not core ([`../README.md`](../README.md) says what that means). It holds what the browser does for the person's pinning service, and the page
`orivon://integrations/GUI/orivon.ipfs` that sets one up.

| Folder | What it is | Tied to Electron? |
|---|---|---|
| `main/index.ts` | The door: `installIpfsPackage` starts the service when the standards install, and `ipfsPackageDomains` gives the internal domains the page asks | Yes, through the service it starts |
| `main/pinning/` | The service, its connection, its setup and its domain ([`README.md`](main/pinning/README.md)) | Only `install-pinning.ts` |
| `main/names-domain.ts` | What the page may ask of the names pages read: the switch, how many are kept, and to turn the keeping on or off | Only through the settings store it is handed |
| `main/pinning-slot.ts` | The slot the page's domain reads the connection through | Yes, through the context type |
| `renderer/names-section.ts`, `renderer/names-part.ts` | The section that says whether the names pages read are kept findable, and how many are, and what it knows of them | No: rows over the part |
| `renderer/index.ts` | The door: the page's module, its sections (the pinning service, the names kept findable) and the parts that load the names and the pinning service | No: DOM code over the bridge |

**What it may import.** Core's generic machinery: the credential vault, the hosted road, the internal domain type, the shared page kit and Settings' row kit. It takes what core asks of it from
[`../../main/announce/pin-port.ts`](../../main/announce/pin-port.ts) and fills `../../main/announce/release-hook.ts` and `../../main/registry-pinning.ts`.

**What it must never import.** Another package, and `../../main/announce/` beyond those three files. **What core must never import** of it: anything but `main/index.ts` and `renderer/index.ts`.
