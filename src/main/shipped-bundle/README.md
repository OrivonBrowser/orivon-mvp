# `src/main/shipped-bundle/`: the files of an integration the browser carries, assembled and served the way any site's are

**What lives here.** The pieces that put a set of files in front of the loader as a site. The integrations of every package are pre-installed packets
([`../preinstalled/`](../preinstalled/)): added at a profile's first start through the install an added integration takes and run from the copy the profile pinned, so none has a host spec, a grant written at each start or an
embedded bundle here. The files of a pre-installed site and of a folder the person loaded ([`../unpacked/`](../unpacked/)) are served as a site by `filesFetch` and `listedFiles`.

| File | Job |
|---|---|
| `packet.ts` | `PacketListing` and `PacketContent`: what a built-in package states for the build to turn it into a pre-installed site (`../preinstalled/`), types only |
| `embedded.ts` | `embeddedPayload`: what a build left in a carrying file as JSON text, or in a file that text names, read back through the function the carrying file hands over (it alone can spell the name the build replaces), checked by the caller and absent the way the caller says when the read fails. A file that cannot be used is told once in the log and noted for a report |
| `stored-payload.ts` | The file form of a payload too long for the code: the text the code carries (the file's path below the main build's output and its digest), and `payloadText`, which reads the file and refuses any bytes but the ones the build wrote |
| `files-fetch.ts` | `filesFetch(origin, files)`: files held in memory as a loader `Fetch`, answering the files it holds and finding nothing else, and refusing any other origin; `FILES_RESOLVER`, which names nothing and says the files are in hand, so no lookup is made |
| `listed-files.ts` | `listedFiles(origin, files)`: the files a bundle hash covers (the manifest, the entry and `assets[]`) and their bundle hash, or the first reason the files are no bundle. A file the manifest does not list is not hashed |

**Tied to Electron?** No: none of these files imports anything from `electron`, and they run under plain vitest.

**What the build leaves beside the browser.** `scripts/build/bundles/embed-bundle-plugin.ts` also writes `shipped-integrations/<name>.json` into the main build's
output: the integration's id as a provider is asked about it (`integration:<bundle hash>#<declaration id>`), the declaration id, the origin and the
bundle hash. A release or a provider reads the id of what the browser ships there instead of working it out; it changes with the files.

**What it depends on.** [`../../broker/policy/`](../../broker/policy/) (the bundle hash and the pin), [`../../loader/`](../../loader/) (`LoaderStorage`, the entry path), [`../../integrations/`](../../integrations/) (the publisher a listing records).

**What it must never import.** The renderer; a way to write into the bundle's storage.

**Owner stream.** `integrations`.

## Design notes

**A long payload is in a file.** A start reads and compiles the whole main chunk, and parsing a payload costs time there, so a payload longer than `INLINE_LIMIT` (the build plugin's) is written to
`embedded/<name>.json` beside the build, with its path and digest in the code. The file is read when the payload is first needed and checked against the digest before it is parsed.
