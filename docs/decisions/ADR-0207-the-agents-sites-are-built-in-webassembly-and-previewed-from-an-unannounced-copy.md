# ADR-0207: The agent's sites are built in WebAssembly and previewed from an unannounced copy

- **Status:** proposed (draft); accepted with the release of integrations
- **Date:** 2026-11-04
- **Type:** architecture / security
- **Decided by:** AI recommendation, *provisional*
- **Builds on:** [ADR-0040](ADR-0040-native-shaped-node-features-run-as-webassembly.md) (no machine code for an app),
  [ADR-0208](ADR-0208-the-ai-intent-agent-is-an-integration-that-reaches-the-world-only-through-codes.md) (the agent's
  reach)

> Superseded in part by [ADR-0268](ADR-0268-a-site-opens-a-folder-it-keeps-at-an-address-the-ipfs-integration-answers.md): the preview is the IPFS integration's, an address of a copy the site opens, and no tab the browser draws.

## Decision

The agent writes a site into its own storage, builds it in WebAssembly in a worker of its own page, and previews it from
a copy kept on the local IPFS node that is never announced. Publishing announces that same copy.

- **The workspace** is the agent's own storage. No host folder is opened. A folder leaves only when the person exports
  it through the save dialog.
- **The build** uses esbuild-wasm (as a library module when one exists). It has no network. Dependencies come only from
  a curated set shipped with the agent, each pinned by hash. Fetching packages through a code that checks lockfile
  integrity is a later decision.
- **The preview.** The build is stored with `IPFS_0_2`'s `store` group, which keeps it local and unannounced, and shown
  with its `previewOpen` function, which is the one function of a group of its own, `preview`, that only the browser
  answers. It opens at `https://<cid>.ipfs.orivon` in a preview tab, served by a session of its
  own and not by the loader, that:
  - uses a partition that is not persistent and is the preview's alone;
  - has no `orivon` object and can hold no grant;
  - is served `connect-src 'none'`, and its session turns away every request that leaves the folder;
  - reads its files only from the space of the site that asked, after finding the folder still kept there;
  - is wiped when it closes, its session's storage included.
- **What goes out.** Publishing announces the CID that was previewed and scanned, so the bytes the person saw are the
  bytes that leave.
- **Every OS behaves the same.** No administrator prompt, no host program, and no reads outside the agent's storage.

## Context

The sites IPFS and Swarm host are static, or client-side apps. Building them needs a bundler, not a shell. A build that
runs host programs needs a sandbox for each OS. Each such sandbox has its own gaps:
- on Windows, a restricted token that can read the home folder and needs an administrator setup;
- on Linux, a distribution's bubblewrap and a recent kernel;
- on macOS, `sandbox-exec`, whose children can outlive the run.

Each also needs the network for package installs, and that network is a way out for data.

## Alternatives considered

- **Host Node and npm inside an OS sandbox.** The gaps above, and a network grant on the main path.
- **A browser-hosted Node runtime under a commercial licence.** Production use needs that vendor's licence, and its
  network sits in the path.
- **A build server.** That puts an Orivon server in the path of using Orivon, a non-goal.

## Consequences

- The first release's sites are static or client-side. A framework whose build needs Node-only steps waits for the
  package code or for host toolchains.
- Preview and publish depend on `IPFS_0_2`'s folder import.
- A preview runs the site's scripts but lets them ask for nothing: `connect-src 'none'` stops a script that fetches
  its own files at run time, as well as one that reaches the world. A site that loads its data that way shows what it
  has from the first load only. Files over the 4 MiB read limit are not shown.
- A preview is for a few folders: four open on the computer and two for one site. A tab beyond that is refused.

## What the build changed

- **The bundler's module is carried inside the worker's script and named by a library reference.** The draft said "as a
  library module when one exists". A module served beside the worker would be read with `fetch`, and a worker whose text
  names `fetch` cannot be told from one that could reach anywhere, which is the test the bundle must pass. So the module is
  gzipped into the worker's own script, which is one of the agent's pinned files, and `lib.esbuild@<version>` with the
  module's SHA-256 names it in the form a library reference has; the worker unpacks it, hashes it and compiles it only when
  the hash is that one. The agent's manifest does not declare it as a library, because a declared library is fetched by a
  page through the library route, which is a request. The two spans of the bundler's source that start its own worker and
  download its module are cut when the bundle is built, and the build stops when an update of the bundler names another way
  out.
- **The curated set starts at two files of one package** (`preact`, `preact/hooks`), each pinned by hash, checked when the
  bundle is built and again in the worker. The set is *provisional*: a use the practice tests show a model reaches for
  would settle what it should hold.
- **The bounds** are 30 seconds a build, 40 files and 1 MiB of output, besides the workspace's own. They are named
  constants and *provisional*.
- **`dist/` is replaced whole or not at all**, in one transaction that takes the step's checkpoint first, so Restore takes
  a build's output back.

## Bounds the preview's build changed

- **The address.** The draft opened the preview as `ipfs://<cid>`. A preview opens at the host the folder will have once
  published, `https://<cid>.ipfs.orivon`, so a relative or an absolute address inside the site means the same in both,
  and it is answered by the preview's own session. The loader is not used: it reads in a website's partition and may
  fetch a missing block from the network, and it would make the preview a site like any other.
- **"Local and unannounced" holds for what the preview serves, not for what the node does.** The node has no mode that
  refuses to fetch a block it lacks. A folder the site no longer keeps would be fetched from the network by a read, so
  the preview looks up the folder's root in the site's pins before each file and shows nothing once it is gone. A node
  that offers a read of kept blocks only would make that check unnecessary; asking for one is open.
- **The group.** The brief's provisional recommendation put `previewOpen` in `store`. The build found that wrong: the
  router hands a call of a group to the providers of the person's order, so any installed integration that declares
  `IPFS_0_2` and answers `store` could have been asked to "show a preview", and a preview is a tab of the browser's own
  that reads the caller's space on this computer. It is a group of its own, `preview`, marked `coreAnswered` as
  `DATA_GATHERING_0_1`'s `fetch` is, answered by a core provider and never by an installed one. It sits in section
  `read` at risk 2, that section's floor, with the words "Show you a preview of
  a site it keeps on this computer", so the person allows it apart from keeping files. The module format already allowed
  a `coreAnswered` group, so no function-level flag was needed.
- **Everything is wiped.** A preview that closes has its session's connections closed and its storage cleared; a session
  that could not be emptied is not used again for the life of the process.

## Reversibility

- **Cost to reverse:** cheap. The workspace and the build stay inside the agent.
- **What would make us revisit:** people asking for sites this build cannot make, measured in practice tests.
