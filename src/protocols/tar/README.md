# `src/protocols/tar/`: a folder as one ustar archive

**What lives here.** [`site-tar.ts`](site-tar.ts) writes the files of a folder as the POSIX ustar archive a Swarm node's `/bzz` takes for a
collection: one regular file per entry, a fixed owner, mode and time, files in the order of their paths, so the same folder is always the same
bytes. `pathProblem` says which paths it can hold, `tarLength` how long the archive of given sizes is, and `INDEX_DOCUMENT` and
`ERROR_DOCUMENT` are the two names a collection is served by.

**Tied to Electron?** No. Plain TypeScript over bytes, run by a page and by the main process. Durable: ustar is a standard.

**What it depends on.** Nothing.

**What it must never import.** `electron`, `node:*`, any package, or a module that reaches the network.

**Owner stream.** `integrations`.
