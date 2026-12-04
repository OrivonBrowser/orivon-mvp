# `src/main/preinstalled/`: the sites this build adds to a profile at its first start

**What lives here.** The browser can carry the files of a site and the ids of the integrations it adds from them: a package of `src/packages/` built into a site under a name of its own (a packet), or a site vendored as it was published. The build writes each site's files to a folder of its own in the packet store beside the main build (`out/main/packets/<store>/`) and carries only the folder's name and bundle hash in the main build; a run reads the folder back and checks it against that hash before anything is added. At the first start of a
profile the install runner adds those integrations from the files as it adds them from the network, with the question answered as it is drawn,
and writes the site down. The packets are added first, in the order [`../../packages/preinstalled.ts`](../../packages/preinstalled.ts) lists them, and the start waits for them: the shell's first window is drawn once their rows are in the registry. The vendored sites are added in the background after them. A packet's `orivon.<name>` package name is held only by the origin its listing gives (`pairedNamesOf` in `listed.ts`), and a packet is off in private windows until the person allows it there, as any added integration is. The extensions a packet or site carries follow the default profile's switch (`ORIVON_DEFAULT_PROFILE`, [`../default-profile/README.md`](../default-profile/README.md)): with it off the run leaves out each integration whose manifest declaration is an extension, and a site that lists nothing else is skipped before it is tried or written down. A packet or site that was added, or whose integrations the profile already holds, is not tried again, and one that was not added is tried at the next start, up to three tries. After
that the row is an added copy like any other: it follows the site's name to new versions, is judged under the same identity, is removed by Remove, and is added back by "Add from a site...". The vendored list a build carries is
[`sites.ts`](sites.ts) and the packets are in [`../../packages/preinstalled.ts`](../../packages/preinstalled.ts) (it is the one list that imports each package's door, so nothing here names a package); the files are under [`../../../resources/preinstalled-sites/`](../../../resources/preinstalled-sites/README.md).

| File | Job |
|---|---|
| `sites.ts` | `PreinstalledSite` (address, folder, ids, bundle hash, the publisher the build read) and `PREINSTALLED_SITES`, the vendored sites this build carries |
| `store.ts` | The packet store: where the build writes each site's files (`PACKETS_DIR`, `siteStore`), the name and hash the main build carries for each (`EmbeddedPacket`), and `readPacketFolder`, which reads a folder back by canonical path |
| `snapshot.ts` | `checkSnapshot`: throws unless the files are the ones the site records (they hash to its bundle hash, every listed id is declared) and returns the files the browser serves, for [`../shipped-bundle/`](../shipped-bundle/)'s `filesFetch` to give the loader as the site would serve them. The build runs it and a run runs it again before an install |
| `carry-inputs.ts` | `carryInputsOf`: what the packages' door takes to carry an earlier version's settings and switches (the settings, the private session, the log and report lines, the rows) |
| `embedded.ts` | The one place the build leaves the packets' names and hashes (`embedPayload` in `scripts/build/bundles/embed-bundle-plugin.ts`), read by the shipped-bundle reader (`embeddedPayload`): none when the build left none |
| `listed.ts` | Which packets and sites a run adds, and how each one's files are read: the compiled lists with the hashes the build embedded, or in a test build the compiled packets and, only when a spec hands them through `ORIVON_TEST_PREINSTALLED_SITES`, the vendored sites (the file's `packets` stand in for the compiled ones); `pairedNamesOf`, the package names the packets' listings pair with their origins |
| `as-drawn.ts` | The answer pressing Add gives the install question, and a refusal to anything else |
| `record.ts` | The per-profile record of the sites tried, with how the last try of each ended and how many tries there were |
| `run.ts` | Tries each site the record allows, in a normal profile only: reads its files, checks them, adds it (without its extensions when `withExtensions` is false: a site left with nothing to add is `skipped`), and reports each try that did not add it through diagnostics (no folder, or files that are not the ones the build hashed, are refused as `no-files` and `other-files`) |
| `start.ts` | Builds the install runner from the install's own parts with the checked files, the answer and the recorded publisher changed (the icon the question shows is read from the files, as an Add reads it), marks the extension install as the first start's (`SiteCrx.preinstall` in `../extensions/install-site-runner.ts`: no question, pinned, and the copy an earlier start loaded in place taken over), and runs the pre-install |
| `rows-off.ts` | `ORIVON_TEST_ROWS_OFF` (test builds only): names the packages whose rows a start that adds their packets turns off, so a spec runs without that package answering |

**Tied to Electron?** None of these files imports `electron`: they run under plain vitest. `start.ts` is called from
`../install/integration-install-subsystem.ts`, which is tied to Electron.

**What it depends on.** [`../integrations/`](../integrations/) (the install runner, the bundle store, the grant and registry stores, the owed
list), [`../shipped-bundle/`](../shipped-bundle/) (the files served as the site, and the hash of the files its manifest lists), [`../diagnostics/`](../diagnostics/) (`noteProblem`), [`../../loader/`](../../loader/), [`../../broker/policy/`](../../broker/policy/).

**What it must never import.** The renderer, the preload, IPC or the install test hook. Nothing outside this folder but the subsystem file named
above may import it: the files' source and the answered-as-drawn path are handed to the runner here and are never a field of an install
request, so no page, IPC message or test hook can take them. `tests/no-reach.test.ts` fails when a file of the request path names them.

**Owner stream.** `integrations`.
