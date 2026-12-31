# `vendor/`: third-party libraries, kept in their upstream shape

**What lives here.** One library from [electron-browser-shell](https://github.com/samuelmaddock/electron-browser-shell),
with its own `UPSTREAM.md` listing Orivon's patches by number (what changed, where, and the
reason), so an upgrade can re-copy upstream and re-apply the list:

| Folder | Package | Licence |
|---|---|---|
| [`electron-chrome-web-store/`](electron-chrome-web-store/) | The Chrome Web Store install/update path Orivon's own verifier and install runner call into (`src/main/extensions/store-runner.ts`) | MIT (`LICENSE.md`) |

`electron-chrome-web-store/src/browser/crx3.proto` is Chromium's own file; its licence
(BSD-3-Clause) is [`electron-chrome-web-store/LICENSE-CHROMIUM`](electron-chrome-web-store/LICENSE-CHROMIUM).

Why it is here, not reimplemented: [`ADR-0043`](../docs/decisions/ADR-0043-chrome-extensions-run-on-electron-browser-shell-s-libraries.md).
`chrome.*` itself is Orivon's own code ([`src/main/extension-platform/`](../src/main/extension-platform/)).

[`monocypher/`](monocypher/) is [Monocypher](https://monocypher.org), unmodified, under BSD-2-Clause or CC0-1.0
(`LICENCE.md`): the Windows setup program compiles its Ed25519 check into itself
([`packaging/windows-setup/`](../packaging/windows-setup/)). `UPSTREAM.md` names the release and its hash.

[`nym-smolmix/`](nym-smolmix/) is the exception: it holds no copy of Nym's source, only the patches to Nym's `smolmix` WebAssembly client (raw
TCP and UDP, and a send queue that keeps its packets), the notes on its upstream (`UPSTREAM.md`), and the README of the
published files. `scripts/build/build-nym-tunnel.mjs` clones the pinned tag outside this repository and builds it; the
result is published to IPFS and pinned by hash in `resources/nym-tunnel/nym-tunnel.json`.

**What it depends on.** `electron`, `node:crypto`, `node:fs`, `node:path`, `node:stream`,
`debug`, `adm-zip` and `pbf` -- nothing from this repository.

**What it must never import.** [`src/`](../src/): this directory is upstream source, reformatted
only where its own `UPSTREAM.md` says so. A dependency runs the other way -- `src/main/extensions/`
reaches into here, never the reverse.

**Tied to Electron**, entirely (Rule 5): the package exists only to wire the Chrome Web Store into
an Electron session.

**Typechecked, not linted.** `npx tsc --noEmit -p vendor/tsconfig.json` checks this directory
under its own, deliberately looser settings -- the root tsconfig's stricter flags
(`exactOptionalPropertyTypes`, `verbatimModuleSyntax`) are not upstream's, and satisfying them
here would mean reformatting most of the vendored tree. `npm run check:size` and
`npm run check:comments` both skip this directory for the same reason (Rule 1 and the line-count
budget are Orivon's own authoring style, never upstream's); `npm run check:secrets` does not skip
it.

**Owner stream.** `shell`.
