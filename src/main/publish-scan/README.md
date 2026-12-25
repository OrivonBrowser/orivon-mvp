# `src/main/publish-scan/`: the scan of a folder's files

**What lives here.** The rules that look through the files of a folder for what a person would not want out, and the question panel's door
for a sheet about publishing. Core runs no check of what an integration publishes: the Swarm package's upload check reads a folder the
page staged through `walk.ts` and puts what it finds to the person, and the node pages of IPFS and Swarm answer their own groups. The scan is
the browser's: a caller learns what was found and cannot lower it.

| File | What it is |
|---|---|
| `walk.ts` | The scan of one folder: folders listed, files read, each handed to the rules, inside the bounds; what it could not read or stopped short of is a finding |
| `secrets.ts` | The secret rules (below) |
| `images.ts`, `exif.ts` | The details inside JPEG, PNG, WebP and HEIC files; the position of a photo is a finding of its own |
| `source-maps.ts` | `*.map` files and `sourceMappingURL` comments |
| `references.ts` | The `http(s):` and `//` addresses a visitor's browser would load from HTML, CSS and script; a warning, never a block |
| `classify.ts` | Which files are opened, by name and by their first bytes |
| `limits.ts` | Every bound, named |
| `types.ts` | Findings, the report of a scan, the source a scan reads |
| `ask-in-tab.ts` | Puts a question to the person in the tab the call came from |

## What a finding is

A kind (`secret`, `location`, `image-metadata`, `source-map`, `other-server`, `limit`, `unreadable`), the file's path inside the
content, a line for text, and a fixed sentence. Never the match: a rule's match is masked by the library and never read, so a sheet, the
log and the report cannot carry a secret. `other-server` is a warning; every other kind blocks.

A bound reached, a file past the size one read returns, a file or folder the host could not read, a name that cannot be asked for, an
entry that is neither file nor folder and a folder that lists one name twice are findings of their own (`limit`, `unreadable`). A name
listed twice is read by path, and a path reaches only the first of the two entries while the whole folder is what gets published, so
neither entry is read and the finding names the shared path. A scan that stopped early has not checked the
rest, so it never reads as a pass.

## The secret rules

[secretlint](https://github.com/secretlint/secretlint) 13.0.7, its recommended rule set, run in process. It is JavaScript only, so it
adds no native module to this repository, and it is a mature set that covers the providers people commit keys for (cloud, source hosts,
package registries, payment, messaging, model providers, private keys, passwords inside web addresses and database addresses). It loads
on the first scan and not at start-up.

Two changes to what the library gives:

- The one filter in the set, which obeys a `secretlint-disable` comment in the scanned text, is left out. The text is the site's, so a
  site could switch the scan off for itself.
- A private key's own header line (`-----BEGIN ... PRIVATE KEY-----`, any encoding) is also a finding, because the library's rule reads only some
  key encodings.

Licences, all permissive, with nothing owed beyond keeping their notices when a build is distributed: `@secretlint/core`,
`@secretlint/secretlint-rule-preset-recommend` (the rules are inside it), `@secretlint/profiler` and `@secretlint/types` are MIT;
`structured-source` and `boundary` are BSD-2-Clause. The library's packages are ESM only, and the main process bundles them as it does every library
(`docs/development/packaging.md` section Bundled dependencies); their licence texts travel in `THIRD-PARTY-NOTICES.txt`.

## What is opened

Text files are read as UTF-8 for the secret rules, source map comments and addresses. The photos of the four formats are read for their
details. A file is not opened when its extension is one of: `gif ico bmp tif tiff avif mp3 mp4 m4a m4v webm ogg ogv oga opus wav flac aac
mov avi mkv woff woff2 ttf otf eot wasm zip gz tgz bz2 xz 7z rar pdf bin dat glb psd`. Any other file is read; one with a NUL byte in its
first 8 KiB is binary and given to no text rule. A `.map` file is a finding by its name whether or not it is opened.

## Bounds

All in `limits.ts`: files visited, folders listed, folder depth, bytes read in all, the size of one read (what the verifier host returns
for one file), time, and findings kept (the scan says how many it left out; a warning makes room for a blocking finding, so what is left out can never turn a blocked result into a pass). A folder of more entries than one listing
returns is cut and says so.

## It does not strip

Orivon never rewrites the bytes it publishes. The content previewed is the content announced, and a copy with the position or the secret
removed would be another one that nobody saw.

**Tied to Electron?** Only `ask-in-tab.ts`, which turns a tab's id into its contents for the question panel. The rest is durable: it takes the
source it reads, so a test hands it a fake.

**What it depends on.** [`../shell/question/`](../shell/question/) (the question's shape and `askQuestion`),
[`../../protocols/resolution/folder.ts`](../../protocols/resolution/folder.ts) (the shape of a folder's entries),
[`../../protocols/verifier-host/protocol.ts`](../../protocols/verifier-host/protocol.ts) (the size one read returns), and the library's
packages, in `secrets.ts` alone.

**What it must never import.** `electron` outside `ask-in-tab.ts`; the verifier subsystem (the source is handed in); the library anywhere but
`secrets.ts`; anything that opens a connection of its own.

**Owner stream.** `broker`.
