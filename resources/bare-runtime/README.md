# Bare runtime

The `bare` program that starts a Pear desktop app's worker as a process of this computer
([`src/main/bare/`](../../src/main/bare/README.md)). Orivon ships it and runs no other: the worker's JavaScript and its
native add-ons are the app's, the program that runs them is Orivon's, checked before every start.

| File | What it is |
|---|---|
| `bare-runtime.json` | The pin: the runtime's version, the npm tarball it comes from and that tarball's sha512, and one entry per system with the file's name inside the tarball, its size and its sha256 |
| `LICENSE` | Apache-2.0, the licence of Bare and of the `bare-sidecar` package that carries it, committed and pinned by `bare-runtime.json`; every package ships it beside the program, and the third-party notices file repeats it |
| `linked/` | The licence texts of the libraries linked into the program, one file each, named by `linked` in the pin |
| `<platform>-<arch>/bare` (`bare.exe` on Windows) | The program for one system, fetched by [`scripts/build/fetch-bare-runtime.mjs`](../../scripts/build/fetch-bare-runtime.mjs), which git ignores |

**Why this pin differs from a local node's** ([`ipfs-node`](../ipfs-node/), `swarm-node`). A node is one WebAssembly
build, so its manifest names one IPFS directory and the same files for every system. This is a native program, one for
each operating system and architecture, so each entry names its `platform` and `arch`, and its source is one npm tarball
holding all six, checked by the tarball's own sha512 and then file by file, not a directory of files named by a CID. A
package ships only the folder of the system it is built for.

**Where it is found.** A checkout reads `resources/bare-runtime/<platform>-<arch>/`; a package reads the same path under
its resources folder. `ORIVON_BARE_RUNTIME_TARBALL` names a local copy of the tarball for the fetch to read instead of
the network. Nothing names a folder for the program itself: a file elsewhere is not the one Orivon starts.

**Licences.** The program is Bare (Apache-2.0), built by Holepunch. It statically links the JavaScript engine V8
(BSD-3-Clause), the libraries V8 is built from, and libuv (MIT), and holds the Apache-2.0 JavaScript modules of Bare's own
libraries. `linked` in the pin names each linked library, the version or source revision it is at, and the file under
`linked/` that holds its licence text, taken from the library's own source at that revision; every build's third-party
notices repeat them. Which libraries are named is read from V8's own build at that version, not from Holepunch: *provisional*
until someone qualified reads the list.

**Updating the pin.** Take the new tarball's integrity from `npm view bare-sidecar@<version> dist.integrity`, the six
files' sizes and hashes from the unpacked tarball (`npm pack bare-sidecar@<version>`), the runtime's version from its
`versions.json`, and the licence from its `LICENSE`. The program says which V8 and libuv it holds (`Bare.versions`): take
their licence texts at those tags, and the texts of the libraries V8's `DEPS` names at that tag, into `linked/`.
