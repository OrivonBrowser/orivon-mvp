# `src/packages/extensions/`: the Default Extensions package

**What it is.** The browser extensions that come with the browser, not core ([`../README.md`](../README.md) says what that means). `orivon.extensions` is a packet ([`../../main/preinstalled/README.md`](../../main/preinstalled/README.md)):
the build turns it into the files of the site `https://extensions.orivon.eth`, and a new profile adds the extension that site carries (uBlock Origin) at its first start, with no question and pinned to the toolbar, unless the default profile's switch is off (`ORIVON_DEFAULT_PROFILE=off`: no extension is added, and the site is not tried).
The extension is an `extension` declaration whose `hash` is the SHA-256 of the `.crx` ([`integration/declaration.ts`](integration/declaration.ts)), and the `.crx` is one of the packet's files. After the first start the
copy is any carried extension's: it appears under the package on the shelf, is removed on the Extensions page like any other, and is added back by the package page's Add after the install question, naming the site as
the carrier: a package the build carries and the profile added stays on the shelf with no integration while its origin holds nothing (one rule for every packet, read from the build's list and the pre-install's record), so that page stays, and what it offers is read from the files the build holds for the site ([`../../main/preinstalled/served.ts`](../../main/preinstalled/served.ts)).

| Path | What it is | Tied to Electron? |
|---|---|---|
| `packet.ts` | The files of the site: its page, its icon, the `.crx` and the manifest that holds the package's title, summary and the declaration | No: data over the contracts, read by the build without Electron |
| `integration/` | The declaration: the package's name, title and summary, and each extension it carries with the hash of its file | No: plain data over the contracts |
| `main/index.ts` | The door: `EXTENSIONS_PACKET`, the listing that names the site, its ids and its publisher | No |
| `main/tests/` | The tests that keep the declaration level with the build's list of fetched files, and that keep core from naming the extension | Run under vitest |

**Where the files are.** The build fetches each `.crx` and unpacks it once into `resources/default-profile/extensions/<folder>` ([`../../../scripts/build/fetch-bundled-extensions.mjs`](../../../scripts/build/fetch-bundled-extensions.mjs)),
and `packet.ts` names the `.crx` there as a file of the site: a build with the file missing fails and names the fetch, and the install refuses a file that does not hash to what the declaration pins.
`resources/default-profile/bundled-extensions.json` lists what is fetched with the package and declaration each is under and its SHA-256; the declaration and that list say the same file, and `declaration.test.ts` fails when they differ.

**What the unpacked folder is for.** Only a profile that already holds the extension loaded in place from it (a `bundled` copy under this package): the first start takes that copy over as the site's own, with the same
extension id, choices, grants and data, and no second copy is made. A new profile never reads the folder.

**What it may import.** Core's generic machinery (`../../integrations/`, `../../contracts/`) and its own files. **What it must never import.** Another package. **What core must never import** of it:
anything but `main/index.ts`. Core names neither the extension's id nor its name: `no-privilege.test.ts` reads `src/main/extensions/`, `src/main/integrations/` and `src/renderer/` for both.

**Not here.** The install, the registry, the toolbar and the Extensions page ([`../../main/extensions/`](../../main/extensions/), [`../../renderer/pages/integrations/types/extensions/`](../../renderer/pages/integrations/types/extensions/)),
and the carried-extension offer every package's page draws ([`../../main/integrations/carried-offers.ts`](../../main/integrations/carried-offers.ts)) are core's.
