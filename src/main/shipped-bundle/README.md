# `src/main/shipped-bundle/`: the files of an integration the browser carries, assembled and served the way any site's are

**What lives here.** The pieces that put a set of files in front of the loader as a site. In this build the one integration the browser serves from an embedded bundle of its own is the AI agent ([`../builtin-agent/`](../builtin-agent/)):
how its files become one pinned bundle at build time, how that bundle is handed to the loader as a read-only store, and how its host is started from it. The integrations of every package are pre-installed packets
([`../preinstalled/`](../preinstalled/)): added at a profile's first start through the install an added integration takes and run from the copy the profile pinned, so none has a host spec, a grant written at each start or an
embedded bundle here. The files of a pre-installed site and of a folder the person loaded ([`../unpacked/`](../unpacked/)) are served as a site by `filesFetch` and `listedFiles`.

| File | Job |
|---|---|
| `packet.ts` | `PacketListing` and `PacketContent`: what a built-in package states for the build to turn it into a pre-installed site (`../preinstalled/`), types only |
| `assemble.ts` | `assembleShipped`: the pages and the manifest of one integration, the bundle hash of all of them and the pin that records the hash and every file's digest, with a fixed time so the same files always make the same pin. `EmbeddedBundle`, the shape the build leaves in the browser |
| `embedded.ts` | `embeddedPayload`: what a build left in a carrying file as JSON text, read back through the function the carrying file hands over (it alone can spell the name the build replaces), checked by the caller and absent the way the caller says when the read fails; `embeddedBundleReader`, the same for a bundle: the bundle, which throws a message of the caller's when the build left none, and its hash |
| `host-spec.ts` | `shippedHost`: the principal, the held files and the `HostSpec` of the host of the integration served from an embedded bundle, configured by its log name, origin, declaration id, row id, declaration type, bundle, whether the AI agent switch bears on it, what its page provides and whether it is an agent |
| `files-fetch.ts` | `filesFetch(origin, files)`: files held in memory as a loader `Fetch`, answering the files it holds and finding nothing else, and refusing any other origin; `FILES_RESOLVER`, which names nothing and says the files are in hand, so no lookup is made |
| `listed-files.ts` | `listedFiles(origin, files)`: the files a bundle hash covers (the manifest, the entry and `assets[]`) and their bundle hash, or the first reason the files are no bundle. A file the manifest does not list is not hashed |
| `storage.ts` | `embeddedStorage`: the bundle as a read-only `LoaderStorage`, so the host session serves it through the loader's own path (the pin is read back and the whole tree re-verified before a byte is served). Every write rejects, and no origin but the bundle's has anything in it |

**Tied to Electron?** No: none of these files imports anything from `electron`, and they run under plain vitest.

**What the build leaves beside the browser.** `scripts/build/bundles/embed-bundle-plugin.ts` also writes `shipped-integrations/<name>.json` into the main build's
output: the integration's id as a provider is asked about it (`integration:<bundle hash>#<declaration id>`), the declaration id, the origin and the
bundle hash. A release or a provider reads the id of what the browser ships there instead of working it out; it changes with the files.

**What it depends on.** [`../../broker/policy/`](../../broker/policy/) (the bundle hash and the pin), [`../../loader/`](../../loader/) (`LoaderStorage`, the entry path), [`../../integrations/`](../../integrations/) (the row, `runsHost`) and, for `host-spec.ts`, the types of [`../integration-host/`](../integration-host/) and `hostHasNet` of [`../integrations/`](../integrations/).

**What an embedded bundle may reach.** Nothing here writes a grant. What an integration of a bundle or of a pre-installed packet may reach is what the install of its declaration granted, and the declaration bounds it: the THORChain node's, for one, lists two `https.connect` hosts (`../../packages/thorchain/integration/declaration.ts`) and nothing else.

**What it must never import.** The renderer; a way to write into the bundle's storage.

**Owner stream.** `integrations`.

## Design notes

**One assembly, one storage, one reader of what the build embedded and one host spec serve every bundle the browser embeds, so a second one cannot drift from the first.** A copy of
any would be a second place where the pin is made or read, and the pin is what keeps the files the browser carries the ones its build
made. The build embeds each bundle with `scripts/build/bundles/embed-bundle-plugin.ts`, which is also shared.
