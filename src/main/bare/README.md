# `src/main/bare/`: the Bare runtime Orivon starts a Pear desktop app's worker with

**What lives here.** The one program Orivon starts a worker with, and the check that it is the pinned one.
`runtime-binary.ts` is what the rest of main calls: `resolveBareRuntime()` answers the path of the runtime for this
system after checking its size and SHA-256 against the pin, or the reason it cannot (`unsupported-platform`,
`missing`, `mismatch`, `store-install`); `bareRuntimeVersion()` answers the pinned version without reading a file, for
`orivon.bare.versions`; `bareRuntimeStatus()` answers the state for `orivon://report`. `runtime-pin.ts` holds the logic and takes
the pin, the system and the folders as arguments.

**Tied to Electron.** `runtime-binary.ts` imports `electron` (`app.isPackaged`, `app.getAppPath()`) and compiles in the
pin, `resources/bare-runtime/bare-runtime.json`, the way a local node's manifest is compiled in. `runtime-pin.ts` imports
only Node and runs under plain vitest.

**What it depends on.** `resources/bare-runtime/` (the pin and the fetched file;
[its README](../../../resources/bare-runtime/README.md) says where each comes from), and
[`../os/windows-store.ts`](../os/windows-store.ts) (`isStoreInstall`).

**What it must never import.** Anything a page or a worker supplies: no path, name or hash reaches this folder from
outside, and the folder the program is read from is the package's or the checkout's own, never one an environment
variable names.

**Owner stream.** `bare`.

## Design notes

**Verified at every call, from a folder only Orivon's installer writes.** The pin names the file by size and
SHA-256. A hash check and a start are two steps and an operating system's `exec` reads the file again, so a file
replaced between them would run: the in-process second check a local node's component gets is not available for a
native program. What closes the window is that the file is in the package, written once by the installer, and a link, a
file that is not regular or one that cannot be executed is refused beside a changed one.

**Refused rather than started where Orivon cannot start it.** A system with no pinned program answers
`unsupported-platform`. A Microsoft Store package answers `store-install`: an MSIX starts only the programs its
manifest names, and the manifest does not name this one.

**macOS.** The program is signed with the app's hardened runtime and its own entitlements
(`build/entitlements.bare.mac.plist`, signed by `scripts/build/mac-sign.mjs`): the JIT entitlements V8 needs, and library
validation off, because a worker loads native add-ons that its app's build made and Orivon never signed.
