# `src/main/publish-scan/`: the check before a folder is published

**What lives here.** The check the browser makes on the exact files a caller kept, before anything announces them. It reads the
content id's folders and files from the node, in the caller's own space and one file at a time, and looks for what a person would not
want out. A content id with nothing that blocks passes. One with something is put to the person on a sheet the browser draws, and the
answer is kept for that caller and that content id. The scan is the browser's: a caller learns what was found and cannot lower it.

| File | What it is |
|---|---|
| `check-before-publish.ts` | The one file the rest of the browser imports: `checkBeforePublish(caller, cid, context?)`, `checkPublishedSource(caller, published, context?)` for content the integration that answers a call reads out, and `installPublishGate`, which builds the process's gate over the verifier requests, the question of whether the caller keeps the content id (asked of the store group, as the caller would ask it) and the question panel |
| `gate.ts` | `createPublishGate`: ties a scan, the sheet and the answers kept together, and returns a `PublishVerdict`; `checkBeforePublish` reads a content id from the caller's space, `checkSource` scans whatever a `ScanSource` reads and keeps an answer for what was found under a name, never for the name alone |
| `walk.ts` | The scan of one content id: folders listed, files read, each handed to the rules, inside the bounds; what it could not read or stopped short of is a finding |
| `host-source.ts` | How a scan reads a content id: the verifier host's folder and file reads in the caller's partition, every block checked |
| `secrets.ts` | The secret rules (below) |
| `images.ts`, `exif.ts` | The details inside JPEG, PNG, WebP and HEIC files; the position of a photo is a finding of its own |
| `source-maps.ts` | `*.map` files and `sourceMappingURL` comments |
| `references.ts` | The `http(s):` and `//` addresses a visitor's browser would load from HTML, CSS and script; a warning, never a block |
| `classify.ts` | Which files are opened, by name and by their first bytes |
| `sheet.ts` | The question the person is shown: pure over the findings |
| `answers.ts` | The answers kept per (caller, content id), each with the retirements the caller had when it was given |
| `stats.ts` | What the report and the log say of the scans |
| `limits.ts` | Every bound, named |
| `types.ts` | Findings, the report of a scan, the source a scan reads |
| `ask-in-tab.ts` | Puts the sheet to the person in the tab the call came from |

## What a finding is

A kind (`secret`, `location`, `image-metadata`, `source-map`, `other-server`, `limit`, `unreadable`), the file's path inside the
content, a line for text, and a fixed sentence. Never the match: a rule's match is masked by the library and never read, so the sheet, the
caller's verdict, the log and the report cannot carry a secret. `other-server` is a warning; every other kind blocks.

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
for one file), time, findings kept (the scan says how many it left out), and the answers kept. A folder of more entries than one listing
returns is cut and says so.

## It does not strip

Orivon never rewrites the bytes it publishes. The content id the person previewed is the one announced, and a copy with the position or
the secret removed would be another content id that nobody saw. Exclude therefore tells the caller which files to drop; the caller imports
the folder again, which gives a new content id to preview, and that one is checked again. A content id that is itself one file has no path to
name, so Exclude names none and the caller imports again without the file.

## The answers

The sheet offers Exclude, Publish anyway (a second press) and Ask the agent. The answer is kept for the caller and the content id it was given
for: the same caller publishing the same bytes is not asked twice, and any other content id, or any other caller, asks. A sheet closed without a
press is no answer and is not kept. An answer is kept with the number of times the caller's partitions were retired, so after a Delete of the site, or
when cached files are cleared (`forgetScanAnswers`), the same bytes are checked and asked about again. The answers live for the run of the browser; they are provisional until the person has used it and says
whether an answer should outlive a restart. Publish anyway settles the check and nothing else: the check's sheet serves every network and names none, so the
announce sheet of IPFS and the upload sheet of Swarm each follow it and are asked on their own. Ask the agent hands the caller the findings and publishes nothing; what the agent does with them is
the agent's own part. For an AI agent the person put in Auto no sheet is drawn: `answeredByMode` answers Ask the agent, never Publish anyway, since publishing what was found cannot be
taken back and nobody was asked. That answer is kept nowhere, so the same folder asks in Manual and the sheet's answers above do not count it.

The same sheet and answers serve content read through the integration that answers a call (`checkSource`): a source that cannot give a file is a finding, one that cannot list the content at all blocks, and an answer is kept for the same name holding the same findings. A content id the caller does not keep in its own space is never scanned for that caller (`not-kept`), so the gate cannot be used to read
anyone else's content, and an unreachable node, a malformed content id and a caller that left are each their own refusal to publish.

## The report

`orivon://report` states the scans run, the findings by kind and count, the sheet's answers (publish, exclude, ask-agent, dismissed, remembered)
and the scans that could not run, by fixed reason: counts and fixed words. A path, a content id or a match is not in it, and not in the log
line a scan writes (`[publish-scan] ...`) either. [`../diagnostics/publish-scan-hook.ts`](../diagnostics/publish-scan-hook.ts) is how the report reads it.

**Tied to Electron?** Only `ask-in-tab.ts`, which turns a tab's id into its contents for the question panel. The rest is durable: it takes the
source it reads, the function that asks and the log it writes to, so a test hands it fakes.

**What it depends on.** [`../verifier/verifier-requests.ts`](../verifier/verifier-requests.ts) (the types of the folder, file and pin reads),
[`../shell/question/`](../shell/question/) (the question's shape and `askQuestion`), [`../../protocols/ipfs/names.ts`](../../protocols/ipfs/names.ts)
(the canonical content id), [`../../protocols/resolution/folder.ts`](../../protocols/resolution/folder.ts) (the shape of a folder's entries),
[`../../protocols/verifier-host/protocol.ts`](../../protocols/verifier-host/protocol.ts) (the size one read returns), and the library's
packages, in `secrets.ts` alone.

**What it must never import.** `electron` outside `ask-in-tab.ts`; the verifier subsystem (the requests are handed in); the library anywhere but
`secrets.ts`; anything that opens a connection of its own. Nothing here reads a file that was not read through the host in the caller's own space.

**Owner stream.** `broker`.
