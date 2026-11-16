# `src/main/preinstalled/`: the sites this build adds to a profile at its first start

**What lives here.** The browser can carry the files of a site and the ids of the integrations it adds from them. At the first start of a
profile the install runner adds those integrations from the files as it adds them from the network, with the question answered as it is drawn,
and writes the site down so it is never tried again. After that the row is an added copy like any other: it follows the site's name to new
versions, is judged under the same identity, is removed by Remove, and is added back by "Add from a site...". The list a build carries is
[`sites.ts`](sites.ts); the files are under [`../../../resources/preinstalled-sites/`](../../../resources/preinstalled-sites/README.md).

| File | Job |
|---|---|
| `sites.ts` | `PreinstalledSite` (address, folder, ids, bundle hash, the publisher the build read) and `PREINSTALLED_SITES`, the list this build carries |
| `snapshot.ts` | The build's checks (the files hash to the list's bundle hash, every listed id is declared) and the snapshot served to the loader as the site would serve it |
| `embedded.ts` | The one place the build leaves the snapshots (`embedPayload` in `scripts/embed-bundle-plugin.ts`) |
| `listed.ts` | Which sites a run adds: the compiled list, or in a test build the list a spec hands through `ORIVON_TEST_PREINSTALLED_SITES` |
| `as-drawn.ts` | The answer pressing Add gives the install question, and a refusal to anything else |
| `record.ts` | The per-profile record of the sites tried, with how each ended |
| `run.ts` | Tries each site not yet recorded, once, in a normal profile only, and reports a refusal through diagnostics |
| `start.ts` | Builds the install runner from the install's own parts with the snapshot, the answer and the recorded publisher changed, and runs the pre-install |

**Tied to Electron?** None of these files imports `electron`: they run under plain vitest. `start.ts` is called from
`../install/integration-install-subsystem.ts`, which is tied to Electron.

**What it depends on.** [`../integrations/`](../integrations/) (the install runner, the bundle store, the grant and registry stores, the owed
list), [`../diagnostics/`](../diagnostics/) (`noteProblem`), [`../../loader/`](../../loader/), [`../../broker/policy/`](../../broker/policy/).

**What it must never import.** The renderer, the preload, IPC or the install test hook. Nothing outside this folder but the subsystem file named
above may import it: the snapshot source and the answered-as-drawn path are handed to the runner here and are never a field of an install
request, so no page, IPC message or test hook can take them. `tests/no-reach.test.ts` fails when a file of the request path names them.

**Owner stream.** `integrations`.
