# ADR-0130: an app can list its own files folder, walk it in one call a folder, and set dates

- **Status:** accepted
- **Date:** 2026-12-23
- **Type:** architecture
- **Decided by:** AI recommendation accepted by default

## Decision

`orivon.fs` lists and stats the app's files folder itself (`'.'`), answers each entry's kind with `readdir(path,
{ kinds: true })`, removes an empty folder with `rmdir`, and sets dates with `utimes`. How many files an origin holds
open is [a matter of its own](ADR-0141-open-files-programs-threads-and-shared-memory-have-no-fixed-limit.md).

## Context

A recursive program (copy, search, delete a tree, build tool) pays one `stat` per entry against the per-origin call
budget, and cannot list the top of its own folder at all. `make`, `tar` and `rsync` set dates; lock folders rely on a
removal that fails on a folder with something in it.

## Alternatives considered

- **A separate `scandir` method.** An older browser would reject it cleanly, but it would be a second listing to keep
  in step with the first. The option is detectable from the answer: an older browser answers strings.
- **New error codes for "not empty" and "not a folder".** A new code breaks an app that switches on the closed set.
  `exists` and `invalid` carry the errno as `platformCode`.
- **Following every link in a listing, or reporting it as a link.** A link is put through the confinement `stat`
  applies instead, so a listing says nothing about what is outside the folder.

## Reasoning

Each addition gives an app nothing it could not reach before by more calls, except dates, which are bounded.

## Consequences

- `utimes` takes no date after 7 February 2106: Windows reads a later one back wrapped round.
- `utimes` sets `atime`, which `FileStat` does not report.
- The page's synchronous twin gains `rmdir` and `utimes`, and `readdir` there takes `kinds`.
- `utimes` is not on a picked folder.

## Reversibility

- **Cost to reverse:** expensive (apps come to rely on each).
- **What would make us revisit:** an app that needs one of these on a picked folder.
