# `test/apps/app-update/`: the app that a moved name leaves behind

**What lives here.** `site.mjs` builds the files an IPFS site holds for one build of a small app:
a version, a build label shown on the page and answered by its service worker, an optional `domain`
and one optional `net` capability. The update specs in [`test/web3/`](../../web3/) install one build
at a `.eth` name, move the name to another build and read which build each tab and its worker run.
`worker-site.mjs` builds the same app with each kind of service worker a site can ship (one that takes over at once, one that waits, one whose file is the same in every build and answers from a cache, one that precaches by build), and a value in local storage and a record in IndexedDB that the first build writes and later builds only read, so a spec can see what an update removes and what it leaves. A build with `writes` can also behave as a page of an earlier build that does not want to go (`earlier`): it opens a blank page and a `blob:` page it runs its writer in, keeps a second tab that loads itself until the origin has no registration and then writes, and registers the worker again. It can also read for the new build with no cache and script a window of the app the moment the new build answers: a window it opens then (`opensOnNew`) or one it opened before the update and kept (`holdsWindow`), noting each step in local storage. With `shared` every page of a build connects to a shared worker that says which build made it, shown on the page, so a spec can see whether a page of one build reaches the other's instance. `updateApp` takes `assets` for more files of the manifest.

**What it depends on.** Nothing at runtime beyond the page's own files.

**What it must never import.** Anything under `src/`.
