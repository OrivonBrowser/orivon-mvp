# `src/packages/extensions/`: the Default Extensions package

**What it is.** The browser extensions that come with the browser, not core ([`../README.md`](../README.md) says what that means). `orivon.extensions` carries uBlock Origin the way a site carries an
extension: an `extension` declaration whose `hash` is the SHA-256 of the `.crx` ([`integration/declaration.ts`](integration/declaration.ts)), under one reserved origin. A new profile adds each extension its
default profile lists, as drawn and pinned as the list says, with no question. After that the copy is any carried extension's: it appears under the package on the shelf, is removed on the Extensions page
like any other, and is added back by the package page's Add after the install question, naming the package as the carrier.

| Folder | What it is | Tied to Electron? |
|---|---|---|
| `integration/` | The declaration: the package's name, reserved origin, title, summary and mark, and each extension it carries with the hash of its file | No: plain data over the contracts |
| `main/index.ts` | The door: what `integrations/builtins/packages.ts` reads to stand the package on the shelf | No |
| `main/tests/` | The tests that keep the declaration level with the build's list of fetched files, and that keep core from naming the extension | Run under vitest |

**Where the files are.** The build fetches each `.crx` and unpacks it once into `resources/default-profile/extensions/<folder>` ([`../../../scripts/build/fetch-bundled-extensions.mjs`](../../../scripts/build/fetch-bundled-extensions.mjs));
`resources/default-profile/bundled-extensions.json` lists what is fetched with the package and declaration each is under and its SHA-256, and `default-extensions.json` lists what a new profile adds. A
package's declaration and that list say the same file: `declaration.test.ts` fails when they differ, and an install refuses a folder whose record is not the file the declaration pins.

**Where the list comes from.** The page of a built-in package offers what its declaration carries and the build has the files of, read from those shipped files and never from the network: the package's
origin is reserved, so it never resolves and an install from it could not be planned.

**What it may import.** Core's generic machinery (`../../integrations/`, `../../contracts/`) and its own files. **What it must never import.** Another package. **What core must never import** of it:
anything but `main/index.ts`. Core names neither the extension's id nor its name: `no-privilege.test.ts` reads `src/main/extensions/`, `src/main/integrations/` and `src/renderer/` for both.

**Not here.** The install, the registry, the toolbar and the Extensions page ([`../../main/extensions/`](../../main/extensions/), [`../../renderer/pages/integrations/types/extensions/`](../../renderer/pages/integrations/types/extensions/)),
and the carried-extension offer every package's page draws ([`../../main/integrations/carried-offers.ts`](../../main/integrations/carried-offers.ts)) are core's.
