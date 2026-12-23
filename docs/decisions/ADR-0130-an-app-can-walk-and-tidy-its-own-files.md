# ADR-0130: an app can list its own files folder, walk it in one call a folder, and hold 1,024 files open

- **Status:** accepted
- **Date:** 2026-12-23
- **Type:** architecture
- **Decided by:** AI recommendation accepted by default

## Decision

`orivon.fs` lists and stats the app's files folder itself (`'.'`), answers each entry's kind with `readdir(path,
{ kinds: true })`, removes an empty folder with `rmdir`, sets dates with `utimes`, and lets one origin hold 1,024 file
handles, out of a pool of 4,096 that all origins share above the 64 each is sure of.

## Context

A recursive program (copy, search, delete a tree, build tool) pays one `stat` per entry against the per-origin call
budget, and cannot list the top of its own folder at all. `make`, `tar` and `rsync` set dates; lock folders rely on a
removal that fails on a folder with something in it; databases and sync tools keep more than 64 files open.

## Alternatives considered

- **A separate `scandir` method.** An older browser would reject it cleanly, but it would be a second listing to keep
  in step with the first. The option is detectable from the answer: an older browser answers strings.
- **New error codes for "not empty" and "not a folder".** A new code breaks an app that switches on the closed set.
  `exists` and `invalid` carry the errno as `platformCode`.
- **Following every link in a listing, or reporting it as a link.** A link is put through the confinement `stat`
  applies instead, so a listing says nothing about what is outside the folder.
- **1,024 per origin with no shared pool.** Each open file is a descriptor in the browser's main process, and nothing
  would bound the sum. **A hard total** would let a few sites stop every other from opening a file, so what is under
  64 is never refused.

## Reasoning

Each addition gives an app nothing it could not reach before by more calls, except dates and the higher count, both
bounded. Electron's main process raises its descriptor limit to the system's hard limit (measured on Linux: 1,024
soft became 1,048,576), so the pool is a small share of it.

## Consequences

- The sum of open files is bounded by 4,096 plus 64 for each origin that holds an `fs` grant.
- A system whose hard limit is a few thousand would need the pool lowered; macOS and Windows are not measured.
- `utimes` sets `atime`, which `FileStat` does not report.
- The page's synchronous twin gains `rmdir` and `utimes`, and `readdir` there takes `kinds`.
- `utimes` is not on a picked folder.

## Reversibility

- **Cost to reverse:** expensive (apps come to rely on each).
- **What would make us revisit:** a descriptor exhaustion seen in the browser's own process.
