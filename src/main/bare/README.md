# `src/main/bare/`: running a Pear desktop app's Bare worker as a process

**What lives here.** The main-process side of the Pear desktop apps feature: an app whose publisher's IPNS key is on an
allow-list, or a page on a loopback origin, may run its Bare worker as a process under Orivon's own pinned Bare runtime.

| File | Job |
|---|---|
| `runtime-binary.ts` | What the rest of main calls for the runtime: `resolveBareRuntime()` answers the path of the runtime for this system after checking its size and SHA-256 against the pin, or the reason it cannot (`unsupported-platform`, `missing`, `mismatch`, `store-install`); `bareRuntimeVersion()` answers the pinned version without reading a file, for `orivon.bare.versions`; `bareRuntimeStatus()` answers the state for `orivon://report` |
| `runtime-pin.ts` | The runtime check's logic, taking the pin, the system and the folders as arguments |
| `allow-list-format.ts` | Pure: the allow-list file (`orivon-bare-allowlist/1`), its parser and the refusals, the compiled-in IPNS name of the list (`BARE_ALLOW_LIST_IPNS_NAME`, `null` while no list is published, and then no IPNS origin is listed), and the copy of it the profile keeps |
| `allow-list.ts` | Keeps the list: reads the kept copy at start, reads the list at once and then hourly (every ten minutes while a read fails), counts a copy as `expired` after 24 hours, and answers `listedKeyOf(origin)`. Electron-free over an injected read and store |
| `allow-list-runner.ts` | The real I/O: the read through `netFetchJson` (the https form `https://<key>.ipns.orivon/allowlist.json`, so the verifier's signature check and sequence floor apply), `bare-allow-list.json` under the profile, and the test-build seam `ORIVON_TEST_BARE_ALLOW_LIST` |

**Tied to Electron, in part.** `runtime-binary.ts` imports `electron` (`app.isPackaged`, `app.getAppPath()`) and compiles in
the pin, `resources/bare-runtime/bare-runtime.json`, the way a local node's manifest is compiled in;
`allow-list-runner.ts` reaches Electron through `netFetchJson`. `runtime-pin.ts`, `allow-list-format.ts` and
`allow-list.ts` import no `electron` and run under plain vitest. The whole folder is temporary: it goes the day a
WebAssembly worker is the default.

**What it depends on.** `resources/bare-runtime/` (the pin and the fetched file;
[its README](../../../resources/bare-runtime/README.md) says where each comes from);
[`../os/windows-store.ts`](../os/windows-store.ts) (`isStoreInstall`); [`src/protocols/`](../../protocols/)
(`builtin.ts`, `address.ts` and `ipfs/names.ts`, for the one spelling of a key and the origin made from it);
[`../browsing/score-provider-client.ts`](../browsing/score-provider-client.ts);
[`src/broker/adapters/atomic-write.ts`](../../broker/adapters/atomic-write.ts).

**What it must never import.** [`src/renderer/`](../../renderer/) code, or anything a page or a worker supplies: the
list's name is compiled in, the folder the runtime is read from is the package's or the checkout's own (never one an
environment variable names), and the test seam is honoured only in an end-to-end build.

**Owner stream.** `bare`.

## Design notes

**The runtime is verified at every call, from a folder only Orivon's installer writes.** The pin names the file by size
and SHA-256. A hash check and a start are two steps and an operating system's `exec` reads the file again, so a file
replaced between them would run: the in-process second check a local node's component gets is not available for a
native program. What closes the window is that the file is in the package, written once by the installer, and a link, a
file that is not regular or one that cannot be executed is refused beside a changed one.

**Refused rather than started where Orivon cannot start it.** A system with no pinned program answers
`unsupported-platform`. A Microsoft Store package answers `store-install`: an MSIX starts only the programs its
manifest names, and the manifest does not name this one.

**macOS.** The program is signed with the app's hardened runtime and its own entitlements
(`build/entitlements.bare.mac.plist`, signed by `scripts/build/mac-sign.mjs`): the JIT entitlements V8 needs, and library
validation off, because a worker loads native add-ons that its app's build made and Orivon never signed.

**A list that cannot be read keeps its last good copy for 24 hours, and never longer.** A key removed from the list
loses its no-prompt grant at the next read that drops it; an install that cannot read keeps it until the copy is a day
old, and a copy older than that lists nothing.

**A list is refused whole.** One entry that is not an IPNS key, or a key listed twice, says the publisher did not mean
the rest, and the copy in hand stays.

**A key is compared in the one spelling its origin's label has** (`canonicalKey`, a CIDv1 libp2p-key in base36), so a
base58 peer ID in the list and the same key in a tab's address are one key.
